/**
 * 正式卡普通预览的“依据回指”组合层：只用本次成功返回的冻结正文与采用计划，
 * 把 B/C/D/E 四个纯函数的结论拼成可回读的定位线索。
 *
 * 这里不裁定听见或兑现真假，不保存、不补造身份，也不改写 result/plan/输入。
 * 渲染只接受本次响应中结构合法的基础字段，用固定短语与整数输出，不拼接正文或模型文本。
 */
import type { PreviewPlan } from '../../domain/continuation.js';
import { classifyHeardFragment } from '../../domain/preview-hearing.js';
import { compareFulfillment } from '../../domain/preview-fulfillment.js';
import { locatePreviewBasis } from '../../domain/preview-location.js';
type BasisSpot = ReturnType<typeof locatePreviewBasis>;
type BasisFragment = ReturnType<typeof classifyHeardFragment>;
type BasisComparison = ReturnType<typeof compareFulfillment>['comparison'];
/** 听闻提卡的定位行：index 是原 knowledgeChanges 下标，at 是本条依据在 result.text 中的位置。 */
export interface PreviewBasisHeard {
    readonly index: number;
    readonly fragment: BasisFragment;
    readonly at: BasisSpot;
}
/** 兑现提卡的定位行：openIndex/openAt 只在 D 给出唯一可比前项时存在。 */
export interface PreviewBasisFulfilled {
    readonly index: number;
    readonly comparison: BasisComparison;
    readonly openIndex: number | null;
    readonly at: BasisSpot;
    readonly openAt: BasisSpot | null;
}
/** 仅在工具返回对象顶层临时附加；不进入 plan、投影、工作记录或卡片。 */
export interface PreviewBasisCheck {
    readonly scope: 'plan_only';
    readonly heard: readonly PreviewBasisHeard[];
    readonly fulfilled: readonly PreviewBasisFulfilled[];
    readonly omittedHeard: number;
    readonly omittedFulfilled: number;
}
/**
 * 从本次响应的冻结正文与计划生成提示数据。
 * 无听闻、无兑现目标项时返回 undefined（调用方完全省略字段）。
 * 计划形状不符（旧回包/缺字段）时同样返回 undefined；子模块异常由调用方兜底。
 */
export declare function buildPreviewBasisCheck(text: string, plan: PreviewPlan): PreviewBasisCheck | undefined;
/** 纯格式化只查字段形状。正式工具渲染还必须核对响应元数据及本次计划。 */
export declare function renderPreviewBasisHint(value: unknown, mode?: 'format' | 'receipt'): string | undefined;
export {};
