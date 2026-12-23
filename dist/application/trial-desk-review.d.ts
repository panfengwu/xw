/**
 * 并行 09｜E 回读已选稿与直接前章（应用层只读案头入口）。
 *
 * 主笔在双开关的试读案头里，用已核的选版来源回读“直接前章”和“本稿”两处原文位置：
 * - 只接受两个短引文 `{support, counter?}`；输入结构与每个短引文都在首次 await 前校验并复制；
 * - scope 由主控构造：只认同一项目、同一支线、索引里完全一致的直接前章；本稿身份、稿号、版次与
 *   摘要只从受信 `source` 取得，不回读用户字段、说明、错误或缓存；
 * - 只读直接前章一章，核返回身份并用原 `HasherPort` 对真实 LF 文本重算摘要；
 * - 每个给定方向用一条声称、两条 `basisAt` 限定 cue（直接前章与 `@draft`）交 08 `readReviewEvidence`，
 *   前章命中再多也不会盖住本稿，也不把前章与稿拼接；
 * - 只回位置：`{ok:true,action:'review',rows:[{side,previous,draft}]}`，先支持后反向；未给 counter
 *   只有一行，不代表没有反证；不判断真假，不返回引句、正文、方向结论或审核标记；
 * - 失败只有 `{ok:false,code}`：invalid（输入）、scope（绑定范围）、stale（依据漂移/不符）、read（端口异常）。
 * - 只读：不调用审核提交、采用、写入或缓存，不注册工具，不读取未请求的章。
 */
import type { StageTrialPreviewSource } from '../domain/continuation.js';
import type { ProjectIndex } from '../domain/project.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
/** 共享案头依赖：由主控构造并注入，不能来自模型；E 只用其中的 source/index/ctx/hasher/service/chapter。 */
export interface DeskReviewScope {
    readonly source: StageTrialPreviewSource;
    readonly index: ProjectIndex;
    readonly ctx: CallContext;
    readonly hasher: HasherPort;
    readonly service: Pick<WritingService, 'readDraft'>;
    readonly chapter: (chapterId: string) => Promise<{
        readonly chapterId: string;
        readonly revisionId: string;
        readonly text: string;
    } | null>;
    /** 仅 L 线使用；E 不读台账。 */
    readonly ledger?: () => Promise<unknown | null>;
}
/** 一个方向在一处的定位结果（同 044b；不含内部 chapterIndex）。 */
export interface DeskReviewSpot {
    readonly match: 'missing' | 'unique' | 'multiple';
    readonly points: readonly DeskReviewSpotPoint[];
    readonly more: boolean;
}
/** 命中起点：offset 按 JS UTF-16 单元 0 起，line 按 LF 1 起。 */
export interface DeskReviewSpotPoint {
    readonly offset: number;
    readonly line: number;
}
/** 一行对应一个给定方向：直接前章的命中与本稿的命中分开列出，互不覆盖。 */
export interface DeskReviewRow {
    readonly side: 'support' | 'counter';
    readonly previous: DeskReviewSpot;
    readonly draft: DeskReviewSpot;
}
/** 失败码：invalid 输入/结构；scope 绑定范围；stale 依据漂移/不符；read 端口异常。 */
export type DeskReviewFailureCode = 'invalid' | 'scope' | 'stale' | 'read';
/** 成功只有 ok/action/rows；失败只有 ok/code。 */
export type DeskReviewResult = {
    readonly ok: true;
    readonly action: 'review';
    readonly rows: readonly DeskReviewRow[];
} | {
    readonly ok: false;
    readonly code: DeskReviewFailureCode;
};
/**
 * 只读回读已选稿与直接前章的位置。
 *
 * @param scope 主控构造的依赖：受信 source、已解析 index、原 ctx/hasher/service，以及按索引只读一章的 chapter。
 * @param input 未知形状的只读输入：只允许 `{support, counter?}` 两个短引文；不接收正文、来源号、稿号、版次、哈希或缓存。
 * @returns 成功精确 `{ok:true,action:'review',rows}`；失败只有 `{ok:false,code}`。
 */
export declare function readDeskReview(scope: DeskReviewScope, input: unknown): Promise<DeskReviewResult>;
