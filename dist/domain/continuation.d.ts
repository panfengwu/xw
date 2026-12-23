import type { SegmentComposition } from './segment-composition.js';
import type { KnowledgeChangeProposal } from './knowledge.js';
import type { RelationshipChangeProposal } from './relationships.js';
import type { StateChangeProposal } from './story-records.js';
import type { StageHandoffStamp } from './stage-handoff.js';
import type { StageTrialSpeechDraft, StageTrialSpeechVersionRecord } from './stage-speech.js';
import type { RecordV1 } from './trial-actions.js';
/**
 * 普通续写的领域规则：前章解析与前章绑定、草稿版本、同版审核、试稿、作者授权与采用。
 *
 * 纯函数层：只处理已读出的数据与结构化的作者决定；不读文件、不调模型、不渲染界面。
 */
import type { ProjectIndex } from './project.js';
/** 采用确认问题的固定选项标签；宿主适配器与领域规则共用这一常量，避免两份文案漂移。 */
export declare const ADOPT_APPROVE_LABEL = "\u91C7\u7528\u8BE5\u7248";
/** 取消选项标签。 */
export declare const ADOPT_DECLINE_LABEL = "\u53D6\u6D88";
/** 试读来源选择问题的取消标签。 */
export declare const TRIAL_PREVIEW_CANCEL_LABEL = "\u53D6\u6D88";
/** stage 只读试读投影上限：按 JS 字符串 length 计，必须与投影解析、预览写入和来源核验一致。 */
export declare const STAGE_TRIAL_PREVIEW_TEXT_MAX = 128000;
/** 判断一张正文能否由 stage 只读试读通道完整展示；普通模式不走这个资格判断。 */
export declare function isStageTrialPreviewText(value: unknown): value is string;
/** 前章候选：作者可选的一个接点。 */
export interface PredecessorCandidate {
    readonly branchId: string;
    readonly branchTitle: string;
    readonly chapterId: string;
    readonly chapterTitle: string;
    readonly order: number;
    readonly revisionId: string;
    readonly file: string;
}
/** 前章解析请求。`chapterId` 与 `branchId` 都可由作者指定。 */
export interface PredecessorRequest {
    readonly branchId?: string;
    readonly chapterId?: string;
}
/** 前章解析决定。 */
export type PredecessorDecision = {
    readonly status: 'selected';
    readonly candidate: PredecessorCandidate;
} | {
    readonly status: 'needs_author_choice';
    readonly candidates: readonly PredecessorCandidate[];
} | {
    readonly status: 'not_found';
    readonly code: 'branch_not_found' | 'chapter_not_found' | 'no_chapters';
    readonly message: string;
} | {
    readonly status: 'invalid_request';
    readonly code: 'chapter_branch_conflict';
    readonly message: string;
};
/**
 * 解析作者要从哪一章接。唯一接点直接选定；多个支线接点必须交给作者选，不代选。
 * @param index 作品索引。
 * @param request 作者指定的支线或章节（可省略）。
 * @returns 选定、需要作者选择或找不到。
 */
export declare function resolvePredecessor(index: ProjectIndex, request: PredecessorRequest): PredecessorDecision;
/**
 * 从作者给出的支线选择结果中确认候选。只接受插件自己提供的候选 id。
 * @param candidates 已提供给作者的候选。
 * @param chapterId 作者选中的章节 id。
 * @returns 匹配到的候选，或 `undefined`。
 */
export declare function pickCandidate(candidates: readonly PredecessorCandidate[], chapterId: string): PredecessorCandidate | undefined;
/** 续写任务里冻结的前章身份。 */
export interface FrozenPredecessor {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly title: string;
    readonly file: string;
    readonly order: number;
    readonly textSha256: string;
}
/** 续写任务的持久化记录（工作记录，不是正式状态）。 */
export interface ContinuationRecord {
    readonly continuationId: string;
    readonly projectId: string;
    readonly projectDir: string;
    readonly branchId: string;
    readonly branchTitle: string;
    readonly predecessor: FrozenPredecessor;
    readonly createdAt: string;
    readonly status: 'open' | 'suspended' | 'adopted';
    readonly suspended?: {
        readonly code: string;
        readonly message: string;
        readonly at: string;
    };
}
/** 前章绑定校验结果。 */
export type PredecessorBindingCheck = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly code: 'project_changed' | 'branch_missing' | 'chapter_missing' | 'revision_changed' | 'branch_advanced' | 'file_missing' | 'file_changed';
    readonly message: string;
};
/**
 * 校验“当初选定的前章”现在是否仍是同一版、同一接点。
 * 任何变化都只允许暂停并要求作者重新确认，不允许静默改接。
 * @param index 当前作品索引。
 * @param continuation 续写任务。
 * @param currentFileSha256 当前正文文件的哈希；文件缺失时为 `null`。
 * @returns 绑定是否仍然有效。
 */
export declare function checkPredecessorBinding(index: ProjectIndex, continuation: ContinuationRecord, currentFileSha256: string | null): PredecessorBindingCheck;
/** 冻结的草稿版本。 */
export interface DraftRecord {
    readonly draftId: string;
    readonly continuationId: string;
    readonly version: number;
    readonly text: string;
    readonly textSha256: string;
    readonly frozenAt: string;
    /** 仅 stage 试读：本稿待核的最小说听；有效版本记录只在成功试读后生成。 */
    readonly stageSpeechPending?: StageTrialSpeechDraft;
}
/**
 * 规范化草稿文本：统一换行，拒绝空稿。版本哈希以规范化后的文本为准。
 * @param text 模型给出的草稿。
 * @returns 规范化文本，或拒绝原因。
 */
export declare function normalizeDraftText(text: string): {
    ok: true;
    text: string;
} | {
    ok: false;
    code: 'empty_text';
    message: string;
};
/**
 * 下一个草稿版本号。
 * @param drafts 已有草稿（任意顺序）。
 * @returns 最大版本号 + 1。
 */
export declare function nextDraftVersion(drafts: readonly DraftRecord[]): number;
/**
 * 当前草稿：版本号最大的那一份。
 * @param drafts 草稿列表。
 * @returns 当前草稿，或 `undefined`。
 */
export declare function currentDraft(drafts: readonly DraftRecord[]): DraftRecord | undefined;
/** 判断某版本是否仍是当前版本。 */
export type DraftSelection = {
    readonly ok: true;
    readonly draft: DraftRecord;
} | {
    readonly ok: false;
    readonly code: 'draft_not_found' | 'draft_not_current';
    readonly message: string;
};
/**
 * 按 id 选中“当前版本”的草稿；旧版本不能审、不能展示、不能采用。
 * @param drafts 草稿列表。
 * @param draftId 模型指定的草稿 id。
 * @returns 选中的当前草稿或失败原因。
 */
export declare function selectCurrentDraft(drafts: readonly DraftRecord[], draftId: string): DraftSelection;
/** 审核发现的一条问题：`quote` 必须能在冻结正文里原样找到。 */
export interface ReviewFinding {
    readonly severity: 'blocking' | 'advisory';
    readonly quote: string;
    readonly note: string;
}
/**
 * 试读在途原文：主笔从冻结正文中摘取的一处唯一连续原文。
 * 只代表上一版主笔的判断，不是世界事实，也不等同于本场进度。
 */
export interface TrialInflightMark {
    /** 换行规范为 LF 后的原文；不 trim，不改标点。 */
    readonly quote: string;
    /** 规范化冻结正文中从 0 起的 JS UTF-16 偏移，等于该引文唯一出现处。 */
    readonly offset: number;
}
/** 一次同版审核。 */
export interface ReviewRecord {
    readonly reviewId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    readonly reviewedAt: string;
    /** 仅 stage 试读审核可选：本版收尾仍在发生的一处原文；无标注省略。 */
    readonly trialInflight?: TrialInflightMark;
    /** 仅 stage 试读同稿审核可选：本版显式保留的动作与可见片段；无正选省略。 */
    readonly trialActions?: RecordV1;
}
/** 审核请求（模型给出，程序核对原句与版本）。 */
export interface ReviewRequest {
    readonly draftId: string;
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    /** 仅 stage 试读：可选的一段唯一连续原文；缺省或精确空串按未标注处理。 */
    readonly trialInflight?: string;
}
/** 审核校验失败。 */
export type ReviewValidation = {
    readonly ok: true;
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    readonly trialInflight?: TrialInflightMark;
} | {
    readonly ok: false;
    readonly code: 'empty_summary' | 'verdict_mismatch' | 'quote_not_found' | 'invalid_finding' | 'trial_inflight_invalid' | 'trial_inflight_too_long' | 'trial_inflight_not_found' | 'trial_inflight_ambiguous';
    readonly message: string;
};
/** 试读在途原文引文上限（JS UTF-16 单元）。 */
export declare const TRIAL_INFLIGHT_MAX_LENGTH = 160;
/** 试读在途原文输入解析结果：未标注、有效标注或可重试的拒绝。 */
export type TrialInflightParse = {
    readonly kind: 'unmarked';
} | {
    readonly kind: 'marked';
    readonly mark: TrialInflightMark;
} | {
    readonly kind: 'invalid';
    readonly code: 'trial_inflight_invalid' | 'trial_inflight_too_long' | 'trial_inflight_not_found' | 'trial_inflight_ambiguous';
    readonly message: string;
};
/** 只规范换行（CRLF/CR→LF），不 trim、不改标点，用于试读在途原文匹配。 */
export declare function normalizeTrialInflightText(text: string): string;
/**
 * 校验主笔提交的 trialInflight：缺省、undefined、精确空串按未标注；其余按固定口径检查。
 * 不 trim 后匹配；失败消息不回显引文、路径或栈。
 */
export declare function parseTrialInflightInput(draftText: string, value: unknown): TrialInflightParse;
/**
 * 严格校验已保存审核上的 trialInflight：形状精确（仅 quote/offset）、类型正确、范围、唯一原文与偏移一致。
 * 旧审核无该字段按未标注；任何损坏都不当作旧版放过。
 */
export declare function parseStoredTrialInflight(draftText: string, value: unknown): TrialInflightParse;
/** 试读回执校验值的固定输入（UTF-8）：版本、版本号与选中标注。 */
export declare function trialInflightSha256Payload(versionId: string, mark: TrialInflightMark | undefined): string;
/** 两份试读在途原文标注是否完全相同（undefined 仅与 undefined 相同）。 */
export declare function sameTrialInflightMark(left: TrialInflightMark | undefined, right: TrialInflightMark | undefined): boolean;
/**
 * 校验审核内容：说明非空、结论与阻断项一致、每条引用都原样出现在该版正文里。
 * 程序只核对版本、原句和一致性，不评价审美。
 * @param draft 被审的当前草稿。
 * @param request 模型给出的审核。
 * @returns 规范化审核内容或失败原因。
 */
export declare function validateReview(draft: DraftRecord, request: ReviewRequest): ReviewValidation;
/** 试稿回执：证明这一版正文被交付给作者看过，但不是采用授权。 */
export interface PreviewRecord {
    readonly previewId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly reviewId: string;
    readonly deliveredAt: string;
    readonly sessionId: string;
    /** 正式卡片采用的冻结计划：作者在卡片上看到的标题、前章与故事记录变更。 */
    readonly plan?: PreviewPlan;
    /** 仅 stage 试读新产出的已通过试读：持久、可复核的版本来源标识。 */
    readonly trialSource?: StageTrialPreviewSource;
    /** 仅新生成且带 trialSource 的 stage 试读回执：选中审核在途原文标注（含未标注）的稳定校验值；旧卡省略。 */
    readonly trialInflightSha256?: string;
    /** 仅新生成且带 trialSource 的 stage 试读回执：选中审核动作取舍的稳定校验值；无正选/旧卡省略。 */
    readonly trialActionsSha256?: string;
    /** 仅 stage 试读：同一 versionId 的一份有效实说/实听记录（两张卡共用）。 */
    readonly stageSpeech?: StageTrialSpeechVersionRecord;
}
/** stage 试读版本的只读来源；previewId 只是展示卡指针，versionId 才是版本身份。 */
export interface StageTrialPreviewSource {
    readonly kind: 'stage-trial-preview';
    readonly version: 1;
    readonly versionId: string;
    readonly projectId: string;
    readonly projectDir: string;
    readonly branchId: string;
    readonly predecessor: {
        readonly chapterId: string;
        readonly revisionId: string;
        readonly order: number;
    };
    readonly sourceContinuationId: string;
    readonly previewId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly reviewId: string;
}
export interface StageTrialPreviewSourceIdentity {
    readonly projectId: string;
    readonly projectDir: string;
    readonly branchId: string;
    readonly predecessor: StageTrialPreviewSource['predecessor'];
    readonly sourceContinuationId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly reviewId: string;
}
/** 版本身份由作品/支线/原正式前章/源任务/冻结稿/审核回执共同组成，不以正文哈希或 draft-v1 单独为键。 */
export declare function stageTrialPreviewVersionId(identity: StageTrialPreviewSourceIdentity): string;
/** 只读校验持久化试读来源元数据；任何字段、哈希或版本身份不符都返回 undefined。 */
export declare function parseStageTrialPreviewSource(raw: unknown): StageTrialPreviewSource | undefined;
/** Host 在预览时冻结的采用计划；点击采用时不能由模型或 Client 参数改写。 */
export interface PreviewPlan {
    readonly chapterTitle: string;
    readonly predecessorChapterId: string;
    readonly predecessorRevisionId: string;
    readonly stateChanges: readonly StateChangeProposal[];
    readonly knowledgeChanges: readonly KnowledgeChangeProposal[];
    readonly relationshipChanges: readonly RelationshipChangeProposal[];
}
/** 试稿/采用之前的同版检查。 */
export type VersionReadiness = {
    readonly ok: true;
    readonly draft: DraftRecord;
    readonly review: ReviewRecord;
} | {
    readonly ok: false;
    readonly code: 'draft_not_found' | 'draft_not_current' | 'review_missing' | 'review_stale' | 'review_blocked';
    readonly message: string;
};
/**
 * 找到与当前草稿同一版本的审核。改稿后旧审核自然失效，不能覆盖新正文。
 * @param drafts 草稿列表。
 * @param reviews 审核列表。
 * @param draftId 指定草稿。
 * @returns 同版审核或失败原因。
 */
export declare function checkSameVersionReview(drafts: readonly DraftRecord[], reviews: readonly ReviewRecord[], draftId: string): VersionReadiness;
/**
 * 采用前的版本一致性检查（不含作者授权）：当前草稿、同版审核、审核未被阻断。
 * @param drafts 草稿列表。
 * @param reviews 审核列表。
 * @param draftId 指定草稿。
 * @returns 可用于采用的草稿与审核。
 */
export declare function checkAdoptionReadiness(drafts: readonly DraftRecord[], reviews: readonly ReviewRecord[], draftId: string): VersionReadiness;
/** 作者卡片点击证据的私有品牌：只有 Host 鉴权回调能构造，JSON/模型参数无法伪造。 */
declare const CARD_ACTION_BRAND: unique symbol;
/** 由 Host 在真实 actionCards.act 回调里构造的作者点击证据。 */
export interface CardActionAuthorization {
    readonly callId: string;
    readonly previewId: string;
    readonly phase: 'author_verified';
    readonly via: 'host-authenticated-user-action';
    readonly [CARD_ACTION_BRAND]: true;
}
/**
 * Host 鉴权回调专用：把一次已登记的卡片点击构造成不可伪造的授权对象。
 * 不要把这个函数暴露给模型工具、卡片 details 或客户端可提交参数。
 */
export declare function createCardActionAuthorization(input: {
    readonly callId: string;
    readonly previewId: string;
}): CardActionAuthorization;
/** 判断对象是否由 {@link createCardActionAuthorization} 构造（拒绝普通 JSON 伪造）。 */
export declare function isCardActionAuthorization(value: unknown): value is CardActionAuthorization;
/** 作者问答渠道给出的采用授权（来自宿主的真实作者操作，不接受模型参数声明）。 */
export type AdoptionAuthorization = {
    readonly kind: 'confirmed';
    readonly askedDraftId: string;
    readonly askedTextSha256: string;
    readonly question: {
        readonly questionId: string;
        readonly selected: readonly string[];
        readonly custom?: string;
    };
} | {
    /** 作者在卡片上的真实点击（Host 鉴权用户动作）；绑定预览与当时看到的正文版本。 */
    readonly kind: 'action_card';
    readonly askedDraftId: string;
    readonly askedTextSha256: string;
    readonly callId: string;
    readonly previewId: string;
    readonly phase: 'author_verified';
    readonly via: 'host-authenticated-user-action';
} | {
    readonly kind: 'declined';
    readonly reason: 'selected_decline' | 'custom_only' | 'aborted' | 'skipped';
    /** 作者随取消一起填写的自定义文字，必须原样带回给模型。 */
    readonly custom?: string;
} | {
    readonly kind: 'unavailable';
    readonly code: string;
    readonly message: string;
};
/** 授权检查结果。 */
export type AuthorAuthorizationCheck = {
    readonly ok: true;
    readonly evidence: {
        readonly channel: 'author_question';
        readonly questionId: string;
        readonly selected: readonly string[];
    };
} | {
    readonly ok: true;
    readonly evidence: {
        readonly channel: 'action_card';
        readonly callId: string;
        readonly previewId: string;
    };
} | {
    readonly ok: false;
    readonly code: 'authorization_unavailable' | 'authorization_declined' | 'authorization_version_mismatch';
    readonly message: string;
};
/**
 * 校验作者授权：必须来自作者问答渠道，且问的正是要采用的这一版。
 * @param draft 拟采用的当前草稿。
 * @param authorization 适配器带回的作者决定。
 * @returns 授权证据或拒绝原因。
 */
export declare function checkAuthorAuthorization(draft: DraftRecord, authorization: AdoptionAuthorization): AuthorAuthorizationCheck;
/** 正式采用记录（审计用，存放于工作记录）。 */
export interface AdoptionRecord {
    readonly adoptionId: string;
    readonly draftId: string;
    readonly draftTextSha256: string;
    readonly reviewId: string;
    readonly submissionId?: string;
    readonly previewId?: string;
    readonly chapterId: string;
    readonly chapterOrder: number;
    readonly chapterTitle: string;
    readonly chapterFile: string;
    readonly chapterRevisionId: string;
    readonly adoptedAt: string;
    readonly authorization: {
        readonly channel: 'author_question';
        readonly questionId: string;
        readonly selected: readonly string[];
    } | {
        readonly channel: 'action_card';
        readonly callId: string;
        readonly previewId: string;
        readonly phase: 'author_verified';
        readonly via: 'host-authenticated-user-action';
    };
    readonly storyStateKeys: readonly string[];
    readonly storyRecordIds?: readonly string[];
    readonly knowledgeRecordIds?: readonly string[];
    readonly relationshipRecordIds?: readonly string[];
}
/** 工作记录：续写任务、草稿、审核、试稿回执与采用记录。 */
export interface WorkRecord {
    readonly version: 1;
    readonly continuation: ContinuationRecord;
    readonly drafts: readonly DraftRecord[];
    readonly reviews: readonly ReviewRecord[];
    readonly previews: readonly PreviewRecord[];
    readonly adoption?: AdoptionRecord;
    readonly segmentComposition?: SegmentComposition;
    /** 仅 stageTrialOnly 指定旧任务交接时，记录本任务开始时选定的只读来源绑定。 */
    readonly stageHandoff?: StageHandoffStamp;
}
/** 支线候选的可读标签，供作者选择时展示。 */
export declare function candidateLabel(candidate: PredecessorCandidate): string;
export {};
