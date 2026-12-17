/**
 * 同版依据定位（0.2.44）：把预览计划里的依据原句定位到本次成功返回的冻结正文。
 *
 * 本模块是纯函数层，只命名导出 locatePreviewBasis（及结果类型）；不是通用搜索引擎：
 * - 不处理项目目录、版本 ID、关系、演员或词条，也不读盘、不联网、不缓存；
 * - 不输出正文、前后文、文件路径或原句，只给命中类别、少量起点的偏移/行号与是否还有更多；
 * - 不裁定语义，不证明“听见”或“兑现”，不选定第一处，也不按相同句在别版补值。
 *
 * 定位口径与普通预览对冻结稿的精确包含检查一致（checkStoryChanges / checkKnowledgeChanges
 * 都先 trim 引文，再在已规范为 LF 的正文里用 includes 核对）：
 * - 正文不裁边，CRLF 与单独的 CR 各规范为一个 LF，不删其他字符（与 normalizeDraftText 同口径）；
 * - basisQuote 只 trim 首尾，不转换内部换行，也不改标点、大小写或空白；
 * - 空/纯空白引文与无命中一律 missing，不把空串当作所有位置。
 *
 * 偏移与行号：在规范化 LF 正文中按 JS UTF-16 单元计 0 起 offset；line 按 LF 计、1 起，
 * 空行也计数，多行命中取起始行。重叠起点计入；按正文顺序最多返回 3 个点，第 4 个出现即
 * more:true 并停止，不为全部命中分配列表，也不按命中反复扫描全稿。
 */

/** 最多返回的起点数；第 4 个起点只用于把 more 置真。 */
const MAX_SPOTS = 3;
/** LF 的 UTF-16 单元值；行号只按 LF 计。 */
const LF_UNIT = 0x0a;

/** 一个命中的起点：offset 为规范化 LF 正文中的 UTF-16 下标（0 起），line 为 LF 行号（1 起）。 */
export interface SpotPoint {
  offset: number;
  line: number;
}

/** 依据引文在本次正文中的定位结果。 */
export interface Spot {
  /** 一次命中 unique、多次命中 multiple、无命中或空白引文 missing。 */
  match: 'unique' | 'multiple' | 'missing';
  /** 按正文顺序最多 3 个起点；重叠起点也计入；不选定第一处。 */
  points: SpotPoint[];
  /** 是否还有第 4 个及以后的起点（出现第 4 个即置为 true 并停止查找）。 */
  more: boolean;
}

/** 把命中起点换算成行号：只对将返回的起点做一次从左到右的单遍扫描。 */
function toPoints(body: string, offsets: readonly number[]): SpotPoint[] {
  const points: SpotPoint[] = [];
  let line = 1;
  let next = 0;
  let last = -1;
  for (const offset of offsets) last = offset;
  for (let index = 0; index <= last; index += 1) {
    const offset = offsets[next];
    if (offset !== undefined && index === offset) {
      points.push({ offset, line });
      next += 1;
    }
    if (body.charCodeAt(index) === LF_UNIT) line += 1;
  }
  return points;
}

/**
 * 在当前冻结正文中定位一条依据原句。
 * @param text 本次成功返回的冻结正文；不裁边，CRLF/CR 各规范为一个 LF。
 * @param basisQuote 预览计划里的依据原句；只 trim 首尾，不转换内部换行。
 * @returns 命中类别、最多 3 个按顺序的起点与是否还有更多位置；不返回正文、前后文、路径或词条。
 */
export function locatePreviewBasis(text: string, basisQuote: string): Spot {
  const quote = basisQuote.trim();
  if (quote.length === 0) return { match: 'missing', points: [], more: false };

  // 与 normalizeDraftText 同口径：CRLF 与单独的 CR 各算一个 LF；不裁边，不删其他字符。
  const body = text.replace(/\r\n?/gu, '\n');

  // 只保留前 3 个起点；第 4 个出现即停并记 more。重叠起点也计入（每次从上一处 +1 再找），
  // 不分配全部命中列表。即使稿子很长、命中很多，最多也只做 4 次 indexOf。
  const offsets: number[] = [];
  let from = 0;
  let more = false;
  for (;;) {
    const found = body.indexOf(quote, from);
    if (found < 0) break;
    if (offsets.length === MAX_SPOTS) {
      more = true;
      break;
    }
    offsets.push(found);
    from = found + 1;
  }

  const points = toPoints(body, offsets);
  const match: Spot['match'] = points.length === 0 ? 'missing' : points.length === 1 ? 'unique' : 'multiple';
  return { match, points, more };
}
