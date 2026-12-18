/**
 * 并行 12｜V 回看清单投影（只读、同步、纯函数）。
 *
 * 输入精确 `{result,throughOrder,editLine}`，其中 result 是 11 `previewRevisionImpact`
 * 的实际预检返回。先把完整结果逐项核完（枚举、行号、laterOrders、条数、台账与截止
 * 范围），再把“前后同一行的 unique_again”折叠进 sameLineCount，其余项按旧序保留。
 * reviewOrders 只由保留项的 laterOrders 求去重升序并集。
 *
 * 边界：
 * - 不读文件、不联网、不触发访问器、不改写输入；返回的对象与数组都是新引用。
 * - 11 的精确两键失败原样返回新对象；动态消息、未知码、坏结构一律 invalid。
 * - items > 256、单项 laterOrders > 64、合计 > 1024 或折叠前计数越界一律 limit，不截取。
 * - 只折叠同线 unique_again，不合并同句的多个正式用途，不排序 items，不输出 at。
 */

/** 对外固定失败码（V 自己只产生 invalid 与 limit，其余来自 11 的精确透传）。 */
type FailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit';

/** 固定类别枚举，与共用契约一致。 */
type RevisionKind =
  | 'acquired'
  | 'knowledge_update'
  | 'attitude'
  | 'awareness_update'
  | 'cause_link'
  | 'holder'
  | 'holding_state'
  | 'promise_start'
  | 'promise_update'
  | 'checkpoint';

/** 固定状态枚举，与共用契约一致。 */
type RevisionState = 'unique_again' | 'removed' | 'repeated' | 'prior_unverified' | 'linked';

/** 统一失败只有两键。 */
interface RevisionFailure {
  readonly ok: false;
  readonly code: FailureCode;
}

/** 对外显示的一项：精确五键，不含 at。 */
interface RevisionReportItem {
  readonly kind: RevisionKind;
  readonly state: RevisionState;
  readonly beforeLine: number | null;
  readonly afterLine: number | null;
  readonly laterOrders: readonly number[];
}

/** V 的成功报告：精确九键。 */
interface RevisionReportSuccess {
  readonly ok: true;
  readonly order: number;
  readonly throughOrder: number;
  readonly editLine: number;
  readonly changed: boolean;
  readonly ledger: 'absent' | 'present';
  readonly sameLineCount: number;
  readonly items: readonly RevisionReportItem[];
  readonly reviewOrders: readonly number[];
}

type RevisionReportResult = RevisionReportSuccess | RevisionFailure;

const KINDS: ReadonlySet<string> = new Set<RevisionKind>([
  'acquired',
  'knowledge_update',
  'attitude',
  'awareness_update',
  'cause_link',
  'holder',
  'holding_state',
  'promise_start',
  'promise_update',
  'checkpoint',
]);

const STATES: ReadonlySet<string> = new Set<RevisionState>([
  'unique_again',
  'removed',
  'repeated',
  'prior_unverified',
  'linked',
]);

const FAILURE_CODES: ReadonlySet<string> = new Set<FailureCode>(['invalid', 'scope', 'stale', 'read', 'limit']);

const INPUT_KEYS = ['result', 'throughOrder', 'editLine'] as const;
const SUCCESS_KEYS = ['ok', 'order', 'changed', 'ledger', 'items'] as const;
const FAILURE_KEYS = ['ok', 'code'] as const;
const ITEM_KEYS = ['kind', 'state', 'beforeLine', 'afterLine', 'laterOrders'] as const;

const MAX_ITEMS = 256;
const MAX_LATER_PER_ITEM = 64;
const MAX_LATER_TOTAL = 1024;

/** 正安全整数：章序、行号、laterOrders 的唯一合法数字口径。 */
function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** 普通对象或空原型对象；数组、日期、类实例与代理异常都按非普通处理。 */
function isPlainRecord(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/**
 * 读取精确自有可枚举数据字段：不触发 getter，不接受多余键、符号键、非枚举键或访问器。
 * @param value 未知候选对象。
 * @param expected 精确键白名单（全部必填）。
 * @returns 字段值表；任一结构不合规返回 undefined。
 */
function readExactRecord(value: unknown, expected: readonly string[]): ReadonlyMap<string, unknown> | undefined {
  if (!isPlainRecord(value)) return undefined;
  try {
    if (Object.getOwnPropertySymbols(value).length > 0) return undefined;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== expected.length) return undefined;
    const values = new Map<string, unknown>();
    for (const name of names) {
      if (!expected.includes(name)) return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
        return undefined;
      }
      values.set(name, descriptor.value);
    }
    for (const name of expected) {
      if (!values.has(name)) return undefined;
    }
    return values;
  } catch {
    return undefined;
  }
}

type ArrayRead =
  | { readonly ok: true; readonly values: readonly unknown[] }
  | { readonly ok: false; readonly code: 'invalid' | 'limit' };

/**
 * 严格读取数组：拒绝空洞、附键（含符号键与非枚举键）与访问器元素，不触发 getter。
 * 先核完整形状，再判断数量上限；坏数组始终 invalid，合规但超量才是 limit。
 * @param value 未知候选数组。
 * @param max 允许的最大元素数。
 * @returns 元素值列表或固定失败码。
 */
function readDenseArray(value: unknown, max: number): ArrayRead {
  try {
    if (!Array.isArray(value)) return { ok: false, code: 'invalid' };
    if (Object.getOwnPropertySymbols(value).length > 0) return { ok: false, code: 'invalid' };
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (lengthDescriptor === undefined || !('value' in lengthDescriptor)
      || typeof lengthDescriptor.value !== 'number'
      || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0) {
      return { ok: false, code: 'invalid' };
    }
    const length = lengthDescriptor.value;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== length + 1) return { ok: false, code: 'invalid' };
    const values: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
        return { ok: false, code: 'invalid' };
      }
      values.push(descriptor.value);
    }
    if (length > max) return { ok: false, code: 'limit' };
    return { ok: true, values };
  } catch {
    return { ok: false, code: 'invalid' };
  }
}

/** 核对一条行的类型；只做固定枚举与行号配对，不推断文学含义。 */
function isValidItemShape(
  kind: string,
  state: string,
  beforeLine: unknown,
  afterLine: unknown,
): boolean {
  // 仅 cause_link ↔ linked，二者互为必要条件。
  if ((kind === 'cause_link') !== (state === 'linked')) return false;
  switch (state) {
    case 'linked':
    case 'prior_unverified':
      return beforeLine === null && afterLine === null;
    case 'removed':
    case 'repeated':
      return isPositiveInteger(beforeLine) && afterLine === null;
    case 'unique_again':
      return isPositiveInteger(beforeLine) && isPositiveInteger(afterLine);
    default:
      return false;
  }
}

/**
 * 校验 11 的成功结果并折叠为 V 报告。任何坏项都使整份拒绝，不跳过、不隐去。
 * @param view 已确认精确五键的 result 字段表。
 * @param throughOrder 截止章序（正安全整数）。
 * @param editLine 试改起始行（正安全整数）。
 * @returns 固定成功报告或固定失败。
 */
function projectSuccess(
  view: ReadonlyMap<string, unknown>,
  throughOrder: number,
  editLine: number,
): RevisionReportResult {
  const order = view.get('order');
  const changed = view.get('changed');
  const ledger = view.get('ledger');
  if (!isPositiveInteger(order) || order > throughOrder) return { ok: false, code: 'invalid' };
  if (typeof changed !== 'boolean') return { ok: false, code: 'invalid' };
  if (ledger !== 'absent' && ledger !== 'present') return { ok: false, code: 'invalid' };

  const rawItems = readDenseArray(view.get('items'), MAX_ITEMS);
  if (!rawItems.ok) return { ok: false, code: rawItems.code };

  // 第一遍：逐项核完整份结果（包括之后会被折叠的项），记录 sameLineCount 候选。
  const validated: RevisionReportItem[] = [];
  let laterTotal = 0;
  for (const rawItem of rawItems.values) {
    const item = readExactRecord(rawItem, ITEM_KEYS);
    if (item === undefined) return { ok: false, code: 'invalid' };
    const kind = item.get('kind');
    const state = item.get('state');
    if (typeof kind !== 'string' || !KINDS.has(kind)) return { ok: false, code: 'invalid' };
    if (typeof state !== 'string' || !STATES.has(state)) return { ok: false, code: 'invalid' };
    if (ledger === 'absent' && kind === 'checkpoint') return { ok: false, code: 'invalid' };

    const beforeLine = item.get('beforeLine');
    const afterLine = item.get('afterLine');
    if (!isValidItemShape(kind, state, beforeLine, afterLine)) return { ok: false, code: 'invalid' };
    // changed:false 只允许 linked、prior_unverified 与前后同一行的 unique_again。
    if (changed === false
      && state !== 'linked'
      && state !== 'prior_unverified'
      && !(state === 'unique_again' && beforeLine === afterLine)) {
      return { ok: false, code: 'invalid' };
    }

    const rawLater = readDenseArray(item.get('laterOrders'), MAX_LATER_PER_ITEM);
    if (!rawLater.ok) return { ok: false, code: rawLater.code };
    laterTotal += rawLater.values.length;
    if (laterTotal > MAX_LATER_TOTAL) return { ok: false, code: 'limit' };

    const laterOrders: number[] = [];
    let previous = order;
    for (const rawOrder of rawLater.values) {
      if (!isPositiveInteger(rawOrder)) return { ok: false, code: 'invalid' };
      if (rawOrder <= order || rawOrder > throughOrder || rawOrder <= previous) {
        return { ok: false, code: 'invalid' };
      }
      previous = rawOrder;
      laterOrders.push(rawOrder);
    }

    validated.push({
      kind: kind as RevisionKind,
      state: state as RevisionState,
      beforeLine: beforeLine as number | null,
      afterLine: afterLine as number | null,
      laterOrders,
    });
  }

  // 第二遍（全量通过后才折叠）：同线 unique_again 只计数；其余项按旧序保留。
  let sameLineCount = 0;
  const items: RevisionReportItem[] = [];
  const review = new Set<number>();
  for (const item of validated) {
    if (item.state === 'unique_again' && item.beforeLine === item.afterLine) {
      sameLineCount += 1;
      continue;
    }
    items.push(item);
    for (const laterOrder of item.laterOrders) review.add(laterOrder);
  }
  if (sameLineCount + items.length > MAX_ITEMS) return { ok: false, code: 'limit' };
  const reviewOrders = [...review].sort((left, right) => left - right);

  return {
    ok: true,
    order,
    throughOrder,
    editLine,
    changed,
    ledger,
    sameLineCount,
    items,
    reviewOrders,
  };
}

/**
 * 校验 11 的结果：精确两键失败原样返回新对象；其余分支按成功结果全量校验。
 * @param result 11 的预检返回。
 * @param throughOrder 截止章序。
 * @param editLine 试改起始行。
 * @returns 固定成功报告或固定失败。
 */
function projectResult(result: unknown, throughOrder: number, editLine: number): RevisionReportResult {
  const success = readExactRecord(result, SUCCESS_KEYS);
  if (success !== undefined) {
    if (success.get('ok') !== true) return { ok: false, code: 'invalid' };
    return projectSuccess(success, throughOrder, editLine);
  }
  const failure = readExactRecord(result, FAILURE_KEYS);
  if (failure !== undefined) {
    const ok = failure.get('ok');
    const code = failure.get('code');
    if (ok !== false || typeof code !== 'string' || !FAILURE_CODES.has(code)) {
      return { ok: false, code: 'invalid' };
    }
    // 原样返回固定两键的新对象，绝不回传输入引用或额外动态消息。
    return { ok: false, code: code as FailureCode };
  }
  return { ok: false, code: 'invalid' };
}

/**
 * V 回看清单投影：同步纯函数，不读文件、不联网、不触发访问器、不改写输入。
 * @param input 精确 `{result,throughOrder,editLine}`。
 * @returns 成功 `{ok:true,order,throughOrder,editLine,changed,ledger,sameLineCount,items,reviewOrders}`；
 *   失败统一 `{ok:false,code}`。11 的五种固定失败码原样透传，V 自身只产生 invalid 与 limit。
 */
export function projectRevisionReport(input: unknown): RevisionReportResult {
  try {
    const top = readExactRecord(input, INPUT_KEYS);
    if (top === undefined) return { ok: false, code: 'invalid' };
    const throughOrder = top.get('throughOrder');
    const editLine = top.get('editLine');
    if (!isPositiveInteger(throughOrder) || !isPositiveInteger(editLine)) {
      return { ok: false, code: 'invalid' };
    }
    return projectResult(top.get('result'), throughOrder, editLine);
  } catch {
    return { ok: false, code: 'invalid' };
  }
}
