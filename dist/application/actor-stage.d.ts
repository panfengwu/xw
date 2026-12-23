/**
 * F3–F8 演员调度（应用层）：按需唤醒、逐人材料、选用、下一拍、撤换与证据。
 *
 * 边界：
 * - 场景身份由适配器核验后传入；这里不再自报作品或前章；
 * - 每人一份材料包与请求；不继承主写手会话；
 * - 只把主写手选用的内容传给实际可感知的人；
 * - 失败、超时、取消、缺材料与主动沉默分别记录；
 * - 这里不写正文、不写正式索引，也不调用采用/审核入口。
 */
import type { ActorKnowledgeInput, ActorPriorHeard, ActorPriorSceneInput, ActorPriorSaid, ActorRelationshipInput } from '../domain/actor-context.js';
import type { ActorCandidate, ActorDispatchRow, ActorDispatchStatus, StageDelivery, StageScene, StageSpokenCutInput, StageSceneIdentity, StageSceneInput, StageSceneKind, StageTrialBindingIdentity } from '../domain/actor-stage.js';
import type { ActorRuntimeEvidence, ActorRuntimePort } from './actor-runtime.js';
import type { StageActionReceipt } from './stage-action-receipt.js';
import type { StageActionEvidence } from './stage-action-evidence.js';
import type { TrialActionsProjection } from '../domain/trial-actions.js';
import type { StageSpeechEvidence, StageSpeechScope, StageSpeechSelectionItem } from './stage-speech.js';
/** 0.2.46 动作取舍的作用域：沿用说听作用域，再补本场已核的正规项目目录。 */
export interface StageActionScope extends StageSpeechScope {
    readonly projectDir: string;
}
/** 给一位人物取本人可用的材料；失败表示缺材料，不再发请求。 */
export interface ActorMaterialPort {
    load(input: {
        readonly scene: StageScene;
        readonly actor: string;
    }): Promise<{
        readonly ok: true;
        readonly knowledge: readonly ActorKnowledgeInput[];
        readonly relationships: readonly ActorRelationshipInput[];
        readonly atCut?: readonly string[];
        readonly priorHeard?: readonly ActorPriorHeard[];
        readonly priorSaid?: readonly ActorPriorSaid[];
        /** 仅绑定试读首拍：本人那一版的旧说听肯定项；普通/首章省略。 */
        readonly priorScene?: ActorPriorSceneInput;
        /** 仅绑定试读首拍：本人那一版主笔明确保留的动作与所见投影；普通/首章省略。 */
        readonly priorActions?: TrialActionsProjection;
    } | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
    }>;
}
/** 调度依赖。 */
export interface ActorStageDeps {
    readonly runtime: ActorRuntimePort;
    readonly materials: ActorMaterialPort;
    readonly now: () => string;
    /** 同时运行的演员上限，默认 3。 */
    readonly maxConcurrent?: number;
    /** 单个演员的时限（毫秒），默认 90000。 */
    readonly timeoutMs?: number;
    /** 一场最多几拍，默认 2。 */
    readonly maxBeats?: number;
    /** 开新场景的稳定 ID；默认使用递增编号。 */
    readonly nextSceneId?: () => string;
    /**
     * 绑定首拍公开场号的生成器；默认用独立随机短号，保证跨会话/工作区/实例不碰号。
     * 普通场仍走 nextSceneId/stage-N，不受此项影响。
     */
    readonly nextTrialSceneId?: () => string;
    /** 每次操作前复核接点/前章/工作区；返回失败就整场作废。 */
    readonly verifyScene?: (scene: StageScene) => Promise<{
        readonly ok: true;
    } | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
    }>;
    /** 是否允许 stage 演员在 speak 上带同刻动作 actionText；普通入口默认禁用。 */
    readonly allowActionText?: boolean;
    /** 仅 stage 试读：本场内实说/实听的临时证据；不写工作记录。 */
    readonly speechEvidence?: StageSpeechEvidence;
    /** 仅 stage 试读的内部可选开关：成功 next 且有已选动作时附动作交接回执；旧构造默认关。 */
    readonly stageActionReceipt?: boolean;
    /** 仅 stage 试读：与主笔同稿审核共用的内存动作引用登记器；旧构造默认不注入。 */
    readonly actionEvidence?: StageActionEvidence;
    /** 仅 stage 试读：按本场身份取动作作用域（含每场缓存的正规目录）；缺省不生成引用。 */
    readonly actionScopeOf?: (scene: StageScene) => StageActionScope | undefined;
}
/** 调度失败。 */
export interface ActorStageFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
    /** 仅绑定场 dispatch 失败：本次调用是否已把请求交给运行时（发前 false、发后/迟到 true）。 */
    readonly requestsSent?: boolean;
    readonly [key: string]: unknown;
}
/** 一条可在同稿审核中取舍的动作引用；不含动作原文或人物姓名。 */
export interface StageActionChoice {
    readonly selectedIndex: number;
    readonly actionRef: string;
    readonly saw: readonly {
        readonly viewIndex: number;
        readonly sawRef: string;
    }[];
}
/** 一次唤起的结果。 */
export interface ActorStageDispatchResult {
    readonly ok: true;
    readonly action: 'dispatch' | 'next';
    readonly sceneId: string;
    readonly beat: number;
    readonly epoch: number;
    readonly rows: readonly ActorDispatchRow[];
    readonly inactive: readonly {
        readonly actor: string;
        readonly feedback: 'later' | 'none';
    }[];
    /** 普通场始终返回；绑定场不保存、也不返回完整请求证据，整字段省略。 */
    readonly evidence?: readonly ActorRuntimeEvidence[];
    /** 绑定场 dispatch 的安全摘要：本次调用是否已把请求交给运行时（全部缺料/发前拒绝为 false）。 */
    readonly requestsSent?: boolean;
    /** 主写手仍待决定的事；只给写手。 */
    readonly unresolved: readonly string[];
    readonly candidatesOnly: true;
    readonly stateWritten: false;
    /** 仅 stage next 使用了 spokenCuts 时出现：这是试演中的截断可能。 */
    readonly spokenCutsNote?: string;
    /** 仅 stage next 成功更新上一拍时出现：可在 writing_draft 的 speechRetentions 中引用。 */
    readonly speechRef?: string;
    /** 上一拍说听组内的稳定逐项引用；只给主写手选择关系，不进演员请求。 */
    readonly speechItems?: readonly StageSpeechSelectionItem[];
    /** 仅 stage 试读成功 next 且有已选动作时出现：只核对试演收件，不证明动作完成或人物感受。 */
    readonly actionReceipt?: StageActionReceipt;
    /** 仅 stage 试读成功 next 且登记器给出合格引用时出现；没有合格项省略。 */
    readonly actionChoices?: readonly StageActionChoice[];
    /** 当拍有已核的本人自收时，仅列其视图原下标；仍核实收，但不能作为旁观所见。 */
    readonly actionSelfViewIndexes?: readonly number[];
}
/** 选用结果。 */
export interface ActorStageSelectionResult {
    readonly ok: true;
    readonly action: 'select';
    readonly sceneId: string;
    readonly beat: number;
    readonly selected: readonly ActorCandidate[];
    /** 私下顾虑只给主写手；不进下一拍、不进正文。 */
    readonly privateNotes: readonly {
        readonly actor: string;
        readonly note: string;
    }[];
    readonly unresolved: readonly string[];
    readonly candidatesOnly: true;
    readonly stateWritten: false;
    /** 仅 stage select 有已核验 speak 时出现：本拍说听短引用，供 writing_draft 选取关系。 */
    readonly speechRef?: string;
    /** 本拍说听组内的稳定逐项引用；只给主写手选择关系，不进演员请求。 */
    readonly speechItems?: readonly StageSpeechSelectionItem[];
}
/** 场景摘要（不含材料包内容）。 */
export interface ActorStageSceneView {
    /** 仅绑定试读场出现：第三种身份标记；普通/首章保持旧形状，不出现此字段。 */
    readonly kind?: StageSceneKind;
    readonly sceneId: string;
    readonly sessionId: string;
    readonly workspaceKey: string;
    readonly registered: boolean;
    readonly opening: boolean;
    readonly projectId?: string;
    readonly branchId?: string;
    readonly continuationId?: string;
    readonly predecessor?: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
    /** 仅绑定试读场：绑定试读任务号；普通/首章不出现。 */
    readonly trialTaskId?: string;
    /** 仅绑定试读场：选中的绑定与版本/选卡材料（不含 projectDir）；普通/首章不出现。 */
    readonly trialBinding?: Omit<StageTrialBindingIdentity, 'projectDir'>;
    readonly location: string;
    readonly viewpoint?: string;
    readonly participants: readonly {
        readonly holder: string;
        readonly feedback: 'now' | 'later' | 'none';
        /** 规范化后的可察觉名单；省略=在场者默认可见，[]=无人可见。 */
        readonly visibleTo?: readonly string[];
    }[];
    readonly unresolved: readonly string[];
    readonly beat: number;
    readonly epoch: number;
    readonly withdrawn: boolean;
}
/** 证据结果：给开发者逐条核对实际请求，不代替正文。 */
export interface ActorStageEvidenceResult {
    readonly ok: true;
    readonly action: 'evidence';
    readonly scene: ActorStageSceneView;
    readonly beat?: {
        readonly beat: number;
        readonly epoch: number;
        readonly selected: readonly string[];
        readonly withdrawn: boolean;
        readonly rows: readonly ActorDispatchRow[];
    };
    readonly evidence: readonly (ActorRuntimeEvidence & {
        readonly status: ActorDispatchStatus;
    })[];
    readonly candidatesOnly: true;
    readonly stateWritten: false;
}
/**
 * 演员调度器。实例状态只活在当前进程：重开会话后旧 sceneId 一律不可用。
 */
export declare class ActorStage {
    private readonly deps;
    private readonly scenes;
    private inFlight;
    private counter;
    private readonly maxConcurrent;
    private readonly timeoutMs;
    private readonly maxBeats;
    constructor(deps: ActorStageDeps);
    /** 本场实际生效的上限；给写手看，不改变配置。 */
    limits(): {
        readonly maxConcurrent: number;
        readonly maxBeats: number;
    };
    /**
     * 绑定场发前异步边界后的活场核验：仍须是同一场状态、同拍、同代次、未撤回、未关闭且尚未启动。
     * 撤场、dispose、复核失败或别的状态推进之后，调用端不得再进入 runtime.run。
     */
    private trialBeatLive;
    /**
     * 开一场戏：身份由调用方核验，这里只冻结现场。
     * @param identity 去掉 sceneId 之外由调用方提供的身份。
     * @param input 现场材料。
     */
    open(identity: Omit<StageSceneIdentity, 'sceneId'>, input: StageSceneInput): {
        readonly ok: true;
        readonly action: 'open';
        readonly scene: ActorStageSceneView;
        readonly wake: readonly string[];
        readonly limits: {
            readonly maxConcurrent: number;
            readonly maxBeats: number;
        };
    } | ActorStageFailure;
    private requireScene;
    private buildPacket;
    /** 给一次演员调用加时限；超时用取消信号清理请求，不当作沉默。 */
    private runOne;
    private toRow;
    /**
     * 绑定场回包：先核 evidence（缺失/错人/未核都不交候选或沉默），再安全投影失败。
     * 完整 evidence（finalMessage、prompt 等）在这里丢弃，不保存、不返回；
     * 未核行不给候选、不给私下顾虑；失败/超时/取消分列，不把未核当沉默或失败。
     */
    private toBoundRow;
    private runBeat;
    /**
     * 落回包前重新核对接点/工作区；失效就整场作废，不返回任何旧候选。
     * @param state 当前场景。
     */
    private revalidate;
    /**
     * 唤醒本拍人物并收集候选。
     * @param sessionId 主写手会话。
     * @param sceneId 场景。
     * @param wake 可选：只唤醒这些人。
     */
    dispatch(sessionId: string, sceneId: string, wake?: readonly string[]): Promise<ActorStageDispatchResult | ActorStageFailure>;
    /**
     * 选用候选；此后才允许开下一拍。
     * @param sessionId 主写手会话。
     * @param sceneId 场景。
     * @param candidateIds 本拍候选 ID。
     */
    select(sessionId: string, sceneId: string, candidateIds: readonly string[]): Promise<ActorStageSelectionResult | ActorStageFailure>;
    /**
     * 开下一拍：只投递已选用、确实可感知的片段，然后按需唤醒。
     * @param sessionId 主写手会话。
     * @param sceneId 场景。
     * @param deliveries 主写手给出的转送。
     * @param wake 可选：下一拍唤醒谁；省略时只唤醒收到转送的人。
     */
    next(sessionId: string, sceneId: string, deliveries: readonly StageDelivery[], wake?: readonly string[], spokenCuts?: readonly StageSpokenCutInput[]): Promise<ActorStageDispatchResult | ActorStageFailure>;
    /**
     * 撤换当前整场：候选、选用与在途请求全部作废。
     * @param sessionId 主写手会话。
     * @param sceneId 场景。
     */
    withdraw(sessionId: string, sceneId: string): Promise<{
        readonly ok: true;
        readonly action: 'withdraw';
        readonly scene: ActorStageSceneView;
        readonly stateWritten: false;
    } | ActorStageFailure>;
    /**
     * 读取本场证据：实际发给每位演员的最终消息、工具面、模型与状态。
     * 只读；撤换后仍可复查，便于开发者看当时究竟发了什么。
     * @param sessionId 主写手会话。
     * @param sceneId 场景。
     */
    evidence(sessionId: string, sceneId: string): Promise<ActorStageEvidenceResult | ActorStageFailure>;
    /** 撤掉全部在途请求；插件卸载或测试收尾时调用。旧场景与回执随之作废。 */
    dispose(): void;
}
