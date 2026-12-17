/**
 * 0.2.46：stage 同稿审核的动作与所见短引用登记器（D 线：仅内存、与场次同寿命）。
 *
 * 这里只保存一次本插件实例内、045 成功 next 之后的可选动作与其可见转送：
 * - 引用由注入的 nextId 发放，形如 `act-`/`saw-` + 32 位小写十六进制；每次发号都校验格式、
 *   是否撞上已发放的号，并在有界次数内重试；任一号发不出时整批不登记，旧号永不复用或改接。
 * - 登记按 owner 对象身份隔离（不按可能复用的 sceneId）；主控在撤场、作废及关闭时调用
 *   invalidate/dispose。失效只清本实例尚未提交的引用，不改写已取回的记录。
 * - resolve 按 9 维 scope 精确核对，并按 picks 严格全批校验；只有非空且全批合法时才返回
 *   C 契约的 RecordV1（不含引用、序号或 scope），且不消费引用、不自动继承。
 * - 只保存必要字段的值副本，不保存完整输入对象，不向外传 owner 或 nextId 闭包。
 * - 不读盘、不联网、不调模型、不写记录，不 import 其它分线；每实例独立，无模块级单例。
 */

/** 一条所见：谁在场看见/听见、看到/听到的精确片段，以及可选的实际认源。 */
export interface Seen {
  readonly holder: string;
  readonly fragment: string;
  readonly recognizedFrom?: string;
}

/** C 持久化格式中的一个动作条目；顺序按主笔提交的引用顺序，不宣称故事时间。 */
export interface Entry {
  readonly actor: string;
  readonly text: string;
  readonly saw: Seen[];
}

/** C 的格式 1 记录；version 固定为 1，不夹带引用号、序号、scope、时间或依据。 */
export interface RecordV1 {
  version: 1;
  entries: Entry[];
}

/** B 给出的一个可见项：Seen 加上本次 views 的原序下标（内部 0 起）。 */
export interface OfferSaw extends Seen {
  readonly viewIndex: number;
}

/** B 给出的一个可选动作；本模块只读取并复制必要字段。 */
export interface Offer {
  readonly selectedIndex: number;
  readonly actor: string;
  readonly text: string;
  readonly saw: readonly OfferSaw[];
}

/** 返给主笔的可见项引用；不含人物、片段或原始下标以外的材料。 */
export interface ChoiceSaw {
  readonly viewIndex: number;
  readonly sawRef: string;
}

/** 返给主笔的一个动作用引用；selectedIndex 仅供回指原 selected，显示时再加 1。 */
export interface Choice {
  readonly selectedIndex: number;
  readonly actionRef: string;
  readonly saw: ChoiceSaw[];
}

/** 主笔在 writing_review 提交的一项取舍；两键必有，具体校验在 resolve 中做。 */
export interface Retention {
  readonly actionRef: string;
  readonly sawRefs: readonly string[];
}

/** 契约里的 Pick；用别名避免遮蔽内建 Pick。 */
export type Pick = Retention;

/** 本场范围；与既有 StageSpeechScope 对齐并多一维 projectDir，9 维全部精确核对。 */
export interface Scope {
  readonly workspaceKey: string;
  readonly projectDir: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly branchId: string;
  readonly continuationId: string;
  readonly predecessor: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly order: number;
  };
}

/** 构造参数；nextId 只负责发新号，返回裸 32 位小写十六进制。 */
export interface StageActionEvidenceOptions {
  readonly nextId: () => string;
}

interface StoredSaw {
  readonly viewIndex: number;
  readonly holder: string;
  readonly fragment: string;
  readonly recognizedFrom?: string;
  readonly sawRef: string;
}

interface StoredAction {
  readonly scope: Scope;
  readonly actor: string;
  readonly text: string;
  readonly saw: readonly StoredSaw[];
}

interface NormalizedSaw {
  readonly viewIndex: number;
  readonly holder: string;
  readonly fragment: string;
  readonly recognizedFrom?: string;
}

interface NormalizedOffer {
  readonly selectedIndex: number;
  readonly actor: string;
  readonly text: string;
  readonly saw: readonly NormalizedSaw[];
}

interface PlannedOffer {
  readonly row: NormalizedOffer;
  readonly actionRef: string;
  readonly saw: readonly StoredSaw[];
}

interface ResolvedPick {
  readonly action: StoredAction;
  readonly saw: readonly StoredSaw[];
}

const ACTION_REF_PREFIX = 'act-';
const SAW_REF_PREFIX = 'saw-';
const ID_PATTERN = /^[0-9a-f]{32}$/u;
const ID_LENGTH = 32;
const CANONICAL_ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;
/** 姓名禁控制字符与行分隔符（与 045 label、C 的 NAME_FORBIDDEN 口径一致）。 */
const NAME_CONTROL_PATTERN = /[\p{Cc}\u2028\u2029]/u;
const MAX_ACTIONS = 8;
const MAX_SAWS_PER_ACTION = 8;
const MAX_TOTAL_SAWS = 8;
const MAX_ID_ATTEMPTS = 8;
const MAX_NAME_LENGTH = 80;
const MAX_TEXT_LENGTH = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWeakKey(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * 只接受标准数组：自身键恰好是 0..length-1 与 length；空槽、额外数组属性、
 * 符号键或不可枚举键都拒绝。与 A/E/C 的严格数组口径一致，避免稀疏槽被读成 undefined。
 */
function isStrictArray(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value)) return false;
  const length = value.length;
  if (!isSafeInteger(length) || length < 0) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1) return false;
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !CANONICAL_ARRAY_INDEX.test(key)) return false;
    const index = Number(key);
    if (!isSafeInteger(index) || index < 0 || index >= length) return false;
  }
  return true;
}

/** 精确姓名：非空、80 单元内、无首尾空白、不含控制字符/行分隔符；不 trim 修复。 */
function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME_LENGTH
    && value.trim() === value && !NAME_CONTROL_PATTERN.test(value);
}

/** 动作或片段：非空、最长 600 个 JS 单元；纯空白不算内容（与 C 的 isContent 同口径）。 */
function isActionText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH
    && value.trim().length > 0;
}

/** 只复制 9 维范围值；类型不符、缺字段或非安全整数一律视为无效，不接纳可变外部对象。 */
function readScope(value: unknown): Scope | undefined {
  if (!isRecord(value)) return undefined;
  const { workspaceKey, projectDir, sessionId, projectId, branchId, continuationId, predecessor } = value;
  if (typeof workspaceKey !== 'string' || typeof projectDir !== 'string' || typeof sessionId !== 'string'
    || typeof projectId !== 'string' || typeof branchId !== 'string' || typeof continuationId !== 'string') return undefined;
  if (!isRecord(predecessor)) return undefined;
  const { chapterId, revisionId, order } = predecessor;
  if (typeof chapterId !== 'string' || typeof revisionId !== 'string' || !isSafeInteger(order)) return undefined;
  return {
    workspaceKey,
    projectDir,
    sessionId,
    projectId,
    branchId,
    continuationId,
    predecessor: { chapterId, revisionId, order },
  };
}

function sameScope(left: Scope, right: Scope): boolean {
  return left.workspaceKey === right.workspaceKey
    && left.projectDir === right.projectDir
    && left.sessionId === right.sessionId
    && left.projectId === right.projectId
    && left.branchId === right.branchId
    && left.continuationId === right.continuationId
    && left.predecessor.chapterId === right.predecessor.chapterId
    && left.predecessor.revisionId === right.predecessor.revisionId
    && left.predecessor.order === right.predecessor.order;
}

/**
 * 校验并深复制一次 offer 的候选行。任一行、任一项不自洽都整批无值，不跳过坏行：
 * 数量、索引、姓名、片段、认源与“片段是动作连续子串”都按 C 的格式约束预先核对，
 * 避免本模块发出 C 无法接收的记录。
 */
function readOffers(rows: unknown): NormalizedOffer[] | undefined {
  if (!isStrictArray(rows) || rows.length > MAX_ACTIONS) return undefined;
  let totalSaw = 0;
  const offers: NormalizedOffer[] = [];
  for (const rawRow of rows) {
    if (!isRecord(rawRow)) return undefined;
    const { selectedIndex, actor, text, saw } = rawRow;
    if (!isSafeInteger(selectedIndex) || selectedIndex < 0) return undefined;
    if (!isName(actor) || !isActionText(text)) return undefined;
    if (!isStrictArray(saw) || saw.length > MAX_SAWS_PER_ACTION) return undefined;
    totalSaw += saw.length;
    if (totalSaw > MAX_TOTAL_SAWS) return undefined;
    const viewIndexes = new Set<number>();
    const holders = new Set<string>();
    const normalizedSaw: NormalizedSaw[] = [];
    for (const rawSaw of saw as readonly unknown[]) {
      if (!isRecord(rawSaw)) return undefined;
      const { viewIndex, holder, fragment } = rawSaw;
      if (!isSafeInteger(viewIndex) || viewIndex < 0 || viewIndexes.has(viewIndex)) return undefined;
      if (!isName(holder) || holder === actor || holders.has(holder)) return undefined;
      if (!isActionText(fragment) || !text.includes(fragment)) return undefined;
      let recognizedFrom: string | undefined;
      if (Object.hasOwn(rawSaw, 'recognizedFrom')) {
        // 认源键若存在（含显式 undefined）就必须严格是这条动作的 actor；匿名必须缺字段，不替后台补名。
        if (typeof rawSaw.recognizedFrom !== 'string' || rawSaw.recognizedFrom !== actor) return undefined;
        recognizedFrom = rawSaw.recognizedFrom;
      }
      viewIndexes.add(viewIndex);
      holders.add(holder);
      normalizedSaw.push({
        viewIndex,
        holder,
        fragment,
        ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
      });
    }
    offers.push({ selectedIndex, actor, text, saw: normalizedSaw });
  }
  return offers;
}

/**
 * 仅内存的动作/所见短引用登记器。
 *
 * 发号、登记与解析都不进行异步操作；同一时刻只有一个调用在读写本实例。
 * 每实例各自持有引用表、owner 表与已发号集合，实例之间不共享任何可变状态。
 */
export class StageActionEvidence {
  private readonly nextId: (() => string) | undefined;
  private readonly actions = new Map<string, StoredAction>();
  private readonly usedTokens = new Set<string>();
  private ownerRefs = new WeakMap<object, Set<string>>();
  private disposed = false;

  constructor(options: StageActionEvidenceOptions) {
    let candidate: unknown;
    try {
      const raw: unknown = options;
      if (isRecord(raw)) candidate = raw.nextId;
    } catch {
      candidate = undefined;
    }
    this.nextId = typeof candidate === 'function' ? candidate as () => string : undefined;
  }

  /**
   * 取一个新号：必须是 32 位小写十六进制，且未在本实例发放过（含本次 offer 的暂存号）。
   * 生成器异常、格式不符或碰撞都计入次数；达到上限即失败，不用序号或随机数兜底。
   */
  private allocate(tentative: Set<string>): string | undefined {
    const nextId = this.nextId;
    if (nextId === undefined) return undefined;
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
      let candidate: unknown;
      try {
        candidate = nextId();
      } catch {
        continue;
      }
      // 定长检查与完整正则同时核对：显式拒绝“32 位 hex + 换行/空白/多一位”等候选。
      if (typeof candidate !== 'string' || candidate.length !== ID_LENGTH || !ID_PATTERN.test(candidate)) continue;
      if (this.usedTokens.has(candidate) || tentative.has(candidate)) continue;
      tentative.add(candidate);
      return candidate;
    }
    return undefined;
  }

  /**
   * 登记本场本次可选动作与所见。全部行校验通过且全部新号发得出才一次性登记；
   * 任一失败返回 [] 且不留下半套引用。返回的 Choice 只含序号与短引用，是值副本。
   * 旧登记不被覆盖；同一 owner 可多次 offer（不同拍/不同批）。invalidate 只清此前引用，
   * 旧号不再复用或改接；之后同一 owner 仍可登记，但必须另发新号。
   */
  offer(scope: Scope, owner: object, rows: readonly Offer[]): Choice[] {
    try {
      if (this.disposed) return [];
      const currentScope = readScope(scope);
      if (currentScope === undefined) return [];
      if (!isWeakKey(owner)) return [];
      const offers = readOffers(rows);
      if (offers === undefined || offers.length === 0) return [];

      const tentative = new Set<string>();
      const planned: PlannedOffer[] = [];
      for (const row of offers) {
        const actionToken = this.allocate(tentative);
        if (actionToken === undefined) return [];
        const saw: StoredSaw[] = [];
        for (const item of row.saw) {
          const sawToken = this.allocate(tentative);
          if (sawToken === undefined) return [];
          saw.push({
            viewIndex: item.viewIndex,
            holder: item.holder,
            fragment: item.fragment,
            ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
            sawRef: `${SAW_REF_PREFIX}${sawToken}`,
          });
        }
        planned.push({ row, actionRef: `${ACTION_REF_PREFIX}${actionToken}`, saw });
      }

      // 先构造好全部返回值与存储值，再一次性提交；提交段不再调用外部代码。
      const stored = planned.map(plan => {
        const action: StoredAction = {
          scope: currentScope,
          actor: plan.row.actor,
          text: plan.row.text,
          saw: plan.saw,
        };
        const choice: Choice = {
          selectedIndex: plan.row.selectedIndex,
          actionRef: plan.actionRef,
          saw: plan.saw.map(item => ({ viewIndex: item.viewIndex, sawRef: item.sawRef })),
        };
        return { actionRef: plan.actionRef, action, choice };
      });
      for (const token of tentative) this.usedTokens.add(token);
      const ownerRefs = this.ownerRefs.get(owner) ?? new Set<string>();
      for (const item of stored) {
        this.actions.set(item.actionRef, item.action);
        ownerRefs.add(item.actionRef);
      }
      this.ownerRefs.set(owner, ownerRefs);
      return stored.map(item => item.choice);
    } catch {
      // 坏输入、坏 getter 或异常生成器都只返回空；不把异常抛给主控。
      return [];
    }
  }

  /**
   * 严格按 picks 解析：picks 必须非空、1..8 项；每项只认 actionRef 与 sawRefs 两键；
   * actionRef 必须有效、未过期且 9 维 scope 全等；sawRefs 只能取该动作自己登记过的所见，
   * 不重复且合计不超过 8。任何一项不合法都整批返回 undefined，且不消费任何引用。
   * 返回值是新的 RecordV1 值副本，不含引用、序号或 scope。
   */
  resolve(scope: Scope, picks: readonly Pick[]): RecordV1 | undefined {
    try {
      if (this.disposed) return undefined;
      const currentScope = readScope(scope);
      if (currentScope === undefined) return undefined;
      const rawPicks: unknown = picks;
      if (!isStrictArray(rawPicks) || rawPicks.length === 0 || rawPicks.length > MAX_ACTIONS) return undefined;

      const seenActions = new Set<string>();
      const resolved: ResolvedPick[] = [];
      let totalSaw = 0;
      for (const rawPick of rawPicks) {
        if (!isRecord(rawPick)) return undefined;
        const keys = Reflect.ownKeys(rawPick);
        if (keys.length !== 2 || !keys.includes('actionRef') || !keys.includes('sawRefs')) return undefined;
        const { actionRef, sawRefs } = rawPick;
        if (typeof actionRef !== 'string' || !isStrictArray(sawRefs)) return undefined;
        if (sawRefs.length > MAX_SAWS_PER_ACTION) return undefined;
        totalSaw += sawRefs.length;
        if (totalSaw > MAX_TOTAL_SAWS) return undefined;
        if (seenActions.has(actionRef)) return undefined;
        seenActions.add(actionRef);

        const action = this.actions.get(actionRef);
        if (action === undefined || !sameScope(action.scope, currentScope)) return undefined;
        const byRef = new Map(action.saw.map(item => [item.sawRef, item]));
        const pickedRefs = new Set<string>();
        const pickedSaw: StoredSaw[] = [];
        for (const rawSawRef of sawRefs) {
          if (typeof rawSawRef !== 'string' || pickedRefs.has(rawSawRef)) return undefined;
          pickedRefs.add(rawSawRef);
          const item = byRef.get(rawSawRef);
          if (item === undefined) return undefined;
          pickedSaw.push(item);
        }
        resolved.push({ action, saw: pickedSaw });
      }

      const entries: Entry[] = resolved.map(({ action, saw }) => ({
        actor: action.actor,
        text: action.text,
        saw: saw.map((item): Seen => ({
          holder: item.holder,
          fragment: item.fragment,
          ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
        })),
      }));
      return { version: 1, entries };
    } catch {
      return undefined;
    }
  }

  /**
   * 按 owner 对象身份作废其全部未持久引用；不按结构相同或内容相同的别的对象，
   * 也不影响其它 owner。只清本 owner 已有引用、不消费已发号：旧引用不再解析；
   * 之后的 offer 必须另发新号，不会把旧号恢复或改接到新动作。
   * 重复调用、未知 owner 或非对象参数都是安全的空操作。
   */
  invalidate(owner: object): void {
    try {
      if (!isWeakKey(owner) || this.disposed) return;
      const refs = this.ownerRefs.get(owner);
      if (refs === undefined) return;
      this.ownerRefs.delete(owner);
      for (const ref of refs) this.actions.delete(ref);
    } catch {
      // 失效调用不得把异常抛给主控；其余引用仍由后续 dispose 一并清掉。
    }
  }

  /** 关闭本实例：丢弃全部未持久引用与已发号记录，之后不再登记或解析。可重复调用。 */
  dispose(): void {
    this.disposed = true;
    this.actions.clear();
    this.ownerRefs = new WeakMap<object, Set<string>>();
    this.usedTokens.clear();
  }
}
