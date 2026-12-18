/**
 * 并行 12｜R：把 V 已投影的旧章试改结果固定渲染为主笔可读的回看提示。
 *
 * 本模块只导出同步纯函数 renderRevisionReport；无 I/O、无副作用、不抛异常，
 * 不接受渲染以外的输入，也不从模型文字、错误消息、原始参数中取任何字词。
 * 回包永远只有一个 text 内容块：
 * - 合法的 V 成功报告按固定中文模板逐项列出业务类别、旧/拟行号与后续章序；
 * - 已知的七种两键失败各用一条不同的固定短句；
 * - 其余任何坏值（结构、枚举、行号、条数、状态矛盾、未折叠的同一行
 *   unique_again、reviewOrders 并集不符、额外字段、symbol、访问器、异常
 *   getter、稀疏数组或数组附键等）一律只回固定“无法确认、未写入”提示。
 *
 * 校验只读取自有数据属性描述符，不触发 getter；普通对象/空原型对象可接受，
 * 数组必须稠密且没有额外自有键。输入从不被修改，每次返回新的数组与块。
 * 渲染上只使用通过校验的数字、布尔、固定枚举与固定中文。
 */

import type { DshContentBlock } from './dsh-types.js';

/** 失败码：与共用契约一致，也含 P/A 直接交来的 missing/multiple。 */
const FAILURE_CODES = ['invalid', 'scope', 'stale', 'read', 'limit', 'missing', 'multiple'] as const;
type FailureCode = (typeof FAILURE_CODES)[number];

/** 业务类别（kind）：只接受共用契约的固定枚举。 */
const KIND_NAMES = [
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
] as const;
type Kind = (typeof KIND_NAMES)[number];

/** 结果状态（state）：只接受共用契约的固定枚举。 */
const STATE_NAMES = ['unique_again', 'removed', 'repeated', 'prior_unverified', 'linked'] as const;
type State = (typeof STATE_NAMES)[number];

type LedgerFlag = 'absent' | 'present';

/** 所有坏值的唯一回包文字。 */
const CANNOT_CONFIRM = '试改结果无法确认，未写入。';

/** 七类已知失败各一条不同的固定短句；不得从输入里拼字。 */
const FAILURE_TEXTS: ReadonlyMap<FailureCode, string> = new Map<FailureCode, string>([
  ['invalid', '试改输入或预检结果不合法，未写入。'],
  ['scope', '本次试改不在可核对范围内，未写入。'],
  ['stale', '已核对的依据或上下文发生变化，未写入。'],
  ['read', '读取旧章或旧依据时发生异常，未写入。'],
  ['limit', '影响项或后续章位超出可显示上限，未写入。'],
  ['missing', '旧章中找不到原句，未写入。\n请缩小到本章或带上足够上下文再核，不提供自动替换。'],
  ['multiple', '旧章中原句不唯一，未写入。\n请缩小到本章或带上足够上下文再核，不提供自动替换。'],
]);

/** 固定业务类别中文名；括号内保留固定枚举，便于对照共用契约。 */
const KIND_LABELS: ReadonlyMap<Kind, string> = new Map<Kind, string>([
  ['acquired', '初次获知'],
  ['knowledge_update', '获知更新'],
  ['attitude', '关系态度'],
  ['awareness_update', '关系后来获知'],
  ['cause_link', '关系原因链接'],
  ['holder', '持有者变更'],
  ['holding_state', '物件状态变化'],
  ['promise_start', '承诺开始'],
  ['promise_update', '承诺更新'],
  ['checkpoint', '情节线接点'],
]);

const KIND_SET: ReadonlySet<string> = new Set<string>(KIND_NAMES);
const STATE_SET: ReadonlySet<string> = new Set<string>(STATE_NAMES);

const FAILURE_KEYS = ['ok', 'code'] as const;
const REPORT_KEYS = [
  'ok',
  'order',
  'throughOrder',
  'editLine',
  'changed',
  'ledger',
  'sameLineCount',
  'items',
  'reviewOrders',
] as const;
const ITEM_KEYS = ['kind', 'state', 'beforeLine', 'afterLine', 'laterOrders'] as const;

/** 共用契约的显示上限。 */
const MAX_ITEMS = 256;
const MAX_FOLDED_PLUS_ITEMS = 256;
const MAX_LATER_PER_ITEM = 64;
const MAX_LATER_TOTAL = 1024;
const MAX_REVIEW_ORDERS = 1024;

interface ValidItem {
  readonly kind: Kind;
  readonly state: State;
  readonly beforeLine: number | null;
  readonly afterLine: number | null;
  readonly laterOrders: readonly number[];
}

function block(text: string): DshContentBlock[] {
  return [{ type: 'text', text }];
}

function cannotConfirm(): DshContentBlock[] {
  return block(CANNOT_CONFIRM);
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 只接受普通对象或空原型对象的精确自有键、可枚举数据字段；绝不调用 getter。 */
function readExactObject(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const expected = new Set<string>(keys);
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length !== expected.size) return undefined;
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const ownKey of ownKeys) {
      if (typeof ownKey !== 'string' || !expected.has(ownKey)) return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(value, ownKey);
      if (descriptor === undefined) return undefined;
      // 访问器（哪怕 get 返回合法值或 get 为 undefined）一律拒绝，且不触发它。
      if ('get' in descriptor || 'set' in descriptor) return undefined;
      if (descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
      result[ownKey] = descriptor.value;
    }
    return result;
  } catch {
    return undefined;
  }
}

/**
 * 只接受稠密数组：自有键只能是 0..length-1 与 length，元素必须是非枚举为真的数据字段。
 * 空洞、数组附键、symbol 键、访问器元素与超长数组都整份拒绝。
 */
function readDenseArray(value: unknown, maxLength: number): unknown[] | undefined {
  try {
    if (!Array.isArray(value)) return undefined;
    const ownKeys = Reflect.ownKeys(value);
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (lengthDescriptor === undefined || 'get' in lengthDescriptor || 'set' in lengthDescriptor || !('value' in lengthDescriptor)) {
      return undefined;
    }
    const length: unknown = lengthDescriptor.value;
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > maxLength) return undefined;
    let indexCount = 0;
    for (const ownKey of ownKeys) {
      if (ownKey === 'length') continue;
      if (typeof ownKey !== 'string' || !/^(?:0|[1-9][0-9]*)$/u.test(ownKey)) return undefined;
      const index = Number(ownKey);
      if (!Number.isSafeInteger(index) || index < 0 || index >= length) return undefined;
      indexCount += 1;
    }
    if (indexCount !== length) return undefined;
    const result: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (
        descriptor === undefined
        || 'get' in descriptor
        || 'set' in descriptor
        || descriptor.enumerable !== true
        || !('value' in descriptor)
      ) {
        return undefined;
      }
      result.push(descriptor.value);
    }
    return result;
  } catch {
    return undefined;
  }
}

/** 行号只允许正安全整数或 null；返回 undefined 表示坏值。 */
function lineNumberOrNull(value: unknown): number | null | undefined {
  if (value === null) return null;
  return isPositiveSafeInteger(value) ? value : undefined;
}

/** 类别、状态与两端行号必须相容；同一行 unique_again 视为未折叠的坏值。 */
function stateIsConsistent(kind: Kind, state: State, beforeLine: number | null, afterLine: number | null): boolean {
  if (kind === 'cause_link' || state === 'linked') {
    // 仅 cause_link ↔ linked，二者互为必要条件；链接项不填任何行号。
    return kind === 'cause_link' && state === 'linked' && beforeLine === null && afterLine === null;
  }
  switch (state) {
    case 'prior_unverified':
      return beforeLine === null && afterLine === null;
    case 'unique_again':
      // V 已把同一行的 unique_again 折叠进 sameLineCount，这里只接受真正移位。
      return beforeLine !== null && afterLine !== null && beforeLine !== afterLine;
    case 'removed':
    case 'repeated':
      return beforeLine !== null && afterLine === null;
  }
  return false;
}

function readItem(
  raw: unknown,
  order: number,
  throughOrder: number,
  laterBudget: number,
): { readonly item: ValidItem; readonly laterCount: number } | undefined {
  const item = readExactObject(raw, ITEM_KEYS);
  if (item === undefined) return undefined;
  const kind = item['kind'];
  const state = item['state'];
  if (typeof kind !== 'string' || !KIND_SET.has(kind)) return undefined;
  if (typeof state !== 'string' || !STATE_SET.has(state)) return undefined;
  const beforeLine = lineNumberOrNull(item['beforeLine']);
  const afterLine = lineNumberOrNull(item['afterLine']);
  if (beforeLine === undefined || afterLine === undefined) return undefined;
  if (!stateIsConsistent(kind as Kind, state as State, beforeLine, afterLine)) return undefined;
  const rawLater = readDenseArray(item['laterOrders'], MAX_LATER_PER_ITEM);
  if (rawLater === undefined) return undefined;
  if (rawLater.length > laterBudget) return undefined;
  const laterOrders: number[] = [];
  let previous = order;
  for (const value of rawLater) {
    if (!isPositiveSafeInteger(value)) return undefined;
    if (value <= previous || value > throughOrder) return undefined;
    previous = value;
    laterOrders.push(value);
  }
  return {
    item: { kind: kind as Kind, state: state as State, beforeLine, afterLine, laterOrders },
    laterCount: laterOrders.length,
  };
}

function renderItem(item: ValidItem): string {
  const label = KIND_LABELS.get(item.kind) ?? item.kind;
  let detail: string;
  switch (item.state) {
    case 'unique_again':
      detail = `移位，原第${String(item.beforeLine)}行，拟第${String(item.afterLine)}行`;
      break;
    case 'removed':
      detail = `未命中，旧第${String(item.beforeLine)}行`;
      break;
    case 'repeated':
      detail = `多处，旧第${String(item.beforeLine)}行`;
      break;
    case 'prior_unverified':
      detail = '原依据待核';
      break;
    case 'linked':
      detail = '仅章关联';
      break;
  }
  const later = item.laterOrders.length === 0
    ? ''
    : `；后续章序：${item.laterOrders.map(order => `第${String(order)}章`).join('、')}`;
  return `- ${label}（${item.kind}）：${detail}${later}。`;
}

function renderReport(
  order: number,
  throughOrder: number,
  editLine: number,
  changed: boolean,
  ledger: LedgerFlag,
  sameLineCount: number,
  items: readonly ValidItem[],
  reviewOrders: readonly number[],
): string {
  const lines: string[] = [];
  lines.push(`旧章试改预检：第${String(order)}章，第${String(editLine)}行，截至第${String(throughOrder)}章，未写入。`);
  lines.push(`原拟稿按 LF 比较：${changed ? '有变化' : '无变化'}。`);
  lines.push(ledger === 'absent' ? '旧依据台账未配置。' : '旧依据台账已配置。');
  if (items.length === 0) {
    lines.push('逐项回看：本次没有可列出的显式记录（不等于没有风险）。');
  } else {
    lines.push('逐项回看：');
    for (const item of items) lines.push(renderItem(item));
  }
  lines.push(reviewOrders.length === 0
    ? '去重回看章序：无。'
    : `去重回看章序：${reviewOrders.map(orderValue => `第${String(orderValue)}章`).join('、')}。`);
  lines.push(`同一行仍唯一（已折叠，未逐条展示）：${String(sameLineCount)}处。`);
  lines.push('说明：以上仅限已登记的显式记录，只供回看，不判断语义是否改变，也不是必须改后文；没有关联登记不等于没有文学影响，搜索未命中不代表事情没有发生，同句仍在也不证明原意相同。');
  return lines.join('\n');
}

/**
 * 把 V 的已投影成功报告或七类固定失败渲染成单个 text 块；其余坏值统一“无法确认”。
 * @param value 未知输入；只有精确形状的两键失败或十键成功报告会被当作可信结果。
 * @returns 非空、恰好一项的 DshContentBlock 数组；不抛异常、不改输入。
 */
export function renderRevisionReport(value: unknown): DshContentBlock[] {
  try {
    // 1) 已知失败只接受精确两键 {ok:false, code}；多键、坏码、访问器等都归入无法确认。
    const failure = readExactObject(value, FAILURE_KEYS);
    if (failure !== undefined) {
      const ok = failure['ok'];
      const code = failure['code'];
      if (ok === false && typeof code === 'string') {
        const text = FAILURE_TEXTS.get(code as FailureCode);
        if (text !== undefined) return block(text);
      }
      return cannotConfirm();
    }

    // 2) 成功报告必须精确十键；缺键、多键、symbol、访问器、非普通对象都在这里拒绝。
    const report = readExactObject(value, REPORT_KEYS);
    if (report === undefined) return cannotConfirm();
    if (report['ok'] !== true) return cannotConfirm();

    const order = report['order'];
    const throughOrder = report['throughOrder'];
    const editLine = report['editLine'];
    const changed = report['changed'];
    const ledger = report['ledger'];
    const sameLineCount = report['sameLineCount'];
    if (!isPositiveSafeInteger(order)) return cannotConfirm();
    if (!isPositiveSafeInteger(throughOrder)) return cannotConfirm();
    if (!isPositiveSafeInteger(editLine)) return cannotConfirm();
    if (order > throughOrder) return cannotConfirm();
    if (typeof changed !== 'boolean') return cannotConfirm();
    if (ledger !== 'absent' && ledger !== 'present') return cannotConfirm();
    if (!isNonNegativeSafeInteger(sameLineCount)) return cannotConfirm();

    // 3) 先验全量显示项再渲染：坏一项整份拒绝，不能静默隐藏或只显示部分行。
    const rawItems = readDenseArray(report['items'], MAX_ITEMS);
    if (rawItems === undefined) return cannotConfirm();
    if (sameLineCount + rawItems.length > MAX_FOLDED_PLUS_ITEMS) return cannotConfirm();

    const items: ValidItem[] = [];
    const reviewUnion = new Set<number>();
    let remainingLater = MAX_LATER_TOTAL;
    for (const rawItem of rawItems) {
      const parsed = readItem(rawItem, order, throughOrder, remainingLater);
      if (parsed === undefined) return cannotConfirm();
      const item = parsed.item;
      // 无变化时旧文与拟稿按 LF 完全相同：只允许无行号的依据项；同句同行的
      // unique_again 已被 V 折叠，不会再出现在 items。
      if (changed === false && item.state !== 'linked' && item.state !== 'prior_unverified') return cannotConfirm();
      // 台账未配置时不存在情节线接点依据。
      if (ledger === 'absent' && item.kind === 'checkpoint') return cannotConfirm();
      for (const laterOrder of item.laterOrders) reviewUnion.add(laterOrder);
      remainingLater -= parsed.laterCount;
      items.push(item);
    }

    // 4) reviewOrders 必须恰好是显示项 laterOrders 的去重升序并集，长度与逐位都核对。
    const rawReviewOrders = readDenseArray(report['reviewOrders'], MAX_REVIEW_ORDERS);
    if (rawReviewOrders === undefined) return cannotConfirm();
    const expectedReviewOrders = [...reviewUnion].sort((left, right) => left - right);
    if (rawReviewOrders.length !== expectedReviewOrders.length) return cannotConfirm();
    for (let index = 0; index < expectedReviewOrders.length; index += 1) {
      if (rawReviewOrders[index] !== expectedReviewOrders[index]) return cannotConfirm();
    }

    return block(renderReport(
      order,
      throughOrder,
      editLine,
      changed,
      ledger,
      sameLineCount,
      items,
      expectedReviewOrders,
    ));
  } catch {
    // 极端输入（例如抛错的代理陷阱）也不能把异常、路径或动态消息交给主笔。
    return cannotConfirm();
  }
}
