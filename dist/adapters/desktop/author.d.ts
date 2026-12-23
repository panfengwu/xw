/**
 * 电脑版作者决定适配：唯一可信的作者渠道是宿主的 `ctx.userQuestions`。
 *
 * 问题内容和选项都由插件生成，作者的回答直接回到这一次工具调用；模型的工具参数
 * 不能替代、改写或伪造这条授权。没有作者渠道（无界面、子代理、无应答）时一律
 * 返回“不可用”，应用层随即拒绝采用，不猜授权。
 */
import type { AdoptionAuthorization, PredecessorCandidate } from '../../domain/continuation.js';
import type { AuthorAuthorityPort, AdoptionConfirmationRequest, BranchChoiceOutcome, BranchChoiceRequest, TrialPreviewBindChoiceOutcome, TrialPreviewBindChoiceRequest, TrialPreviewChoiceOutcome, TrialPreviewChoiceRequest, UnregisteredWriteRequest, UnregisteredWriteDecision } from '../../application/ports.js';
import type { DshAgent, DshHostContext } from './dsh-types.js';
/** 用真实作者问答渠道完成接点选择与采用确认。 */
export declare class DshAuthorAuthority implements AuthorAuthorityPort {
    private readonly ctx;
    private readonly agent;
    constructor(ctx: DshHostContext, agent: DshAgent | undefined);
    private questions;
    private unavailable;
    choosePredecessor(request: BranchChoiceRequest, signal?: AbortSignal): Promise<BranchChoiceOutcome>;
    chooseTrialPreview(request: TrialPreviewChoiceRequest): Promise<TrialPreviewChoiceOutcome>;
    chooseTrialPreviewBind(request: TrialPreviewBindChoiceRequest, signal?: AbortSignal): Promise<TrialPreviewBindChoiceOutcome>;
    confirmUnregisteredWrite(request: UnregisteredWriteRequest, signal?: AbortSignal): Promise<UnregisteredWriteDecision>;
    confirmAdoption(request: AdoptionConfirmationRequest, signal?: AbortSignal): Promise<AdoptionAuthorization>;
}
/** 给候选问题用的说明（测试与诊断）。 */
export declare function candidateOptions(candidates: readonly PredecessorCandidate[]): readonly string[];
