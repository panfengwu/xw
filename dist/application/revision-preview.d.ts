/**
 * 并行 11｜旧章改写影响预检（只读、无副作用）。
 *
 * 只读指定项目的一份索引、索引指定的目标章正文和同项目的一本情节线台账；
 * 按共用契约调用 C/R/D/L 四条领域线，把内部 Touch 的 at 回查到直接依据，
 * 用原 locatePreviewBasis 比对旧文与新拟稿，统一返回可核对的影响清单。
 *
 * 边界：
 * - 输入结构非法零读取；先固定业务输入、会话、工作区对象、rootDisplay 与读/哈希
 *   方法，之后不再重读可变请求；只用 workspace.readText 与 hasher.sha256。
 * - 成功前重读同样三个路径，核对索引/台账原始字符串、目标章 LF 文本与摘要、
 *   上下文未变；任一漂移整份 stale。
 * - 不注册工具、不写文件、不输出 at、正文、引句、编号、标题、诊断或路径。
 * - 合并结果最多 256 项、合计最多 1024 个 laterOrders 数字，超限整份 limit。
 */
import type { CallContext, HasherPort } from './ports.js';
/** 对外固定失败码。 */
type FailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit';
/** 失败只给固定码，不带诊断。 */
interface Failure {
    readonly ok: false;
    readonly code: FailureCode;
}
/** 对外一条待核项：不回显 at，也不回显正文或引句。 */
interface OutputItem {
    readonly kind: string;
    readonly state: string;
    readonly beforeLine: number | null;
    readonly afterLine: number | null;
    readonly laterOrders: readonly number[];
}
/** 成功精确回包。 */
interface Success {
    readonly ok: true;
    readonly order: number;
    readonly changed: boolean;
    readonly ledger: 'absent' | 'present';
    readonly items: readonly OutputItem[];
}
type PreviewResult = Success | Failure;
/**
 * 只读预检：拟改一章正文时，列出旧依据与需要回看的其他章位。
 * @param deps 应用依赖，只使用 hasher.sha256。
 * @param ctx 调用上下文，只使用 sessionId、workspace.rootDisplay、workspace.readText。
 * @param input 精确输入 `{projectId,branchId,chapterId,revisionId,throughOrder,proposedText,projectDir?}`。
 * @returns 成功 `{ok:true,order,changed,ledger,items}`；失败仅 `{ok:false,code}`。
 */
export declare function previewRevisionImpact(deps: {
    readonly hasher: HasherPort;
}, ctx: CallContext, input: unknown): Promise<PreviewResult>;
export {};
