/**
 * 并行 09｜E 回读已选稿与直接前章（应用层只读案头入口）。
 *
 * 主笔在双开关的试读案头里，用已核的选版来源回读“直接前章”和“本稿”两处原文位置：
 * - 只接受两个短引文 `{support, counter?}`；输入结构与每个短引文都在首次 await 前校验并复制；
 * - scope 由主控构造：只认同一项目、同一支线、索引里完全一致的直接前章；本稿身份、稿号、版次与
 *   摘要只从受信 `source` 取得，不回读用户字段、说明、错误或缓存；
 * - 只读直接前章一章，核返回身份并用原 `HasherPort` 对真实 LF 文本重算摘要；
 * - 每个给定方向用一条声称、两条 `basisAt` 限定 cue（直接前章与 `@draft`）交 08 `readReviewEvidence`，
 *   前章命中再多也不会盖住本稿，也不把前章与稿拼接；
 * - 只回位置：`{ok:true,action:'review',rows:[{side,previous,draft}]}`，先支持后反向；未给 counter
 *   只有一行，不代表没有反证；不判断真假，不返回引句、正文、方向结论或审核标记；
 * - 失败只有 `{ok:false,code}`：invalid（输入）、scope（绑定范围）、stale（依据漂移/不符）、read（端口异常）。
 * - 只读：不调用审核提交、采用、写入或缓存，不注册工具，不读取未请求的章。
 */

import { parseStageTrialPreviewSource } from '../domain/continuation.js';
import type { StageTrialPreviewSource } from '../domain/continuation.js';
import { normalizeProjectDir } from '../domain/project.js';
import type { ProjectIndex } from '../domain/project.js';
import type { CallContext, HasherPort } from './ports.js';
import { readReviewEvidence } from './review-evidence.js';
import type { WritingService } from './writing-service.js';

/** 直接前章与保留稿章的定位上限，与 08/07 的输入口径一致。 */
const MAX_QUOTE_UNITS = 160;
/** 冻结稿接在正式章节之后时使用的保留章号。 */
const DRAFT_CHAPTER_ID = '@draft';

/** 旧系统生成的稿号：draft-vN，N 为正安全整数且无前导零。 */
const DRAFT_ID = /^draft-v([1-9][0-9]*)$/u;
/** 原续写任务号口径（08 读回入口同一限制）。 */
const CONTINUATION_ID = /^[A-Za-z0-9_-]{1,80}$/u;
/** 修订身份：sha256: 加 64 位小写十六进制。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;
/** 编号/版本身份不接受控制字符与行分隔符。 */
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;

/** 共享案头依赖：由主控构造并注入，不能来自模型；E 只用其中的 source/index/ctx/hasher/service/chapter。 */
export interface DeskReviewScope {
  readonly source: StageTrialPreviewSource;
  readonly index: ProjectIndex;
  readonly ctx: CallContext;
  readonly hasher: HasherPort;
  readonly service: Pick<WritingService, 'readDraft'>;
  readonly chapter: (chapterId: string) => Promise<{
    readonly chapterId: string;
    readonly revisionId: string;
    readonly text: string;
  } | null>;
  /** 仅 L 线使用；E 不读台账。 */
  readonly ledger?: () => Promise<unknown | null>;
}

/** 一个方向在一处的定位结果（同 044b；不含内部 chapterIndex）。 */
export interface DeskReviewSpot {
  readonly match: 'missing' | 'unique' | 'multiple';
  readonly points: readonly DeskReviewSpotPoint[];
  readonly more: boolean;
}

/** 命中起点：offset 按 JS UTF-16 单元 0 起，line 按 LF 1 起。 */
export interface DeskReviewSpotPoint {
  readonly offset: number;
  readonly line: number;
}

/** 一行对应一个给定方向：直接前章的命中与本稿的命中分开列出，互不覆盖。 */
export interface DeskReviewRow {
  readonly side: 'support' | 'counter';
  readonly previous: DeskReviewSpot;
  readonly draft: DeskReviewSpot;
}

/** 失败码：invalid 输入/结构；scope 绑定范围；stale 依据漂移/不符；read 端口异常。 */
export type DeskReviewFailureCode = 'invalid' | 'scope' | 'stale' | 'read';

/** 成功只有 ok/action/rows；失败只有 ok/code。 */
export type DeskReviewResult =
  | { readonly ok: true; readonly action: 'review'; readonly rows: readonly DeskReviewRow[] }
  | { readonly ok: false; readonly code: DeskReviewFailureCode };

type PlainRecord = Record<string, unknown>;
type CueSide = 'support' | 'counter';

/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期、映射等都不算。 */
function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 只读自身键：缺键与未规定的额外字段都不解读。 */
function own(record: PlainRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** 编号：非空、首尾无空白、无控制字符或行分隔符；精确区分，不折叠内部空白。 */
function isLabel(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.trim() === value
    && !FORBIDDEN_IN_LABEL.test(value);
}

/** 统一失败：只有 ok/code，两键固定，不带路径、正文、引句、身份或错误详情。 */
function failure(code: DeskReviewFailureCode): { readonly ok: false; readonly code: DeskReviewFailureCode } {
  return { ok: false, code };
}

interface ParsedQuotes {
  readonly support: string;
  readonly counter: string | undefined;
}

/**
 * 短引文 1–160 JS 单元、首尾不加空白、禁纯空；内部换行只允许 LF，出现 CR 即拒绝。
 * 不裁边、不折叠内部空白、不改标点；不解释语义。
 */
function isQuote(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= MAX_QUOTE_UNITS
    && value.trim() === value
    && !value.includes('\r');
}

/**
 * 只接受 `{support:string, counter?:string}` 两个自身键；额外键（含不可枚举与 symbol）、
 * 非普通对象、空串、缺 support、显式 counter 非合法引文一律 invalid。
 * 空串占位由 A 在工具层去掉，E 不把空串当“未给”；未给 counter 与给 counter 分开记录。
 */
function parseQuotes(input: unknown): ParsedQuotes | undefined {
  if (!isPlainRecord(input)) return undefined;
  let keys: (string | symbol)[];
  try {
    keys = Reflect.ownKeys(input);
  } catch {
    return undefined;
  }
  for (const key of keys) {
    if (key !== 'support' && key !== 'counter') return undefined;
  }
  const support = own(input, 'support');
  if (!isQuote(support)) return undefined;
  if (!Object.hasOwn(input, 'counter')) return { support, counter: undefined };
  const counter = own(input, 'counter');
  if (!isQuote(counter)) return undefined;
  return { support, counter };
}

interface BoundHasher {
  readonly hasher: HasherPort;
  readonly sha256: (this: unknown, text: string) => Promise<unknown>;
}

/** 在首个 await 前固定哈希端口方法；形状不可用或读取抛错一律视为 read 端口异常。 */
function captureHasher(value: unknown): BoundHasher | undefined {
  try {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return undefined;
    const sha256 = (value as { readonly sha256?: unknown }).sha256;
    if (typeof sha256 !== 'function') return undefined;
    return {
      hasher: value as unknown as HasherPort,
      sha256: sha256 as unknown as (this: unknown, text: string) => Promise<unknown>,
    };
  } catch {
    return undefined;
  }
}

/** 在首个 await 前固定读稿端口；没有可调用的 readDraft 视为 read 端口异常。 */
function captureService(value: unknown): Pick<WritingService, 'readDraft'> | undefined {
  try {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return undefined;
    const readDraft = (value as { readonly readDraft?: unknown }).readDraft;
    if (typeof readDraft !== 'function') return undefined;
    return value as unknown as Pick<WritingService, 'readDraft'>;
  } catch {
    return undefined;
  }
}

interface ChapterRecordSnapshot {
  readonly chapterId: string;
  readonly revisionId: string;
}

interface ScopeSnapshot {
  readonly scopeObject: object;
  readonly chapter: (this: unknown, chapterId: string) => Promise<unknown>;
  readonly chapterRecord: ChapterRecordSnapshot;
  readonly ctx: CallContext;
  readonly hasher: HasherPort;
  readonly sha256: (this: unknown, text: string) => Promise<unknown>;
  readonly service: Pick<WritingService, 'readDraft'>;
  readonly source: StageTrialPreviewSource;
  readonly draftVersion: number;
  readonly projectDir: string;
}

type SnapshotOutcome =
  | { readonly ok: true; readonly snapshot: ScopeSnapshot }
  | { readonly ok: false; readonly code: 'scope' | 'read' };

/**
 * 同步核准 scope 并复制全部后续要用的值：
 * - source 必须是合法的 StageTrialPreviewSource（身份、版本键、稿号与摘要形状）；
 * - source.projectId === index.projectId，源支线存在，predecessor 的章号、章序、修订与索引同支章完全一致；
 * - 稿号只允许 draft-vN 正安全整数（无前导零），版次即 N；来源任务号、版本键与目录须符合旧口径；
 * - 依赖形状不可用映射 read；其他绑定/范围不符统一 scope。此阶段不做任何读稿或读文件。
 */
function bindScope(scope: unknown): SnapshotOutcome {
  if (scope === null || (typeof scope !== 'object' && typeof scope !== 'function')) {
    return { ok: false, code: 'scope' };
  }
  const scopeObject = scope as object;
  const record = scope as Record<string, unknown>;
  let sourceRaw: unknown;
  let indexRaw: unknown;
  let ctxRaw: unknown;
  let hasherRaw: unknown;
  let serviceRaw: unknown;
  let chapterRaw: unknown;
  try {
    sourceRaw = record.source;
    indexRaw = record.index;
    ctxRaw = record.ctx;
    hasherRaw = record.hasher;
    serviceRaw = record.service;
    chapterRaw = record.chapter;
  } catch {
    return { ok: false, code: 'scope' };
  }

  let source: StageTrialPreviewSource | undefined;
  try {
    source = parseStageTrialPreviewSource(sourceRaw);
  } catch {
    source = undefined;
  }
  if (source === undefined) return { ok: false, code: 'scope' };

  // 传给 08 的版本键、任务号、稿号、章号必须是旧口径合法编号；不支持裁边或折叠。
  if (!isLabel(source.versionId)) return { ok: false, code: 'scope' };
  if (!CONTINUATION_ID.test(source.sourceContinuationId)) return { ok: false, code: 'scope' };
  if (!isLabel(source.predecessor.chapterId) || source.predecessor.chapterId === DRAFT_CHAPTER_ID) {
    return { ok: false, code: 'scope' };
  }
  if (!REVISION_ID.test(source.predecessor.revisionId)) return { ok: false, code: 'scope' };
  const draftMatch = DRAFT_ID.exec(source.draftId);
  if (draftMatch === null) return { ok: false, code: 'scope' };
  const draftDigits = draftMatch[1];
  if (draftDigits === undefined) return { ok: false, code: 'scope' };
  const draftVersion = Number(draftDigits);
  if (!Number.isSafeInteger(draftVersion) || draftVersion < 1) return { ok: false, code: 'scope' };
  const normalizedDir = normalizeProjectDir(source.projectDir);
  if (!normalizedDir.ok) return { ok: false, code: 'scope' };
  if (normalizedDir.path !== source.projectDir) return { ok: false, code: 'scope' };

  // 只认同支、同章、同序、同修订的这一章；不按标题或正文找别章。
  if (!isPlainRecord(indexRaw)) return { ok: false, code: 'scope' };
  const index = indexRaw;
  const indexProjectId = own(index, 'projectId');
  if (typeof indexProjectId !== 'string' || indexProjectId !== source.projectId) {
    return { ok: false, code: 'scope' };
  }
  const rawBranches = own(index, 'branches');
  if (!Array.isArray(rawBranches)) return { ok: false, code: 'scope' };
  let branchFound = false;
  for (const branchRaw of rawBranches) {
    if (isPlainRecord(branchRaw) && own(branchRaw, 'id') === source.branchId) {
      branchFound = true;
      break;
    }
  }
  if (!branchFound) return { ok: false, code: 'scope' };

  const rawChapters = own(index, 'chapters');
  if (!Array.isArray(rawChapters)) return { ok: false, code: 'scope' };
  let chapterRecord: ChapterRecordSnapshot | undefined;
  for (const chapterRawValue of rawChapters) {
    if (!isPlainRecord(chapterRawValue)) continue;
    if (own(chapterRawValue, 'id') !== source.predecessor.chapterId) continue;
    const branchId = own(chapterRawValue, 'branchId');
    const order = own(chapterRawValue, 'order');
    const revisionId = own(chapterRawValue, 'revisionId');
    if (typeof branchId !== 'string' || typeof order !== 'number' || typeof revisionId !== 'string') {
      return { ok: false, code: 'scope' };
    }
    // predecessor 三项与索引同支章完全一致；这里也排除了异支同号/错序/错修订。
    if (branchId !== source.branchId
      || order !== source.predecessor.order
      || revisionId !== source.predecessor.revisionId) {
      return { ok: false, code: 'scope' };
    }
    chapterRecord = { chapterId: source.predecessor.chapterId, revisionId };
    break;
  }
  if (chapterRecord === undefined) return { ok: false, code: 'scope' };

  if (typeof chapterRaw !== 'function') return { ok: false, code: 'scope' };
  const hasher = captureHasher(hasherRaw);
  if (hasher === undefined) return { ok: false, code: 'read' };
  const service = captureService(serviceRaw);
  if (service === undefined) return { ok: false, code: 'read' };

  return {
    ok: true,
    snapshot: {
      scopeObject,
      chapter: chapterRaw as unknown as (this: unknown, chapterId: string) => Promise<unknown>,
      chapterRecord,
      ctx: ctxRaw as CallContext,
      hasher: hasher.hasher,
      sha256: hasher.sha256,
      service,
      source,
      draftVersion,
      projectDir: normalizedDir.path,
    },
  };
}

/**
 * A 的 chapter 以错误对象的 code 区分文件缺失/哈希不符（stale）与端口 I/O 异常（read）；
 * 只读 code，不读也不回显 message、路径或堆栈。
 */
function thrownStale(error: unknown): boolean {
  try {
    return typeof error === 'object' && error !== null
      && (error as { readonly code?: unknown }).code === 'stale';
  } catch {
    return false;
  }
}

interface EvidenceBasis {
  readonly chapterId: string;
  readonly revisionId: string;
}

interface EvidenceCue {
  readonly side: CueSide;
  readonly quote: string;
  readonly basisAt: EvidenceBasis;
}

interface EvidenceClaim {
  readonly id: string;
  readonly cues: readonly EvidenceCue[];
}

/** 一条声称、两条 basisAt 限定 cue：同一引文分别只查直接前章与 @draft，互不覆盖。 */
function evidenceClaim(
  side: CueSide,
  quote: string,
  previousBasis: EvidenceBasis,
  draftBasis: EvidenceBasis,
): EvidenceClaim {
  return {
    id: side,
    cues: [
      { side, quote, basisAt: previousBasis },
      { side, quote, basisAt: draftBasis },
    ],
  };
}

/**
 * 取一条 07 线索结果的位置白名单；把 08 的不可用/过期（或任何不合口径的形状）
 * 视为不可交位置，由调用方整份 stale。
 */
function spotOf(raw: unknown, expectedSide: CueSide, expectedChapterIndex: number): DeskReviewSpot | undefined {
  if (!isPlainRecord(raw)) return undefined;
  if (own(raw, 'side') !== expectedSide) return undefined;
  const match = own(raw, 'match');
  if (match !== 'missing' && match !== 'unique' && match !== 'multiple') return undefined;
  const more = own(raw, 'more');
  if (typeof more !== 'boolean') return undefined;
  const rawPoints = own(raw, 'points');
  if (!Array.isArray(rawPoints)) return undefined;

  const points: DeskReviewSpotPoint[] = [];
  for (const rawPoint of rawPoints) {
    if (!isPlainRecord(rawPoint)) return undefined;
    // 同一方向的前章命中必须落在传入的唯一正式章（下标 0）；本稿命中必须是 08 追加的 @draft（下标 1）。
    if (own(rawPoint, 'chapterIndex') !== expectedChapterIndex) return undefined;
    const offset = own(rawPoint, 'offset');
    const line = own(rawPoint, 'line');
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return undefined;
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) return undefined;
    points.push({ offset, line });
  }

  const count = points.length;
  if (match === 'missing') {
    if (count !== 0 || more) return undefined;
  } else if (match === 'unique') {
    if (count !== 1 || more) return undefined;
  } else {
    if (count < 1 || count > 3) return undefined;
    // more 只在确实给满前三处且存在第 4 处时为真。
    if (more && count !== 3) return undefined;
  }
  return { match, points, more };
}

/**
 * 把 08 的成功结果收敛为两键位置行；期望顺序固定为 support、counter（若给）。
 * 08 的 invalid/version 只可能来自已核绑定或内部构造，不再带出细节，按 scope 交回。
 */
function mapEvidence(raw: unknown, quotes: ParsedQuotes): DeskReviewResult {
  if (!isPlainRecord(raw)) return failure('read');
  if (own(raw, 'ok') !== true) {
    const code = own(raw, 'code');
    if (code === 'read') return failure('read');
    if (code === 'stale') return failure('stale');
    return failure('scope');
  }
  const sides: readonly CueSide[] = quotes.counter === undefined ? ['support'] : ['support', 'counter'];
  const rawRows = own(raw, 'rows');
  if (!Array.isArray(rawRows) || rawRows.length !== sides.length) return failure('stale');
  const rows: DeskReviewRow[] = [];
  for (const [rowIndex, side] of sides.entries()) {
    const rawRow: unknown = rawRows[rowIndex];
    if (!isPlainRecord(rawRow)) return failure('stale');
    const rawCues = own(rawRow, 'cues');
    if (!Array.isArray(rawCues) || rawCues.length !== 2) return failure('stale');
    const previous = spotOf(rawCues[0], side, 0);
    const draft = spotOf(rawCues[1], side, 1);
    if (previous === undefined || draft === undefined) return failure('stale');
    rows.push({ side, previous, draft });
  }
  return { ok: true, action: 'review', rows };
}

/**
 * 只读回读已选稿与直接前章的位置。
 *
 * @param scope 主控构造的依赖：受信 source、已解析 index、原 ctx/hasher/service，以及按索引只读一章的 chapter。
 * @param input 未知形状的只读输入：只允许 `{support, counter?}` 两个短引文；不接收正文、来源号、稿号、版次、哈希或缓存。
 * @returns 成功精确 `{ok:true,action:'review',rows}`；失败只有 `{ok:false,code}`。
 */
export async function readDeskReview(scope: DeskReviewScope, input: unknown): Promise<DeskReviewResult> {
  // 1) 先校验并复制业务参数；此阶段不触碰 scope、不读盘、不调用服务。
  let quotes: ParsedQuotes | undefined;
  try {
    quotes = parseQuotes(input);
  } catch {
    quotes = undefined;
  }
  if (quotes === undefined) return failure('invalid');

  // 2) 同步核绑定、复制全部后续所需值并固定依赖；此前零 await、零读取。
  let bound: SnapshotOutcome;
  try {
    bound = bindScope(scope);
  } catch {
    return failure('scope');
  }
  if (!bound.ok) return failure(bound.code);
  const snapshot = bound.snapshot;
  const supportQuote = quotes.support;
  const counterQuote = quotes.counter;

  // 3) 只调用 scope.chapter 一次，且只取绑定的直接前章。null/身份不符/真实摘要不符均整份 stale；
  //    A 的 chapter 以 code='stale' 抛文件缺失或哈希不符，以 code='read' 抛端口 I/O 异常。
  let rawChapter: unknown;
  try {
    rawChapter = await snapshot.chapter.call(snapshot.scopeObject, snapshot.chapterRecord.chapterId);
  } catch (error) {
    return failure(thrownStale(error) ? 'stale' : 'read');
  }
  if (rawChapter === null) return failure('stale');
  if (!isPlainRecord(rawChapter)) return failure('read');
  const returnedChapterId = own(rawChapter, 'chapterId');
  const returnedRevisionId = own(rawChapter, 'revisionId');
  const returnedText = own(rawChapter, 'text');
  if (typeof returnedChapterId !== 'string' || typeof returnedRevisionId !== 'string' || typeof returnedText !== 'string') {
    return failure('read');
  }
  if (returnedChapterId !== snapshot.chapterRecord.chapterId
    || returnedRevisionId !== snapshot.chapterRecord.revisionId) {
    return failure('stale');
  }

  // 4) 与索引/08 同口径：旧章按 LF 规范后用原 HasherPort 重算真实摘要；不符即 stale，端口异常 read。
  const chapterText = returnedText.replace(/\r\n?/gu, '\n');
  let chapterDigest: unknown;
  try {
    chapterDigest = await snapshot.sha256.call(snapshot.hasher, chapterText);
  } catch {
    return failure('read');
  }
  if (typeof chapterDigest !== 'string' || !REVISION_ID.test(chapterDigest)) return failure('read');
  if (chapterDigest !== snapshot.chapterRecord.revisionId) return failure('stale');

  // 5) 每个给定方向一条声称、两条 basisAt cue（直接前章 / @draft）；不拼接两处文本。
  const previousBasis: EvidenceBasis = {
    chapterId: snapshot.chapterRecord.chapterId,
    revisionId: snapshot.chapterRecord.revisionId,
  };
  const draftBasis: EvidenceBasis = {
    chapterId: DRAFT_CHAPTER_ID,
    revisionId: snapshot.source.draftTextSha256,
  };
  const claims: EvidenceClaim[] = [evidenceClaim('support', supportQuote, previousBasis, draftBasis)];
  if (counterQuote !== undefined) {
    claims.push(evidenceClaim('counter', counterQuote, previousBasis, draftBasis));
  }

  // 6) 只调用 08 一次：service/ctx/hasher 取 scope，continuationId 用 sourceContinuationId（不是试读任务号），
  //    版次为稿号里的 N，目录取受信 source.projectDir；真实 readDraft 由 08 至多调用一次。
  let evidence: unknown;
  try {
    evidence = await readReviewEvidence(
      { service: snapshot.service, hasher: snapshot.hasher },
      snapshot.ctx,
      {
        versionId: snapshot.source.versionId,
        expectedVersionId: snapshot.source.versionId,
        continuationId: snapshot.source.sourceContinuationId,
        draftId: snapshot.source.draftId,
        draftVersion: snapshot.draftVersion,
        draftTextSha256: snapshot.source.draftTextSha256,
        projectDir: snapshot.projectDir,
        chapters: [{
          chapterId: snapshot.chapterRecord.chapterId,
          revisionId: snapshot.chapterRecord.revisionId,
          text: chapterText,
        }],
        claims,
      },
    );
  } catch {
    return failure('read');
  }

  // 7) 只交位置白名单；任何 unavailable/stale、缺行、错位或多余字段都不交部分位置，整份 stale。
  return mapEvidence(evidence, { support: supportQuote, counter: counterQuote });
}
