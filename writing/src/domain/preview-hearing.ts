/**
 * 0.2.44 预览依据：听闻提案里的感知片段与依据原句的字面关系。
 *
 * 只新增本模块，不改变预览或人物所知的既有校验：
 * - 只读本条 KnowledgeChangeProposal 的 basisQuote 与 perceivedText 做字面比较；
 * - 不看立场、情绪、说者姓名，也不预测谁听见、是否听全；
 * - 不检查依据原句是否真的出现在拟采用正文里（那是预览与同版定位的职责）；
 * - 整句相等不等于听全，片段较短也不等于半听，只返回枚举。
 *
 * 与既有 knowledge.ts 的校验口径一致：两字段只 trim 首尾，内部字符、标点、
 * 空格、简繁、大小写和内部换行都不转换；未给片段时不从 content 回退。
 */

import type { KnowledgeChangeProposal } from './knowledge.js';

/** 感知片段相对本条依据原句的字面关系；只作预览提示，不裁定听见与否。 */
export type HeardFragmentRelation = 'absent' | 'whole_basis' | 'part' | 'unmatched';

/** 与 knowledge.ts 的 nonEmpty 同口径：只接受字符串并 trim 首尾；空白视为未给。 */
function trimmedField(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/**
 * 分类听闻提案中 perceivedText 与 basisQuote 的字面关系。
 *
 * - 片段非字符串、未给或 trim 后为空：`absent`（不从 content 补片段）。
 * - 非空片段等于 trim 后的整条依据：`whole_basis`。
 * - 非空依据包含该片段：`part`。
 * - 其余（含依据缺失、非字符串或 trim 后为空但片段非空）：`unmatched`。
 *
 * 纯函数：不改写输入、不读取其他字段、不依赖外部状态，也不检查依据句是否
 * 出现在正文里；真实预览的拒绝码和结果不因本分类改变。
 */
export function classifyHeardFragment(change: KnowledgeChangeProposal): HeardFragmentRelation {
  const fragment = trimmedField(change.perceivedText);
  if (fragment === undefined) return 'absent';
  const basis = trimmedField(change.basisQuote);
  if (basis === undefined) return 'unmatched';
  if (fragment === basis) return 'whole_basis';
  return basis.includes(fragment) ? 'part' : 'unmatched';
}
