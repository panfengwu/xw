/**
 * 并行 08｜E 同稿回读正反线索（应用层只读回读入口）。
 *
 * 主笔在一次审阅会话里，用“上游审查会话的版本双键 + 本稿身份”回读同一版冻结稿，
 * 再把该稿接在正式章节切片末尾，交给 07 的 locateClaimPassages 找支持与反向线索。
 * 本模块只做三件事：
 * 1. 先校验并复制全部输入（含冻结稿身份与正式章节/线索），坏输入或错版不碰服务；
 * 2. 用原 `WritingService.readDraft` 按目录/任务/稿号精确读回一次（不取最新、不接受正文参数），
 *    用原 `HasherPort.sha256` 对 LF 正文重核冻结稿，并对旧章按 LF 规范化后重算摘要；
 * 3. 把通过重核的冻结稿作为末章 `@draft` 交 07 定位，原样返回其 rows 与 draftIndex。
 *
 * 只读边界：
 * - 不注册工具、不调用审核提交/采用/写入，不读工作记录以外的文件，不另造文本引擎；
 * - 不判断线索真假、不比较两侧条数、不计分，也不把线索过期升级成整份读回失效；
 * - 失败只返回 `{ok:false,code}`（invalid/version/read/stale），不带路径、正文、上游消息或堆栈；
 * - 读取完成之后的并发改写不在承诺内，本结果不是正式审核结论，也不能作为批准采用。
 */

import { locateClaimPassages } from '../domain/claim-passages.js';
import type { ClaimCueSide, ClaimPassageRow } from '../domain/claim-passages.js';
import { normalizeDraftText } from '../domain/continuation.js';
import { normalizeProjectDir } from '../domain/project.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';

/** 入口的依赖：只借用原只读读口与哈希端口，不接收其它服务、缓存或工具。 */
export interface ReviewEvidenceDeps {
  readonly service: Pick<WritingService, 'readDraft'>;
  readonly hasher: HasherPort;
}

/** 失败码：坏输入/错版/读回或哈希端口异常/读回与重核失效。 */
export type ReviewEvidenceFailureCode = 'invalid' | 'version' | 'read' | 'stale';

/** 成功结果只有 ok/draftIndex/rows；失败结果只有 ok/code。 */
export type ReviewEvidenceResult =
  | { readonly ok: true; readonly draftIndex: number; readonly rows: ClaimPassageRow[] }
  | { readonly ok: false; readonly code: ReviewEvidenceFailureCode };

type PlainRecord = Record<string, unknown>;

/** 正式章节上限：另接 1 份本稿后仍不超过 07 的 256 章。 */
const MAX_CHAPTERS = 255;
/** 线索上限沿用 07。 */
const MAX_CLAIMS = 16;
const MAX_CUES = 8;

/** 冻结稿接在正式章节末尾时使用的保留章号；正式章节不得占用。 */
const DRAFT_CHAPTER_ID = '@draft';

/** 修订身份：sha256: 加 64 位小写十六进制；只核对给定身份，不在此处重算。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;

/** 编号口径：C0/C1 控制字符与行分隔符都不算合法编号；首尾空白另行拒绝。 */
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;

/** 原续写任务号口径：英数下划线减号，1–80 位。 */
const CONTINUATION_ID = /^[A-Za-z0-9_-]{1,80}$/u;

/** 请求根上出现这些字段即视为企图自带正文/读回结果，直接 invalid；其它额外备注忽略。 */
const FORBIDDEN_REQUEST_KEYS = ['text', 'draft', 'draftText', 'readResult'] as const;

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

/** 修订身份：sha256: 加 64 位小写十六进制。 */
function isRevisionId(value: unknown): value is string {
  return typeof value === 'string' && REVISION_ID.test(value);
}

/**
 * 只接受稠密数组：0..length-1 都是自身元素；空槽、非数组、超限一律拒绝。
 * 逐个读出元素副本，额外数组属性不解读、不复制。
 */
function denseItems(value: unknown, max: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const array: readonly unknown[] = value;
  const length: unknown = array.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > max) return undefined;
  const items: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(array, index)) return undefined;
    items.push(array[index]);
  }
  return items;
}

interface ParsedChapter {
  readonly chapterId: string;
  readonly revisionId: string;
  readonly text: string;
}

interface ParsedBasisAt {
  readonly chapterId: string;
  readonly revisionId: string;
}

interface ParsedCue {
  readonly side: ClaimCueSide;
  readonly quote: string;
  readonly basisAt?: ParsedBasisAt;
}

interface ParsedClaim {
  readonly id: string;
  readonly cues: readonly ParsedCue[];
}

/** 校验后复制出的白名单输入；后续等待只读这份副本，不再触碰原对象。 */
interface ParsedInput {
  readonly versionId: string;
  readonly expectedVersionId: string;
  readonly continuationId: string;
  readonly draftId: string;
  readonly draftVersion: number;
  readonly draftTextSha256: string;
  readonly projectDir: string;
  readonly chapters: readonly ParsedChapter[];
  readonly claims: readonly ParsedClaim[];
}

type ParseOutcome =
  | { readonly ok: true; readonly value: ParsedInput }
  | { readonly ok: false; readonly code: 'invalid' | 'version' };

function failure(code: ReviewEvidenceFailureCode): { ok: false; code: ReviewEvidenceFailureCode } {
  return { ok: false, code };
}

/**
 * 先校验版本双键（坏键 invalid，两合法键不同 version），再校验并复制其余全部字段。
 * 任一处结构、类型、范围、身份冲突不符都整份 invalid；恶意 getter/Proxy 的异常由调用方兜为 invalid。
 */
function parseInput(input: unknown): ParseOutcome {
  if (!isPlainRecord(input)) return { ok: false, code: 'invalid' };

  const versionId = own(input, 'versionId');
  const expectedVersionId = own(input, 'expectedVersionId');
  // 版本键只按编号形状检查，不解析内容；可为长串。
  if (!isLabel(versionId) || !isLabel(expectedVersionId)) return { ok: false, code: 'invalid' };
  // 两个合法键不同优先于余下任何坏结构。
  if (versionId !== expectedVersionId) return { ok: false, code: 'version' };

  // 正文只能来自真实读回；请求根自带这些字段（哪怕是 undefined）都不接受。
  for (const key of FORBIDDEN_REQUEST_KEYS) {
    if (Object.hasOwn(input, key)) return { ok: false, code: 'invalid' };
  }

  const continuationId = own(input, 'continuationId');
  if (typeof continuationId !== 'string' || !CONTINUATION_ID.test(continuationId)) {
    return { ok: false, code: 'invalid' };
  }

  const draftId = own(input, 'draftId');
  if (!isLabel(draftId)) return { ok: false, code: 'invalid' };

  const draftVersion = own(input, 'draftVersion');
  if (typeof draftVersion !== 'number' || !Number.isSafeInteger(draftVersion) || draftVersion < 1) {
    return { ok: false, code: 'invalid' };
  }

  const draftTextSha256 = own(input, 'draftTextSha256');
  if (!isRevisionId(draftTextSha256)) return { ok: false, code: 'invalid' };

  // 目录沿用原 normalizeProjectDir（缺省/空串/'.' 表示工作区根）；拒绝非法路径，不回显原值。
  const rawProjectDir = own(input, 'projectDir');
  const normalizedDir = normalizeProjectDir(rawProjectDir as string | undefined);
  if (!normalizedDir.ok) return { ok: false, code: 'invalid' };

  const rawChapters = denseItems(own(input, 'chapters'), MAX_CHAPTERS);
  if (rawChapters === undefined) return { ok: false, code: 'invalid' };
  const chapters: ParsedChapter[] = [];
  const chapterIds = new Set<string>();
  for (const rawChapter of rawChapters) {
    if (!isPlainRecord(rawChapter)) return { ok: false, code: 'invalid' };
    const chapterId = own(rawChapter, 'chapterId');
    const revisionId = own(rawChapter, 'revisionId');
    const text = own(rawChapter, 'text');
    if (!isLabel(chapterId) || chapterId === DRAFT_CHAPTER_ID || !isRevisionId(revisionId) || typeof text !== 'string') {
      return { ok: false, code: 'invalid' };
    }
    if (chapterIds.has(chapterId)) return { ok: false, code: 'invalid' };
    chapterIds.add(chapterId);
    chapters.push({ chapterId, revisionId, text });
  }

  const rawClaims = denseItems(own(input, 'claims'), MAX_CLAIMS);
  if (rawClaims === undefined) return { ok: false, code: 'invalid' };
  const claims: ParsedClaim[] = [];
  const claimIds = new Set<string>();
  for (const rawClaim of rawClaims) {
    if (!isPlainRecord(rawClaim)) return { ok: false, code: 'invalid' };
    const id = own(rawClaim, 'id');
    const rawCues = denseItems(own(rawClaim, 'cues'), MAX_CUES);
    if (!isLabel(id) || rawCues === undefined || rawCues.length === 0) return { ok: false, code: 'invalid' };
    if (claimIds.has(id)) return { ok: false, code: 'invalid' };
    claimIds.add(id);

    const cues: ParsedCue[] = [];
    for (const rawCue of rawCues) {
      if (!isPlainRecord(rawCue)) return { ok: false, code: 'invalid' };
      const side = own(rawCue, 'side');
      const quote = own(rawCue, 'quote');
      if ((side !== 'support' && side !== 'counter') || typeof quote !== 'string' || quote.trim().length === 0) {
        return { ok: false, code: 'invalid' };
      }
      const rawBasis = own(rawCue, 'basisAt');
      if (rawBasis === undefined) {
        cues.push({ side, quote });
        continue;
      }
      if (!isPlainRecord(rawBasis)) return { ok: false, code: 'invalid' };
      const basisChapterId = own(rawBasis, 'chapterId');
      const basisRevisionId = own(rawBasis, 'revisionId');
      if (!isLabel(basisChapterId) || !isRevisionId(basisRevisionId)) return { ok: false, code: 'invalid' };
      cues.push({ side, quote, basisAt: { chapterId: basisChapterId, revisionId: basisRevisionId } });
    }
    claims.push({ id, cues });
  }

  return {
    ok: true,
    value: {
      versionId,
      expectedVersionId,
      continuationId,
      draftId,
      draftVersion,
      draftTextSha256,
      projectDir: normalizedDir.path,
      chapters,
      claims,
    },
  };
}

/** 读口只接收目录/任务/稿号；不传版本号、哈希、正文或任何额外字段。 */
interface DraftReadCall {
  readonly continuationId: string;
  readonly draftId: string;
  readonly projectDir: string;
}

type ReadDraftFn = (this: unknown, ctx: CallContext, input: DraftReadCall) => Promise<unknown>;
type Sha256Fn = (this: unknown, text: string) => Promise<unknown>;

interface BoundDeps {
  readonly service: unknown;
  readonly readDraft: ReadDraftFn;
  readonly hasher: unknown;
  readonly sha256: Sha256Fn;
}

/**
 * 在首次 await 前固定依赖：只取 service.readDraft 与 hasher.sha256 两个方法及其宿主。
 * 依赖形状不可用视为读口不可用（read），不把异常抛给调用方。
 */
function captureDeps(deps: unknown): BoundDeps | undefined {
  try {
    if (deps === null || typeof deps !== 'object') return undefined;
    const service = (deps as { readonly service?: unknown }).service;
    const hasher = (deps as { readonly hasher?: unknown }).hasher;
    if (service === null || (typeof service !== 'object' && typeof service !== 'function')) return undefined;
    if (hasher === null || (typeof hasher !== 'object' && typeof hasher !== 'function')) return undefined;
    const readDraft = (service as { readonly readDraft?: unknown }).readDraft;
    const sha256 = (hasher as { readonly sha256?: unknown }).sha256;
    if (typeof readDraft !== 'function' || typeof sha256 !== 'function') return undefined;
    return {
      service,
      readDraft: readDraft as unknown as ReadDraftFn,
      hasher,
      sha256: sha256 as unknown as Sha256Fn,
    };
  } catch {
    return undefined;
  }
}

type DigestOutcome = { readonly ok: true; readonly digest: string } | { readonly ok: false };

/**
 * 用原 HasherPort 计算摘要。端口抛错、拒绝或返回不合 `sha256:<64 位小写十六进制>` 的值，
 * 一律算哈希端口异常，由调用方映射为 read；合法但不等于期望值的摘要由调用方映射为 stale。
 */
async function digestOf(hasher: unknown, sha256: Sha256Fn, text: string): Promise<DigestOutcome> {
  let digest: unknown;
  try {
    digest = await sha256.call(hasher, text);
  } catch {
    return { ok: false };
  }
  if (typeof digest !== 'string' || !REVISION_ID.test(digest)) return { ok: false };
  return { ok: true, digest };
}

/** 读回结果里只读取这些字段；其余字段（如上游动态消息、路径、堆栈）一律不读、不回显。 */
interface ReadbackFields {
  readonly continuationId: unknown;
  readonly draftId: unknown;
  readonly version: unknown;
  readonly textSha256: unknown;
  readonly charCount: unknown;
  readonly text: unknown;
}

type ReadbackInspection =
  | { readonly ok: true; readonly fields: ReadbackFields }
  | { readonly ok: false; readonly code: 'read' };

/**
 * 检查读回结果的“成功形状”。读口返回失败、非普通对象、读取字段异常等一律算 read；
 * 成功形状之后的具体字段比对在调用方做，不符统一 stale。
 */
function inspectReadback(raw: unknown): ReadbackInspection {
  try {
    if (!isPlainRecord(raw) || own(raw, 'ok') !== true) return { ok: false, code: 'read' };
    return {
      ok: true,
      fields: {
        continuationId: own(raw, 'continuationId'),
        draftId: own(raw, 'draftId'),
        version: own(raw, 'version'),
        textSha256: own(raw, 'textSha256'),
        charCount: own(raw, 'charCount'),
        text: own(raw, 'text'),
      },
    };
  } catch {
    // 读回对象（或恶意 getter/Proxy）自身异常：算读口异常，不把动态值带出。
    return { ok: false, code: 'read' };
  }
}

/**
 * 读回同一版冻结稿并把支持/反向线索定位到“正式章节 + 本稿末章”。
 *
 * @param deps 只读依赖：`{service: Pick<WritingService,'readDraft'>, hasher: HasherPort}`。
 * @param ctx 原调用上下文，原样交给 readDraft。
 * @param input 未知形状的只读输入：版本双键、任务号、稿号、版次、预期摘要、章节、线索与可选目录。
 * @returns 成功 `{ok:true,draftIndex,rows}`；失败只有 `{ok:false,code}`。
 */
export async function readReviewEvidence(
  deps: ReviewEvidenceDeps,
  ctx: CallContext,
  input: unknown,
): Promise<ReviewEvidenceResult> {
  // 1) 全校验并复制白名单字段；此阶段不触碰任何依赖。
  let parsed: ParsedInput;
  try {
    const outcome = parseInput(input);
    if (!outcome.ok) return failure(outcome.code);
    parsed = outcome.value;
  } catch {
    // 恶意 getter/Proxy、撤销代理等异常不越界，按坏输入处理。
    return failure('invalid');
  }

  // 2) 固定依赖；读口或哈希端口不可用统一 read。
  const bound = captureDeps(deps);
  if (bound === undefined) return failure('read');

  // 3) 只调用原 readDraft 一次，只传正式读口的目录/任务/稿号（fresh 对象，不把校验副本交给服务）。
  let rawResult: unknown;
  try {
    rawResult = await bound.readDraft.call(bound.service, ctx, {
      continuationId: parsed.continuationId,
      draftId: parsed.draftId,
      projectDir: parsed.projectDir,
    });
  } catch {
    return failure('read');
  }

  // 4) 读回结果：服务失败/异常统一 read；ok 但身份、版次、摘要字段或字数与期望不符统一 stale。
  const inspected = inspectReadback(rawResult);
  if (!inspected.ok) return failure(inspected.code);
  const readback = inspected.fields;
  const readText = readback.text;
  if (
    readback.continuationId !== parsed.continuationId
    || readback.draftId !== parsed.draftId
    || readback.version !== parsed.draftVersion
    || readback.textSha256 !== parsed.draftTextSha256
    || typeof readText !== 'string'
    || typeof readback.charCount !== 'number'
    || readback.charCount !== readText.length
  ) {
    return failure('stale');
  }

  // 5) 冻结稿必须已由 normalizeDraftText 规范为 LF：含 CR（需再规范）或空/纯空白都不算合法冻结稿。
  const normalizing = normalizeDraftText(readText);
  if (!normalizing.ok || normalizing.text !== readText) return failure('stale');
  const frozenText = readText;

  // 6) 用原 HasherPort 对 LF 正文重算，实际摘要必须等于期望摘要（不根据读到的文本倒置身份）。
  const draftDigest = await digestOf(bound.hasher, bound.sha256, frozenText);
  if (!draftDigest.ok) return failure('read');
  if (draftDigest.digest !== parsed.draftTextSha256) return failure('stale');

  // 7) 旧章按 LF 规范后重算摘要；任一旧章不符整份 stale，旧章文本不拼接。
  const chapters: { readonly chapterId: string; readonly revisionId: string; readonly text: string }[] = [];
  for (const chapter of parsed.chapters) {
    const lfText = chapter.text.replace(/\r\n?/gu, '\n');
    const chapterDigest = await digestOf(bound.hasher, bound.sha256, lfText);
    if (!chapterDigest.ok) return failure('read');
    if (chapterDigest.digest !== chapter.revisionId) return failure('stale');
    chapters.push({ chapterId: chapter.chapterId, revisionId: chapter.revisionId, text: lfText });
  }

  // 8) 冻结稿作为末章接在正式章节之后；@draft 只在此处出现，正式章节已禁止占用。
  chapters.push({ chapterId: DRAFT_CHAPTER_ID, revisionId: parsed.draftTextSha256, text: frozenText });

  // 9) 按原顺序交 07 定位；rows 原样返回，draftIndex 为正式章节数（本稿在合并切片中的下标）。
  let located: ReturnType<typeof locateClaimPassages>;
  try {
    located = locateClaimPassages({
      versionId: parsed.versionId,
      expectedVersionId: parsed.expectedVersionId,
      chapters,
      claims: parsed.claims.map(claim => ({
        id: claim.id,
        cues: claim.cues.map(cue => cue.basisAt === undefined
          ? { side: cue.side, quote: cue.quote }
          : { side: cue.side, quote: cue.quote, basisAt: { chapterId: cue.basisAt.chapterId, revisionId: cue.basisAt.revisionId } }),
      })),
    });
  } catch {
    return failure('invalid');
  }
  if (located.ok !== true) return failure(located.code === 'version' ? 'version' : 'invalid');

  return { ok: true, draftIndex: parsed.chapters.length, rows: located.rows };
}
