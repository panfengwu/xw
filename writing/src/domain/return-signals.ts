/**
 * I｜曾有的打算与感受：只把本次来稿标出的线索对回正式章的位置。
 *
 * 本模块是同步纯函数：只读传入的请求与经 `parseProjectIndex` 解析的真实索引，
 * 不读盘、不联网、不缓存、不改输入、不抛异常，也不判断原句的含义、主语或归属
 * 是否真实。来稿的 `signals` 是调用者临时标出的 1–2 条线索，不是新的正式资料表；
 * 每类至多一条。这里只核显式 actor/branchId、章、章序与修订；原句只做
 * CRLF/CR → LF 的规范并原样回报，供 A 内部定位，不裁边，也不改写其他字符。
 *
 * 边界：
 * - 请求对象、信号项与其 basis 必须是普通/空原型对象，键集精确且都是可枚举的
 *   自有数据属性；校验只读属性描述符，绝不触发 getter；`signals` 数组必须稠密、
 *   无附键。已解析的 `index` 不要求按业务键封闭，只要求 branches/chapters 可读，
 *   数组里的无关杂项容错跳过。
 * - 支线或截止章不存在、signal 自报的本人/支线不符、依据章越过截止是 scope；
 *   依据章不存在、实际属于别支或修订不符是 stale；其余格式错一律 invalid。
 *   多错只整份拒绝，不返回部分材料，也不回显人名、原句、路径或诊断。
 * - 成功只给 `{ok:true, signals:[{kind, order, quote}]}`，保持输入顺序，order 取
 *   对应正式章的章序；quote 是 LF 规范化后的原字，只交 A 内部使用。
 */

import { isRevisionId } from './project.js';

/** 本次来稿允许标出的线索条数。 */
const MIN_SIGNAL_COUNT = 1;
const MAX_SIGNAL_COUNT = 2;
/** 原句原始 UTF-16 单元上限（按规范前的原始字符串计）。 */
const MAX_QUOTE_UNITS = 600;
/** 标识与人名的 UTF-16 单元上限。 */
const MAX_IDENTIFIER_UNITS = 200;

const ROOT_KEYS = ['index', 'branchId', 'throughOrder', 'actor', 'signals'] as const;
const SIGNAL_KEYS = ['kind', 'actor', 'branchId', 'basis'] as const;
const BASIS_KEYS = ['chapterId', 'revisionId', 'quote'] as const;

/** 标识与人名：C0、DEL、C1、行/段分隔符。 */
const CONTROL_OR_SEPARATOR = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
/** 原句规范后除 LF、tab 之外的所有 Cc、行/段分隔符（CR 已在规范中消去）。 */
const QUOTE_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/u;
/** 只把 CRLF 与单独的 CR 各规范为一个 LF。 */
const CARRIAGE_RETURN = /\r\n?/gu;

/** 线索类别：曾有的打算、曾有的感受。 */
export type ReturnSignalKind = 'intention' | 'feeling';

/** 一条线索的定位结果；quote 是 LF 规范化后的原字，仅供 A 内部定位。 */
export interface ReturnSignalHit {
  readonly kind: ReturnSignalKind;
  readonly order: number;
  readonly quote: string;
}

/** 全部线索都在请求支线与截止内找到对应正式章。 */
export interface ReturnSignalsSuccess {
  readonly ok: true;
  readonly signals: readonly ReturnSignalHit[];
}

/** 失败只给 code：格式错 invalid，越界/非本人 scope，依据陈旧或矛盾 stale。 */
export interface ReturnSignalsFailure {
  readonly ok: false;
  readonly code: 'invalid' | 'scope' | 'stale';
}

export type ReturnSignalsResult = ReturnSignalsSuccess | ReturnSignalsFailure;

interface SignalDraft {
  readonly kind: ReturnSignalKind;
  readonly actor: string;
  readonly branchId: string;
  readonly chapterId: string;
  readonly revisionId: string;
  readonly quote: string;
}

interface ChapterView {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
  readonly revisionId: string;
}

interface IndexView {
  readonly branches: readonly unknown[];
  readonly chapters: readonly unknown[];
}

function fail(code: ReturnSignalsFailure['code']): ReturnSignalsFailure {
  return { ok: false, code };
}

/** 字符串里是否有未与低代理项配对的代理项；完整代理对（如 emoji）不算。 */
function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : -1;
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1;
        continue;
      }
      return true;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return true;
  }
  return false;
}

/**
 * 标识、人名与章 id：非空、≤200 JS 单元、首尾无空白、无 Cc/U+2028/2029、无孤立
 * 代理项，按原样精确比较，不做裁边、大小写折叠或别名推断。
 */
function isIdentifier(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_IDENTIFIER_UNITS
    && value.trim() === value
    && !CONTROL_OR_SEPARATOR.test(value)
    && !hasLoneSurrogate(value);
}

/**
 * 校验并规范化原句：原始 1–600 UTF-16 单元、非空、首尾无空白；只把 CRLF/CR 各
 * 规范为一个 LF，保留其他字；规范后只允许 LF 与 tab 作控制符，拒绝其他 Cc、
 * U+2028/U+2029 与孤立代理项。
 */
function normalizeQuote(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (value.length < 1 || value.length > MAX_QUOTE_UNITS) return undefined;
  if (value.trim() !== value) return undefined;
  if (hasLoneSurrogate(value)) return undefined;
  const normalized = value.replace(CARRIAGE_RETURN, '\n');
  if (QUOTE_FORBIDDEN.test(normalized)) return undefined;
  return normalized;
}

/** 只读自有属性描述符取数据值；访问器、缺失属性与继承属性都不取，也不触发 getter。 */
function ownDataValue(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor === undefined || !('value' in descriptor)) return undefined;
  return descriptor.value;
}

/**
 * 读取键集精确、键全部为可枚举自有数据属性的普通/空原型对象。
 * 只看描述符，不读属性，因此访问器不会被调用；符号键、隐藏键、额外键都会因
 * 自有键集合不等于预期而拒绝；显式 undefined 会作为数据值留给后续类型校验。
 */
function readExactDataRecord<K extends string>(
  value: unknown,
  keys: readonly K[],
): Record<K, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length) return undefined;
  const ownKeySet = new Set<PropertyKey>(ownKeys);
  const fields = Object.create(null) as Record<K, unknown>;
  for (const key of keys) {
    if (!ownKeySet.has(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) return undefined;
    if (descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    fields[key] = descriptor.value;
  }
  return fields;
}

/**
 * 读取稠密的信号数组：长度在给定区间内，自有键恰为 length 加 0..length-1，
 * 每项都是可枚举的数据属性。空洞、附键、符号键、隐藏项与访问器项一律拒绝；
 * 同样只读描述符，不触发数组元素上的 getter。
 */
function readDenseDataArray(value: unknown, minLength: number, maxLength: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (lengthDescriptor === undefined || !('value' in lengthDescriptor) || typeof lengthDescriptor.value !== 'number') {
    return undefined;
  }
  const length = lengthDescriptor.value;
  if (!Number.isSafeInteger(length) || length < minLength || length > maxLength) return undefined;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== length + 1) return undefined;
  const ownKeySet = new Set<PropertyKey>(ownKeys);
  if (!ownKeySet.has('length')) return undefined;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const key = String(index);
    if (!ownKeySet.has(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    items.push(descriptor.value);
  }
  return items;
}

/** 已解析索引只做容错读取：branches/chapters 须是自有数据数组，其余键不封闭。 */
function readIndex(value: unknown): IndexView | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const branches = ownDataValue(value, 'branches');
  const chapters = ownDataValue(value, 'chapters');
  if (!Array.isArray(branches) || !Array.isArray(chapters)) return undefined;
  return { branches, chapters };
}

/** 从索引的章项里容错读出一条正式章；杂项、坏项跳过，不抛异常。 */
function asChapter(value: unknown): ChapterView | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const id = ownDataValue(value, 'id');
  const branchId = ownDataValue(value, 'branchId');
  const order = ownDataValue(value, 'order');
  const revisionId = ownDataValue(value, 'revisionId');
  if (typeof id !== 'string' || typeof branchId !== 'string' || typeof revisionId !== 'string') return undefined;
  if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1) return undefined;
  return { id, branchId, order, revisionId };
}

function hasBranch(branches: readonly unknown[], branchId: string): boolean {
  for (let index = 0; index < branches.length; index += 1) {
    const entry: unknown = branches[index];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    if (ownDataValue(entry, 'id') === branchId) return true;
  }
  return false;
}

function findChapter(chapters: readonly unknown[], chapterId: string): ChapterView | undefined {
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = asChapter(chapters[index]);
    if (chapter !== undefined && chapter.id === chapterId) return chapter;
  }
  return undefined;
}

function hasCutoffChapter(chapters: readonly unknown[], branchId: string, throughOrder: number): boolean {
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = asChapter(chapters[index]);
    if (chapter !== undefined && chapter.branchId === branchId && chapter.order === throughOrder) return true;
  }
  return false;
}

function locate(input: unknown): ReturnSignalsResult {
  const root = readExactDataRecord(input, ROOT_KEYS);
  if (root === undefined) return fail('invalid');

  const branchId = root.branchId;
  const actor = root.actor;
  const throughOrder = root.throughOrder;
  if (!isIdentifier(branchId) || !isIdentifier(actor)) return fail('invalid');
  if (typeof throughOrder !== 'number' || !Number.isSafeInteger(throughOrder) || throughOrder < 1) {
    return fail('invalid');
  }

  const rawSignals = readDenseDataArray(root.signals, MIN_SIGNAL_COUNT, MAX_SIGNAL_COUNT);
  if (rawSignals === undefined) return fail('invalid');

  // 先完成全部格式校验，再看索引与范围；多错只整份拒绝。
  const drafts: SignalDraft[] = [];
  const kinds = new Set<ReturnSignalKind>();
  for (const rawSignal of rawSignals) {
    const signal = readExactDataRecord(rawSignal, SIGNAL_KEYS);
    if (signal === undefined) return fail('invalid');
    const kind = signal.kind;
    if (kind !== 'intention' && kind !== 'feeling') return fail('invalid');
    if (kinds.has(kind)) return fail('invalid');
    const signalActor = signal.actor;
    const signalBranchId = signal.branchId;
    if (!isIdentifier(signalActor) || !isIdentifier(signalBranchId)) return fail('invalid');
    const basis = readExactDataRecord(signal.basis, BASIS_KEYS);
    if (basis === undefined) return fail('invalid');
    const chapterId = basis.chapterId;
    const revisionId = basis.revisionId;
    if (!isIdentifier(chapterId)) return fail('invalid');
    if (!isRevisionId(revisionId)) return fail('invalid');
    const quote = normalizeQuote(basis.quote);
    if (quote === undefined) return fail('invalid');
    kinds.add(kind);
    drafts.push({ kind, actor: signalActor, branchId: signalBranchId, chapterId, revisionId, quote });
  }

  const index = readIndex(root.index);
  if (index === undefined) return fail('invalid');

  // 先核请求支线与截止章确实存在；没有就无从谈范围。
  if (!hasBranch(index.branches, branchId)) return fail('scope');
  if (!hasCutoffChapter(index.chapters, branchId, throughOrder)) return fail('scope');

  const hits: ReturnSignalHit[] = [];
  for (const draft of drafts) {
    // 本人与请求支线只认显式字段，不凭原句主语、别名或数组末项推断。
    if (draft.actor !== actor || draft.branchId !== branchId) return fail('scope');
    const chapter = findChapter(index.chapters, draft.chapterId);
    if (chapter === undefined) return fail('stale');
    if (chapter.branchId !== branchId) return fail('stale');
    if (chapter.order > throughOrder) return fail('scope');
    if (chapter.revisionId !== draft.revisionId) return fail('stale');
    hits.push({ kind: draft.kind, order: chapter.order, quote: draft.quote });
  }
  return { ok: true, signals: hits };
}

/**
 * 定位本次来稿标出的打算与感受：只核显式本人/支线、截止章、依据章与修订，并按
 * 输入顺序回传每条的类别、对应正式章序与 LF 规范化后的原字。
 * @param input 请求对象 `{index,branchId,throughOrder,actor,signals}`。
 * @returns 成功 `{ok:true,signals}`；失败只有 `{ok:false,code}`。不修改输入，不抛异常。
 */
export function locateReturnSignals(input: unknown): ReturnSignalsResult {
  try {
    return locate(input);
  } catch {
    // 代理陷阱、异常 getter 之外的一切意外也归为格式错；绝不外抛、绝不回显细节。
    return fail('invalid');
  }
}
