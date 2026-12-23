/**
 * 并行 12｜B：从已选试读卡锁定可试改的正式旧章（只读应用服务）。
 *
 * 只借旧应用/领域代码完成一次“同一张卡、同一支线、同一旧章”的只读核对：
 * - 业务输入、本次 sessionId、workspace 对象与 rootDisplay 在第一处等待前固定；
 *   每次 await 返回先核现场，会话/工作区对象/根目录一旦不一致立即 stale，不再往下读。
 * - 只调一次真实 `readStageTrialBind`，从成功视图取项目、支线、前章与选中卡身份；
 *   无有效绑定 scope，目标章序超过前章 scope，不退回其它支线或最新卡。
 * - 再按 `indexPath()` 读一次索引、按索引精确路径读一次目标章；目标章即使是接点也重核，
 *   LF 规范后用原 hasher 实算摘要。索引范围外 scope，已核接点/目标与索引不一致 stale，
 *   文件消失 stale，读/哈希端口异常 read，目标文本超过 100 万 JS 单元 limit。
 * - 成功只向 A 交出目标章 LF 原文与锚；不回传前章全文、绑定稿、源 work 或台账。
 * - `stamp` 用固定键序编码后由原 hasher 求得，覆盖会话/根、项目/目录、支线、绑定号、
 *   完整选中 source 与实际卡、卡 sessionId/deliveredAt、旧章身份与索引原始字符串。
 *   不保存跨调用状态，同一现场两次调用得到同一 stamp。
 */
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
/** 对外固定失败码；成功与失败都不带诊断、路径、正文或上游消息。 */
export type RevisionAnchorFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit';
/** B 只借原服务的冷读绑定入口与真实哈希端口。 */
export interface RevisionAnchorDeps {
    readonly service: Pick<WritingService, 'readStageTrialBind'>;
    readonly hasher: HasherPort;
}
/** 成功锚：只含 A 需要的身份、目标章 LF 原文与稳定 stamp。 */
export interface RevisionAnchor {
    readonly projectId: string;
    readonly projectDir: string;
    readonly branchId: string;
    readonly chapterId: string;
    readonly revisionId: string;
    readonly order: number;
    readonly throughOrder: number;
    readonly text: string;
    readonly stamp: string;
}
export type RevisionAnchorResult = {
    readonly ok: true;
    readonly anchor: RevisionAnchor;
} | {
    readonly ok: false;
    readonly code: RevisionAnchorFailureCode;
};
/**
 * 从已选试读卡锁定一个可试改的正式旧章。
 *
 * @param deps 只读依赖：原 WritingService 的 readStageTrialBind 与真实 HasherPort。
 * @param ctx 原 CallContext；只使用本次 sessionId、workspace 对象与 rootDisplay。
 * @param input 精确业务输入 `{trialTaskId,chapterOrder,projectDir?}`；省略/空串/`.` 等价。
 * @returns 成功 `{ok:true,anchor}`；失败仅 `{ok:false,code}`。不修改输入，不共享可变结果。
 */
export declare function readRevisionAnchor(deps: RevisionAnchorDeps, ctx: CallContext, input: unknown): Promise<RevisionAnchorResult>;
