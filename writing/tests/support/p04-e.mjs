/**
 * 并行 04｜E 原文与取舍：traceQuote（只导出这一个函数，不注册测试）。
 *
 * 只回答一件事：在调用方给出的这一版原文里，原句出现过哪些起点。
 * 严格按《共用契约》与《E-原文与取舍》：
 * - 入参必须是对象；text、quote 必须是字符串；两个 versionId 均须为非空字符串，不能缺省；
 * - 版本不同、空版本或类型不合法返回 null；明显畸形、恶意 getter/Proxy 或底层异常也不抛错，返回 null；
 * - 版本标识一致后复用 045 的 locatePreviewBasis，结果只保留原函数的 points/more；
 * - 空白引文或未命中沿用原函数，返回 {points: [], more: false}，不补点、不退回全稿；
 * - 先按旧规则把正文的 CRLF 与单独的 CR 各规范为一个 LF，保留 offset 为规范化正文中的
 *   UTF-16 下标（0 起）、line 为 LF 行号（1 起、空行也计）的口径；
 *   引文只 trim 首尾，内部换行、标点、大小写与空白不转换，必须逐字相符
 *   （LF 正文里 CRLF 引文不算命中，与 045 旧函数一致）。
 *
 * 只是测试辅助，不是产品 API：不保存数据、不读盘、不联网、不缓存，也不认证真实文件或版本归属。
 * 不推断谁看见、听见或在意，不把同一个词当成同一件事，不替主笔决定哪一版、哪一处算数。
 */
import { locatePreviewBasis } from '../../dist/domain/preview-location.js';

/** 与 045 旧规则一致：CRLF 与单独的 CR 各规范为一个 LF；不裁边、不删其他字符。 */
function normalizeLf(text) {
  return text.replace(/\r\n?/gu, '\n');
}

/** 普通对象入参（不含数组、null、原始值与函数）；类实例留给下面的字段检查判定。 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 非空版本标识：必须是字符串且不能全为空白；比较时不 trim，两个标识须逐字相等。 */
function isVersionId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 在给定版本的原文中定位原句的起点。
 * @param {{text: string, quote: string, versionId: string, expectedVersionId: string}} input
 * @returns {{points: {offset: number, line: number}[], more: boolean} | null}
 */
export function traceQuote(input) {
  try {
    if (!isRecord(input)) return null;
    const { text, quote, versionId, expectedVersionId } = input;
    if (typeof text !== 'string' || typeof quote !== 'string') return null;
    if (!isVersionId(versionId) || !isVersionId(expectedVersionId)) return null;
    if (versionId !== expectedVersionId) return null;

    // 旧规则先归一正文换行；空白引文与未命中由原函数返回空 points 与 more:false，不补点。
    const spot = locatePreviewBasis(normalizeLf(text), quote);
    // 只给原函数的 points/more；points 逐项重建成普通 JSON 对象。
    const points = [];
    for (const point of spot.points) {
      points.push({ offset: point.offset, line: point.line });
    }
    return { points, more: spot.more === true };
  } catch {
    // 明显畸形、恶意 getter/Proxy、撤销代理或底层异常：不崩，按未成立处理。
    return null;
  }
}
