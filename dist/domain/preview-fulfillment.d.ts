/**
 * D｜兑现依据对照：本计划内哪一句许诺可以和“已兑现”提案对上。
 *
 * 只做同一份预览计划内的字面对照，不创建记录 ID、不查别章、不重演后端投影、
 * 不修改状态，也不判断实际是否兑现。输入与输出都只含计划内已有信息。
 *
 * 规则（0.2.44 共用契约与 D 线锁定）：
 * - 只有 `changes[index]` 本身是 `kind:'promise'`、`status:'fulfilled'`、没有有效
 *   `recordId`、`promiseKind` 为 `promise`/`assignment`，且 `promisor`、`promisee`、
 *   `content`、`basisQuote` 去首尾空白后非空时，才进入对照。有效 ID 指 trim 后
 *   非空的字符串；纯空白视为未给。带有效 `recordId` 的更新只是更新旧记录，
 *   不是当前稿里的新许诺。
 * - 候选前项是 `index` 之前所有 `kind:'promise'`，且 `promiseKind`、`promisor`、
 *   `promisee`、`content` 四项去首尾空白后与目标逐项严格相等的条目。已结清、
 *   带 `recordId`、缺依据的前项同样计入数目；不按子串匹配，不拼复合键，也不用
 *   `basisQuote` 作身份。`note`、`doneBy`、`terms` 不是匹配键。
 * - 只有同四字段前项恰好一条，且该前项没有有效 `recordId`、`status` 缺省或为
 *   `'open'`、`basisQuote` 去空白后非空时，才返回该前项在原数组中的下标
 *   `openIndex`。其余一律 `{ comparison: 'unpaired', openIndex: null }`；不按最后
 *   一个前项猜，也不看 `index` 之后。
 * - 可比较时只比较两条 `basisQuote.trim()`：严格相等为 `same_quote`，否则为
 *   `different_quote`。同引不证明履行，异引不等于办完；没有可比前项也不表示
 *   历史上没有这回事。
 *
 * 纯函数：不读外部状态、不建 ID、不改写输入数组或条目，也不返回输入引用。
 */
import type { StateChangeProposal } from './story-records.js';
/** 对照结果：只看依据原句关系，不对“是否实际兑现”下结论。 */
interface FulfillmentComparison {
    comparison: 'same_quote' | 'different_quote' | 'unpaired';
    openIndex: number | null;
}
/**
 * 对照一条“已兑现”提案与同计划内唯一可比的先前许诺。
 *
 * @param changes 本次预览计划中的 stateChanges 原数组；只读，不重排、不裁剪。
 * @param index 目标条目的原数组下标；必须是 0 到 `changes.length - 1` 的整数。
 * @returns `same_quote` / `different_quote` 时附前项原下标；其余为 `unpaired` 与 null。
 */
export declare function compareFulfillment(changes: readonly StateChangeProposal[], index: number): FulfillmentComparison;
export {};
