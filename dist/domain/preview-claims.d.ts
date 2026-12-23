/**
 * B｜提案边界：从本次冻结的采用计划里，选出正式预览要回看原文的“声明”。
 *
 * 纯函数层：只看计划里显式写出的 `acquisition`、`kind`、`status` 与有效 ID，
 * 不读取正文、不推断现场是否发生、不判断是否真听见或真兑现，也不改写传入的计划。
 * 这里只返回原始数组下标与省略数量，供组合层生成核对提示；是否可比、片段关系
 * 与原文位置分别交给 D、C、E。
 */
import type { PreviewPlan } from './continuation.js';
/** `selectPreviewClaims` 的结果：只有原始整数下标、省略数与固定 scope。 */
export interface PreviewClaimSelection {
    readonly scope: 'plan_only';
    /** `knowledgeChanges` 中原数组下标，最多 4 个，按扫描顺序。 */
    readonly heard: number[];
    /** `stateChanges` 中原数组下标，最多 4 个，按扫描顺序。 */
    readonly fulfilled: number[];
    /** 入选条件成立但未保留的 `heard` 条数。 */
    readonly omittedHeard: number;
    /** 入选条件成立但未保留的 `fulfilled` 条数。 */
    readonly omittedFulfilled: number;
}
/**
 * 从冻结的采用计划中选出本次要核对的声明。
 *
 * - `knowledgeChanges`：只选显式 heard 且没有有效 recordId/knowledgeId 的条目，
 *   保留原数组前 4 个下标；同字多条逐条保留，不按内容去重。
 * - `stateChanges`：只选 kind 为 promise 且 status 为 fulfilled 的条目，
 *   保留原数组前 4 个下标；物件、未结、食言与放弃不算履行。
 * - 两类分别计数，互不影响；两类都空也返回完整结构。
 *
 * @param plan 本次成功预览冻结的采用计划（只读，不会被改写）。
 * @returns 原始下标、省略数量与固定 `scope: 'plan_only'`。
 */
export declare function selectPreviewClaims(plan: PreviewPlan): PreviewClaimSelection;
