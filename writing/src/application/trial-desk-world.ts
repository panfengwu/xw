/**
 * D｜试读主笔案头：查一件物与一次承诺在接点之前的后续。
 *
 * 只读、异步的用例层：输入只有 `{holdingId, promiseRecordId}` 两个原
 * `writing_story_query` 编号。按主控构造并已核过身份的 `scope`（source/index/…）
 * 定位同支、接点范围内的目标事件，只读真正用到的章，再原样交给 08 的
 * `traceWorldFollowup` 核对两条链，最后按本组白名单收窄结果。
 *
 * 边界：
 * - 只接受 `{holdingId, promiseRecordId}` 两个非空、无首尾空白/控制字符、最长 200
 *   JS 单元的编号；未知字段、继承值、非普通对象一律 `invalid`，不读盘、不碰索引。
 * - `scope` 来自主控，不来自模型。仍独立复核 `source.projectId === index.projectId`、
 *   源支线存在、`predecessor` 的章号/修订/章序与索引同支章三项完全一致；只认同支线
 *   且 `order <= source.predecessor.order` 的章。接点之后的章不读、不计入。
 * - 所点承诺事件的定位集合只含：同支、basis 章在接点内、kind 为 promise、记录号
 *   等于所点 promiseRecordId 的记录。恰有一条才算定位成功；0 条（含缺明确支线、
 *   非承诺、只在异支）、多条同号匹配、所点事件 basis 越界都 `scope`。所点事件
 *   自身 basis 章查不到或属别支按 `stale`。物件必须在本分支范围内有显式
 *   holdingId；没有或只有范围外的都 `scope`。异支/未来/别类同号不参与定位。
 * - 给 08 的是两条目标链在范围内的事件（原相对次序、不截中段、不拼其它物件）。
 *   索引里明确同支同目标却查不到依据章（无此章或章属别支）不能静默丢事件，整份
 *   `stale`；目标链所有事件（含被点事件、holding 链与同 promiseId 后续事件）的
 *   recordId 在 index.storyRecords 全表重复、断链、上游指向别链按 `chain`——所以
 *   定位不借异支，但异支/未来/别类的同号仍会在全表重号处报 `chain`，不静默。
 * - 相关章按需去重读取：先查索引，再调 `scope.chapter`，核 chapterId、revisionId
 *   与 `scope.hasher` 的真实 sha256；索引有章但读取不可用或真实哈希不符不得当作没
 *   发生，整份 `stale`。有效切片所引旧修订或缺引句保留 08 的 `pending`。文件实际
 *   改动（真实哈希不符）整份 `stale`，不是 `pending`。
 * - 不写世界、记忆、索引、台账或任何文件；不调用 `service.readDraft`、`ledger`。
 *   成功只给 `{ok, action:'world', holding:{state,at}, promise:{state,status,at},
 *   comparison}`；`at` 是 holderAt/statusAt 原下标回查到的最后明确持有/承诺末条状态
 *   依据 `{order,line}`，对应下标为 null 则 null。失败只有 `{ok:false,code}`，不回显
 *   正文、路径、内部哈希、错误详情或任何编号原值。
 */

import { parseStageTrialPreviewSource } from '../domain/continuation.js';
import { traceWorldFollowup } from '../domain/world-followup.js';
import type { StageTrialPreviewSource } from '../domain/continuation.js';
import type { ChapterRecord, ProjectIndex } from '../domain/project.js';
import type { PromiseEvent, StoryPromiseStatus, StoryRecord } from '../domain/story-records.js';
import type { WorldFollowupComparison, WorldFollowupStep } from '../domain/world-followup.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';

/** 编号合法最长 200 个 JS UTF-16 单元；不裁边。 */
const MAX_ID_LENGTH = 200;
/** 目标记录（两条目标链在范围内的事件）最多 4096 条，与 08 同口径。 */
const MAX_TARGET_RECORDS = 4096;
/** 相关章最多 256 章，与 08 同口径；不拿整本书章数当上限。 */
const MAX_RELATED_CHAPTERS = 256;
/** 控制字符（C0、DEL、C1）与行分隔符。 */
const CONTROL_CHARS = /[\p{Cc}\u2028\u2029]/u;
/** 正文修订标识：sha256: 加 64 位小写十六进制。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;

/** 主控注入的只读依赖；`ctx`、`service`、`ledger` 在本线不读取。 */
export interface DeskWorldScope {
  readonly source: StageTrialPreviewSource;
  readonly index: ProjectIndex;
  readonly ctx: CallContext;
  readonly hasher: HasherPort;
  readonly service: Pick<WritingService, 'readDraft'>;
  /** 只按索引规范路径读同支范围内的一章；读不到/哈希不符按 A 的约定抛安全错误。 */
  chapter(chapterId: string): Promise<{ readonly chapterId: string; readonly revisionId: string; readonly text: string } | null>;
  ledger(): Promise<unknown | null>;
}

/** 08 的三态枚举，本线原样转述。 */
export type DeskWorldState = 'located' | 'pending' | 'unknown';

/** 最后明确持有/承诺末条状态的依据位置：章序与行号均 1 起。 */
export interface DeskWorldAt {
  readonly order: number;
  readonly line: number;
}

export interface DeskWorldHolding {
  readonly state: DeskWorldState;
  readonly at: DeskWorldAt | null;
}

export interface DeskWorldPromise {
  readonly state: DeskWorldState;
  readonly status: StoryPromiseStatus | null;
  readonly at: DeskWorldAt | null;
}

/** 成功严格白名单；`state`、`status`、`comparison` 全部沿用 08 枚举。 */
export interface DeskWorldSuccess {
  readonly ok: true;
  readonly action: 'world';
  readonly holding: DeskWorldHolding;
  readonly promise: DeskWorldPromise;
  readonly comparison: WorldFollowupComparison;
}

/** 本线失败码；`invalid`/`scope`/`stale`/`read`/`limit`，另有 `chain`。 */
export type DeskWorldFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'chain';

export interface DeskWorldFailure {
  readonly ok: false;
  readonly code: DeskWorldFailureCode;
}

export type DeskWorldResult = DeskWorldSuccess | DeskWorldFailure;

/** 已复制到本地的业务参数；第一处 await 之前读完，之后不再碰请求对象。 */
interface DeskWorldRequest {
  readonly holdingId: string;
  readonly promiseRecordId: string;
}

/** 已独立复核过身份与范围的绑定。 */
interface DeskWorldBinding {
  readonly source: StageTrialPreviewSource;
  readonly index: ProjectIndex;
  readonly branchId: string;
  readonly throughOrder: number;
}

/** 实际会调用的两个端口；用最小结构读取，避免依赖 scope 的其它字段。 */
interface DeskWorldRuntime {
  readonly hasher: HasherPort;
  chapter(chapterId: string): Promise<unknown>;
}

/** 一条已核过身份与真实哈希的章切片（交给 08 前不裁正文）。 */
interface ChapterSlice {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

/** 某条记录的依据章解析结果。 */
type ChapterResolution =
  | { readonly kind: 'missing' }
  | { readonly kind: 'other-branch' }
  | { readonly kind: 'future' }
  | { readonly kind: 'in-range'; readonly chapter: ChapterRecord };

/** `at` 回查失败的哨兵；08 成功形状下不应出现。 */
const INVALID_AT = Symbol('invalid-world-at');
type LocatedAt = DeskWorldAt | null | typeof INVALID_AT;

function fail(code: DeskWorldFailureCode): DeskWorldFailure {
  return { ok: false, code };
}

/** 非数组对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 普通对象或空原型对象；类实例、Date、数组都不算。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 编号：非空字符串，无首尾空白、无控制字符/行分隔符，按原样精确区分，不裁边。
 * 最长 200 个 JS UTF-16 单元。
 */
function isCleanId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_ID_LENGTH
    && value.trim() === value
    && !CONTROL_CHARS.test(value);
}

/**
 * 只读自身键、固定名单的两个编号。未知字段（含符号键）、空值、继承值、非普通对象
 * 一律拒绝；值只读取一次并复制，之后不再读请求对象。任何抛错 getter/代理都按无效。
 */
function readRequest(input: unknown): DeskWorldRequest | null {
  try {
    if (!isPlainObject(input)) return null;
    if (Reflect.ownKeys(input).length !== 2) return null;
    if (!Object.hasOwn(input, 'holdingId') || !Object.hasOwn(input, 'promiseRecordId')) return null;
    const holdingId = input.holdingId;
    const promiseRecordId = input.promiseRecordId;
    if (!isCleanId(holdingId) || !isCleanId(promiseRecordId)) return null;
    return { holdingId, promiseRecordId };
  } catch {
    return null;
  }
}

/**
 * 独立复核 scope 的绑定身份与范围：
 * `source` 用现有解析器校验；`source.projectId === index.projectId`；源支线存在；
 * `predecessor` 的 chapterId/revisionId/order 与索引里同支章三项完全一致。
 * 任何不成立都按缺合法绑定范围处理（`scope`），不裁边、不读盘。
 */
function bindScope(scope: unknown): DeskWorldBinding | null {
  try {
    if (!isRecord(scope)) return null;
    const source = parseStageTrialPreviewSource(scope.source);
    if (source === undefined) return null;
    const rawIndex = scope.index;
    if (!isRecord(rawIndex)) return null;
    if (typeof rawIndex.projectId !== 'string' || rawIndex.projectId.length === 0) return null;
    if (source.projectId !== rawIndex.projectId) return null;
    const branches = rawIndex.branches;
    const chapters = rawIndex.chapters;
    const storyRecords = rawIndex.storyRecords;
    if (!Array.isArray(branches) || !Array.isArray(chapters) || !Array.isArray(storyRecords)) return null;
    if (!branches.some(branch => isRecord(branch) && branch.id === source.branchId)) return null;
    let predecessor: Record<string, unknown> | undefined;
    for (const chapter of chapters) {
      if (isRecord(chapter) && chapter.id === source.predecessor.chapterId) {
        predecessor = chapter;
        break;
      }
    }
    if (predecessor === undefined) return null;
    if (predecessor.branchId !== source.branchId
      || predecessor.revisionId !== source.predecessor.revisionId
      || predecessor.order !== source.predecessor.order) return null;
    return {
      source,
      index: rawIndex as unknown as ProjectIndex,
      branchId: source.branchId,
      throughOrder: source.predecessor.order,
    };
  } catch {
    return null;
  }
}

/**
 * 按依据章判定一条记录是否在接点范围内；只按索引的章 id 查，不按标题/正文找别章。
 * - `missing`：索引里没有依据章（或 basis/chapterId 不可读）；
 * - `other-branch`：依据章存在但属别支；
 * - `future`：依据章同支但 order 大于接点；
 * - `in-range`：同支且 order 不大于接点。
 */
function resolveChapter(
  record: unknown,
  chapters: readonly ChapterRecord[],
  branchId: string,
  throughOrder: number,
): ChapterResolution {
  if (!isRecord(record)) return { kind: 'missing' };
  const basis = record.basis;
  if (!isRecord(basis) || typeof basis.chapterId !== 'string' || basis.chapterId.length === 0) {
    return { kind: 'missing' };
  }
  const chapter = chapters.find(item => isRecord(item) && item.id === basis.chapterId);
  if (chapter === undefined) return { kind: 'missing' };
  if (chapter.branchId !== branchId) return { kind: 'other-branch' };
  if (chapter.order > throughOrder) return { kind: 'future' };
  return { kind: 'in-range', chapter };
}

/**
 * 端口抛错的安全映射：A 的 chapter/hasher 可能带 `.code`；只认 `stale` 与 `read`，
 * 其余异常、非对象抛错、读取错误对象失败都按 `read`。只取固定码，不读错误文案。
 */
function portFailureCode(error: unknown): 'stale' | 'read' {
  try {
    if (isRecord(error)) {
      const code = error.code;
      if (code === 'stale' || code === 'read') return code;
    }
  } catch {
    // 读取错误对象本身失败：按端口异常处理。
  }
  return 'read';
}

/**
 * 按 08 结果里的原下标回查依据位置：
 * - 下标为 null → null（对应 holderAt/statusAt 为 null）；
 * - 否则该下标必须在 08 的步骤里是 unique，且该条记录的依据章有章序；取该步行号。
 * 任何不一致返回哨兵，由调用方按结构错误（invalid）处理，不输出猜测位置。
 */
function locateAt(
  index: number | null,
  steps: readonly WorldFollowupStep[],
  records: readonly StoryRecord[],
  orderByChapter: ReadonlyMap<string, number>,
): LocatedAt {
  if (index === null) return null;
  if (!Number.isInteger(index) || index < 0 || index >= records.length) return INVALID_AT;
  const step = steps.find(item => item.index === index);
  if (step === undefined || step.check !== 'unique' || step.point === null) return INVALID_AT;
  const record = records[index];
  if (record === undefined) return INVALID_AT;
  const basis: unknown = record.basis;
  if (!isRecord(basis) || typeof basis.chapterId !== 'string') return INVALID_AT;
  const order = orderByChapter.get(basis.chapterId);
  if (order === undefined) return INVALID_AT;
  return { order, line: step.point.line };
}

async function run(scope: unknown, request: DeskWorldRequest): Promise<DeskWorldResult> {
  const binding = bindScope(scope);
  if (binding === null) return fail('scope');
  const { source, index, branchId, throughOrder } = binding;

  // 只取本线真正使用的两个端口；缺端口按端口不可用处理，不外泄 scope 内部形状。
  let runtime: DeskWorldRuntime;
  try {
    if (!isRecord(scope)) return fail('scope');
    const hasher = scope.hasher;
    const chapter = scope.chapter;
    if (typeof chapter !== 'function' || !isRecord(hasher) || typeof hasher.sha256 !== 'function') {
      return fail('read');
    }
    runtime = scope as unknown as DeskWorldRuntime;
  } catch {
    return fail('read');
  }

  // ---- 1. 定位所点承诺事件。 ----
  // 定位集合只含：同支、basis 章在接点内（同支且 order<=throughOrder）、kind:'promise'、
  // 记录号等于所点 promiseRecordId 的记录。恰有一条才算定位成功；0 条（含缺明确支线、
  // 非承诺、只在异支）、多条同号匹配、或所点事件 basis 越界都按 scope。
  // 所点事件自身 basis 章在索引里查不到/章属别支属于依据不可用，按 stale，不当作“没有”。
  // 异支/未来/别类记录即使同号也不参与定位；定位成功后再由下方“原表重号”兜住 chain。
  const locating: PromiseEvent[] = [];
  let locatingOutOfRange = false;
  let locatingMissingChapter = false;
  for (const record of index.storyRecords) {
    if (!isRecord(record)) continue;
    if (record.kind !== 'promise' || record.branchId !== branchId || record.recordId !== request.promiseRecordId) continue;
    const resolved = resolveChapter(record, index.chapters, branchId, throughOrder);
    if (resolved.kind === 'in-range') locating.push(record);
    else if (resolved.kind === 'future') locatingOutOfRange = true;
    else locatingMissingChapter = true;
  }
  if (locating.length > 1) return fail('scope');
  if (locating.length === 0) {
    if (locatingOutOfRange) return fail('scope');
    if (locatingMissingChapter) return fail('stale');
    return fail('scope');
  }
  const pointedRecord = locating[0];
  if (pointedRecord === undefined) return fail('scope');
  const promiseId = pointedRecord.promiseId;
  if (typeof promiseId !== 'string' || promiseId.length === 0) return fail('invalid');

  // ---- 2. 收集两条目标链在接点范围内的全部事件；保留原表相对次序，不截中段。 ----
  // 同支同目标但依据章查不到（或章属别支）的事件不能静默丢掉，整份 stale；
  // 依据章同支但 order 超过接点的属于“接点之后”，不读、不计入。
  const targetRecords: StoryRecord[] = [];
  const relatedChapters = new Map<string, ChapterRecord>();
  const orderByChapter = new Map<string, number>();
  let holdingInRange = 0;
  let missingEvidence = false;

  for (const record of index.storyRecords) {
    if (!isRecord(record)) continue;
    let target = false;
    if (record.kind === 'holding') {
      // 物件只认显式同支 + 显式 holdingId；缺 branchId 的旧行、同名异件、别支都不借。
      target = record.branchId === branchId && record.holdingId === request.holdingId;
    } else if (record.kind === 'promise') {
      // 承诺只认显式同支 + 同一稳定 promiseId；据此把所点事件前后的整条链收全。
      target = record.branchId === branchId && record.promiseId === promiseId;
    }
    if (!target) continue;
    const resolved = resolveChapter(record, index.chapters, branchId, throughOrder);
    if (resolved.kind === 'missing' || resolved.kind === 'other-branch') {
      missingEvidence = true;
      break;
    }
    if (resolved.kind === 'future') continue;
    targetRecords.push(record);
    if (record.kind === 'holding') holdingInRange += 1;
    if (!relatedChapters.has(resolved.chapter.id)) {
      relatedChapters.set(resolved.chapter.id, resolved.chapter);
      orderByChapter.set(resolved.chapter.id, resolved.chapter.order);
    }
  }
  if (missingEvidence) return fail('stale');
  // 物件必须在本分支范围内有显式 holdingId；没有或只有范围外的，统一 scope。
  if (holdingInRange === 0) return fail('scope');
  if (targetRecords.length > MAX_TARGET_RECORDS) return fail('limit');

  // ---- 3. 原表中目标 recordId 重复按 chain（过滤后 08 看不到的重复也要拦）。 ----
  const idCounts = new Map<string, number>();
  for (const record of index.storyRecords) {
    if (!isRecord(record)) continue;
    const recordId = record.recordId;
    if (typeof recordId === 'string') idCounts.set(recordId, (idCounts.get(recordId) ?? 0) + 1);
  }
  for (const record of targetRecords) {
    const recordId = record.recordId;
    if (typeof recordId === 'string' && (idCounts.get(recordId) ?? 0) > 1) return fail('chain');
  }

  // 相关章去重后最多 256；整本书有多少章不参与本上限。
  if (relatedChapters.size > MAX_RELATED_CHAPTERS) return fail('limit');

  // ---- 4. 只读用到的章：先查索引（上面已查），再核身份与真实 sha256。 ----
  // A 的 chapter 对范围内索引章的文件缺失/不可读/哈希不符抛 .code='stale'，
  // 端口 I/O 异常抛 .code='read'；按码映射。返回 null 时索引有章却读不到，同样 stale。
  const chapterSlices: ChapterSlice[] = [];
  for (const [chapterId, chapter] of relatedChapters) {
    let got: unknown;
    try {
      got = await runtime.chapter(chapterId);
    } catch (error) {
      return fail(portFailureCode(error));
    }
    if (got === null || got === undefined) return fail('stale');
    if (!isRecord(got)) return fail('read');
    const gotChapterId = got.chapterId;
    const gotRevisionId = got.revisionId;
    const gotText = got.text;
    if (typeof gotChapterId !== 'string' || typeof gotRevisionId !== 'string' || typeof gotText !== 'string') {
      return fail('read');
    }
    if (!REVISION_ID.test(chapter.revisionId)) return fail('invalid');
    if (gotChapterId !== chapterId || gotRevisionId !== chapter.revisionId) return fail('stale');
    let digest: unknown;
    try {
      digest = await runtime.hasher.sha256(gotText);
    } catch (error) {
      return fail(portFailureCode(error));
    }
    // 真实哈希必须同时等于索引章修订与端口回报的修订；文件实际改动整份 stale。
    if (digest !== chapter.revisionId || digest !== gotRevisionId) return fail('stale');
    chapterSlices.push({ chapterId, revisionId: chapter.revisionId, text: gotText });
  }

  // ---- 5. 交 08 核两条链；双键都取已核 source.versionId。 ----
  const traced = traceWorldFollowup({
    versionId: source.versionId,
    expectedVersionId: source.versionId,
    chapters: chapterSlices,
    branchId,
    holdingId: request.holdingId,
    promiseId,
    records: targetRecords,
  });
  if (!traced.ok) {
    // 08 只给 version/invalid/chain；版本双键相同且来自已核 source，version 不可达。
    if (traced.code === 'chain') return fail('chain');
    return fail('invalid');
  }

  // ---- 6. 按 08 原下标回查 at：两处分别看，不宣判交接完成或物主变化。 ----
  const holdingAt = locateAt(traced.holding.holderAt, traced.holding.steps, targetRecords, orderByChapter);
  if (holdingAt === INVALID_AT) return fail('invalid');
  const promiseAt = locateAt(traced.promise.statusAt, traced.promise.steps, targetRecords, orderByChapter);
  if (promiseAt === INVALID_AT) return fail('invalid');

  return {
    ok: true,
    action: 'world',
    holding: { state: traced.holding.state, at: holdingAt },
    promise: { state: traced.promise.state, status: traced.promise.status, at: promiseAt },
    comparison: traced.comparison,
  };
}

/**
 * 试读主笔案头：查一件物与一次承诺在接点之前的后续（只读）。
 *
 * @param scope 主控构造并已核身份的依赖；本函数仍独立复核 source/index/前章与范围。
 * @param input 未知输入；只接受普通对象上的 `{holdingId, promiseRecordId}` 两个编号。
 * @returns 成功严格 `{ok:true, action:'world', holding:{state,at}, promise:{state,status,at},
 *   comparison}`；失败只 `{ok:false, code}`（invalid/scope/stale/read/limit/chain）。
 *   不返回正文、物件名、人名、承诺内容、原句、章号、路径、内部哈希或错误详情。
 */
export async function readDeskWorld(scope: DeskWorldScope, input: unknown): Promise<DeskWorldResult> {
  const request = readRequest(input);
  if (request === null) return fail('invalid');
  try {
    return await run(scope, request);
  } catch {
    // 底层异常（恶意 getter、撤销代理、端口/索引意外）不外抛、不回显；按读取失败处理。
    return fail('read');
  }
}
