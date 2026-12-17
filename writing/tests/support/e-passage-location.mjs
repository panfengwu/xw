/**
 * E 线测试辅助：locatePassage（只导出这一个函数，不注册测试）。
 *
 * 定位一段原文，并分别观察两条真实产品检查：
 * - ordinary：真实调用 dist 的 validateReview（当前稿、pass、一条 advisory、非空 note；不附带 trialInflight）；
 * - inflight：真实调用 dist 的 parseTrialInflightInput（把同一引文当作试读在途候选原句）。
 * 两条检查分开进行，互不替代。
 *
 * location / hits 是本辅助自建的只读窗口，不是产品能力：
 * - 版本比较只限调用方给出的 versionId 与 expectedVersionId 两个标识，不认证真实文件，不按正文哈希或内容串版；
 * - 引文与正文都只做 CRLF/CR → LF 规范化（与产品 normalizeTrialInflightText 同口径），不 trim、不改标点；
 * - 在规范化文本中按 JS UTF-16 下标查找全部出现处，重叠也计入，不把分段命中当唯一位置；
 * - 每处保留前后各至多 160 个 UTF-16 单元；若窗口边缘落在代理对中间，则向内收，宁少勿拆。
 *
 * 不读盘、不联网、不改输入、不用全局缓存、不依赖其它组的实现。
 */

import { parseTrialInflightInput, validateReview } from '../../dist/domain/continuation.js';

const CONTEXT_UNITS = 160;
const REVIEW_SUMMARY = 'E 测试辅助：同版审核说明。';
const REVIEW_NOTE = 'E 测试辅助：只核对引文能否原样找到，不评价此处写法。';
const DRAFT_ID = 'e-passage-current-draft';

/** 只规范换行（CRLF/CR → LF），不 trim、不改标点。 */
function normalizeLf(text) {
  return text.replace(/\r\n?/gu, '\n');
}

function requireString(value, name) {
  if (typeof value !== 'string') {
    throw new TypeError(`locatePassage 需要字符串 ${name}（不默选全稿）`);
  }
}

function requireNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`locatePassage 需要非空字符串 ${name}（不默选全稿）`);
  }
}

/** 合成当前稿：与真实冻结稿一样，正文已规范为 LF；validateReview 不使用哈希或时间字段。 */
function currentDraft(normalizedText) {
  return {
    draftId: DRAFT_ID,
    continuationId: 'e-passage-continuation',
    version: 1,
    text: normalizedText,
    textSha256: 'synthetic-e-passage-draft-not-a-content-hash',
    frozenAt: '2000-01-01T00:00:00.000Z',
  };
}

/** 全部出现处（JS UTF-16 下标）；重叠也计入，不跳过。 */
function findOccurrences(haystack, needle) {
  const offsets = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    offsets.push(at);
    from = at + 1;
  }
  return offsets;
}

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** 命中前最多 160 个 UTF-16 单元；若起点落在代理对中间，向内收一格，不拆代理对。 */
function windowBefore(text, offset) {
  let start = Math.max(0, offset - CONTEXT_UNITS);
  if (start > 0 && isLowSurrogate(text.charCodeAt(start)) && isHighSurrogate(text.charCodeAt(start - 1))) {
    start += 1;
  }
  return text.slice(start, offset);
}

/** 命中后最多 160 个 UTF-16 单元；若终点落在代理对中间，向内收一格，不拆代理对。 */
function windowAfter(text, end) {
  let stop = Math.min(text.length, end + CONTEXT_UNITS);
  if (stop < text.length && isHighSurrogate(text.charCodeAt(stop - 1)) && isLowSurrogate(text.charCodeAt(stop))) {
    stop -= 1;
  }
  return text.slice(end, stop);
}

/**
 * @param {{versionId: string, expectedVersionId: string, text: string, quote: string}} input
 * @returns {Promise<{versionId: string, location: 'unique'|'multiple'|'missing'|'version_mismatch',
 *   hits: {offset: number, before: string, quote: string, after: string}[],
 *   ordinary: 'pass'|string|null, inflight: 'marked'|'unmarked'|string|null}>}
 */
export async function locatePassage(input) {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('locatePassage 只接收一个对象参数');
  }
  const { versionId, expectedVersionId, text, quote } = input;
  requireNonEmptyString(versionId, 'versionId');
  requireNonEmptyString(expectedVersionId, 'expectedVersionId');
  requireString(text, 'text');
  requireNonEmptyString(quote, 'quote');

  // 外层版本比较只限调用方给出的两个标识；不符时不定位、不调用产品检查。
  if (versionId !== expectedVersionId) {
    return { versionId, location: 'version_mismatch', hits: [], ordinary: null, inflight: null };
  }

  const normalizedText = normalizeLf(text);
  const normalizedQuote = normalizeLf(quote);

  // location / hits：本辅助自建的只读窗口（不是产品返回）。
  const offsets = findOccurrences(normalizedText, normalizedQuote);
  const hits = offsets.map(offset => ({
    offset,
    before: windowBefore(normalizedText, offset),
    quote: normalizedText.slice(offset, offset + normalizedQuote.length),
    after: windowAfter(normalizedText, offset + normalizedQuote.length),
  }));
  const location = hits.length === 0 ? 'missing' : hits.length === 1 ? 'unique' : 'multiple';

  // 普通审核：当前稿、pass、一条 advisory、非空 note；与在途标注分开。
  const draft = currentDraft(normalizedText);
  const review = validateReview(draft, {
    draftId: draft.draftId,
    verdict: 'pass',
    summary: REVIEW_SUMMARY,
    findings: [{ severity: 'advisory', quote, note: REVIEW_NOTE }],
  });
  const ordinary = review.ok ? review.verdict : review.code;

  // 试读在途：把同一引文当作候选原句；失败保留产品业务码，未执行才为 null。
  const inflightResult = parseTrialInflightInput(normalizedText, quote);
  const inflight = inflightResult.kind === 'invalid' ? inflightResult.code : inflightResult.kind;

  return { versionId, location, hits, ordinary, inflight };
}
