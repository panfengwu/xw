/**
 * F5 同场接戏：一拍内的人物候选、主写手选用、下一拍按实际感知传递，以及撤换。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主。
 *
 * 规则：
 * - 每个被唤醒的人物只交一项候选：发言、可见动作、主动提出的另一种走法，或沉默；
 * - 主写手选用之后才算进入这一版；未选反应、私下顾虑和沉默内容都不往下传；
 * - 下一拍只传「被选用」「确实可感知」的连续片段；传话不等于送达，想做不等于办成；
 * - 撤换或前进后，上一拍的候选与迟到回执一律无效；失败、超时、取消不当作沉默。
 */
import type { ActorOwnOutward, ActorPerception } from './actor-context.js';
/** 这一拍是否要唤醒此人。 */
export type ActorFeedback = 'now' | 'later' | 'none';
/** 一个人物能交回的候选种类。 */
export type ActorOutcome = 'speak' | 'act' | 'propose' | 'silent';
/** 一拍里每位人物的处理状态；失败与沉默严格分开；未核回包单独成行。 */
export type ActorDispatchStatus = 'candidate' | 'silent' | 'timeout' | 'cancelled' | 'failed' | 'unavailable' | 'missing_material' | 'unverified';
/** 现场一位人物。 */
export interface StageParticipant {
    readonly holder: string;
    readonly feedback: ActorFeedback;
    /** 此人自己知道的当下位置或正在做的事。 */
    readonly position?: string;
    /**
     * 谁看得见此人；省略表示在场者都看得见。名单里没有的人不会拿到这个姓名。
     * 用于暗处旁听、屏后、蒙面等「在场但不被某人察觉」的情形。
     */
    readonly visibleTo?: readonly string[];
}
/** 一个方向上的物理可见/可闻上限。 */
export type StageReachHearing = 'none' | 'partial' | 'clear';
export interface StageReach {
    readonly from: string;
    readonly to: string;
    readonly sight: boolean;
    readonly hearing: StageReachHearing;
}
/** 开一场时由主写手给出的材料。 */
export interface StageSceneInput {
    readonly location: string;
    readonly viewpoint?: string;
    readonly participants: readonly StageParticipant[];
    /** 本拍之前已经发生、本人可能感知到的片段。 */
    readonly perceptions?: readonly ActorPerception[];
    /** 仅 stage：这一场从发出者到接收者的有向物理上限；缺省/[] 沿用旧协议。 */
    readonly reach?: readonly StageReach[];
    /** 主写手仍待决定的事；只留在写手一侧，不发演员。 */
    readonly unresolved?: readonly string[];
}
/** 场景身份的三种来源：普通续写、未登记首章、经过服务核验的试读绑定首拍。 */
export type StageSceneKind = 'continuation' | 'opening' | 'stage-trial-bind';
/**
 * 试读绑定首拍的身份材料：由应用层从已核验的绑定文件、来源与选卡给出，写手不能自填。
 * 只用于在缓存键、场景视图与复核中区分「绑定试读」与正式续写/首章。
 */
export interface StageTrialBindingIdentity {
    readonly trialTaskId: string;
    readonly projectDir: string;
    readonly sourceContinuationId: string;
    readonly versionId: string;
    readonly previewId: string;
    readonly draftId: string;
    readonly reviewId: string;
    readonly textSha256: string;
}
/** 程序里的场景身份；由应用层在核验 continuation 后绑定。 */
export interface StageSceneIdentity {
    readonly sceneId: string;
    readonly sessionId: string;
    readonly workspaceKey: string;
    readonly registered: boolean;
    readonly opening: boolean;
    /** 可选：缺省等同旧身份；绑定试读必须是 'stage-trial-bind'。 */
    readonly kind?: StageSceneKind;
    /** 仅第三种身份：试读绑定与版本材料；普通/首章不得夹带。 */
    readonly trialBinding?: StageTrialBindingIdentity;
    readonly projectId?: string;
    readonly branchId?: string;
    readonly continuationId?: string;
    readonly predecessor?: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
}
/** 一场戏的当前状态。 */
export interface StageScene extends StageSceneIdentity {
    readonly location: string;
    readonly viewpoint?: string;
    readonly participants: readonly StageParticipant[];
    readonly perceptions: readonly ActorPerception[];
    /** 仅 stage 有向物理上限；缺省/[] 是旧协议。 */
    readonly reach?: readonly StageReach[];
    /** 本人此前已用于转送的外显言行，按拍次顺序；只给本人材料用。 */
    readonly ownOutward?: readonly ActorOwnOutward[];
    readonly unresolved: readonly string[];
    /** 当前拍次；从 1 开始。 */
    readonly beat: number;
    /** 每次前进或撤换都递增；旧拍的回执凭它失效。 */
    readonly epoch: number;
    readonly withdrawn: boolean;
    readonly createdAt: string;
}
/** 一个已经被主写手选用的候选。 */
export interface ActorCandidate {
    readonly candidateId: string;
    readonly actor: string;
    readonly outcome: ActorOutcome;
    readonly text: string;
    /** 仅 stage speak：同刻本人外显动作；只有一个候选 ID，随整项选用/转送。 */
    readonly actionText?: string;
    /** 只给主写手的私下顾虑；不进下一拍，不进正文。 */
    readonly privateNote?: string;
}
/** 一位演员在一次调用后的结果。 */
export interface ActorDispatchRow {
    readonly actor: string;
    readonly status: ActorDispatchStatus;
    readonly candidate?: ActorCandidate;
    /** 失败、超时、取消、未核或缺料的原因；不当作沉默。 */
    readonly code?: string;
    readonly message?: string;
    /** 仅缺料行：材料端口给出的具体原因码（如绑定场说听冲突）；只作安全摘要保留。 */
    readonly materialCode?: string;
}
/** 一拍的记录。 */
export interface ActorBeat {
    readonly sceneId: string;
    readonly beat: number;
    readonly epoch: number;
    readonly createdAt: string;
    readonly rows: readonly ActorDispatchRow[];
    /** 已被主写手选用的候选 ID；下一拍只认这些。 */
    readonly selected: readonly string[];
    readonly withdrawn: boolean;
}
/** 下一拍要投递的一条感知。 */
export interface StageDelivery {
    /** 已被选用的候选，从它转送。 */
    readonly fromCandidateId: string;
    /** 谁实际感知到。 */
    readonly toHolder: string;
    /** 本人在那一条里实际接触到的连续片段。 */
    readonly fragment: string;
    /** 为什么能感知到；在场不等于听清。 */
    readonly basis: string;
    /** 看见还是听见；省略时按候选种类推断：动作=看见，话语=听见。 */
    readonly channel?: 'saw' | 'heard' | 'half_heard' | 'told' | 'inferred';
    /** 本人明确认出的现场来源；只有直接听到/看见且明确认出时才有。 */
    readonly recognizedFrom?: string;
}
/** 下一拍的可选发言裁切：只限已选用且实际转送的发言。 */
export interface StageSpokenCutInput {
    readonly fromCandidateId: string;
    readonly spoken: string;
}
/** 场景校验失败。 */
export interface StageFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
    readonly [key: string]: unknown;
}
/** 候选输出结构校验：不合格就是失败，不能当成沉默。 */
export type ActorOutputValidation = {
    readonly ok: true;
    readonly outcome: ActorOutcome;
    readonly text: string;
    readonly actionText?: string;
    readonly privateNote?: string;
} | StageFailure;
/**
 * 校验演员交回的 structured output。
 * @param value 演员返回的结构化值。
 * @param allowActionText 是否允许 stage speak 携带同刻动作；普通入口由调度器传 false。
 */
export declare function validateActorOutput(value: unknown, allowActionText?: boolean): ActorOutputValidation;
/**
 * 某人是否能看见另一人：原 visibleTo 仍限制姓名，再用本场 reach 的 sight 方向裁剪。
 * 无 reach 表时保持旧 present 语义（只看 visibleTo）。
 */
export declare function stageSceneSight(scene: StageScene, from: string, to: string): boolean;
/** 是否试读绑定首拍的第三种身份；普通续写、未登记首章与旧身份（无 kind）都返回 false。 */
export declare function isStageTrialBindScene(identity: Pick<StageSceneIdentity, 'kind'>): boolean;
export declare function validateSceneIdentity(identity: StageSceneIdentity): StageFailure | {
    readonly ok: true;
};
/**
 * 场景绑定键：作品/支线/会话/接点/场次共同限定，不能跨接点复用。
 * 旧身份（无 kind、无 trialBinding）返回原键；试读绑定身份另按完整绑定/版本材料隔离，
 * 不与普通续写、未登记首章或别的绑定/版本/选卡/场次串用。
 */
export declare function sceneBindingKey(identity: StageSceneIdentity): string;
/**
 * 校验并冻结一场的原始输入；场景身份由应用层给，写手不能自报作品或前章。
 * @param identity 已核验的场景身份。
 * @param input 主写手给出的现场材料。
 * @param now ISO 时间。
 */
export declare function openStageScene(identity: StageSceneIdentity, input: StageSceneInput, now: string): {
    readonly ok: true;
    readonly scene: StageScene;
} | StageFailure;
/** 需要被唤醒的人物（feedback=now）。 */
export declare function wakeList(scene: StageScene): readonly string[];
/**
 * 把一次调度的结果收成一拍；候选 ID 由场景、拍次、人物共同决定，不能跨拍复用。
 * @param scene 当前场景。
 * @param rows 每人结果。
 * @param now ISO 时间。
 */
export declare function recordStageBeat(scene: StageScene, rows: readonly ActorDispatchRow[], now: string): {
    readonly ok: true;
    readonly beat: ActorBeat;
} | StageFailure;
/**
 * 主写手选用候选。只接受本拍真实存在、仍可用的候选；失败或沉默的不可选。
 * @param beat 当前拍。
 * @param candidateIds 选中的候选 ID。
 */
export declare function selectStageCandidates(beat: ActorBeat, candidateIds: readonly string[]): {
    readonly ok: true;
    readonly beat: ActorBeat;
    readonly selected: readonly ActorCandidate[];
} | StageFailure;
/** 普通入场与接戏共用同一条裁切边界。听者漏听不裁说者的原话。 */
export declare function stageSpokenPrefixes(rawCuts: readonly StageSpokenCutInput[], selected: readonly string[], find: (ref: string) => Pick<ActorCandidate, 'outcome' | 'text'> | undefined): {
    readonly ok: true;
    readonly prefixes: ReadonlyMap<string, string>;
} | StageFailure;
/**
 * 校验下一拍的转送：只从已选用候选、只给本场实际可感知的人、只取真实片段。
 * @param scene 当前场景（提供在场者名单）。
 * @param beat 已选用的当前拍。
 * @param deliveries 主写手给出的转送。
 * @param spokenCuts 可选：本人真正没说完时，按前缀裁切本人发言。
 */
export declare function validateDeliveries(scene: StageScene, beat: ActorBeat, deliveries: readonly StageDelivery[], spokenCuts?: readonly StageSpokenCutInput[]): {
    readonly ok: true;
    readonly perceptions: readonly ActorPerception[];
    readonly spokenCuts?: readonly StageSpokenCutInput[];
} | StageFailure;
/** 已选并实际用于转送的本人外显：话与动作分开，裁切只影响本人发言前缀。 */
export declare function outwardForDeliveries(beat: ActorBeat, deliveries: readonly StageDelivery[], spokenCuts?: readonly StageSpokenCutInput[]): readonly ActorOwnOutward[];
/** 同拍收到几段也只唤醒一次；显式名单不改变谁接触到了哪些内容。 */
export declare function stageWakeTargets(recipients: readonly string[], wake?: readonly string[]): string[];
/**
 * 开下一拍：只有转送过的人会带着新感知；其他人的反馈时机不变。
 * @param scene 当前场景。
 * @param perceptions 已校验的转送。
 * @param wake 下一拍要唤醒的人；省略时只唤醒收到转送的人。
 * @param now ISO 时间。
 * @param maxAwake 本场配置的每拍唤醒上限；默认 3，由调度器传入实际配置。
 */
export declare function advanceStageScene(scene: StageScene, perceptions: readonly ActorPerception[], wake: readonly string[] | undefined, now: string, maxAwake?: number, ownOutward?: readonly ActorOwnOutward[]): {
    readonly ok: true;
    readonly scene: StageScene;
} | StageFailure;
/**
 * 撤换当前拍：候选、选用和迟到的回执都作废；场景本身不能悄悄前进。
 * @param scene 当前场景。
 */
export declare function withdrawStageScene(scene: StageScene): StageScene;
/**
 * 回执是否还属于当前拍。晚到时用它与 epoch 比对，不把失效结果当沉默。
 * @param scene 当前场景。
 * @param beat 请求时的拍次。
 * @param epoch 请求时的纪元。
 */
export declare function acceptsStageReceipt(scene: StageScene, beat: number, epoch: number): boolean;
