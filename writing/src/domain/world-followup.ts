/**
 * D｜物件交接与履约：把“最后一次有据的持有人”与“一项承诺的最后真实状态”并排核对。
 *
 * 只读、同步、纯函数层。给定显式支线、物件身份与承诺身份，先用 07 的
 * `traceHoldingTrail` 原样核对整份 records 数组并算出 holding，再按
 * `previousRecordId` 把同支同 `promiseId` 的承诺事件接成唯一一条链，逐条回到每条
 * basis 指定的章与修订核对原句；最后只在两边都 located、最后明确持有者有据且承诺
 * 末条状态为 fulfilled 时，比较“最后明确持有记录”与“兑现依据”是不是同一处原文。
 *
 * 边界：
 * - 两条证据链相互独立：物件侧完全由 07 判定；承诺侧只匹配 `kind:'promise'` 且显式
 *   同 `branchId`、`promiseId` 的事件，不按物名、同一人、关键词或正文同样字句自动
 *   配对，也不向旧支线或同文借位。
 * - 承诺链与 07 物件链同口径：目标事件 `recordId` 在全表唯一，依 `previousRecordId`
 *   串成单根、无分叉、无环、全部可达的唯一链；断链、跨对象引用、重号均整份 `chain`。
 *   同链只要求 promiseKind、promisor、promisee、content 一致；不要求履行人（doneBy）
 *   等于许诺人，也不把 doneBy、note、terms 当作链身份。
 * - 只有全部依据在同版唯一命中才 located；有任一步未唯一命中则 pending 并保留逐项
 *   结果，status/statusAt 与 holderAt 一样不给。open 只表示有据而尚未结清，不按后文
 *   没提自动结清。
 * - 比较只回答“最后明确持有记录与兑现依据是不是同章同版同偏移同句”，不证明交接给了
 *   谁、因果、是否真的兑现、是否合理，也不代替主笔读正文。
 * - 结果严格白名单：只给状态、逐项检查、偏移/行号、records 原始下标与比较类别，绝不
 *   回显物件名、人名、承诺内容、原句、章号或任何字段内容。
 */

import { locatePreviewBasis } from './preview-location.js';
import { traceHoldingTrail } from './holding-trail.js';
import { parseStoryRecord } from './story-records.js';
import type { HoldingTrailCheck, HoldingTrailPoint, HoldingTrailStep } from './holding-trail.js';
import type { PromiseEvent, StoryPromiseStatus, StoryRecord } from './story-records.js';

/** 承诺侧最多接受的记录条数（与 07 物件侧一致；整份 records 也由 07 先行校验）。 */
const MAX_RECORDS = 4096;
/** C/D 共用：最多接受的章数。 */
const MAX_CHAPTERS = 256;
/** 章节修订标识：sha256: 加 64 位小写十六进制。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
/** 控制字符（C0、DEL、C1）与行分隔符。 */
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;

/** 唯一命中的起点；offset 按规范化 LF 正文的 UTF-16 单元计（0 起），line 按 LF 计（1 起）。 */
export type WorldFollowupPoint = HoldingTrailPoint;

/** 单条依据的核对结果：章缺 unavailable、错修订 stale，否则同版定位的三种结果。 */
export type WorldFollowupCheck = HoldingTrailCheck;

/** 链上一条事件的核对记录；index 为该事件在输入 records 中的原始下标。 */
export type WorldFollowupStep = HoldingTrailStep;

/** 物件侧：07 `traceHoldingTrail` 成功结果去掉 ok，不重述其语义。 */
export interface WorldFollowupHolding {
  readonly state: 'located' | 'pending' | 'unknown';
  readonly steps: readonly WorldFollowupStep[];
  /** 沿链最后一条明确 changes.holder 的原始下标；非 located 或未明确给出时为 null。 */
  readonly holderAt: number | null;
}

/** 承诺侧：沿链逐条核对后的整体状态与末条真实状态。 */
export interface WorldFollowupPromise {
  readonly state: 'located' | 'pending' | 'unknown';
  readonly steps: readonly WorldFollowupStep[];
  /** 仅 located 时为末条事件的原样状态；pending/unknown 恒为 null。 */
  readonly status: StoryPromiseStatus | null;
  /** 仅 located 时为末条事件在输入 records 中的原始下标；pending/unknown 恒为 null。 */
  readonly statusAt: number | null;
}

/** 最后明确持有记录与兑现依据的两处原文比较；不裁定因果、归属或合理性。 */
export type WorldFollowupComparison = 'same_passage' | 'different_passages' | 'not_comparable';

/** 成功结果严格白名单。 */
export interface WorldFollowupSuccess {
  readonly ok: true;
  readonly holding: WorldFollowupHolding;
  readonly promise: WorldFollowupPromise;
  readonly comparison: WorldFollowupComparison;
}

/** 失败只给 code：版本不符、输入/结构无效，或任一目标链不成立。 */
export interface WorldFollowupFailure {
  readonly ok: false;
  readonly code: 'version' | 'invalid' | 'chain';
}

export type WorldFollowupResult = WorldFollowupSuccess | WorldFollowupFailure;

interface Chapter {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

interface ParsedEntry {
  readonly index: number;
  readonly record: StoryRecord;
}

interface PromiseTarget {
  readonly index: number;
  readonly record: PromiseEvent;
}

function fail(code: WorldFollowupFailure['code']): WorldFollowupFailure {
  return { ok: false, code };
}

/** 非数组的普通对象（记录本身沿用 parseStoryRecord 的同类口径）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 输入根必须是普通对象：字面量、JSON 反序列化结果或空原型对象；类实例等不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 编号、人名与标识：非空字符串，无首尾空白或控制字符，按原样精确区分。
 * 与 07 同口径：不做“裁边后等于某个合法值”的隐式归一。
 */
function isCleanText(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

function isRevisionId(value: unknown): value is string {
  return typeof value === 'string' && REVISION_ID.test(value);
}

/** 数组必须稠密：0..length-1 每个下标都是自身属性，不接受空洞。 */
function isDenseArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return true;
}

function own(row: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(row, key) ? row[key] : undefined;
}

/** 只复制相应记录类型声明的字段；不展开额外备注，也不读取继承值。 */
function fields(row: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of names) {
    if (Object.hasOwn(row, key)) result[key] = row[key];
  }
  return result;
}

/** 两条链共用同一批原始值。先保留未裁边字段，交由 07 验完整数组，再按同一原下标核承诺。 */
function captureRecords(raw: unknown): readonly Record<string, unknown>[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_RECORDS || !isDenseArray(raw)) return undefined;
  const result: Record<string, unknown>[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item: unknown = raw[i];
    if (!isPlainObject(item)) return undefined;
    const row = fields(item, ['kind', 'recordId', 'branchId', 'previousRecordId']);
    const basis = own(item, 'basis');
    if (!isPlainObject(basis)) return undefined;
    row.basis = fields(basis, ['chapterId', 'revisionId', 'quote']);
    if (row.kind === 'holding') {
      const changes = own(item, 'changes');
      if (!isPlainObject(changes)) return undefined;
      Object.assign(row, fields(item, ['holdingId', 'subject', 'subjectKind']));
      row.changes = fields(changes, ['state', 'holder', 'owner', 'condition', 'usable']);
    } else if (row.kind === 'promise') {
      Object.assign(row, fields(item, [
        'promiseId', 'promiseKind', 'promisor', 'promisee', 'content', 'terms', 'status', 'note', 'doneBy',
      ]));
    } else return undefined;
    result.push(row);
  }
  return result;
}

/** 校验章切片：至多 256 章、稠密、chapterId 唯一且严格、修订标识合法、正文为字符串（可空）。 */
function parseChapters(raw: unknown): readonly Chapter[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_CHAPTERS || !isDenseArray(raw)) return undefined;
  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isPlainObject(item)) return undefined;
    const chapterId = own(item, 'chapterId');
    const revisionId = own(item, 'revisionId');
    const text = own(item, 'text');
    if (!isCleanText(chapterId) || !isRevisionId(revisionId) || typeof text !== 'string') return undefined;
    if (seen.has(chapterId)) return undefined;
    seen.add(chapterId);
    chapters.push({ chapterId, revisionId, text });
  }
  return chapters;
}

/**
 * 解析 records 为带原始下标的正式记录。
 * 更严格的标识/可选字段校验已由 07 `traceHoldingTrail` 对同一份原数组完成；这里仍
 * 独立复核 parseStoryRecord 与稠密/上限，任何一条坏都整份 invalid，不输出半截。
 */
function parseRecords(raw: unknown): readonly ParsedEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_RECORDS || !isDenseArray(raw)) return undefined;
  const entries: ParsedEntry[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isRecord(item)) return undefined;
    const parsed = parseStoryRecord(item);
    if (!parsed.ok) return undefined;
    entries.push({ index, record: parsed.record });
  }
  return entries;
}

/**
 * 把同支同 promiseId 的目标承诺事件接成唯一一条链。
 *
 * - 目标事件 recordId 必须在全体 records 内唯一（与 holding、别支、别件、旧行重号都算冲突）。
 * - 根必须唯一；任一前驱缺失、指向非目标记录、分叉、成环或不可达，都返回 undefined（code: chain）。
 * - 只跟随 previousRecordId；非目标之间的重号或链形不参与判断。
 * - 同链 promiseKind、promisor、promisee、content 必须一致；doneBy、note、terms 不参与链身份。
 * @returns 按根到末排列的目标事件；不成立时 undefined。
 */
function tracePromiseChain(
  targetEvents: readonly PromiseTarget[],
  allEntries: readonly ParsedEntry[],
): readonly PromiseTarget[] | undefined {
  const recordIdCounts = new Map<string, number>();
  for (const entry of allEntries) {
    const recordId = entry.record.recordId;
    recordIdCounts.set(recordId, (recordIdCounts.get(recordId) ?? 0) + 1);
  }

  const targetById = new Map<string, PromiseTarget>();
  for (const event of targetEvents) {
    const recordId = event.record.recordId;
    if ((recordIdCounts.get(recordId) ?? 0) !== 1) return undefined;
    targetById.set(recordId, event);
  }

  const roots: PromiseTarget[] = [];
  for (const event of targetEvents) {
    if (event.record.previousRecordId === undefined) roots.push(event);
  }
  if (roots.length !== 1) return undefined;
  const root = roots[0];
  if (root === undefined) return undefined;

  // 每个目标事件至多一个后继；同一前驱被两个目标事件指向即分叉。
  const successors = new Map<string, PromiseTarget>();
  for (const event of targetEvents) {
    const previousId = event.record.previousRecordId;
    if (previousId === undefined) continue;
    // 前驱必须恰好是目标事件之一；非目标（holding、别支、别承诺、缺 ID 旧行）都算跨对象/断链。
    if (!targetById.has(previousId)) return undefined;
    if (successors.has(previousId)) return undefined;
    successors.set(previousId, event);
  }

  const chain: PromiseTarget[] = [];
  const visited = new Set<string>();
  let current: PromiseTarget | undefined = root;
  while (current !== undefined) {
    const recordId = current.record.recordId;
    if (visited.has(recordId)) return undefined;
    visited.add(recordId);
    chain.push(current);
    current = successors.get(recordId);
  }
  // 唯一根之外的孤立环、断开的另一截链都属于不可达，不输出半截链。
  if (chain.length !== targetEvents.length) return undefined;

  const first = chain[0];
  if (first === undefined) return undefined;
  for (const event of chain) {
    const record = event.record;
    if (record.promiseKind !== first.record.promiseKind
      || record.promisor !== first.record.promisor
      || record.promisee !== first.record.promisee
      || record.content !== first.record.content) return undefined;
  }
  return chain;
}

/** 按一条承诺事件的 basis 在指定章/修订核对原句；不跨章、不跨修订补正。 */
function locateChapterStep(
  record: PromiseEvent,
  chaptersById: ReadonlyMap<string, Chapter>,
): { readonly check: WorldFollowupCheck; readonly point: WorldFollowupPoint | null } {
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

/**
 * 只在两边都 located、holderAt 非 null、promise.status 为 fulfilled 时才比较两处依据；
 * 同章、同修订、同 offset、同一 trim 后引句才是 same_passage，可比但不相同为
 * different_passages，其余一律 not_comparable。
 */
function comparePassages(
  holding: WorldFollowupHolding,
  holderStep: WorldFollowupStep | undefined,
  holderRecord: StoryRecord | undefined,
  promise: WorldFollowupPromise,
  fulfillmentStep: WorldFollowupStep | undefined,
  fulfillmentRecord: PromiseEvent | undefined,
): WorldFollowupComparison {
  if (holding.state !== 'located' || holding.holderAt === null) return 'not_comparable';
  if (promise.state !== 'located' || promise.status !== 'fulfilled' || promise.statusAt === null) {
    return 'not_comparable';
  }
  if (holderStep === undefined || holderStep.point === null || holderRecord === undefined) return 'not_comparable';
  if (fulfillmentStep === undefined || fulfillmentStep.point === null || fulfillmentRecord === undefined) {
    return 'not_comparable';
  }
  const sameChapter = holderRecord.basis.chapterId === fulfillmentRecord.basis.chapterId;
  const sameRevision = holderRecord.basis.revisionId === fulfillmentRecord.basis.revisionId;
  const sameOffset = holderStep.point.offset === fulfillmentStep.point.offset;
  // parseStoryRecord 已按旧口径 trim 引句；这里再按“同一 trim 后引句”显式比较。
  const sameQuote = holderRecord.basis.quote.trim() === fulfillmentRecord.basis.quote.trim();
  return sameChapter && sameRevision && sameOffset && sameQuote ? 'same_passage' : 'different_passages';
}

function trace(input: unknown): WorldFollowupResult {
  if (!isPlainObject(input)) return fail('invalid');

  // 版本门禁先于材料校验：先验标识形状，再逐字比较，不裁边或解析版本内容。
  const versionId = own(input, 'versionId');
  const expectedVersionId = own(input, 'expectedVersionId');
  if (!isCleanText(versionId) || !isCleanText(expectedVersionId)) return fail('invalid');
  if (versionId !== expectedVersionId) return fail('version');

  // 先过双键和 promiseId（以及物件侧显式支线/物件标识）的形状检查；不做隐式裁边。
  const branchId = own(input, 'branchId');
  const holdingId = own(input, 'holdingId');
  const promiseId = own(input, 'promiseId');
  if (!isCleanText(branchId) || !isCleanText(holdingId) || !isCleanText(promiseId)) return fail('invalid');

  const chapters = parseChapters(own(input, 'chapters'));
  if (chapters === undefined) return fail('invalid');
  const records = captureRecords(own(input, 'records'));
  if (records === undefined) return fail('invalid');
  const holdingTrail = traceHoldingTrail({ versionId, expectedVersionId, branchId, holdingId, chapters, records });
  if (!holdingTrail.ok) return fail(holdingTrail.code);
  const entries = parseRecords(records);
  if (entries === undefined) return fail('invalid');

  const chaptersById = new Map<string, Chapter>();
  for (const chapter of chapters) chaptersById.set(chapter.chapterId, chapter);

  // 07 成功结果去掉 ok；逐项复制，避免与上游结果共享可变引用。
  const holding: WorldFollowupHolding = {
    state: holdingTrail.state,
    steps: holdingTrail.steps.map(step => ({
      index: step.index,
      check: step.check,
      point: step.point === null ? null : { offset: step.point.offset, line: step.point.line },
    })),
    holderAt: holdingTrail.holderAt,
  };

  // 承诺侧：只按 kind+branchId+promiseId 显式选定，不借旧支、同名或同文。
  const targets: PromiseTarget[] = [];
  for (const entry of entries) {
    const record = entry.record;
    if (record.kind !== 'promise') continue;
    if (record.branchId !== branchId || record.promiseId !== promiseId) continue;
    targets.push({ index: entry.index, record });
  }

  let promise: WorldFollowupPromise;
  let fulfillmentStep: WorldFollowupStep | undefined;
  let fulfillmentRecord: PromiseEvent | undefined;
  if (targets.length === 0) {
    promise = { state: 'unknown', steps: [], status: null, statusAt: null };
  } else {
    const chain = tracePromiseChain(targets, entries);
    if (chain === undefined) return fail('chain');

    const steps: WorldFollowupStep[] = [];
    let allUnique = true;
    for (const event of chain) {
      const located = locateChapterStep(event.record, chaptersById);
      if (located.check !== 'unique') allUnique = false;
      steps.push({ index: event.index, check: located.check, point: located.point });
    }

    const lastEvent = chain[chain.length - 1];
    const lastStep = steps[steps.length - 1];
    if (!allUnique) {
      // 有任一步未唯一命中：保留 steps，但 status/statusAt 一律不给。
      promise = { state: 'pending', steps, status: null, statusAt: null };
    } else if (lastEvent !== undefined && lastStep !== undefined && lastStep.point !== null) {
      // 全部唯一：状态取链末条的真实 status，statusAt 为该条原始下标。
      promise = { state: 'located', steps, status: lastEvent.record.status, statusAt: lastEvent.index };
      fulfillmentStep = lastStep;
      fulfillmentRecord = lastEvent.record;
    } else {
      // 不可达：unique 步骤必有 point，链非空必有末条；防御性拒绝而不输出半截形状。
      return fail('invalid');
    }
  }

  // 最后明确持有记录：holderAt 指向 07 链上最后一条 changes.holder 的原下标。
  let holderStep: WorldFollowupStep | undefined;
  let holderRecord: StoryRecord | undefined;
  if (holding.state === 'located' && holding.holderAt !== null) {
    holderStep = holding.steps.find(step => step.index === holding.holderAt);
    holderRecord = entries[holding.holderAt]?.record;
  }

  const comparison = comparePassages(
    holding,
    holderStep,
    holderRecord,
    promise,
    fulfillmentStep,
    fulfillmentRecord,
  );
  return { ok: true, holding, promise, comparison };
}

/**
 * 追踪显式支线 + 物件与显式承诺的并排后果链，并逐条核对原文依据。
 *
 * @param input 未知输入；根须为普通对象，含版本键、chapters、branchId、holdingId、
 *   promiseId、records。chapters/records 的完整校验与物件链由 07 `traceHoldingTrail`
 *   对原输入原样完成，本函数不预过滤、不重排。
 * @returns 失败仅 `{ok:false, code}`（version/invalid/chain）；成功仅
 *   `{ok:true, holding:{state,steps,holderAt}, promise:{state,steps,status,statusAt}, comparison}`，
 *   不含物件名、人名、承诺内容、原句、章号或字段内容。
 */
export function traceWorldFollowup(input: unknown): WorldFollowupResult {
  try {
    return trace(input);
  } catch {
    // 恶意 getter、撤销代理或任何底层异常：不抛原生异常，按输入无效处理。
    return fail('invalid');
  }
}
