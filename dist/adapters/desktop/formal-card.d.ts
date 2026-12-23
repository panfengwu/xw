/**
 * 正式卡片采用：Host 回调只认 Host 冻结的采用计划；同一 slot 按 previewId 展示正文与计划。
 * 模型/客户端不能重新填写章名、故事记录变更或正文。
 */
import type { AdoptInput, AdoptResult } from '../../application/writing-service.js';
import type { DshAgent } from './dsh-types.js';
import { createCardActionAuthorization } from '../../domain/continuation.js';
import type { KnowledgeChangeProposal } from '../../domain/knowledge.js';
import type { RelationshipChangeProposal } from '../../domain/relationships.js';
import type { StateChangeProposal } from '../../domain/story-records.js';
export declare const FORMAL_ACTION = "writing-formal-adopt";
/** Host 预览登记（正式卡片）。 */
export interface FormalPreview {
    readonly previewId: string;
    readonly sessionId: string;
    readonly continuationId: string;
    readonly draftId: string;
    readonly reviewId: string;
    readonly textSha256: string;
    /** 内存预览正文；重启后从工作记录恢复时不带正文。 */
    readonly text?: string;
    readonly projectDir: string;
    readonly plan?: {
        readonly chapterTitle: string;
        readonly predecessorChapterId: string;
        readonly predecessorRevisionId: string;
        readonly stateChanges: readonly StateChangeProposal[];
        /** 旧试稿计划可能没有；按空数组处理。 */
        readonly knowledgeChanges?: readonly KnowledgeChangeProposal[];
        readonly relationshipChanges?: readonly RelationshipChangeProposal[];
    };
}
export interface FormalRecoverInput {
    readonly projectDir: string;
    readonly continuationId: string;
    readonly previewId: string;
    readonly cardAuthorization: ReturnType<typeof createCardActionAuthorization>;
}
export interface FormalKindDeps {
    readonly adopt: (input: AdoptInput, agent: DshAgent) => Promise<AdoptResult>;
    readonly previewOf: (previewId: string) => FormalPreview | undefined;
    /** 重启后内存预览丢失时，从持久化工作记录找回冻结计划（只读）。 */
    readonly recoverPreview?: (previewId: string, agent: DshAgent) => Promise<FormalPreview | undefined>;
    /** 恢复入口：只核对已提交证据并返回采用记录，不写正文/索引。 */
    readonly recover?: (input: FormalRecoverInput, agent: DshAgent) => Promise<{
        readonly ok: true;
        readonly adoption: {
            readonly adoptionId: string;
            readonly chapterId: string;
        };
    } | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
    }>;
    /** Host 已持久化的决定；有决定时回调原样返回，不再记第二条。 */
    readonly decisionOf: (agent: DshAgent, callId: string) => {
        callId: string;
        action: string;
        phase: string;
        data?: Record<string, unknown>;
    } | undefined;
    readonly record: (agent: DshAgent, decision: {
        callId: string;
        action: string;
        phase: string;
        data: Record<string, unknown>;
    }) => void | Promise<void>;
}
/** Host 正式卡片 kind：点击只确认 Host 冻结的计划。 */
export declare function createFormalAdoptKind(deps: FormalKindDeps): unknown;
export type FormalSlotStatus = 'none' | 'pending' | 'adopted' | 'declined' | 'unconfirmed';
export interface FormalSlotItem {
    readonly callId: string;
    readonly previewId?: string | undefined;
    readonly text?: string;
    readonly chapterTitle?: string;
    readonly predecessorChapterId?: string;
    readonly predecessorRevisionId?: string;
    readonly stateChanges?: readonly StateChangeProposal[];
    readonly knowledgeChanges?: readonly KnowledgeChangeProposal[];
    readonly relationshipChanges?: readonly RelationshipChangeProposal[];
    readonly status: FormalSlotStatus;
    readonly reason?: string;
    /** 仅隔离修复流程：决定缺失且内存预览丢失时，可借原卡重发 act 找回持久化计划。 */
    readonly canRecover?: boolean;
}
/** 正式 slot 的采用卡选择（仅试读由 Client 单独渲染）。没有预览也保留原决定。 */
export declare function selectFormalSlot(cards: unknown, previews: unknown, results?: Readonly<Record<string, {
    readonly status?: string;
}>>): FormalSlotItem[];
/** UI 状态文案；「未采用」「结果待核对」不能显示成本轮成功。 */
export declare function formalStatusLabel(status: FormalSlotStatus): string;
