/**
 * E｜审阅疑点回读（0.2.47 并行 07）：跨章找支持和反向线索，保留分歧。
 *
 * 纯函数层：只回答“这条线索在所给章节里字面出现在哪里”，不裁定含义或真假。
 * - 不判断引文语义、证据方向、声称真假或强弱，不计分、不改单，也不报告是否已听、是否已完成；
 * - 不读盘、不联网、不改输入、不缓存、不注册工具；不返回引文、整章、章节 ID、修订号、路径或异常；
 * - 未给 basisAt 时按传入章节顺序逐章调用 locatePreviewBasis 后再合计，不跨章拼字；
 *   给了 basisAt 只核该版该章，章缺失 unavailable、修订不符 stale，不按同文转到别的章或修订；
 * - 每条线索全域最多保留前 3 个点；只有确实出现第 4 个（同章 more 或后章又有）才 more:true。
 */

import { locatePreviewBasis } from './preview-location.js';

/** 每条线索的方向：支持或反向。程序只回传方向，不比较两侧条数或强弱。 */
export type ClaimCueSide = 'support' | 'counter';

/** 线索定位类别；unavailable/stale 只在给了 basisAt 时出现。 */
export type ClaimPassageMatch = 'unique' | 'multiple' | 'missing' | 'unavailable' | 'stale';

/** 一个命中点：chapterIndex 为 chapters 原始下标；offset/line 只按该章正文计算。 */
export interface ClaimPassagePoint {
  chapterIndex: number;
  offset: number;
  line: number;
}

/** 一条线索的结果；index 为该线索在自己所属声称的 cues 里的下标。 */
export interface ClaimPassageCueResult {
  index: number;
  side: ClaimCueSide;
  match: ClaimPassageMatch;
  points: ClaimPassagePoint[];
  more: boolean;
}

/** 一条声称的结果；index 为该声称在 claims 里的下标。 */
export interface ClaimPassageRow {
  index: number;
  cues: ClaimPassageCueResult[];
}

/** 成功结果只含 ok/rows；失败结果只含 ok/code（version 或 invalid）。 */
export type LocateClaimPassagesResult =
  | { ok: true; rows: ClaimPassageRow[] }
  | { ok: false; code: 'version' | 'invalid' };

type PlainRecord = Record<string, unknown>;

const MAX_CHAPTERS = 256;
const MAX_CLAIMS = 16;
const MAX_CUES = 8;
const MAX_POINTS = 3;

/** 修订身份：sha256: 加 64 位小写十六进制；只核对给定身份，不重算摘要。 */
const REVISION_ID = /^sha256:[0-9a-f]{64}$/u;

/** 编号口径：C0/C1 控制字符与行分隔符都不算合法编号；首尾空白另行拒绝。 */
const FORBIDDEN_IN_LABEL = /[\p{Cc}\u2028\u2029]/u;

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

/** 线索方向只认 support 或 counter。 */
function isCueSide(value: unknown): value is ClaimCueSide {
  return value === 'support' || value === 'counter';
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

interface ChapterInput {
  chapterId: string;
  revisionId: string;
  text: string;
}

interface BasisAt {
  chapterId: string;
  revisionId: string;
}

interface CueInput {
  side: ClaimCueSide;
  quote: string;
  basisAt?: BasisAt;
}

interface ClaimInput {
  id: string;
  cues: CueInput[];
}

interface ParsedInput {
  chapters: ChapterInput[];
  claims: ClaimInput[];
}

/**
 * 校验并复制输入；任一处形状、类型、范围、身份冲突不符就整份 invalid，不做半份结果。
 * 额外字段一律忽略；章、声称、线索与 basisAt 都只读自己需要的键。
 */
function parseInput(input: PlainRecord): ParsedInput | undefined {
  const rawChapters = denseItems(own(input, 'chapters'), MAX_CHAPTERS);
  const rawClaims = denseItems(own(input, 'claims'), MAX_CLAIMS);
  if (rawChapters === undefined || rawClaims === undefined) return undefined;

  const chapters: ChapterInput[] = [];
  const chapterIds = new Set<string>();
  for (const rawChapter of rawChapters) {
    if (!isPlainRecord(rawChapter)) return undefined;
    const chapterId = own(rawChapter, 'chapterId');
    const revisionId = own(rawChapter, 'revisionId');
    const text = own(rawChapter, 'text');
    if (!isLabel(chapterId) || !isRevisionId(revisionId) || typeof text !== 'string') return undefined;
    if (chapterIds.has(chapterId)) return undefined;
    chapterIds.add(chapterId);
    chapters.push({ chapterId, revisionId, text });
  }

  const claims: ClaimInput[] = [];
  const claimIds = new Set<string>();
  for (const rawClaim of rawClaims) {
    if (!isPlainRecord(rawClaim)) return undefined;
    const id = own(rawClaim, 'id');
    const rawCues = denseItems(own(rawClaim, 'cues'), MAX_CUES);
    if (!isLabel(id) || rawCues === undefined || rawCues.length === 0) return undefined;
    if (claimIds.has(id)) return undefined;
    claimIds.add(id);

    const cues: CueInput[] = [];
    for (const rawCue of rawCues) {
      if (!isPlainRecord(rawCue)) return undefined;
      const side = own(rawCue, 'side');
      const quote = own(rawCue, 'quote');
      if (!isCueSide(side) || typeof quote !== 'string' || quote.trim().length === 0) return undefined;
      const rawBasis = own(rawCue, 'basisAt');
      if (rawBasis === undefined) {
        cues.push({ side, quote });
        continue;
      }
      if (!isPlainRecord(rawBasis)) return undefined;
      const basisChapterId = own(rawBasis, 'chapterId');
      const basisRevisionId = own(rawBasis, 'revisionId');
      if (!isLabel(basisChapterId) || !isRevisionId(basisRevisionId)) return undefined;
      cues.push({ side, quote, basisAt: { chapterId: basisChapterId, revisionId: basisRevisionId } });
    }
    claims.push({ id, cues });
  }

  return { chapters, claims };
}

interface ChapterEntry {
  index: number;
  revisionId: string;
  text: string;
}

function cueResult(
  index: number,
  side: ClaimCueSide,
  match: ClaimPassageMatch,
  points: ClaimPassagePoint[],
  more: boolean,
): ClaimPassageCueResult {
  return { index, side, match, points, more };
}

/** 未限定章：按章节顺序逐章定位后合计；前 3 点后遇到第 4 个（同章 more 或后章又有）即停并标 more。 */
function locateAcrossChapters(chapters: readonly ChapterInput[], index: number, cue: CueInput): ClaimPassageCueResult {
  const points: ClaimPassagePoint[] = [];
  let total = 0;

  for (const [chapterIndex, chapter] of chapters.entries()) {
    // 每一章都单独调用原函数，正文不拼接，偏移与行号只按该章计算。
    const spot = locatePreviewBasis(chapter.text, cue.quote);
    for (const point of spot.points) {
      total += 1;
      if (points.length < MAX_POINTS) points.push({ chapterIndex, offset: point.offset, line: point.line });
      if (total > MAX_POINTS) break;
    }
    if (total > MAX_POINTS) break;
    // 同章内还有第 4 个及以后的起点（原函数只在给满 3 点且还有更多时置 more）。
    if (spot.more === true) {
      total = MAX_POINTS + 1;
      break;
    }
  }

  const match: ClaimPassageMatch = points.length === 0 ? 'missing' : points.length === 1 ? 'unique' : 'multiple';
  // more 只在确实给满 3 点且存在第 4 个时为真，不因恰好 3 点就报真。
  const more = points.length === MAX_POINTS && total > MAX_POINTS;
  return cueResult(index, cue.side, match, points, more);
}

/** 逐条声称、逐条线索定位；重复线索各自独立计算，不合并、不缓存。 */
function locateRows(chapters: readonly ChapterInput[], claims: readonly ClaimInput[]): ClaimPassageRow[] {
  const byId = new Map<string, ChapterEntry>();
  for (const [index, chapter] of chapters.entries()) {
    byId.set(chapter.chapterId, { index, revisionId: chapter.revisionId, text: chapter.text });
  }

  return claims.map((claim, claimIndex) => ({
    index: claimIndex,
    cues: claim.cues.map((cue, cueIndex) => {
      const basisAt = cue.basisAt;
      if (basisAt === undefined) return locateAcrossChapters(chapters, cueIndex, cue);

      // 限定章：只按 chapterId 精确查表，不把同文或同修订挪到别的章。
      const chapter = byId.get(basisAt.chapterId);
      if (chapter === undefined) return cueResult(cueIndex, cue.side, 'unavailable', [], false);
      if (chapter.revisionId !== basisAt.revisionId) return cueResult(cueIndex, cue.side, 'stale', [], false);

      const spot = locatePreviewBasis(chapter.text, cue.quote);
      const kept = spot.points.slice(0, MAX_POINTS);
      const points = kept.map(point => ({ chapterIndex: chapter.index, offset: point.offset, line: point.line }));
      const match: ClaimPassageMatch = points.length === 0 ? 'missing' : points.length === 1 ? 'unique' : 'multiple';
      const more = points.length === MAX_POINTS && (spot.more === true || spot.points.length > MAX_POINTS);
      return cueResult(cueIndex, cue.side, match, points, more);
    }),
  }));
}

/**
 * 在调用方给出的只读章节切片里，为每条声称的每条线索定位字面命中。
 *
 * - 输入根须为普通对象，含逐字相等的 `versionId`/`expectedVersionId`；版本不同返回 `version`，
 *   缺键、空白、非字符串或结构/范围错误返回 `invalid`；不抛原生异常、不改输入、不缓存；
 * - `chapters` 至多 256 章（可空），`chapterId` 唯一且为合法编号，`revisionId` 为 sha256 身份，
 *   `text` 为字符串（可空）；`claims` 至多 16 项（可空），每项 `cues` 1–8 条，`id` 唯一；
 *   `side` 只认 support/counter，`quote` 为非空白字符串，`basisAt` 若给须为 {chapterId,revisionId}；
 * - 未给 `basisAt`：按章节顺序逐章定位后合计 `unique|multiple|missing`，全部章最多留前 3 点，
 *   出现第 4 个才 `more:true`；给了 `basisAt`：只核该章该修订，缺失 `unavailable`、异版 `stale`；
 * - 结果只有下标、方向、定位类别、前 3 个起点与 more；不返回引文、正文、ID、修订号或任何真假判断。
 *
 * @param input 未知形状的只读输入（不会被改写）。
 * @returns 成功 `{ok:true,rows}`；失败仅 `{ok:false,code:'version'|'invalid'}`。
 */
export function locateClaimPassages(input: unknown): LocateClaimPassagesResult {
  try {
    if (!isPlainRecord(input)) return { ok: false, code: 'invalid' };

    const versionId = own(input, 'versionId');
    const expectedVersionId = own(input, 'expectedVersionId');
    // 版本内容不解析；和其余编号一样拒绝首尾空白与控制字符，不裁边。
    if (!isLabel(versionId) || !isLabel(expectedVersionId)) return { ok: false, code: 'invalid' };
    if (versionId !== expectedVersionId) return { ok: false, code: 'version' };

    const parsed = parseInput(input);
    if (parsed === undefined) return { ok: false, code: 'invalid' };

    return { ok: true, rows: locateRows(parsed.chapters, parsed.claims) };
  } catch {
    // 恶意 getter/Proxy、撤销代理或底层异常：不抛到上层，整份按 invalid 处理。
    return { ok: false, code: 'invalid' };
  }
}
