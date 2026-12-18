/**
 * R｜旧章改写预检：关系变化与“知道这件事”的后续章位（并行 11）。
 *
 * 只读、同步、纯函数层：给定显式作品支线、拟改的原章与截止章序，从
 * `index.relationshipRecords` 里列出该章明确依据的关系事件，以及关系独有的
 * 原因链接（`cause_link`），供主控回查与回包。本模块不改正文，不判断改稿
 * 是否已经写坏后文，也不证明后文已经复核通过。
 *
 * 边界：
 * - 只读 `index.relationshipRecords`；故事记录、知识记录、情节线台账与正文
 *   一律不读。记录必须在同一显式支线；缺支线或异支不借，两个方向也不互认。
 * - 目标章每条明确依据（basis.chapterId 就是目标章）一项：无 previousRecordId
 *   是 `attitude`，有则是 `awareness_update`；标签只表示登记阶段，不判目标
 *   是否知道原因，也不按 knownByTarget 过滤。
 * - 关系身份只认同支同 relationshipId。截止内初次记录（无 previousRecordId）是方向
 *   holder→target 与 aspect 的基准；没有无 previousRecordId 的记录时取该支该号
 *   截止内最先出现的记录为基准。同支该号、依据章序不晚于截止的记录（含目标章之前、
 *   目标章本身与目标后）只要任一与基准不符，整线 `stale`；截止后记录不参与
 *   一致性判断。
 * - `laterOrders` 只收同支同 relationshipId 在目标章之后、截止及之前的依据章序，
 *   去重升序，不含目标章；不看数组先后、文本与时间。
 * - 间接 `cause_link`：该关系没有任何目标章直接事件，且无 previousRecordId 的
 *   初次记录 causeChapterId 明确等于目标章、其依据章序在 (目标.order, throughOrder]
 *   时，才在初次记录位置发一项；追加记录继承 causeChapterId 不重复，有直接事件
 *   时完全省略，早于目标章或晚于截止的初次记录不命中。
 * - 依据章缺失、索引找不到或指向别支：只要该关系有目标章直接命中或符合间接
 *   候选，整线 `stale`，不能把无法定位的记录当成“范围外”。无命中且非候选的
 *   关系不受其缺章影响。
 * - 结构问题（scope 形状、编号、章序、index 数组稠密性、本线所用记录字段）整份
 *   `invalid`；支线/目标章/截止章范围不符 `scope`；每线最多 128 项、每项最多
 *   64 个不同 laterOrders，超限 `limit`。成功项严格只有 kind/at/laterOrders；
 *   失败只有 ok/code，不回显原因、引文、人物、关系号或任何正文。
 */

import type { PlotlineLedger } from './plotline-ledger.js';
import type { ProjectIndex } from './project.js';

/** 一条关系命中的类别：初次态度、后来获知，或关系独有的原因链接。 */
export type RelationTouchKind = 'attitude' | 'awareness_update' | 'cause_link';

/** 对外的一项命中；at 为该记录在 relationshipRecords 中的原下标。 */
export interface RelationTouch {
  readonly kind: RelationTouchKind;
  readonly at: number;
  readonly laterOrders: readonly number[];
}

/** 失败码：结构非法、范围不符、依据/身份悬空或冲突、超限。 */
export type RelationFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';

/** 成功只给 items；失败只给固定 code，不带诊断或原数据。 */
export type RelationResult =
  | { readonly ok: true; readonly items: readonly RelationTouch[] }
  | { readonly ok: false; readonly code: RelationFailureCode };

/** 主控内部构造的只读调用范围；五个字段必有。 */
export type Scope = {
  readonly index: ProjectIndex;
  readonly ledger: PlotlineLedger | null;
  readonly branchId: string;
  readonly chapterId: string;
  readonly throughOrder: number;
};

/** 与共用契约同名的类型别名。 */
export type Touch = RelationTouch;
export type Result = RelationResult;

/** 本线最多输出的命中条数。 */
const MAX_TOUCHES = 128;
/** 每条命中最多携带的不同后续章序数。 */
const MAX_LATER_ORDERS = 64;
/** 编号最长 JS 单元数。 */
const MAX_ID_UNITS = 200;
/** 人物名最长 JS 单元数。 */
const MAX_PERSON_UNITS = 80;
/** C0、DEL、C1 控制字符与行/段分隔符都不算干净编号或人名。 */
const FORBIDDEN_LABEL = /[\p{Cc}\u2028\u2029]/u;
/** 五个控制键，缺一、多一或来自别处都不接受。 */
const SCOPE_KEYS: readonly string[] = ['index', 'ledger', 'branchId', 'chapterId', 'throughOrder'];
const SCOPE_KEY_SET: ReadonlySet<string> = new Set(SCOPE_KEYS);

interface RawScope {
  readonly index: unknown;
  readonly ledger: unknown;
  readonly branchId: unknown;
  readonly chapterId: unknown;
  readonly throughOrder: unknown;
}

interface ChapterRow {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
}

interface BranchRow {
  readonly id: string;
}

interface IndexData {
  readonly chapters: readonly ChapterRow[];
  readonly branches: readonly BranchRow[];
  readonly records: readonly Record<string, unknown>[];
}

interface LineEvent {
  readonly at: number;
  readonly relationshipId: string;
  readonly holder: string;
  readonly target: string;
  readonly aspect: string;
  readonly previous: boolean;
  readonly cause: string | undefined;
  readonly basisId: string;
  /** 同支章序；依据章缺失或指向别支时为 null。 */
  readonly order: number | null;
}

function fail(code: RelationFailureCode): RelationResult {
  return { ok: false, code };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象：只接受 Object.prototype 或 null 原型。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只读自身键；继承字段、未声明字段与空槽不解读。 */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 编号：非空、首尾无空白、无控制字符或行分隔符、最多 200 JS 单元；不 trim 修复。 */
function isId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_ID_UNITS
    && value.trim() === value
    && !FORBIDDEN_LABEL.test(value);
}

/** 人物名：与编号同口径，但上限 80 JS 单元。 */
function isPersonName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_PERSON_UNITS
    && value.trim() === value
    && !FORBIDDEN_LABEL.test(value);
}

/** 关系维度按不透明文本比较；不在这里重复枚举校验，以免把冲突误判成结构坏。 */
function isAspectText(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && !FORBIDDEN_LABEL.test(value);
}

/** 章序：正安全整数（从 1 起）。 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** 只接受 0..length-1 都为自身元素的稠密数组。 */
function isDenseArray(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return true;
}

/**
 * 读取 scope：必须普通或空原型对象，恰好五个自有可枚举数据键，无访问器、
 * symbol、继承控制键或多余键。只用属性描述符取值，不触发 getter。
 */
function readScope(scope: unknown): RawScope | undefined {
  if (!isPlainObject(scope)) return undefined;
  const keys = Reflect.ownKeys(scope);
  if (keys.length !== SCOPE_KEYS.length) return undefined;
  const values = new Map<string, unknown>();
  for (const key of keys) {
    if (typeof key !== 'string' || !SCOPE_KEY_SET.has(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(scope, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    values.set(key, descriptor.value);
  }
  return {
    index: values.get('index'),
    ledger: values.get('ledger'),
    branchId: values.get('branchId'),
    chapterId: values.get('chapterId'),
    throughOrder: values.get('throughOrder'),
  };
}

/**
 * 读取本线实际使用的索引字段：分支、章节与关系记录表。
 * 不校验其它内层业务字段；但本线要用的编号、章序与数组稠密性先自检。
 */
function readIndex(raw: unknown): IndexData | undefined {
  if (!isRecord(raw)) return undefined;
  const rawChapters = own(raw, 'chapters');
  const rawBranches = own(raw, 'branches');
  const rawRecords = own(raw, 'relationshipRecords');
  if (!isDenseArray(rawChapters) || !isDenseArray(rawBranches) || !isDenseArray(rawRecords)) return undefined;

  const chapters: ChapterRow[] = [];
  for (const item of rawChapters) {
    if (!isPlainObject(item)) return undefined;
    const id = own(item, 'id');
    const branchId = own(item, 'branchId');
    const order = own(item, 'order');
    if (!isId(id) || !isId(branchId) || !isPositiveSafeInteger(order)) return undefined;
    chapters.push({ id, branchId, order });
  }

  const branches: BranchRow[] = [];
  for (const item of rawBranches) {
    if (!isPlainObject(item)) return undefined;
    const id = own(item, 'id');
    if (!isId(id)) return undefined;
    branches.push({ id });
  }

  const records: Record<string, unknown>[] = [];
  for (const item of rawRecords) {
    if (!isPlainObject(item)) return undefined;
    records.push(item);
  }

  return { chapters, branches, records };
}

function trace(scope: unknown): RelationResult {
  const rawScope = readScope(scope);
  if (rawScope === undefined) return fail('invalid');

  const { index: rawIndex, ledger, branchId, chapterId, throughOrder } = rawScope;
  // 本线不读台账内容；只核对 scope 五字段的形状，null 表示未配置。
  if (!isId(branchId) || !isId(chapterId) || !isPositiveSafeInteger(throughOrder)) return fail('invalid');
  if (ledger !== null && !isPlainObject(ledger)) return fail('invalid');

  const index = readIndex(rawIndex);
  if (index === undefined) return fail('invalid');

  // 范围：先核支线与目标章 id，再取目标章真实章序；截止章序必须在本支存在且不早于目标。
  if (!index.branches.some(branch => branch.id === branchId)) return fail('scope');
  const targets = index.chapters.filter(chapter => chapter.id === chapterId);
  if (targets.length !== 1) return fail('scope');
  const target = targets[0];
  if (target === undefined) return fail('scope');
  if (target.branchId !== branchId) return fail('scope');
  const cutoffs = index.chapters.filter(chapter => chapter.branchId === branchId && chapter.order === throughOrder);
  if (cutoffs.length !== 1) return fail('scope');
  if (throughOrder < target.order) return fail('scope');

  // 依据章解析：同 id 重复时视为无法唯一解析（目标章与截止章另已核唯一）。
  const chapterById = new Map<string, ChapterRow | null>();
  for (const chapter of index.chapters) {
    chapterById.set(chapter.id, chapterById.has(chapter.id) ? null : chapter);
  }

  const events: LineEvent[] = [];
  for (let at = 0; at < index.records.length; at += 1) {
    const record = index.records[at];
    if (record === undefined) return fail('invalid');
    // 只认显式同支记录；缺支线与异支不借，也不读其业务字段。
    if (own(record, 'branchId') !== branchId) continue;

    const relationshipId = own(record, 'relationshipId');
    const holder = own(record, 'holder');
    const targetPerson = own(record, 'target');
    const aspect = own(record, 'aspect');
    if (!isId(relationshipId) || !isPersonName(holder) || !isPersonName(targetPerson) || !isAspectText(aspect)) {
      return fail('invalid');
    }

    const previousRaw = own(record, 'previousRecordId');
    let previous = false;
    if (previousRaw !== undefined) {
      if (!isId(previousRaw)) return fail('invalid');
      previous = true;
    }

    const causeRaw = own(record, 'causeChapterId');
    let cause: string | undefined;
    if (causeRaw !== undefined) {
      if (!isId(causeRaw)) return fail('invalid');
      cause = causeRaw;
    }

    const basis = own(record, 'basis');
    if (!isPlainObject(basis)) return fail('invalid');
    const basisId = own(basis, 'chapterId');
    if (!isId(basisId)) return fail('invalid');

    const basisChapter = chapterById.get(basisId);
    const order = basisChapter === undefined || basisChapter === null || basisChapter.branchId !== branchId
      ? null
      : basisChapter.order;

    events.push({ at, relationshipId, holder, target: targetPerson, aspect, previous, cause, basisId, order });
  }

  // 按 relationshipId 收同支线；Map 按首次出现顺序分组，事件仍保原下标。
  const grouped = new Map<string, LineEvent[]>();
  for (const event of events) {
    const line = grouped.get(event.relationshipId);
    if (line === undefined) grouped.set(event.relationshipId, [event]);
    else line.push(event);
  }

  const touches: RelationTouch[] = [];
  for (const line of grouped.values()) {
    // 先限制章位，再找身份基准。无法定位的事件仍参与缺证判断，不能当作未来事件滤掉。
    const visible = line.filter(event => event.order === null || event.order <= throughOrder);
    const direct = visible.filter(event => event.basisId === chapterId);
    const hasDirect = direct.length > 0;
    const origins = visible.filter(event => !event.previous);
    let indirect: LineEvent | undefined;
    if (!hasDirect) {
      const linked = origins.some(event => event.cause === chapterId
        && (event.order === null || event.order > target.order));
      if (!linked) continue;
      // 间接关联只能取唯一初次记录。不能因数组次序不同，有时列一条、有时完全漏掉。
      if (origins.length !== 1) return fail('stale');
      indirect = origins[0];
    }
    if (visible.some(event => event.order === null)) return fail('stale');
    const baseline = origins[0] ?? visible[0];
    if (baseline === undefined) continue;

    // 身份一致性：同支该号、依据章序 <= 截止的记录（含目标前、目标章、目标后）必须与基准一致。
    for (const event of visible) {
      if (event.holder !== baseline.holder || event.target !== baseline.target || event.aspect !== baseline.aspect) {
        return fail('stale');
      }
    }

    // laterOrders：同支该号在目标后、截止内的依据章序，去重升序；不看数组先后。
    const orderSet = new Set<number>();
    for (const event of visible) {
      if (event.order !== null && event.order > target.order) orderSet.add(event.order);
    }
    const laterOrders = Array.from(orderSet).sort((left, right) => left - right);
    if (laterOrders.length > MAX_LATER_ORDERS) return fail('limit');

    if (hasDirect) {
      for (const event of direct) {
        touches.push({
          kind: event.previous ? 'awareness_update' : 'attitude',
          at: event.at,
          laterOrders: laterOrders.slice(),
        });
        if (touches.length > MAX_TOUCHES) return fail('limit');
      }
    } else if (indirect !== undefined) {
      touches.push({ kind: 'cause_link', at: indirect.at, laterOrders: laterOrders.slice() });
      if (touches.length > MAX_TOUCHES) return fail('limit');
    }
  }

  touches.sort((left, right) => left.at - right.at);
  return { ok: true, items: touches };
}

/**
 * 列出改写目标旧章时值得回看的关系事件与原因链接（只读、同步、纯函数）。
 *
 * @param scope 主控内部构造的范围；普通或空原型对象，恰含 index、ledger、
 *   branchId、chapterId、throughOrder。输入不会被修改，结果不共享可变数组。
 * @returns 成功 `{ok:true, items:[{kind,at,laterOrders}]}`（按原关系表下标升序）；
 *   失败只有 `{ok:false, code:'invalid'|'scope'|'stale'|'limit'}`。
 */
export function collectRelationTouches(scope: unknown): RelationResult {
  try {
    return trace(scope);
  } catch {
    // 恶意 getter、代理或任何底层异常：不抛原生异常，按结构非法处理。
    return fail('invalid');
  }
}
