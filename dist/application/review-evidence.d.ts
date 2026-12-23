/**
 * 并行 08｜E 同稿回读正反线索（应用层只读回读入口）。
 *
 * 主笔在一次审阅会话里，用“上游审查会话的版本双键 + 本稿身份”回读同一版冻结稿，
 * 再把该稿接在正式章节切片末尾，交给 07 的 locateClaimPassages 找支持与反向线索。
 * 本模块只做三件事：
 * 1. 先校验并复制全部输入（含冻结稿身份与正式章节/线索），坏输入或错版不碰服务；
 * 2. 用原 `WritingService.readDraft` 按目录/任务/稿号精确读回一次（不取最新、不接受正文参数），
 *    用原 `HasherPort.sha256` 对 LF 正文重核冻结稿，并对旧章按 LF 规范化后重算摘要；
 * 3. 把通过重核的冻结稿作为末章 `@draft` 交 07 定位，原样返回其 rows 与 draftIndex。
 *
 * 只读边界：
 * - 不注册工具、不调用审核提交/采用/写入，不读工作记录以外的文件，不另造文本引擎；
 * - 不判断线索真假、不比较两侧条数、不计分，也不把线索过期升级成整份读回失效；
 * - 失败只返回 `{ok:false,code}`（invalid/version/read/stale），不带路径、正文、上游消息或堆栈；
 * - 读取完成之后的并发改写不在承诺内，本结果不是正式审核结论，也不能作为批准采用。
 */
import type { ClaimPassageRow } from '../domain/claim-passages.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
/** 入口的依赖：只借用原只读读口与哈希端口，不接收其它服务、缓存或工具。 */
export interface ReviewEvidenceDeps {
    readonly service: Pick<WritingService, 'readDraft'>;
    readonly hasher: HasherPort;
}
/** 失败码：坏输入/错版/读回或哈希端口异常/读回与重核失效。 */
export type ReviewEvidenceFailureCode = 'invalid' | 'version' | 'read' | 'stale';
/** 成功结果只有 ok/draftIndex/rows；失败结果只有 ok/code。 */
export type ReviewEvidenceResult = {
    readonly ok: true;
    readonly draftIndex: number;
    readonly rows: ClaimPassageRow[];
} | {
    readonly ok: false;
    readonly code: ReviewEvidenceFailureCode;
};
/**
 * 读回同一版冻结稿并把支持/反向线索定位到“正式章节 + 本稿末章”。
 *
 * @param deps 只读依赖：`{service: Pick<WritingService,'readDraft'>, hasher: HasherPort}`。
 * @param ctx 原调用上下文，原样交给 readDraft。
 * @param input 未知形状的只读输入：版本双键、任务号、稿号、版次、预期摘要、章节、线索与可选目录。
 * @returns 成功 `{ok:true,draftIndex,rows}`；失败只有 `{ok:false,code}`。
 */
export declare function readReviewEvidence(deps: ReviewEvidenceDeps, ctx: CallContext, input: unknown): Promise<ReviewEvidenceResult>;
