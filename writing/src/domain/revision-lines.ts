/**
 * L｜长篇只列有明确接点的线（并行 11，旧章改写前预检）。
 *
 * 只读、同步、纯函数：接收 A 构造的同一份 scope（作品索引、情节线台账、目标支线/章、
 * 截止章序），列出在目标章有显式接点的情节线。每条线只回 `at`（`ledger.lines` 原下标）
 * 与目标之后、截止之内的同支接点章序 `laterOrders`；A 用 `at` 回查该线与目标接点的
 * basis。本模块不判断依据修订是否过期（交 A 比较），不比较正文，不从标题、同文或搜索
 * 命中推断因果，也不输出任何台账文字。
 *
 * 边界：
 * - scope 必为普通或空原型对象，恰有五个自有数据字段；index/ledger 是原解析器成功后的
 *   可信结果，只校验本模块实际用到的字段、编号与稠密数组，不重跑整份 schema。
 * - 先完成结构校验（`invalid`），再核章位范围（`scope`）：支线、目标章、截止章序须在
 *   索引存在且目标不晚于截止；`ledger:null` 是未配置，仍先做这套范围校验再返回空列表。
 * - 非空台账的作品号必须与索引一致（异项目 `scope`）。
 * - 同支接点与目标章序、章号互相校对：声明目标章序却引别章，或引目标章却声明别的章序
 *   （含早于目标或写在上限外的接点），是矛盾 `stale`；一条线同支同章重复也是 `stale`。
 * - 选中有目标章序接点的线；对目标后且截止内的同支接点，章序与章号须在索引中一一对应，
 *   对不上 `stale`。未来或别支的接点不读、不列；但未来同支接点若引用目标章仍是矛盾。
 * - 无直接命中的线，其后续缺章不影响；pending 的 null、[]、有内容都不筛选、不输出。
 * - 每线最多 128 项 Touch、每项最多 64 个不同 laterOrders，超限 `limit`，不静默截取。
 * - 成功只含 `{ok,items}`，items 每项只含 `{kind:'checkpoint',at,laterOrders}`；失败只含
 *   `{ok:false,code}`。不抛原生异常、不改输入、不缓存、不共享可变数组。
 */

import type { PlotlineLedger } from './plotline-ledger.js';
import type { ProjectIndex } from './project.js';

/** 本线唯一允许的输出种类。 */
export type LineTouchKind = 'checkpoint';

/** 一项待回看的显式接点：`at` 是所属线在 `ledger.lines` 中的原下标。 */
export interface LineTouch {
  readonly kind: LineTouchKind;
  readonly at: number;
  /** 同支、目标章之后且不晚于截止的登记章序：去重、升序、不含目标章。 */
  readonly laterOrders: readonly number[];
}

/** 失败码：结构非法、范围不成立、台账与目标矛盾，或超出输出上限。 */
export type LineTouchFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';

/** 成功严格白名单；失败只有 ok/code，不带原因、路径、编号或异常信息。 */
export type LineTouchResult =
  | { readonly ok: true; readonly items: readonly LineTouch[] }
  | { readonly ok: false; readonly code: LineTouchFailureCode };

/** A 传入的只读 scope 的声明形状；运行时仍按未知输入逐项校验。 */
export interface LineTouchScope {
  readonly index: ProjectIndex;
  readonly ledger: PlotlineLedger | null;
  readonly branchId: string;
  readonly chapterId: string;
  readonly throughOrder: number;
}

/** 与共用契约同名的类型别名，便于调用方直接引用。 */
export type Scope = LineTouchScope;
export type Touch = LineTouch;
export type Result = LineTouchResult;

/** A 最多接受的 Touch 条数。 */
const MAX_TOUCHES = 128;
/** 每条 Touch 最多接受的不同 laterOrders 个数。 */
const MAX_LATER_ORDERS = 64;
/** 编号最长 JS 单元数（与共用契约一致）。 */
const MAX_LABEL = 200;
/** 编号口径：C0/C1 控制字符与行/段分隔符都不算合法编号；首尾空白另行拒绝。 */
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;
/** scope 的控制键，恰好这五个，允许任意键序。 */
const SCOPE_KEYS = ['branchId', 'chapterId', 'index', 'ledger', 'throughOrder'] as const;

function fail(code: LineTouchFailureCode): LineTouchResult {
  return { ok: false, code };
}

/** 非数组对象（仅用于普通对象判定的前置过滤）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只读自身数据字段：缺失、继承或访问器一律不读，返回 undefined 交给结构校验。 */
function dataField(record: Record<string, unknown>, key: string): { readonly value: unknown } | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (descriptor === undefined || !('value' in descriptor)) return undefined;
  return { value: descriptor.value };
}

/** 编号：非空、首尾无空白、无控制字符/行分隔符、最多 200 个 JS 单元；精确区分，不 trim 修复。 */
function isLabel(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_LABEL
    && value.trim() === value
    && !FORBIDDEN_IN_LABEL.test(value);
}

/** 章序：正安全整数（从 1 起）。 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * 只接受稠密数组：0..length-1 都是自身元素；空槽、非数组一律拒绝。
 * 逐个读出元素副本，数组自身额外属性不解读、不复制。
 */
function denseItems(value: unknown): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length: number = value.length;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) return undefined;
    items.push(value[index]);
  }
  return items;
}

/** 索引里本模块用到的章字段。 */
interface UsedChapter {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
}

/** 索引中本模块实际使用的字段与查找表。 */
interface UsedIndex {
  readonly projectId: string;
  /** 支线 id 出现次数；0 不存在、1 唯一。 */
  readonly branchCounts: ReadonlyMap<string, number>;
  /** 章节 id 出现次数；目标章须恰好一次。 */
  readonly chapterIdCounts: ReadonlyMap<string, number>;
  readonly chaptersById: ReadonlyMap<string, UsedChapter>;
  /** 同支同章序的章；键为 branchId + NUL + order（编号不允许 NUL，故不串键）。 */
  readonly chapterAt: ReadonlyMap<string, UsedChapter>;
  readonly chapterAtCounts: ReadonlyMap<string, number>;
}

/** 台账里本模块用到的接点字段（不读 pending、progress、引文、修订或说明）。 */
interface UsedCheckpoint {
  readonly branchId: string;
  readonly order: number;
  readonly chapterId: string;
}

interface UsedLine {
  readonly checkpoints: readonly UsedCheckpoint[];
}

/** 台账中本模块实际使用的字段。 */
interface UsedLedger {
  readonly projectId: string;
  readonly lines: readonly UsedLine[];
}

interface UsedScope {
  readonly index: UsedIndex;
  readonly ledger: UsedLedger | null;
  readonly branchId: string;
  readonly chapterId: string;
  readonly throughOrder: number;
}

/** 同支同章序的查找键。 */
function atKey(branchId: string, order: number): string {
  return `${branchId}\u0000${order}`;
}

/**
 * 读取并校验索引中本模块用到的部分：projectId、支线 id、章 id/branchId/order。
 * 其它业务字段（标题、文件、修订、记录表等）不读，也不重复 schema 校验。
 */
function readIndex(raw: unknown): UsedIndex | undefined {
  if (!isPlainObject(raw)) return undefined;

  const projectId = dataField(raw, 'projectId');
  if (projectId === undefined || !isLabel(projectId.value)) return undefined;

  const branchesField = dataField(raw, 'branches');
  if (branchesField === undefined) return undefined;
  const rawBranches = denseItems(branchesField.value);
  if (rawBranches === undefined) return undefined;
  const branchCounts = new Map<string, number>();
  for (const rawBranch of rawBranches) {
    if (!isPlainObject(rawBranch)) return undefined;
    const id = dataField(rawBranch, 'id');
    if (id === undefined || !isLabel(id.value)) return undefined;
    branchCounts.set(id.value, (branchCounts.get(id.value) ?? 0) + 1);
  }

  const chaptersField = dataField(raw, 'chapters');
  if (chaptersField === undefined) return undefined;
  const rawChapters = denseItems(chaptersField.value);
  if (rawChapters === undefined) return undefined;
  const chapters: UsedChapter[] = [];
  for (const rawChapter of rawChapters) {
    if (!isPlainObject(rawChapter)) return undefined;
    const id = dataField(rawChapter, 'id');
    const branchId = dataField(rawChapter, 'branchId');
    const order = dataField(rawChapter, 'order');
    if (id === undefined || !isLabel(id.value)
      || branchId === undefined || !isLabel(branchId.value)
      || order === undefined || !isPositiveSafeInteger(order.value)) {
      return undefined;
    }
    chapters.push({ id: id.value, branchId: branchId.value, order: order.value });
  }

  const chapterIdCounts = new Map<string, number>();
  const chaptersById = new Map<string, UsedChapter>();
  const chapterAt = new Map<string, UsedChapter>();
  const chapterAtCounts = new Map<string, number>();
  for (const chapter of chapters) {
    chapterIdCounts.set(chapter.id, (chapterIdCounts.get(chapter.id) ?? 0) + 1);
    if (!chaptersById.has(chapter.id)) chaptersById.set(chapter.id, chapter);
    const key = atKey(chapter.branchId, chapter.order);
    chapterAtCounts.set(key, (chapterAtCounts.get(key) ?? 0) + 1);
    if (!chapterAt.has(key)) chapterAt.set(key, chapter);
  }

  return { projectId: projectId.value, branchCounts, chapterIdCounts, chaptersById, chapterAt, chapterAtCounts };
}

/**
 * 读取并校验台账中本模块实际用到的部分：version、projectId、lines、每条线的 checkpoints，
 * 以及接点的 branchId、chapterOrder、basis.chapterId。台账本身是原解析器成功后的可信结果；
 * 这里只防住后续被替换或手改出来的错误形状，不重跑长度、引文、pending 等业务校验，
 * 也绝不读取 pending/progress/引文/修订。
 */
function readLedger(raw: unknown): UsedLedger | undefined {
  if (!isPlainObject(raw)) return undefined;

  const version = dataField(raw, 'version');
  if (version === undefined || version.value !== 1) return undefined;

  const projectId = dataField(raw, 'projectId');
  if (projectId === undefined || !isLabel(projectId.value)) return undefined;

  const linesField = dataField(raw, 'lines');
  if (linesField === undefined) return undefined;
  const rawLines = denseItems(linesField.value);
  if (rawLines === undefined) return undefined;

  const lines: UsedLine[] = [];
  for (const rawLine of rawLines) {
    if (!isPlainObject(rawLine)) return undefined;
    const checkpointsField = dataField(rawLine, 'checkpoints');
    if (checkpointsField === undefined) return undefined;
    const rawCheckpoints = denseItems(checkpointsField.value);
    // 原解析器要求每条线至少一个接点；空线不是可信任的台账形状。
    if (rawCheckpoints === undefined || rawCheckpoints.length === 0) return undefined;

    const checkpoints: UsedCheckpoint[] = [];
    for (const rawCheckpoint of rawCheckpoints) {
      if (!isPlainObject(rawCheckpoint)) return undefined;
      const branchId = dataField(rawCheckpoint, 'branchId');
      const order = dataField(rawCheckpoint, 'chapterOrder');
      const basis = dataField(rawCheckpoint, 'basis');
      if (branchId === undefined || !isLabel(branchId.value)
        || order === undefined || !isPositiveSafeInteger(order.value)
        || basis === undefined || !isPlainObject(basis.value)) {
        return undefined;
      }
      const chapterId = dataField(basis.value, 'chapterId');
      if (chapterId === undefined || !isLabel(chapterId.value)) return undefined;
      checkpoints.push({ branchId: branchId.value, order: order.value, chapterId: chapterId.value });
    }
    lines.push({ checkpoints });
  }

  return { projectId: projectId.value, lines };
}

/**
 * 校验 scope 的外形、精确控制键与五个字段，并读出本模块使用的索引/台账子结构。
 * 任何结构问题返回 undefined（调用方给 `invalid`），不读取未规定的键。
 */
function readScope(raw: unknown): UsedScope | undefined {
  if (!isPlainObject(raw)) return undefined;

  const keys: readonly PropertyKey[] = Reflect.ownKeys(raw);
  if (keys.length !== SCOPE_KEYS.length) return undefined;
  for (const key of SCOPE_KEYS) {
    if (!keys.includes(key)) return undefined;
  }

  const indexField = dataField(raw, 'index');
  const ledgerField = dataField(raw, 'ledger');
  const branchIdField = dataField(raw, 'branchId');
  const chapterIdField = dataField(raw, 'chapterId');
  const throughOrderField = dataField(raw, 'throughOrder');
  if (indexField === undefined || ledgerField === undefined
    || branchIdField === undefined || chapterIdField === undefined || throughOrderField === undefined) {
    return undefined;
  }
  if (!isLabel(branchIdField.value) || !isLabel(chapterIdField.value) || !isPositiveSafeInteger(throughOrderField.value)) {
    return undefined;
  }

  const index = readIndex(indexField.value);
  if (index === undefined) return undefined;

  let ledger: UsedLedger | null;
  if (ledgerField.value === null) {
    ledger = null;
  } else {
    const usedLedger = readLedger(ledgerField.value);
    if (usedLedger === undefined) return undefined;
    ledger = usedLedger;
  }

  return {
    index,
    ledger,
    branchId: branchIdField.value,
    chapterId: chapterIdField.value,
    throughOrder: throughOrderField.value,
  };
}

/**
 * 列出改旧章时哪些显式情节线需要回看（只读、同步、纯函数、不改输入）。
 *
 * scope 的五个自有数据字段为 `index`、`ledger`、`branchId`、`chapterId`、`throughOrder`。
 * 成功只返回 `{ok:true, items}`；失败只返回 `{ok:false, code}`，码为
 * `invalid`、`scope`、`stale` 或 `limit`。`items` 按 `ledger.lines` 原序，一条线一项，
 * 不含标题、线 id、章号、引文、进度、待办或任何正文，也不证明后文已被写坏。
 *
 * @param scope 未知形状的只读输入（不会被改写）。
 * @returns 成功 `{ok:true, items:[{kind:'checkpoint', at, laterOrders}]}`；失败 `{ok:false, code}`。
 */
export function collectLineTouches(scope: unknown): LineTouchResult {
  try {
    const parsed = readScope(scope);
    if (parsed === undefined) return fail('invalid');

    const { index, ledger, branchId, chapterId, throughOrder } = parsed;

    // 章位范围：支线、目标章与截止章序都须在本支真实存在，目标不得晚于截止。
    if (index.branchCounts.get(branchId) !== 1) return fail('scope');
    if (index.chapterIdCounts.get(chapterId) !== 1) return fail('scope');
    const target = index.chaptersById.get(chapterId);
    if (target === undefined || target.branchId !== branchId) return fail('scope');
    const throughKey = atKey(branchId, throughOrder);
    if (index.chapterAtCounts.get(throughKey) !== 1) return fail('scope');
    if (throughOrder < target.order) return fail('scope');

    // 未配置台账：章位范围已核过，正常返回空列表，A 另行区分未配置。
    if (ledger === null) return { ok: true, items: [] };

    // 非空台账必须属于当前作品；异项目 scope。
    if (ledger.projectId !== index.projectId) return fail('scope');

    const targetOrder = target.order;
    const targetChapterId = target.id;
    const items: LineTouch[] = [];

    for (const [at, line] of ledger.lines.entries()) {
      // 只看同支接点；别支接点不读、不选、不列。保留台账原下标与原序。
      const sameBranch: UsedCheckpoint[] = [];
      for (const checkpoint of line.checkpoints) {
        if (checkpoint.branchId === branchId) sameBranch.push(checkpoint);
      }
      if (sameBranch.length === 0) continue;

      // 一条线同一支同一章不许重复（含目标章与未来章序）；否则目标接点不唯一。
      const seenOrders = new Set<number>();
      for (const checkpoint of sameBranch) {
        if (seenOrders.has(checkpoint.order)) return fail('stale');
        seenOrders.add(checkpoint.order);
      }

      // 章序与章号双向校对：
      // - 同支接点声明目标章序，却引别章 → 矛盾；
      // - 同支接点引目标章，却声明别的章序（早于目标或写在上限外同样算）→ 矛盾。
      let targetHits = 0;
      for (const checkpoint of sameBranch) {
        if (checkpoint.order === targetOrder) {
          if (checkpoint.chapterId !== targetChapterId) return fail('stale');
          targetHits += 1;
        } else if (checkpoint.chapterId === targetChapterId) {
          return fail('stale');
        }
      }
      // 没有目标章序显式接点的线不选；其后续缺章也不影响本次结果。
      if (targetHits === 0) continue;

      // 收目标后且截止内的同支接点章序：章序与章号须在索引中一一对应。
      // 未来（> throughOrder）与别支接点不读账、不列；目标章旧修订不在此判断，交 A 比较。
      const laterOrders: number[] = [];
      for (const checkpoint of sameBranch) {
        if (checkpoint.order <= targetOrder || checkpoint.order > throughOrder) continue;
        const key = atKey(branchId, checkpoint.order);
        const chapter = index.chapterAt.get(key);
        if (index.chapterAtCounts.get(key) !== 1 || chapter === undefined || chapter.id !== checkpoint.chapterId) {
          return fail('stale');
        }
        laterOrders.push(checkpoint.order);
      }
      laterOrders.sort((left, right) => left - right);
      if (laterOrders.length > MAX_LATER_ORDERS) return fail('limit');
      if (items.length >= MAX_TOUCHES) return fail('limit');

      items.push({ kind: 'checkpoint', at, laterOrders });
    }

    return { ok: true, items };
  } catch {
    // 代理、撤销代理、异常 getter 或任何底层异常：不向调用方泄漏原生异常或异常信息。
    return fail('invalid');
  }
}
