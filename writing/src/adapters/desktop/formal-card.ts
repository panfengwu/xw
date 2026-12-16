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

export const FORMAL_ACTION = 'writing-formal-adopt';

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
  readonly recover?: (input: FormalRecoverInput, agent: DshAgent) => Promise<{ readonly ok: true; readonly adoption: { readonly adoptionId: string; readonly chapterId: string } } | { readonly ok: false; readonly code: string; readonly message: string }>;
  /** Host 已持久化的决定；有决定时回调原样返回，不再记第二条。 */
  readonly decisionOf: (agent: DshAgent, callId: string) => { callId: string; action: string; phase: string; data?: Record<string, unknown> } | undefined;
  readonly record: (agent: DshAgent, decision: { callId: string; action: string; phase: string; data: Record<string, unknown> }) => void | Promise<void>;
}

function detailsIssues(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'details 必须是对象';
  const previewId = (value as Record<string, unknown>).previewId;
  if (typeof previewId !== 'string' || previewId.length === 0) return 'details.previewId 必须是非空字符串';
  return undefined;
}

const detailsSchema = {
  parse(value: unknown) {
    const issue = detailsIssues(value);
    if (issue !== undefined) throw new Error(issue);
    return value;
  },
  safeParse(value: unknown) {
    const issue = detailsIssues(value);
    return issue === undefined
      ? { success: true, data: value }
      : { success: false, error: { issues: [{ path: [], message: issue }] } };
  },
};

/** Host 正式卡片 kind：点击只确认 Host 冻结的计划。 */
export function createFormalAdoptKind(deps: FormalKindDeps): unknown {
  return {
    action: FORMAL_ACTION,
    skill: 'writing-formal-adopt',
    invitation: '正式采用卡片已在对话下方；只有你亲自点击才会按卡片上显示的这一版与计划提交。',
    details: detailsSchema,
    verbs: { verify_adopt: { writes: true }, decline: {}, recover_result: {} },
    openPhases: [],
    async act(agent: DshAgent, proposal: { callId: string; details: { previewId: string } }, verb: string) {
      const previewId = proposal.details.previewId;
      // 先认 Host 已持久化的决定：有决定就原样返回，不能第二次记日志或改成别的状态。
      const existing = deps.decisionOf(agent, proposal.callId);
      if (existing !== undefined) return { status: 'settled', decision: existing };
      let preview = deps.previewOf(previewId);
      if (preview === undefined) {
        // 磁盘找回的预览只允许给恢复动作；重启后的首次定稿必须重新试稿、重新提卡。
        if (verb !== 'recover_result' || deps.recoverPreview === undefined) {
          return { status: 'refused', reason: 'Host 内存预览已丢失；首次采用必须重新生成试稿并提新卡，不能借恢复数据定稿' };
        }
        preview = await deps.recoverPreview(previewId, agent);
      }
      if (preview === undefined || preview.sessionId !== agent.session.id) {
        return { status: 'refused', reason: 'Host 预览记录不存在或不属于当前会话；不启用采用' };
      }
      if (preview.plan === undefined) {
        return { status: 'refused', reason: '这张卡没有 Host 冻结的采用计划（章名/故事记录变更）；不启用采用，请重新试稿' };
      }
      if (verb === 'recover_result') {
        if (deps.recover === undefined) {
          return { status: 'unconfirmed', reason: '恢复入口不可用；结果待核对' };
        }
        const recovered = await deps.recover({
          projectDir: preview.projectDir,
          continuationId: preview.continuationId,
          previewId,
          cardAuthorization: createCardActionAuthorization({ callId: proposal.callId, previewId }),
        }, agent);
        if (!recovered.ok) return { status: 'unconfirmed', reason: `结果待核对：${recovered.message}` };
        const decision = { callId: proposal.callId, action: FORMAL_ACTION, phase: 'author_adopted', data: { previewId } };
        try {
          await deps.record(agent, decision);
        } catch {
          return { status: 'unconfirmed', reason: '已确认原提交，但决定记录仍写入失败；结果待核对，重试将只补记录' };
        }
        return { status: 'settled', decision };
      }
      if (verb === 'decline') {
        const decision = { callId: proposal.callId, action: FORMAL_ACTION, phase: 'author_declined', data: { previewId } };
        try {
          await deps.record(agent, decision);
        } catch {
          return { status: 'unconfirmed', reason: '作者已拒绝，但决定记录失败；结果待核对，重试同一张卡将补记录' };
        }
        return { status: 'settled', decision };
      }
      if (verb !== 'verify_adopt') return { status: 'refused', reason: `未知动作：${verb}` };
      // 只使用 Host 冻结的计划，客户端/模型参数里没有章名、状态或正文可填。
      const result = await deps.adopt({
        continuationId: preview.continuationId,
        draftId: preview.draftId,
        chapterTitle: preview.plan.chapterTitle,
        stateChanges: preview.plan.stateChanges,
        knowledgeChanges: preview.plan.knowledgeChanges ?? [],
        relationshipChanges: preview.plan.relationshipChanges ?? [],
        ...preview.projectDir.length === 0 ? {} : { projectDir: preview.projectDir },
        cardAuthorization: createCardActionAuthorization({ callId: proposal.callId, previewId }),
      }, agent);
      if (!result.ok) {
        if (result.code === 'commit_record_pending' || result.code === 'commit_partial') {
          return { status: 'unconfirmed', reason: `正文与索引可能已写入，但结果待核对：${result.code}；重试同一张卡将恢复，不要重复写盘` };
        }
        return { status: 'refused', reason: `${result.code}: ${result.message}` };
      }
      // 采用成功但决定仍缺失（例如上一次记日志失败）：这里只补记一次。
      const afterAdopt = deps.decisionOf(agent, proposal.callId);
      if (afterAdopt !== undefined) return { status: 'settled', decision: afterAdopt };
      const decision = { callId: proposal.callId, action: FORMAL_ACTION, phase: 'author_adopted', data: { previewId } };
      try {
        await deps.record(agent, decision);
      } catch {
        return { status: 'unconfirmed', reason: '正文与索引已写入，但 Host 决定记录失败；结果待核对，重试同一张卡将只补记录' };
      }
      return { status: 'settled', decision };
    },
  };
}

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

const PHASE_STATUS: Readonly<Record<string, FormalSlotStatus>> = {
  author_adopted: 'adopted',
  author_declined: 'declined',
  dismissed: 'declined',
};

/** 正式 slot 的采用卡选择（仅试读由 Client 单独渲染）。没有预览也保留原决定。 */
export function selectFormalSlot(
  cards: unknown,
  previews: unknown,
  results?: Readonly<Record<string, { readonly status?: string }>>,
): FormalSlotItem[] {
  const proposals = cards !== null && typeof cards === 'object' && typeof (cards as { proposals?: unknown }).proposals === 'object'
    ? (cards as { proposals: Record<string, { callId?: string; action?: string; details?: { previewId?: string } }> }).proposals
    : {};
  const decisions = cards !== null && typeof cards === 'object' && typeof (cards as { decisions?: unknown }).decisions === 'object'
    ? (cards as { decisions: Record<string, { phase?: string }> }).decisions
    : {};
  const list = previews !== null && typeof previews === 'object' && Array.isArray((previews as { previews?: unknown }).previews)
    ? (previews as { previews: FormalPreview[] }).previews
    : [];
  const byId = new Map(list.map(preview => [preview.previewId, preview]));
  const latestByContinuation = new Map<string, string>();
  for (const preview of list) latestByContinuation.set(preview.continuationId, preview.previewId);
  const latestDraftByContinuation = new Map<string, string>();
  const rawDrafts = previews !== null && typeof previews === 'object' && Array.isArray((previews as { latestDrafts?: unknown }).latestDrafts)
    ? (previews as { latestDrafts: { continuationId?: unknown; draftId?: unknown }[] }).latestDrafts
    : [];
  for (const draft of rawDrafts) {
    if (typeof draft.continuationId === 'string' && typeof draft.draftId === 'string') latestDraftByContinuation.set(draft.continuationId, draft.draftId);
  }
  const latestReviewByDraft = new Map<string, string>();
  const rawReviews = previews !== null && typeof previews === 'object' && Array.isArray((previews as { latestReviews?: unknown }).latestReviews)
    ? (previews as { latestReviews: { continuationId?: unknown; draftId?: unknown; reviewId?: unknown }[] }).latestReviews
    : [];
  for (const review of rawReviews) {
    if (typeof review.continuationId === 'string' && typeof review.draftId === 'string' && typeof review.reviewId === 'string') {
      latestReviewByDraft.set(`${review.continuationId}\u0000${review.draftId}`, review.reviewId);
    }
  }
  const items: FormalSlotItem[] = [];
  for (const callId of Object.keys(proposals)) {
    const proposal = proposals[callId];
    if (proposal === undefined || proposal.action !== FORMAL_ACTION) continue;
    const previewId = proposal.details?.previewId;
    const preview = previewId === undefined ? undefined : byId.get(previewId);
    const decision = decisions[callId];
    const decidedStatus = decision?.phase === undefined ? undefined : PHASE_STATUS[decision.phase];
    const replaced = decision?.phase === 'replaced';
    const plan = preview?.plan;
    if (preview !== undefined && plan === undefined) continue;
    const text = preview?.text;
    const base = {
      callId,
      previewId,
      ...(text === undefined ? {} : { text }),
      ...(plan === undefined ? {} : {
        chapterTitle: plan.chapterTitle,
        predecessorChapterId: plan.predecessorChapterId,
        predecessorRevisionId: plan.predecessorRevisionId,
        stateChanges: plan.stateChanges,
        knowledgeChanges: plan.knowledgeChanges ?? [],
        relationshipChanges: plan.relationshipChanges ?? [],
      }),
    };
    // 决定优先：即使预览不可用或已重启丢失，也不把已采用/已拒绝显示成待确认或不可用。
    if (decidedStatus !== undefined) {
      items.push({ ...base, status: decidedStatus });
      continue;
    }
    // 已被替换/不可用：只显示状态，不重复展示正文或计划。
    if (replaced) {
      items.push({ callId, previewId, status: 'none', reason: '这张卡已被新卡替换，不能提交' });
      continue;
    }
    if (preview === undefined) {
      items.push({ callId, previewId, status: 'none', reason: '预览不存在或不属于当前会话', canRecover: true });
      continue;
    }
    const latestDraft = latestDraftByContinuation.get(preview.continuationId);
    const latestReview = latestReviewByDraft.get(`${preview.continuationId}\u0000${preview.draftId}`);
    const latestPreview = latestByContinuation.get(preview.continuationId);
    const stalePlan = (latestDraft !== undefined && latestDraft !== preview.draftId)
      || (latestReview !== undefined && latestReview !== preview.reviewId)
      || (latestPreview !== undefined && latestPreview !== preview.previewId);
    const localStatus = results?.[callId]?.status;
    if (stalePlan) {
      if (localStatus === 'unconfirmed') {
        items.push({ ...base, status: 'unconfirmed', canRecover: true });
      } else {
        items.push({ ...base, status: 'none', reason: '这张卡对应的草稿、审核或试稿已更新，不能采用' });
      }
      continue;
    }
    items.push({ ...base, status: localStatus === 'unconfirmed' ? 'unconfirmed' : 'pending' });
  }
  return items;
}

/** UI 状态文案；「未采用」「结果待核对」不能显示成本轮成功。 */
export function formalStatusLabel(status: FormalSlotStatus): string {
  switch (status) {
    case 'adopted': return '已采用';
    case 'declined': return '未采用';
    case 'unconfirmed': return '结果待核对';
    case 'pending': return '待作者确认';
    default: return '不可用';
  }
}
