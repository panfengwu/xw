/**
 * 作者自管的薄台账：稳定的故事线 ID、显式接点、证据。
 *
 * 从 0.2.11 只读原型迁入：不写入作品索引，也不根据搜索命中生成记录。
 * 本模块是纯函数层，不读文件、不写文件、不调模型。
 */
import type { StoryBasis } from './story-records.js';
/** 作者台账位置（工作区相对路径）。 */
export declare const PLOTLINE_LEDGER_PATH = ".writing/plotline-ledger.json";
/** 单份台账上限。 */
export declare const MAX_PLOTLINE_LEDGER_CHARS = 400000;
/** 一条故事线在一个版本、一个章位上的作者标注。 */
export interface PlotlineCheckpoint {
    /** 作品索引的版本支线，不是故事中的情节线。 */
    readonly branchId: string;
    /** 与 chapterId 一起核对；没有文件时也只在声明的范围内显示待核。 */
    readonly chapterOrder: number;
    readonly basis: StoryBasis;
    readonly progress: string;
    /** null 是没标；空数组是作者明确标注没有未了项。 */
    readonly pending: readonly string[] | null;
}
/** 一条故事线。 */
export interface PlotlineLedgerLine {
    readonly id: string;
    readonly title: string;
    readonly checkpoints: readonly PlotlineCheckpoint[];
}
/** 一份台账。 */
export interface PlotlineLedger {
    readonly version: 1;
    readonly projectId: string;
    readonly lines: readonly PlotlineLedgerLine[];
}
/** 解析结果。 */
export type ParsePlotlineLedgerResult = {
    readonly ok: true;
    readonly ledger: PlotlineLedger;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** 情节线 ID 的形状。 */
export declare function isPlotlineLedgerId(value: unknown): value is string;
/**
 * 校验并规范化一份情节线台账。
 * @param raw 已解析的 JSON 值。
 * @returns 规范化结果或第一条错误的可读原因。
 */
export declare function parsePlotlineLedger(raw: unknown): ParsePlotlineLedgerResult;
/** 只按作者显式接点取最后一步。先选再核证；不能因末项待核而静默退回更旧一步。 */
export declare function latestPlotlineCheckpoint(line: PlotlineLedgerLine, branchId: string, throughOrder: number): PlotlineCheckpoint | undefined;
