/**
 * L｜案头跨章影响（并行 09，0.2.48 私有候选）：从被改旧章按绑定接点向前查支线。
 *
 * 应用层只读入口：给定主控构造的只读依赖（scope）与模型的 `{fromOrder}`，以
 * `source.predecessor.order` 为截止，把 `fromOrder..截止` 内同支接点的依据章与
 * 被改的旧章读成一份核过哈希的切片，交给 08 `traceLineImpact` 判断哪些显式情节线
 * 值得回看。只读：不写台账、不读草稿正文、不读全书、不推断因果、不调用模型。
 *
 * 边界：
 * - 只接受普通对象（或空原型）的 `{fromOrder}`，且 `fromOrder` 必须是正安全整数；
 *   未知字段、访问器异常、继承字段一律 `invalid`，第一处 await 之前完成校验与复制。
 * - 先核 source/index 的真实形状（projectId/branchId/chapterId 等编号无首尾空白、
 *   控制字符或行/段分隔符；branches/chapters 为稠密数组）；结构坏 `invalid`，
 *   绑定不成立（异项目、源支线/前章不在、前章三项不符、无同支同序起点章、超截止）`scope`。
 * - `scope.ledger()` 只调一次：null → `no_ledger`；抛错按受信 `.code` 映射
 *   `limit|invalid|read|stale`；台账用本模块自检（普通对象、自身键、稠密、40 线/
 *   1200 接点/6 项 pending、编号）再由原 `parsePlotlineLedger` 校验真实形状，坏台账整份
 *   `invalid`；台账 projectId 与作品不符 `scope`。不裁剪、不改写台账，完整原始台账交给
 *   `traceLineImpact`。
 * - 先用完整台账选线：只选在本支线 `fromOrder` 处确有接点的线（该接点依据是否有效都保留）。
 *   只收集这些线 `fromOrder..截止` 内同支接点的依据章与被改旧章（index 中同支、实际章序
 *   等于 `fromOrder` 的正式章，不含未采用试稿）。同支且不晚于截止的索引章才读；未来、
 *   别支、索引无章的依据不读、不从别处借用，由 08 按缺章/异修订/位置不符语义列待核。
 *   所需不同章（含被改旧章）最多 256；读取的章用 `scope.hasher` 对 LF 正文重算真实
 *   摘要，身份或摘要不符整份 `stale`；在范围内却读不到的章不得当缺章静默跳过。
 * - 输出只保留白名单位置：`latestOrder` 为截止时最后显式接点章序，`pending`/`needsCheck`
 *   用 08 结果；`checks` 保留所有非 unique 步骤并另含当前最后一步（不重复），按章序升序；
 *   `line` 仅 unique 给 1 起行号。最多 16 条匹配线、合计 64 个输出 checks，超出整份
 *   `limit`；空 lines 是正常无命中。不输出后台原下标、其它线数量、待办内容、标题、
 *   幕后线 ID、后续章信息、正文、路径或摘要。
 */
import type { LineImpactCheck, LineImpactPending } from '../domain/line-impact.js';
import type { StageTrialPreviewSource } from '../domain/continuation.js';
import type { ProjectIndex } from '../domain/project.js';
import type { CallContext, HasherPort } from './ports.js';
import type { WritingService } from './writing-service.js';
/** 失败码：参数/结构、绑定范围、文件漂移、端口异常、上限、无台账。 */
export type DeskLinesFailureCode = 'invalid' | 'scope' | 'stale' | 'read' | 'limit' | 'no_ledger';
/** 单条输出的待核步骤：章序、08 检查类别、仅 unique 的 1 起行号。 */
export interface DeskLinesCheck {
    readonly order: number;
    readonly check: LineImpactCheck;
    readonly line: number | null;
}
/** 一条匹配线的输出：最后显式接点章序、08 待办分类、是否需复核与待核步骤。 */
export interface DeskLinesLine {
    readonly latestOrder: number;
    readonly pending: LineImpactPending;
    readonly needsCheck: boolean;
    readonly checks: readonly DeskLinesCheck[];
}
/** 成功精确白名单，失败只有 `{ok:false,code}`。 */
export type DeskLinesResult = {
    readonly ok: true;
    readonly action: 'lines';
    readonly lines: readonly DeskLinesLine[];
} | {
    readonly ok: false;
    readonly code: DeskLinesFailureCode;
};
/** 主控构造的只读依赖；只有 L 需要 `ledger`。 */
export interface DeskLinesScope {
    readonly source: StageTrialPreviewSource;
    readonly index: ProjectIndex;
    readonly ctx: CallContext;
    readonly hasher: HasherPort;
    readonly service: Pick<WritingService, 'readDraft'>;
    chapter(chapterId: string): Promise<{
        readonly chapterId: string;
        readonly revisionId: string;
        readonly text: string;
    } | null>;
    ledger(): Promise<unknown | null>;
}
/**
 * 按绑定接点向前查某旧章可能牵动的显式情节线（只读、不改台账、不推断因果）。
 *
 * @param scope 主控构造的只读依赖；不从模型取得，不作结果透传。
 * @param input 未知形状的业务输入；仅接受 `{fromOrder}` 且为正安全整数。
 * @returns 成功 `{ok:true,action:'lines',lines:[{latestOrder,pending,needsCheck,checks}]}`；
 *   失败只有 `{ok:false,code}`（invalid/scope/stale/read/limit/no_ledger）。
 */
export declare function readDeskLines(scope: DeskLinesScope, input: unknown): Promise<DeskLinesResult>;
