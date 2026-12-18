/**
 * R｜人物离场后：关系方向的可回看依据（并行 13）。
 *
 * 只读、同步、纯函数层：给定显式作品支线、截止章序、本人名与一个
 * relationshipId，从 `index.relationshipRecords` 里追出这条单方向关系的
 * 完整链，返回链成员在原关系事件表中的 0 起下标、起点的关系维度与末项的
 * “目标人物是否知道这一次变化”。
 *
 * 边界：
 * - 输入是普通或空原型对象，恰含 index、branchId、throughOrder、actor、
 *   relationshipId 五个自有可枚举数据键；不调用访问器、不修改输入、任何异常
 *   都归为 invalid。index 是真实 parseProjectIndex 的产物，只读本线所需的
 *   支线、章节与关系记录字段。
 * - 先核支线与截止章存在，再只筛 kind=relationship、branchId 精确等于请求
 *   支线、relationshipId 精确等于请求号的行。不按 holder 预筛、不拿 recordId
 *   替代业务号、不补没有 branchId 的旧行；不同支线、不同业务号互不拼接。
 * - 候选行按 basis.chapterId 找章：章存在且属该支线、章序在截止之后的行先
 *   排除；其余进入范围。范围内无行是 scope；范围内的章缺失、错支或
 *   basis.revisionId 与当时章修订不一致是 stale。
 * - 范围内 recordId 不得重复，previousRecordId 必须把它们串成唯一完整单链：
 *   恰有一个无 previous 的起点；缺前驱、跨号或跨支借前驱、自环、分叉、多起点、
 *   孤环、未连通都 stale；沿链章序不得倒退，同章多次更新允许；范围内行数
 *   超过 32 是 limit，不截断。
 * - 链成员 holder、target、aspect 必须各自稳定（变更 stale）；链校验完成后
 *   只认 holder 为本人（holder !== actor 是 scope），target 不是反方向 holder。
 * - 成功只返回 {ok:true, chain, aspect, knownByTarget}：chain 是起点到末项在
 *   原 relationshipRecords 中的下标，aspect 取起点，knownByTarget 取末项
 *   （yes/no/unknown）。不返回 target、change、cause、targetKnown、
 *   targetPerception 等任何别的内容；失败只有 {ok:false, code}。
 */

import { isRevisionId } from './project.js';
import type { ProjectIndex } from './project.js';

/** 关系维度；与旧 relationships 层的枚举一致。 */
export type ReturnRelationAspect = 'trust' | 'respect' | 'affection' | 'fear' | 'resentment' | 'obligation' | 'other';

/** 目标人物是否知道这一次变化；只看末项登记的值。 */
export type ReturnRelationTargetKnowledge = 'yes' | 'no' | 'unknown';

/** 失败码：格式错、范围不符、依据或链矛盾、超上限。 */
export type ReturnRelationFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';

/** 单线输入形状（调用方以 unknown 传入；这里只用于说明与类型提示）。 */
export interface ReturnRelationInput {
  readonly index: ProjectIndex;
  readonly branchId: string;
  readonly throughOrder: number;
  readonly actor: string;
  readonly relationshipId: string;
}

/** 成功结果；键必须精确。 */
export interface ReturnRelationSuccess {
  readonly ok: true;
  /** 起点到末项在原 index.relationshipRecords 中的 0 起下标。 */
  readonly chain: readonly number[];
  /** 起点的关系维度。 */
  readonly aspect: ReturnRelationAspect;
  /** 末项的“目标是否知道这一次变化”。 */
  readonly knownByTarget: ReturnRelationTargetKnowledge;
}

/** 失败结果；只带固定失败码，不带诊断、原名或数据。 */
export interface ReturnRelationFailure {
  readonly ok: false;
  readonly code: ReturnRelationFailureCode;
}

/** 对外结果。 */
export type ReturnRelationResult = ReturnRelationSuccess | ReturnRelationFailure;

/** 标识与人名的最大 JS 单元数。 */
const MAX_LABEL_UNITS = 200;
/** 单链最多允许的范围内行数。 */
const MAX_CHAIN_ROWS = 32;
/** C0、DEL、C1 控制字符、孤立代理项与行/段分隔符都不算干净标识或人名。 */
const FORBIDDEN_LABEL = /[\p{Cc}\p{Cs}\u2028\u2029]/u;
/** 数组下标必须是规范的十进制字符串，不接受前导零或符号。 */
const ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/u;
/** 请求对象恰有的五个键。 */
const INPUT_KEYS: readonly string[] = ['index', 'branchId', 'throughOrder', 'actor', 'relationshipId'];
const INPUT_KEY_SET: ReadonlySet<string> = new Set(INPUT_KEYS);
const ASPECTS: readonly ReturnRelationAspect[] = ['trust', 'respect', 'affection', 'fear', 'resentment', 'obligation', 'other'];
const TARGET_KNOWLEDGE: readonly ReturnRelationTargetKnowledge[] = ['yes', 'no', 'unknown'];

function fail(code: ReturnRelationFailureCode): ReturnRelationFailure {
  return { ok: false, code };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射都不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只读自身字段；继承字段、缺键都不解读。 */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * 标识或人名：非空、最多 200 JS 单元、首尾无空白、无 Cc/U+2028/U+2029/孤立代理项。
 * 不做 trim 或 Unicode 规范化修复；逐字比较。
 */
function isLabel(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_LABEL_UNITS
    && value.trim() === value
    && !FORBIDDEN_LABEL.test(value);
}

/** 章序：正安全整数（从 1 起）。 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isAspect(value: unknown): value is ReturnRelationAspect {
  return typeof value === 'string' && (ASPECTS as readonly string[]).includes(value);
}

function isTargetKnowledge(value: unknown): value is ReturnRelationTargetKnowledge {
  return typeof value === 'string' && (TARGET_KNOWLEDGE as readonly string[]).includes(value);
}

/**
 * 只接受标准数组：0..length-1 全部存在（稠密），自身键只有这些下标与 length。
 * 空槽、额外数组属性、非数组都拒绝；读一次 length 与全部元素，避免边读边变。
 */
function exactArray(value: unknown): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length = value.length;
  if (!Number.isSafeInteger(length) || length < 0) return undefined;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1) return undefined;
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !ARRAY_INDEX.test(key)) return undefined;
    const at = Number(key);
    if (!Number.isSafeInteger(at) || at < 0 || at >= length) return undefined;
  }
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) return undefined;
    items.push(value[index]);
  }
  return items;
}

interface RawInput {
  readonly index: unknown;
  readonly branchId: unknown;
  readonly throughOrder: unknown;
  readonly actor: unknown;
  readonly relationshipId: unknown;
}

/**
 * 读取请求对象：普通或空原型，恰有五个自有可枚举数据键。只用属性描述符取值，
 * 不触发访问器；符号键、隐藏键、继承键、少键、多键、显式 undefined 都留给后续
 * 字段校验拒绝。
 */
function readInput(raw: unknown): RawInput | undefined {
  if (!isPlainObject(raw)) return undefined;
  const keys = Reflect.ownKeys(raw);
  if (keys.length !== INPUT_KEYS.length) return undefined;
  const values = new Map<string, unknown>();
  for (const key of keys) {
    if (typeof key !== 'string' || !INPUT_KEY_SET.has(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    values.set(key, descriptor.value);
  }
  return {
    index: values.get('index'),
    branchId: values.get('branchId'),
    throughOrder: values.get('throughOrder'),
    actor: values.get('actor'),
    relationshipId: values.get('relationshipId'),
  };
}

interface BranchRow {
  readonly id: string;
}

interface ChapterRow {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
  readonly revisionId: string;
}

interface IndexData {
  readonly branches: readonly BranchRow[];
  readonly chapters: readonly ChapterRow[];
  readonly records: readonly Record<string, unknown>[];
}

/**
 * 读取本线实际使用的索引字段：支线表、章节表与关系记录表。不要求索引按业务键
 * 封闭（额外字段一律不读）；但本线要用的编号、章序、修订号与三张数组的稠密性先自检，
 * 形状不对整份 invalid。关系记录只要求是对象，内部业务字段留到选中后再读。
 */
function readIndex(raw: unknown): IndexData | undefined {
  if (!isRecord(raw)) return undefined;
  const branchItems = exactArray(own(raw, 'branches'));
  const chapterItems = exactArray(own(raw, 'chapters'));
  const recordItems = exactArray(own(raw, 'relationshipRecords'));
  if (branchItems === undefined || chapterItems === undefined || recordItems === undefined) return undefined;

  const branches: BranchRow[] = [];
  for (const item of branchItems) {
    if (!isPlainObject(item)) return undefined;
    const id = own(item, 'id');
    if (!isLabel(id)) return undefined;
    branches.push({ id });
  }

  const chapters: ChapterRow[] = [];
  for (const item of chapterItems) {
    if (!isPlainObject(item)) return undefined;
    const id = own(item, 'id');
    const branchId = own(item, 'branchId');
    const order = own(item, 'order');
    const revisionId = own(item, 'revisionId');
    if (!isLabel(id) || !isLabel(branchId) || !isPositiveSafeInteger(order) || !isRevisionId(revisionId)) return undefined;
    chapters.push({ id, branchId, order, revisionId });
  }

  const records: Record<string, unknown>[] = [];
  for (const item of recordItems) {
    if (!isRecord(item)) return undefined;
    records.push(item);
  }
  return { branches, chapters, records };
}

interface Candidate {
  readonly at: number;
  readonly row: Record<string, unknown>;
}

interface ScopedRow {
  readonly at: number;
  readonly order: number;
  readonly recordId: string;
  readonly previous: string | undefined;
  readonly holder: string;
  readonly target: string;
  readonly aspect: ReturnRelationAspect;
  /** 原行，只用于最后读取末项的 knownByTarget；不在范围判定中读别的业务字段。 */
  readonly row: Record<string, unknown>;
}

function trace(input: unknown): ReturnRelationResult {
  const rawInput = readInput(input);
  if (rawInput === undefined) return fail('invalid');
  const { index: rawIndex, branchId, throughOrder, actor, relationshipId } = rawInput;
  if (!isLabel(branchId) || !isLabel(actor) || !isLabel(relationshipId)) return fail('invalid');
  if (!isPositiveSafeInteger(throughOrder)) return fail('invalid');

  const index = readIndex(rawIndex);
  if (index === undefined) return fail('invalid');

  // 范围前置：支线存在，且该支线确有截止章（章序恰为 throughOrder 的正式章）。
  if (!index.branches.some(branch => branch.id === branchId)) return fail('scope');
  if (!index.chapters.some(chapter => chapter.branchId === branchId && chapter.order === throughOrder)) return fail('scope');

  // 依据章按 id 解析；同 id 重复时视为无法唯一解析（目标章与截止章另已核）。
  const chapterById = new Map<string, ChapterRow | null>();
  for (const chapter of index.chapters) {
    chapterById.set(chapter.id, chapterById.has(chapter.id) ? null : chapter);
  }

  // 只筛精确支线与业务稳定号；不按 holder 预筛，不把 recordId 当业务号。
  const candidates: Candidate[] = [];
  for (let at = 0; at < index.records.length; at += 1) {
    const row = index.records[at];
    if (row === undefined) return fail('invalid');
    if (own(row, 'kind') !== 'relationship') continue;
    if (own(row, 'branchId') !== branchId) continue;
    if (own(row, 'relationshipId') !== relationshipId) continue;
    candidates.push({ at, row });
  }

  // 先排除能定位到该支线截止之后的事件；章缺失/错支/无法唯一解析的留在范围内。
  const inRange: Candidate[] = [];
  for (const candidate of candidates) {
    const basis = own(candidate.row, 'basis');
    if (!isRecord(basis)) {
      inRange.push(candidate);
      continue;
    }
    const chapterId = own(basis, 'chapterId');
    const chapter = typeof chapterId === 'string' ? chapterById.get(chapterId) : undefined;
    if (chapter !== undefined && chapter !== null && chapter.branchId === branchId && chapter.order > throughOrder) continue;
    inRange.push(candidate);
  }
  if (inRange.length === 0) return fail('scope');

  // 范围内逐行核依据与身份格式；全部通过后才做链校验。
  const scoped: ScopedRow[] = [];
  for (const { at, row } of inRange) {
    const basis = own(row, 'basis');
    if (!isRecord(basis)) return fail('stale');
    const chapterId = own(basis, 'chapterId');
    const chapter = typeof chapterId === 'string' ? chapterById.get(chapterId) : undefined;
    if (chapter === undefined || chapter === null) return fail('stale');
    if (chapter.branchId !== branchId) return fail('stale');
    if (own(basis, 'revisionId') !== chapter.revisionId) return fail('stale');

    const recordId = own(row, 'recordId');
    const holder = own(row, 'holder');
    const target = own(row, 'target');
    const aspect = own(row, 'aspect');
    const previousRaw = own(row, 'previousRecordId');
    if (!isLabel(recordId) || !isLabel(holder) || !isLabel(target) || !isAspect(aspect)) return fail('invalid');
    let previous: string | undefined;
    if (previousRaw !== undefined) {
      if (!isLabel(previousRaw)) return fail('invalid');
      previous = previousRaw;
    }
    scoped.push({ at, order: chapter.order, recordId, previous, holder, target, aspect, row });
  }

  // recordId 在范围内不得重复。
  const byRecordId = new Map<string, ScopedRow>();
  for (const row of scoped) {
    if (byRecordId.has(row.recordId)) return fail('stale');
    byRecordId.set(row.recordId, row);
  }

  // 恰有一个无 previousRecordId 的起点。
  const roots = scoped.filter(row => row.previous === undefined);
  if (roots.length !== 1) return fail('stale');
  const root = roots[0];
  if (root === undefined) return fail('stale');

  // previousRecordId 必须指向范围内记录，且每个前驱最多一个后继：
  // 自环、缺前驱、跨号/跨支借前驱（不在范围内）、分叉都 stale。
  const nextByRecordId = new Map<string, ScopedRow>();
  for (const row of scoped) {
    const previous = row.previous;
    if (previous === undefined) continue;
    if (previous === row.recordId) return fail('stale');
    if (!byRecordId.has(previous)) return fail('stale');
    if (nextByRecordId.has(previous)) return fail('stale');
    nextByRecordId.set(previous, row);
  }

  // 从唯一起点沿唯一后继走完整条链；走不尽说明有孤环或未连通的行。
  const chainRows: ScopedRow[] = [];
  const visited = new Set<string>();
  let current: ScopedRow | undefined = root;
  while (current !== undefined) {
    if (visited.has(current.recordId)) return fail('stale');
    visited.add(current.recordId);
    chainRows.push(current);
    current = nextByRecordId.get(current.recordId);
  }
  if (visited.size !== scoped.length) return fail('stale');

  // 沿链章序不得倒退；同章多次更新允许。
  for (let position = 1; position < chainRows.length; position += 1) {
    const earlier = chainRows[position - 1];
    const later = chainRows[position];
    if (earlier === undefined || later === undefined) return fail('stale');
    if (later.order < earlier.order) return fail('stale');
  }

  // 范围内行数超过 32：limit，不截断。
  if (scoped.length > MAX_CHAIN_ROWS) return fail('limit');

  // 链成员身份稳定：holder、target、aspect 各自都不变。
  const first = chainRows[0];
  const last = chainRows[chainRows.length - 1];
  if (first === undefined || last === undefined) return fail('stale');
  for (const row of chainRows) {
    if (row.holder !== first.holder || row.target !== first.target || row.aspect !== first.aspect) return fail('stale');
  }

  // 链校验后才看本人：只认 holder 为 actor；target 不是 holder，也不并反向链。
  if (first.holder !== actor) return fail('scope');

  // 只读末项的 knownByTarget；中间项的获知变化不参与返回。
  const knownByTarget = own(last.row, 'knownByTarget');
  if (!isTargetKnowledge(knownByTarget)) return fail('invalid');

  return {
    ok: true,
    chain: chainRows.map(row => row.at),
    aspect: first.aspect,
    knownByTarget,
  };
}

/**
 * 追溯一个人对另一个人的一条单方向关系链（只读、同步、纯函数）。
 *
 * @param input 普通或空原型对象，恰含 index、branchId、throughOrder、actor、
 *   relationshipId 五个自有可枚举数据键；index 须是真实 parseProjectIndex 产物。
 *   不修改输入，不调用访问器，不抛出异常。
 * @returns 成功 `{ok:true, chain, aspect, knownByTarget}`：chain 为起点到末项在
 *   index.relationshipRecords 中的 0 起下标，aspect 取起点，knownByTarget 取末项；
 *   失败只有 `{ok:false, code:'invalid'|'scope'|'stale'|'limit'}`。
 */
export function traceReturnRelation(input: unknown): ReturnRelationResult {
  try {
    return trace(input);
  } catch {
    // 恶意访问器、代理或任何底层异常：不抛原生异常，按结构非法处理。
    return fail('invalid');
  }
}
