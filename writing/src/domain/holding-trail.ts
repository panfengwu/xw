/**
 * D｜物件来路：最后有据的持有人，不是最后提到的人。
 *
 * 只读、同步、纯函数层：给定显式支线与物件身份，沿 `previousRecordId` 把乱序
 * 给出的 holding 事件接成唯一一条链，再逐条回到每条 basis 指定的章与修订核对原句。
 * 不写盘、不联网、不读会话、不缓存，也不改写传入对象。
 *
 * 边界：
 * - 只核对“这条链由哪些既有事件、各自凭什么原文构成”。链的顺序只来自
 *   `previousRecordId`，不按数组顺序、章序、时间戳或同名主体猜测。
 * - 只有一条链完整、所有原句都在同版同一章唯一命中时，才给出沿链最后一条
 *   明确 `changes.holder` 的事件下标；`owner`、`state`、可用性、条件、许诺、
 *   正文顺带提到、递出或看见，都不能代填持有人。
 * - 原句定位与位置口径全部复用 `preview-location.ts` 的 `locatePreviewBasis`；
 *   本模块只转述其 `unique | multiple | missing` 与唯一位置，不裁定语义。
 * - 记录的基本结构复用 `story-records.ts` 的 `parseStoryRecord`，但不回传
 *   解析器文案；标识与 basis 的章/修订引用不接受首尾空白或控制字符的隐式裁边。
 * - 结果严格白名单：只给状态、逐项检查结果、偏移/行号与 holders 下标，
 *   绝不回显物件名、人名、原句、状态说明或任何字段内容。
 */

import { locatePreviewBasis } from './preview-location.js';
import { parseStoryRecord } from './story-records.js';
import type { HoldingEvent, StoryRecord } from './story-records.js';

/** D 线最多接受的事件条数。 */
const MAX_RECORDS = 4096;
/** C/D/E 共用：最多接受的章数。 */
const MAX_CHAPTERS = 256;
/** 章节修订标识：sha256: 加 64 位小写十六进制。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
/** 控制字符（C0、DEL、C1）。 */
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
/** 旧 `StoryUsable` 枚举。 */
const USABLE_VALUES: readonly string[] = ['yes', 'no', 'conditional', 'unknown'];

/** 唯一命中的起点；offset 按规范化 LF 正文的 UTF-16 单元计（0 起），line 按 LF 计（1 起）。 */
export interface HoldingTrailPoint {
  readonly offset: number;
  readonly line: number;
}

/** 单条事件依据的核对结果：无章、异修订，或同版定位的三种结果。 */
export type HoldingTrailCheck = 'unavailable' | 'stale' | 'unique' | 'multiple' | 'missing';

/** 链上一条事件的核对记录；index 为该事件在输入 records 中的原始下标。 */
export interface HoldingTrailStep {
  readonly index: number;
  readonly check: HoldingTrailCheck;
  /** 仅 check 为 unique 时是唯一 {offset, line}；其余一律 null。 */
  readonly point: HoldingTrailPoint | null;
}

/** 所有事件依据都在同版唯一命中；holderAt 是沿链最后一条明确 changes.holder 的原始下标，无则 null。 */
export interface HoldingTrailLocated {
  readonly ok: true;
  readonly state: 'located';
  readonly steps: readonly HoldingTrailStep[];
  readonly holderAt: number | null;
}

/** 至少一条依据未唯一命中；逐项结果仍保留，但 holderAt 恒为 null。 */
export interface HoldingTrailPending {
  readonly ok: true;
  readonly state: 'pending';
  readonly steps: readonly HoldingTrailStep[];
  readonly holderAt: null;
}

/** 未找到显式 branchId + holdingId 的目标 holding。 */
export interface HoldingTrailUnknown {
  readonly ok: true;
  readonly state: 'unknown';
  readonly steps: readonly HoldingTrailStep[];
  readonly holderAt: null;
}

export type HoldingTrailSuccess = HoldingTrailLocated | HoldingTrailPending | HoldingTrailUnknown;

/** 失败只给 code：版本不符、结构/输入无效，或目标链不成立。 */
export interface HoldingTrailFailure {
  readonly ok: false;
  readonly code: 'version' | 'invalid' | 'chain';
}

export type HoldingTrailResult = HoldingTrailSuccess | HoldingTrailFailure;

interface Chapter {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

interface ParsedRecordEntry {
  readonly index: number;
  readonly record: StoryRecord;
}

interface TargetEvent {
  readonly index: number;
  readonly record: HoldingEvent;
}

function fail(code: HoldingTrailFailure['code']): HoldingTrailFailure {
  return { ok: false, code };
}

/** 非数组的普通对象（记录本身沿用 parseStoryRecord 的同类口径）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 输入根必须是普通对象：对象字面量、JSON 反序列化结果或空原型对象；数组、Date、类实例等不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 编号、人名与标识：非空字符串，无首尾空白或控制字符，按原样精确区分。
 * 不支持“裁边后等于某个合法值”的隐式归一。
 */
function isCleanText(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

/** 非空白字符串；只用于描述性字段（state/condition/正文类），按旧解析器口径交给 trim。 */
function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRevisionId(value: unknown): value is string {
  return typeof value === 'string' && REVISION_ID.test(value);
}

function isUsable(value: unknown): boolean {
  return typeof value === 'string' && USABLE_VALUES.includes(value);
}

/** 数组必须稠密：0..length-1 每个下标都是自身属性，不接受空洞。 */
function isDenseArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return true;
}

/** 校验章切片：至多 256 章、稠密、chapterId 唯一且严格、修订标识合法、正文为字符串（可空）。 */
function parseChapters(raw: unknown): readonly Chapter[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_CHAPTERS || !isDenseArray(raw)) return undefined;
  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isRecord(item)) return undefined;
    const chapterId = item.chapterId;
    const revisionId = item.revisionId;
    const text = item.text;
    if (!isCleanText(chapterId) || !isRevisionId(revisionId) || typeof text !== 'string') return undefined;
    if (seen.has(chapterId)) return undefined;
    seen.add(chapterId);
    chapters.push({ chapterId, revisionId, text });
  }
  return chapters;
}

/**
 * 对 `parseStoryRecord` 之后仍可能被静默放过的可选字段错误、标识/人名裁边做补充校验。
 * 解析器对可选字段（holdingId/branchId/previousRecordId/holder/owner/condition/usable，
 * 以及 promise 的 branchId/previousRecordId/terms/note/doneBy）会记录错误却仍返回 ok；
 * 这里按“任何结构坏整份 invalid”把那些形状补拦下来，但不重述解析器文案。
 */
function hasValidRecordFields(raw: Record<string, unknown>, record: StoryRecord): boolean {
  const basis = isRecord(raw.basis) ? raw.basis : undefined;
  if (basis === undefined || !isCleanText(basis.chapterId)) return false;
  if (!isCleanText(raw.recordId)) return false;

  if (record.kind === 'holding') {
    if (raw.holdingId !== undefined && !isCleanText(raw.holdingId)) return false;
    if (raw.branchId !== undefined && !isCleanText(raw.branchId)) return false;
    if (raw.previousRecordId !== undefined && !isCleanText(raw.previousRecordId)) return false;
    if (!isCleanText(raw.subject)) return false;
    const changes = isRecord(raw.changes) ? raw.changes : undefined;
    if (changes === undefined) return false;
    if (changes.owner !== undefined && !isCleanText(changes.owner)) return false;
    if (changes.holder !== undefined && !isCleanText(changes.holder)) return false;
    if (changes.condition !== undefined && !isNonBlankString(changes.condition)) return false;
    if (changes.usable !== undefined && !isUsable(changes.usable)) return false;
    return isNonBlankString(changes.state);
  }

  if (raw.branchId !== undefined && !isCleanText(raw.branchId)) return false;
  if (raw.previousRecordId !== undefined && !isCleanText(raw.previousRecordId)) return false;
  if (!isCleanText(raw.promiseId)) return false;
  if (!isCleanText(raw.promisor) || !isCleanText(raw.promisee)) return false;
  if (!isNonBlankString(raw.content)) return false;
  if (raw.terms !== undefined && !isNonBlankString(raw.terms)) return false;
  if (raw.note !== undefined && !isNonBlankString(raw.note)) return false;
  if (raw.doneBy !== undefined && !isCleanText(raw.doneBy)) return false;
  return true;
}

/** 校验并解析全部记录；任意一条结构坏，整份输入 invalid（包括非目标记录）。 */
function parseRecords(raw: unknown): readonly ParsedRecordEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_RECORDS || !isDenseArray(raw)) return undefined;
  const entries: ParsedRecordEntry[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isRecord(item)) return undefined;
    const parsed = parseStoryRecord(item);
    if (!parsed.ok) return undefined;
    if (!hasValidRecordFields(item, parsed.record)) return undefined;
    entries.push({ index, record: parsed.record });
  }
  return entries;
}

/**
 * 把目标事件接成唯一一条链。
 *
 * - 目标事件的 recordId 必须在全体 records 内唯一（与 promise、别支、别件、旧行重号都算冲突）。
 * - 根必须唯一；任一前驱缺失、指向非目标记录、分叉、成环或不可达，都返回 undefined（code: chain）。
 * - 只跟随 previousRecordId；非目标之间的重号或链形不参与判断。
 * @returns 按根到末排列的目标事件；不成立时 undefined。
 */
function traceChain(
  targetEvents: readonly TargetEvent[],
  allEntries: readonly ParsedRecordEntry[],
): readonly TargetEvent[] | undefined {
  const recordIdCounts = new Map<string, number>();
  for (const entry of allEntries) {
    const recordId = entry.record.recordId;
    recordIdCounts.set(recordId, (recordIdCounts.get(recordId) ?? 0) + 1);
  }

  const targetById = new Map<string, TargetEvent>();
  for (const event of targetEvents) {
    const recordId = event.record.recordId;
    if ((recordIdCounts.get(recordId) ?? 0) !== 1) return undefined;
    targetById.set(recordId, event);
  }

  const roots: TargetEvent[] = [];
  for (const event of targetEvents) {
    if (event.record.previousRecordId === undefined) roots.push(event);
  }
  if (roots.length !== 1) return undefined;
  const root = roots[0];
  if (root === undefined) return undefined;

  // 每个目标事件至多一个后继；同一前驱被两个目标事件指向即分叉。
  const successors = new Map<string, TargetEvent>();
  for (const event of targetEvents) {
    const previousId = event.record.previousRecordId;
    if (previousId === undefined) continue;
    // 前驱必须恰好是目标事件之一；非目标或不存在都使链不成立（跨对象引用/断链）。
    const previous = targetById.get(previousId);
    if (previous === undefined) return undefined;
    if (successors.has(previousId)) return undefined;
    successors.set(previousId, event);
  }

  const chain: TargetEvent[] = [];
  const visited = new Set<string>();
  let current: TargetEvent | undefined = root;
  while (current !== undefined) {
    const recordId = current.record.recordId;
    if (visited.has(recordId)) return undefined;
    visited.add(recordId);
    chain.push(current);
    current = successors.get(recordId);
  }
  // 唯一根之外的孤立环、断开的另一截链都属于不可达，不输出半截链。
  if (chain.length !== targetEvents.length) return undefined;
  return chain;
}

/** 按一条事件的 basis 在指定章/修订核对原句；不跨章、不跨修订补正。 */
function locateChapterStep(
  record: HoldingEvent,
  chaptersById: ReadonlyMap<string, Chapter>,
): { readonly check: HoldingTrailCheck; readonly point: HoldingTrailPoint | null } {
  const basis = record.basis;
  const chapter = chaptersById.get(basis.chapterId);
  if (chapter === undefined) return { check: 'unavailable', point: null };
  if (chapter.revisionId !== basis.revisionId) return { check: 'stale', point: null };
  const spot = locatePreviewBasis(chapter.text, basis.quote);
  if (spot.match !== 'unique') return { check: spot.match, point: null };
  const only = spot.points[0];
  if (only === undefined) return { check: 'missing', point: null };
  return { check: 'unique', point: { offset: only.offset, line: only.line } };
}

function trace(input: unknown): HoldingTrailResult {
  if (!isPlainObject(input)) return fail('invalid');

  // 版本门禁先于材料校验：先验标识形状，再逐字比较，不裁边或解析版本内容。
  const versionId = input.versionId;
  const expectedVersionId = input.expectedVersionId;
  if (!isCleanText(versionId) || !isCleanText(expectedVersionId)) return fail('invalid');
  if (versionId !== expectedVersionId) return fail('version');

  // 目标物件只按显式 branchId + holdingId 选定；不 trim，不接受空白或控制字符。
  const branchId = input.branchId;
  const holdingId = input.holdingId;
  if (!isCleanText(branchId) || !isCleanText(holdingId)) return fail('invalid');

  const chapters = parseChapters(input.chapters);
  if (chapters === undefined) return fail('invalid');
  const entries = parseRecords(input.records);
  if (entries === undefined) return fail('invalid');

  // 缺 holdingId / branchId 的旧行、同名异件、别支、promise 都不是目标，不能借用。
  const targetEvents: TargetEvent[] = [];
  for (const entry of entries) {
    const record = entry.record;
    if (record.kind !== 'holding') continue;
    if (record.branchId !== branchId || record.holdingId !== holdingId) continue;
    targetEvents.push({ index: entry.index, record });
  }
  if (targetEvents.length === 0) {
    return { ok: true, state: 'unknown', steps: [], holderAt: null };
  }

  const chain = traceChain(targetEvents, entries);
  if (chain === undefined) return fail('chain');

  const chaptersById = new Map<string, Chapter>();
  for (const chapter of chapters) chaptersById.set(chapter.chapterId, chapter);

  const steps: HoldingTrailStep[] = [];
  let allUnique = true;
  let holderAt: number | null = null;
  for (const event of chain) {
    const located = locateChapterStep(event.record, chaptersById);
    if (located.check !== 'unique') allUnique = false;
    steps.push({ index: event.index, check: located.check, point: located.point });
    // 只认明确的 changes.holder；owner/state/可用性/条件/正文提及都到此为止。
    if (event.record.changes.holder !== undefined) holderAt = event.index;
  }

  if (!allUnique) return { ok: true, state: 'pending', steps, holderAt: null };
  return { ok: true, state: 'located', steps, holderAt };
}

/**
 * 追踪显式支线 + 物件的事件链，并逐条核对原文依据。
 *
 * @param input 未知输入；根须为普通对象，含版本键、chapters、branchId、holdingId、records。
 * @returns 失败仅 `{ok:false, code}`（version/invalid/chain）；成功仅
 *   `{ok:true, state, steps, holderAt}`，不含物件名、人名、原句或字段内容。
 */
export function traceHoldingTrail(input: unknown): HoldingTrailResult {
  try {
    return trace(input);
  } catch {
    // 恶意 getter、撤销代理或任何底层异常：不抛原生异常，按输入无效处理。
    return fail('invalid');
  }
}
