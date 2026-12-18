/**
 * 人物离场后的「在身的事」：按承诺/待办的稳定编号，从正式承诺事件里核出一条
 * 仍有来路的许诺或交代。
 *
 * 本模块只读已解析的作品索引（`parseProjectIndex` 的产物），不读正文与旧
 * `storyState` 投影，不按人先筛，不按数组末项或行号猜故事先后。链下标始终是
 * 起点到末项在原 `storyRecords` 数组里的 0 起下标（holding 行也占位）。
 * 同步纯函数：不改输入、不调 getter、不抛异常，失败只返回错误码。
 */

import { isRevisionId } from './project.js';
import type { StoryPromiseKind, StoryPromiseStatus } from './story-records.js';

/** 失败码：格式错 / 无范围或非本人 / 依据或链矛盾 / 超上限。 */
export type ReturnObligationCode = 'invalid' | 'scope' | 'stale' | 'limit';

/** 成功结果；`chain` 是起点到末项在原 `storyRecords` 里的 0 起下标。 */
export interface ReturnObligationSuccess {
  readonly ok: true;
  readonly chain: number[];
  readonly promiseKind: StoryPromiseKind;
  readonly role: 'promisor' | 'promisee';
  readonly status: StoryPromiseStatus;
}

/** 失败结果只有错误码，不带材料或诊断。 */
export interface ReturnObligationFailure {
  readonly ok: false;
  readonly code: ReturnObligationCode;
}

export type ReturnObligationResult = ReturnObligationSuccess | ReturnObligationFailure;

const REQUEST_KEYS: readonly string[] = ['index', 'branchId', 'throughOrder', 'actor', 'promiseId'];
const PROMISE_KINDS: readonly string[] = ['promise', 'assignment'];
const PROMISE_STATUSES: readonly string[] = ['open', 'fulfilled', 'broken', 'waived'];
const MAX_CHAIN = 32;
const MISSING: unique symbol = Symbol('missing');

interface RequestFields {
  readonly index: unknown;
  readonly branchId: string;
  readonly throughOrder: number;
  readonly actor: string;
  readonly promiseId: string;
}

interface ChapterInfo {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
  readonly revisionId: string;
}

interface PromiseInfo {
  readonly at: number;
  readonly recordId: string;
  readonly promiseKind: StoryPromiseKind;
  readonly promisor: string;
  readonly promisee: string;
  readonly status: StoryPromiseStatus;
  readonly chapterId: string;
  readonly revisionId: string;
  readonly previousRecordId: string | undefined;
}

function fail(code: ReturnObligationCode): ReturnObligationFailure {
  return { ok: false, code };
}

function isObjectValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMissing(value: unknown): value is typeof MISSING {
  return value === MISSING;
}

/** 不触发 getter 的自身数据属性读取；缺失或访问器都视为不可读。 */
function ownValue(target: unknown, key: string): unknown {
  if (typeof target !== 'object' || target === null) return MISSING;
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  if (descriptor === undefined || !('value' in descriptor)) return MISSING;
  return descriptor.value;
}

/** 标识与人名：非空、≤200 个 JS 单元、首尾无空白、无 Cc/U+2028/U+2029/孤立代理项。 */
function isCleanIdentifier(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > 200) return false;
  if (value.trim() !== value) return false;
  for (let position = 0; position < value.length; position += 1) {
    const unit = value.charCodeAt(position);
    if (unit <= 0x1f || (unit >= 0x7f && unit <= 0x9f)) return false;
    if (unit === 0x2028 || unit === 0x2029) return false;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = position + 1 < value.length ? value.charCodeAt(position + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return false;
      position += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/** 请求对象：普通/空原型，恰好五个可枚举自有数据键，无符号/隐藏键/访问器/显式 undefined。 */
function readRequest(input: unknown): RequestFields | undefined {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined;
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const keys = Reflect.ownKeys(input);
  if (keys.length !== REQUEST_KEYS.length) return undefined;
  const values: { [key: string]: unknown } = Object.create(null) as { [key: string]: unknown };
  for (const key of keys) {
    if (typeof key !== 'string' || !REQUEST_KEYS.includes(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    values[key] = descriptor.value;
  }
  const index = values.index;
  const branchId = values.branchId;
  const throughOrder = values.throughOrder;
  const actor = values.actor;
  const promiseId = values.promiseId;
  if (index === undefined || throughOrder === undefined || actor === undefined) return undefined;
  if (!isCleanIdentifier(branchId) || !isCleanIdentifier(promiseId) || !isCleanIdentifier(actor)) return undefined;
  if (typeof throughOrder !== 'number' || !Number.isSafeInteger(throughOrder) || throughOrder < 1) return undefined;
  return { index, branchId, throughOrder, actor, promiseId };
}

/** 受信索引里的数组也要求是稠密、无附键的普通数组；有洞或有附键即格式错。 */
function isDenseArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  const { length } = value;
  if (!Number.isSafeInteger(length) || length < 0) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1) return false;
  for (const key of keys) {
    if (key === 'length') continue;
    if (typeof key !== 'string' || !/^(?:0|[1-9]\d*)$/.test(key)) return false;
    const position = Number(key);
    if (!Number.isSafeInteger(position) || position < 0 || position >= length) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return false;
  }
  return true;
}

function readBranchIds(raw: readonly unknown[]): string[] | undefined {
  const ids: string[] = [];
  for (const item of raw) {
    if (!isObjectValue(item)) return undefined;
    const id = ownValue(item, 'id');
    if (typeof id !== 'string') return undefined;
    ids.push(id);
  }
  return ids;
}

function readChapters(raw: readonly unknown[]): ChapterInfo[] | undefined {
  const chapters: ChapterInfo[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (!isObjectValue(item)) return undefined;
    const id = ownValue(item, 'id');
    const branchId = ownValue(item, 'branchId');
    const order = ownValue(item, 'order');
    const revisionId = ownValue(item, 'revisionId');
    if (typeof id !== 'string' || typeof branchId !== 'string' || typeof revisionId !== 'string') return undefined;
    if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1) return undefined;
    if (ids.has(id)) return undefined;
    ids.add(id);
    chapters.push({ id, branchId, order, revisionId });
  }
  return chapters;
}

/**
 * 从原事件数组的一项里读出一条属于请求支线与业务号的 promise 候选。
 * 返回 `'skip'` 表示非候选行（holding/其它支线/其它业务号，包括缺 branchId 的旧行）。
 */
function readPromiseCandidate(
  item: unknown,
  at: number,
  branchId: string,
  promiseId: string,
): PromiseInfo | 'skip' | undefined {
  if (!isObjectValue(item)) return undefined;
  const kind = ownValue(item, 'kind');
  if (kind === 'holding') return 'skip';
  if (kind !== 'promise') return undefined;
  const recordBranch = ownValue(item, 'branchId');
  if (recordBranch !== branchId) return 'skip';
  const recordPromiseId = ownValue(item, 'promiseId');
  if (recordPromiseId !== promiseId) return 'skip';
  const recordId = ownValue(item, 'recordId');
  const promiseKind = ownValue(item, 'promiseKind');
  const promisor = ownValue(item, 'promisor');
  const promisee = ownValue(item, 'promisee');
  const status = ownValue(item, 'status');
  const basis = ownValue(item, 'basis');
  if (typeof recordId !== 'string' || recordId.length === 0) return undefined;
  if (typeof promiseKind !== 'string' || !PROMISE_KINDS.includes(promiseKind)) return undefined;
  if (typeof promisor !== 'string' || promisor.length === 0) return undefined;
  if (typeof promisee !== 'string' || promisee.length === 0) return undefined;
  if (typeof status !== 'string' || !PROMISE_STATUSES.includes(status)) return undefined;
  if (!isObjectValue(basis)) return undefined;
  const chapterId = ownValue(basis, 'chapterId');
  const revisionId = ownValue(basis, 'revisionId');
  if (typeof chapterId !== 'string' || typeof revisionId !== 'string') return undefined;
  let previousRecordId: string | undefined;
  const previous = ownValue(item, 'previousRecordId');
  if (isMissing(previous)) {
    previousRecordId = undefined;
  } else if (typeof previous === 'string') {
    previousRecordId = previous;
  } else {
    return undefined;
  }
  return {
    at,
    recordId,
    promiseKind: promiseKind as StoryPromiseKind,
    promisor,
    promisee,
    status: status as StoryPromiseStatus,
    chapterId,
    revisionId,
    previousRecordId,
  };
}

interface ScopedRow {
  readonly record: PromiseInfo;
  readonly chapter: ChapterInfo;
}

function run(input: unknown): ReturnObligationResult {
  const request = readRequest(input);
  if (request === undefined) return fail('invalid');

  const index = request.index;
  if (typeof index !== 'object' || index === null || Array.isArray(index)) return fail('invalid');
  const rawBranches = ownValue(index, 'branches');
  const rawChapters = ownValue(index, 'chapters');
  const rawRecords = ownValue(index, 'storyRecords');
  if (!isDenseArray(rawBranches) || !isDenseArray(rawChapters) || !isDenseArray(rawRecords)) return fail('invalid');

  const branchIds = readBranchIds(rawBranches);
  const chapters = readChapters(rawChapters);
  if (branchIds === undefined || chapters === undefined) return fail('invalid');

  // 先核支线与截止章存在（缺一即 scope）。
  if (!branchIds.includes(request.branchId)) return fail('scope');
  let cutoffFound = false;
  for (const chapter of chapters) {
    if (chapter.branchId === request.branchId && chapter.order === request.throughOrder) {
      cutoffFound = true;
      break;
    }
  }
  if (!cutoffFound) return fail('scope');

  const chapterById = new Map<string, ChapterInfo>();
  for (const chapter of chapters) chapterById.set(chapter.id, chapter);

  interface RawRow {
    readonly record: PromiseInfo;
    readonly chapter: ChapterInfo | undefined;
  }

  // 只按 kind/branchId/promiseId 筛候选（不按人先筛，不认 recordId 替代，不补旧行）。
  const rawRows: RawRow[] = [];
  for (let at = 0; at < rawRecords.length; at += 1) {
    const info = readPromiseCandidate(rawRecords[at], at, request.branchId, request.promiseId);
    if (info === undefined) return fail('invalid');
    if (info === 'skip') continue;
    const chapter = chapterById.get(info.chapterId);
    // 能定位到本支线且章序晚于截止的候选先排除，不核它的修订与链接线。
    if (chapter !== undefined && chapter.branchId === request.branchId && chapter.order > request.throughOrder) continue;
    rawRows.push({ record: info, chapter });
  }
  if (rawRows.length === 0) return fail('scope');

  // 对范围内全部行核章存在、属该支线、依据修订逐字等于章的修订。
  const rows: ScopedRow[] = [];
  for (const row of rawRows) {
    const chapter = row.chapter;
    if (chapter === undefined) return fail('stale');
    if (chapter.branchId !== request.branchId) return fail('stale');
    if (!isRevisionId(chapter.revisionId) || !isRevisionId(row.record.revisionId)) return fail('stale');
    if (chapter.revisionId !== row.record.revisionId) return fail('stale');
    // 只校验已进入本链、截至本章的身份。另一端不是请求者时仍须有合法姓名。
    const { chapterId, recordId, previousRecordId, promisor, promisee } = row.record;
    if (!isCleanIdentifier(chapterId) || !isCleanIdentifier(recordId)
      || !isCleanIdentifier(promisor) || !isCleanIdentifier(promisee)
      || (previousRecordId !== undefined && !isCleanIdentifier(previousRecordId))) return fail('invalid');
    rows.push({ record: row.record, chapter });
  }

  // 范围内 recordId 不重。
  const ids = new Set<string>();
  for (const row of rows) {
    if (ids.has(row.record.recordId)) return fail('stale');
    ids.add(row.record.recordId);
  }

  // 用 previousRecordId 串成唯一完整单链：一个无 previous 的起点，无缺前驱、自环、分叉、多起点、孤环。
  const successor = new Map<string, ScopedRow>();
  let start: ScopedRow | undefined;
  for (const row of rows) {
    const previousId = row.record.previousRecordId;
    if (previousId === undefined) {
      if (start !== undefined) return fail('stale');
      start = row;
      continue;
    }
    if (previousId === row.record.recordId) return fail('stale');
    if (!ids.has(previousId)) return fail('stale');
    if (successor.has(previousId)) return fail('stale');
    successor.set(previousId, row);
  }
  if (start === undefined) return fail('stale');

  const ordered: ScopedRow[] = [];
  const visited = new Set<string>();
  let cursor: ScopedRow | undefined = start;
  while (cursor !== undefined) {
    if (visited.has(cursor.record.recordId)) return fail('stale');
    visited.add(cursor.record.recordId);
    ordered.push(cursor);
    cursor = successor.get(cursor.record.recordId);
  }
  if (ordered.length !== rows.length) return fail('stale');

  // 沿链章序不得倒退；同章多次更新允许。
  for (let position = 1; position < ordered.length; position += 1) {
    const previousRow = ordered[position - 1];
    const row = ordered[position];
    if (previousRow === undefined || row === undefined) return fail('invalid');
    if (row.chapter.order < previousRow.chapter.order) return fail('stale');
  }

  // 链长上限按范围内行数计，超过即拒绝，不截断。
  if (ordered.length > MAX_CHAIN) return fail('limit');

  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (first === undefined || last === undefined) return fail('invalid');

  // 链成员身份（promiseKind/promisor/promisee）必须各自稳定，变更即矛盾。
  for (const row of ordered) {
    if (row.record.promiseKind !== first.record.promiseKind
      || row.record.promisor !== first.record.promisor
      || row.record.promisee !== first.record.promisee) return fail('stale');
  }

  // 身份与链核完后才判本人：两端同为本人 stale；两头都不是 scope；doneBy 不参与。
  const { promisor, promisee } = first.record;
  if (promisor === promisee) {
    return promisor === request.actor ? fail('stale') : fail('scope');
  }
  let role: 'promisor' | 'promisee';
  if (request.actor === promisor) role = 'promisor';
  else if (request.actor === promisee) role = 'promisee';
  else return fail('scope');

  return {
    ok: true,
    chain: ordered.map(row => row.record.at),
    promiseKind: first.record.promiseKind,
    role,
    status: last.record.status,
  };
}

/**
 * 按 `promiseId` 在正式 `storyRecords` 中核出一条承诺/交代的完整来路。
 * 同步纯函数：异常一律 `invalid`，不修改输入，不共享可变结果。
 * @param input 精确 `{index,branchId,throughOrder,actor,promiseId}` 的普通/空原型对象。
 * @returns 成功 `{ok:true,chain,promiseKind,role,status}` 或失败 `{ok:false,code}`。
 */
export function traceReturnObligation(input: unknown): ReturnObligationResult {
  try {
    return run(input);
  } catch {
    return fail('invalid');
  }
}
