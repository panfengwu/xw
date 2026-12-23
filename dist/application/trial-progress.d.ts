/**
 * A1a B｜版本与选择：把某一张已交付的卡，认回到这一稿和这一审。
 *
 * 只依赖已锁公共契约（trial-progress-contract.ts）与注入端口，不 import 适配器层、
 * Node 内置模块或任何盘上数据。正文以本次交付原文为准，不能从渲染文本反解；
 * 时钟、标识、哈希全部经 ports（now/nextId/sha256）注入，sha256 返回 "sha256:<小写十六进制>"。
 *
 * - noteReviewPass / notePreview 只认真实动作身份（sessionId+callId+scope+draftId+revision）；
 *   preview 凭据只有在同稿最新 review pass 之后且 revision === sha256(text) 才合格；
 *   blocked、失败、未提交的展示绝不产生凭据。
 * - 同一 scope+draftId 重审通过：该稿旧审核凭据与旧卡失效，新审通过还须重新展示；
 *   同稿再次 preview 只追加新卡；新 draftId/revision 不抹其他稿的合格展示。
 * - candidates(scope) 只回当前作用域合格候选；同文异稿按来源身份区分，不按全文或哈希合并；
 *   标签同批唯一（同文用标题、展示顺序、内部短尾区分），短摘取首个差异附近的原文。
 * - pickChoice 只认恰好一个对应题号、唯一已知标签、无夹带非空自定义的回答。
 * - buildRecord 只取选中一份组装不可变记录；checksum 覆盖范围（workspaceId+canonicalDirDigest）、
 *   来源（sessionId/draftId/revision/reviewCallId/previewCallId）、正文（textSha256）、
 *   标题与选择（bookId/trialLine/consentVersion）。
 * - verifyRecord 重算 textSha256 与 checksum，核对工作区与规范目录；不符、损坏或
 *   同路径新身份 → trial_progress_stale。
 * - guardShared 同一动作身份并发重入共享首个结果（成功或失败），不重复执行、不重复问；
 *   release 撤销后不再出新候选，也不从历史复建。
 */
import type { TrialProgressObserver, TrialScopeIdentity, TrialSelection, TrialSelectionPorts } from './trial-progress-contract.js';
/** An effective blocked review withdraws this draft, not the rest of the session. */
export interface OpeningProgressObserver extends TrialProgressObserver {
    readonly noteReviewBlocked: (scope: TrialScopeIdentity, draftId: string) => void;
}
export declare const createTrialSelection: (ports: TrialSelectionPorts) => TrialSelection & OpeningProgressObserver;
