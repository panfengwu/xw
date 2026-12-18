/**
 * 并行 13｜人物离场后：K 线「本人所知」。
 *
 * 只读已通过 `parseProjectIndex` 的正式索引：按请求支线与 `knowledgeId` 取出
 * `knowledgeRecords` 中的知识事件，先排除能定位到截止章之后的事件，再核范围内
 * 依据的章与修订、recordId 与 previousRecordId 组成的唯一完整单链、链成员身份
 * 的稳定以及章序不倒退。结果不从文本、数组顺序或截止后的状态推测：
 * `acquisition` 只取链首，`belief` / `memory` 只取链末，且未知时不回退旧值。
 *
 * 本模块是同步纯函数层：不读文件、不访问宿主；请求对象只按自身数据描述符读取，
 * 不调用 getter、不修改输入，任何异常都只投影为固定错误码。
 */

import { isRevisionId } from './project.js';
import type {
  KnowledgeAcquisition,
  KnowledgeBelief,
  KnowledgeMemory,
} from './knowledge.js';

/** K 线固定失败码。 */
export type ReturnKnowledgeFailureCode = 'invalid' | 'scope' | 'stale' | 'limit';

/** K 线成功结果：chain 为起点到末项在原 knowledgeRecords 中的 0 起下标。 */
export interface ReturnKnowledgeSuccess {
  readonly ok: true;
  readonly chain: number[];
  readonly acquisition: KnowledgeAcquisition;
  readonly belief: KnowledgeBelief;
  readonly memory: KnowledgeMemory;
}

/** K 线失败结果：只有固定码，不带说明或材料。 */
export interface ReturnKnowledgeFailure {
  readonly ok: false;
  readonly code: ReturnKnowledgeFailureCode;
}

/** K 线返回值。 */
export type ReturnKnowledgeResult = ReturnKnowledgeSuccess | ReturnKnowledgeFailure;

type PlainRecord = Record<string, unknown>;

const INPUT_KEYS: readonly string[] = ['index', 'branchId', 'throughOrder', 'actor', 'knowledgeId'];
const MAX_LABEL = 200;
const MAX_CHAIN = 32;
const FORBIDDEN_LABEL = /[\p{Cc}\u2028\u2029]/u;
const ACQUISITIONS: readonly KnowledgeAcquisition[] = ['witnessed', 'heard', 'told', 'guessed', 'misbelieved', 'unknown'];
const BELIEFS: readonly KnowledgeBelief[] = ['believes', 'doubts', 'rejects', 'unknown'];
const MEMORIES: readonly KnowledgeMemory[] = ['remembers', 'forgot', 'uncertain', 'unknown'];
const ACQUISITION_SET: ReadonlySet<string> = new Set(ACQUISITIONS);
const BELIEF_SET: ReadonlySet<string> = new Set(BELIEFS);
const MEMORY_SET: ReadonlySet<string> = new Set(MEMORIES);

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例等不算。 */
function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 是否存在没有成对配对的 UTF-16 代理项；成对代理项按两个 JS 单元照常计数。 */
function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** 编号/人名：非空、≤200 JS 单元、首尾无空白、无控制字符、行/段分隔符或孤立代理项。 */
function isCleanLabel(value: unknown, max: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= max
    && value.trim() === value
    && !FORBIDDEN_LABEL.test(value)
    && !hasLoneSurrogate(value);
}

function isPositiveOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isAcquisition(value: unknown): value is KnowledgeAcquisition {
  return typeof value === 'string' && ACQUISITION_SET.has(value);
}

function isBelief(value: unknown): value is KnowledgeBelief {
  return typeof value === 'string' && BELIEF_SET.has(value);
}

function isMemory(value: unknown): value is KnowledgeMemory {
  return typeof value === 'string' && MEMORY_SET.has(value);
}

function fail(code: ReturnKnowledgeFailureCode): ReturnKnowledgeResult {
  return { ok: false, code };
}

interface RequestSnapshot {
  readonly index: PlainRecord;
  readonly branchId: string;
  readonly throughOrder: number;
  readonly actor: string;
  readonly knowledgeId: string;
}

/**
 * 只读取请求对象自身的数据描述符：精确五键、全部可枚举、全部为数据属性。
 * 不读取 `input.xxx`，因此访问器里的 getter 不会被触发；额外键、符号键、隐藏键均拒绝。
 */
function readRequest(value: unknown): RequestSnapshot | undefined {
  if (!isPlainRecord(value)) return undefined;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== INPUT_KEYS.length) return undefined;
  for (const key of keys) {
    if (typeof key !== 'string' || !INPUT_KEYS.includes(key)) return undefined;
  }
  const fields = new Map<string, unknown>();
  for (const key of INPUT_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) return undefined;
    fields.set(key, descriptor.value);
  }
  const index = fields.get('index');
  const branchId = fields.get('branchId');
  const throughOrder = fields.get('throughOrder');
  const actor = fields.get('actor');
  const knowledgeId = fields.get('knowledgeId');
  if (!isPlainRecord(index)) return undefined;
  if (!isCleanLabel(branchId, MAX_LABEL)) return undefined;
  if (!isPositiveOrder(throughOrder)) return undefined;
  if (!isCleanLabel(actor, MAX_LABEL)) return undefined;
  if (!isCleanLabel(knowledgeId, MAX_LABEL)) return undefined;
  return { index, branchId, throughOrder, actor, knowledgeId };
}

interface ChapterInfo {
  readonly id: string;
  readonly branchId: string;
  readonly order: number;
  readonly revisionId: string;
}

interface IndexSnapshot {
  readonly branchIds: ReadonlySet<string>;
  readonly chapters: readonly ChapterInfo[];
  readonly records: readonly PlainRecord[];
}

function asUnknownArray(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value as readonly unknown[] : undefined;
}

/**
 * 只读取本线需要的索引字段（支线、章、知识事件表）；其余表与额外字段不读。
 * 结构不可读时返回 undefined（invalid），不尝试修复或重建索引。
 */
function readIndex(value: PlainRecord): IndexSnapshot | undefined {
  const rawBranches = asUnknownArray(value.branches);
  const rawChapters = asUnknownArray(value.chapters);
  const rawRecords = asUnknownArray(value.knowledgeRecords);
  if (rawBranches === undefined || rawChapters === undefined || rawRecords === undefined) return undefined;

  const branchIds = new Set<string>();
  for (const item of rawBranches) {
    if (!isPlainRecord(item) || typeof item.id !== 'string') return undefined;
    branchIds.add(item.id);
  }

  const chapters: ChapterInfo[] = [];
  for (const item of rawChapters) {
    if (!isPlainRecord(item)) return undefined;
    const id = item.id;
    const branchId = item.branchId;
    const order = item.order;
    const revisionId = item.revisionId;
    if (typeof id !== 'string' || typeof branchId !== 'string' || !isPositiveOrder(order) || typeof revisionId !== 'string') {
      return undefined;
    }
    chapters.push({ id, branchId, order, revisionId });
  }

  const records: PlainRecord[] = [];
  for (const item of rawRecords) {
    if (!isPlainRecord(item)) return undefined;
    records.push(item);
  }

  return { branchIds, chapters, records };
}

interface Candidate {
  readonly at: number;
  readonly record: PlainRecord;
}

interface ChainRow {
  readonly at: number;
  readonly recordId: string;
  readonly previousRecordId: string | undefined;
  readonly holder: string;
  readonly acquisition: KnowledgeAcquisition;
  readonly belief: KnowledgeBelief;
  readonly memory: KnowledgeMemory;
  readonly order: number;
}

/** 逐条实现共同链规则；调用前已完成请求与索引外壳校验。 */
function traceKnowledge(index: IndexSnapshot, request: RequestSnapshot): ReturnKnowledgeResult {
  // 先核支线与截止章存在；截止章必须是本支线、章序恰为 throughOrder 的一章。
  if (!index.branchIds.has(request.branchId)) return fail('scope');
  let cutoffChapters = 0;
  for (const chapter of index.chapters) {
    if (chapter.branchId === request.branchId && chapter.order === request.throughOrder) cutoffChapters += 1;
  }
  if (cutoffChapters === 0) return fail('scope');
  // 真实 parseProjectIndex 不会产生同支同序两章；并行对抗索引里出现则无法确定边界。
  if (cutoffChapters > 1) return fail('invalid');

  // 只筛 kind='knowledge' 且支线、业务稳定号都精确相等的行；不按人先筛，缺 branchId 不补。
  const candidates: Candidate[] = [];
  for (let at = 0; at < index.records.length; at += 1) {
    const record = index.records[at];
    if (record === undefined) return fail('invalid');
    if (record.kind !== 'knowledge') continue;
    if (record.branchId !== request.branchId) continue;
    if (record.knowledgeId !== request.knowledgeId) continue;
    candidates.push({ at, record });
  }

  const chaptersById = new Map<string, ChapterInfo[]>();
  for (const chapter of index.chapters) {
    const existing = chaptersById.get(chapter.id);
    if (existing === undefined) chaptersById.set(chapter.id, [chapter]);
    else existing.push(chapter);
  }

  // 先按 basis.chapterId 定位正式章：唯一定位到本支截止之后的行先排除，不拿它们的
  // 修订、身份或前后链接判错；定位不到、指错支或落在截止内的行都进入范围再核。
  const inRange: Candidate[] = [];
  for (const candidate of candidates) {
    const basis = candidate.record.basis;
    let chapterId: string | undefined;
    if (isPlainRecord(basis) && typeof basis.chapterId === 'string') chapterId = basis.chapterId;
    if (chapterId !== undefined) {
      const matches = chaptersById.get(chapterId);
      if (matches !== undefined && matches.length === 1) {
        const chapter = matches[0];
        if (chapter !== undefined && chapter.branchId === request.branchId && chapter.order > request.throughOrder) continue;
      }
    }
    inRange.push(candidate);
  }
  if (inRange.length === 0) return fail('scope');
  if (inRange.length > MAX_CHAIN) return fail('limit');

  // 核范围内全部行的依据章、支线、修订逐字一致，并取出本线需要的字段。
  const rows: ChainRow[] = [];
  for (const candidate of inRange) {
    const record = candidate.record;
    const basis = record.basis;
    if (!isPlainRecord(basis)) return fail('stale');
    const chapterId = basis.chapterId;
    const revisionId = basis.revisionId;
    if (typeof chapterId !== 'string' || typeof revisionId !== 'string') return fail('stale');
    const matches = chaptersById.get(chapterId);
    if (matches === undefined || matches.length !== 1) return fail('stale');
    const chapter = matches[0];
    if (chapter === undefined || chapter.branchId !== request.branchId || chapter.order > request.throughOrder) return fail('stale');
    if (!isRevisionId(chapter.revisionId) || !isRevisionId(revisionId) || chapter.revisionId !== revisionId) return fail('stale');

    const recordId = record.recordId;
    const previousRecordId = record.previousRecordId;
    const holder = record.holder;
    const acquisition = record.acquisition;
    const belief = record.belief;
    const memory = record.memory;
    // 旧索引能解析不代表事件号和姓名符合本次的身份口径。只核已进入截止范围的行。
    if (!isCleanLabel(chapterId, MAX_LABEL) || !isCleanLabel(recordId, MAX_LABEL)
      || !isCleanLabel(holder, MAX_LABEL)
      || (previousRecordId !== undefined && !isCleanLabel(previousRecordId, MAX_LABEL))) return fail('invalid');
    if (!isAcquisition(acquisition) || !isBelief(belief) || !isMemory(memory)) return fail('stale');
    rows.push({
      at: candidate.at,
      recordId,
      previousRecordId,
      holder,
      acquisition,
      belief,
      memory,
      order: chapter.order,
    });
  }

  // 范围内 recordId 不重；再用 previousRecordId 串成唯一完整单链。
  const rowsByRecordId = new Map<string, ChainRow>();
  for (const row of rows) {
    if (rowsByRecordId.has(row.recordId)) return fail('stale');
    rowsByRecordId.set(row.recordId, row);
  }
  const successorByRecordId = new Map<string, ChainRow>();
  let start: ChainRow | undefined;
  for (const row of rows) {
    if (row.previousRecordId === undefined) {
      if (start !== undefined) return fail('stale');
      start = row;
      continue;
    }
    if (row.previousRecordId === row.recordId) return fail('stale');
    // 前驱必须就在范围内的同一业务号行里；跨号、跨支、截止后或根本不存在的引用都缺前驱。
    if (!rowsByRecordId.has(row.previousRecordId)) return fail('stale');
    if (successorByRecordId.has(row.previousRecordId)) return fail('stale');
    successorByRecordId.set(row.previousRecordId, row);
  }
  if (start === undefined) return fail('stale');

  const ordered: ChainRow[] = [];
  const visited = new Set<string>();
  let cursor: ChainRow | undefined = start;
  while (cursor !== undefined) {
    if (visited.has(cursor.recordId)) return fail('stale');
    visited.add(cursor.recordId);
    ordered.push(cursor);
    cursor = successorByRecordId.get(cursor.recordId);
  }
  // 恰有一个起点且无分叉时，仍未走到的行只可能是别的孤环或未连通部分。
  if (ordered.length !== rows.length) return fail('stale');

  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (first === undefined || last === undefined) return fail('stale');

  // 链成员身份：holder 与 acquisition 各自稳定；任一变化都让整条链 stale。
  for (const row of ordered) {
    if (row.holder !== first.holder || row.acquisition !== first.acquisition) return fail('stale');
  }

  // 沿链章序不得倒退；同章多次更新允许。
  for (let position = 1; position < ordered.length; position += 1) {
    const current = ordered[position];
    const previous = ordered[position - 1];
    if (current === undefined || previous === undefined) return fail('stale');
    if (current.order < previous.order) return fail('stale');
  }

  // 链、依据与身份都核完后，才判断请求的人是不是链首的持有人。
  if (first.holder !== request.actor) return fail('scope');

  return {
    ok: true,
    chain: ordered.map(row => row.at),
    acquisition: first.acquisition,
    belief: last.belief,
    memory: last.memory,
  };
}

/**
 * 追踪某支线、某 `knowledgeId` 截至某章序的本人所知。
 * @param input 精确五键 `{index,branchId,throughOrder,actor,knowledgeId}` 的普通/空原型对象。
 * @returns 成功时 `chain` 为起点到末项的原 `knowledgeRecords` 下标，`acquisition` 取链首，
 *          `belief` / `memory` 取链末；失败时只有 `{ok:false,code}`，不抛出异常。
 */
export function traceReturnKnowledge(input: unknown): ReturnKnowledgeResult {
  try {
    const request = readRequest(input);
    if (request === undefined) return fail('invalid');
    const index = readIndex(request.index);
    if (index === undefined) return fail('invalid');
    return traceKnowledge(index, request);
  } catch {
    return fail('invalid');
  }
}
