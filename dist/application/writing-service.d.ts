import type { StageActionEvidence } from './stage-action-evidence.js';
import type { StageSpeechEvidence, StageSpeechRetentionInput } from './stage-speech.js';
import type { ActionRetentionPick } from './trial-action-retention.js';
import type { StageTrialActorSpeechMaterial, StageTrialSpeechRead } from '../domain/stage-speech.js';
import type { CardActionAuthorization, AdoptionRecord, PreviewPlan, PreviewRecord, ReviewFinding, StageTrialPreviewSource } from '../domain/continuation.js';
import type { RelationshipChangeProposal } from '../domain/relationships.js';
import type { StageHandoffFact, StageHandoffHeard } from '../domain/stage-handoff.js';
import type { StageTrialBindRecord } from '../domain/stage-trial-bind.js';
import type { StageTrialSceneSnapshot } from './trial-scene-snapshot.js';
import type { RelationshipAspect, RelationshipTargetKnowledge } from '../domain/relationships.js';
import type { KnowledgeChangeProposal } from '../domain/knowledge.js';
import type { StageScene } from '../domain/actor-stage.js';
import type { KnowledgeAcquisition, KnowledgeBelief, KnowledgeMemory } from '../domain/knowledge.js';
import type { StateChangeProposal } from '../domain/project.js';
import type { StoryPromiseKind, StoryPromiseStatus, StorySubjectKind, StoryUsable } from '../domain/story-records.js';
import type { SegmentPart } from '../domain/segment-composition.js';
import type { AuthorAuthorityPort, CallContext, ClockPort, HasherPort, IdPort } from './ports.js';
/** 单份草稿的上限，避免把明显的误操作整篇冻结进会话日志。 */
export declare const MAX_DRAFT_CHARS = 400000;
/** 统一失败形状。 */
export interface Failure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
    readonly [key: string]: unknown;
}
interface StageTrialLegacyPriorHeardCheck {
    readonly representable: boolean;
    readonly unrepresentable: readonly StageTrialLegacyPriorHeardLimitation[];
    readonly memoryCollision: 'not_evaluated';
}
/** 三类操作的输入。 */
export interface ProjectInput {
    readonly projectDir?: string;
}
export interface ContinuationInput extends ProjectInput {
    readonly continuationId: string;
}
export interface DraftInput extends ContinuationInput {
    readonly draftId: string;
}
export interface DraftFreezeInput extends ContinuationInput {
    readonly text: string;
    /** 仅 stage 试读：主写手引用本场有据发言并选择本版关系；不能自填说听内容。 */
    readonly speechRetentions?: readonly StageSpeechRetentionInput[];
}
/** 精确版本的内部读取输入；不暴露成模型工具。 */
export interface StageTrialSpeechReadInput extends ContinuationInput {
    readonly versionId: string;
}
/** 精确版本的内部读取结果；可从持久化工作记录复验。 */
export type StageTrialSpeechReadResult = ({
    readonly ok: true;
    readonly readOnly: true;
} & StageTrialSpeechRead) | Failure;
/** 绑定版按人提取说听的内部只读输入；不是模型工具。 */
export interface StageTrialActorSpeechInput extends ProjectInput {
    readonly trialTaskId: string;
    readonly actor: string;
}
export type StageTrialLegacyPriorHeardLimitation = 'unidentified_source' | 'duplicate_occurrence' | 'self_source';
/** 绑定版按人只读结果：个人内容与检查状态分开，检查状态不进入演员输入。 */
export type StageTrialActorSpeechReadResult = ({
    readonly ok: true;
    readonly action: 'read-trial-actor-speech';
    readonly readOnly: true;
    readonly trialTaskId: string;
    readonly actor: string;
    readonly experiencesReady: false;
    /** 040b 绑定只固定版本和原文，没有固定说听；本步也不改绑定格式。 */
    readonly speechPinnedAtBind: false;
    readonly speechStatus: StageTrialSpeechRead['status'];
    readonly speechPartial: boolean;
    readonly speechReason?: NonNullable<StageTrialSpeechRead['reason']>;
    readonly said: StageTrialActorSpeechMaterial['said'];
    readonly heard: StageTrialActorSpeechMaterial['heard'];
    readonly checks: {
        readonly legacyPriorHeard: StageTrialLegacyPriorHeardCheck;
    };
}) | Failure;
/** 绑定版按人读取动作/所见的内部只读输入；不是模型工具。 */
export interface StageTrialActorActionsInput extends ProjectInput {
    readonly trialTaskId: string;
    readonly actor: string;
}
/** 绑定版按人读取动作/所见的成功结果：只给本人保留的动作全文与本人实际看见的片段。 */
export type StageTrialActorActionsReadResult = {
    readonly ok: true;
    readonly action: 'read-trial-actor-actions';
    readonly readOnly: true;
    readonly trialTaskId: string;
    readonly actor: string;
    readonly experiencesReady: false;
    readonly actionsPinnedAtBind: false;
    readonly actionStatus: 'unknown' | 'recorded';
    readonly did: readonly {
        readonly text: string;
    }[];
    readonly saw: readonly {
        readonly fragment: string;
        readonly recognizedFrom?: string;
    }[];
} | Failure;
export interface ReviewInput extends DraftInput {
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    /** 仅 stage 试读：可选的一段唯一连续原文；普通/正式模式出现此键也明确拒绝。 */
    readonly trialInflight?: string;
    /** 仅 stage 试读同稿审核：显式选择本版保留的动作与已核所见；普通/正式模式出现此键也明确拒绝。 */
    readonly actionRetentions?: readonly ActionRetentionPick[];
}
export interface PreviewInput extends DraftInput {
    /** 正式卡片采用：预览时冻结实际章名与故事记录变更。 */
    readonly chapterTitle?: string;
    /** 仅宿主适配器内部使用：stage 只试读要求同版审核 verdict=pass 且无 blocking。工具 schema 不暴露。 */
    readonly requirePassingReview?: boolean;
    readonly stateChanges?: readonly StateChangeProposal[];
    readonly knowledgeChanges?: readonly KnowledgeChangeProposal[];
    readonly relationshipChanges?: readonly RelationshipChangeProposal[];
}
export interface AdoptInput extends DraftInput {
    readonly chapterTitle: string;
    readonly stateChanges?: readonly StateChangeProposal[];
    readonly knowledgeChanges?: readonly KnowledgeChangeProposal[];
    readonly relationshipChanges?: readonly RelationshipChangeProposal[];
    /**
     * 作者在卡片上的真实点击证据（由 Host 鉴权用户动作带回）。
     * 提供后跳过问答渠道，但仍要求试稿回执、版本、审核与前章全部一致。
     */
    readonly cardAuthorization?: CardActionAuthorization;
}
export type SegmentInput = ContinuationInput & ({
    readonly action: 'read';
    readonly segmentId?: string;
    readonly refreshHabits?: boolean;
} | {
    readonly action: 'save';
    readonly expectedRevision: number;
    readonly readToken: string;
    readonly segmentId?: string;
    readonly text: string;
} | {
    readonly action: 'recheck';
    readonly expectedRevision: number;
    readonly readToken: string;
    readonly segmentId: string;
    readonly reason: string;
} | {
    readonly action: 'assemble';
    readonly expectedRevision: number;
});
/** In-memory evidence that the host supplied the exact text to this session at this revision.
 * It is not author authorization. On restart the writer reads the persisted text again. */
export declare class SegmentReadGrants {
    private readonly nonce;
    private readonly grants;
    private readonly guided;
    constructor(nonce: () => string);
    issue(scope: string, revision: number, segmentId: string | null, { localRecheck, refresh }: {
        localRecheck: boolean;
        refresh: boolean;
    }): {
        readToken: string;
        includeHabits: boolean;
    };
    matches(token: string, scope: string, revision: number, segmentId: string | null): boolean;
    consume(token: string): void;
}
export type SegmentResult = Failure | ({
    readonly ok: true;
    readonly continuationId: string;
    readonly revision: number;
} & ({
    readonly action: 'read';
    readonly part: SegmentPart | null;
    readonly preceding: SegmentPart | null;
    readonly parts: readonly Omit<SegmentPart, 'text'>[];
    readonly pending: readonly string[];
    readonly readToken: string;
    readonly includeHabits: boolean;
    readonly currentDraftId?: string;
} | {
    readonly action: 'save' | 'recheck';
    readonly segmentId: string;
    readonly pending: readonly string[];
    readonly hidesPreview: boolean;
} | {
    readonly action: 'assemble';
    readonly draftId: string;
    readonly textSha256: string;
    readonly text: string;
    readonly reused: boolean;
}));
/** 支线摘要。 */
export interface BranchSummary {
    readonly id: string;
    readonly title: string;
    readonly dir: string;
    readonly chapterCount: number;
    readonly tip?: {
        readonly chapterId: string;
        readonly chapterTitle: string;
        readonly order: number;
        readonly revisionId: string;
        readonly file: string;
    };
}
/** 续写任务摘要。 */
export interface ContinuationSummary {
    readonly continuationId: string;
    readonly projectId: string;
    readonly branchId: string;
    readonly branchTitle: string;
    readonly predecessor: {
        readonly chapterId: string;
        readonly title: string;
        readonly order: number;
        readonly revisionId: string;
        readonly file: string;
        readonly textSha256: string;
    };
    readonly createdAt: string;
    readonly status: 'open' | 'suspended' | 'adopted';
    readonly suspended?: {
        readonly code: string;
        readonly message: string;
        readonly at: string;
    };
}
/** 草稿摘要（不含正文）。 */
export interface DraftSummary {
    readonly draftId: string;
    readonly version: number;
    readonly textSha256: string;
    readonly charCount: number;
    readonly frozenAt: string;
    readonly review?: {
        readonly reviewId: string;
        readonly verdict: 'pass' | 'blocked';
    };
}
/** 审核摘要（含问题列表）。 */
export interface ReviewSummary {
    readonly reviewId: string;
    readonly draftId: string;
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    readonly reviewedAt: string;
}
/** 试稿回执摘要。 */
export interface PreviewSummary {
    readonly previewId: string;
    readonly draftId: string;
    readonly reviewId: string;
    readonly deliveredAt: string;
}
/** 采用摘要。 */
export interface AdoptionSummary {
    readonly adoptionId: string;
    readonly chapterId: string;
    readonly chapterOrder: number;
    readonly chapterTitle: string;
    readonly chapterFile: string;
    readonly chapterRevisionId: string;
    readonly adoptedAt: string;
}
/** 项目状态结果。 */
export type ProjectStatusResult = {
    readonly ok: true;
    readonly kind: 'project';
    readonly projectDir: string;
    readonly projectId: string;
    readonly title: string;
    readonly indexPath: string;
    readonly branches: readonly BranchSummary[];
    readonly chapterCount: number;
    readonly storyStateCount: number;
    readonly storyRecordCount: number;
    readonly holdingCount: number;
    readonly openPromiseCount: number;
    readonly knowledgeRecordCount: number;
    readonly knowledgeCount: number;
    readonly relationshipRecordCount: number;
    readonly relationshipCount: number;
    readonly continuations: readonly ContinuationSummary[];
} | Failure;
/** 续写任务状态结果。 */
export type ContinuationStatusResult = {
    readonly ok: true;
    readonly kind: 'continuation';
    readonly projectDir: string;
    readonly continuation: ContinuationSummary;
    readonly drafts: readonly DraftSummary[];
    readonly reviews: readonly ReviewSummary[];
    readonly previews: readonly PreviewSummary[];
    readonly adoption?: AdoptionSummary;
    readonly predecessorStatus: 'valid' | 'invalidated' | 'unreadable';
    readonly predecessorMessage?: string;
} | Failure;
/** 状态查询结果。 */
export type StatusResult = ProjectStatusResult | ContinuationStatusResult;
/** 项目初始化结果。 */
export type InitResult = {
    readonly ok: true;
    readonly projectDir: string;
    readonly projectId: string;
    readonly title: string;
    readonly indexPath: string;
    readonly branches: readonly BranchSummary[];
    readonly chapterCount: number;
} | Failure;
/** 前章解析结果。 */
export type BeginResult = {
    readonly ok: true;
    readonly continuationId: string;
    readonly projectDir: string;
    readonly project: {
        readonly projectId: string;
        readonly title: string;
    };
    readonly branch: {
        readonly id: string;
        readonly title: string;
    };
    readonly predecessor: {
        readonly chapterId: string;
        readonly title: string;
        readonly order: number;
        readonly revisionId: string;
        readonly textSha256: string;
        readonly file: string;
        readonly charCount: number;
        readonly text: string;
    };
    readonly chosenBy: 'unique' | 'author' | 'requested';
    readonly storyRecords: {
        readonly holdingCount: number;
        readonly promiseCount: number;
        readonly openPromiseCount: number;
        readonly oldestOpenPromise?: {
            readonly promiseId: string;
            readonly promiseKind: 'promise' | 'assignment';
            readonly promisor: string;
            readonly promisee: string;
            readonly content: string;
            readonly sinceChapterOrder: number;
            readonly openForChapters: number;
        };
        readonly guidance: string;
    };
    readonly knowledge: {
        readonly count: number;
        readonly holders: number;
        readonly guidance: string;
    };
    /** 仅 stageTrialOnly 且作者放了有效旧任务交接时出现；只作上场依据。 */
    readonly stageHandoff?: {
        readonly note: string;
        readonly facts: readonly StageHandoffFact[];
    };
    readonly guidance: string;
} | Failure;
/** 冻结草稿结果。 */
export type FreezeResult = {
    readonly ok: true;
    readonly continuationId: string;
    readonly draftId: string;
    readonly version: number;
    readonly textSha256: string;
    readonly charCount: number;
    readonly predecessorStillValid: true;
} | Failure;
/** 读回冻结草稿结果。 */
export type ReadDraftResult = {
    readonly ok: true;
    readonly continuationId: string;
    readonly draftId: string;
    readonly version: number;
    readonly textSha256: string;
    readonly charCount: number;
    readonly text: string;
} | Failure;
/** 审核提交结果。 */
export type ReviewResult = {
    readonly ok: true;
    readonly continuationId: string;
    readonly reviewId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
} | Failure;
/** 试稿交付结果。 */
export type PreviewResult = {
    readonly ok: true;
    readonly continuationId: string;
    readonly previewId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly reviewId: string;
    readonly reviewVerdict: 'pass' | 'blocked';
    readonly reviewSummary: string;
    readonly findings: readonly ReviewFinding[];
    readonly charCount: number;
    readonly text: string;
    /** 正式卡片采用计划（调用 preview 时传入 chapterTitle 才存在）。 */
    readonly plan?: PreviewPlan;
    readonly formalStateWritten: false;
} | Failure;
/**
 * 试读来源只读预检结果：只交回精确的冻结原文与来源引用，
 * 明确区分“正文可读”和本轮尚未具备的逐人经历。
 */
export type TrialPreviewSourceResult = {
    readonly ok: true;
    readonly action: 'select-trial-preview-source';
    readonly readOnly: true;
    readonly projectTitle: string;
    readonly projectDir: string;
    readonly branchTitle: string;
    readonly predecessorTitle: string;
    readonly predecessorOrder: number;
    readonly source: StageTrialPreviewSource;
    readonly label: string;
    readonly text: string;
    readonly textSha256: string;
    readonly charCount: number;
    readonly textReadable: true;
    readonly experiencesReady: false;
    readonly experiencesStatus: 'not_implemented';
    readonly experiencesNote: string;
    readonly newContinuationCreated: false;
    readonly newPreviewCreated: false;
    readonly formalStateWritten: false;
    readonly note: string;
} | Failure;
interface StageTrialBindView {
    readonly trialTaskId: string;
    readonly bindingFile: string;
    readonly projectTitle: string;
    readonly projectDir: string;
    readonly branchTitle: string;
    readonly predecessorTitle: string;
    readonly predecessorOrder: number;
    readonly source: StageTrialPreviewSource;
    readonly card: StageTrialBindRecord['card'];
    readonly text: string;
    readonly textSha256: string;
    readonly charCount: number;
    readonly textReadable: true;
    readonly experiencesReady: false;
    readonly experiencesStatus: 'not_implemented';
    readonly experiencesNote: string;
    readonly newDraftCreated: false;
    readonly newPreviewCreated: false;
    readonly newNormalContinuationCreated: false;
    readonly formalStateWritten: false;
    readonly sourceWritten: false;
    readonly note: string;
}
/** 独立试读绑定结果：一次成功只产生一份绑定任务，不产生普通续写任务或新稿。 */
export type StageTrialBindResult = ({
    readonly ok: true;
    readonly action: 'bind-trial-preview-source';
    readonly newTrialTaskCreated: boolean;
    readonly replayed: boolean;
} & StageTrialBindView) | Failure;
/** 按新试读任务号冷读：只读，重新核对绑定、来源和原文快照。 */
export type StageTrialBindReadResult = ({
    readonly ok: true;
    readonly action: 'read-trial-bind-source';
    readonly readOnly: true;
} & StageTrialBindView) | Failure;
/** 正式采用结果。 */
export type AdoptResult = {
    readonly ok: true;
    readonly continuationId: string;
    readonly adoptionId: string;
    readonly projectDir: string;
    readonly chapter: {
        readonly chapterId: string;
        readonly order: number;
        readonly title: string;
        readonly file: string;
        readonly revisionId: string;
    };
    readonly storyStateKeys: readonly string[];
    readonly storyRecordIds?: readonly string[];
    readonly knowledgeRecordIds?: readonly string[];
    readonly relationshipRecordIds?: readonly string[];
    readonly formalCommit: 'chapter_file+index';
    readonly workRecordWarning?: string;
} | Failure;
/** 故事记录查询范围：本场、久悬未了、历史、全部。 */
export type StoryQueryScope = 'scene' | 'pending' | 'history' | 'all';
/** 故事记录查询输入；只读，不改正式状态。 */
export interface StoryQueryInput extends ProjectInput {
    /** 提供后只查这条支线、这个前章及更早章节；不提供则查整个作品。 */
    readonly continuationId?: string;
    readonly scope?: StoryQueryScope;
    /** 人物：持有人、归属人、承诺人、被承诺人、实际做成的人。 */
    readonly people?: readonly string[];
    /** 物件/能力/身份/权限：主体、条件、现状。 */
    readonly things?: readonly string[];
    /** 事情：承诺/待办内容、现状说明。 */
    readonly matters?: readonly string[];
    /** 精确取某条记录（含历史事件 id 或 promiseId）。 */
    readonly recordId?: string;
    /** 是否带完整历史事件；history 范围默认带。 */
    readonly includeHistory?: boolean;
    /** 每类故事记录最多返回多少条；默认 30，最多 100。 */
    readonly limit?: number;
}
/** 本次查询实际核过的来源状态。 */
export type StorySourceStatus = 'verified' | 'unverified' | 'chapter_missing' | 'file_unreadable' | 'file_changed' | 'quote_missing';
/** 带章节信息与来源核对结果的依据视图。 */
export interface StoryBasisView {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly quote: string;
    readonly chapterTitle?: string;
    readonly chapterOrder?: number;
    readonly branchId?: string;
    /** 依据版本与当前索引登记是否一致；不一致时不能静默当现值。 */
    readonly revisionMatches: boolean;
    /** 本次查询对命中记录的来源文件/原句核对结果。 */
    readonly sourceStatus: StorySourceStatus;
    readonly sourceMessage?: string;
    /** 来源未核实、正文已改、原句找不到或版本不符时为 true。 */
    readonly stale: boolean;
}
export interface StoryFieldView<T> {
    readonly value: T;
    readonly recordId: string;
    readonly basis: StoryBasisView;
}
export interface StoryHoldingEventView {
    readonly recordId: string;
    readonly kind: 'holding';
    readonly changes: {
        readonly owner?: string;
        readonly holder?: string;
        readonly usable?: StoryUsable;
        readonly condition?: string;
        readonly state: string;
    };
    readonly basis: StoryBasisView;
    readonly previousRecordId?: string;
}
export interface StoryPromiseEventView {
    readonly recordId: string;
    readonly kind: 'promise';
    readonly promiseId: string;
    readonly promiseKind: StoryPromiseKind;
    readonly promisor: string;
    readonly promisee: string;
    readonly content: string;
    readonly terms?: string;
    readonly status: StoryPromiseStatus;
    readonly note?: string;
    readonly doneBy?: string;
    readonly basis: StoryBasisView;
    readonly previousRecordId?: string;
}
export interface StoryHoldingView {
    readonly holdingId: string;
    readonly recordId: string;
    readonly subject: string;
    readonly subjectKind: StorySubjectKind;
    readonly owner?: StoryFieldView<string>;
    readonly holder?: StoryFieldView<string>;
    readonly usable?: StoryFieldView<StoryUsable>;
    readonly condition?: StoryFieldView<string>;
    readonly state: StoryFieldView<string>;
    readonly latest: StoryBasisView;
    readonly stale: boolean;
    readonly historyCount: number;
    readonly history?: readonly StoryHoldingEventView[];
}
export interface StoryPromiseView {
    readonly recordId: string;
    readonly promiseId: string;
    readonly promiseKind: StoryPromiseKind;
    readonly promisor: string;
    readonly promisee: string;
    readonly content: string;
    readonly terms?: string;
    readonly status: StoryPromiseStatus;
    /** 索引里的结清状态是否已有可核来源；失效时显示“结清待核”，不自动改回 open。 */
    readonly statusReview: 'verified' | 'needs_review';
    readonly since: StoryBasisView;
    readonly statusSince: StoryBasisView;
    readonly note?: string;
    readonly doneBy?: string;
    /** 前章序号减去承诺留下时的章节序号；不可比较时省略。 */
    readonly openForChapters?: number;
    readonly stale: boolean;
    readonly historyCount: number;
    readonly history?: readonly StoryPromiseEventView[];
}
export interface StoryContinuationView {
    readonly continuationId: string;
    readonly branchId: string;
    readonly branchTitle: string;
    readonly predecessor: {
        readonly chapterId: string;
        readonly title: string;
        readonly order: number;
        readonly revisionId: string;
    };
    readonly predecessorStatus: 'valid' | 'invalidated' | 'unreadable';
}
/** 故事记录查询结果。 */
export type StoryQueryResult = {
    readonly ok: true;
    readonly kind: 'story-records';
    readonly projectDir: string;
    readonly scope: StoryQueryScope;
    readonly continuation?: StoryContinuationView;
    readonly holdings: readonly StoryHoldingView[];
    readonly promises: readonly StoryPromiseView[];
    readonly counts: {
        readonly visibleRecords: number;
        readonly holdings: number;
        readonly promises: number;
        readonly openPromises: number;
        /** 索引记为已结清、但结清依据本次核不上来的承诺数。 */
        readonly promisesNeedingReview: number;
        readonly stale: number;
    };
    readonly truncated: boolean;
    readonly guidance: string;
} | Failure;
/** 人物所知查询视角：主写手核证，或只给某个角色的安全视图。 */
export type KnowledgeQueryView = 'writer' | 'character';
/** 人物所知查询输入。 */
export interface KnowledgeQueryInput extends ProjectInput {
    /** 角色视图必须给出；用它把查询限定到这条支线和前章及更早。 */
    readonly continuationId?: string;
    readonly view?: KnowledgeQueryView;
    /** 角色视图必须给出；主写手视图可选作过滤。 */
    readonly holder?: string;
    /** 主写手视图可按人物/来源过滤。 */
    readonly people?: readonly string[];
    /** 按内容、来源或话题过滤。 */
    readonly matters?: readonly string[];
    readonly topics?: readonly string[];
    /** 精确取某条认知（knowledgeId 或事件 recordId）。 */
    readonly recordId?: string;
    /** 主写手视图是否带历史事件；角色视图不带历史。 */
    readonly includeHistory?: boolean;
    readonly limit?: number;
}
/** 仅 stage 只试读演员内部选材：不向工具 schema 暴露，普通查询不受影响。 */
export interface ActorKnowledgeQueryInput extends ProjectInput {
    readonly continuationId: string;
    readonly holder: string;
}
/** 仅 stage 演员内部结果：额外带上一接点近况，普通查询结果类型不变。 */
export type ActorKnowledgeQueryResult = KnowledgeQueryResult & {
    readonly atCut?: readonly string[];
};
export interface KnowledgeBasisView {
    readonly chapterId: string;
    readonly chapterTitle?: string;
    readonly chapterOrder?: number;
    readonly revisionId: string;
    readonly revisionMatches: boolean;
    /** 只核对本章：版本一致且原句还在才是 verified；角色视图只显示状态，不显示原句。 */
    readonly sourceStatus: 'verified' | 'file_changed' | 'file_unreadable' | 'chapter_missing' | 'quote_missing';
    readonly stale: boolean;
}
/** 人物所知条目；主写手视图带完整依据原句，角色视图不带。 */
export interface KnowledgeView {
    readonly knowledgeId: string;
    readonly holder: string;
    /** 角色视图遇到缺感知片段、来源待核或已忘记时不返回内容。 */
    readonly content?: string;
    readonly acquisition?: KnowledgeAcquisition;
    readonly belief?: KnowledgeBelief;
    readonly memory?: KnowledgeMemory;
    /** 角色实际感知到的那一小段；角色视图只返回这一份。 */
    readonly perceivedText?: string;
    readonly source?: string;
    readonly topics?: readonly string[];
    /** 获知依据：最初的获知事件，不被后来的信念/记忆更新替代。 */
    readonly acquiredAt: KnowledgeBasisView;
    /** 后来的信念/记忆更新依据；与 acquiredAt 分开核对。 */
    readonly updatedAt?: KnowledgeBasisView;
    /** 角色视图没有可安全交付的内容时的原因；主写手视图不设置。 */
    readonly withheld?: 'missing_perceived_text' | 'source_unverified' | 'forgotten';
    readonly note?: string;
    /** 仅主写手视图：完整获知依据原句。 */
    readonly basisQuote?: string;
    /** 仅主写手视图：同一认知的历史事件。 */
    readonly history?: readonly {
        readonly recordId: string;
        readonly content: string;
        readonly acquisition: KnowledgeAcquisition;
        readonly belief: KnowledgeBelief;
        readonly memory: KnowledgeMemory;
        readonly perceivedText?: string;
        readonly source?: string;
        readonly topics: readonly string[];
        readonly basisQuote: string;
        readonly chapterId: string;
        readonly chapterTitle?: string;
        readonly chapterOrder?: number;
        readonly previousRecordId?: string;
    }[];
}
/** 人物所知查询结果。 */
export type KnowledgeQueryResult = {
    readonly ok: true;
    readonly kind: 'character-knowledge';
    readonly projectDir: string;
    readonly view: KnowledgeQueryView;
    readonly holder?: string;
    readonly continuation?: StoryContinuationView;
    readonly knowledge: readonly KnowledgeView[];
    readonly counts: {
        readonly visibleRecords: number;
        readonly knowledge: number;
        readonly holders: number;
        readonly withheld: number;
    };
    readonly truncated: boolean;
    /** 查不到只代表没找到依据，不代表人物一定不知道。 */
    readonly note: string;
} | Failure;
/** 关系查询视角：主写手核证，或角色只看自己这一侧。 */
export type RelationshipQueryView = 'writer' | 'character';
export interface RelationshipQueryInput extends ProjectInput {
    /** 角色视图必须给出，限定本场支线和时点。 */
    readonly continuationId?: string;
    readonly view?: RelationshipQueryView;
    /** 主写手可按方向过滤；角色视图这里是“查询谁”。 */
    readonly holder?: string;
    readonly target?: string;
    readonly aspect?: RelationshipAspect;
    readonly recordId?: string;
    readonly includeHistory?: boolean;
    readonly limit?: number;
}
export interface RelationshipBasisView {
    readonly chapterId: string;
    readonly chapterTitle?: string;
    readonly chapterOrder?: number;
    readonly revisionId: string;
    readonly revisionMatches: boolean;
    readonly sourceStatus: 'verified' | 'file_changed' | 'file_unreadable' | 'chapter_missing' | 'quote_missing';
    readonly stale: boolean;
}
/** 主写手视图：完整方向、原因、谁知道和原句。 */
export interface RelationshipWriterView {
    readonly relationshipId: string;
    readonly holder: string;
    readonly target: string;
    readonly aspect: RelationshipAspect;
    readonly change: string;
    readonly cause: string;
    readonly causeChapterId?: string;
    readonly knownByTarget: RelationshipTargetKnowledge;
    readonly targetKnown?: string;
    readonly targetPerception?: string;
    readonly changedAt: RelationshipBasisView;
    readonly awarenessAt?: RelationshipBasisView;
    /** 目标角色是否能看到这条；主写手能看到隐藏原因。 */
    readonly targetView: 'visible' | 'hidden';
    readonly targetHiddenReason?: 'target_does_not_know' | 'target_awareness_unknown' | 'awareness_source_stale' | 'target_known_missing' | 'target_perception_missing';
    readonly basisQuote: string;
    readonly history?: readonly {
        readonly recordId: string;
        readonly change: string;
        readonly cause: string;
        readonly knownByTarget: RelationshipTargetKnowledge;
        readonly targetKnown?: string;
        readonly targetPerception?: string;
        readonly basisQuote: string;
        readonly chapterId: string;
        readonly chapterTitle?: string;
        readonly chapterOrder?: number;
        readonly previousRecordId?: string;
    }[];
}
/** 角色视图：自己的态度完整，别人对自己的态度只给本人确实知道的那部分。 */
export interface RelationshipCharacterView {
    readonly relationshipId: string;
    readonly viewer: string;
    readonly direction: 'self' | 'incoming';
    readonly holder: string;
    readonly target: string;
    /** 仅 direction=self：目标角色不拿关系标签。 */
    readonly aspect?: RelationshipAspect;
    /** direction=self：自己的变化是什么。 */
    readonly change?: string;
    /** direction=self：自己知道的原因，不向外证明。 */
    readonly cause?: string;
    /** direction=incoming：只给有原句依据的实际感知片段；不发 targetKnown、aspect 或原因。 */
    readonly perception?: string;
}
export type RelationshipQueryResult = {
    readonly ok: true;
    readonly kind: 'relationships';
    readonly projectDir: string;
    readonly view: RelationshipQueryView;
    readonly holder?: string;
    readonly continuation?: StoryContinuationView;
    readonly relationships: readonly (RelationshipWriterView | RelationshipCharacterView)[];
    readonly counts: {
        readonly visible: number;
        readonly directions: number;
        /** 仅主写手视图：目标角色看不到的条数。 */
        readonly hiddenFromTarget?: number;
    };
    readonly truncated: boolean;
    readonly note: string;
} | Failure;
/** 剧情线回查输入：查询词只取相关正文，不创建正式线记录。 */
export interface PlotlineQueryInput extends ProjectInput {
    /** 给定时只查这条支线、这个前章及更早；不给则查全部已登记章节。 */
    readonly continuationId?: string;
    /** 限定一条支线；跨支线分页时必须给 branchId 或 continuationId。 */
    readonly branchId?: string;
    readonly matters?: readonly string[];
    readonly things?: readonly string[];
    readonly people?: readonly string[];
    /** 本次最多扫描多少章；与返回条数 limit 分开。 */
    readonly scanLimit?: number;
    /** 分批往前查：只扫描 order 小于它的章节。 */
    readonly beforeOrder?: number;
    readonly limit?: number;
}
export interface PlotlineHit {
    readonly chapterId: string;
    readonly chapterTitle: string;
    readonly chapterOrder: number;
    readonly quote: string;
    readonly matchedTerms: readonly string[];
}
export type PlotlineQueryResult = {
    readonly ok: true;
    readonly kind: 'plotline-recall';
    readonly projectDir: string;
    readonly view: 'writer';
    readonly terms: readonly string[];
    readonly continuation?: StoryContinuationView;
    /** 按章节顺序排列的命中段落；最多保留最近的 limit 条。 */
    readonly hits: readonly PlotlineHit[];
    /** 本次检索范围内最后命中的段落；不是剧情进度。 */
    readonly lastHit?: PlotlineHit;
    readonly scan: {
        readonly chaptersInScope: number;
        readonly branchScoped: boolean;
        readonly chaptersScanned: number;
        readonly complete: boolean;
        readonly oldestScannedOrder?: number;
        readonly nextBeforeOrder?: number;
    };
    readonly counts: {
        readonly matches: number;
        readonly returned: number;
        readonly unreadableChapters: number;
        readonly changedChapters: number;
    };
    readonly truncated: boolean;
    readonly note: string;
} | Failure;
/** 按已核验的续写接点给主写手取一位人物的一小份长期资料。 */
export interface CharacterProfileQueryInput extends ContinuationInput {
    readonly person: string;
    readonly topic: string;
    readonly counterpart?: string;
}
interface CharacterProfileNoteIdentity {
    readonly noteId: string;
    readonly chapterId: string;
    readonly chapterOrder: number;
}
/** 一条作者观察的只读视图；待核时只给位置和原因，不给观察或引文。 */
export type CharacterProfileNoteView = CharacterProfileNoteIdentity & ({
    readonly status: 'verified';
    readonly observation: string;
    readonly basis: StoryBasisView;
    readonly counterpart?: string;
} | {
    readonly status: 'needs_review';
    readonly reason: StorySourceStatus;
});
export type CharacterProfileQueryResult = {
    readonly ok: true;
    readonly kind: 'character-profile';
    readonly view: 'writer';
    readonly projectDir: string;
    readonly continuationId: string;
    readonly branchId: string;
    readonly throughOrder: number;
    readonly topic: string;
    readonly counterpart?: string;
    readonly source: 'author-profiles' | 'not_configured';
    readonly person?: {
        readonly id: string;
        readonly name: string;
    };
    readonly entries: readonly CharacterProfileNoteView[];
    readonly moreMatching: boolean;
    readonly note: string;
} | Failure;
/** 显式台账的只读查询：一个索引版本支线和一个时点，不按人名猜情节线。 */
export interface PlotlineLedgerQueryInput extends ProjectInput {
    readonly continuationId?: string;
    readonly branchId?: string;
    readonly throughOrder?: number;
    readonly lineId?: string;
}
interface PlotlineLedgerRowIdentity {
    readonly lineId: string;
    readonly title: string;
    readonly chapterId: string;
    readonly chapterOrder: number;
}
/** 一条台账故事线的只读视图；待核不退回旧接点。 */
export type PlotlineLedgerRow = PlotlineLedgerRowIdentity & ({
    readonly status: 'verified';
    readonly basis: StoryBasisView;
    readonly progress: string;
    readonly pending: readonly string[] | null;
} | {
    readonly status: 'needs_review';
    readonly reason: StorySourceStatus | 'anchor_mismatch';
});
export type PlotlineLedgerResult = {
    readonly ok: true;
    readonly kind: 'plotline-ledger';
    readonly projectDir: string;
    readonly branchId: string;
    readonly throughOrder: number;
    readonly source: 'author-ledger' | 'not_configured';
    readonly lines: readonly PlotlineLedgerRow[];
    readonly note: string;
} | Failure;
/** 旧章补录：一条候选先绑定章节序号；preview 只校验，不写盘。 */
export interface BackfillEventInput {
    readonly chapterOrder: number;
    readonly change: StateChangeProposal;
}
export interface BackfillPreviewInput extends ProjectInput {
    readonly continuationId?: string;
    readonly branchId?: string;
    readonly events: readonly BackfillEventInput[];
}
export interface BackfillPlanEvent {
    readonly chapterId: string;
    readonly chapterTitle: string;
    readonly chapterOrder: number;
    readonly revisionId: string;
    readonly change: StateChangeProposal;
    readonly isNew: boolean;
    readonly previousRecordId?: string;
    readonly recordId: string;
}
export interface BackfillPlan {
    readonly backfillId: string;
    readonly projectDir: string;
    readonly branchId: string;
    readonly branchTitle: string;
    readonly events: readonly BackfillPlanEvent[];
    readonly fingerprint: string;
    readonly recordIdPrefix: string;
}
export type BackfillPreviewResult = {
    readonly ok: true;
    readonly plan: BackfillPlan;
    readonly candidates: readonly {
        readonly kind: 'holding' | 'promise';
        readonly chapterOrder: number;
        readonly chapterTitle: string;
        readonly quote: string;
        readonly isNew: boolean;
        readonly summary: string;
    }[];
    readonly note: string;
    readonly formalStateWritten: false;
} | Failure;
export type BackfillApplyResult = {
    readonly ok: true;
    readonly projectDir: string;
    readonly fingerprint: string;
    readonly recordIds: readonly string[];
    readonly storyRecords: number;
} | Failure;
/** 初始化输入。 */
export interface InitInput extends ProjectInput {
    readonly title: string;
    readonly projectId?: string;
    readonly branches: readonly {
        readonly id: string;
        readonly title: string;
        readonly dir: string;
    }[];
}
/**
 * 普通续写应用服务。所有方法返回可 JSON 序列化的结果，失败用 `ok:false` 与稳定 `code`。
 */
export declare class WritingService {
    private readonly ports;
    private readonly options;
    constructor(ports: {
        readonly author: AuthorAuthorityPort;
        readonly clock: ClockPort;
        readonly ids: IdPort;
        readonly hasher: HasherPort;
    }, options?: {
        readonly stageTrialOnly?: boolean;
        /** 仅 stage 试读：与 actor 工具共用的本场内存证据；不写工作记录。 */
        readonly stageSpeech?: StageSpeechEvidence;
        /** 仅 stage 试读：与 actor 工具共用的内存动作引用登记器；不写盘。 */
        readonly stageActions?: StageActionEvidence;
    });
    /** 只有独立只试读预设才启用指定旧任务交接。 */
    private get stageHandoffEnabled();
    private normalizeProjectDir;
    private loadIndex;
    private readChapterFile;
    /**
     * 只读核对本次查询命中的来源章节：同一章只读一次，不扫全书。
     * 文件改动、读不到或索引里不存在都留给 basisView 标待核。
     */
    /** 人物所知的来源核对：两种视图共用同一套依据读取和判定，避免逐渐分叉。 */
    private loadKnowledgeSourceChecks;
    /** 与普通 queryKnowledge 完全一致的知识依据视图（不读取来源正文以外的内容）。 */
    private knowledgeBasisView;
    private loadStorySourceChecks;
    private loadWork;
    /** stage 试读入口读到 work 后立即核对任务身份；普通写作、正式采用、选源不走此防线。 */
    private stageTrialWorkIdentityFailure;
    /**
     * 只核对本次 stage 目标稿：安全跳过无关空槽，目标号必须唯一且归属本任务。
     * 返回的 drafts 只是本次计算的只读视图，原工作记录和全部非目标项不改。
     */
    private stageTrialDraftLookup;
    private saveWork;
    private checkPredecessor;
    /**
     * 读取并严核旧任务的世界沙盘。只按交接文件里的 sourceContinuationId 精确读一个旧任务；
     * 不扫描目录、不猜最新、不读正文或其它旧稿。
     */
    private resolveStageHandoffSource;
    /** writing_begin 时解析可选手放交接；没有文件就是旧行为。 */
    private beginStageHandoff;
    /** 复核当前任务开始时的选择绑定；文件/来源一变动就要求重新开始，不静默换版。 */
    private loadStageHandoffForTask;
    /** 演员场次每次复核：选版、来源任务或旧沙盘变了都必须重新开始。 */
    verifyStageHandoff(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly continuationId: string;
    }): Promise<{
        readonly ok: true;
    } | Failure>;
    /**
     * 演员开场前的专门拒绝：不查正式知识、不读旧 handoff、不创建场次，也不请求演员。
     * 绑定任务的原文尚未形成逐人经历，不能让演员用正式前知或整篇正文替代。
     */
    stageTrialBindActorGuard(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly continuationId: string;
    }): Promise<Failure | null>;
    /**
     * 只读预检：请求宿主让读者明确选择一张新产出的已登记续章试读，
     * 精确读回该版原文与来源引用。不创建任务/试稿，不写正式内容，也不写默认选择。
     */
    selectTrialPreviewSource(ctx: CallContext, input: ProjectInput | undefined): Promise<TrialPreviewSourceResult | Failure>;
    /**
     * 读者一次选择后创建独立试读绑定：一次选择、独立文件、只读原文快照。
     * 与 writing_trial_source 的只读预检完全分开；不调用 writing_begin，也不使用全局 handoff。
     */
    bindStageTrialPreviewSource(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly callId: string;
        readonly signal?: AbortSignal;
    }): Promise<StageTrialBindResult>;
    /**
     * 按新试读任务号精确冷读。只读绑定文件与仍有效的源已登记试读；
     * 来源失效、接点、审核或快照不一致时交回失败，不改接、不退回旧内容。
     */
    readStageTrialBind(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly trialTaskId: string;
    }): Promise<StageTrialBindReadResult>;
    /**
     * 绑定版按人只读提取：只凭新试读任务号和角色名，从同一次复核过的源 work 取出
     * 本人实说、本人实际听闻及检查状态。不是模型工具，不创建普通任务，不放开演员。
     */
    readStageTrialActorSpeech(ctx: CallContext, input: StageTrialActorSpeechInput): Promise<StageTrialActorSpeechReadResult>;
    /**
     * 0.2.46 绑定版按人只读动作：只凭绑定任务号和精确角色名，从同一次复核过的源 work 取出
     * 该版主笔明确保留的本人动作与本人实际看见的片段。不是模型工具，不建场、不调用演员，
     * 不要求该版有说听；单侧缺失、坏结构、校验错或同版卡冲突都明确失败，不降级成无项。
     */
    readStageTrialActorActions(ctx: CallContext, input: StageTrialActorActionsInput): Promise<StageTrialActorActionsReadResult>;
    /**
     * 0.2.42 绑定试读首拍：一次读取绑定与来源 work，复核同一版后生成整场共用的逐人只读快照。
     * 不按人重复读盘，不调用旧按人入口，不写文件、不改绑定格式。
     */
    readStageTrialSceneSnapshot(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly trialTaskId: string;
        readonly actors: readonly string[];
    }): Promise<{
        readonly ok: true;
        readonly snapshot: StageTrialSceneSnapshot;
    } | Failure>;
    /**
     * 0.2.42 绑定试读首拍复核：重新读取一份同路径批量快照，比较绑定、来源、选中卡、前章、稿审、
     * 版号、哈希、说听摘要与逐人材料；仅增加无关版本或无关卡不视为变化。
     */
    recheckStageTrialSceneSnapshot(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly expected: StageTrialSceneSnapshot;
    }): Promise<{
        readonly ok: true;
    } | Failure>;
    /** 校验批量快照请求参数；actors 去重后保留首次出现顺序，不在这里读盘。 */
    private readTrialSceneSnapshot;
    /**
     * 批量快照的唯一读路径：一次绑定文件读取 + 一次源 work 读取（均由既有校验完成），
     * 之后所有人物材料都从同一份已复核说听展开；复核复用同一路径保证可比。
     */
    private loadTrialSceneSnapshot;
    private stageTrialBindFlightKey;
    private stageTrialBindActionKey;
    private loadStageTrialBindRecord;
    private loadStageTrialBindSource;
    private checkStageTrialBindSource;
    private stageTrialBindView;
    private stageTrialBindChoiceCandidates;
    private collectStageTrialPreviewCandidates;
    /**
     * 校验选中审核上的在途原文标注：旧审核无字段按未标注；损坏、错位、额外字段都不当作旧版放过。
     * 不读盘、不回显引文；校验值另由回执核对。
     */
    private validateReviewTrialInflight;
    /**
     * 核对选中试读回执上的在途原文校验值：仅旧卡无字段且审核也未标注可按未知有效；
     * 有标注无校验、原标注丢失、错校验、错类型、错位字段都不当作旧版放过。
     */
    private verifyPreviewTrialInflight;
    /**
     * 重新出同版卡前的冲突检查：同 versionId 的既有卡只有在新校验值完全一致时才共享；
     * 错校验、错类型、错位字段、旧卡无校验而当前审核已有标注都视为已知冲突，不能洗成有效。
     */
    private trialInflightCardConflict;
    /**
     * 重新出同版卡前的动作摘要冲突检查；与在途原文同口径：同版旧卡缺字段而当前有正选、
     * 摘要不同或错位都视为已知冲突，不能靠再发卡洗白。
     */
    private trialActionsCardConflict;
    private validateStageTrialPreview;
    /** 只把当前有效选择里属于 this actor 的旧闻交给演员材料；不含主笔事实、他人条目或 ID。 */
    queryStagePriorHeard(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly continuationId: string;
        readonly actor: string;
    }): Promise<{
        readonly ok: true;
        readonly priorHeard: readonly StageHandoffHeard[];
    } | Failure>;
    /**
     * 只把当前有效选择里属于 this actor 的本人旧话交给演员材料。
     * 不要求每条话有知识记录；有正式关联时按有效接点和整条记忆链核对遗忘/遮蔽。
     */
    queryStagePriorSaid(ctx: CallContext, input: {
        readonly projectDir?: string;
        readonly continuationId: string;
        readonly actor: string;
    }): Promise<{
        readonly ok: true;
        readonly priorSaid: readonly {
            readonly timing: string;
            readonly text: string;
        }[];
    } | Failure>;
    /** 暂停任务并持久化（条件更新；并发下失败也不覆盖别人的新写入）。 */
    private suspend;
    private markAdopted;
    /** 读取作品摘要与已有续写任务。 */
    status(ctx: CallContext, input: (ProjectInput & {
        readonly continuationId?: string;
    }) | undefined): Promise<StatusResult>;
    private listContinuations;
    private continuationStatus;
    /**
     * 按本场人物、物件或事情只读查询跨章故事记录。
     *
     * `scene` 返回与本场有关的现状和未了承诺；`pending` 从最早留下的未了结承诺/待办
     * 开始查久悬项；`history` 连已结清和旧变化一起回查；`all` 是作者视图。
     * 给出 continuationId 时只查该支线、该前章及更早章节，不把后文或其他支线提前带进来。
     */
    queryStoryRecords(ctx: CallContext, input: StoryQueryInput): Promise<StoryQueryResult>;
    /**
     * 按人物查询所知。`view: "writer"` 是主写手核证视图，带完整原句；
     * `view: "character"` 只给某个角色自己实际感知或被告知的那部分，不带原句、不带别人的记录。
     * 角色视图必须给出 continuationId 和 holder，查询按该支线、该前章及更早章节截断。
     */
    queryKnowledge(ctx: CallContext, input: KnowledgeQueryInput): Promise<KnowledgeQueryResult>;
    /**
     * 上一接点近况：只从当前前章、同人、最初获知事件上的唯一保留话题选一条。
     * 最后一条新记录若解除、待核、混标或无效，该类型留空，绝不回退旧记录。
     */
    private selectActorAtCut;
    /**
     * stage 只试读演员内部选材：复用角色视图的支线范围、认知投影和来源核对，
     * 取回全部状态而不做普通查询的 30 条截断。普通 queryKnowledge 的输入、顺序、
     * 截断和输出完全不变；这里也不向模型开放参数。
     */
    queryActorKnowledge(ctx: CallContext, input: ActorKnowledgeQueryInput): Promise<ActorKnowledgeQueryResult>;
    /**
     * 关系变化查询。
     * writer 视图给主写手核证，带完整方向、原因、谁知道和原句。
     * character 视图只给本人：自己的态度完整；别人对自己的态度，只有目标确实知道且来源可核时才出现。
     * 目标不知道或未知时，记录完全不出现在角色结果里，也不增加任何隐藏计数。
     */
    queryRelationships(ctx: CallContext, input: RelationshipQueryInput): Promise<RelationshipQueryResult>;
    /** 仅供已登记接戏内部调用；场景由桌面工具绑定，不给普通关系查询增加参数。 */
    queryActorRelationships(ctx: CallContext, { projectDir, scene, actor }: {
        readonly projectDir: string;
        readonly scene: StageScene;
        readonly actor: string;
    }): Promise<RelationshipQueryResult>;
    private readRelationships;
    /**
     * 剧情线回查（只读原型）：按查询词在已登记章节正文里找回相关段落。
     * 不创建“线”记录，不读试稿，不推断人物知道、事情完成或下一步。
     */
    queryPlotline(ctx: CallContext, input: PlotlineQueryInput): Promise<PlotlineQueryResult>;
    /**
     * 人物资料只供主写手按场取用；不读也不改变人物所知。
     * @param ctx 会话与工作区绑定。
     * @param input 已核验的续写接点、人物、主题与可选对象。
     * @returns 至多三条有据旧选择的只读视图；证据失效时只报待核位置。
     */
    queryCharacterProfile(ctx: CallContext, input: CharacterProfileQueryInput): Promise<CharacterProfileQueryResult>;
    /**
     * 作者自管台账，只读已登记原稿/采用章的索引、版本和原句。
     * @param ctx 会话与工作区绑定。
     * @param input 续写接点，或作者明确指定的版本与章位。
     * @returns 各线在该时点的最后一条显式标注；证据不成立只报待核。
     */
    queryPlotlineLedger(ctx: CallContext, input: PlotlineLedgerQueryInput): Promise<PlotlineLedgerResult>;
    /**
     * 旧章补录预览：只校验旧章版本、原句和记录链，不写索引。
     * 同一批事件按章节顺序串到同一物品/待办身份；不是两把同名物件。
     */
    previewBackfill(ctx: CallContext, input: BackfillPreviewInput): Promise<BackfillPreviewResult>;
    /** 作者确认后写入补录事件；来源版本、重复批次和索引版本都会重核。 */
    applyBackfill(ctx: CallContext, plan: BackfillPlan): Promise<BackfillApplyResult>;
    private requireUnregisteredWrite;
    /** 登记一部作品：扫描各支线目录里的 Markdown 原稿，写入正式索引。 */
    initProject(ctx: CallContext, input: InitInput): Promise<InitResult>;
    /** 作品材料文件读写守卫：按宿主解析后的真实文件身份判断，拒绝 .writing 状态与所有项目中已登记的正文。 */
    private guardedMaterialPath;
    private confirmUnregisteredMaterial;
    /** 写作者材料文件（设定、人物资料、素材等）；不碰正式正文与 .writing 状态。 */
    writeMaterial(ctx: CallContext, input: ProjectInput & {
        readonly path: string;
        readonly text: string;
    }): Promise<{
        readonly ok: true;
        readonly path: string;
        readonly operation: 'create' | 'update';
    } | Failure>;
    /** 字面替换编辑作者材料文件；不碰正式正文与 .writing 状态。 */
    editMaterial(ctx: CallContext, input: ProjectInput & {
        readonly path: string;
        readonly oldString: string;
        readonly newString: string;
        readonly replaceAll?: boolean;
    }): Promise<{
        readonly ok: true;
        readonly path: string;
        readonly replacements: number;
    } | Failure>;
    /** 删除作者材料文件；拒绝目录、.writing 状态与已登记正文。 */
    deleteMaterial(ctx: CallContext, input: ProjectInput & {
        readonly path: string;
    }): Promise<{
        readonly ok: true;
        readonly path: string;
    } | Failure>;
    /** 选定并读回真实前章，建立续写任务。多接点必须由作者选择。 */
    begin(ctx: CallContext, input: ProjectInput | undefined): Promise<BeginResult>;
    /** 目标文件身份锁：采用在创建正文到登记索引之间持有它，材料写入到同一真实路径会排队等待。 */
    private targetLockKey;
    private withTargetLock;
    /** 任务锁键：用宿主解析后的真实工作区/项目身份，而不是展示路径字符串。 */
    private taskKey;
    /** Fragment workflow: only the protected working record is written, never chapters or story state. */
    segmentWork(ctx: CallContext, input: SegmentInput, reads: SegmentReadGrants): Promise<SegmentResult>;
    /**
     * 冻结时把主写手显式引用的本场证据收敛为待核资料。
     * 输入只有短引用和版本关系；说者、听者、台词、裁切都只能来自登记器。
     */
    private resolveStageSpeechRetentions;
    /** 冻结一版草稿；任何改动都会产生新版本并让旧审核自然失效。 */
    freezeDraft(ctx: CallContext, input: DraftFreezeInput): Promise<FreezeResult>;
    /** 读回某一版冻结草稿的原文（只读，不改变任何状态）。 */
    readDraft(ctx: CallContext, input: DraftInput): Promise<ReadDraftResult>;
    /**
     * 内部只读：按 trialSource.versionId 从持久化工作记录核出实说/实听。
     * 不读内存、不搜正文、不读当前 handoff/world，也不暴露给普通模型工具。
     */
    readStageTrialSpeech(ctx: CallContext, input: StageTrialSpeechReadInput): Promise<StageTrialSpeechReadResult>;
    /** 提交同一版本的审核；引用必须原样出现在该版正文里。 */
    reviewDraft(ctx: CallContext, input: ReviewInput): Promise<ReviewResult>;
    /**
     * 恢复入口专用：只核对“已提交”的证据，不调用普通采用、不写正文/索引。
     * 正常路径要求采用记录、索引和实际正文一致；若正文与索引已提交、但采用
     * 工作记录丢失，则只允许凭原卡和持久化提交证据补写工作记录，绝不重新采用。
     */
    recoverFormalAdoption(ctx: CallContext, input: {
        readonly projectDir: string;
        readonly continuationId: string;
        readonly previewId: string;
        readonly cardAuthorization: CardActionAuthorization;
    }): Promise<{
        readonly ok: true;
        readonly adoption: AdoptionRecord;
    } | Failure>;
    /**
     * 只补缺失的采用工作记录：正文和索引必须已经按这张原卡提交。
     * 这里绝不调用 adoptDraft/planAdoption，也不写章节文件或索引。
     * @param ctx 调用上下文。
     * @param projectDir 作品目录。
     * @param work 当前工作记录。
     * @param card Host 原卡授权证据。
     * @returns 补写后的采用记录，或证据不足/记录写入失败。
     */
    private recoverMissingAdoption;
    /**
     * 重启恢复用：按 previewId 在持久化工作记录里找回冻结计划。
     * 只做定位与读取，不做采用；调用方仍必须核对会话/原卡/submissionId 后才能补记录。
     */
    findDurablePreview(ctx: CallContext, previewId: string): Promise<{
        projectDir: string;
        continuationId: string;
        preview: PreviewRecord;
    } | undefined>;
    /** 展示与审核正文完全一致的这一版试稿；不写正式状态。可同时冻结正式卡片采用计划。 */
    previewDraft(ctx: CallContext, input: PreviewInput): Promise<PreviewResult>;
    /** 写盘前冻结的稳定提交身份：响应丢失/重试时只认它。 */
    private submissionIdFor;
    /** 在作者通过问答渠道确认后，把这一版正文与故事记录一起提交为正式定稿。 */
    adoptDraft(ctx: CallContext, input: AdoptInput): Promise<AdoptResult>;
}
/** 组合端口到服务实例；夹具与宿主适配器共用。 */
export declare function createWritingService(ports: {
    readonly author: AuthorAuthorityPort;
    readonly clock: ClockPort;
    readonly ids: IdPort;
    readonly hasher: HasherPort;
}, options?: {
    readonly stageTrialOnly?: boolean;
    readonly stageSpeech?: StageSpeechEvidence;
    readonly stageActions?: StageActionEvidence;
}): WritingService;
/** 供适配器导出：批准文案集合与问题类型。 */
export declare const ADOPTION_APPROVE_LABEL = "\u91C7\u7528\u8BE5\u7248";
export {};
