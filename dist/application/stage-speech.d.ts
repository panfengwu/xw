/**
 * 0.2.38–0.2.39：试演场内的临时说听证据登记器。
 *
 * 只活在插件进程里；dispatch/select/next 不写正文工作记录。候选用
 * 程序核验过的现场身份和实际请求逐人关联，不靠正文、旁白或 next.ok。
 * 冻结稿时由主写手用 speechRef 选取关系、用 utteranceRef 覆盖个别项；
 * 真正的版本记录在成功试读时才提交。下一拍依赖只按已核请求与实收片段连接。
 */
import type { ActorPerception } from '../domain/actor-context.js';
import type { ActorCandidate, ActorDispatchStatus, StageScene } from '../domain/actor-stage.js';
import type { StageTrialSpeechRelation, StageTrialSpeechUtterance } from '../domain/stage-speech.js';
export interface StageSpeechRetentionOverrideInput {
    readonly utteranceRef: string;
    readonly relation: StageTrialSpeechRelation;
}
export interface StageSpeechRetentionInput {
    readonly speechRef: string;
    readonly relation: StageTrialSpeechRelation;
    readonly overrides?: readonly StageSpeechRetentionOverrideInput[];
}
export interface StageSpeechRequestFact {
    readonly actor: string;
    readonly status: ActorDispatchStatus;
    readonly requestVerified: boolean;
    readonly perceived: readonly {
        readonly channel: ActorPerception['channel'];
        readonly fragment: string;
        readonly recognizedFrom?: string;
        readonly sourceId?: string;
    }[];
    /** 本次实际回包中该人物的候选身份；仅内部核对，不下发演员。 */
    readonly candidateId?: string;
}
export interface StageSpeechScope {
    readonly workspaceKey: string;
    readonly sessionId: string;
    readonly projectId: string;
    readonly branchId: string;
    readonly continuationId: string;
    readonly predecessor: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
}
export interface StageSpeechSelectInput {
    readonly ref?: string;
    readonly scene: StageScene;
    readonly beat: number;
    readonly epoch: number;
    readonly selected: readonly ActorCandidate[];
    readonly verifiedCandidateIds: ReadonlySet<string>;
}
export interface StageSpeechNextTarget {
    readonly sceneId: string;
    readonly beat: number;
    readonly epoch: number;
}
export interface StageSpeechNextInput {
    readonly ref: string;
    readonly spokenCuts: readonly {
        readonly fromCandidateId: string;
        readonly spoken: string;
    }[];
    readonly perceptions: readonly ActorPerception[];
    readonly requests: readonly StageSpeechRequestFact[];
    readonly next: StageSpeechNextTarget;
}
export interface StageSpeechSelectionItem {
    readonly utteranceRef: string;
    readonly speaker: string;
}
export interface StageSpeechSelection {
    readonly ref: string;
    readonly items: readonly StageSpeechSelectionItem[];
}
export interface StageSpeechResolvedItem {
    readonly utteranceRef: string;
    readonly candidateId: string;
    readonly speaker: string;
    readonly utterance: StageTrialSpeechUtterance;
}
export interface StageSpeechEvidenceResolution {
    readonly ref: string;
    readonly sceneId: string;
    readonly beat: number;
    readonly epoch: number;
    readonly items: readonly StageSpeechResolvedItem[];
}
export interface StageSpeechDependencySelection {
    readonly ref: string;
    readonly items: readonly {
        readonly utteranceRef: string;
        readonly relation: StageTrialSpeechRelation;
    }[];
}
export interface StageSpeechDependencyConflict {
    readonly upstreamRef: string;
    readonly upstreamUtteranceRef: string;
    readonly upstreamRelation: StageTrialSpeechRelation;
    readonly downstreamRef: string;
    readonly downstreamUtteranceRef: string;
}
/** 只把已登记、已核验、仍有效的一场说听留在内存。 */
export declare class StageSpeechEvidence {
    private readonly options;
    private readonly groups;
    private readonly usedItemRefs;
    private fallbackSeq;
    private itemFallbackSeq;
    constructor(options: {
        readonly nextRef: () => string;
    });
    private ref;
    /** 项引用独立 `utt-` 前缀；从同一生成器取随机段，不复用组号，也不重发已失效项。 */
    private itemRef;
    private selectionOf;
    private static scopeOf;
    private static sameScope;
    /**
     * 选用结果确定后登记本拍；重选会更新同一拍，只保留最终有效且已核验的 speak。
     * 未登记首章、propose/act/silent、未核验来源和异常来源都不进入。
     */
    select(input: StageSpeechSelectInput): StageSpeechSelection | undefined;
    /**
     * next 已通过校验、有效转送开始前立即封住上一拍的旧快照；并发冻结不得
     * 读到裁切前全句。next 成功或失败回滚后由调用方结束该状态。
     */
    beginNext(ref: string): boolean;
    /** 本次 next 失败且原场景恢复；旧选用和旧引用重新可用。 */
    abortNext(ref: string): void;
    /**
     * 下一拍成功后才更新上一拍：本人上限取有效 spokenCuts；听者逐个对本次
     * 已核验且确实包含该片段的实际请求。未唤醒、缺料、请求未核、失败或
     * 不确定都只留缺失/未定，不伪造成实听。
     */
    next(input: StageSpeechNextInput): StageSpeechSelection | undefined;
    /** 冻结时按当前工作区/会话/任务/接点/前章核验，只回传最少字段。 */
    resolve(ref: string, scope: StageSpeechScope): StageSpeechEvidenceResolution | undefined;
    /**
     * 只查本稿已提交取舍之间“上一拍直接听闻 -> 下一拍实际回包并被选为 speak”的相邻输入边。
     * 不验证人物动机；不在本稿的一侧不参与，也不追未提交的更长链。
     */
    findDependencyConflicts(selection: readonly StageSpeechDependencySelection[], scope: StageSpeechScope): readonly StageSpeechDependencyConflict[];
    /** 重选为不含 speak 或最终未选时，旧引用随旧选用一起失效。 */
    drop(ref: string): void;
    /** 撤场、接点失效、卸载或失败拍作废时清掉该场所有待核引用；按完整场身份防串场。 */
    invalidateScene(scene: StageScene): void;
    dispose(): void;
}
