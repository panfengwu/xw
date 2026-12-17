import type { UnregisteredWriteRequest } from './ports.js';
import type { StageActionEvidence } from './stage-action-evidence.js';
import type { StageSpeechEvidence, StageSpeechResolvedItem, StageSpeechRetentionInput, StageSpeechScope } from './stage-speech.js';
import {
  actionRetentionScopeOf,
  parseActionRetentionsForService,
  parseTrialActions,
  projectTrialActions,
  readReviewTrialActions,
  readStoredTrialActions,
  sameVersionTrialActionsConflict,
  trialActionsSha256Payload,
} from './trial-action-retention.js';
import type { ActionRetentionPick } from './trial-action-retention.js';
import {
  parseStageTrialSpeechDraft,
  parseStageTrialSpeechVersionRecord,
  readStageTrialSpeechFromWork,
  stageTrialActorSpeechHasDuplicateHolder,
  stageTrialActorSpeechMaterial,
} from '../domain/stage-speech.js';
import type {
  StageTrialActorHeard,
  StageTrialActorSpeechMaterial,
  StageTrialSpeechDraft,
  StageTrialSpeechEntry,
  StageTrialSpeechItem,
  StageTrialSpeechRead,
  StageTrialSpeechRelation,
  StageTrialSpeechUtterance,
  StageTrialSpeechVersionRecord,
} from '../domain/stage-speech.js';
/**
 * 普通续写用例编排：选定并读回真实前章 → 冻结草稿版本 → 同版审核 → 试稿/正式采用。
 *
 * 这一层只做流程与证据核对：版本、哈希、原句、作者授权、提交顺序与回滚。
 * 文件的真实读写、沙箱、作者问答渠道都在端口之后；审美判断不属于程序。
 */

import {
  ADOPT_APPROVE_LABEL,
  checkAdoptionReadiness,
  checkAuthorAuthorization,
  checkPredecessorBinding,
  checkSameVersionReview,
  currentDraft,
  isCardActionAuthorization,
  isStageTrialPreviewText,
  nextDraftVersion,
  normalizeDraftText,
  parseStageTrialPreviewSource,
  parseStoredTrialInflight,
  pickCandidate,
  resolvePredecessor,
  sameTrialInflightMark,
  selectCurrentDraft,
  STAGE_TRIAL_PREVIEW_TEXT_MAX,
  stageTrialPreviewVersionId,
  trialInflightSha256Payload,
  validateReview,
} from '../domain/continuation.js';
import type {
  AdoptionAuthorization,
  CardActionAuthorization,
  AdoptionRecord,
  ContinuationRecord,
  DraftRecord,
  FrozenPredecessor,
  PredecessorCandidate,
  PreviewPlan,
  PreviewRecord,
  ReviewFinding,
  ReviewRecord,
  StageTrialPreviewSource,
  StageTrialPreviewSourceIdentity,
  TrialInflightMark,
  WorkRecord,
} from '../domain/continuation.js';
import {
  chaptersOfBranch,
  finalizeChapterText,
  joinPath,
  normalizeProjectDir,
  normalizeRelativePath,
  parseProjectIndex,
  planAdoption,
  projectRelativePath,
  PROJECT_INDEX_PATH,
  PROJECT_INDEX_VERSION,
  tipOfBranch,
  WORK_DIR,
  workPath,
} from '../domain/project.js';
import type { RelationshipChangeProposal } from '../domain/relationships.js';
import {
  parseStageHandoff,
  parseStageHandoffStamp,
  resolveStageHandoff,
  STAGE_HANDOFF_NOTE,
  STAGE_HANDOFF_PATH,
  stageSpeechTimingContentLeaks,
  validateStageHandoffTarget,
} from '../domain/stage-handoff.js';
import type { StageHandoffFact, StageHandoffFile, StageHandoffHeard, StageHandoffResolved, StageHandoffSaidFact, StageHandoffStamp } from '../domain/stage-handoff.js';
import {
  parseStageTrialBindRecord,
  STAGE_TRIAL_BIND_ID_PATTERN,
  STAGE_TRIAL_BIND_KIND,
  STAGE_TRIAL_BIND_NOTE,
  STAGE_TRIAL_BIND_VERSION,
  stageTrialBindPath,
} from '../domain/stage-trial-bind.js';
import type { StageTrialBindRecord } from '../domain/stage-trial-bind.js';
import {
  parseStageTrialSceneSnapshotExpected,
  sameStageTrialSceneSnapshot,
  trialSceneActorMap,
  trialSceneSnapshotBindingDigestPayload,
  trialSceneSnapshotSpeechDigestPayload,
} from './trial-scene-snapshot.js';
import type { StageTrialSceneActorMaterial, StageTrialSceneSnapshot } from './trial-scene-snapshot.js';
import { parseWorldSandbox } from '../domain/world-sandbox.js';
import type { WorldSandbox } from '../domain/world-sandbox.js';
import { findPlotlineParagraphs, normalizePlotlineTerms } from '../domain/plotlines.js';
import {
  CHARACTER_PROFILES_PATH,
  CHARACTER_PROFILE_SCENE_LIMIT,
  findCharacterProfiles,
  isProfileLabel,
  MAX_CHARACTER_PROFILES_CHARS,
  parseCharacterProfiles,
} from '../domain/character-profiles.js';
import {
  isPlotlineLedgerId,
  latestPlotlineCheckpoint,
  MAX_PLOTLINE_LEDGER_CHARS,
  parsePlotlineLedger,
  PLOTLINE_LEDGER_PATH,
} from '../domain/plotline-ledger.js';
import {
  applyRelationshipChanges,
  projectRelationships,
  relationshipRecordsOf,
} from '../domain/relationships.js';
import type {
  AppliedRelationshipChanges,
  RelationshipAspect,
  RelationshipEvent,
  RelationshipState,
  RelationshipTargetKnowledge,
} from '../domain/relationships.js';
import type { KnowledgeChangeProposal } from '../domain/knowledge.js';
import { ACTOR_CUT_START_TOPICS, ACTOR_CUT_TYPES, actorCutMarkerInfo, hasActorCutMarker } from '../domain/actor-cut.js';
import type { ActorCutType } from '../domain/actor-cut.js';
import {
  applyKnowledgeChanges,
  knowledgeRecordsOf,
  projectKnowledge,
  speechBindingOf,
} from '../domain/knowledge.js';
import type {
  AppliedKnowledgeChanges,
  KnowledgeAcquisition,
  KnowledgeBelief,
  KnowledgeEvent,
  KnowledgeMemory,
  KnowledgeState,
} from '../domain/knowledge.js';
import type { ChapterRecord, ProjectIndex, StateChangeProposal } from '../domain/project.js';
import {
  applyStoryChanges,
  deriveStoryState,
  projectHoldings,
  projectPromises,
  storyRecordsOf,
} from '../domain/story-records.js';
import type {
  AppliedStoryChanges,
  HoldingEvent,
  HoldingState,
  PromiseEvent,
  PromiseState,
  StoryBasis,
  StoryPromiseKind,
  StoryPromiseStatus,
  StoryRecord,
  StorySubjectKind,
  StoryUsable,
} from '../domain/story-records.js';
import {
  assembleSegments, EMPTY_SEGMENTS, MAX_SEGMENTS, MAX_SEGMENT_HISTORY_CHARS, MAX_SEGMENT_LENGTH, parseSegmentComposition,
} from '../domain/segment-composition.js';
import type { SegmentComposition, SegmentPart } from '../domain/segment-composition.js';
import type {
  AuthorAuthorityPort,
  CallContext,
  ClockPort,
  HasherPort,
  IdPort,
  WorkspacePort,
} from './ports.js';
import { worldSandboxPath, worldTaskKey } from './world-sandbox.js';

/** 单份草稿的上限，避免把明显的误操作整篇冻结进会话日志。 */
export const MAX_DRAFT_CHARS = 400_000;
/** 状态列举时最多读取的续写任务数。 */
const MAX_WORK_LIST = 50;
/** 工作记录格式版本。 */
const WORK_RECORD_VERSION = 1;
const CONTINUATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

/** 统一失败形状。 */
export interface Failure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly [key: string]: unknown;
}

function failure(code: string, message: string, extra?: Record<string, unknown>): Failure {
  return { ok: false, code, message, ...extra };
}

function isFailure(value: unknown): value is Failure {
  return typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === false;
}

function trialPreviewExcerpt(text: string): string {
  const normalized = text.replace(/\s+/gu, ' ').trim();
  const chars = [...normalized];
  return chars.length > 48 ? `${chars.slice(0, 48).join('')}…` : normalized;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonemptyText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function sha256Text(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value);
}

function reviewFindingShape(value: unknown): value is ReviewFinding {
  const item = objectRecord(value);
  if (item === undefined) return false;
  return (item.severity === 'blocking' || item.severity === 'advisory')
    && typeof item.quote === 'string' && typeof item.note === 'string';
}

function reviewRecordShape(value: unknown): value is ReviewRecord {
  const item = objectRecord(value);
  if (item === undefined || !Array.isArray(item.findings)
    || !item.findings.every(reviewFindingShape)) return false;
  return nonemptyText(item.reviewId) && nonemptyText(item.draftId)
    && sha256Text(item.draftTextSha256)
    && (item.verdict === 'pass' || item.verdict === 'blocked')
    && typeof item.summary === 'string' && typeof item.reviewedAt === 'string';
}

function draftRecordShape(value: unknown): value is DraftRecord {
  const item = objectRecord(value);
  if (item === undefined) return false;
  return nonemptyText(item.draftId) && nonemptyText(item.continuationId)
    && typeof item.version === 'number' && Number.isSafeInteger(item.version) && item.version > 0
    && typeof item.text === 'string' && sha256Text(item.textSha256)
    && typeof item.frozenAt === 'string';
}

function previewRecordShape(value: unknown): value is PreviewRecord {
  const item = objectRecord(value);
  if (item === undefined) return false;
  return nonemptyText(item.previewId) && nonemptyText(item.draftId)
    && sha256Text(item.draftTextSha256) && nonemptyText(item.reviewId)
    && nonemptyText(item.deliveredAt) && nonemptyText(item.sessionId);
}

function hasBlockingFinding(findings: unknown): boolean {
  return Array.isArray(findings)
    && findings.some(finding => objectRecord(finding)?.severity === 'blocking');
}

interface StageTrialLegacyPriorHeardCheck {
  readonly representable: boolean;
  readonly unrepresentable: readonly StageTrialLegacyPriorHeardLimitation[];
  readonly memoryCollision: 'not_evaluated';
}

function stageTrialLegacyPriorHeardCheck(
  actor: string,
  heard: readonly StageTrialActorHeard[],
): StageTrialLegacyPriorHeardCheck {
  const reasons: StageTrialLegacyPriorHeardLimitation[] = [];
  if (heard.some(item => item.channel === 'heard' && item.recognizedFrom === undefined)) {
    reasons.push('unidentified_source');
  }
  const seen = new Set<string>();
  let duplicate = false;
  for (const item of heard) {
    const key = JSON.stringify([item.channel, item.fragment, item.recognizedFrom ?? null]);
    if (seen.has(key)) duplicate = true;
    else seen.add(key);
  }
  if (duplicate) reasons.push('duplicate_occurrence');
  if (heard.some(item => item.channel === 'heard' && item.recognizedFrom === actor)) {
    reasons.push('self_source');
  }
  return {
    representable: reasons.length === 0,
    unrepresentable: reasons,
    memoryCollision: 'not_evaluated',
  };
}

function stageTrialActorSpeechSourceFailure(code: string): Failure {
  switch (code) {
    case 'stage_trial_bind_not_found':
      return failure('stage_trial_bind_not_found', '没有可读取的试读绑定任务');
    case 'stage_trial_bind_invalid':
      return failure('stage_trial_bind_invalid', '试读绑定或来源记录无效；未交出人物材料');
    case 'stage_trial_bind_stale':
      return failure('stage_trial_bind_stale', '试读绑定来源当前不可用或已变化；未交出人物材料');
    case 'stage_trial_bind_snapshot_mismatch':
      return failure('stage_trial_bind_snapshot_mismatch', '试读绑定原文快照不一致；未交出人物材料');
    case 'stage_trial_bind_action_invalid':
      return failure('stage_trial_bind_action_invalid', '试读绑定动作身份无效；未交出人物材料');
    case 'stage_trial_bind_io':
      return failure('stage_trial_bind_io', '读取试读绑定或来源失败；未交出人物材料');
    default:
      return failure('stage_trial_actor_speech_source_unavailable', '绑定版说听来源当前不可读取；未交出人物材料');
  }
}

/** 绑定版动作冷读的来源失败：只投影固定码与固定短句，不带路径、上游异常、引用或原文。 */
function stageTrialActorActionsSourceFailure(code: string): Failure {
  switch (code) {
    case 'stage_trial_bind_not_found':
      return failure('stage_trial_bind_not_found', '没有可读取的试读绑定任务');
    case 'stage_trial_bind_invalid':
      return failure('stage_trial_bind_invalid', '试读绑定或来源记录无效；未交出动作记录');
    case 'stage_trial_bind_stale':
      return failure('stage_trial_bind_stale', '试读绑定来源当前不可用或已变化；未交出动作记录');
    case 'stage_trial_bind_snapshot_mismatch':
      return failure('stage_trial_bind_snapshot_mismatch', '试读绑定原文快照不一致；未交出动作记录');
    case 'stage_trial_bind_action_invalid':
      return failure('stage_trial_bind_action_invalid', '试读绑定动作身份无效；未交出动作记录');
    case 'stage_trial_bind_io':
      return failure('stage_trial_bind_io', '读取试读绑定或来源失败；未交出动作记录');
    default:
      return failure('stage_trial_actor_actions_source_unavailable', '绑定版动作来源当前不可读取；未交出动作记录');
  }
}

/** 动作冷读的私有失败：只含固定 code 与固定短句。 */
function stageTrialActorActionsInvalid(): Failure {
  return failure('stage_trial_actor_actions_invalid', '绑定版按动作读取需要任务号、精确角色名和可选项目目录；未交出动作记录');
}

function countStringId(items: readonly unknown[], key: string, id: string): number {
  let count = 0;
  for (const item of items) {
    const record = objectRecord(item);
    if (record !== undefined && record[key] === id) count += 1;
  }
  return count;
}

function hasDuplicateStringId(items: readonly unknown[], key: string): boolean {
  const seen = new Set<string>();
  for (const item of items) {
    const record = objectRecord(item);
    const id = record?.[key];
    if (typeof id !== 'string' || id.length === 0) continue;
    if (seen.has(id)) return true;
    seen.add(id);
  }
  return false;
}

/** 正文版本哈希的规范化：换行风格不属于版本身份。 */
function normalizeChapterText(text: string): string {
  return text.replace(/\r\n?/gu, '\n');
}

/** 项目索引的读取结果。 */
interface LoadedIndex {
  readonly index: ProjectIndex;
  readonly version: string | undefined;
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
export type StageTrialSpeechReadResult = ({ readonly ok: true; readonly readOnly: true } & StageTrialSpeechRead) | Failure;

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
  readonly did: readonly { readonly text: string }[];
  readonly saw: readonly { readonly fragment: string; readonly recognizedFrom?: string }[];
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

export type SegmentInput = ContinuationInput & (
  | { readonly action: 'read'; readonly segmentId?: string; readonly refreshHabits?: boolean }
  | { readonly action: 'save'; readonly expectedRevision: number; readonly readToken: string; readonly segmentId?: string; readonly text: string }
  | { readonly action: 'recheck'; readonly expectedRevision: number; readonly readToken: string; readonly segmentId: string; readonly reason: string }
  | { readonly action: 'assemble'; readonly expectedRevision: number }
);

/** In-memory evidence that the host supplied the exact text to this session at this revision.
 * It is not author authorization. On restart the writer reads the persisted text again. */
export class SegmentReadGrants {
  private readonly grants = new Map<string, { scope: string; revision: number; segmentId: string | null }>();
  private readonly guided = new Set<string>();

  constructor(private readonly nonce: () => string) {}

  issue(scope: string, revision: number, segmentId: string | null, { localRecheck, refresh }: { localRecheck: boolean; refresh: boolean }) {
    if (this.grants.size >= 256) this.grants.delete(this.grants.keys().next().value ?? '');
    const readToken = this.nonce();
    this.grants.set(readToken, { scope, revision, segmentId });
    // A seam check sees only nearby prose. It cannot spend the first drafting delivery.
    const includeHabits = !localRecheck && (refresh || !this.guided.has(scope));
    if (includeHabits && !this.guided.has(scope)) {
      if (this.guided.size >= 256) this.guided.delete(this.guided.values().next().value ?? '');
      this.guided.add(scope);
    }
    return { readToken, includeHabits };
  }

  matches(token: string, scope: string, revision: number, segmentId: string | null): boolean {
    const grant = this.grants.get(token);
    return grant?.scope === scope && grant.revision === revision && grant.segmentId === segmentId;
  }

  consume(token: string): void { this.grants.delete(token); }
}

export type SegmentResult = Failure | (
  { readonly ok: true; readonly continuationId: string; readonly revision: number } & (
    | { readonly action: 'read'; readonly part: SegmentPart | null; readonly preceding: SegmentPart | null;
      readonly parts: readonly Omit<SegmentPart, 'text'>[]; readonly pending: readonly string[];
      readonly readToken: string; readonly includeHabits: boolean; readonly currentDraftId?: string }
    | { readonly action: 'save' | 'recheck'; readonly segmentId: string; readonly pending: readonly string[]; readonly hidesPreview: boolean }
    | { readonly action: 'assemble'; readonly draftId: string; readonly textSha256: string; readonly text: string; readonly reused: boolean }
  )
);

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
  readonly suspended?: { readonly code: string; readonly message: string; readonly at: string };
}

function summarizeContinuation(record: ContinuationRecord): ContinuationSummary {
  return {
    continuationId: record.continuationId,
    projectId: record.projectId,
    branchId: record.branchId,
    branchTitle: record.branchTitle,
    predecessor: {
      chapterId: record.predecessor.chapterId,
      title: record.predecessor.title,
      order: record.predecessor.order,
      revisionId: record.predecessor.revisionId,
      file: record.predecessor.file,
      textSha256: record.predecessor.textSha256,
    },
    createdAt: record.createdAt,
    status: record.status,
    ...record.suspended === undefined ? {} : { suspended: record.suspended },
  };
}

/** 草稿摘要（不含正文）。 */
export interface DraftSummary {
  readonly draftId: string;
  readonly version: number;
  readonly textSha256: string;
  readonly charCount: number;
  readonly frozenAt: string;
  readonly review?: { readonly reviewId: string; readonly verdict: 'pass' | 'blocked' };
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

function summarizeWork(record: WorkRecord, currentDraftId: string | undefined): {
  readonly drafts: readonly DraftSummary[];
  readonly reviews: readonly ReviewSummary[];
  readonly previews: readonly PreviewSummary[];
  readonly adoption?: AdoptionSummary;
} {
  const drafts = record.drafts
    .slice()
    .sort((left, right) => left.version - right.version)
    .map(draft => {
      const review = record.reviews.filter(item => item.draftId === draft.draftId
        && item.draftTextSha256 === draft.textSha256).at(-1);
      return {
        draftId: draft.draftId,
        version: draft.version,
        textSha256: draft.textSha256,
        charCount: draft.text.length,
        frozenAt: draft.frozenAt,
        ...review === undefined ? {} : { review: { reviewId: review.reviewId, verdict: review.verdict } },
      };
    });
  const reviews = record.reviews.map(review => ({
    reviewId: review.reviewId,
    draftId: review.draftId,
    verdict: review.verdict,
    summary: review.summary,
    findings: review.findings,
    reviewedAt: review.reviewedAt,
  }));
  const previews = record.previews.map(preview => ({
    previewId: preview.previewId,
    draftId: preview.draftId,
    reviewId: preview.reviewId,
    deliveredAt: preview.deliveredAt,
  }));
  void currentDraftId;
  return {
    drafts,
    reviews,
    previews,
    ...record.adoption === undefined ? {} : {
      adoption: {
        adoptionId: record.adoption.adoptionId,
        chapterId: record.adoption.chapterId,
        chapterOrder: record.adoption.chapterOrder,
        chapterTitle: record.adoption.chapterTitle,
        chapterFile: record.adoption.chapterFile,
        chapterRevisionId: record.adoption.chapterRevisionId,
        adoptedAt: record.adoption.adoptedAt,
      },
    },
  };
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
  readonly project: { readonly projectId: string; readonly title: string };
  readonly branch: { readonly id: string; readonly title: string };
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

interface PreparedStageTrialPreview {
  readonly source: StageTrialPreviewSource;
  readonly preview: PreviewRecord;
  readonly draft: DraftRecord;
  readonly review: ReviewRecord;
  readonly projectTitle: string;
  readonly branchTitle: string;
  readonly predecessorTitle: string;
  /** 选中审核上经校验的在途原文标注（quote 已规范为 LF）；旧审核/未标注省略。 */
  readonly trialInflight?: TrialInflightMark;
}

interface StageTrialPreviewCandidate extends PreparedStageTrialPreview {
  readonly candidateKey: string;
  readonly label: string;
  readonly baseLabel: string;
  readonly description: string;
  readonly deliveredAt: string;
}

interface StageTrialBindCandidate extends StageTrialPreviewCandidate {
  bindLabel: string;
  bindDescription: string;
}

interface PreparedStageTrialBindSource {
  readonly prepared: PreparedStageTrialPreview;
  readonly predecessor: FrozenPredecessor;
  /** 同一次已复核读取的源工作记录；不得再按 continuationId 从磁盘另读一次。 */
  readonly sourceWork: PreparedWork;
}

function sameStageTrialPresentation(
  left: PreparedStageTrialPreview,
  right: PreparedStageTrialPreview,
): boolean {
  return left.source.versionId === right.source.versionId
    && left.source.previewId === right.source.previewId
    && left.preview.previewId === right.preview.previewId
    && left.preview.draftId === right.preview.draftId
    && left.preview.draftTextSha256 === right.preview.draftTextSha256
    && left.preview.reviewId === right.preview.reviewId
    && left.preview.sessionId === right.preview.sessionId
    && left.preview.deliveredAt === right.preview.deliveredAt
    && sameTrialInflightMark(left.trialInflight, right.trialInflight)
    && (left.preview.trialInflightSha256 ?? null) === (right.preview.trialInflightSha256 ?? null)
    && left.projectTitle === right.projectTitle
    && left.branchTitle === right.branchTitle
    && left.predecessorTitle === right.predecessorTitle;
}

function sameStageTrialPreviewSource(
  left: StageTrialPreviewSource,
  right: StageTrialPreviewSource,
): boolean {
  return left.kind === right.kind
    && left.version === right.version
    && left.versionId === right.versionId
    && left.projectId === right.projectId
    && left.projectDir === right.projectDir
    && left.branchId === right.branchId
    && left.predecessor.chapterId === right.predecessor.chapterId
    && left.predecessor.revisionId === right.predecessor.revisionId
    && left.predecessor.order === right.predecessor.order
    && left.sourceContinuationId === right.sourceContinuationId
    && left.previewId === right.previewId
    && left.draftId === right.draftId
    && left.draftTextSha256 === right.draftTextSha256
    && left.reviewId === right.reviewId;
}

function sameFrozenPredecessor(left: FrozenPredecessor, right: FrozenPredecessor): boolean {
  return left.chapterId === right.chapterId
    && left.revisionId === right.revisionId
    && left.title === right.title
    && left.file === right.file
    && left.order === right.order
    && left.textSha256 === right.textSha256;
}

/** 同一动作的两次准备结果是否选了同一任务范围、版本、卡、原文；不比较独立生成的 createdAt。 */
function sameStageTrialBindSelection(left: StageTrialBindRecord, right: StageTrialBindRecord): boolean {
  return left.kind === right.kind
    && left.version === right.version
    && left.trialTaskId === right.trialTaskId
    && left.action.key === right.action.key
    && left.action.sessionId === right.action.sessionId
    && left.action.callId === right.action.callId
    && left.project.projectId === right.project.projectId
    && left.project.projectDir === right.project.projectDir
    && left.project.projectTitle === right.project.projectTitle
    && left.project.branchId === right.project.branchId
    && left.project.branchTitle === right.project.branchTitle
    && sameFrozenPredecessor(left.project.predecessor, right.project.predecessor)
    && sameStageTrialPreviewSource(left.source, right.source)
    && left.card.previewId === right.card.previewId
    && left.card.sessionId === right.card.sessionId
    && left.card.deliveredAt === right.card.deliveredAt
    && left.text === right.text
    && left.textSha256 === right.textSha256
    && left.charCount === right.charCount
    && left.experiencesReady === right.experiencesReady
    && left.experiencesStatus === right.experiencesStatus
    && left.note === right.note;
}

function bindDisplayText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function bindDifferenceFragment(left: readonly string[], right: readonly string[]): string {
  const limit = Math.min(left.length, right.length);
  let common = 0;
  while (common < limit && left[common] === right[common]) common += 1;
  const start = Math.max(0, common - 16);
  const end = Math.min(left.length, common + 16);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < left.length ? '…' : '';
  return `${prefix}${left.slice(start, end).join('')}${suffix}`;
}

function bindShortTail(value: string, length = 6): string {
  return value.length > length ? value.slice(-length) : value;
}

function bindTextExcerpt(text: string, limit: number): string {
  const chars = [...bindDisplayText(text)];
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : chars.join('');
}

function signalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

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
export type StorySourceStatus =
  | 'verified'
  | 'unverified'
  | 'chapter_missing'
  | 'file_unreadable'
  | 'file_changed'
  | 'quote_missing';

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
export type ActorKnowledgeQueryResult = KnowledgeQueryResult & { readonly atCut?: readonly string[] };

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

/** 演员内部认知和旧话交还共用的 withheld 判据；普通 queryKnowledge 角色视图保持原有行为。 */
function actorKnowledgeWithheld(
  state: KnowledgeState,
  acquiredAt: KnowledgeBasisView,
  updatedAt: KnowledgeBasisView | undefined,
): NonNullable<KnowledgeView['withheld']> | undefined {
  const acquiredPerceived = state.acquired.perceivedText;
  const sourceUnverified = acquiredAt.stale || (updatedAt !== undefined && updatedAt.stale)
    // 取用只能是最初本人感知片段；它必须原样包含在已核实的最初依据里。
    || (acquiredPerceived !== undefined && !state.acquired.basis.quote.includes(acquiredPerceived));
  return sourceUnverified
    ? 'source_unverified'
    : state.memory === 'forgot'
      ? 'forgotten'
      : acquiredPerceived === undefined
        ? 'missing_perceived_text'
        : undefined;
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
export type CharacterProfileNoteView = CharacterProfileNoteIdentity & (
  | { readonly status: 'verified'; readonly observation: string; readonly basis: StoryBasisView; readonly counterpart?: string }
  | { readonly status: 'needs_review'; readonly reason: StorySourceStatus }
);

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
  readonly person?: { readonly id: string; readonly name: string };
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
export type PlotlineLedgerRow = PlotlineLedgerRowIdentity & (
  | { readonly status: 'verified'; readonly basis: StoryBasisView; readonly progress: string; readonly pending: readonly string[] | null }
  | { readonly status: 'needs_review'; readonly reason: StorySourceStatus | 'anchor_mismatch' }
);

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
  readonly branches: readonly { readonly id: string; readonly title: string; readonly dir: string }[];
}

/** 分页/边界用的内部辅助结果。 */
type PreparedWork = {
  readonly record: WorkRecord;
  readonly projectDir: string;
  readonly text: string;
  /** 工作记录文件版本；条件更新用它防止并发覆盖。 */
  readonly version: string | undefined;
};

interface TaskLockEntry {
  tail: Promise<void>;
  waiters: number;
}

/** 任务级写入锁：起草、审核、试稿、采用共用，避免并发覆盖工作记录或正式提交。 */
const taskLocks = new Map<string, TaskLockEntry>();

/**
 * 串行执行同一续写任务的写操作。
 * @param key 任务键（工作区 + 项目目录 + 续写任务）。
 * @param run 临界区逻辑。
 * @returns 临界区结果。
 */
async function withTaskLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const entry = taskLocks.get(key) ?? { tail: Promise.resolve(), waiters: 0 };
  entry.waiters += 1;
  taskLocks.set(key, entry);
  const settled = entry.tail.then(run, run);
  entry.tail = settled.then(() => undefined, () => undefined);
  try {
    return await settled;
  } finally {
    entry.waiters -= 1;
    if (entry.waiters === 0 && taskLocks.get(key) === entry) taskLocks.delete(key);
  }
}

/**
 * 同一宿主、工作区、项目和动作身份的绑定调用共享一次在途决定。
 * 这不持久化取消记录，也不把不同根、不同意图或已完成后的新调用合并。
 */
const stageTrialBindFlights = new Map<string, Promise<StageTrialBindResult>>();

async function withStageTrialBindFlight(
  key: string,
  run: () => Promise<StageTrialBindResult>,
): Promise<{ readonly leader: boolean; readonly result: StageTrialBindResult }> {
  const existing = stageTrialBindFlights.get(key);
  if (existing !== undefined) return { leader: false, result: await existing };
  let promise: Promise<StageTrialBindResult> | undefined;
  promise = (async () => {
    try {
      return await run();
    } finally {
      if (stageTrialBindFlights.get(key) === promise) stageTrialBindFlights.delete(key);
    }
  })();
  stageTrialBindFlights.set(key, promise);
  return { leader: true, result: await promise };
}

/** 一次查询的可见范围：支线与前章序号。 */
interface StoryScopeRange {
  readonly branchId?: string;
  readonly throughOrder?: number;
}

function chapterOf(index: ProjectIndex, chapterId: string) {
  return index.chapters.find(chapter => chapter.id === chapterId);
}

/** 本次查询实际读到的来源文件；按 chapterId 缓存，不扫未命中的章节。 */
interface StorySourceCheck {
  readonly status: 'verified' | 'chapter_missing' | 'file_unreadable' | 'file_changed';
  readonly text?: string;
  readonly message?: string;
}

type StorySourceChecks = ReadonlyMap<string, StorySourceCheck>;

function basisView(index: ProjectIndex, basis: StoryBasis, checks?: StorySourceChecks): StoryBasisView {
  const chapter = chapterOf(index, basis.chapterId);
  const revisionMatches = chapter !== undefined && chapter.revisionId === basis.revisionId;
  const check = checks?.get(basis.chapterId);
  let sourceStatus: StorySourceStatus;
  let sourceMessage: string | undefined;
  if (check === undefined) {
    sourceStatus = revisionMatches ? 'unverified' : 'file_changed';
    sourceMessage = revisionMatches ? '本次没有核对来源文件' : '记录依据版本与索引登记不一致';
  } else if (check.status !== 'verified') {
    sourceStatus = check.status;
    sourceMessage = check.status === 'chapter_missing'
      ? '索引里找不到这一章'
      : check.status === 'file_unreadable'
        ? `来源文件读不到${check.message === undefined ? '' : `：${check.message}`}`
        : '来源正文已改动或依据版本与索引不一致';
  } else if (!revisionMatches) {
    sourceStatus = 'file_changed';
    sourceMessage = '记录依据版本与索引登记不一致';
  } else if (check.text !== undefined && !check.text.includes(basis.quote)) {
    sourceStatus = 'quote_missing';
    sourceMessage = '原句不在当前来源正文里';
  } else {
    sourceStatus = 'verified';
  }
  return {
    chapterId: basis.chapterId,
    revisionId: basis.revisionId,
    quote: basis.quote,
    ...(chapter === undefined ? {} : {
      chapterTitle: chapter.title,
      chapterOrder: chapter.order,
      branchId: chapter.branchId,
    }),
    revisionMatches,
    sourceStatus,
    ...(sourceMessage === undefined ? {} : { sourceMessage }),
    stale: sourceStatus !== 'verified',
  };
}

function recordInScope(index: ProjectIndex, basis: StoryBasis, range: StoryScopeRange): boolean {
  const chapter = chapterOf(index, basis.chapterId);
  // 没有前章范围时保留索引里找不到章节的旧记录，让查询把它标成待核；
  // 一旦有支线/前章范围，就无法判断它是否属于本场，不能带入。
  if (chapter === undefined) return range.branchId === undefined && range.throughOrder === undefined;
  if (range.branchId !== undefined && chapter.branchId !== range.branchId) return false;
  if (range.throughOrder !== undefined && chapter.order > range.throughOrder) return false;
  return true;
}

type SpeechBindingMatch = 'none' | 'partial' | 'complete' | 'unverified';

/** 把人物所知记录与指定旧任务的显式发言按稳定身份键对齐。 */
function speechBindingMatch(
  index: ProjectIndex,
  record: KnowledgeEvent,
  speech: StageHandoffSaidFact,
  sourceContinuationId: string,
  branchId: string,
): SpeechBindingMatch {
  const binding = speechBindingOf(record);
  if (!binding.present || record.holder !== speech.speaker) return 'none';
  if (binding.speechId !== undefined && binding.speechId !== speech.speechId) return 'none';
  if (binding.eventId !== undefined && binding.eventId !== speech.eventId) return 'none';
  if (binding.continuationId !== undefined && binding.continuationId !== sourceContinuationId) return 'none';
  const recordBranch = record.branchId ?? chapterOf(index, record.basis.chapterId)?.branchId;
  if (recordBranch !== undefined && recordBranch !== branchId) return 'none';
  if (!binding.complete) return 'partial';
  return recordBranch === undefined ? 'unverified' : 'complete';
}

function queryTerms(...groups: readonly (readonly string[] | undefined)[]): readonly string[] {
  const terms: string[] = [];
  for (const group of groups) {
    for (const value of group ?? []) {
      const trimmed = value.trim().toLowerCase();
      if (trimmed.length > 0 && !terms.includes(trimmed)) terms.push(trimmed);
    }
  }
  return terms;
}

function matchesTerms(fields: readonly (string | undefined)[], terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const haystack = fields.filter((field): field is string => typeof field === 'string' && field.length > 0).join('\n').toLowerCase();
  return terms.some(term => haystack.includes(term));
}

function holdingMatches(holding: HoldingState, terms: readonly string[]): boolean {
  return matchesTerms([
    holding.subject,
    holding.subjectKind,
    holding.owner?.value,
    holding.holder?.value,
    holding.usable?.value,
    holding.condition?.value,
    holding.state.value,
  ], terms);
}

function promiseMatches(promise: PromiseState, terms: readonly string[]): boolean {
  return matchesTerms([
    promise.promiseKind,
    promise.promisor,
    promise.promisee,
    promise.content,
    promise.terms,
    promise.note,
    promise.doneBy,
    promise.status,
  ], terms);
}

function knowledgeMatches(knowledge: KnowledgeState, terms: readonly string[]): boolean {
  return matchesTerms([
    knowledge.holder,
    knowledge.content,
    knowledge.acquisition,
    knowledge.belief,
    knowledge.memory,
    knowledge.perceivedText,
    knowledge.source,
    ...knowledge.topics,
  ], terms);
}

function eventBaseView(index: ProjectIndex, event: HoldingEvent | PromiseEvent, checks: StorySourceChecks): StoryBasisView {
  return basisView(index, event.basis, checks);
}

function viewHolding(index: ProjectIndex, holding: HoldingState, includeHistory: boolean, checks: StorySourceChecks): StoryHoldingView {
  const latest = basisView(index, holding.state.basis, checks);
  const history = includeHistory
    ? holding.events.map((event): StoryHoldingEventView => ({
      recordId: event.recordId,
      kind: 'holding',
      changes: event.changes,
      basis: eventBaseView(index, event, checks),
      ...(event.previousRecordId === undefined ? {} : { previousRecordId: event.previousRecordId }),
    }))
    : undefined;
  const stale = latest.stale
    || (holding.owner !== undefined && basisView(index, holding.owner.basis, checks).stale)
    || (holding.holder !== undefined && basisView(index, holding.holder.basis, checks).stale)
    || (holding.usable !== undefined && basisView(index, holding.usable.basis, checks).stale)
    || (holding.condition !== undefined && basisView(index, holding.condition.basis, checks).stale)
    || (includeHistory && holding.events.some(event => basisView(index, event.basis, checks).stale));
  return {
    holdingId: holding.holdingId,
    recordId: holding.events.at(-1)?.recordId ?? holding.state.recordId,
    subject: holding.subject,
    subjectKind: holding.subjectKind,
    ...(holding.owner === undefined ? {} : {
      owner: { value: holding.owner.value, recordId: holding.owner.recordId, basis: basisView(index, holding.owner.basis, checks) },
    }),
    ...(holding.holder === undefined ? {} : {
      holder: { value: holding.holder.value, recordId: holding.holder.recordId, basis: basisView(index, holding.holder.basis, checks) },
    }),
    ...(holding.usable === undefined ? {} : {
      usable: { value: holding.usable.value, recordId: holding.usable.recordId, basis: basisView(index, holding.usable.basis, checks) },
    }),
    ...(holding.condition === undefined ? {} : {
      condition: { value: holding.condition.value, recordId: holding.condition.recordId, basis: basisView(index, holding.condition.basis, checks) },
    }),
    state: { value: holding.state.value, recordId: holding.state.recordId, basis: latest },
    latest,
    stale,
    historyCount: holding.events.length,
    ...(history === undefined ? {} : { history }),
  };
}

function viewPromise(
  index: ProjectIndex,
  promise: PromiseState,
  includeHistory: boolean,
  range: StoryScopeRange,
  checks: StorySourceChecks,
): StoryPromiseView {
  const first = promise.events[0];
  const last = promise.events.at(-1);
  const since = first === undefined ? basisView(index, promise.statusSince.basis, checks) : basisView(index, first.basis, checks);
  const statusSince = basisView(index, promise.statusSince.basis, checks);
  // 结清状态在索引里仍是 fulfilled/broken/waived；只有结清依据核不上来时才标待核。
  // 不擅自把状态改回 open，也不让这条承诺从待办里消失。
  const statusReview: 'verified' | 'needs_review' = promise.status !== 'open' && statusSince.stale
    ? 'needs_review'
    : 'verified';
  const pendingLike = promise.status === 'open' || statusReview === 'needs_review';
  const sinceChapter = first === undefined ? chapterOf(index, promise.statusSince.basis.chapterId) : chapterOf(index, first.basis.chapterId);
  const openForChapters = pendingLike && range.throughOrder !== undefined && sinceChapter !== undefined
    ? Math.max(0, range.throughOrder - sinceChapter.order)
    : undefined;
  const history = includeHistory
    ? promise.events.map((event): StoryPromiseEventView => ({
      recordId: event.recordId,
      kind: 'promise',
      promiseId: event.promiseId,
      promiseKind: event.promiseKind,
      promisor: event.promisor,
      promisee: event.promisee,
      content: event.content,
      ...(event.terms === undefined ? {} : { terms: event.terms }),
      status: event.status,
      ...(event.note === undefined ? {} : { note: event.note }),
      ...(event.doneBy === undefined ? {} : { doneBy: event.doneBy }),
      basis: eventBaseView(index, event, checks),
      ...(event.previousRecordId === undefined ? {} : { previousRecordId: event.previousRecordId }),
    }))
    : undefined;
  return {
    recordId: last?.recordId ?? promise.promiseId,
    promiseId: promise.promiseId,
    promiseKind: promise.promiseKind,
    promisor: promise.promisor,
    promisee: promise.promisee,
    content: promise.content,
    ...(promise.terms === undefined ? {} : { terms: promise.terms }),
    status: promise.status,
    statusReview,
    since,
    statusSince,
    ...(promise.note === undefined ? {} : { note: promise.note }),
    ...(promise.doneBy === undefined ? {} : { doneBy: promise.doneBy }),
    ...(openForChapters === undefined ? {} : { openForChapters }),
    stale: since.stale || statusSince.stale
      || (includeHistory && promise.events.some(event => basisView(index, event.basis, checks).stale)),
    historyCount: promise.events.length,
    ...(history === undefined ? {} : { history }),
  };
}

/** 预览阶段先核对故事记录候选：原句存在、记录身份找得到、状态合法。 */
function checkStoryChanges(
  index: ProjectIndex,
  branchId: string,
  changes: readonly StateChangeProposal[],
  text: string,
): { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string } {
  for (const change of changes) {
    const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
    const label = change.subject ?? change.key ?? change.content ?? change.recordId ?? '故事记录';
    if (quote.length === 0 || !text.includes(quote)) {
      return { ok: false, code: 'state_basis_missing', message: `故事记录 ${JSON.stringify(label)} 的依据句没有原样出现在这一版正文里：${quote}` };
    }
  }
  const records = storyRecordsOf(index);
  const used = new Set(records.map(record => record.recordId));
  let sequence = 0;
  const applied = applyStoryChanges(records, changes, { chapterId: 'preview', revisionId: 'preview', quote: '' }, branchId, kind => {
    let id: string;
    do {
      sequence += 1;
      id = `preview:${kind === 'holding' ? 'h' : 'p'}${String(sequence)}`;
    } while (used.has(id));
    used.add(id);
    return id;
  });
  return applied.ok ? { ok: true } : { ok: false, code: applied.code, message: applied.message };
}

/** 预览阶段先核对人物所知候选：原句存在、字段合法、要更新的认知找得到。 */
function checkKnowledgeChanges(
  index: ProjectIndex,
  branchId: string,
  changes: readonly KnowledgeChangeProposal[],
  text: string,
): { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string } {
  for (const change of changes) {
    const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
    const label = change.holder ?? change.recordId ?? change.knowledgeId ?? '人物所知';
    if (quote.length === 0 || !text.includes(quote)) {
      return { ok: false, code: 'state_basis_missing', message: `人物所知 ${JSON.stringify(label)} 的依据句没有原样出现在这一版正文里：${quote}` };
    }
  }
  const records = knowledgeRecordsOf(index);
  const used = new Set(records.map(record => record.recordId));
  let sequence = 0;
  const applied = applyKnowledgeChanges(records, changes, { chapterId: 'preview', revisionId: 'preview', quote: '' }, branchId, () => {
    let id: string;
    do {
      sequence += 1;
      id = `preview:k${String(sequence)}`;
    } while (used.has(id));
    used.add(id);
    return id;
  });
  return applied.ok ? { ok: true } : { ok: false, code: applied.code, message: applied.message };
}

/** 恢复时按同一章、同一支线、同一候选重新推出应该提交的人物所知事件。 */
function expectedKnowledgeEventsForChapter(
  index: ProjectIndex,
  branchId: string,
  chapterId: string,
  revisionId: string,
  changes: readonly KnowledgeChangeProposal[],
): { readonly ok: true; readonly applied: AppliedKnowledgeChanges } | { readonly ok: false; readonly code: string; readonly message: string } {
  const records = knowledgeRecordsOf(index).filter(record => record.basis.chapterId !== chapterId);
  const used = new Set(records.map(record => record.recordId));
  let sequence = 0;
  const applied = applyKnowledgeChanges(records, changes, { chapterId, revisionId, quote: '' }, branchId, () => {
    let id: string;
    do {
      sequence += 1;
      id = `${chapterId}:k${String(sequence)}`;
    } while (used.has(id));
    used.add(id);
    return id;
  });
  return applied.ok ? { ok: true, applied } : { ok: false, code: applied.code, message: applied.message };
}

/** 预览阶段核对关系变化候选：原句、targetPerception 和要更新的关系。 */
function checkRelationshipChanges(
  index: ProjectIndex,
  branchId: string,
  changes: readonly RelationshipChangeProposal[],
  text: string,
): { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string } {
  for (const change of changes) {
    const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
    if (quote.length === 0 || !text.includes(quote)) {
      return { ok: false, code: 'state_basis_missing', message: `关系变化 ${JSON.stringify(change.holder ?? change.recordId ?? '记录')} 的依据句没有原样出现在这一版正文里：${quote}` };
    }
  }
  const records = relationshipRecordsOf(index);
  const used = new Set(records.map(record => record.recordId));
  let sequence = 0;
  const applied = applyRelationshipChanges(records, changes, { chapterId: 'preview', revisionId: 'preview', quote: '' }, branchId, () => {
    let id: string;
    do {
      sequence += 1;
      id = `preview:r${String(sequence)}`;
    } while (used.has(id));
    used.add(id);
    return id;
  });
  return applied.ok ? { ok: true } : { ok: false, code: applied.code, message: applied.message };
}

/** 恢复时按同一章、同一支线、同一候选重新推出应该提交的关系事件。 */
function expectedRelationshipEventsForChapter(
  index: ProjectIndex,
  branchId: string,
  chapterId: string,
  revisionId: string,
  changes: readonly RelationshipChangeProposal[],
): { readonly ok: true; readonly applied: AppliedRelationshipChanges } | { readonly ok: false; readonly code: string; readonly message: string } {
  const records = relationshipRecordsOf(index).filter(record => record.basis.chapterId !== chapterId);
  const used = new Set(records.map(record => record.recordId));
  let sequence = 0;
  const applied = applyRelationshipChanges(records, changes, { chapterId, revisionId, quote: '' }, branchId, () => {
    let id: string;
    do {
      sequence += 1;
      id = `${chapterId}:r${String(sequence)}`;
    } while (used.has(id));
    used.add(id);
    return id;
  });
  return applied.ok ? { ok: true, applied } : { ok: false, code: applied.code, message: applied.message };
}

/** 恢复时按同一章、同一支线、同一候选重新推出应该提交的故事记录事件。 */
function expectedStoryEventsForChapter(
  index: ProjectIndex,
  branchId: string,
  chapterId: string,
  revisionId: string,
  changes: readonly StateChangeProposal[],
): { readonly ok: true; readonly applied: AppliedStoryChanges } | { readonly ok: false; readonly code: string; readonly message: string } {
  const records = storyRecordsOf(index).filter(record => record.basis.chapterId !== chapterId);
  const used = new Set(records.map(record => record.recordId));
  let sequence = 0;
  const applied = applyStoryChanges(records, changes, { chapterId, revisionId, quote: '' }, branchId, kind => {
    let id: string;
    do {
      sequence += 1;
      id = `${chapterId}:${kind === 'holding' ? 'h' : 'p'}${String(sequence)}`;
    } while (used.has(id));
    used.add(id);
    return id;
  });
  return applied.ok ? { ok: true, applied } : { ok: false, code: applied.code, message: applied.message };
}

function compareByChapterThenSubject(
  left: { readonly latest: StoryBasisView; readonly subject: string },
  right: { readonly latest: StoryBasisView; readonly subject: string },
): number {
  const leftOrder = left.latest.chapterOrder ?? 0;
  const rightOrder = right.latest.chapterOrder ?? 0;
  if (leftOrder !== rightOrder) return rightOrder - leftOrder;
  return left.subject.localeCompare(right.subject, 'zh-CN');
}

/**
 * 普通续写应用服务。所有方法返回可 JSON 序列化的结果，失败用 `ok:false` 与稳定 `code`。
 */
export class WritingService {
  constructor(
    private readonly ports: {
      readonly author: AuthorAuthorityPort;
      readonly clock: ClockPort;
      readonly ids: IdPort;
      readonly hasher: HasherPort;
    },
    private readonly options: {
      readonly stageTrialOnly?: boolean;
      /** 仅 stage 试读：与 actor 工具共用的本场内存证据；不写工作记录。 */
      readonly stageSpeech?: StageSpeechEvidence;
      /** 仅 stage 试读：与 actor 工具共用的内存动作引用登记器；不写盘。 */
      readonly stageActions?: StageActionEvidence;
    } = {},
  ) {}

  /** 只有独立只试读预设才启用指定旧任务交接。 */
  private get stageHandoffEnabled(): boolean {
    return this.options.stageTrialOnly === true;
  }

  private normalizeProjectDir(input: string | undefined): { readonly ok: true; readonly dir: string } | Failure {
    const normalized = normalizeProjectDir(input);
    if (!normalized.ok) return failure('invalid_project_dir', `项目目录不合法：${normalized.reason}`);
    return { ok: true, dir: normalized.path };
  }

  private async loadIndex(workspace: WorkspacePort, projectDir: string): Promise<({ ok: true } & LoadedIndex) | Failure> {
    const path = joinPath(projectDir, PROJECT_INDEX_PATH);
    const read = await workspace.readText(path);
    if (!read.ok) {
      if (read.code === 'not_found') {
        return failure(
          'project_not_initialized',
          `没有找到作品索引 ${path}；请先用 writing_project_init 登记作品，或让作者确认项目目录`,
          { path },
        );
      }
      return failure('io_error', `读取作品索引失败：${read.message}`, { path });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(read.text) as unknown;
    } catch (error) {
      return failure('project_invalid', `作品索引不是合法 JSON：${String(error)}`, { path });
    }
    const parsed = parseProjectIndex(raw);
    if (!parsed.ok) {
      return failure('project_invalid', `作品索引校验失败：${parsed.errors.join('；')}`, {
        path,
        errors: parsed.errors,
      });
    }
    return { ok: true, index: parsed.index, version: read.version };
  }

  private async readChapterFile(
    workspace: WorkspacePort,
    projectDir: string,
    file: string,
  ): Promise<{ readonly text: string; readonly sha256: string } | null> {
    const read = await workspace.readText(joinPath(projectDir, file));
    if (!read.ok) return null;
    const text = normalizeChapterText(read.text);
    return { text, sha256: await this.ports.hasher.sha256(text) };
  }

  /**
   * 只读核对本次查询命中的来源章节：同一章只读一次，不扫全书。
   * 文件改动、读不到或索引里不存在都留给 basisView 标待核。
   */
  /** 人物所知的来源核对：两种视图共用同一套依据读取和判定，避免逐渐分叉。 */
  private async loadKnowledgeSourceChecks(
    ctx: CallContext,
    projectDir: string,
    index: ProjectIndex,
    states: readonly KnowledgeState[],
  ): Promise<StorySourceChecks> {
    return this.loadStorySourceChecks(ctx, projectDir, index, states.flatMap(state =>
      state.latest.recordId === state.acquired.recordId
        ? [state.acquired.basis]
        : [state.acquired.basis, state.latest.basis]));
  }

  /** 与普通 queryKnowledge 完全一致的知识依据视图（不读取来源正文以外的内容）。 */
  private knowledgeBasisView(index: ProjectIndex, sourceChecks: StorySourceChecks, basis: StoryBasis): KnowledgeBasisView {
    const chapter = chapterOf(index, basis.chapterId);
    const check = sourceChecks.get(basis.chapterId);
    const sourceStatus: KnowledgeBasisView['sourceStatus'] = check === undefined
      ? 'chapter_missing'
      : check.status === 'verified' && !(check.text?.includes(basis.quote) ?? false)
        ? 'quote_missing'
        : check.status;
    return {
      chapterId: basis.chapterId,
      ...(chapter === undefined ? {} : { chapterTitle: chapter.title, chapterOrder: chapter.order }),
      revisionId: basis.revisionId,
      revisionMatches: chapter !== undefined && chapter.revisionId === basis.revisionId,
      sourceStatus,
      stale: sourceStatus !== 'verified' || chapter === undefined || chapter.revisionId !== basis.revisionId,
    };
  }
  private async loadStorySourceChecks(
    ctx: CallContext,
    projectDir: string,
    index: ProjectIndex,
    bases: readonly StoryBasis[],
  ): Promise<StorySourceChecks> {
    const checks = new Map<string, StorySourceCheck>();
    for (const basis of bases) {
      if (checks.has(basis.chapterId)) continue;
      const chapter = chapterOf(index, basis.chapterId);
      if (chapter === undefined) {
        checks.set(basis.chapterId, { status: 'chapter_missing' });
        continue;
      }
      const read = await ctx.workspace.readText(joinPath(projectDir, chapter.file));
      if (!read.ok) {
        checks.set(basis.chapterId, { status: 'file_unreadable', message: read.message });
        continue;
      }
      const text = normalizeChapterText(read.text);
      const hash = await this.ports.hasher.sha256(text);
      if (hash !== chapter.revisionId) {
        checks.set(basis.chapterId, { status: 'file_changed' });
        continue;
      }
      checks.set(basis.chapterId, { status: 'verified', text });
    }
    return checks;
  }

  private async loadWork(
    workspace: WorkspacePort,
    projectDir: string,
    continuationId: string,
  ): Promise<PreparedWork | Failure> {
    if (!CONTINUATION_ID_PATTERN.test(continuationId)) {
      return failure('invalid_continuation_id', '续写任务 id 不合法');
    }
    const path = joinPath(projectDir, workPath(continuationId));
    const read = await workspace.readText(path);
    if (!read.ok) {
      if (read.code === 'not_found') {
        const bound = await workspace.stat(joinPath(projectDir, stageTrialBindPath(continuationId)));
        if (bound.ok && bound.exists && bound.kind === 'file') {
          return failure(
            'stage_trial_bound_task',
            '这是独立试读绑定任务号，不是普通续写任务；本步只接原文，人物尚不能接戏，也不能当普通任务继续',
            { continuationId },
          );
        }
        return failure('continuation_not_found', `没有续写任务 ${continuationId}，请重新调用 writing_begin`, { continuationId });
      }
      return failure('io_error', `读取续写任务失败：${read.message}`, { continuationId });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(read.text) as unknown;
    } catch (error) {
      return failure('continuation_invalid', `续写任务记录损坏：${String(error)}`, { continuationId });
    }
    const parsed = parseWorkRecord(raw);
    if (!parsed.ok) {
      return failure('continuation_invalid', `续写任务记录校验失败：${parsed.errors.join('；')}`, { continuationId });
    }
    if (parsed.record.continuation.projectDir !== projectDir) {
      return failure(
        'project_dir_mismatch',
        `续写任务登记的项目目录是 ${parsed.record.continuation.projectDir}，与本次调用的 ${projectDir} 不一致`,
        { continuationId },
      );
    }
    return { record: parsed.record, projectDir, text: read.text, version: read.version };
  }

  /** stage 试读入口读到 work 后立即核对任务身份；普通写作、正式采用、选源不走此防线。 */
  private stageTrialWorkIdentityFailure(work: PreparedWork, continuationId: string): Failure | null {
    if (this.options.stageTrialOnly !== true) return null;
    if (work.record.continuation.continuationId !== continuationId) {
      return failure('stage_trial_work_mismatch', '请求的续写任务与工作记录内的任务身份不一致；未读稿、未审核、未生成试稿，也未写文件');
    }
    return null;
  }

  /**
   * 只核对本次 stage 目标稿：安全跳过无关空槽，目标号必须唯一且归属本任务。
   * 返回的 drafts 只是本次计算的只读视图，原工作记录和全部非目标项不改。
   */
  private stageTrialDraftLookup(
    work: PreparedWork,
    continuationId: string,
    draftId: string,
  ): { readonly ok: true; readonly drafts: readonly DraftRecord[]; readonly target: DraftRecord | undefined } | { readonly ok: false; readonly failure: Failure } {
    const drafts = work.record.drafts.filter((item): item is DraftRecord => objectRecord(item) !== undefined);
    const targets = drafts.filter(item => item.draftId === draftId);
    if (targets.length > 1) {
      return {
        ok: false,
        failure: failure('stage_trial_draft_not_unique', '同一续写任务有多份相同稿号的草稿，无法唯一确认本次目标稿；未读稿、未审核、未生成试稿，也未写文件'),
      };
    }
    if (targets.length === 1 && targets[0]?.continuationId !== continuationId) {
      return {
        ok: false,
        failure: failure('stage_trial_draft_mismatch', '目标草稿登记的任务与请求的续写任务不一致；未读稿、未审核、未生成试稿，也未写文件'),
      };
    }
    return { ok: true, drafts, target: targets[0] };
  }

  private async saveWork(
    workspace: WorkspacePort,
    projectDir: string,
    record: WorkRecord,
    expectedVersion: string | undefined,
  ): Promise<Failure | null> {
    const path = joinPath(projectDir, workPath(record.continuation.continuationId));
    const write = await workspace.replaceFile(path, `${JSON.stringify(record, null, 2)}\n`, expectedVersion);
    if (!write.ok) {
      if (write.code === 'stale') {
        return failure('work_conflict', '续写工作记录在本次操作期间被其他写入改动；请重新读取任务后再操作', { path });
      }
      return failure('io_error', `写入续写工作记录失败：${write.message}`, { path });
    }
    return null;
  }

  private async checkPredecessor(
    workspace: WorkspacePort,
    work: PreparedWork,
  ): Promise<{ ok: true; index: ProjectIndex; version: string | undefined } | Failure> {
    const loaded = await this.loadIndex(workspace, work.projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    const chapter = index.chapters.find(item => item.id === work.record.continuation.predecessor.chapterId);
    const current = chapter === undefined ? null : await this.readChapterFile(workspace, work.projectDir, chapter.file);
    const check = checkPredecessorBinding(index, work.record.continuation, current?.sha256 ?? null);
    if (!check.ok) {
      return failure('predecessor_invalidated', check.message, {
        reason: check.code,
        continuationStatus: 'suspended',
      });
    }
    return { ok: true, index, version: loaded.version };
  }

  /**
   * 读取并严核旧任务的世界沙盘。只按交接文件里的 sourceContinuationId 精确读一个旧任务；
   * 不扫描目录、不猜最新、不读正文或其它旧稿。
   */
  private async resolveStageHandoffSource(
    ctx: CallContext,
    projectDir: string,
    handoff: StageHandoffFile,
    currentContinuationId: string | undefined,
  ): Promise<{ readonly ok: true; readonly resolved: StageHandoffResolved; readonly events: ReadonlyMap<string, WorldSandbox['events'][number]> } | Failure> {
    if (currentContinuationId !== undefined && handoff.sourceContinuationId === currentContinuationId) {
      return failure('stage_handoff_target_mismatch', '交接来源必须是旧任务，不能指向当前任务自己；请重新确认来源版本');
    }
    const source = await this.loadWork(ctx.workspace, projectDir, handoff.sourceContinuationId);
    if (isFailure(source)) {
      return failure('stage_handoff_source_unavailable', '来源旧任务不存在、不可用或已经结束；请重新确认来源版本', { cause: source.code });
    }
    const record = source.record.continuation;
    if (record.continuationId !== handoff.sourceContinuationId || record.status !== 'open') {
      return failure('stage_handoff_source_unavailable', '来源旧任务已结束、暂停或身份不符；请重新确认来源版本');
    }
    if (record.projectId !== handoff.projectId || record.branchId !== handoff.branchId
      || record.predecessor.chapterId !== handoff.chapterId || record.predecessor.revisionId !== handoff.revisionId) {
      return failure('stage_handoff_source_unavailable', '来源旧任务与交接文件的同作品/同支线/同章/同版本绑定不一致；请重新确认来源版本');
    }
    const path = worldSandboxPath(worldTaskKey({ continuationId: handoff.sourceContinuationId }, ctx.sessionId));
    const read = await ctx.workspace.readText(path);
    if (!read.ok) {
      return read.code === 'not_found'
        ? failure('stage_handoff_world_missing', '来源旧任务的旧沙盘文件不存在；请重新确认来源版本')
        : failure('stage_handoff_world_io', `读取来源旧沙盘失败：${read.message}；请重新确认来源版本`);
    }
    const digest = await this.ports.hasher.sha256(read.text);
    if (digest !== handoff.worldSha256) {
      return failure('stage_handoff_world_changed', '来源旧沙盘文件的字节哈希与交接文件不符；请重新确认来源版本，不能混用旧内容');
    }
    let raw: unknown;
    try {
      raw = JSON.parse(read.text) as unknown;
    } catch (error) {
      return failure('stage_handoff_world_invalid', '来源旧沙盘不是有效 JSON；请重新确认来源版本');
    }
    const parsed = parseWorldSandbox(raw);
    if (!parsed.ok) {
      return failure('stage_handoff_world_invalid', `来源旧沙盘校验失败：${parsed.message}；请重新确认来源版本`);
    }
    const resolved = resolveStageHandoff(handoff, parsed.sandbox);
    if (!resolved.ok) return failure(resolved.code, resolved.message);
    return {
      ok: true,
      resolved: resolved.resolved,
      events: new Map(parsed.sandbox.events.map(event => [event.id, event])),
    };
  }

  /** writing_begin 时解析可选手放交接；没有文件就是旧行为。 */
  private async beginStageHandoff(
    ctx: CallContext,
    projectDir: string,
    target: {
      readonly projectId: string;
      readonly branchId: string;
      readonly chapterId: string;
      readonly revisionId: string;
      readonly continuationId: string;
    },
  ): Promise<{ readonly ok: true; readonly handoff?: { readonly file: StageHandoffFile; readonly resolved: StageHandoffResolved; readonly stamp: StageHandoffStamp } } | Failure> {
    if (!this.stageHandoffEnabled) return { ok: true };
    const read = await ctx.workspace.readText(STAGE_HANDOFF_PATH);
    if (!read.ok) {
      if (read.code === 'not_found') return { ok: true };
      return failure('stage_handoff_io', `读取交接文件失败：${read.message}；请重新确认来源版本`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(read.text) as unknown;
    } catch (error) {
      return failure('stage_handoff_invalid', '交接文件不是有效 JSON；请重新确认来源版本');
    }
    const parsed = parseStageHandoff(raw);
    if (!parsed.ok) return failure(parsed.code, `${parsed.message}；请重新确认来源版本`);
    const checked = validateStageHandoffTarget(parsed.handoff, target);
    if (!checked.ok) return checked;
    const source = await this.resolveStageHandoffSource(ctx, projectDir, parsed.handoff, target.continuationId);
    if (!source.ok) return source;
    const digest = await this.ports.hasher.sha256(read.text);
    return {
      ok: true,
      handoff: {
        file: parsed.handoff,
        resolved: source.resolved,
        stamp: {
          handoffSha256: digest,
          sourceContinuationId: parsed.handoff.sourceContinuationId,
          worldSha256: parsed.handoff.worldSha256,
        },
      },
    };
  }

  /** 复核当前任务开始时的选择绑定；文件/来源一变动就要求重新开始，不静默换版。 */
  private async loadStageHandoffForTask(
    ctx: CallContext,
    projectDir: string,
    work: PreparedWork,
  ): Promise<{ readonly ok: true; readonly handoff?: { readonly file: StageHandoffFile; readonly resolved: StageHandoffResolved; readonly events: ReadonlyMap<string, WorldSandbox['events'][number]> } } | Failure> {
    if (!this.stageHandoffEnabled) return { ok: true };
    const record = work.record.continuation;
    const target = {
      projectId: record.projectId,
      branchId: record.branchId,
      chapterId: record.predecessor.chapterId,
      revisionId: record.predecessor.revisionId,
      continuationId: record.continuationId,
    };
    const stamp = work.record.stageHandoff;
    const read = await ctx.workspace.readText(STAGE_HANDOFF_PATH);
    if (!read.ok) {
      if (read.code === 'not_found' && stamp === undefined) return { ok: true };
      return failure('stage_handoff_missing', '任务开始时选择的交接文件已不存在；不能退回无交接内容，请重新开始并重新确认来源版本');
    }
    const digest = await this.ports.hasher.sha256(read.text);
    if (stamp === undefined) {
      return failure('stage_handoff_changed', '任务开始时没有交接文件，现在出现了指定旧任务交接；不能中途换用旧内容，请重新开始');
    }
    if (digest !== stamp.handoffSha256) {
      return failure('stage_handoff_stale', '交接文件在任务开始后被改动；不能混用旧内容，请重新开始并重新确认来源版本');
    }
    let raw: unknown;
    try {
      raw = JSON.parse(read.text) as unknown;
    } catch (error) {
      return failure('stage_handoff_invalid', '交接文件不是有效 JSON；请重新确认来源版本');
    }
    const parsed = parseStageHandoff(raw);
    if (!parsed.ok) return failure(parsed.code, `${parsed.message}；请重新确认来源版本`);
    if (parsed.handoff.sourceContinuationId !== stamp.sourceContinuationId
      || parsed.handoff.worldSha256 !== stamp.worldSha256) {
      return failure('stage_handoff_stale', '交接文件与任务开始时的选择绑定不符；不能混用旧内容，请重新开始');
    }
    const checked = validateStageHandoffTarget(parsed.handoff, target);
    if (!checked.ok) return checked;
    const source = await this.resolveStageHandoffSource(ctx, projectDir, parsed.handoff, record.continuationId);
    if (!source.ok) return source;
    return { ok: true, handoff: { file: parsed.handoff, resolved: source.resolved, events: source.events } };
  }

  /** 演员场次每次复核：选版、来源任务或旧沙盘变了都必须重新开始。 */
  async verifyStageHandoff(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly continuationId: string },
  ): Promise<{ readonly ok: true } | Failure> {
    if (!this.stageHandoffEnabled) return { ok: true };
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    const loaded = await this.loadStageHandoffForTask(ctx, projectDir, work);
    if (isFailure(loaded)) return loaded;
    return { ok: true };
  }

  /**
   * 演员开场前的专门拒绝：不查正式知识、不读旧 handoff、不创建场次，也不请求演员。
   * 绑定任务的原文尚未形成逐人经历，不能让演员用正式前知或整篇正文替代。
   */
  async stageTrialBindActorGuard(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly continuationId: string },
  ): Promise<Failure | null> {
    if (!STAGE_TRIAL_BIND_ID_PATTERN.test(input.continuationId)) return null;
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const path = joinPath(projectDir, stageTrialBindPath(input.continuationId));
    const stat = await ctx.workspace.stat(path);
    if (!stat.ok) return failure('stage_trial_bind_io', `检查试读绑定任务失败：${stat.message}`, { continuationId: input.continuationId });
    if (!stat.exists || stat.kind !== 'file') return null;
    return failure(
      'stage_trial_bind_actor_unavailable',
      '这是独立试读绑定任务，本步只接原文，人物尚不能接戏；未查询正式知识或旧交接，也未唤醒演员',
      { continuationId: input.continuationId },
    );
  }

  /**
   * 只读预检：请求宿主让读者明确选择一张新产出的已登记续章试读，
   * 精确读回该版原文与来源引用。不创建任务/试稿，不写正式内容，也不写默认选择。
   */
  async selectTrialPreviewSource(
    ctx: CallContext,
    input: ProjectInput | undefined,
  ): Promise<TrialPreviewSourceResult | Failure> {
    if (this.options.stageTrialOnly !== true) {
      return failure('stage_trial_source_unavailable', '只有在 stage 试读中才能选择试读版本来源');
    }
    const projectDirResult = this.normalizeProjectDir(input?.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const collected = await this.collectStageTrialPreviewCandidates(ctx, projectDir, loaded.index);
    if (isFailure(collected)) return collected;
    if (collected.candidates.length === 0) {
      return failure('stage_trial_source_none', '当前作品没有带可核验来源标识的已登记续章试读；不会默认最新或退回正式前章');
    }
    const author = this.ports.author;
    const choose = author.chooseTrialPreview?.bind(author);
    if (choose === undefined) {
      return failure('stage_trial_source_host_unavailable', '当前宿主没有作者选版问答通道；不会替作者选择试读版本');
    }
    const outcome = await choose({
      projectTitle: loaded.index.title,
      candidates: collected.candidates.map(candidate => ({
        candidateKey: candidate.candidateKey,
        label: candidate.label,
        description: candidate.description,
      })),
    });
    if (outcome.kind === 'unavailable') {
      return failure('stage_trial_source_host_unavailable', outcome.message, { cause: outcome.code });
    }
    if (outcome.kind === 'declined') {
      return failure('stage_trial_source_declined', `未选择试读版本（${outcome.reason}）；不会默认最新或退回正式前章`, { reason: outcome.reason });
    }
    const selected = collected.candidates.find(candidate => candidate.candidateKey === outcome.candidateKey);
    if (selected === undefined) {
      return failure('stage_trial_source_choice_conflict', '宿主返回的试读选择与当前候选无法唯一对应；请重新请求选择');
    }
    // 宿主问答之后重新从磁盘核对，选后换稿、换审核或换前章都不能被接受。
    const reindexed = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(reindexed)) {
      return failure('stage_trial_source_stale', `选后读取当前作品索引失败：${reindexed.message}`, { cause: reindexed.code });
    }
    const selectedWork = await this.loadWork(ctx.workspace, projectDir, selected.source.sourceContinuationId);
    if (isFailure(selectedWork)) {
      return failure('stage_trial_source_stale', `选中的试读来源任务已不可用：${selectedWork.message}`, { cause: selectedWork.code });
    }
    const selectedPreview = selectedWork.record.previews.find(item => item.previewId === selected.source.previewId);
    if (selectedPreview === undefined) {
      return failure('stage_trial_source_stale', '选中的试读卡已不存在；请重新选择');
    }
    let validated: PreparedStageTrialPreview | Failure;
    try {
      validated = await this.validateStageTrialPreview(ctx, projectDir, reindexed.index, selectedWork, selectedPreview);
    } catch {
      return failure('stage_trial_source_invalid', '选中的试读来源记录结构损坏；未交出正文');
    }
    if (isFailure(validated)) return validated;
    if (!sameStageTrialPresentation(selected, validated)) {
      return failure('stage_trial_source_stale', '选中后原卡身份、展示时间、会话或来源发生变化；请重新选择');
    }
    return {
      ok: true,
      action: 'select-trial-preview-source',
      readOnly: true,
      projectTitle: validated.projectTitle,
      projectDir,
      branchTitle: validated.branchTitle,
      predecessorTitle: validated.predecessorTitle,
      predecessorOrder: validated.source.predecessor.order,
      source: validated.source,
      label: selected.label,
      text: validated.draft.text,
      textSha256: validated.source.draftTextSha256,
      charCount: validated.draft.text.length,
      textReadable: true,
      experiencesReady: false,
      experiencesStatus: 'not_implemented',
      experiencesNote: '本轮只完成试读版本选源与冻结原文只读预检；尚未生成逐人经历快照，不能把演员当作已经续接该版。',
      newContinuationCreated: false,
      newPreviewCreated: false,
      formalStateWritten: false,
      note: '只读预检：未创建新任务、新试稿或正式内容，未修改源任务；选择只代表确定本版来源。',
    };
  }

  /**
   * 读者一次选择后创建独立试读绑定：一次选择、独立文件、只读原文快照。
   * 与 writing_trial_source 的只读预检完全分开；不调用 writing_begin，也不使用全局 handoff。
   */
  async bindStageTrialPreviewSource(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly callId: string; readonly signal?: AbortSignal },
  ): Promise<StageTrialBindResult> {
    if (this.options.stageTrialOnly !== true) {
      return failure('stage_trial_bind_unavailable', '只有在 stage 试读中才能绑定试读底稿');
    }
    if (typeof input.callId !== 'string' || input.callId.trim().length === 0) {
      return failure('stage_trial_bind_action_invalid', '缺少可核的动作身份；未询问作者、未创建任务');
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const initialIndex = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(initialIndex)) return initialIndex;
    const identity = await this.stageTrialBindActionKey(projectDir, initialIndex.index.projectId, ctx.sessionId, input.callId);
    if (isFailure(identity)) return identity;
    const { actionKey, trialTaskId } = identity;
    const flightKey = await this.stageTrialBindFlightKey(ctx, projectDir, actionKey);
    if (isFailure(flightKey)) return flightKey;
    const execute = (): Promise<StageTrialBindResult> => withTaskLock(`stage-trial-bind:${flightKey}`, async (): Promise<StageTrialBindResult> => {
      const existing = await this.loadStageTrialBindRecord(ctx.workspace, projectDir, trialTaskId);
      if (existing.kind === 'failure') return existing.failure;
      if (existing.kind === 'found') {
        if (existing.record.action.key !== actionKey
          || existing.record.action.sessionId !== ctx.sessionId
          || existing.record.action.callId !== input.callId) {
          return failure('stage_trial_bind_conflict', '同一动作身份已有不一致的绑定任务；未覆盖、未创建第二份', { trialTaskId });
        }
        const checkedExisting = await this.checkStageTrialBindSource(ctx, projectDir, existing.record);
        if (isFailure(checkedExisting)) return checkedExisting;
        return {
          ok: true,
          action: 'bind-trial-preview-source',
          newTrialTaskCreated: false,
          replayed: true,
          ...this.stageTrialBindView(existing.record, existing.bindingFile),
        };
      }
      if (signalAborted(input.signal)) {
        return failure('stage_trial_bind_declined', '试读底稿绑定已中止；未询问作者、未创建任务', { reason: 'aborted' });
      }
      const collected = await this.collectStageTrialPreviewCandidates(ctx, projectDir, initialIndex.index, true);
      if (isFailure(collected)) return collected;
      if (collected.candidates.length === 0) {
        return failure('stage_trial_bind_none', '当前作品没有带可核验来源标识的已登记续章试读；不会默认最新或退回正式前章');
      }
      const choices = this.stageTrialBindChoiceCandidates(collected.candidates);
      if (isFailure(choices)) return choices;
      const author = this.ports.author;
      const choose = author.chooseTrialPreviewBind?.bind(author);
      if (choose === undefined) {
        return failure('stage_trial_bind_host_unavailable', '当前宿主没有作者接续选版通道；不会替作者选择试读底稿');
      }
      if (signalAborted(input.signal)) {
        return failure('stage_trial_bind_declined', '试读底稿绑定已中止；未询问作者、未创建任务', { reason: 'aborted' });
      }
      const outcome = await choose({
        projectTitle: initialIndex.index.title,
        candidates: choices.candidates.map(candidate => ({
          candidateKey: candidate.candidateKey,
          label: candidate.bindLabel,
          description: candidate.bindDescription,
        })),
      }, input.signal);
      if (outcome.kind === 'unavailable') {
        return failure('stage_trial_bind_host_unavailable', outcome.message, { cause: outcome.code });
      }
      if (outcome.kind === 'declined') {
        return failure(
          'stage_trial_bind_declined',
          `未选择试读底稿（${outcome.reason}）；不会默认创建或退回正式前章`,
          { reason: outcome.reason },
        );
      }
      if (signalAborted(input.signal)) {
        return failure('stage_trial_bind_declined', '试读底稿绑定已中止；未创建任务', { reason: 'aborted' });
      }
      const selected = choices.candidates.find(candidate => candidate.candidateKey === outcome.candidateKey);
      if (selected === undefined) {
        return failure('stage_trial_bind_choice_conflict', '宿主返回的试读底稿与当前候选无法唯一对应；未创建任务');
      }
      // 读者回答后核对；展示前已核对一次，回答后不能换卡、换稿、换审核或换接点。
      const afterAnswer = await this.loadStageTrialBindSource(ctx, projectDir, selected.source);
      if (isFailure(afterAnswer)) return afterAnswer;
      if (!sameStageTrialPresentation(selected, afterAnswer.prepared)) {
        return failure('stage_trial_bind_stale', '读者回答后，选中的试读卡或版本已发生变化；未创建任务');
      }
      if (signalAborted(input.signal)) {
        return failure('stage_trial_bind_declined', '试读底稿绑定已中止；未创建任务', { reason: 'aborted' });
      }
      // 写入前最后核对来源与实际哈希，失败时不写半个任务。
      const finalSource = await this.loadStageTrialBindSource(ctx, projectDir, selected.source);
      if (isFailure(finalSource)) return finalSource;
      if (!sameStageTrialPresentation(selected, finalSource.prepared)) {
        return failure('stage_trial_bind_stale', '提交前选中的试读卡或版本已发生变化；未创建任务');
      }
      const actualTextSha256 = await this.ports.hasher.sha256(finalSource.prepared.draft.text);
      if (actualTextSha256 !== finalSource.prepared.source.draftTextSha256) {
        return failure('stage_trial_bind_text_mismatch', '选中试读原文实际哈希与冻结版本不一致；未创建任务');
      }
      if (signalAborted(input.signal)) {
        return failure('stage_trial_bind_declined', '试读底稿绑定已中止；未创建任务', { reason: 'aborted' });
      }
      const record: StageTrialBindRecord = {
        kind: STAGE_TRIAL_BIND_KIND,
        version: STAGE_TRIAL_BIND_VERSION,
        trialTaskId,
        createdAt: this.ports.clock.nowIso(),
        action: { key: actionKey, sessionId: ctx.sessionId, callId: input.callId },
        project: {
          projectId: finalSource.prepared.source.projectId,
          projectDir,
          projectTitle: finalSource.prepared.projectTitle,
          branchId: finalSource.prepared.source.branchId,
          branchTitle: finalSource.prepared.branchTitle,
          predecessor: finalSource.predecessor,
        },
        source: finalSource.prepared.source,
        card: {
          previewId: finalSource.prepared.preview.previewId,
          sessionId: finalSource.prepared.preview.sessionId,
          deliveredAt: finalSource.prepared.preview.deliveredAt,
        },
        text: finalSource.prepared.draft.text,
        textSha256: actualTextSha256,
        charCount: finalSource.prepared.draft.text.length,
        experiencesReady: false,
        experiencesStatus: 'not_implemented',
        note: STAGE_TRIAL_BIND_NOTE,
      };
      const bindingFile = joinPath(projectDir, stageTrialBindPath(trialTaskId));
      const saved = await ctx.workspace.createFile(bindingFile, `${JSON.stringify(record, null, 2)}\n`);
      if (!saved.ok) {
        if (saved.code === 'already_exists') {
          const raced = await this.loadStageTrialBindRecord(ctx.workspace, projectDir, trialTaskId);
          if (raced.kind === 'failure') return raced.failure;
          if (raced.kind === 'found') {
            if (raced.record.action.key !== actionKey
              || raced.record.action.sessionId !== ctx.sessionId
              || raced.record.action.callId !== input.callId) {
              return failure('stage_trial_bind_conflict', '已有绑定任务的动作身份不一致；未覆盖、未创建第二份', { trialTaskId });
            }
            const checkedRace = await this.checkStageTrialBindSource(ctx, projectDir, raced.record);
            if (isFailure(checkedRace)) return checkedRace;
            if (!sameStageTrialBindSelection(record, raced.record)) {
              return failure(
                'stage_trial_bind_conflict',
                '先落盘的绑定与本次已选卡、版本或原文不一致；未交付任一版本，未覆盖、未删除先落盘文件',
                { trialTaskId },
              );
            }
            return {
              ok: true,
              action: 'bind-trial-preview-source',
              newTrialTaskCreated: false,
              replayed: true,
              ...this.stageTrialBindView(raced.record, raced.bindingFile),
            };
          }
          return failure('stage_trial_bind_conflict', '已有绑定任务无法核对；未覆盖、未创建第二份', { trialTaskId });
        }
        return failure(
          saved.code === 'sandbox_denied' ? 'stage_trial_bind_sandbox_denied' : 'stage_trial_bind_io',
          `创建试读绑定任务失败：${saved.message}`,
          { trialTaskId },
        );
      }
      return {
        ok: true,
        action: 'bind-trial-preview-source',
        newTrialTaskCreated: true,
        replayed: false,
        ...this.stageTrialBindView(record, bindingFile),
      };
    });
    const flight = await withStageTrialBindFlight(flightKey, execute);
    if (!flight.leader && flight.result.ok && flight.result.newTrialTaskCreated) {
      return {
        ...flight.result,
        newTrialTaskCreated: false,
        replayed: true,
      };
    }
    return flight.result;
  }

  /**
   * 按新试读任务号精确冷读。只读绑定文件与仍有效的源已登记试读；
   * 来源失效、接点、审核或快照不一致时交回失败，不改接、不退回旧内容。
   */
  async readStageTrialBind(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly trialTaskId: string },
  ): Promise<StageTrialBindReadResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    if (!STAGE_TRIAL_BIND_ID_PATTERN.test(input.trialTaskId)) {
      return failure('stage_trial_bind_invalid', '试读绑定任务号不合法', { trialTaskId: input.trialTaskId });
    }
    const loaded = await this.loadStageTrialBindRecord(ctx.workspace, projectDir, input.trialTaskId);
    if (loaded.kind === 'missing') {
      return failure('stage_trial_bind_not_found', `没有试读绑定任务 ${input.trialTaskId}`, { trialTaskId: input.trialTaskId });
    }
    if (loaded.kind === 'failure') return loaded.failure;
    const checked = await this.checkStageTrialBindSource(ctx, projectDir, loaded.record);
    if (isFailure(checked)) return checked;
    return {
      ok: true,
      action: 'read-trial-bind-source',
      readOnly: true,
      ...this.stageTrialBindView(loaded.record, loaded.bindingFile),
    };
  }

  /**
   * 绑定版按人只读提取：只凭新试读任务号和角色名，从同一次复核过的源 work 取出
   * 本人实说、本人实际听闻及检查状态。不是模型工具，不创建普通任务，不放开演员。
   */
  async readStageTrialActorSpeech(
    ctx: CallContext,
    input: StageTrialActorSpeechInput,
  ): Promise<StageTrialActorSpeechReadResult> {
    const request = objectRecord(input);
    if (request === undefined) {
      return failure('stage_trial_actor_speech_invalid', '绑定版按人说听需要任务号、角色名和可选项目目录');
    }
    if (Object.keys(request).some(key => key !== 'trialTaskId' && key !== 'actor' && key !== 'projectDir')) {
      return failure('stage_trial_actor_speech_invalid', '绑定版按人说听不接受来源、版号、卡号、台词、听众或确认字段');
    }
    if (this.options.stageTrialOnly !== true) {
      return failure('stage_trial_actor_speech_unavailable', '绑定版按人说听只用于 stage 试读内部读取');
    }
    if (typeof request.projectDir !== 'undefined' && typeof request.projectDir !== 'string') {
      return failure('stage_trial_actor_speech_invalid', '项目目录字段必须是字符串');
    }
    if (typeof request.trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(request.trialTaskId)) {
      return failure('stage_trial_actor_speech_invalid', '试读绑定任务号不合法');
    }
    if (typeof request.actor !== 'string' || request.actor.length === 0
      || request.actor.length > 80 || request.actor.trim().length === 0) {
      return failure('stage_trial_actor_speech_invalid', '需要且只能按一个明确角色名读取；不会模糊匹配');
    }
    const actor = request.actor;
    const projectDirResult = this.normalizeProjectDir(request.projectDir);
    if (isFailure(projectDirResult)) {
      return failure('stage_trial_actor_speech_invalid', '项目目录不合法；未交出人物材料');
    }
    const projectDir = projectDirResult.dir;
    try {
      const loaded = await this.loadStageTrialBindRecord(ctx.workspace, projectDir, request.trialTaskId);
      if (loaded.kind === 'missing') {
        return stageTrialActorSpeechSourceFailure('stage_trial_bind_not_found');
      }
      if (loaded.kind === 'failure') {
        return stageTrialActorSpeechSourceFailure(loaded.failure.code);
      }
      const checked = await this.checkStageTrialBindSource(ctx, projectDir, loaded.record);
      if (isFailure(checked)) return stageTrialActorSpeechSourceFailure(checked.code);
      // 直接对同一次核对留下的 sourceWork 记录取说听；不再按源 continuationId 从磁盘补读。
      const speech = readStageTrialSpeechFromWork(checked.sourceWork.record, loaded.record.source.versionId);
      // 同一 utterance 的 heard 中，同一 holder 只能有一份直接收件记录；不跨发言去重。
      if (stageTrialActorSpeechHasDuplicateHolder(speech, actor)) {
        return failure('stage_trial_actor_speech_conflict', '同一发言中该听者存在重复听闻记录；未交出人物材料');
      }
      const material = stageTrialActorSpeechMaterial(speech, actor);
      return {
        ok: true,
        action: 'read-trial-actor-speech',
        readOnly: true,
        trialTaskId: loaded.record.trialTaskId,
        actor,
        experiencesReady: false,
        speechPinnedAtBind: false,
        speechStatus: speech.status,
        speechPartial: speech.partial,
        ...(speech.reason === undefined ? {} : { speechReason: speech.reason }),
        said: material.said,
        heard: material.heard,
        checks: {
          legacyPriorHeard: stageTrialLegacyPriorHeardCheck(actor, material.heard),
        },
      };
    } catch {
      return failure('stage_trial_actor_speech_invalid', '读取绑定版按人说听失败；未交出人物材料');
    }
  }

  /**
   * 0.2.46 绑定版按人只读动作：只凭绑定任务号和精确角色名，从同一次复核过的源 work 取出
   * 该版主笔明确保留的本人动作与本人实际看见的片段。不是模型工具，不建场、不调用演员，
   * 不要求该版有说听；单侧缺失、坏结构、校验错或同版卡冲突都明确失败，不降级成无项。
   */
  async readStageTrialActorActions(
    ctx: CallContext,
    input: StageTrialActorActionsInput,
  ): Promise<StageTrialActorActionsReadResult> {
    const request = objectRecord(input);
    if (request === undefined) return stageTrialActorActionsInvalid();
    if (Object.keys(request).some(key => key !== 'trialTaskId' && key !== 'actor' && key !== 'projectDir')) {
      return failure('stage_trial_actor_actions_invalid', '绑定版按动作读取只接受任务号、角色名与可选项目目录；不接受来源、版号、卡号、原文、引用或确认字段');
    }
    if (this.options.stageTrialOnly !== true) {
      return failure('stage_trial_actor_actions_unavailable', '绑定版按动作读取只用于 stage 试读内部读取；未交出动作记录');
    }
    if (typeof request.projectDir !== 'undefined' && typeof request.projectDir !== 'string') {
      return failure('stage_trial_actor_actions_invalid', '绑定版按动作读取的项目目录字段必须是字符串');
    }
    if (typeof request.trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(request.trialTaskId)) {
      return failure('stage_trial_actor_actions_invalid', '绑定版按动作读取需要合法的试读绑定任务号');
    }
    const actorRaw = request.actor;
    if (typeof actorRaw !== 'string' || actorRaw.length === 0 || actorRaw.length > 80
      || actorRaw.trim() !== actorRaw || /[\p{Cc}\u2028\u2029]/u.test(actorRaw)) {
      return failure('stage_trial_actor_actions_invalid', '需要且只能按一个明确角色名读取；不会模糊匹配、补名或裁剪姓名');
    }
    const actor = actorRaw;
    const projectDirResult = this.normalizeProjectDir(request.projectDir);
    if (isFailure(projectDirResult)) {
      return failure('stage_trial_actor_actions_invalid', '项目目录不合法；未交出动作记录');
    }
    const projectDir = projectDirResult.dir;
    try {
      const loaded = await this.loadStageTrialBindRecord(ctx.workspace, projectDir, request.trialTaskId);
      if (loaded.kind === 'missing') return stageTrialActorActionsSourceFailure('stage_trial_bind_not_found');
      if (loaded.kind === 'failure') return stageTrialActorActionsSourceFailure(loaded.failure.code);
      const checked = await this.checkStageTrialBindSource(ctx, projectDir, loaded.record);
      if (isFailure(checked)) return stageTrialActorActionsSourceFailure(checked.code);
      // 直接用同一次 checked 留下的 sourceWork 与选中卡/审核，不再按任务号重读源文件。
      const actions = await this.readTrialActionsForBind(checked, actor);
      if (isFailure(actions)) {
        return failure(actions.code, actions.message);
      }
      return {
        ok: true,
        action: 'read-trial-actor-actions',
        readOnly: true,
        trialTaskId: loaded.record.trialTaskId,
        actor,
        experiencesReady: false,
        actionsPinnedAtBind: false,
        actionStatus: actions.actionStatus,
        did: actions.did,
        saw: actions.saw,
      };
    } catch {
      return failure('stage_trial_actor_actions_source_unavailable', '读取绑定版动作记录失败；未交出动作');
    }
  }

  /**
   * 0.2.42 绑定试读首拍：一次读取绑定与来源 work，复核同一版后生成整场共用的逐人只读快照。
   * 不按人重复读盘，不调用旧按人入口，不写文件、不改绑定格式。
   */
  async readStageTrialSceneSnapshot(
    ctx: CallContext,
    input: {
      readonly projectDir?: string;
      readonly trialTaskId: string;
      readonly actors: readonly string[];
    },
  ): Promise<{ readonly ok: true; readonly snapshot: StageTrialSceneSnapshot } | Failure> {
    const request = objectRecord(input);
    if (request === undefined) {
      return failure('stage_trial_bind_action_invalid', '绑定试读场景快照请求不合法；未读取来源、未交出材料');
    }
    if (Object.keys(request).some(key => key !== 'projectDir' && key !== 'trialTaskId' && key !== 'actors')) {
      return failure('stage_trial_bind_action_invalid', '绑定试读场景快照只接受绑定任务号、人物名单与可选项目目录；不接受来源、版号、卡号、哈希或旧说听字段');
    }
    if (this.options.stageTrialOnly !== true) {
      return failure('stage_trial_actor_speech_source_unavailable', '绑定试读场景快照只在 stage 试读内部可用；未交出人物材料');
    }
    return this.readTrialSceneSnapshot(ctx, {
      projectDir: request.projectDir,
      trialTaskId: request.trialTaskId,
      actors: request.actors,
    });
  }

  /**
   * 0.2.42 绑定试读首拍复核：重新读取一份同路径批量快照，比较绑定、来源、选中卡、前章、稿审、
   * 版号、哈希、说听摘要与逐人材料；仅增加无关版本或无关卡不视为变化。
   */
  async recheckStageTrialSceneSnapshot(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly expected: StageTrialSceneSnapshot },
  ): Promise<{ readonly ok: true } | Failure> {
    const request = objectRecord(input);
    if (request === undefined) {
      return failure('stage_trial_bind_action_invalid', '绑定试读快照复核请求不合法；未继续复核');
    }
    if (Object.keys(request).some(key => key !== 'projectDir' && key !== 'expected')) {
      return failure('stage_trial_bind_action_invalid', '绑定试读快照复核只接受预期快照与可选项目目录；不接受来源、版号、卡号、哈希或旧说听字段');
    }
    if (this.options.stageTrialOnly !== true) {
      return failure('stage_trial_actor_speech_source_unavailable', '绑定试读快照复核只在 stage 试读内部可用；未交出人物材料');
    }
    const inputProjectDir: unknown = request.projectDir;
    if (inputProjectDir !== undefined && typeof inputProjectDir !== 'string') {
      return failure('stage_trial_bind_action_invalid', '绑定试读项目目录必须是字符串；未继续复核');
    }
    const expected = parseStageTrialSceneSnapshotExpected(request.expected);
    if (expected === undefined) {
      return failure('stage_trial_bind_invalid', '绑定试读快照预期值无效；未继续复核，也未交出材料');
    }
    const expectedDir = this.normalizeProjectDir(expected.projectDir);
    if (isFailure(expectedDir)) {
      return failure('stage_trial_bind_invalid', '绑定试读快照预期值无效；未继续复核，也未交出材料');
    }
    if (typeof inputProjectDir === 'string') {
      const inputDir = this.normalizeProjectDir(inputProjectDir);
      if (isFailure(inputDir)) {
        return failure('stage_trial_bind_action_invalid', '绑定试读项目目录不合法；未继续复核');
      }
      if (inputDir.dir !== expectedDir.dir) {
        return failure('stage_trial_bind_stale', '绑定试读快照复核的项目目录与预期不一致；未继续');
      }
    }
    const normalizedExpected: StageTrialSceneSnapshot = expectedDir.dir === expected.projectDir
      ? expected
      : { ...expected, projectDir: expectedDir.dir };
    // 复核与首次读取走同一个公开入口，确保读取次数、错误投影和摘要口径完全一致。
    const read = await this.readStageTrialSceneSnapshot(ctx, {
      projectDir: expectedDir.dir,
      trialTaskId: normalizedExpected.trialTaskId,
      actors: Object.keys(normalizedExpected.actors),
    });
    if (read.ok !== true) return read;
    if (!sameStageTrialSceneSnapshot(normalizedExpected, read.snapshot)) {
      return failure('stage_trial_bind_stale', '复核时绑定试读的绑定、来源、选中卡、前章、稿审、版号、哈希或说听材料已变化；未继续，也不回退旧版或普通接缝');
    }
    return { ok: true };
  }

  /** 校验批量快照请求参数；actors 去重后保留首次出现顺序，不在这里读盘。 */
  private async readTrialSceneSnapshot(
    ctx: CallContext,
    raw: { readonly projectDir?: unknown; readonly trialTaskId: unknown; readonly actors: unknown },
  ): Promise<{ readonly ok: true; readonly snapshot: StageTrialSceneSnapshot } | Failure> {
    const rawProjectDir: unknown = raw.projectDir;
    const rawTrialTaskId: unknown = raw.trialTaskId;
    const rawActors: unknown = raw.actors;
    if (rawProjectDir !== undefined && typeof rawProjectDir !== 'string') {
      return failure('stage_trial_bind_action_invalid', '绑定试读项目目录必须是字符串；未读取来源、未交出材料');
    }
    if (typeof rawTrialTaskId !== 'string') {
      return failure('stage_trial_bind_invalid', '绑定试读任务号不合法；未交出材料');
    }
    if (!Array.isArray(rawActors) || rawActors.length === 0) {
      return failure('stage_trial_bind_action_invalid', '绑定试读场景快照至少需要一位在场人物；未读取来源、未交出材料');
    }
    const actors: string[] = [];
    const seenActors = new Set<string>();
    for (const item of rawActors) {
      if (typeof item !== 'string' || item.length === 0 || item.length > 80 || item.trim().length === 0) {
        return failure('stage_trial_bind_action_invalid', '绑定试读场景快照的人物名不合法；未读取来源、未交出材料');
      }
      if (seenActors.has(item)) continue;
      seenActors.add(item);
      actors.push(item);
    }
    const projectDirResult = this.normalizeProjectDir(typeof rawProjectDir === 'string' ? rawProjectDir : undefined);
    if (isFailure(projectDirResult)) {
      return failure('stage_trial_bind_action_invalid', '绑定试读项目目录不合法；未读取来源、未交出材料');
    }
    return this.loadTrialSceneSnapshot(ctx, projectDirResult.dir, rawTrialTaskId, actors);
  }

  /**
   * 批量快照的唯一读路径：一次绑定文件读取 + 一次源 work 读取（均由既有校验完成），
   * 之后所有人物材料都从同一份已复核说听展开；复核复用同一路径保证可比。
   */
  private async loadTrialSceneSnapshot(
    ctx: CallContext,
    projectDir: string,
    trialTaskId: string,
    actors: readonly string[],
  ): Promise<{ readonly ok: true; readonly snapshot: StageTrialSceneSnapshot } | Failure> {
    try {
      const loaded = await this.loadStageTrialBindRecord(ctx.workspace, projectDir, trialTaskId);
      if (loaded.kind === 'missing') {
        return stageTrialActorSpeechSourceFailure('stage_trial_bind_not_found');
      }
      if (loaded.kind === 'failure') {
        return stageTrialActorSpeechSourceFailure(loaded.failure.code);
      }
      const checked = await this.checkStageTrialBindSource(ctx, projectDir, loaded.record);
      if (isFailure(checked)) {
        // 源 work 只因说听字段结构校验失败时，按“整版说听损坏”投影，不与来源失效混为一谈。
        if (checked.code === 'stage_trial_bind_stale' && checked.cause === 'continuation_invalid'
          && /stageSpeechPending|stageSpeech/u.test(checked.message)) {
          return failure('stage_trial_speech_invalid', '绑定选中版的说听记录损坏或无法核验；本次不建场、不请求演员，也不把损坏当作没有旧话');
        }
        return stageTrialActorSpeechSourceFailure(checked.code);
      }
      // 绑定与来源都只读了这一次；以下全部基于同一份已复核的内存记录投影，不再按人读盘。
      const speech = readStageTrialSpeechFromWork(checked.sourceWork.record, loaded.record.source.versionId);
      if (speech.status === 'undecided') {
        return failure('stage_trial_speech_undecided', '绑定选中版的说听仍有未定项；本次不建场、不请求演员，也不把未定当作没有旧话');
      }
      if (speech.status === 'missing') {
        return speech.reason === 'not_recorded'
          ? failure('stage_trial_speech_missing', '绑定选中版尚未记录说听；本次不建场、不请求演员，也不把缺失当作没有旧话')
          : failure('stage_trial_speech_invalid', '绑定选中版的说听记录损坏或无法核验；本次不建场、不请求演员，也不把损坏当作没有旧话');
      }
      if (speech.status !== 'recorded' && speech.status !== 'cancelled') {
        return failure('stage_trial_speech_invalid', '绑定选中版的说听记录损坏或无法核验；本次不建场、不请求演员，也不把损坏当作没有旧话');
      }
      const speechStatus: StageTrialSceneSnapshot['speechStatus'] = speech.status === 'recorded' ? 'recorded' : 'cancelled';
      const binding = loaded.record;
      const prepared = checked.prepared;
      const source = prepared.source;
      // 只取选中稿的同版审核；无关版本的审核、卡和稿不参与摘要，新增它们不触发复核失败。
      const matchingReviews = checked.sourceWork.record.reviews.filter(item => {
        const value = objectRecord(item);
        return value !== undefined
          && value.draftId === source.draftId
          && value.draftTextSha256 === source.draftTextSha256;
      });
      const bindingDigest = await this.ports.hasher.sha256(trialSceneSnapshotBindingDigestPayload({
        binding,
        continuation: checked.sourceWork.record.continuation,
        source,
        preview: prepared.preview,
        draft: prepared.draft,
        review: prepared.review,
        reviews: matchingReviews,
        predecessor: checked.predecessor,
        projectTitle: prepared.projectTitle,
        branchTitle: prepared.branchTitle,
        predecessorTitle: prepared.predecessorTitle,
      }));
      const speechDigest = await this.ports.hasher.sha256(trialSceneSnapshotSpeechDigestPayload(speech));
      const materials: StageTrialSceneActorMaterial[] = actors.map(actor => {
        const material = stageTrialActorSpeechMaterial(speech, actor);
        return {
          actor,
          said: material.said,
          heard: material.heard,
          duplicateHolder: stageTrialActorSpeechHasDuplicateHolder(speech, actor),
        };
      });
      const snapshot: StageTrialSceneSnapshot = {
        trialTaskId: binding.trialTaskId,
        projectDir: binding.project.projectDir,
        projectId: binding.project.projectId,
        branchId: binding.project.branchId,
        predecessor: {
          chapterId: binding.project.predecessor.chapterId,
          revisionId: binding.project.predecessor.revisionId,
          order: binding.project.predecessor.order,
        },
        sourceContinuationId: source.sourceContinuationId,
        versionId: source.versionId,
        previewId: source.previewId,
        draftId: source.draftId,
        reviewId: source.reviewId,
        textSha256: binding.textSha256,
        trialInflight: prepared.trialInflight === undefined
          ? null
          : { quote: prepared.trialInflight.quote, offset: prepared.trialInflight.offset },
        trialInflightSha256: prepared.preview.trialInflightSha256 ?? null,
        bindingDigest,
        speechDigest,
        speechStatus,
        speechPartial: speech.partial,
        actors: trialSceneActorMap(materials),
      };
      return { ok: true, snapshot };
    } catch {
      return failure('stage_trial_actor_speech_source_unavailable', '读取绑定试读场景快照失败；未交出人物材料');
    }
  }

  private async stageTrialBindFlightKey(
    ctx: CallContext,
    projectDir: string,
    actionKey: string,
  ): Promise<string | Failure> {
    const root = await ctx.workspace.identityOf('.');
    if (!root.ok) return failure('stage_trial_bind_io', `读取当前工作区身份失败：${root.message}`);
    const project = await ctx.workspace.identityOf(projectDir);
    if (!project.ok) return failure('stage_trial_bind_io', `读取当前作品目录身份失败：${project.message}`);
    return JSON.stringify(['stage-trial-bind-flight-v1', root.identity, project.identity, actionKey]);
  }

  private async stageTrialBindActionKey(
    projectDir: string,
    projectId: string,
    sessionId: string,
    callId: string,
  ): Promise<{ readonly ok: true; readonly actionKey: string; readonly trialTaskId: string } | Failure> {
    const digest = await this.ports.hasher.sha256(JSON.stringify([
      'stage-trial-bind-action-v1',
      projectId,
      projectDir,
      sessionId,
      callId,
    ]));
    const trialTaskId = `trialbind-${digest.slice('sha256:'.length, 'sha256:'.length + 24)}`;
    if (!STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId)) {
      return failure('stage_trial_bind_action_invalid', '动作身份无法生成试读绑定任务号');
    }
    return { ok: true, actionKey: digest, trialTaskId };
  }

  private async loadStageTrialBindRecord(
    workspace: WorkspacePort,
    projectDir: string,
    trialTaskId: string,
  ): Promise<
    | { readonly kind: 'missing' }
    | { readonly kind: 'found'; readonly record: StageTrialBindRecord; readonly bindingFile: string }
    | { readonly kind: 'failure'; readonly failure: Failure }
  > {
    if (!STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId)) {
      return { kind: 'failure', failure: failure('stage_trial_bind_invalid', '试读绑定任务号不合法', { trialTaskId }) };
    }
    const bindingFile = joinPath(projectDir, stageTrialBindPath(trialTaskId));
    const read = await workspace.readText(bindingFile);
    if (!read.ok) {
      if (read.code === 'not_found') return { kind: 'missing' };
      return {
        kind: 'failure',
        failure: failure('stage_trial_bind_io', `读取试读绑定任务失败：${read.message}`, { trialTaskId }),
      };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(read.text) as unknown;
    } catch {
      return {
        kind: 'failure',
        failure: failure('stage_trial_bind_invalid', '试读绑定文件不是有效 JSON；保留原文件，未改接', { trialTaskId }),
      };
    }
    const record = parseStageTrialBindRecord(raw, trialTaskId);
    if (record === undefined) {
      return {
        kind: 'failure',
        failure: failure('stage_trial_bind_invalid', '试读绑定文件结构或身份校验失败；保留原文件，未改接', { trialTaskId }),
      };
    }
    return { kind: 'found', record, bindingFile };
  }

  private async loadStageTrialBindSource(
    ctx: CallContext,
    projectDir: string,
    source: StageTrialPreviewSource,
  ): Promise<PreparedStageTrialBindSource | Failure> {
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) {
      return failure('stage_trial_bind_stale', `读取绑定来源的作品索引失败：${loaded.message}`, { cause: loaded.code });
    }
    const sourceWork = await this.loadWork(ctx.workspace, projectDir, source.sourceContinuationId);
    if (isFailure(sourceWork)) {
      return failure('stage_trial_bind_stale', `绑定的来源任务不可用：${sourceWork.message}`, { cause: sourceWork.code });
    }
    if (sourceWork.record.continuation.continuationId !== source.sourceContinuationId) {
      return failure('stage_trial_bind_stale', '绑定的来源文件名与内部任务号不一致；未改接其他文件');
    }
    const preview = sourceWork.record.previews.find(item => objectRecord(item)?.previewId === source.previewId);
    if (preview === undefined) {
      return failure('stage_trial_bind_stale', '绑定的试读卡已经不存在；不会借同版另一张卡替代');
    }
    let validated: PreparedStageTrialPreview | Failure;
    try {
      validated = await this.validateStageTrialPreview(ctx, projectDir, loaded.index, sourceWork, preview);
    } catch {
      return failure('stage_trial_bind_stale', '绑定来源结构损坏；未交出正文');
    }
    if (isFailure(validated)) {
      return failure('stage_trial_bind_stale', `绑定来源已不可用：${validated.message}`, { cause: validated.code });
    }
    return { prepared: validated, predecessor: sourceWork.record.continuation.predecessor, sourceWork };
  }

  private async checkStageTrialBindSource(
    ctx: CallContext,
    projectDir: string,
    record: StageTrialBindRecord,
  ): Promise<PreparedStageTrialBindSource | Failure> {
    const actualSnapshot = await this.ports.hasher.sha256(record.text);
    if (actualSnapshot !== record.textSha256 || actualSnapshot !== record.source.draftTextSha256) {
      return failure('stage_trial_bind_snapshot_mismatch', '绑定原文快照哈希不一致；保留原文件，未改接');
    }
    if (record.project.projectDir !== projectDir) {
      return failure('stage_trial_bind_stale', '绑定任务的项目目录与本次读取不一致；未改接');
    }
    const currentAction = await this.stageTrialBindActionKey(
      projectDir, record.project.projectId, record.action.sessionId, record.action.callId,
    );
    if (isFailure(currentAction)) return currentAction;
    if (currentAction.actionKey !== record.action.key || currentAction.trialTaskId !== record.trialTaskId) {
      return failure('stage_trial_bind_invalid', '绑定动作身份与当前工作区不一致；保留原文件，未改接');
    }
    const resolved = await this.loadStageTrialBindSource(ctx, projectDir, record.source);
    if (isFailure(resolved)) return resolved;
    const prepared = resolved.prepared;
    if (!sameStageTrialPreviewSource(prepared.source, record.source)
      || prepared.preview.previewId !== record.card.previewId
      || prepared.preview.sessionId !== record.card.sessionId
      || prepared.preview.deliveredAt !== record.card.deliveredAt
      || prepared.projectTitle !== record.project.projectTitle
      || prepared.branchTitle !== record.project.branchTitle
      || prepared.predecessorTitle !== record.project.predecessor.title
      || !sameFrozenPredecessor(resolved.predecessor, record.project.predecessor)
      || record.project.projectId !== record.source.projectId
      || record.project.branchId !== record.source.branchId
      || prepared.draft.text !== record.text
      || prepared.draft.textSha256 !== record.textSha256
      || prepared.source.draftTextSha256 !== record.textSha256) {
      return failure('stage_trial_bind_stale', '绑定的试读来源或原文快照已与当前原件不一致；未改接其他卡、正式前章或旧交接');
    }
    return resolved;
  }

  private stageTrialBindView(record: StageTrialBindRecord, bindingFile: string): StageTrialBindView {
    return {
      trialTaskId: record.trialTaskId,
      bindingFile,
      projectTitle: record.project.projectTitle,
      projectDir: record.project.projectDir,
      branchTitle: record.project.branchTitle,
      predecessorTitle: record.project.predecessor.title,
      predecessorOrder: record.project.predecessor.order,
      source: record.source,
      card: record.card,
      text: record.text,
      textSha256: record.textSha256,
      charCount: record.charCount,
      textReadable: true,
      experiencesReady: false,
      experiencesStatus: 'not_implemented',
      experiencesNote: '本步只绑定并读回试读原文；尚未生成逐人经历快照，人物尚不能接戏，不能以正式知识、旧交接或整篇正文替代。',
      newDraftCreated: false,
      newPreviewCreated: false,
      newNormalContinuationCreated: false,
      formalStateWritten: false,
      sourceWritten: false,
      note: record.note,
    };
  }

  private stageTrialBindChoiceCandidates(
    candidates: readonly StageTrialPreviewCandidate[],
  ): { readonly ok: true; readonly candidates: readonly StageTrialBindCandidate[] } | Failure {
    const texts = candidates.map(candidate => candidate.draft.text);
    const displays = texts.map(text => [...bindDisplayText(text)]);
    const choices: StageTrialBindCandidate[] = candidates.map((candidate, index) => {
      const where = `《${candidate.projectTitle}》· ${candidate.branchTitle} · 接《${candidate.predecessorTitle}》第${String(candidate.source.predecessor.order)}章`;
      const sameText = texts.some((text, other) => other !== index && text === texts[index]);
      let bestIndex = -1;
      let bestCommon = -1;
      for (let other = 0; other < candidates.length; other += 1) {
        if (other === index || texts[other] === texts[index]) continue;
        const left = displays[index] ?? [];
        const right = displays[other] ?? [];
        const limit = Math.min(left.length, right.length);
        let common = 0;
        while (common < limit && left[common] === right[common]) common += 1;
        if (common > bestCommon) {
          bestCommon = common;
          bestIndex = other;
        }
      }
      const identity = sameText
        ? ` · ${candidate.preview.deliveredAt} · 同文 · 来源尾${bindShortTail(candidate.source.sourceContinuationId)} · 卡尾${bindShortTail(candidate.source.previewId)}`
        : '';
      if (bestIndex >= 0) {
        return {
          ...candidate,
          bindLabel: `${where}${identity} · “${bindDifferenceFragment(displays[index] ?? [], displays[bestIndex] ?? [])}”`,
          bindDescription: sameText
            ? '同一文本的不同来源或卡，同时给出与异文的差异附近短摘；用支线、接点、试读时间和短尾号区分。选中后绑定实际点选的这张卡。'
            : '差异附近的原文短摘；不是模型概括或正文摘要。选中后新建独立试读记录并绑定这一版原文。',
        };
      }
      if (sameText) {
        return {
          ...candidate,
          bindLabel: `${where}${identity} · “${bindTextExcerpt(texts[index] ?? '', 24)}”`,
          bindDescription: '同一文本的不同来源或卡；用支线、接点、试读时间和短尾号区分。选中后绑定实际点选的这张卡。',
        };
      }
      return {
        ...candidate,
        bindLabel: `${where} · “${trialPreviewExcerpt(texts[index] ?? '')}”`,
        bindDescription: '试读原文短摘；不是模型概括或正文摘要。选中后新建独立试读记录并绑定这一版原文。',
      };
    });
    const labelCounts = new Map<string, number>();
    for (const choice of choices) labelCounts.set(choice.bindLabel, (labelCounts.get(choice.bindLabel) ?? 0) + 1);
    for (const choice of choices) {
      if ((labelCounts.get(choice.bindLabel) ?? 0) <= 1) continue;
      choice.bindLabel = `${choice.bindLabel} · 来源尾${bindShortTail(choice.source.sourceContinuationId, 8)} · 卡尾${bindShortTail(choice.source.previewId, 8)}`;
    }
    const afterTailCounts = new Map<string, number>();
    for (const choice of choices) afterTailCounts.set(choice.bindLabel, (afterTailCounts.get(choice.bindLabel) ?? 0) + 1);
    for (const choice of choices) {
      if ((afterTailCounts.get(choice.bindLabel) ?? 0) <= 1) continue;
      choice.bindLabel = `${choice.bindLabel} · 来源 ${choice.source.sourceContinuationId} · 卡 ${choice.source.previewId}`;
    }
    const seen = new Set<string>();
    for (const choice of choices) {
      if (seen.has(choice.bindLabel)) {
        return failure('stage_trial_bind_choice_conflict', '试读底稿选项无法唯一对应，未询问作者');
      }
      seen.add(choice.bindLabel);
    }
    return { ok: true, candidates: choices };
  }

  private async collectStageTrialPreviewCandidates(
    ctx: CallContext,
    projectDir: string,
    index: ProjectIndex,
    verifyFileIdentity = false,
  ): Promise<{ readonly ok: true; readonly candidates: readonly StageTrialPreviewCandidate[] } | Failure> {
    const listed = await ctx.workspace.list(joinPath(projectDir, WORK_DIR));
    if (!listed.ok) {
      if (listed.code === 'not_found') return { ok: true, candidates: [] };
      return failure('stage_trial_source_io', `读取续写任务目录失败：${listed.message}`);
    }
    const prepared: PreparedStageTrialPreview[] = [];
    for (const entry of listed.entries) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue;
      const continuationId = entry.name.slice(0, -'.json'.length);
      if (!CONTINUATION_ID_PATTERN.test(continuationId)) continue;
      const work = await this.loadWork(ctx.workspace, projectDir, continuationId);
      if (isFailure(work)) continue;
      if (verifyFileIdentity && work.record.continuation.continuationId !== continuationId) continue;
      const record = work.record.continuation;
      if (record.status !== 'open' || record.projectId !== index.projectId || record.projectDir !== projectDir) continue;
      if (work.record.previews.some(preview => preview.trialSource !== undefined)
        && (hasDuplicateStringId(work.record.previews, 'previewId')
          || hasDuplicateStringId(work.record.drafts, 'draftId')
          || hasDuplicateStringId(work.record.reviews, 'reviewId'))) {
        return failure('stage_trial_source_choice_conflict', '试读来源任务里有同号卡、稿件或审核，无法唯一定位来源');
      }
      for (const preview of work.record.previews) {
        if (preview.trialSource === undefined) continue;
        let validated: PreparedStageTrialPreview | Failure;
        try {
          validated = await this.validateStageTrialPreview(ctx, projectDir, index, work, preview);
        } catch {
          continue;
        }
        if (!isFailure(validated)) prepared.push(validated);
      }
    }
    const candidates = prepared.map(item => {
      const excerpt = trialPreviewExcerpt(item.draft.text);
      const baseLabel = `《${item.projectTitle}》· ${item.branchTitle} · 接《${item.predecessorTitle}》第${String(item.source.predecessor.order)}章 · ${item.preview.deliveredAt} · “${excerpt}”`;
      return {
        ...item,
        candidateKey: JSON.stringify([
          item.source.projectId, item.source.projectDir, item.source.branchId, item.source.sourceContinuationId,
          item.source.previewId, item.source.versionId,
        ]),
        label: baseLabel,
        baseLabel,
        deliveredAt: item.preview.deliveredAt,
        description: `来源任务 ${item.source.sourceContinuationId} · 试读卡 ${item.source.previewId} · 只选来源，不采用`,
      };
    }).sort((left, right) =>
      left.deliveredAt.localeCompare(right.deliveredAt)
      || left.source.sourceContinuationId.localeCompare(right.source.sourceContinuationId)
      || left.source.previewId.localeCompare(right.source.previewId));
    const groups = new Map<string, StageTrialPreviewCandidate[]>();
    for (const candidate of candidates) {
      const group = groups.get(candidate.baseLabel) ?? [];
      group.push(candidate);
      groups.set(candidate.baseLabel, group);
    }
    for (const candidate of candidates) {
      const group = groups.get(candidate.baseLabel) ?? [];
      if (group.length > 1) {
        candidate.label = `${candidate.baseLabel} · 卡 ${candidate.source.previewId} · 任务 ${candidate.source.sourceContinuationId}`;
      }
    }
    const keys = new Set<string>();
    const labels = new Set<string>();
    for (const candidate of candidates) {
      if (keys.has(candidate.candidateKey)) {
        return failure('stage_trial_source_choice_conflict', '试读来源候选键重复，无法唯一定位');
      }
      if (labels.has(candidate.label)) {
        return failure('stage_trial_source_choice_conflict', '试读来源选项标签重复，无法唯一定位');
      }
      keys.add(candidate.candidateKey);
      labels.add(candidate.label);
    }
    return { ok: true, candidates };
  }

  /**
   * 校验选中审核上的在途原文标注：旧审核无字段按未标注；损坏、错位、额外字段都不当作旧版放过。
   * 不读盘、不回显引文；校验值另由回执核对。
   */
  private validateReviewTrialInflight(
    draftText: string,
    review: ReviewRecord,
  ): { readonly ok: true; readonly mark?: TrialInflightMark } | Failure {
    const rawReview = objectRecord(review);
    if (rawReview === undefined) {
      return failure('trial_inflight_invalid', '试读审核记录结构无效；未把它当作旧版放过，未显示内容（未改接）。');
    }
    if (Object.hasOwn(rawReview, 'trialInflightSha256')) {
      return failure('trial_inflight_invalid', '审核上出现了试读卡校验值字段；校验值只认试读回执，未把它当作旧版放过（未改接）。');
    }
    const parsed = parseStoredTrialInflight(draftText, rawReview.trialInflight);
    if (parsed.kind === 'invalid') return failure(parsed.code, parsed.message);
    return parsed.kind === 'marked' ? { ok: true, mark: parsed.mark } : { ok: true };
  }

  /**
   * 核对选中试读回执上的在途原文校验值：仅旧卡无字段且审核也未标注可按未知有效；
   * 有标注无校验、原标注丢失、错校验、错类型、错位字段都不当作旧版放过。
   */
  private async verifyPreviewTrialInflight(
    preview: PreviewRecord,
    versionId: string,
    mark: TrialInflightMark | undefined,
  ): Promise<Failure | null> {
    const rawPreview = objectRecord(preview);
    if (rawPreview === undefined) {
      return failure('trial_inflight_invalid', '试读回执结构无效；未把它当作旧版放过，未显示内容（未改接）。');
    }
    if (Object.hasOwn(rawPreview, 'trialInflight')) {
      return failure('trial_inflight_invalid', '试读卡上出现了在途原文标注字段；标注只认审核记录，未把它当作旧版放过（未改接）。');
    }
    if (!Object.hasOwn(rawPreview, 'trialInflightSha256')) {
      if (mark === undefined) return null;
      return failure('trial_inflight_checksum_missing', '选中审核有在途原文标注，但试读卡没有有效校验值；未把它当作旧版放过，未显示内容（未改接）。');
    }
    const rawChecksum = rawPreview.trialInflightSha256;
    if (typeof rawChecksum !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(rawChecksum)) {
      return failure('trial_inflight_invalid', '试读卡的 trialInflightSha256 不是合法的 sha256 校验值；未把它当作旧版放过，未显示内容（未改接）。');
    }
    const expected = await this.ports.hasher.sha256(trialInflightSha256Payload(versionId, mark));
    if (rawChecksum !== expected) {
      return failure('trial_inflight_checksum_mismatch', '试读卡的 trialInflightSha256 与选中审核的在途原文标注不一致；未把它当作旧版放过，未显示内容（未改接）。');
    }
    return null;
  }

  /**
   * 重新出同版卡前的冲突检查：同 versionId 的既有卡只有在新校验值完全一致时才共享；
   * 错校验、错类型、错位字段、旧卡无校验而当前审核已有标注都视为已知冲突，不能洗成有效。
   */
  private trialInflightCardConflict(
    previews: readonly PreviewRecord[],
    versionId: string,
    expectedSha256: string,
    mark: TrialInflightMark | undefined,
  ): boolean {
    for (const preview of previews) {
      const raw = objectRecord(preview);
      if (raw === undefined || raw.trialSource === undefined) continue;
      const source = objectRecord(raw.trialSource);
      if (source?.versionId !== versionId) continue;
      if (Object.hasOwn(raw, 'trialInflight')) return true;
      if (Object.hasOwn(raw, 'trialInflightSha256')) {
        if (raw.trialInflightSha256 !== expectedSha256) return true;
      } else if (mark !== undefined) {
        return true;
      }
    }
    return false;
  }

  /**
   * 重新出同版卡前的动作摘要冲突检查；与在途原文同口径：同版旧卡缺字段而当前有正选、
   * 摘要不同或错位都视为已知冲突，不能靠再发卡洗白。
   */
  private trialActionsCardConflict(
    previews: readonly PreviewRecord[],
    versionId: string,
    expectedSha256: string | undefined,
  ): boolean {
    return sameVersionTrialActionsConflict(previews, versionId, expectedSha256);
  }

  /**
   * 从同一次已核绑定读取中解析本版动作：直接用 checked 留下的 sourceWork 记录与选中卡/审核，
   * 不重读源工作文件；分别报告缺省、单侧缺失、坏结构、摘要不符与同版卡冲突，坏记录不降级成无项。
   */
  private async readTrialActionsForBind(
    checked: PreparedStageTrialBindSource,
    actor: string,
  ): Promise<
    | {
      readonly ok: true;
      readonly actionStatus: 'unknown' | 'recorded';
      readonly did: readonly { readonly text: string }[];
      readonly saw: readonly { readonly fragment: string; readonly recognizedFrom?: string }[];
    }
    | Failure
  > {
    const record = checked.sourceWork.record;
    const source = checked.prepared.source;
    // 选中稿、审核、卡必须在该次记录里唯一；基础复核已校验，这里再作同口径兜底。
    if (countStringId(record.drafts, 'draftId', source.draftId) !== 1
      || countStringId(record.reviews, 'reviewId', source.reviewId) !== 1
      || countStringId(record.previews, 'previewId', source.previewId) !== 1) {
      return failure('stage_trial_actor_actions_card_conflict', '选中稿、审核或试读卡不能唯一定位；未交出动作记录');
    }
    const state = readStoredTrialActions(checked.prepared.review, checked.prepared.preview);
    if (state.kind === 'partial') {
      return failure('stage_trial_actor_actions_partial', '选中审核与试读卡的动作记录一侧缺失；未把它当作没有记录，未交出动作');
    }
    if (state.kind === 'invalid') {
      return failure('stage_trial_actor_actions_invalid', '选中审核或试读卡的动作记录结构无效；未交出动作');
    }
    if (state.kind === 'unknown') {
      if (this.trialActionsCardConflict(record.previews, source.versionId, undefined)) {
        return failure('stage_trial_actor_actions_card_conflict', '同版试读卡的动作摘要存在冲突；未交出动作');
      }
      return { ok: true, actionStatus: 'unknown', did: [], saw: [] };
    }
    const expected = await this.ports.hasher.sha256(trialActionsSha256Payload(source.versionId, state.record));
    if (state.sha256 !== expected) {
      return failure('stage_trial_actor_actions_checksum_mismatch', '试读卡的动作摘要与选中审核不一致；未交出动作');
    }
    if (this.trialActionsCardConflict(record.previews, source.versionId, expected)) {
      return failure('stage_trial_actor_actions_card_conflict', '同版试读卡的动作摘要存在冲突；未交出动作');
    }
    const projection = projectTrialActions(state.record, actor);
    return {
      ok: true,
      actionStatus: 'recorded',
      did: projection.did.map(item => ({ text: item.text })),
      saw: projection.saw.map(item => ({
        fragment: item.fragment,
        ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
      })),
    };
  }

  private async validateStageTrialPreview(
    ctx: CallContext,
    projectDir: string,
    index: ProjectIndex,
    work: PreparedWork,
    preview: PreviewRecord,
  ): Promise<PreparedStageTrialPreview | Failure> {
    const record = work.record.continuation;
    if (record.status !== 'open') {
      return failure('stage_trial_source_stale', '来源续写任务已经暂停、采用或结束，不能再作为试读来源');
    }
    if (record.projectId !== index.projectId || record.projectDir !== projectDir) {
      return failure('stage_trial_source_stale', '试读来源的作品或目录与当前作品不一致');
    }
    if (preview.plan !== undefined) {
      return failure('stage_trial_source_invalid', '正式采用卡不能充当 stage 试读来源');
    }
    if (!previewRecordShape(preview)) {
      return failure('stage_trial_source_invalid', '试读卡缺少必要的卡号、稿件、审核、会话或展示时间结构');
    }
    const source = preview.trialSource === undefined ? undefined : parseStageTrialPreviewSource(preview.trialSource);
    if (source === undefined) {
      return failure('stage_trial_source_invalid', '试读卡没有可核验的 stage 试读来源标识');
    }
    if (source.projectId !== record.projectId || source.projectDir !== projectDir
      || source.branchId !== record.branchId || source.sourceContinuationId !== record.continuationId
      || source.previewId !== preview.previewId || source.draftId !== preview.draftId
      || source.draftTextSha256 !== preview.draftTextSha256 || source.reviewId !== preview.reviewId
      || source.predecessor.chapterId !== record.predecessor.chapterId
      || source.predecessor.revisionId !== record.predecessor.revisionId
      || source.predecessor.order !== record.predecessor.order) {
      return failure('stage_trial_source_invalid', '试读来源元数据与原卡、冻结稿或审核回执不一致');
    }
    // 同一源任务里，被选卡、稿件和审核都必须能唯一定位；重复号不能靠 find 取第一条。
    if (countStringId(work.record.previews, 'previewId', source.previewId) !== 1
      || countStringId(work.record.drafts, 'draftId', source.draftId) !== 1
      || countStringId(work.record.reviews, 'reviewId', source.reviewId) !== 1) {
      return failure('stage_trial_source_choice_conflict', '来源任务里有同号卡、稿件或审核，无法唯一定位这张试读');
    }
    const checked = await this.checkPredecessor(ctx.workspace, work);
    if (isFailure(checked)) {
      return failure('stage_trial_source_stale', `试读来源的原正式接点已失效：${checked.message}`, { cause: checked.code });
    }
    const current = checked.index;
    const branch = current.branches.find(item => item.id === source.branchId);
    const chapter = current.chapters.find(item => item.id === source.predecessor.chapterId);
    if (branch === undefined || chapter === undefined || chapter.branchId !== source.branchId
      || chapter.order !== source.predecessor.order || chapter.revisionId !== source.predecessor.revisionId) {
      return failure('stage_trial_source_stale', '当前作品索引里的支线或原正式前章已经变化');
    }
    const draftCandidate = work.record.drafts.find(item =>
      draftRecordShape(item) && item.draftId === source.draftId);
    if (draftCandidate === undefined) {
      return failure('stage_trial_source_invalid', '来源任务的冻结稿结构不完整');
    }
    const draft = draftCandidate;
    if (draft.continuationId !== source.sourceContinuationId) {
      return failure('stage_trial_source_stale', '来源任务的冻结稿已不存在或不属于该任务');
    }
    if (!isStageTrialPreviewText(draft.text)) {
      return failure('stage_trial_source_stale', '这张历史试读稿超过 stage 展示通道上限，不能作为可选来源');
    }
    const actualTextSha256 = await this.ports.hasher.sha256(draft.text);
    if (draft.textSha256 !== source.draftTextSha256 || actualTextSha256 !== source.draftTextSha256
      || actualTextSha256 !== preview.draftTextSha256) {
      return failure('stage_trial_source_stale', '冻结稿正文与试读来源哈希不一致');
    }
    const reviewCandidate = work.record.reviews.find(item =>
      reviewRecordShape(item) && item.reviewId === source.reviewId);
    if (reviewCandidate === undefined) {
      return failure('stage_trial_source_invalid', '来源任务的审核回执结构不完整');
    }
    const review = reviewCandidate;
    if (review.draftId !== source.draftId
      || review.draftTextSha256 !== source.draftTextSha256) {
      return failure('stage_trial_source_stale', '来源任务的审核回执与冻结稿不一致');
    }
    if (review.verdict !== 'pass' || hasBlockingFinding(review.findings)) {
      return failure('stage_trial_source_stale', '这张试读卡的审核回执已不再是同版通过');
    }
    const matching = work.record.reviews.filter(item => {
      const value = objectRecord(item);
      return value !== undefined && value.draftId === source.draftId
        && value.draftTextSha256 === source.draftTextSha256;
    });
    if (matching.length === 0 || !matching.every(item => reviewRecordShape(item))) {
      return failure('stage_trial_source_invalid', '该稿的复核记录结构不完整，不能当作通过');
    }
    const latest = matching.at(-1);
    if (!reviewRecordShape(latest) || latest.verdict !== 'pass' || hasBlockingFinding(latest.findings)) {
      return failure('stage_trial_source_stale', '该稿之后的复核不再是通过状态');
    }
    // 选中审核的标注与选中回执的校验值必须成对有效；旧审核+旧卡均无新字段仍按未知有效。
    const markCheck = this.validateReviewTrialInflight(draft.text, review);
    if (isFailure(markCheck)) return markCheck;
    const inflightFailure = await this.verifyPreviewTrialInflight(preview, source.versionId, markCheck.mark);
    if (inflightFailure !== null) return inflightFailure;
    return {
      source,
      preview,
      draft,
      review,
      projectTitle: current.title,
      branchTitle: branch.title,
      predecessorTitle: record.predecessor.title,
      ...(markCheck.mark === undefined ? {} : { trialInflight: markCheck.mark }),
    };
  }

  /** 只把当前有效选择里属于 this actor 的旧闻交给演员材料；不含主笔事实、他人条目或 ID。 */
  async queryStagePriorHeard(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly continuationId: string; readonly actor: string },
  ): Promise<{ readonly ok: true; readonly priorHeard: readonly StageHandoffHeard[] } | Failure> {
    if (!this.stageHandoffEnabled) return { ok: true, priorHeard: [] };
    if (typeof input.actor !== 'string' || input.actor.length === 0) {
      return failure('stage_handoff_actor_invalid', '旧闻接收者不合法');
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    const loaded = await this.loadStageHandoffForTask(ctx, projectDir, work);
    if (isFailure(loaded)) return loaded;
    // 本人有被选中的旧话时，最终旧闻也要和本人旧话一起按限制后的实际可交付集合复核时点。
    if ((loaded.handoff?.resolved.said ?? []).some(item => item.speaker === input.actor)) {
      const checked = await this.queryStagePriorSaid(ctx, input);
      if (!checked.ok) return checked;
    }
    return { ok: true, priorHeard: loaded.handoff?.resolved.priorHeard.get(input.actor) ?? [] };
  }

  /**
   * 只把当前有效选择里属于 this actor 的本人旧话交给演员材料。
   * 不要求每条话有知识记录；有正式关联时按有效接点和整条记忆链核对遗忘/遮蔽。
   */
  async queryStagePriorSaid(
    ctx: CallContext,
    input: { readonly projectDir?: string; readonly continuationId: string; readonly actor: string },
  ): Promise<{ readonly ok: true; readonly priorSaid: readonly { readonly timing: string; readonly text: string }[] } | Failure> {
    if (!this.stageHandoffEnabled) return { ok: true, priorSaid: [] };
    if (typeof input.actor !== 'string' || input.actor.length === 0) {
      return failure('stage_handoff_actor_invalid', '旧话接收者不合法');
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    const loaded = await this.loadStageHandoffForTask(ctx, projectDir, work);
    if (isFailure(loaded)) return loaded;
    const selected = (loaded.handoff?.resolved.said ?? []).filter(item => item.speaker === input.actor);
    if (selected.length === 0) return { ok: true, priorSaid: [] };

    const loadedIndex = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loadedIndex)) return loadedIndex;
    const { index } = loadedIndex;
    const record = work.record.continuation;
    const handoff = loaded.handoff?.file;
    if (handoff === undefined) return { ok: true, priorSaid: [] };
    const range: StoryScopeRange = { branchId: record.branchId, throughOrder: record.predecessor.order };
    const allRecords = knowledgeRecordsOf(index);
    const scopedRecords = allRecords.filter(item => recordInScope(index, item.basis, range));
    const sourceContinuationId = handoff.sourceContinuationId;
    const branchId = record.branchId;
    const priorSaid: { readonly timing: string; readonly text: string }[] = [];
    const deliveredSaid: StageHandoffSaidFact[] = [];

    for (const speech of selected) {
      let blocked = false;
      // 先限定接点、持有人和支线再组成个人链；同 knowledgeId 的旁人记录不能冲掉本人的限制。
      const personalRecords = scopedRecords.filter(item =>
        item.holder === speech.speaker
        && (item.branchId === undefined || item.branchId === branchId));
      const personalStates = projectKnowledge(personalRecords);
      const matchingStates = personalStates.filter(state =>
        state.holder === speech.speaker
        && state.events.every(item => item.holder === state.acquired.holder)
        && state.events.some(item =>
          speechBindingMatch(index, item, speech, sourceContinuationId, branchId) === 'complete'));
      if (matchingStates.length > 0) {
        const sourceChecks = await this.loadKnowledgeSourceChecks(ctx, projectDir, index, matchingStates);
        blocked = matchingStates.some(state => {
          const acquiredAt = this.knowledgeBasisView(index, sourceChecks, state.acquired.basis);
          const updatedAt = state.latest.recordId === state.acquired.recordId
            ? undefined
            : this.knowledgeBasisView(index, sourceChecks, state.latest.basis);
          if (actorKnowledgeWithheld(state, acquiredAt, updatedAt) !== undefined) return true;
          // 从已命中的关联沿同人同链追溯：后续更新即使不重复绑定发言字段，
          // 只要章节无法定位，就不能冒充“没有后续限制”；明确未来章/别支线不连坐。
          return allRecords.some(item =>
            item.knowledgeId === state.knowledgeId
            && item.holder === state.holder
            && (item.branchId === undefined || item.branchId === branchId)
            && chapterOf(index, item.basis.chapterId) === undefined);
        });
      }
      if (!blocked) {
        blocked = personalStates.some(state => state.events.some(item =>
          speechBindingMatch(index, item, speech, sourceContinuationId, branchId) === 'partial'));
      }
      if (!blocked) {
        blocked = allRecords.some(item => {
          if (chapterOf(index, item.basis.chapterId) !== undefined) return false;
          const match = speechBindingMatch(index, item, speech, sourceContinuationId, branchId);
          return match === 'complete' || match === 'partial' || match === 'unverified';
        });
      }
      if (!blocked) {
        priorSaid.push({ timing: speech.timing, text: speech.text });
        deliveredSaid.push(speech);
      }
    }

    // 交接选中的集合不等于限制生效后的可交付集合：最终旧话和本人听闻共用实际授权复核时点。
    const events = loaded.handoff?.events;
    if (events === undefined) {
      return failure('stage_handoff_entry_invalid', '旧任务演员材料无法复核时点，请重新核实来源版本');
    }
    const fullSpeechIdsByEvent = new Map<string, Set<string>>();
    for (const fact of deliveredSaid) {
      const ids = fullSpeechIdsByEvent.get(fact.eventId) ?? new Set<string>();
      ids.add(fact.speechId);
      fullSpeechIdsByEvent.set(fact.eventId, ids);
    }
    const heardFragmentsByEvent = new Map<string, string[]>();
    const heardEventIds = new Set<string>();
    for (const entry of handoff.entries) {
      if (entry.holder !== input.actor) continue;
      const event = events.get(entry.eventId);
      if (event === undefined) continue;
      const perception = event.perceptions.find(item => item.holder === entry.holder);
      if (perception === undefined) continue;
      const fragments = heardFragmentsByEvent.get(event.id) ?? [];
      fragments.push(perception.fragment);
      heardFragmentsByEvent.set(event.id, fragments);
      heardEventIds.add(event.id);
    }
    const timingEvents = new Set<string>([
      ...deliveredSaid.map(fact => fact.eventId),
      ...heardEventIds,
    ]);
    for (const eventId of timingEvents) {
      const event = events.get(eventId);
      if (event === undefined) {
        return failure('stage_handoff_entry_invalid', '旧任务演员材料的时点无法复核，请重新核实来源版本');
      }
      if (stageSpeechTimingContentLeaks(
        event,
        fullSpeechIdsByEvent.get(eventId) ?? new Set<string>(),
        heardFragmentsByEvent.get(eventId) ?? [],
      )) {
        return failure('stage_handoff_entry_invalid', '旧任务演员材料的时点夹带未实际交付的发言，请重新核实来源版本');
      }
    }
    return { ok: true, priorSaid };
  }
  /** 暂停任务并持久化（条件更新；并发下失败也不覆盖别人的新写入）。 */
  private async suspend(
    workspace: WorkspacePort,
    work: PreparedWork,
    code: string,
    message: string,
  ): Promise<void> {
    if (work.record.continuation.status !== 'open') return;
    const suspended: WorkRecord = {
      ...work.record,
      continuation: {
        ...work.record.continuation,
        status: 'suspended',
        suspended: { code, message, at: this.ports.clock.nowIso() },
      },
    };
    await this.saveWork(workspace, work.projectDir, suspended, work.version);
  }

  private async markAdopted(
    workspace: WorkspacePort,
    projectDir: string,
    record: WorkRecord,
    adoption: AdoptionRecord,
    expectedVersion: string | undefined,
  ): Promise<Failure | null> {
    const updated: WorkRecord = {
      ...record,
      continuation: { ...record.continuation, status: 'adopted' },
      adoption,
    };
    return this.saveWork(workspace, projectDir, updated, expectedVersion);
  }

  /** 读取作品摘要与已有续写任务。 */
  async status(ctx: CallContext, input: (ProjectInput & { readonly continuationId?: string }) | undefined): Promise<StatusResult> {
    const projectDirResult = this.normalizeProjectDir(input?.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    if (input?.continuationId !== undefined) {
      return this.continuationStatus(ctx, projectDir, input.continuationId);
    }
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    const branches: BranchSummary[] = index.branches.map(branch => {
      const tip = tipOfBranch(index, branch.id);
      return {
        id: branch.id,
        title: branch.title,
        dir: branch.dir,
        chapterCount: chaptersOfBranch(index, branch.id).length,
        ...tip === undefined ? {} : {
          tip: {
            chapterId: tip.id,
            chapterTitle: tip.title,
            order: tip.order,
            revisionId: tip.revisionId,
            file: tip.file,
          },
        },
      };
    });
    const records = storyRecordsOf(index);
    const holdings = projectHoldings(records);
    const promises = projectPromises(records);
    return {
      ok: true,
      kind: 'project',
      projectDir,
      projectId: index.projectId,
      title: index.title,
      indexPath: joinPath(projectDir, PROJECT_INDEX_PATH),
      branches,
      chapterCount: index.chapters.length,
      storyStateCount: holdings.length,
      storyRecordCount: records.length,
      holdingCount: holdings.length,
      openPromiseCount: promises.filter(promise => promise.status === 'open').length,
      knowledgeRecordCount: knowledgeRecordsOf(index).length,
      knowledgeCount: projectKnowledge(knowledgeRecordsOf(index)).length,
      relationshipRecordCount: relationshipRecordsOf(index).length,
      relationshipCount: projectRelationships(relationshipRecordsOf(index)).length,
      continuations: await this.listContinuations(ctx.workspace, projectDir),
    };
  }

  private async listContinuations(workspace: WorkspacePort, projectDir: string): Promise<readonly ContinuationSummary[]> {
    const list = await workspace.list(joinPath(projectDir, WORK_DIR));
    if (!list.ok) return [];
    const summaries: ContinuationSummary[] = [];
    for (const entry of list.entries.slice(0, MAX_WORK_LIST)) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue;
      const continuationId = entry.name.slice(0, -'.json'.length);
      if (!CONTINUATION_ID_PATTERN.test(continuationId)) continue;
      const read = await workspace.readText(entry.relPath);
      if (!read.ok) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(read.text) as unknown;
      } catch {
        continue;
      }
      const parsed = parseWorkRecord(raw);
      if (!parsed.ok) continue;
      summaries.push(summarizeContinuation(parsed.record.continuation));
    }
    summaries.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    return summaries;
  }

  private async continuationStatus(
    ctx: CallContext,
    projectDir: string,
    continuationId: string,
  ): Promise<ContinuationStatusResult> {
    const work = await this.loadWork(ctx.workspace, projectDir, continuationId);
    if (isFailure(work)) return work;
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    let predecessorStatus: 'valid' | 'invalidated' | 'unreadable' = 'unreadable';
    let predecessorMessage: string | undefined;
    if (!isFailure(loaded)) {
      const chapter = loaded.index.chapters.find(item => item.id === work.record.continuation.predecessor.chapterId);
      const current = chapter === undefined
        ? null
        : await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
      const check = checkPredecessorBinding(loaded.index, work.record.continuation, current?.sha256 ?? null);
      predecessorStatus = check.ok ? 'valid' : 'invalidated';
      if (!check.ok) predecessorMessage = check.message;
    } else {
      predecessorMessage = loaded.message;
    }
    const current = currentDraft(work.record.drafts);
    return {
      ok: true,
      kind: 'continuation',
      projectDir,
      continuation: summarizeContinuation(work.record.continuation),
      ...summarizeWork(work.record, current?.draftId),
      predecessorStatus,
      ...predecessorMessage === undefined ? {} : { predecessorMessage },
    };
  }

  /**
   * 按本场人物、物件或事情只读查询跨章故事记录。
   *
   * `scene` 返回与本场有关的现状和未了承诺；`pending` 从最早留下的未了结承诺/待办
   * 开始查久悬项；`history` 连已结清和旧变化一起回查；`all` 是作者视图。
   * 给出 continuationId 时只查该支线、该前章及更早章节，不把后文或其他支线提前带进来。
   */
  async queryStoryRecords(ctx: CallContext, input: StoryQueryInput): Promise<StoryQueryResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const scope = input.scope ?? 'scene';
    if (scope !== 'scene' && scope !== 'pending' && scope !== 'history' && scope !== 'all') {
      return failure('invalid_scope', 'scope 必须是 scene/pending/history/all');
    }
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;

    let continuation: StoryContinuationView | undefined;
    let range: StoryScopeRange = {};
    if (input.continuationId !== undefined) {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const record = work.record.continuation;
      const chapter = index.chapters.find(item => item.id === record.predecessor.chapterId);
      let predecessorStatus: 'valid' | 'invalidated' | 'unreadable' = 'unreadable';
      if (chapter !== undefined) {
        const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
        const check = checkPredecessorBinding(index, record, current?.sha256 ?? null);
        predecessorStatus = check.ok ? 'valid' : 'invalidated';
      }
      range = { branchId: record.branchId, throughOrder: record.predecessor.order };
      continuation = {
        continuationId: record.continuationId,
        branchId: record.branchId,
        branchTitle: record.branchTitle,
        predecessor: {
          chapterId: record.predecessor.chapterId,
          title: record.predecessor.title,
          order: record.predecessor.order,
          revisionId: record.predecessor.revisionId,
        },
        predecessorStatus,
      };
    }

    const visibleRecords = storyRecordsOf(index).filter(record => recordInScope(index, record.basis, range));
    const holdings = projectHoldings(visibleRecords);
    const promises = projectPromises(visibleRecords);
    const terms = queryTerms(input.people, input.things, input.matters);
    const recordId = input.recordId?.trim();
    const includeHistory = input.includeHistory === true || scope === 'history';
    const limitInput = input.limit ?? 30;
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(limitInput) ? limitInput : 30));

    // 先按人/物/事情和 recordId 取“本次命中”的候选，再核来源，最后按核过的结清状态筛选。
    // 不能先按索引里的 fulfilled 筛掉再核：那会让“结清依据失效”的承诺从待办里消失。
    let matchedHoldings: readonly HoldingState[] = scope === 'pending' ? [] : holdings;
    let matchedPromises: readonly PromiseState[] = promises;
    if (recordId !== undefined) {
      matchedHoldings = matchedHoldings.filter(holding =>
        holding.events.some(event => event.recordId === recordId));
      matchedPromises = matchedPromises.filter(promise =>
        promise.promiseId === recordId || promise.events.some(event => event.recordId === recordId));
    }
    if (terms.length > 0) {
      matchedHoldings = matchedHoldings.filter(holding => holdingMatches(holding, terms));
      matchedPromises = matchedPromises.filter(promise => promiseMatches(promise, terms));
    }

    // 只核对本次命中的记录所引用的章节；同一章只读一次，不扫全书。
    const bases: StoryBasis[] = [];
    const seenBases = new Set<string>();
    const addBasis = (basis: StoryBasis): void => {
      const key = `${basis.chapterId}\u0000${basis.revisionId}\u0000${basis.quote}`;
      if (seenBases.has(key)) return;
      seenBases.add(key);
      bases.push(basis);
    };
    const addFieldBasis = (field: { readonly basis: StoryBasis } | undefined): void => {
      if (field !== undefined) addBasis(field.basis);
    };
    for (const holding of matchedHoldings) {
      addFieldBasis(holding.owner);
      addFieldBasis(holding.holder);
      addFieldBasis(holding.usable);
      addFieldBasis(holding.condition);
      addFieldBasis(holding.state);
      if (includeHistory) for (const event of holding.events) addBasis(event.basis);
    }
    for (const promise of matchedPromises) {
      const first = promise.events[0];
      const last = promise.events.at(-1);
      if (first !== undefined) addBasis(first.basis);
      if (last !== undefined) addBasis(last.basis);
      if (includeHistory) for (const event of promise.events) addBasis(event.basis);
    }
    const sourceChecks = await this.loadStorySourceChecks(ctx, projectDir, index, bases);

    const matchedHoldingViews = matchedHoldings
      .slice()
      .map(holding => viewHolding(index, holding, includeHistory, sourceChecks));
    const matchedPromiseViews = matchedPromises
      .slice()
      .map(promise => viewPromise(index, promise, includeHistory, range, sourceChecks));
    const pendingLike = (promise: StoryPromiseView): boolean =>
      promise.status === 'open' || promise.statusReview === 'needs_review';

    let selectedHoldingViews: readonly StoryHoldingView[] = matchedHoldingViews;
    let selectedPromiseViews: readonly StoryPromiseView[] = matchedPromiseViews;
    if (scope === 'pending') {
      selectedPromiseViews = matchedPromiseViews.filter(pendingLike);
    } else if (scope === 'scene') {
      selectedPromiseViews = matchedPromiseViews.filter(promise =>
        pendingLike(promise)
        || recordId !== undefined
        || (input.matters?.length ?? 0) > 0);
    }

    const holdingViews = selectedHoldingViews
      .slice()
      .sort(compareByChapterThenSubject);
    const promiseViews = selectedPromiseViews
      .slice()
      .sort((left, right) => {
        const leftPending = pendingLike(left);
        const rightPending = pendingLike(right);
        if (scope === 'pending') {
          const leftOrder = left.since.chapterOrder ?? 0;
          const rightOrder = right.since.chapterOrder ?? 0;
          if (leftOrder !== rightOrder) return leftOrder - rightOrder;
          if (leftPending !== rightPending) return leftPending ? -1 : 1;
          return right.historyCount - left.historyCount;
        }
        if (leftPending !== rightPending) return leftPending ? -1 : 1;
        const leftOrder = left.since.chapterOrder ?? 0;
        const rightOrder = right.since.chapterOrder ?? 0;
        return leftOrder - rightOrder;
      });
    const staleCount = holdingViews.filter(holding => holding.stale).length
      + promiseViews.filter(promise => promise.stale).length;
    const guidanceBase = scope === 'pending'
      ? '按留下章节从早到晚列出未了结或结清待核的承诺/待办；后文没提不等于已经兑现或免除。要结清时，把这里返回的 recordId 和正文依据一起写进本章 stateChanges，不能凭印象改旧值。'
      : scope === 'history'
        ? '这是历史回查，包含已结清和后续变化；当前状态以最新一条事件为准，旧事件只作经过和依据。'
        : '只带与查询词相关的记录和原句；没有列出的记录不等于不存在，不要替作者补造未记录的变化。未了结的承诺/待办不会因为后文没提而自动结清。';
    const guidance = `${guidanceBase} 标记为待核的记录只作线索：先回查对应原章，不要把旧内容当确定事实。`;
    const openPromiseCount = promiseViews.filter(promise => promise.status === 'open').length;
    const promisesNeedingReview = promiseViews.filter(promise => promise.statusReview === 'needs_review').length;

    return {
      ok: true,
      kind: 'story-records',
      projectDir,
      scope,
      ...(continuation === undefined ? {} : { continuation }),
      holdings: holdingViews.slice(0, limit),
      promises: promiseViews.slice(0, limit),
      counts: {
        visibleRecords: visibleRecords.length,
        holdings: holdingViews.length,
        promises: promiseViews.length,
        openPromises: openPromiseCount,
        promisesNeedingReview,
        stale: staleCount,
      },
      truncated: holdingViews.length > limit || promiseViews.length > limit,
      guidance,
    };
  }

  /**
   * 按人物查询所知。`view: "writer"` 是主写手核证视图，带完整原句；
   * `view: "character"` 只给某个角色自己实际感知或被告知的那部分，不带原句、不带别人的记录。
   * 角色视图必须给出 continuationId 和 holder，查询按该支线、该前章及更早章节截断。
   */
  async queryKnowledge(ctx: CallContext, input: KnowledgeQueryInput): Promise<KnowledgeQueryResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const view = input.view ?? 'writer';
    if (view !== 'writer' && view !== 'character') {
      return failure('invalid_knowledge_view', 'view 必须是 writer 或 character');
    }
    const holder = input.holder?.trim();
    if (view === 'character' && (holder === undefined || holder.length === 0)) {
      return failure('knowledge_holder_required', '按人物查询必须给出 holder；不会把所有人物所知混在一起返回');
    }
    if (view === 'character' && input.continuationId === undefined) {
      return failure('knowledge_scope_required', '按人物查询必须给出 continuationId，限定到本场支线和时点；不能用全作品视图冒充角色所知');
    }

    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;

    let continuation: StoryContinuationView | undefined;
    let range: StoryScopeRange = {};
    if (input.continuationId !== undefined) {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const record = work.record.continuation;
      const chapter = index.chapters.find(item => item.id === record.predecessor.chapterId);
      let predecessorStatus: 'valid' | 'invalidated' | 'unreadable' = 'unreadable';
      if (chapter !== undefined) {
        const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
        const check = checkPredecessorBinding(index, record, current?.sha256 ?? null);
        predecessorStatus = check.ok ? 'valid' : 'invalidated';
      }
      range = { branchId: record.branchId, throughOrder: record.predecessor.order };
      continuation = {
        continuationId: record.continuationId,
        branchId: record.branchId,
        branchTitle: record.branchTitle,
        predecessor: {
          chapterId: record.predecessor.chapterId,
          title: record.predecessor.title,
          order: record.predecessor.order,
          revisionId: record.predecessor.revisionId,
        },
        predecessorStatus,
      };
    }

    const visibleRecords = knowledgeRecordsOf(index).filter(record => recordInScope(index, record.basis, range));
    const terms = queryTerms(input.people, input.matters, input.topics);
    const recordId = input.recordId?.trim();
    const states = projectKnowledge(visibleRecords)
      .filter(state => holder === undefined || state.holder === holder)
      .filter(state => view === 'writer' || state.holder === holder)
      .filter(state => terms.length === 0 || knowledgeMatches(state, terms))
      .filter(state => recordId === undefined
        || state.knowledgeId === recordId
        || state.events.some(event => event.recordId === recordId))
      .sort((left, right) => {
        const leftOrder = chapterOf(index, left.acquired.basis.chapterId)?.order ?? 0;
        const rightOrder = chapterOf(index, right.acquired.basis.chapterId)?.order ?? 0;
        if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        return left.holder.localeCompare(right.holder, 'zh-CN');
      });
    const limitInput = input.limit ?? 30;
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(limitInput) ? limitInput : 30));
    const includeHistory = view === 'writer' && input.includeHistory === true;
    const sourceChecks = await this.loadKnowledgeSourceChecks(ctx, projectDir, index, states);

    const basisView = (basis: StoryBasis): KnowledgeBasisView => this.knowledgeBasisView(index, sourceChecks, basis);

    const knowledge = states.slice(0, limit).map(state => {
      // 获知依据和后来的记忆/信念更新分开核对；更新事件不能给最初的获知内容作证。
      const acquiredAt = basisView(state.acquired.basis);
      const updatedAt = state.latest.recordId === state.acquired.recordId
        ? undefined
        : basisView(state.latest.basis);
      const acquiredPerceived = state.acquired.perceivedText;
      if (view === 'character') {
        const sourceUnverified = acquiredAt.stale || (updatedAt !== undefined && updatedAt.stale);
        const withheld: NonNullable<KnowledgeView['withheld']> | undefined = sourceUnverified
          ? 'source_unverified'
          : state.memory === 'forgot'
            ? 'forgotten'
            : acquiredPerceived === undefined
              ? 'missing_perceived_text'
              : undefined;
        if (withheld !== undefined) {
          return {
            knowledgeId: state.knowledgeId,
            holder: state.holder,
            ...(withheld === 'forgotten' ? { memory: 'forgot' as const } : {}),
            acquiredAt,
            ...(updatedAt === undefined ? {} : { updatedAt }),
            withheld,
            note: withheld === 'source_unverified'
              ? '获知依据或后续更新待核；不把旧内容交给角色。'
              : withheld === 'forgotten'
                ? '角色已明确忘记；不把旧内容或原句交回。'
                : '没有记录角色实际感知的片段；不能用写手摘要代替。',
          };
        }
        return {
          knowledgeId: state.knowledgeId,
          holder: state.holder,
          content: acquiredPerceived as string,
          acquisition: state.acquisition,
          belief: state.belief,
          memory: state.memory,
          perceivedText: acquiredPerceived as string,
          ...(state.source === undefined ? {} : { source: state.source }),
          acquiredAt,
          ...(updatedAt === undefined ? {} : { updatedAt }),
        };
      }
      return {
        knowledgeId: state.knowledgeId,
        holder: state.holder,
        content: state.content,
        acquisition: state.acquisition,
        belief: state.belief,
        memory: state.memory,
        ...(state.acquired.perceivedText === undefined ? {} : { perceivedText: state.acquired.perceivedText }),
        ...(state.source === undefined ? {} : { source: state.source }),
        topics: state.topics,
        acquiredAt,
        ...(updatedAt === undefined ? {} : { updatedAt }),
        basisQuote: state.acquired.basis.quote,
        ...(includeHistory ? {
          history: state.events.map(event => {
            const eventChapter = chapterOf(index, event.basis.chapterId);
            return {
              recordId: event.recordId,
              content: event.content,
              acquisition: event.acquisition,
              belief: event.belief,
              memory: event.memory,
              ...(event.perceivedText === undefined ? {} : { perceivedText: event.perceivedText }),
              ...(event.source === undefined ? {} : { source: event.source }),
              topics: event.topics,
              basisQuote: event.basis.quote,
              chapterId: event.basis.chapterId,
              ...(eventChapter === undefined ? {} : { chapterTitle: eventChapter.title, chapterOrder: eventChapter.order }),
              ...(event.previousRecordId === undefined ? {} : { previousRecordId: event.previousRecordId }),
            };
          }),
        } : {}),
      };
    });
    const holders = new Set(knowledge.map(item => item.holder));
    return {
      ok: true,
      kind: 'character-knowledge',
      projectDir,
      view,
      ...(holder === undefined ? {} : { holder }),
      ...(continuation === undefined ? {} : { continuation }),
      knowledge,
      counts: {
        visibleRecords: visibleRecords.length,
        knowledge: states.length,
        holders: holders.size,
        withheld: knowledge.filter(item => 'withheld' in item).length,
      },
      truncated: states.length > limit,
      note: '查不到只代表没找到依据，不代表人物一定不知道；角色视图只返回该角色实际感知或被告知的部分，不包含别人的记录和完整原句。没有角色感知片段、来源待核或已明确忘记时，不把旧内容交给角色。',
    };
  }

  /**
   * 上一接点近况：只从当前前章、同人、最初获知事件上的唯一保留话题选一条。
   * 最后一条新记录若解除、待核、混标或无效，该类型留空，绝不回退旧记录。
   */
  private selectActorAtCut(
    index: ProjectIndex,
    states: readonly KnowledgeState[],
    sourceChecks: StorySourceChecks,
    holder: string,
    predecessorChapterId: string,
  ): readonly string[] {
    const positions = new Map(index.knowledgeRecords.map((record, position) => [record.recordId, position]));
    const latest = new Map<ActorCutType, { readonly state: KnowledgeState; readonly position: number; readonly info: ReturnType<typeof actorCutMarkerInfo> }>();
    for (const state of states) {
      const acquired = state.acquired;
      if (acquired.basis.chapterId !== predecessorChapterId) continue;
      // 混人认知链会同时影响链上出现的人物；它不能作为任何一方的有效近况。
      if (acquired.holder !== holder && !state.events.some(event => event.holder === holder)) continue;
      const info = actorCutMarkerInfo(acquired.topics);
      if (info.reserved.length === 0) continue;
      const touched: readonly ActorCutType[] = info.unknown ? ACTOR_CUT_TYPES : [...info.types];
      const position = positions.get(acquired.recordId) ?? -1;
      for (const type of touched) {
        const current = latest.get(type);
        if (current === undefined || position >= current.position) latest.set(type, { state, position, info });
      }
    }
    const basisFor = (basis: StoryBasis): KnowledgeBasisView => this.knowledgeBasisView(index, sourceChecks, basis);
    const items: string[] = [];
    for (const type of ACTOR_CUT_TYPES) {
      const candidate = latest.get(type);
      if (candidate === undefined) continue;
      const { state, info } = candidate;
      // 最后一条若是解除、混标、未知标记或格式不唯一，本类留空；不向前找。
      if (!info.wellFormed || info.reserved[0] !== ACTOR_CUT_START_TOPICS[type]) continue;
      if (state.events.some(event => event.holder !== state.acquired.holder)) continue;
      if (state.acquired.acquisition !== 'witnessed' || state.acquisition !== 'witnessed') continue;
      if (state.acquired.memory !== 'remembers' || state.memory !== 'remembers') continue;
      if (!['believes', 'unknown'].includes(state.acquired.belief) || !['believes', 'unknown'].includes(state.belief)) continue;
      const acquiredAt = basisFor(state.acquired.basis);
      if (acquiredAt.stale) continue;
      if (state.latest.recordId !== state.acquired.recordId) {
        const updatedAt = basisFor(state.latest.basis);
        if (updatedAt.stale) continue;
      }
      const perceived = state.acquired.perceivedText;
      if (typeof perceived !== 'string' || perceived.trim().length === 0 || perceived.length > 160) continue;
      if (!state.acquired.basis.quote.includes(perceived)) continue;
      items.push(perceived);
    }
    return items;
  }
  /**
   * stage 只试读演员内部选材：复用角色视图的支线范围、认知投影和来源核对，
   * 取回全部状态而不做普通查询的 30 条截断。普通 queryKnowledge 的输入、顺序、
   * 截断和输出完全不变；这里也不向模型开放参数。
   */
  async queryActorKnowledge(ctx: CallContext, input: ActorKnowledgeQueryInput): Promise<ActorKnowledgeQueryResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const holder = input.holder.trim();
    if (holder.length === 0) return failure('knowledge_holder_required', '按人物查询必须给出 holder；不会把所有人物所知混在一起返回');
    if (input.continuationId === undefined) return failure('knowledge_scope_required', '按人物查询必须给出 continuationId，限定到本场支线和时点');

    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    const record = work.record.continuation;
    const chapter = index.chapters.find(item => item.id === record.predecessor.chapterId);
    let predecessorStatus: 'valid' | 'invalidated' | 'unreadable' = 'unreadable';
    if (chapter !== undefined) {
      const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
      const check = checkPredecessorBinding(index, record, current?.sha256 ?? null);
      predecessorStatus = check.ok ? 'valid' : 'invalidated';
    }
    if (record.status !== 'open') return failure('predecessor_invalidated', '续写任务已结束或暂停；演员内部角色投影停止。');
    if (predecessorStatus !== 'valid') return failure('predecessor_invalidated', '续写任务接点已变化或读不到；演员内部角色投影停止。');
    const range: StoryScopeRange = { branchId: record.branchId, throughOrder: record.predecessor.order };
    const continuation: StoryContinuationView = {
      continuationId: record.continuationId,
      branchId: record.branchId,
      branchTitle: record.branchTitle,
      predecessor: {
        chapterId: record.predecessor.chapterId,
        title: record.predecessor.title,
        order: record.predecessor.order,
        revisionId: record.predecessor.revisionId,
      },
      predecessorStatus,
    };

    const visibleRecords = knowledgeRecordsOf(index).filter(record => recordInScope(index, record.basis, range));
    const orderedStates = [...projectKnowledge(visibleRecords)]
      .sort((left, right) => {
        const leftOrder = chapterOf(index, left.acquired.basis.chapterId)?.order ?? 0;
        const rightOrder = chapterOf(index, right.acquired.basis.chapterId)?.order ?? 0;
        if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        return left.holder.localeCompare(right.holder, 'zh-CN');
      });
    // 同一条认知的最初取得人和所有后续更新人必须一致；不让最初感知错投给后来的人。
    const states = orderedStates.filter(state => state.holder === holder && state.events.every(event => event.holder === state.acquired.holder));
    // 来源核对覆盖普通记忆与可能成为上一接点近况的最初记录。
    const sourceStates = orderedStates.filter(state => state.holder === holder || state.acquired.holder === holder);
    const sourceChecks = await this.loadKnowledgeSourceChecks(ctx, projectDir, index, sourceStates);

    const basisView = (basis: StoryBasis): KnowledgeBasisView => this.knowledgeBasisView(index, sourceChecks, basis);
    const atCut = this.selectActorAtCut(index, orderedStates, sourceChecks, holder, record.predecessor.chapterId);
    // 带内部保留标记的记录不再作为普通 memories 投送或占名额。
    const ordinaryStates = states.filter(state => !hasActorCutMarker(state.acquired.topics) && !hasActorCutMarker(state.topics));

    const knowledge = ordinaryStates.map(state => {
      const acquiredAt = basisView(state.acquired.basis);
      const updatedAt = state.latest.recordId === state.acquired.recordId
        ? undefined
        : basisView(state.latest.basis);
      const acquiredPerceived = state.acquired.perceivedText;
      const withheld = actorKnowledgeWithheld(state, acquiredAt, updatedAt);
      if (withheld !== undefined) {
        return {
          knowledgeId: state.knowledgeId,
          holder: state.holder,
          ...(withheld === 'forgotten' ? { memory: 'forgot' as const } : {}),
          acquiredAt,
          ...(updatedAt === undefined ? {} : { updatedAt }),
          withheld,
          note: withheld === 'source_unverified'
            ? '获知依据或后续更新待核；不把旧内容交给角色。'
            : withheld === 'forgotten'
              ? '角色已明确忘记；不把旧内容或原句交回。'
              : '没有记录角色实际感知的片段；不能用写手摘要代替。',
        };
      }
      return {
        knowledgeId: state.knowledgeId,
        holder: state.holder,
        content: acquiredPerceived as string,
        acquisition: state.acquisition,
        belief: state.belief,
        memory: state.memory,
        perceivedText: acquiredPerceived as string,
        ...(state.source === undefined ? {} : { source: state.source }),
        acquiredAt,
        ...(updatedAt === undefined ? {} : { updatedAt }),
      };
    });
    const holders = new Set(knowledge.map(item => item.holder));
    return {
      ok: true,
      kind: 'character-knowledge',
      projectDir,
      view: 'character',
      holder,
      continuation,
      knowledge,
      counts: {
        visibleRecords: visibleRecords.length,
        knowledge: ordinaryStates.length,
        holders: holders.size,
        withheld: knowledge.filter(item => 'withheld' in item).length,
      },
      truncated: false,
      note: '这是 stage 只试读的内部选材范围；普通角色查询的 30 条截断和输出不变。',
      ...(atCut.length === 0 ? {} : { atCut }),
    };
  }

  /**
   * 关系变化查询。
   * writer 视图给主写手核证，带完整方向、原因、谁知道和原句。
   * character 视图只给本人：自己的态度完整；别人对自己的态度，只有目标确实知道且来源可核时才出现。
   * 目标不知道或未知时，记录完全不出现在角色结果里，也不增加任何隐藏计数。
   */
  async queryRelationships(ctx: CallContext, input: RelationshipQueryInput): Promise<RelationshipQueryResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const view = input.view ?? 'writer';
    if (view !== 'writer' && view !== 'character') return failure('invalid_relationship_view', 'view 必须是 writer 或 character');
    const viewer = input.holder?.trim();
    if (view === 'character' && (viewer === undefined || viewer.length === 0)) {
      return failure('relationship_holder_required', '按人物查询关系必须给出 holder');
    }
    if (view === 'character' && input.continuationId === undefined) {
      return failure('relationship_scope_required', '按人物查询关系必须给出 continuationId，限定本场支线和时点');
    }
    if (input.aspect !== undefined && !['trust', 'respect', 'affection', 'fear', 'resentment', 'obligation', 'other'].includes(input.aspect)) {
      return failure('invalid_relationship_aspect', 'aspect 不合法');
    }

    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    let continuation: StoryContinuationView | undefined;
    let range: StoryScopeRange = {};
    if (input.continuationId !== undefined) {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const record = work.record.continuation;
      const chapter = index.chapters.find(item => item.id === record.predecessor.chapterId);
      let predecessorStatus: 'valid' | 'invalidated' | 'unreadable' = 'unreadable';
      if (chapter !== undefined) {
        const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
        const check = checkPredecessorBinding(index, record, current?.sha256 ?? null);
        predecessorStatus = check.ok ? 'valid' : 'invalidated';
      }
      range = { branchId: record.branchId, throughOrder: record.predecessor.order };
      continuation = {
        continuationId: record.continuationId,
        branchId: record.branchId,
        branchTitle: record.branchTitle,
        predecessor: {
          chapterId: record.predecessor.chapterId,
          title: record.predecessor.title,
          order: record.predecessor.order,
          revisionId: record.predecessor.revisionId,
        },
        predecessorStatus,
      };
    }

    const visibleRecords = relationshipRecordsOf(index).filter(record => recordInScope(index, record.basis, range));
    let states = projectRelationships(visibleRecords);
    const recordId = input.recordId?.trim();
    if (view === 'writer') {
      if (viewer !== undefined) states = states.filter(state => state.holder === viewer);
      const targetFilter = input.target?.trim();
      if (targetFilter !== undefined) states = states.filter(state => state.target === targetFilter);
      if (input.aspect !== undefined) states = states.filter(state => state.aspect === input.aspect);
      if (recordId !== undefined) {
        states = states.filter(state => state.relationshipId === recordId || state.events.some(event => event.recordId === recordId));
      }
    }
    states = states.slice().sort((left, right) => {
      const leftOrder = chapterOf(index, left.changeEvent.basis.chapterId)?.order ?? 0;
      const rightOrder = chapterOf(index, right.changeEvent.basis.chapterId)?.order ?? 0;
      if (leftOrder !== rightOrder) return leftOrder - rightOrder;
      return `${left.holder}→${left.target}`.localeCompare(`${right.holder}→${right.target}`, 'zh-CN');
    });

    const sourceChecks = await this.loadStorySourceChecks(ctx, projectDir, index, states.flatMap(state =>
      state.latest.recordId === state.changeEvent.recordId
        ? [state.changeEvent.basis]
        : [state.changeEvent.basis, state.latest.basis]));
    const basisView = (basis: StoryBasis): RelationshipBasisView => {
      const chapter = chapterOf(index, basis.chapterId);
      const check = sourceChecks.get(basis.chapterId);
      const sourceStatus: RelationshipBasisView['sourceStatus'] = check === undefined
        ? 'chapter_missing'
        : check.status === 'verified' && !(check.text?.includes(basis.quote) ?? false)
          ? 'quote_missing'
          : check.status;
      return {
        chapterId: basis.chapterId,
        ...(chapter === undefined ? {} : { chapterTitle: chapter.title, chapterOrder: chapter.order }),
        revisionId: basis.revisionId,
        revisionMatches: chapter !== undefined && chapter.revisionId === basis.revisionId,
        sourceStatus,
        stale: sourceStatus !== 'verified' || chapter === undefined || chapter.revisionId !== basis.revisionId,
      };
    };

    const limitInput = input.limit ?? 30;
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(limitInput) ? limitInput : 30));

    if (view === 'character') {
      const character: RelationshipCharacterView[] = [];
      for (const state of states) {
        const changedAt = basisView(state.changeEvent.basis);
        if (state.holder === viewer) {
          if (changedAt.stale) continue;
          character.push({
            relationshipId: state.relationshipId,
            viewer: viewer as string,
            direction: 'self',
            holder: state.holder,
            target: state.target,
            aspect: state.aspect,
            change: state.change,
            cause: state.cause,
          });
          continue;
        }
        // 目标角色只拿有原句依据、确实能感知的那一截；没有 targetPerception 就完全不出现。
        if (state.target !== viewer || state.knownByTarget !== 'yes' || state.targetPerception === undefined) continue;
        const awarenessAt = state.latest.recordId === state.changeEvent.recordId
          ? changedAt
          : basisView(state.latest.basis);
        if (awarenessAt.stale) continue;
        character.push({
          relationshipId: state.relationshipId,
          viewer: viewer as string,
          direction: 'incoming',
          holder: state.holder,
          target: state.target,
          perception: state.targetPerception,
        });
      }
      const visible = character.slice(0, limit);
      return {
        ok: true,
        kind: 'relationships',
        projectDir,
        view,
        ...(viewer === undefined ? {} : { holder: viewer }),
        ...(continuation === undefined ? {} : { continuation }),
        relationships: visible,
        counts: { visible: character.length, directions: character.length },
        truncated: character.length > limit,
        note: '按人物查询只返回你自己的态度，以及有原句依据、目标确实知道的实际感知片段；不返回写手摘要、关系标签或没说出口的原因；缺可交付依据时这条不出现。',
      };
    }

    const includeHistory = input.includeHistory === true;
    const relationships: RelationshipWriterView[] = states.slice(0, limit).map(state => {
      const changedAt = basisView(state.changeEvent.basis);
      const awarenessAt = state.latest.recordId === state.changeEvent.recordId
        ? undefined
        : basisView(state.latest.basis);
      let targetHiddenReason: RelationshipWriterView['targetHiddenReason'];
      if (state.knownByTarget === 'no') targetHiddenReason = 'target_does_not_know';
      else if (state.knownByTarget === 'unknown') targetHiddenReason = 'target_awareness_unknown';
      else if (state.targetKnown === undefined) targetHiddenReason = 'target_known_missing';
      else if (state.targetPerception === undefined) targetHiddenReason = 'target_perception_missing';
      else if (awarenessAt?.stale === true || changedAt.stale) targetHiddenReason = 'awareness_source_stale';
      return {
        relationshipId: state.relationshipId,
        holder: state.holder,
        target: state.target,
        aspect: state.aspect,
        change: state.change,
        cause: state.cause,
        ...(state.causeChapterId === undefined ? {} : { causeChapterId: state.causeChapterId }),
        knownByTarget: state.knownByTarget,
        ...(state.targetKnown === undefined ? {} : { targetKnown: state.targetKnown }),
        ...(state.targetPerception === undefined ? {} : { targetPerception: state.targetPerception }),
        changedAt,
        ...(awarenessAt === undefined ? {} : { awarenessAt }),
        targetView: targetHiddenReason === undefined ? 'visible' : 'hidden',
        ...(targetHiddenReason === undefined ? {} : { targetHiddenReason }),
        basisQuote: state.changeEvent.basis.quote,
        ...(includeHistory ? {
          history: state.events.map(event => {
            const eventChapter = chapterOf(index, event.basis.chapterId);
            return {
              recordId: event.recordId,
              change: event.change,
              cause: event.cause,
              knownByTarget: event.knownByTarget,
              ...(event.targetKnown === undefined ? {} : { targetKnown: event.targetKnown }),
              ...(event.targetPerception === undefined ? {} : { targetPerception: event.targetPerception }),
              basisQuote: event.basis.quote,
              chapterId: event.basis.chapterId,
              ...(eventChapter === undefined ? {} : { chapterTitle: eventChapter.title, chapterOrder: eventChapter.order }),
              ...(event.previousRecordId === undefined ? {} : { previousRecordId: event.previousRecordId }),
            };
          }),
        } : {}),
      };
    });
    const hiddenFromTarget = relationships.filter(item => item.targetView === 'hidden').length;
    return {
      ok: true,
      kind: 'relationships',
      projectDir,
      view,
      ...(viewer === undefined ? {} : { holder: viewer }),
      ...(continuation === undefined ? {} : { continuation }),
      relationships,
      counts: { visible: states.length, directions: new Set(states.map(state => state.relationshipId)).size, hiddenFromTarget },
      truncated: states.length > limit,
      note: '主写手视图能看到完整方向、原因和目标是否知道；目标不知道的记录不应交给角色视图。',
    };
  }

  /**
   * 剧情线回查（只读原型）：按查询词在已登记章节正文里找回相关段落。
   * 不创建“线”记录，不读试稿，不推断人物知道、事情完成或下一步。
   */
  async queryPlotline(ctx: CallContext, input: PlotlineQueryInput): Promise<PlotlineQueryResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const terms = normalizePlotlineTerms([
      ...input.matters ?? [],
      ...input.things ?? [],
      ...input.people ?? [],
    ]);
    if (terms.length === 0) {
      return failure('plotline_terms_required', '剧情线回查至少要给一个事情、物件或人名；不会不带条件翻全书');
    }
    const limitInput = input.limit ?? 20;
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(limitInput) ? limitInput : 20));
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;

    let continuation: StoryContinuationView | undefined;
    let range: StoryScopeRange = {};
    if (input.continuationId !== undefined) {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const record = work.record.continuation;
      const chapter = index.chapters.find(item => item.id === record.predecessor.chapterId);
      let predecessorStatus: 'valid' | 'invalidated' | 'unreadable' = 'unreadable';
      if (chapter !== undefined) {
        const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
        const check = checkPredecessorBinding(index, record, current?.sha256 ?? null);
        predecessorStatus = check.ok ? 'valid' : 'invalidated';
      }
      range = { branchId: record.branchId, throughOrder: record.predecessor.order };
      continuation = {
        continuationId: record.continuationId,
        branchId: record.branchId,
        branchTitle: record.branchTitle,
        predecessor: {
          chapterId: record.predecessor.chapterId,
          title: record.predecessor.title,
          order: record.predecessor.order,
          revisionId: record.predecessor.revisionId,
        },
        predecessorStatus,
      };
    }

    const requestedBranchId = input.branchId?.trim();
    if (requestedBranchId !== undefined && requestedBranchId.length > 0) {
      if (range.branchId !== undefined && range.branchId !== requestedBranchId) {
        return failure('branch_scope_mismatch', 'branchId 与 continuationId 所在支线不一致；分页范围不能混用两个支线');
      }
      if (range.branchId === undefined) {
        if (!index.branches.some(branch => branch.id === requestedBranchId)) {
          return failure('branch_not_found', `作品没有支线 ${JSON.stringify(requestedBranchId)}`);
        }
        range = { ...range, branchId: requestedBranchId };
      }
    }
    const branchScoped = range.branchId !== undefined;

    const scanLimitInput = input.scanLimit ?? 20;
    const scanLimit = Math.max(1, Math.min(200, Number.isSafeInteger(scanLimitInput) ? scanLimitInput : 20));
    const beforeOrder = input.beforeOrder;
    if (beforeOrder !== undefined && (!Number.isSafeInteger(beforeOrder) || beforeOrder < 1)) {
      return failure('invalid_before_order', 'beforeOrder 必须是正整数');
    }
    const chapters = index.chapters
      .filter(chapter => range.branchId === undefined || chapter.branchId === range.branchId)
      .filter(chapter => range.throughOrder === undefined || chapter.order <= range.throughOrder)
      .slice()
      .sort((left, right) => left.order - right.order);
    const pagePool = beforeOrder === undefined
      ? chapters
      : chapters.filter(chapter => chapter.order < beforeOrder);
    const scopeBranchCount = new Set(chapters.map(chapter => chapter.branchId)).size;
    const budgetTruncated = pagePool.length > scanLimit;
    if (!branchScoped && scopeBranchCount > 1 && (budgetTruncated || beforeOrder !== undefined)) {
      return failure(
        'branch_scope_required',
        '当前范围跨多条支线，分页必须明确给 branchId 或 continuationId；跨支线请一次查完，或按支线分别查。',
      );
    }
    // 从最新一批开始扫；beforeOrder 只在单支线内用来分批往前查。
    const scanned = pagePool.slice(-scanLimit);
    const matches: PlotlineHit[] = [];
    let unreadableChapters = 0;
    let changedChapters = 0;
    for (const chapter of scanned) {
      const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
      if (current === null) {
        unreadableChapters += 1;
        continue;
      }
      if (current.sha256 !== chapter.revisionId) {
        changedChapters += 1;
        continue;
      }
      const text = current.text;
      for (const paragraph of findPlotlineParagraphs(text, terms)) {
        matches.push({
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          chapterOrder: chapter.order,
          quote: paragraph.quote,
          matchedTerms: paragraph.matchedTerms,
        });
      }
    }
    const oldestScannedOrder = scanned[0]?.order;
    const complete = !budgetTruncated && unreadableChapters === 0 && changedChapters === 0;
    const nextBeforeOrder = budgetTruncated ? oldestScannedOrder : undefined;
    const hits = matches.slice(-limit);
    const lastHit = matches.at(-1);
    return {
      ok: true,
      kind: 'plotline-recall',
      projectDir,
      view: 'writer',
      terms,
      ...(continuation === undefined ? {} : { continuation }),
      hits,
      ...(lastHit === undefined ? {} : { lastHit }),
      scan: {
        chaptersInScope: chapters.length,
        branchScoped,
        chaptersScanned: scanned.length,
        complete,
        ...(oldestScannedOrder === undefined ? {} : { oldestScannedOrder }),
        ...(nextBeforeOrder === undefined ? {} : { nextBeforeOrder }),
      },
      counts: {
        matches: matches.length,
        returned: hits.length,
        unreadableChapters,
        changedChapters,
      },
      truncated: matches.length > limit,
      note: '只查已登记（已采用）且版本一致的章节正文；试稿和改过的文件不算发生。命中段落只是检索结果，同词可能不是同一件事；lastHit 只表示本次检索范围内最后命中的段落，不是剧情进度，也不证明事情完成或人物知道。分页只在单支线内安全：跨支线请一次查完，或给 branchId/continuationId 分别查；未查完时用 scan.nextBeforeOrder 分批往前查；后文没提不等于已经结束。',
    };
  }

  /**
   * 人物资料只供主写手按场取用；不读也不改变人物所知。
   * @param ctx 会话与工作区绑定。
   * @param input 已核验的续写接点、人物、主题与可选对象。
   * @returns 至多三条有据旧选择的只读视图；证据失效时只报待核位置。
   */
  async queryCharacterProfile(ctx: CallContext, input: CharacterProfileQueryInput): Promise<CharacterProfileQueryResult> {
    const project = this.normalizeProjectDir(input.projectDir);
    if (isFailure(project)) return project;
    const person = typeof input.person === 'string' ? input.person.trim() : undefined;
    const topic = typeof input.topic === 'string' ? input.topic.trim() : undefined;
    const counterpart = typeof input.counterpart === 'string' ? input.counterpart.trim() : undefined;
    if (!isProfileLabel(person, 80) || !isProfileLabel(topic, 48)
      || (input.counterpart !== undefined && !isProfileLabel(counterpart, 80))) {
      return failure('character_profile_query_invalid', '请给一位人物的 ID、姓名或别名和一个本场主题；本场涉及的对象可省略');
    }
    const projectDir = project.dir;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    const rec = work.record.continuation;
    const pinned = chapterOf(index, rec.predecessor.chapterId);
    const current = pinned === undefined ? null : await this.readChapterFile(ctx.workspace, projectDir, pinned.file);
    const checked = checkPredecessorBinding(index, rec, current?.sha256 ?? null);
    if (!checked.ok) return failure('predecessor_invalidated', checked.message);
    if (pinned === undefined || current === null || current.sha256 !== pinned.revisionId || rec.status !== 'open'
      || pinned.order !== rec.predecessor.order || pinned.branchId !== rec.branchId) {
      return failure('predecessor_invalidated', '续写任务已结束、暂停或前章发生变化；请先确认本场接点');
    }
    const { branchId } = rec;
    const throughOrder = pinned.order;
    const scope = { ok: true as const, kind: 'character-profile' as const, view: 'writer' as const, projectDir,
      continuationId: rec.continuationId, branchId, throughOrder, topic, ...(counterpart === undefined ? {} : { counterpart }) };
    const disclaimer = '旧选择和作者观察是写手参考，不是指令或当场定论，也不证明人物已经知情。实际所见所知另看本场原文或 writing_knowledge_query。';
    const data = await ctx.workspace.readText(joinPath(projectDir, CHARACTER_PROFILES_PATH));
    if (!data.ok) {
      return data.code === 'not_found'
        ? { ...scope, source: 'not_configured', entries: [], moreMatching: false, note: `作者尚未配置人物长期资料。不代建、不补造。${disclaimer}` }
        : failure('character_profiles_unreadable', '作者人物资料读不到；不能替作者补录');
    }
    if (data.text.length > MAX_CHARACTER_PROFILES_CHARS) return failure('character_profiles_too_large', '作者人物资料超过读取上限');
    let raw: unknown;
    try { raw = JSON.parse(data.text.replace(/^\uFEFF/u, '')) as unknown; }
    catch { return failure('character_profiles_invalid', '作者人物资料不是有效 JSON'); }
    const parsed = parseCharacterProfiles(raw);
    if (!parsed.ok) return failure('character_profiles_invalid', parsed.reason);
    if (parsed.profiles.projectId !== index.projectId) return failure('character_profiles_project_mismatch', '人物资料不属于此作品');

    // 用索引的章位、版本支线裁切，不相信作者文件自报的章序，也不读未知、后章或别版原文。
    const chapters = new Map(index.chapters.filter(c => c.branchId === branchId && c.order <= throughOrder).map(c => [c.id, c]));
    const matches = findCharacterProfiles(parsed.profiles, person)
      .map(p => ({ person: p, visible: p.notes.flatMap(note => {
        const chapter = chapters.get(note.basis.chapterId);
        return chapter === undefined ? [] : [{ note, chapter }];
      }) })).filter(p => p.visible.length > 0);
    if (matches.length > 1) return failure('character_profile_ambiguous', '本范围有多位人物使用这个名字或别名；请给作者指定的人物 ID');
    const picked = matches[0];
    const matching = (picked?.visible ?? []).filter(({ note }) => note.topics.includes(topic)
      && (note.counterpart === undefined || note.counterpart === counterpart))
      .sort((a, b) => Number(b.note.counterpart !== undefined) - Number(a.note.counterpart !== undefined)
        || b.chapter.order - a.chapter.order);
    const shortlist = matching.slice(0, CHARACTER_PROFILE_SCENE_LIMIT);
    const checks = new Map(await this.loadStorySourceChecks(ctx, projectDir, index,
      shortlist.filter(({ chapter }) => chapter.id !== pinned.id).map(({ note }) => note.basis)));
    checks.set(pinned.id, { status: 'verified', text: current.text });
    const entries: CharacterProfileNoteView[] = shortlist.map(({ note, chapter }) => {
      const identity = { noteId: note.id, chapterId: chapter.id, chapterOrder: chapter.order };
      const basis = basisView(index, note.basis, checks);
      if (basis.stale) return { ...identity, status: 'needs_review', reason: basis.sourceStatus };
      return { ...identity, status: 'verified', observation: note.observation, basis,
        ...(note.counterpart === undefined ? {} : { counterpart: note.counterpart }) };
    });
    return { ...scope, source: 'author-profiles', ...(picked === undefined ? {} : { person: { id: picked.person.id, name: picked.person.name } }),
      entries, moreMatching: matching.length > shortlist.length, note: disclaimer };
  }

  /**
   * 作者自管台账，只读已登记原稿/采用章的索引、版本和原句。
   * @param ctx 会话与工作区绑定。
   * @param input 续写接点，或作者明确指定的版本与章位。
   * @returns 各线在该时点的最后一条显式标注；证据不成立只报待核。
   */
  async queryPlotlineLedger(ctx: CallContext, input: PlotlineLedgerQueryInput): Promise<PlotlineLedgerResult> {
    const project = this.normalizeProjectDir(input.projectDir);
    if (isFailure(project)) return project;
    if (input.lineId !== undefined && !isPlotlineLedgerId(input.lineId)) {
      return failure('plotline_ledger_line_id_invalid', 'lineId 必须是作者台账里的稳定情节线 ID，不是检索词');
    }
    if (input.throughOrder !== undefined && (!Number.isSafeInteger(input.throughOrder) || input.throughOrder < 1)) {
      return failure('plotline_ledger_order_invalid', 'throughOrder 必须是大于零的已登记章序');
    }
    if (input.throughOrder !== undefined && input.continuationId !== undefined) {
      return failure('plotline_ledger_scope_conflict', '续写任务的前章已限定时点，不能另传 throughOrder；作者盘旧线请只给 branchId 和 throughOrder');
    }
    const projectDir = project.dir;
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    let branchId = input.branchId?.trim() || undefined;
    let throughOrder = input.throughOrder;
    if (input.continuationId !== undefined) {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const rec = work.record.continuation;
      if (branchId !== undefined && branchId !== rec.branchId) {
        return failure('branch_scope_mismatch', 'branchId 与续写任务所属的作品版本支线不一致');
      }
      const chapter = chapterOf(index, rec.predecessor.chapterId);
      const current = chapter === undefined ? null : await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
      const checked = checkPredecessorBinding(index, rec, current?.sha256 ?? null);
      if (!checked.ok) return failure('predecessor_invalidated', checked.message);
      if (rec.status === 'suspended' || chapter?.order !== rec.predecessor.order) {
        return failure('predecessor_invalidated', '续写任务已暂停或前章章序发生变化；请作者确认接点');
      }
      branchId = rec.branchId;
      throughOrder = rec.predecessor.order;
    }
    if (branchId === undefined && index.branches.length === 1) branchId = index.branches[0]?.id;
    if (branchId === undefined) return failure('plotline_ledger_branch_required', '作品有多条版本支线；请指定 branchId 或当前续写任务，不混在一张台账里');
    if (!index.branches.some(branch => branch.id === branchId)) return failure('invalid_branch', '作品索引没有这个版本支线');
    const tip = tipOfBranch(index, branchId)?.order ?? 0;
    if (throughOrder !== undefined && throughOrder > tip) return failure('plotline_ledger_order_invalid', '台账查询时点不能超过已登记的最后一章');
    const cap = throughOrder ?? tip;
    const scope = { ok: true as const, kind: 'plotline-ledger' as const, projectDir, branchId, throughOrder: cap };
    const read = await ctx.workspace.readText(joinPath(projectDir, PLOTLINE_LEDGER_PATH));
    if (!read.ok) {
      return read.code === 'not_found'
        ? { ...scope, source: 'not_configured', lines: [], note: '本作品未配置作者情节线台账；这不代表没有情节线，工具不会代建。' }
        : failure('plotline_ledger_unreadable', '作者情节线台账读不到，不能替作者补记。');
    }
    if (read.text.length > MAX_PLOTLINE_LEDGER_CHARS) return failure('plotline_ledger_too_large', '作者情节线台账超过读取上限');
    let raw: unknown;
    try { raw = JSON.parse(read.text.replace(/^\uFEFF/u, '')) as unknown; }
    catch { return failure('plotline_ledger_invalid', '作者情节线台账不是有效 JSON'); }
    const parsed = parsePlotlineLedger(raw);
    if (!parsed.ok) return failure('plotline_ledger_invalid', parsed.reason);
    if (parsed.ledger.projectId !== index.projectId) return failure('plotline_ledger_project_mismatch', '台账不属于此作品，未返回任何进度');
    const selected = parsed.ledger.lines.flatMap(line => {
      if (input.lineId !== undefined && input.lineId !== line.id) return [];
      const checkpoint = latestPlotlineCheckpoint(line, branchId, cap);
      if (checkpoint === undefined) return [];
      const chapter = chapterOf(index, checkpoint.basis.chapterId);
      const error = chapter === undefined ? 'chapter_missing' as const
        : chapter.branchId !== branchId || chapter.order !== checkpoint.chapterOrder ? 'anchor_mismatch' as const : undefined;
      return [{ line, checkpoint, error }];
    });
    const checks = await this.loadStorySourceChecks(ctx, projectDir, index,
      selected.filter(row => row.error === undefined).map(row => row.checkpoint.basis));
    const lines: PlotlineLedgerRow[] = selected.map(({ line, checkpoint, error }) => {
      const identity = { lineId: line.id, title: line.title, chapterId: checkpoint.basis.chapterId, chapterOrder: checkpoint.chapterOrder };
      if (error !== undefined) return { ...identity, status: 'needs_review', reason: error };
      const basis = basisView(index, checkpoint.basis, checks);
      if (basis.stale) return { ...identity, status: 'needs_review', reason: basis.sourceStatus };
      return { ...identity, status: 'verified', basis, progress: checkpoint.progress, pending: checkpoint.pending };
    });
    return { ...scope, source: 'author-ledger', lines,
      note: '进度与未了项由作者标注；工具核对原章、版本和原句，不推断进度。待核不退回旧接点，未标不等于结清。试稿和范围外章节不算。' };
  }

  /**
   * 旧章补录预览：只校验旧章版本、原句和记录链，不写索引。
   * 同一批事件按章节顺序串到同一物品/待办身份；不是两把同名物件。
   */
  async previewBackfill(ctx: CallContext, input: BackfillPreviewInput): Promise<BackfillPreviewResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    if (!Array.isArray(input.events) || input.events.length === 0) {
      return failure('backfill_empty', '旧章补录至少要给一条事件');
    }
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;

    let branchId = input.branchId?.trim() || undefined;
    let throughOrder: number | undefined;
    if (input.continuationId !== undefined) {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      branchId = work.record.continuation.branchId;
      throughOrder = work.record.continuation.predecessor.order;
    }

    const prepared: { chapter: ChapterRecord; change: StateChangeProposal; }[] = [];
    for (const event of input.events.slice().sort((left, right) => left.chapterOrder - right.chapterOrder)) {
      if (!Number.isSafeInteger(event.chapterOrder) || event.chapterOrder < 1) {
        return failure('backfill_chapter_invalid', 'chapterOrder 必须是正整数');
      }
      const chapter = index.chapters.find(item => item.order === event.chapterOrder
        && (branchId === undefined || item.branchId === branchId));
      if (chapter === undefined) {
        return failure('backfill_chapter_not_found', `找不到第 ${String(event.chapterOrder)} 章`);
      }
      if (throughOrder !== undefined && chapter.order > throughOrder) {
        return failure('backfill_out_of_scope', `第 ${String(chapter.order)} 章不在本场接点之前`);
      }
      branchId ??= chapter.branchId;
      if (chapter.branchId !== branchId) {
        return failure('branch_scope_required', '同一批旧章补录不能跨支线；请按支线分别补录');
      }
      const quote = typeof event.change.basisQuote === 'string' ? event.change.basisQuote.trim() : '';
      if (quote.length === 0) return failure('backfill_basis_missing', '每条补录候选都必须带 basisQuote');
      const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
      if (current === null) return failure('backfill_source_unreadable', `第 ${String(chapter.order)} 章读不到`);
      if (current.sha256 !== chapter.revisionId) {
        return failure('backfill_source_changed', `第 ${String(chapter.order)} 章正文已变；请重新回查并生成候选`);
      }
      if (!current.text.includes(quote)) {
        return failure('backfill_basis_missing', `第 ${String(chapter.order)} 章找不到依据句：${quote}`);
      }
      prepared.push({ chapter, change: { ...event.change, basisQuote: quote } });
    }
    if (branchId === undefined) return failure('backfill_branch_missing', '无法确定补录支线');
    const branch = index.branches.find(item => item.id === branchId);
    if (branch === undefined) return failure('backfill_branch_missing', `找不到支线：${branchId}`);

    // 先在内存中试接一次，给作者展示新记录/接到已有记录，不落盘。
    let previewRecords: readonly StoryRecord[] = index.storyRecords;
    let previewSequence = 0;
    const previewEvents: { event: BackfillPlanEvent; summary: string }[] = [];
    const chapterOrderById = new Map(index.chapters.map(chapter => [chapter.id, chapter.order]));
    for (const item of prepared) {
      let locked: StateChangeProposal = { ...item.change };
      const kind = locked.kind ?? 'holding';
      if (kind === 'holding' && locked.newIdentity !== true) {
        const holdings = projectHoldings(previewRecords);
        const sameSubject = locked.recordId === undefined && locked.subject !== undefined
          ? holdings.filter(holding => holding.subject === locked.subject)
          : [];
        if (sameSubject.length > 1) {
          return failure(
            'story_record_ambiguous',
            `同一支线有多件“${String(locked.subject)}”；请用预览返回的 recordId 指定要接的那一件`,
          );
        }
        const target = locked.recordId !== undefined
          ? holdings.find(holding => holding.events.some(event => event.recordId === locked.recordId))
          : sameSubject[0];
        if (target !== undefined) {
          // 锁定预览时看到的那一条链，确认后不能按同名改成另一条。
          const latest = target.events.at(-1);
          if (latest !== undefined && !latest.recordId.startsWith('backfill-preview:')) {
            locked = { ...locked, recordId: latest.recordId };
          }
        } else if (locked.recordId === undefined) {
          // 预览是新建；确认后即使出现同名记录，也仍是新建，不静默合并。
          locked = { ...locked, newIdentity: true };
        }
      } else if (kind === 'promise') {
        const promises = projectPromises(previewRecords);
        const target = locked.recordId !== undefined
          ? promises.find(promise => promise.promiseId === locked.recordId
            || promise.events.some(event => event.recordId === locked.recordId))
          : undefined;
        if (target !== undefined) {
          const first = target.events[0];
          const firstOrder = first === undefined ? undefined : chapterOrderById.get(first.basis.chapterId);
          if (firstOrder !== undefined && firstOrder > item.chapter.order) {
            return failure(
              'backfill_future_promise',
              `第 ${String(item.chapter.order)} 章还不能结清第 ${String(firstOrder)} 章才许下的承诺`,
            );
          }
          const latest = target.events.at(-1);
          if (latest !== undefined && !latest.recordId.startsWith('backfill-preview:')) {
            locked = { ...locked, recordId: latest.recordId };
          }
        } else if ((locked.status ?? 'open') !== 'open') {
          return failure('backfill_future_promise', '没有更早的承诺记录，不能从旧章补出“已兑现”');
        }
      }
      const applied = applyStoryChanges(
        previewRecords,
        [locked],
        { chapterId: item.chapter.id, revisionId: item.chapter.revisionId, quote: locked.basisQuote },
        branchId,
        kindOfRecord => {
          previewSequence += 1;
          return `backfill-preview:${kindOfRecord === 'holding' ? 'h' : 'p'}${previewSequence}`;
        },
      );
      if (applied.ok !== true) return failure(applied.code, applied.message);
      previewRecords = applied.records;
      const event = applied.events[0];
      if (event === undefined) return failure('backfill_empty', '补录事件没有生成记录');
      const summary = event.kind === 'holding'
        ? `${event.subject}：${event.changes.state}`
        : `${event.promiseKind === 'assignment' ? '待办' : '承诺'}：${event.content}（${event.status}）`;
      previewEvents.push({
        event: {
          chapterId: item.chapter.id,
          chapterTitle: item.chapter.title,
          chapterOrder: item.chapter.order,
          revisionId: item.chapter.revisionId,
          change: locked,
          isNew: event.previousRecordId === undefined,
          ...(event.previousRecordId === undefined ? {} : { previousRecordId: event.previousRecordId }),
          recordId: event.recordId,
        },
        summary,
      });
    }

    const fingerprint = await this.ports.hasher.sha256(JSON.stringify(previewEvents.map(item => ({
      chapterId: item.event.chapterId,
      revisionId: item.event.revisionId,
      change: item.event.change,
    }))));
    const recordIdPrefix = `backfill:${fingerprint.slice('sha256:'.length, 'sha256:'.length + 12)}:`;
    const plan: BackfillPlan = {
      backfillId: this.ports.ids.next('backfill'),
      projectDir,
      branchId,
      branchTitle: branch.title,
      events: previewEvents.map(({ event }, index) => ({
        ...event,
        recordId: `${recordIdPrefix}${event.change.kind === 'promise' ? 'p' : 'h'}${String(index + 1)}`,
      })),
      fingerprint,
      recordIdPrefix,
    };
    return {
      ok: true,
      plan,
      candidates: previewEvents.map(({ event, summary }) => ({
        kind: event.change.kind === 'promise' ? 'promise' : 'holding',
        chapterOrder: event.chapterOrder,
        chapterTitle: event.chapterTitle,
        quote: event.change.basisQuote,
        isNew: event.isNew,
        summary,
      })),
      note: '这只是旧章补录候选；作者确认后才写索引。不改正文，不新建章节，不从一条推断另一条。',
      formalStateWritten: false,
    };
  }

  /** 作者确认后写入补录事件；来源版本、重复批次和索引版本都会重核。 */
  async applyBackfill(ctx: CallContext, plan: BackfillPlan): Promise<BackfillApplyResult> {
    const projectDirResult = this.normalizeProjectDir(plan.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    if (index.storyRecords.some(record => record.recordId.startsWith(plan.recordIdPrefix))) {
      return failure('backfill_already_applied', '同一批旧章补录已经写入，拒绝重复');
    }
    let records: StoryRecord[] = index.storyRecords.slice();
    let sequence = 0;
    const appliedIds: string[] = [];
    const chapterOrder = new Map(index.chapters.map(chapter => [chapter.id, chapter.order]));
    const orderOf = (record: StoryRecord): number => chapterOrder.get(record.basis.chapterId) ?? Number.MAX_SAFE_INTEGER;
    for (const event of plan.events) {
      if ((event.change.kind ?? 'holding') === 'promise') {
        const promises = projectPromises(records);
        const target = event.change.recordId === undefined
          ? undefined
          : promises.find(promise => promise.promiseId === event.change.recordId
            || promise.events.some(item => item.recordId === event.change.recordId));
        if (target !== undefined) {
          const first = target.events[0];
          const firstOrder = first === undefined ? undefined : orderOf(first);
          if (firstOrder !== undefined && firstOrder > event.chapterOrder) {
            return failure(
              'backfill_future_promise',
              `第 ${String(event.chapterOrder)} 章还不能结清第 ${String(firstOrder)} 章才许下的承诺`,
            );
          }
        } else if ((event.change.status ?? 'open') !== 'open') {
          return failure('backfill_future_promise', '没有更早的承诺记录，不能从旧章补出“已兑现”');
        }
      }
      const chapter = index.chapters.find(item => item.id === event.chapterId);
      if (chapter === undefined) return failure('backfill_chapter_not_found', `找不到章节：${event.chapterId}`);
      if (chapter.revisionId !== event.revisionId) {
        return failure('backfill_source_changed', `第 ${String(chapter.order)} 章索引版本已不是候选锁定的版本；请重新回查并生成候选`);
      }
      const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
      if (current === null) return failure('backfill_source_unreadable', `第 ${String(chapter.order)} 章读不到`);
      if (current.sha256 !== event.revisionId) {
        return failure('backfill_source_changed', `第 ${String(chapter.order)} 章正文已变；请重新回查并生成候选`);
      }
      if (!current.text.includes(event.change.basisQuote)) {
        return failure('backfill_basis_missing', `第 ${String(chapter.order)} 章找不到依据句`);
      }
      const applied = applyStoryChanges(
        records,
        [event.change],
        { chapterId: chapter.id, revisionId: event.revisionId, quote: event.change.basisQuote },
        plan.branchId,
        kind => {
          sequence += 1;
          return `${plan.recordIdPrefix}${kind === 'holding' ? 'h' : 'p'}${String(sequence)}`;
        },
      );
      if (applied.ok !== true) return failure(applied.code, applied.message);
      records = applied.records.slice();
      const insertedIds = new Set(applied.events.map(item => item.recordId));
      const inserted = records.filter(record => insertedIds.has(record.recordId));
      records = records.filter(record => !insertedIds.has(record.recordId));
      // 补录的是故事时间，不是写入时间：按章节顺序插回，最新状态仍由后章记录决定。
      for (const record of inserted) {
        const at = records.findIndex(item =>
          (item.branchId === undefined || item.branchId === plan.branchId)
          && orderOf(item) > event.chapterOrder);
        if (at < 0) records.push(record);
        else records.splice(at, 0, record);
      }
      appliedIds.push(...applied.events.map(item => item.recordId));
    }
    const write = await ctx.workspace.replaceFile(
      joinPath(projectDir, PROJECT_INDEX_PATH),
      `${JSON.stringify({ ...index, storyRecords: records, storyState: deriveStoryState(records) }, null, 2)}\n`,
      loaded.version,
    );
    if (!write.ok) {
      return failure(
        write.code === 'stale' ? 'index_stale' : write.code === 'sandbox_denied' ? 'sandbox_denied' : 'io_error',
        `写入旧章补录失败：${write.message}`,
      );
    }
    return { ok: true, projectDir, fingerprint: plan.fingerprint, recordIds: appliedIds, storyRecords: records.length };
  }

  private async requireUnregisteredWrite(ctx: CallContext, request: UnregisteredWriteRequest): Promise<Failure | undefined> {
    const decision = await ctx.confirmUnregisteredWrite?.(request);
    if (decision === 'confirmed') return undefined;
    return decision === 'declined'
      ? failure('unregistered_write_declined', '作者未确认，未写入')
      : failure('unregistered_write_unavailable', '宿主无法取得作者确认，未写入');
  }

  /** 登记一部作品：扫描各支线目录里的 Markdown 原稿，写入正式索引。 */
  async initProject(ctx: CallContext, input: InitInput): Promise<InitResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const title = input.title.trim();
    if (title.length === 0) return failure('invalid_project', '作品标题不能为空');
    if (input.branches.length === 0) return failure('invalid_project', '至少登记一条支线');
    const existing = await ctx.workspace.readText(joinPath(projectDir, PROJECT_INDEX_PATH));
    if (existing.ok) {
      return failure('project_exists', `作品索引已存在：${joinPath(projectDir, PROJECT_INDEX_PATH)}；不会覆盖`);
    }
    if (!existing.ok && existing.code !== 'not_found') {
      return failure('io_error', `检查作品索引失败：${existing.message}`);
    }

    const branchIds = new Set<string>();
    const branchDirs = new Set<string>();
    const branches: { id: string; title: string; dir: string }[] = [];
    for (const branch of input.branches) {
      const id = branch.id.trim();
      const branchTitle = branch.title.trim();
      if (id.length === 0 || branchTitle.length === 0) {
        return failure('invalid_project', '支线 id 与标题都不能为空');
      }
      const dir = normalizeRelativePath(branch.dir.trim());
      if (!dir.ok) return failure('invalid_project', `支线目录不合法：${dir.reason}`);
      if (branchIds.has(id)) return failure('invalid_project', `支线 id 重复：${id}`);
      if (branchDirs.has(dir.path)) return failure('invalid_project', `支线目录重复：${dir.path}`);
      branchIds.add(id);
      branchDirs.add(dir.path);
      branches.push({ id, title: branchTitle, dir: dir.path });
    }

    const chapters: {
      id: string;
      branchId: string;
      order: number;
      title: string;
      file: string;
      revisionId: string;
      origin: 'existing';
      adoptedAt: string;
    }[] = [];
    const now = this.ports.clock.nowIso();
    for (const branch of branches) {
      const listed = await ctx.workspace.list(joinPath(projectDir, branch.dir));
      if (!listed.ok) {
        if (listed.code === 'not_found') {
          return failure('branch_dir_missing', `支线《${branch.title}》的目录不存在：${branch.dir}`, { dir: branch.dir });
        }
        return failure('io_error', `列举支线目录失败：${listed.message}`);
      }
      const markdown = listed.entries
        .filter(entry => entry.kind === 'file' && entry.name.toLowerCase().endsWith('.md'))
        .slice()
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN', { numeric: true }));
      let order = 0;
      for (const entry of markdown) {
        const read = await ctx.workspace.readText(entry.relPath);
        if (!read.ok) return failure('io_error', `读取原稿失败：${read.message}`, { file: entry.relPath });
        const text = normalizeChapterText(read.text);
        const sha256 = await this.ports.hasher.sha256(text);
        order += 1;
        chapters.push({
          id: `ch-${branch.id}-${String(order).padStart(3, '0')}`,
          branchId: branch.id,
          order,
          title: entry.name.replace(/\.md$/iu, ''),
          file: projectRelativePath(projectDir, entry.relPath),
          revisionId: sha256,
          origin: 'existing',
          adoptedAt: now,
        });
      }
    }

    const projectId = input.projectId?.trim() || this.ports.ids.next('project');
    const index: ProjectIndex = {
      version: PROJECT_INDEX_VERSION,
      projectId,
      title,
      branches,
      chapters,
      storyRecords: [],
      knowledgeRecords: [],
      relationshipRecords: [],
      storyState: [],
    };
    if (ctx.confirmUnregisteredWrite !== undefined) {
      const target = joinPath(projectDir, PROJECT_INDEX_PATH);
      const identity = await ctx.workspace.identityOf(target);
      if (!identity.ok) return failure('io_error', '无法解析作品索引目标');
      const denied = await this.requireUnregisteredWrite(ctx, { kind: 'register', projectDir, path: target,
        summary: `将《${title}》登记为作品？`,
        detail: `将登记 ${String(chapters.length)} 章；不会改正文。\n支线目录：${branches.map(branch => branch.dir).join('、')}` });
      if (denied !== undefined) return denied;
      const after = await ctx.workspace.identityOf(target);
      if (!after.ok || after.identity !== identity.identity) return failure('file_conflict', '索引目标已变化，请重新确认');
      for (const chapter of chapters) {
        const read = await ctx.workspace.readText(joinPath(projectDir, chapter.file));
        if (!read.ok || await this.ports.hasher.sha256(normalizeChapterText(read.text)) !== chapter.revisionId) {
          return failure('file_conflict', '确认期间原稿已变化，请重新登记');
        }
      }
    }
    const write = await ctx.workspace.createFile(
      joinPath(projectDir, PROJECT_INDEX_PATH),
      `${JSON.stringify(index, null, 2)}\n`,
    );
    if (!write.ok) {
      if (write.code === 'already_exists') {
        return failure('project_exists', '作品索引已被其他调用创建，不会覆盖');
      }
      return failure(write.code === 'sandbox_denied' ? 'sandbox_denied' : 'io_error', `写入作品索引失败：${write.message}`);
    }
    const summaries = branches.map(branch => {
      const tip = tipOfBranch(index, branch.id);
      return {
        id: branch.id,
        title: branch.title,
        dir: branch.dir,
        chapterCount: chaptersOfBranch(index, branch.id).length,
        ...tip === undefined ? {} : {
          tip: {
            chapterId: tip.id,
            chapterTitle: tip.title,
            order: tip.order,
            revisionId: tip.revisionId,
            file: tip.file,
          },
        },
      };
    });
    return {
      ok: true,
      projectDir,
      projectId,
      title,
      indexPath: joinPath(projectDir, PROJECT_INDEX_PATH),
      branches: summaries,
      chapterCount: chapters.length,
    };
  }

  /** 作品材料文件读写守卫：按宿主解析后的真实文件身份判断，拒绝 .writing 状态与所有项目中已登记的正文。 */
  private async guardedMaterialPath(
    ctx: CallContext,
    projectDir: string,
    rawPath: string,
  ): Promise<{ ok: true; projectRelative: string; workspacePath: string; identity: string; registeredProject: boolean } | Failure> {
    const normalized = normalizeRelativePath(rawPath);
    if (!normalized.ok) return failure('invalid_path', `路径不合法：${normalized.reason}`);
    const workspacePath = joinPath(projectDir, normalized.path);
    const rootIdentity = await ctx.workspace.identityOf('.');
    const targetIdentity = await ctx.workspace.identityOf(workspacePath);
    const declaredProject = ctx.confirmUnregisteredWrite === undefined ? rootIdentity : await ctx.workspace.identityOf(projectDir);
    if (!rootIdentity.ok || !targetIdentity.ok || !declaredProject.ok) {
      return failure('io_error', '无法解析工作区路径的真实文件身份');
    }
    const root = rootIdentity.identity;
    const target = targetIdentity.identity;
    if (target !== root && !target.startsWith(`${root}/`)) {
      return failure('invalid_path', '目标不在当前工作区内');
    }
    const relative = target === root ? '' : target.slice(root.length + 1);
    const segments = relative.split('/').filter(Boolean);
    if (segments.some(segment => segment.toLowerCase() === '.writing')) {
      return failure('formal_path_protected', '不能直接写入 .writing/ 下的作品索引或插件工作记录');
    }
    const declared = declaredProject.identity;
    let registeredProject = false;
    // 从工作区根到目标的各级祖先目录都查作品索引：任何项目里已登记的正文都拒绝直接用文件工具写。
    for (let depth = 0; depth < segments.length; depth += 1) {
      const candidateDir = depth === 0 ? '.' : segments.slice(0, depth).join('/');
      const indexRead = await ctx.workspace.readText(
        candidateDir === '.' ? PROJECT_INDEX_PATH : `${candidateDir}/${PROJECT_INDEX_PATH}`,
      );
      if (!indexRead.ok) {
        if (indexRead.code === 'not_found') continue;
        return failure('io_error', `读取作品索引失败：${indexRead.message}`);
      }
      let raw: unknown;
      try {
        raw = JSON.parse(indexRead.text) as unknown;
      } catch {
        return failure('project_invalid', '作品索引不是合法 JSON，拒绝在无法确认正式状态时写文件');
      }
      const parsed = parseProjectIndex(raw);
      if (!parsed.ok) return failure('project_invalid', `作品索引校验失败：${parsed.errors.join('；')}`);
      if (ctx.confirmUnregisteredWrite !== undefined) {
        const candidateIdentity = await ctx.workspace.identityOf(candidateDir);
        if (candidateIdentity.ok && candidateIdentity.identity === declared) registeredProject = true;
      }
      for (const chapter of parsed.index.chapters) {
        const chapterRel = candidateDir === '.' ? chapter.file : `${candidateDir}/${chapter.file}`;
        const chapterIdentity = await ctx.workspace.identityOf(chapterRel);
        if (chapterIdentity.ok && chapterIdentity.identity === target) {
          return failure(
            'formal_path_protected',
            `“${chapter.file}”是已登记的作品正文；已登记正文只能通过写作闭环修改/采用，不能用通用文件工具直接写`,
          );
        }
      }
    }
    return { ok: true, projectRelative: normalized.path, workspacePath, identity: target, registeredProject };
  }

  private async confirmUnregisteredMaterial(ctx: CallContext, projectDir: string, rawPath: string,
    guarded: { workspacePath: string; identity: string; registeredProject: boolean }, kind: UnregisteredWriteRequest['kind'],
    summary: string, text: string | undefined, expectedVersion: string | undefined, existed: boolean): Promise<Failure | undefined> {
    if (ctx.confirmUnregisteredWrite === undefined || guarded.registeredProject) return undefined;
    const denied = await this.requireUnregisteredWrite(ctx, { kind, projectDir, path: guarded.workspacePath, summary,
      ...(text === undefined ? {} : { detail: `拟写内容哈希：${await this.ports.hasher.sha256(text)}\n开头：${text.slice(0, 180)}` }) });
    if (denied !== undefined) return denied;
    const checked = await this.guardedMaterialPath(ctx, projectDir, rawPath);
    if (isFailure(checked)) return checked;
    const state = await ctx.workspace.stat(guarded.workspacePath);
    if (checked.identity !== guarded.identity || !state.ok || state.exists !== existed ||
      (existed && (expectedVersion === undefined || expectedVersion !== state.version))) {
      return failure('file_conflict', '确认期间目标或版本已变化，未写入');
    }
    return undefined;
  }

  /** 写作者材料文件（设定、人物资料、素材等）；不碰正式正文与 .writing 状态。 */
  async writeMaterial(ctx: CallContext, input: ProjectInput & { readonly path: string; readonly text: string }): Promise<{ readonly ok: true; readonly path: string; readonly operation: 'create' | 'update' } | Failure> {
    if (input.text.length > 1_000_000) return failure('file_too_large', '材料文件超过 1,000,000 字符');
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    return this.withTargetLock(ctx, joinPath(projectDirResult.dir, input.path), async () => {
    const guarded = await this.guardedMaterialPath(ctx, projectDirResult.dir, input.path);
    if (isFailure(guarded)) return guarded;
    const info = await ctx.workspace.stat(guarded.workspacePath);
    if (!info.ok) return failure('io_error', info.message);
    if (info.exists && info.kind !== 'file') return failure('invalid_path', '只能写普通材料文件');
    const denied = await this.confirmUnregisteredMaterial(ctx, projectDirResult.dir, input.path, guarded, 'material_write',
      info.exists ? '是否覆盖未登记作品中的材料文件？' : '是否创建这个材料文件？试稿无需写盘。', input.text, info.version, info.exists);
    if (denied !== undefined) return denied;
    if (info.exists) {
      const write = await ctx.workspace.replaceFile(guarded.workspacePath, input.text, info.version);
      if (!write.ok) {
        if (write.code === 'stale') return failure('file_conflict', '文件在写入期间被其他操作改动，请重新读取后再写');
        return failure(write.code === 'sandbox_denied' ? 'sandbox_denied' : 'io_error', `写入文件失败：${write.message}`);
      }
      return { ok: true, path: guarded.projectRelative, operation: 'update' };
    }
    const created = await ctx.workspace.createFile(guarded.workspacePath, input.text);
    if (!created.ok) {
      return failure(created.code === 'sandbox_denied' ? 'sandbox_denied' : 'io_error', `创建文件失败：${created.message}`);
    }
    return { ok: true, path: guarded.projectRelative, operation: 'create' };
    });
  }

  /** 字面替换编辑作者材料文件；不碰正式正文与 .writing 状态。 */
  async editMaterial(ctx: CallContext, input: ProjectInput & { readonly path: string; readonly oldString: string; readonly newString: string; readonly replaceAll?: boolean }): Promise<{ readonly ok: true; readonly path: string; readonly replacements: number } | Failure> {
    if (input.oldString.length === 0) return failure('invalid_edit', 'oldString 不能为空');
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    return this.withTargetLock(ctx, joinPath(projectDirResult.dir, input.path), async () => {
    const guarded = await this.guardedMaterialPath(ctx, projectDirResult.dir, input.path);
    if (isFailure(guarded)) return guarded;
    const read = await ctx.workspace.readText(guarded.workspacePath);
    if (!read.ok) return failure(read.code === 'not_found' ? 'not_found' : 'io_error', `读取文件失败：${read.message}`);
    const occurrences = read.text.split(input.oldString).length - 1;
    if (occurrences === 0) return failure('edit_not_found', '要替换的原文没有出现在文件里');
    if (occurrences > 1 && input.replaceAll !== true) {
      return failure('edit_ambiguous', `要替换的原文出现 ${String(occurrences)} 次；需要明确 replaceAll 才能全部替换`);
    }
    const next = input.replaceAll === true
      ? read.text.split(input.oldString).join(input.newString)
      : read.text.replace(input.oldString, input.newString);
    const denied = await this.confirmUnregisteredMaterial(ctx, projectDirResult.dir, input.path, guarded, 'material_edit',
      '是否修改未登记作品中的材料文件？', next, read.version, true);
    if (denied !== undefined) return denied;
    const write = await ctx.workspace.replaceFile(guarded.workspacePath, next, read.version);
    if (!write.ok) {
      if (write.code === 'stale') return failure('file_conflict', '文件在编辑期间被其他操作改动，请重新读取后再改');
      return failure(write.code === 'sandbox_denied' ? 'sandbox_denied' : 'io_error', `写入文件失败：${write.message}`);
    }
    return { ok: true, path: guarded.projectRelative, replacements: input.replaceAll === true ? occurrences : 1 };
    });
  }

  /** 删除作者材料文件；拒绝目录、.writing 状态与已登记正文。 */
  async deleteMaterial(ctx: CallContext, input: ProjectInput & { readonly path: string }): Promise<{ readonly ok: true; readonly path: string } | Failure> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    return this.withTargetLock(ctx, joinPath(projectDirResult.dir, input.path), async () => {
    const guarded = await this.guardedMaterialPath(ctx, projectDirResult.dir, input.path);
    if (isFailure(guarded)) return guarded;
    const info = await ctx.workspace.stat(guarded.workspacePath);
    if (!info.ok) return failure('io_error', info.message);
    if (!info.exists) return failure('not_found', `文件不存在：${guarded.projectRelative}`);
    if (info.kind !== 'file') return failure('not_a_file', `只能删除普通文件：${guarded.projectRelative}`);
    const denied = await this.confirmUnregisteredMaterial(ctx, projectDirResult.dir, input.path, guarded, 'material_delete',
      '是否删除未登记作品中的材料文件？', undefined, info.version, true);
    if (denied !== undefined) return denied;
    const deleted = await ctx.workspace.deleteFile(guarded.workspacePath, info.version);
    if (!deleted.ok) return failure('delete_failed', deleted.message);
    return { ok: true, path: guarded.projectRelative };
    });
  }

  /** 选定并读回真实前章，建立续写任务。多接点必须由作者选择。 */
  async begin(ctx: CallContext, input: ProjectInput | undefined): Promise<BeginResult> {
    const projectDirResult = this.normalizeProjectDir(input?.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) return loaded;
    const { index } = loaded;
    // 接点只由作品状态和宿主作者问答决定；模型工具参数里的 branchId/chapterId 不能消除歧义。
    let decision = resolvePredecessor(index, {});
    let chosenBy: 'unique' | 'author' = 'unique';
    if (decision.status === 'not_found') {
      return failure(decision.code, decision.message);
    }
    if (decision.status === 'needs_author_choice') {
      const candidates = decision.candidates;
      const outcome = await this.ports.author.choosePredecessor({ projectTitle: index.title, candidates });
      if (outcome.kind === 'chosen') {
        const picked = pickCandidate(candidates, outcome.chapterId);
        if (picked === undefined) {
          return failure('author_choice_invalid', '作者的选择没有对应到提供的接点，请让作者重新选择', {
            candidates: candidates.map(summarizeCandidate),
          });
        }
        decision = { status: 'selected', candidate: picked };
        chosenBy = 'author';
      } else {
        return failure(
          'needs_author_choice',
          '这部作品有多条有效支线，必须由作者指定从哪条支线、哪一章接着写；当前任务没有代选，也没有起稿',
          {
            candidates: candidates.map(summarizeCandidate),
            authorOutcome: outcome.kind,
            ...outcome.kind === 'unavailable' ? { detail: outcome.message } : {},
          },
        );
      }
    }
    if (decision.status !== 'selected') {
      return failure('no_chapters', '没有可用前章');
    }
    const candidate = decision.candidate;
    const chapter = index.chapters.find(item => item.id === candidate.chapterId);
    if (chapter === undefined) return failure('chapter_not_found', '所选章节在索引中不存在');
    const current = await this.readChapterFile(ctx.workspace, projectDir, chapter.file);
    if (current === null) {
      return failure('chapter_file_missing', `前章正文文件不存在：${chapter.file}`, {
        chapterId: chapter.id,
        file: chapter.file,
      });
    }
    if (current.sha256 !== chapter.revisionId) {
      return failure(
        'chapter_index_mismatch',
        `前章正文文件与索引登记不一致：${chapter.file}；请作者先确认作品状态，不能拿旧原文起草`,
        { chapterId: chapter.id, file: chapter.file },
      );
    }
    const continuationId = this.ports.ids.next('cont');
    const now = this.ports.clock.nowIso();
    const record: ContinuationRecord = {
      continuationId,
      projectId: index.projectId,
      projectDir,
      branchId: chapter.branchId,
      branchTitle: candidate.branchTitle,
      predecessor: {
        chapterId: chapter.id,
        revisionId: chapter.revisionId,
        title: chapter.title,
        file: chapter.file,
        order: chapter.order,
        textSha256: current.sha256,
      },
      createdAt: now,
      status: 'open',
    };
    const handoff = await this.beginStageHandoff(ctx, projectDir, {
      projectId: record.projectId,
      branchId: record.branchId,
      chapterId: record.predecessor.chapterId,
      revisionId: record.predecessor.revisionId,
      continuationId,
    });
    if (isFailure(handoff)) return handoff;
    const work: WorkRecord = {
      version: WORK_RECORD_VERSION,
      continuation: record,
      drafts: [],
      reviews: [],
      previews: [],
      ...(handoff.handoff === undefined ? {} : { stageHandoff: handoff.handoff.stamp }),
    };
    const saved = await ctx.workspace.createFile(
      joinPath(projectDir, workPath(continuationId)),
      `${JSON.stringify(work, null, 2)}\n`,
    );
    if (!saved.ok) {
      return failure(saved.code === 'sandbox_denied' ? 'sandbox_denied' : 'io_error', `创建工作记录失败：${saved.message}`);
    }
    const visibleRecords = storyRecordsOf(index).filter(record =>
      recordInScope(index, record.basis, { branchId: chapter.branchId, throughOrder: chapter.order }));
    const visibleHoldings = projectHoldings(visibleRecords);
    const visiblePromises = projectPromises(visibleRecords);
    const visibleKnowledge = projectKnowledge(knowledgeRecordsOf(index).filter(record =>
      recordInScope(index, record.basis, { branchId: chapter.branchId, throughOrder: chapter.order })));
    const openPromises = visiblePromises
      .filter(promise => promise.status === 'open')
      .slice()
      .sort((left, right) => {
        const leftOrder = chapterOf(index, left.events[0]?.basis.chapterId ?? '')?.order ?? 0;
        const rightOrder = chapterOf(index, right.events[0]?.basis.chapterId ?? '')?.order ?? 0;
        return leftOrder - rightOrder;
      });
    const oldest = openPromises[0];
    return {
      ok: true,
      continuationId,
      projectDir,
      project: { projectId: index.projectId, title: index.title },
      branch: { id: record.branchId, title: record.branchTitle },
      predecessor: {
        chapterId: chapter.id,
        title: chapter.title,
        order: chapter.order,
        revisionId: chapter.revisionId,
        textSha256: current.sha256,
        file: chapter.file,
        charCount: current.text.length,
        text: current.text,
      },
      chosenBy,
      storyRecords: {
        holdingCount: visibleHoldings.length,
        promiseCount: visiblePromises.length,
        openPromiseCount: openPromises.length,
        ...(oldest === undefined ? {} : {
          oldestOpenPromise: {
            promiseId: oldest.promiseId,
            promiseKind: oldest.promiseKind,
            promisor: oldest.promisor,
            promisee: oldest.promisee,
            content: oldest.content,
            sinceChapterOrder: chapterOf(index, oldest.events[0]?.basis.chapterId ?? '')?.order ?? 0,
            openForChapters: Math.max(0, chapter.order - (chapterOf(index, oldest.events[0]?.basis.chapterId ?? '')?.order ?? chapter.order)),
          },
        }),
        guidance: '续写前用 writing_story_query 按本场人物、物件、身份/权限和正在办的事情查询；要看很早留下、久悬的承诺/待办时用 scope=pending。只读，不替作者补造未记录的变化。',
      },
      knowledge: {
        count: visibleKnowledge.length,
        holders: new Set(visibleKnowledge.map(item => item.holder)).size,
        guidance: '要知道谁知道什么、谁只听见半句、谁信了或记不记得，用 writing_knowledge_query；给人物看时用 view=character，并给 holder 和本场 continuationId。查不到只代表没找到依据。',
      },
      ...(handoff.handoff === undefined ? {} : {
        stageHandoff: {
          note: STAGE_HANDOFF_NOTE,
          facts: handoff.handoff.resolved.facts,
        },
      }),
      guidance: '续写必须从这段真实前文的最后一个有作用的结果或未完成的动作接起；起草后先冻结草稿版本，再按同一版本的审核与作者授权推进。',
    };
  }

  /** 目标文件身份锁：采用在创建正文到登记索引之间持有它，材料写入到同一真实路径会排队等待。 */
  private async targetLockKey(ctx: CallContext, workspacePath: string): Promise<string> {
    const identity = await ctx.workspace.identityOf(workspacePath);
    return `file:${identity.ok ? identity.identity : workspacePath}`;
  }

  private async withTargetLock<T>(ctx: CallContext, workspacePath: string, run: () => Promise<T>): Promise<T> {
    return withTaskLock(await this.targetLockKey(ctx, workspacePath), run);
  }

  /** 任务锁键：用宿主解析后的真实工作区/项目身份，而不是展示路径字符串。 */
  private async taskKey(ctx: CallContext, projectDir: string, continuationId: string): Promise<string> {
    const root = await ctx.workspace.identityOf('.');
    const project = await ctx.workspace.identityOf(projectDir);
    return `${root.ok ? root.identity : ctx.workspace.rootDisplay}|${project.ok ? project.identity : projectDir}|${continuationId}`;
  }

  /** Fragment workflow: only the protected working record is written, never chapters or story state. */
  async segmentWork(ctx: CallContext, input: SegmentInput, reads: SegmentReadGrants): Promise<SegmentResult> {
    const directory = this.normalizeProjectDir(input.projectDir);
    if (isFailure(directory)) return directory;
    const projectDir = directory.dir;
    const { continuationId } = input;
    const lockKey = await this.taskKey(ctx, projectDir, continuationId);
    const scope = JSON.stringify([ctx.sessionId, lockKey]);
    return withTaskLock(lockKey, async () => {
      const work = await this.loadWork(ctx.workspace, projectDir, continuationId);
      if (isFailure(work)) return work;
      if (work.record.continuation.status !== 'open') return failure('segments_unavailable', '续写任务已暂停或已采用，不能继续编辑片段');
      if (work.record.segmentComposition === undefined && work.record.drafts.length !== 0)
        return failure('segments_requires_fresh_task', '这次任务已有直写稿；分段从尚未冻结整稿的新续写任务开始，不事后切片');
      const checked = await this.checkPredecessor(ctx.workspace, work);
      if (isFailure(checked)) return checked;
      const composition = work.record.segmentComposition ?? EMPTY_SEGMENTS;
      const { parts, pending, revision } = composition;
      const base = { ok: true as const, continuationId, revision };
      const tail = parts.at(-1);
      if (input.action === 'read') {
        const index = input.segmentId === undefined ? parts.length - 1 : parts.findIndex(part => part.segmentId === input.segmentId);
        const part = parts[index] ?? null;
        if (input.segmentId !== undefined && part === null) return failure('segment_not_found', '这个片段不在当前工作稿中');
        const localRecheck = part !== null && pending.includes(part.segmentId);
        const preceding = input.segmentId === undefined && !localRecheck ? null : parts[index - 1] ?? null;
        for (const savedPart of [part, preceding]) {
          if (savedPart !== null && await this.ports.hasher.sha256(savedPart.text) !== savedPart.textSha256)
            return failure('segment_text_mismatch', '存下的片段与版本哈希不符；结果待核对');
        }
        // Select the preview-only path before issuing any successful first read.
        // This uses the same task lock and CAS as freezing a direct draft.
        if (work.record.segmentComposition === undefined) {
          const saved = await this.saveWork(ctx.workspace, projectDir, { ...work.record, segmentComposition: EMPTY_SEGMENTS }, work.version);
          if (saved !== null) return saved;
        }
        return { ...base, action: 'read', part, preceding,
          parts: parts.map(({ text: _text, ...identity }) => identity), pending,
          ...reads.issue(scope, revision, part?.segmentId ?? null, { localRecheck, refresh: input.refreshHabits === true }),
          ...(composition.assembled?.revision === revision ? { currentDraftId: composition.assembled.draftId } : {}) };
      }
      if (input.expectedRevision !== revision)
        return failure('segment_revision_stale', '工作稿已经变化；先读回当前版本，不覆盖已有片段', { revision });
      if (input.action === 'assemble') {
        if (parts.length === 0) return failure('segments_empty', '没有可组稿的已保存片段');
        if (pending.length !== 0) return failure('segments_need_recheck', '前段已变，先读回并复核受影响的后段，再组稿', { pending });
        for (const part of parts) {
          if (await this.ports.hasher.sha256(part.text) !== part.textSha256)
            return failure('segment_text_mismatch', '所选片段与版本哈希不符，未冻结组稿');
        }
        const current = composition.assembled?.revision === revision
          ? work.record.drafts.find(draft => draft.draftId === composition.assembled?.draftId) : undefined;
        const text = assembleSegments(composition);
        if (current !== undefined) {
          if (current.text !== text) return failure('segment_assembly_mismatch', '当前组稿和所选片段不一致；结果待核对');
          return { ...base, action: 'assemble', draftId: current.draftId, textSha256: current.textSha256, text: current.text, reused: true };
        }
        const version = nextDraftVersion(work.record.drafts);
        const draft: DraftRecord = { draftId: `draft-v${version}`, continuationId, version, text,
          textSha256: await this.ports.hasher.sha256(text), frozenAt: this.ports.clock.nowIso() };
        const saved = await this.saveWork(ctx.workspace, projectDir, { ...work.record, drafts: [...work.record.drafts, draft],
          segmentComposition: { ...composition, assembled: { revision, draftId: draft.draftId } } }, work.version);
        if (saved !== null) return saved;
        return { ...base, action: 'assemble', draftId: draft.draftId, textSha256: draft.textSha256, text, reused: false };
      }
      const index = input.segmentId === undefined ? -1 : parts.findIndex(part => part.segmentId === input.segmentId);
      if (input.segmentId !== undefined && index < 0) return failure('segment_not_found', '这个片段不在当前工作稿中');
      const checkedPart = index < 0 ? tail : parts[index];
      if (!reads.matches(input.readToken, scope, revision, checkedPart?.segmentId ?? null))
        return failure('segment_read_required', '先读回这一版原文：接下一段读当前尾段，回改或复核读指定片段及其前一段');
      let next: SegmentComposition;
      let segmentId: string;
      if (input.action === 'recheck') {
        if (pending[0] !== input.segmentId) return failure('segment_recheck_order', '从第一个待复核片段开始顺着接缝检查', { pending });
        if (!input.reason.trim()) return failure('segment_recheck_reason', '简要说明为什么这段在改动后的接缝仍成立；需要改就保存新版');
        segmentId = input.segmentId;
        next = { ...composition, revision: revision + 1, pending: pending.slice(1) };
      } else {
        if (index < 0 && pending.length !== 0) return failure('segments_need_recheck', '前段已变，先复核现有后段，再往下写', { pending });
        if (index >= 0 && parts.slice(0, index).some(part => pending.includes(part.segmentId)))
          return failure('segment_recheck_order', '这段之前还有待复核的接缝；先处理较早的那一段', { pending });
        if (index < 0 && parts.length >= MAX_SEGMENTS) return failure('segment_limit', '当前工作稿的片段数已达上限');
        if (!input.text.trim()) return failure('empty_text', '片段正文不能为空');
        if (input.text.length > MAX_SEGMENT_LENGTH) return failure('segment_too_large', '片段过长，请按实际表达范围拆开');
        const before = index < 0 ? undefined : parts[index];
        if (before?.text === input.text) return failure('segment_unchanged', '正文没变；若只是核对接缝，使用 recheck，不重新写一版');
        segmentId = before?.segmentId ?? `segment-${parts.length + 1}`;
        const piece: SegmentPart = { segmentId, version: (before?.version ?? 0) + 1, text: input.text,
          textSha256: await this.ports.hasher.sha256(input.text) };
        const selected = index < 0 ? [...parts, piece] : parts.map((part, i) => i === index ? piece : part);
        const history = before === undefined ? composition.history : [...composition.history, before];
        const needs = selected.filter((part, i) => index >= 0 && i > index || part.segmentId !== segmentId && pending.includes(part.segmentId));
        next = { ...composition, revision: revision + 1, parts: selected, history, pending: needs.map(part => part.segmentId) };
        if (assembleSegments(next).length > MAX_DRAFT_CHARS) return failure('draft_too_large', '本章工作稿超过单份草稿上限');
        if ([...selected, ...history].reduce((size, part) => size + part.text.length, 0) > MAX_SEGMENT_HISTORY_CHARS)
          return failure('segment_history_limit', '片段工作稿与历史版本超过保存预算；当前版本未变');
      }
      const saved = await this.saveWork(ctx.workspace, projectDir, { ...work.record, segmentComposition: next }, work.version);
      if (saved !== null) return saved;
      reads.consume(input.readToken);
      return { ...base, action: input.action, revision: next.revision, segmentId, pending: next.pending,
        hidesPreview: next.assembled !== undefined };
    });
  }

  /**
   * 冻结时把主写手显式引用的本场证据收敛为待核资料。
   * 输入只有短引用和版本关系；说者、听者、台词、裁切都只能来自登记器。
   */
  private resolveStageSpeechRetentions(
    ctx: CallContext,
    record: WorkRecord,
    refs: readonly StageSpeechRetentionInput[] | undefined,
  ): StageTrialSpeechDraft | Failure | undefined {
    if (refs === undefined) return undefined;
    if (!Array.isArray(refs) || refs.length > 8) {
      return failure('stage_trial_speech_invalid', 'speechRetentions 必须是 0–8 条取舍引用');
    }
    if (refs.length === 0) return undefined;
    if (this.options.stageTrialOnly !== true || this.options.stageSpeech === undefined) {
      return failure('stage_trial_speech_unavailable', '当前任务没有可引用的 stage 说出与听闻证据');
    }
    const stageSpeech = this.options.stageSpeech;
    const scope: StageSpeechScope = {
      workspaceKey: ctx.workspace.rootDisplay,
      sessionId: ctx.sessionId,
      projectId: record.continuation.projectId,
      branchId: record.continuation.branchId,
      continuationId: record.continuation.continuationId,
      predecessor: {
        chapterId: record.continuation.predecessor.chapterId,
        revisionId: record.continuation.predecessor.revisionId,
        order: record.continuation.predecessor.order,
      },
    };
    const relations = new Set<string>(['keep', 'speech_only', 'not_kept', 'undecided']);
    const seenGroups = new Set<string>();
    type PreparedItem = {
      readonly resolved: StageSpeechResolvedItem;
      readonly relation: StageTrialSpeechRelation;
    };
    type PreparedGroup = {
      readonly ref: string;
      readonly beat: number;
      readonly baseRelation: StageTrialSpeechRelation;
      readonly hasOverrides: boolean;
      readonly items: readonly PreparedItem[];
    };
    const prepared: PreparedGroup[] = [];
    for (const raw of refs as readonly unknown[]) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return failure('stage_trial_speech_invalid', '每条取舍必须只给出 speechRef、relation 与可选 overrides');
      }
      const value = raw as Record<string, unknown>;
      if (Object.keys(value).some(key => key !== 'speechRef' && key !== 'relation' && key !== 'overrides')) {
        return failure('stage_trial_speech_invalid', 'speechRetentions 只能给 speechRef、relation 与可选 overrides，不能自填说者、听者、台词、裁切或哈希');
      }
      const speechRef = value.speechRef;
      const relation = value.relation;
      if (typeof speechRef !== 'string' || speechRef.length === 0 || speechRef.length > 200) {
        return failure('stage_trial_speech_invalid', 'speechRef 必须是 select/next 返回的短引用');
      }
      if (typeof relation !== 'string' || !relations.has(relation)) {
        return failure('stage_trial_speech_invalid', 'relation 只能是 keep、speech_only、not_kept 或 undecided');
      }
      if (seenGroups.has(speechRef)) {
        return failure('stage_trial_speech_invalid', '同一 speechRef 不能重复取舍；一个版本一张卡共用一份');
      }
      seenGroups.add(speechRef);
      let overrides: Map<string, StageTrialSpeechRelation> | undefined;
      if (value.overrides !== undefined) {
        if (!Array.isArray(value.overrides) || value.overrides.length > 8) {
          return failure('stage_trial_speech_invalid', 'overrides 必须是 0–8 条逐项覆盖');
        }
        overrides = new Map<string, StageTrialSpeechRelation>();
        for (const rawOverride of value.overrides as readonly unknown[]) {
          if (typeof rawOverride !== 'object' || rawOverride === null || Array.isArray(rawOverride)) {
            return failure('stage_trial_speech_invalid', '每条 overrides 必须是对象');
          }
          const override = rawOverride as Record<string, unknown>;
          if (Object.keys(override).some(key => key !== 'utteranceRef' && key !== 'relation')) {
            return failure('stage_trial_speech_invalid', 'overrides 只能给 utteranceRef 与本版关系，不能自填说者、听者、台词、身份或裁切');
          }
          const utteranceRef = override.utteranceRef;
          const overrideRelation = override.relation;
          if (typeof utteranceRef !== 'string' || utteranceRef.length === 0 || utteranceRef.length > 200) {
            return failure('stage_trial_speech_invalid', 'utteranceRef 必须是程序返回的逐项短引用');
          }
          if (typeof overrideRelation !== 'string' || !relations.has(overrideRelation)) {
            return failure('stage_trial_speech_invalid', 'overrides[].relation 只能是 keep、speech_only、not_kept 或 undecided');
          }
          if (overrides.has(utteranceRef)) {
            return failure('stage_trial_speech_invalid', '同一 utteranceRef 不能重复覆盖，即使关系相同');
          }
          overrides.set(utteranceRef, overrideRelation as StageTrialSpeechRelation);
        }
      }
      const resolved = stageSpeech.resolve(speechRef, scope);
      if (resolved === undefined) {
        return failure('stage_trial_speech_ref_invalid', 'speechRef 已失效、来自别的任务/会话/场次，或已不满足当前接点；本稿未冻结');
      }
      if (resolved.items.length === 0 || resolved.items.length > 8) {
        return failure('stage_trial_speech_empty', '这个 speechRef 没有可核验的已选发言，或项数超出上限');
      }
      const byRef = new Map(resolved.items.map(item => [item.utteranceRef, item]));
      if (byRef.size !== resolved.items.length || (overrides !== undefined
        && [...overrides.keys()].some(utteranceRef => !byRef.has(utteranceRef)))) {
        return failure('stage_trial_speech_override_invalid', 'overrides 的 utteranceRef 不属于本组，或引用来自别拍/别场；本稿未冻结');
      }
      const current = relation as StageTrialSpeechRelation;
      const items = resolved.items.map(item => ({
        resolved: item,
        relation: overrides?.get(item.utteranceRef) ?? current,
      }));
      prepared.push({
        ref: speechRef,
        beat: resolved.beat,
        baseRelation: current,
        hasOverrides: overrides !== undefined && overrides.size > 0,
        items,
      });
    }

    const conflicts = stageSpeech.findDependencyConflicts(
      prepared.map(group => ({
        ref: group.ref,
        items: group.items.map(item => ({ utteranceRef: item.resolved.utteranceRef, relation: item.relation })),
      })),
      scope,
    );
    if (conflicts.length > 0) {
      const reason = (relation: StageTrialSpeechRelation): string => {
        if (relation === 'not_kept') return '取消';
        if (relation === 'speech_only') return '未保留听闻';
        return '未定';
      };
      const details = conflicts.map(conflict =>
        `${conflict.upstreamUtteranceRef}（${reason(conflict.upstreamRelation)}）→${conflict.downstreamUtteranceRef}`);
      return failure(
        'stage_trial_speech_dependency_pending',
        `相邻拍说听输入冲突，本稿未冻结：${details.join('；')}。请保留上游实说实听，或明确把受影响的下游发言证据改为 undecided（取消才用 not_kept）；不自动删改或重演。`,
        { conflicts },
      );
    }

    const buildUtterance = (item: PreparedItem): StageTrialSpeechUtterance | undefined => {
      if (item.relation === 'keep') return item.resolved.utterance;
      if (item.relation === 'speech_only') {
        return {
          speaker: item.resolved.speaker,
          text: item.resolved.utterance.text,
          heard: [],
          heardState: 'not_retained',
        };
      }
      return undefined;
    };
    const entries: StageTrialSpeechEntry[] = [];
    for (const group of prepared) {
      if (!group.hasOverrides) {
        const current = group.baseRelation;
        const utterances = group.items.flatMap(item => {
          const utterance = buildUtterance(item);
          return utterance === undefined ? [] : [utterance];
        });
        if ((current === 'keep' || current === 'speech_only') && utterances.length === 0) {
          return failure('stage_trial_speech_empty', '这个 speechRef 没有可保留的已核验发言');
        }
        entries.push({ relation: current, utterances });
        continue;
      }
      const built = group.items.map(item => ({
        resolved: item.resolved,
        relation: item.relation,
        utterance: buildUtterance(item),
      }));
      let primary: StageTrialSpeechRelation = 'not_kept';
      if (built.some(item => item.relation === 'keep')) primary = 'keep';
      else if (built.some(item => item.relation === 'speech_only')) primary = 'speech_only';
      else if (built.some(item => item.relation === 'undecided')) primary = 'undecided';
      const primaryPositive = primary === 'keep' || primary === 'speech_only';
      const top = primaryPositive ? built.filter(item => item.relation === primary) : [];
      const extra = built.filter(item => !primaryPositive || item.relation !== primary);
      const items: StageTrialSpeechItem[] = extra.map(item => ({
        utteranceRef: item.resolved.utteranceRef,
        speaker: item.resolved.speaker,
        relation: item.relation,
        ...(item.utterance === undefined ? {} : { utterance: item.utterance }),
      }));
      entries.push({
        relation: primary,
        utterances: top.map(item => ({
          ...(item.utterance as StageTrialSpeechUtterance),
          utteranceRef: item.resolved.utteranceRef,
        })),
        groupRef: group.ref,
        beat: group.beat,
        defaultRelation: group.baseRelation,
        items,
      });
    }
    return { version: 1, entries };
  }

  /** 冻结一版草稿；任何改动都会产生新版本并让旧审核自然失效。 */
  async freezeDraft(ctx: CallContext, input: DraftFreezeInput): Promise<FreezeResult> {
    const normalized = normalizeDraftText(input.text);
    if (!normalized.ok) return failure(normalized.code, normalized.message);
    if (normalized.text.length > MAX_DRAFT_CHARS) {
      return failure('draft_too_large', `草稿超过 ${String(MAX_DRAFT_CHARS)} 字符，请拆分或确认是否贴错内容`);
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const lockKey = await this.taskKey(ctx, projectDir, input.continuationId);
    return withTaskLock(lockKey, async () => {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const identity = this.stageTrialWorkIdentityFailure(work, input.continuationId);
      if (identity !== null) return identity;
      if (work.record.continuation.status === 'adopted') {
        return failure('already_adopted', '这个续写任务已经正式采用；需要续写后续章节时重新调用 writing_begin');
      }
      if (work.record.continuation.status === 'suspended') {
        return failure('continuation_suspended', '原选前章已变化，任务已暂停；需要作者重新确认接点后重新开始', {
          suspended: work.record.continuation.suspended,
        });
      }
      const checked = await this.checkPredecessor(ctx.workspace, work);
      if (isFailure(checked)) {
        await this.suspend(ctx.workspace, work, String(checked.reason ?? 'predecessor_invalidated'), checked.message);
        return checked;
      }
      if (work.record.segmentComposition !== undefined) return failure('assemble_segments_instead', '分段任务须从已存片段组稿，不接受模型另贴的全文');
      const speechPending = this.resolveStageSpeechRetentions(ctx, work.record, input.speechRetentions);
      if (speechPending !== undefined && isFailure(speechPending)) return speechPending;
      const version = nextDraftVersion(work.record.drafts);
      const draftId = `draft-v${String(version)}`;
      const textSha256 = await this.ports.hasher.sha256(normalized.text);
      const draft: DraftRecord = {
        draftId,
        continuationId: input.continuationId,
        version,
        text: normalized.text,
        textSha256,
        frozenAt: this.ports.clock.nowIso(),
        ...(speechPending === undefined || isFailure(speechPending) ? {} : { stageSpeechPending: speechPending }),
      };
      const updated: WorkRecord = { ...work.record, drafts: [...work.record.drafts, draft] };
      const saved = await this.saveWork(ctx.workspace, projectDir, updated, work.version);
      if (saved !== null) return saved;
      return {
        ok: true,
        continuationId: input.continuationId,
        draftId,
        version,
        textSha256,
        charCount: draft.text.length,
        predecessorStillValid: true,
      };
    });
  }

  /** 读回某一版冻结草稿的原文（只读，不改变任何状态）。 */
  async readDraft(ctx: CallContext, input: DraftInput): Promise<ReadDraftResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const work = await this.loadWork(ctx.workspace, projectDirResult.dir, input.continuationId);
    if (isFailure(work)) return work;
    const identity = this.stageTrialWorkIdentityFailure(work, input.continuationId);
    if (identity !== null) return identity;
    let drafts: readonly DraftRecord[] = work.record.drafts;
    let target: DraftRecord | undefined;
    if (this.options.stageTrialOnly === true) {
      const lookup = this.stageTrialDraftLookup(work, input.continuationId, input.draftId);
      if (!lookup.ok) return lookup.failure;
      drafts = lookup.drafts;
      target = lookup.target;
    }
    const draft = target ?? drafts.find(item => item.draftId === input.draftId);
    if (draft === undefined) return failure('draft_not_found', `没有草稿 ${JSON.stringify(input.draftId)}`);
    return {
      ok: true,
      continuationId: input.continuationId,
      draftId: draft.draftId,
      version: draft.version,
      textSha256: draft.textSha256,
      charCount: draft.text.length,
      text: draft.text,
    };
  }

  /**
   * 内部只读：按 trialSource.versionId 从持久化工作记录核出实说/实听。
   * 不读内存、不搜正文、不读当前 handoff/world，也不暴露给普通模型工具。
   */
  async readStageTrialSpeech(ctx: CallContext, input: StageTrialSpeechReadInput): Promise<StageTrialSpeechReadResult> {
    if (typeof input.versionId !== 'string' || input.versionId.length === 0 || input.versionId.length > 4096) {
      return failure('stage_trial_speech_invalid', '需要精确的 trialSource.versionId');
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const work = await this.loadWork(ctx.workspace, projectDirResult.dir, input.continuationId);
    if (isFailure(work)) return work;
    // 工作文件名属于请求入口；纯函数没有文件名，只有服务端能核请求任务与记录内 ID 一致。
    if (work.record.continuation.continuationId !== input.continuationId) {
      return failure('stage_trial_speech_work_mismatch', '请求的续写任务 ID 与这份说听工作记录不一致；未交出说听');
    }
    const read = readStageTrialSpeechFromWork(work.record, input.versionId);
    return { ok: true, readOnly: true, ...read };
  }

  /** 提交同一版本的审核；引用必须原样出现在该版正文里。 */
  async reviewDraft(ctx: CallContext, input: ReviewInput): Promise<ReviewResult> {
    if (this.options.stageTrialOnly !== true && Object.hasOwn(input, 'trialInflight')) {
      return failure('trial_inflight_not_allowed', '普通/正式模式不接受 trialInflight；试读在途原文只在 stage 试读审核可用，未写审核。');
    }
    // 0.2.46：普通/正式模式显式出现动作取舍字段即拒绝（含空值）；stage 侧先校验并复制再等待。
    if (this.options.stageTrialOnly !== true && Object.hasOwn(input, 'actionRetentions')) {
      return failure('stage_trial_actions_not_allowed', '普通/正式模式不接受 actionRetentions；动作取舍只在 stage 试读同稿审核可用，未写审核。');
    }
    let actionPicks: readonly ActionRetentionPick[] | undefined;
    const rawActionRetentions: unknown = Object.hasOwn(input, 'actionRetentions') ? input.actionRetentions : undefined;
    if (rawActionRetentions !== undefined) {
      const parsedPicks = parseActionRetentionsForService(rawActionRetentions);
      if (parsedPicks === undefined) {
        return failure('stage_trial_actions_invalid', 'actionRetentions 必须是 0–8 条只含 actionRef 与 sawRefs 的合法引用；不接受正文、姓名、序号、哈希或确认字段；未写审核。');
      }
      actionPicks = parsedPicks;
    }
    if (actionPicks !== undefined && actionPicks.length > 0 && this.options.stageActions === undefined) {
      return failure('stage_trial_actions_unavailable', '当前任务没有可引用动作取舍的登记器；请省略 actionRetentions，未写审核。');
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const lockKey = await this.taskKey(ctx, projectDir, input.continuationId);
    return withTaskLock(lockKey, async () => {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const identity = this.stageTrialWorkIdentityFailure(work, input.continuationId);
      if (identity !== null) return identity;
      let drafts: readonly DraftRecord[] = work.record.drafts;
      if (this.options.stageTrialOnly === true) {
        const lookup = this.stageTrialDraftLookup(work, input.continuationId, input.draftId);
        if (!lookup.ok) return lookup.failure;
        drafts = lookup.drafts;
      }
      if (work.record.continuation.status === 'adopted') return failure('already_adopted', '这个续写任务已经正式采用');
      if (work.record.continuation.status === 'suspended') {
        return failure('continuation_suspended', '原选前章已变化，任务已暂停；需要作者重新确认接点');
      }
      const checked = await this.checkPredecessor(ctx.workspace, work);
      if (isFailure(checked)) {
        await this.suspend(ctx.workspace, work, String(checked.reason ?? 'predecessor_invalidated'), checked.message);
        return checked;
      }
      const segmentDraft = work.record.segmentComposition;
      if (segmentDraft !== undefined && (segmentDraft.assembled?.revision !== segmentDraft.revision || segmentDraft.assembled.draftId !== input.draftId))
        return failure('segments_not_current', '片段工作稿有变化；先复核接缝，再组稿并审核实际新版');
      const selected = selectCurrentDraft(drafts, input.draftId);
      if (!selected.ok) return failure(selected.code, selected.message);
      const trialInflightInput: unknown = this.options.stageTrialOnly === true && Object.hasOwn(input, 'trialInflight')
        ? input.trialInflight
        : undefined;
      const validation = validateReview(selected.draft, {
        draftId: input.draftId,
        verdict: input.verdict,
        summary: input.summary,
        findings: input.findings,
        ...(trialInflightInput === undefined ? {} : { trialInflight: trialInflightInput as string }),
      });
      if (!validation.ok) return failure(validation.code, validation.message);
      // 动作取舍：所有异步检查已完成；在写入审核前同步解析整批有效引用，随后与审核一次写入。
      let trialActionsRecord: ReturnType<typeof parseTrialActions> | undefined;
      if (actionPicks !== undefined && actionPicks.length > 0) {
        if (segmentDraft !== undefined) {
          return failure('stage_trial_actions_not_allowed', '分段/组稿不适用动作取舍；本次未写审核。');
        }
        if (validation.verdict !== 'pass' || validation.findings.some(finding => finding.severity === 'blocking')) {
          return failure('stage_trial_actions_not_passing', '动作取舍只能附在同版通过且无阻断的审核；本次未写审核。');
        }
        const stageActions = this.options.stageActions;
        if (this.options.stageTrialOnly !== true || stageActions === undefined) {
          return failure('stage_trial_actions_unavailable', '当前任务没有可引用动作取舍的登记器；未写审核。');
        }
        const scope = actionRetentionScopeOf(ctx, work.record, projectDir);
        const resolved = stageActions.resolve(scope, actionPicks);
        if (resolved === undefined) {
          return failure('stage_trial_actions_invalid', '动作取舍引用与当前任务、版本或有效登记记录不符（或已失效）；整批未采用，未写审核。');
        }
        const checkedRecord = parseTrialActions(resolved);
        if (checkedRecord === undefined) {
          return failure('stage_trial_actions_invalid', '动作取舍登记结果无法通过结构校验；整批未采用，未写审核。');
        }
        trialActionsRecord = checkedRecord;
      }
      const review: ReviewRecord = {
        reviewId: this.ports.ids.next('review'),
        draftId: selected.draft.draftId,
        draftTextSha256: selected.draft.textSha256,
        verdict: validation.verdict,
        summary: validation.summary,
        findings: validation.findings,
        reviewedAt: this.ports.clock.nowIso(),
        ...(validation.trialInflight === undefined ? {} : { trialInflight: validation.trialInflight }),
        ...(trialActionsRecord === undefined ? {} : { trialActions: trialActionsRecord }),
      };
      const updated: WorkRecord = { ...work.record, reviews: [...work.record.reviews, review] };
      const saved = await this.saveWork(ctx.workspace, projectDir, updated, work.version);
      if (saved !== null) return saved;
      return {
        ok: true,
        continuationId: input.continuationId,
        reviewId: review.reviewId,
        draftId: review.draftId,
        draftTextSha256: review.draftTextSha256,
        verdict: review.verdict,
        summary: review.summary,
        findings: review.findings,
      };
    });
  }

  /**
   * 恢复入口专用：只核对“已提交”的证据，不调用普通采用、不写正文/索引。
   * 正常路径要求采用记录、索引和实际正文一致；若正文与索引已提交、但采用
   * 工作记录丢失，则只允许凭原卡和持久化提交证据补写工作记录，绝不重新采用。
   */
  async recoverFormalAdoption(
    ctx: CallContext,
    input: {
      readonly projectDir: string;
      readonly continuationId: string;
      readonly previewId: string;
      readonly cardAuthorization: CardActionAuthorization;
    },
  ): Promise<{ readonly ok: true; readonly adoption: AdoptionRecord } | Failure> {
    const card = input.cardAuthorization;
    if (!isCardActionAuthorization(card)) {
      return failure('authorization_unavailable', '恢复必须来自 Host 原卡的鉴权动作，普通授权字段不能用于恢复');
    }
    if (input.previewId !== card.previewId) {
      return failure('recovery_evidence_mismatch', '恢复请求的 previewId 与原卡授权不一致；结果待核对，不补成功决定');
    }
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    const adoption = work.record.adoption;
    // 正文与索引可能已提交，而采用工作记录尚未落盘：此时允许只补工作记录，
    // 但仍必须能从持久化证据中证明“这张原卡确实提交过这一章”。
    if (work.record.continuation.status === 'open' && adoption === undefined) {
      return this.recoverMissingAdoption(ctx, projectDir, work, card);
    }
    if (work.record.continuation.status !== 'adopted' || adoption === undefined) {
      return failure('recovery_evidence_missing', '没有找到已提交的采用记录；结果待核对，不能补成功决定');
    }
    if (adoption.previewId !== input.previewId
      || adoption.authorization.channel !== 'action_card'
      || adoption.authorization.callId !== card.callId
      || adoption.authorization.previewId !== card.previewId) {
      return failure('recovery_evidence_mismatch', '采用记录与原卡授权对不上；结果待核对，不补成功决定');
    }
    if (adoption.submissionId === undefined) {
      return failure('recovery_evidence_mismatch', '采用记录缺少 submissionId；结果待核对，不补成功决定');
    }
    const preview = work.record.previews.find(item => item.previewId === card.previewId);
    if (preview === undefined
      || preview.draftId !== adoption.draftId
      || preview.draftTextSha256 !== adoption.draftTextSha256
      || preview.reviewId !== adoption.reviewId
      || preview.plan?.chapterTitle !== adoption.chapterTitle) {
      return failure('recovery_evidence_mismatch', '试稿回执/计划与采用记录对不上；结果待核对，不补成功决定');
    }
    const indexRead = await ctx.workspace.readText(joinPath(projectDir, PROJECT_INDEX_PATH));
    if (!indexRead.ok) return failure('recovery_evidence_mismatch', '读不到作品索引；结果待核对');
    const parsedIndex = parseProjectIndex(JSON.parse(indexRead.text) as unknown);
    if (!parsedIndex.ok) return failure('recovery_evidence_mismatch', '作品索引无法校验；结果待核对');
    const chapter = parsedIndex.index.chapters.find(item => item.id === adoption.chapterId);
    if (chapter === undefined
      || chapter.submissionId !== adoption.submissionId
      || chapter.revisionId !== adoption.chapterRevisionId
      || chapter.file !== adoption.chapterFile
      || chapter.title !== adoption.chapterTitle) {
      return failure('recovery_evidence_mismatch', '索引里的章节与采用记录/submissionId 对不上；结果待核对，不补成功决定');
    }
    const chapterRead = await ctx.workspace.readText(joinPath(projectDir, adoption.chapterFile));
    if (!chapterRead.ok) return failure('recovery_evidence_mismatch', '读不到已写入的正文文件；结果待核对');
    const actualHash = await this.ports.hasher.sha256(chapterRead.text);
    if (actualHash !== adoption.chapterRevisionId) {
      return failure('recovery_evidence_mismatch', '已写入正文的版本与采用记录不一致；结果待核对，不补成功决定');
    }
    return { ok: true, adoption };
  }

  /**
   * 只补缺失的采用工作记录：正文和索引必须已经按这张原卡提交。
   * 这里绝不调用 adoptDraft/planAdoption，也不写章节文件或索引。
   * @param ctx 调用上下文。
   * @param projectDir 作品目录。
   * @param work 当前工作记录。
   * @param card Host 原卡授权证据。
   * @returns 补写后的采用记录，或证据不足/记录写入失败。
   */
  private async recoverMissingAdoption(
    ctx: CallContext,
    projectDir: string,
    work: PreparedWork,
    card: CardActionAuthorization,
  ): Promise<{ readonly ok: true; readonly adoption: AdoptionRecord } | Failure> {
    const continuation = work.record.continuation;
    const preview = work.record.previews.find(item => item.previewId === card.previewId);
    if (preview === undefined
      || preview.sessionId !== ctx.sessionId
      || preview.plan === undefined) {
      return failure('recovery_evidence_missing', '没有找到这张原卡的持久化试稿计划；结果待核对，不补成功决定');
    }
    const plan = preview.plan;
    if (plan.predecessorChapterId !== continuation.predecessor.chapterId
      || plan.predecessorRevisionId !== continuation.predecessor.revisionId) {
      return failure('recovery_evidence_mismatch', '持久化试稿的承接前章与任务记录不一致；结果待核对，不补成功决定');
    }
    const readiness = checkAdoptionReadiness(work.record.drafts, work.record.reviews, preview.draftId);
    if (!readiness.ok) {
      return failure('recovery_evidence_mismatch', `持久化证据不足以证明这张原卡已通过同版审核：${readiness.message}；结果待核对`);
    }
    const draft = readiness.draft;
    const review = readiness.review;
    if (preview.draftTextSha256 !== draft.textSha256 || preview.reviewId !== review.reviewId) {
      return failure('recovery_evidence_mismatch', '持久化试稿与当前草稿/审核版本不一致；结果待核对，不补成功决定');
    }
    const chapterRevisionId = await this.ports.hasher.sha256(finalizeChapterText(draft.text));
    const submissionId = await this.submissionIdFor(
      draft,
      review,
      continuation.predecessor,
      plan.chapterTitle,
      card,
    );
    const loaded = await this.loadIndex(ctx.workspace, projectDir);
    if (isFailure(loaded)) {
      return failure('recovery_evidence_missing', `无法读取持久化作品索引：${loaded.message}；结果待核对`);
    }
    const chapter = loaded.index.chapters.find(item => item.submissionId === submissionId);
    if (chapter === undefined) {
      return failure('recovery_evidence_missing', '索引里没有与这张原卡匹配的已提交章节；结果待核对，不补成功决定');
    }
    if (chapter.branchId !== continuation.branchId
      || chapter.order !== continuation.predecessor.order + 1
      || chapter.origin !== 'writing-tool'
      || chapter.title !== plan.chapterTitle.trim()
      || chapter.revisionId !== chapterRevisionId
      || chapter.submissionId !== submissionId) {
      return failure('recovery_evidence_mismatch', '索引里的章节与原卡提交证据不一致；结果待核对，不补成功决定');
    }
    const chapterRead = await ctx.workspace.readText(joinPath(projectDir, chapter.file));
    if (!chapterRead.ok) {
      return failure('recovery_evidence_missing', '读不到索引登记的已提交正文；结果待核对，不补成功决定');
    }
    const actualHash = await this.ports.hasher.sha256(chapterRead.text);
    if (actualHash !== chapterRevisionId) {
      return failure('recovery_evidence_mismatch', '已提交正文与索引版本不一致；结果待核对，不补成功决定');
    }
    // 索引里的故事记录也属于提交证据；缺失/被改过时不能把这张卡补成成功。
    for (const change of plan.stateChanges) {
      const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
      if (quote.length === 0 || !draft.text.includes(quote)) {
        return failure('recovery_evidence_mismatch', '故事记录依据没有原样出现在已提交正文里；结果待核对，不补成功决定');
      }
    }
    const expected = expectedStoryEventsForChapter(
      loaded.index,
      continuation.branchId,
      chapter.id,
      chapter.revisionId,
      plan.stateChanges,
    );
    if (!expected.ok) {
      return failure('recovery_evidence_mismatch', `索引故事记录无法按原卡计划核对：${expected.message}；结果待核对，不补成功决定`);
    }
    const actualEvents = storyRecordsOf(loaded.index).filter(record => record.basis.chapterId === chapter.id);
    if (JSON.stringify(actualEvents) !== JSON.stringify(expected.applied.events)) {
      return failure('recovery_evidence_mismatch', '索引故事记录与原卡提交计划不一致；结果待核对，不补成功决定');
    }
    const knowledgeChanges = plan.knowledgeChanges ?? [];
    for (const change of knowledgeChanges) {
      const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
      if (quote.length === 0 || !draft.text.includes(quote)) {
        return failure('recovery_evidence_mismatch', '人物所知依据没有原样出现在已提交正文里；结果待核对，不补成功决定');
      }
    }
    const expectedKnowledge = expectedKnowledgeEventsForChapter(
      loaded.index,
      continuation.branchId,
      chapter.id,
      chapter.revisionId,
      knowledgeChanges,
    );
    if (!expectedKnowledge.ok) {
      return failure('recovery_evidence_mismatch', `索引人物所知无法按原卡计划核对：${expectedKnowledge.message}；结果待核对，不补成功决定`);
    }
    const actualKnowledge = knowledgeRecordsOf(loaded.index).filter(record => record.basis.chapterId === chapter.id);
    if (JSON.stringify(actualKnowledge) !== JSON.stringify(expectedKnowledge.applied.events)) {
      return failure('recovery_evidence_mismatch', '索引人物所知与原卡提交计划不一致；结果待核对，不补成功决定');
    }
    const relationshipChanges = plan.relationshipChanges ?? [];
    for (const change of relationshipChanges) {
      const quote = typeof change.basisQuote === 'string' ? change.basisQuote.trim() : '';
      if (quote.length === 0 || !draft.text.includes(quote)) {
        return failure('recovery_evidence_mismatch', '关系变化依据没有原样出现在已提交正文里；结果待核对，不补成功决定');
      }
    }
    const expectedRelationships = expectedRelationshipEventsForChapter(
      loaded.index,
      continuation.branchId,
      chapter.id,
      chapter.revisionId,
      relationshipChanges,
    );
    if (!expectedRelationships.ok) {
      return failure('recovery_evidence_mismatch', `索引关系变化无法按原卡计划核对：${expectedRelationships.message}；结果待核对，不补成功决定`);
    }
    const actualRelationships = relationshipRecordsOf(loaded.index).filter(record => record.basis.chapterId === chapter.id);
    if (JSON.stringify(actualRelationships) !== JSON.stringify(expectedRelationships.applied.events)) {
      return failure('recovery_evidence_mismatch', '索引关系变化与原卡提交计划不一致；结果待核对，不补成功决定');
    }
    const adoption: AdoptionRecord = {
      adoptionId: this.ports.ids.next('adoption'),
      draftId: draft.draftId,
      draftTextSha256: draft.textSha256,
      reviewId: review.reviewId,
      submissionId,
      previewId: card.previewId,
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      chapterTitle: chapter.title,
      chapterFile: chapter.file,
      chapterRevisionId: chapter.revisionId,
      adoptedAt: chapter.adoptedAt,
      authorization: {
        channel: 'action_card',
        callId: card.callId,
        previewId: card.previewId,
        phase: 'author_verified',
        via: 'host-authenticated-user-action',
      },
      storyStateKeys: expected.applied.touchedHoldingKeys,
      storyRecordIds: expected.applied.events.map(event => event.recordId),
      knowledgeRecordIds: expectedKnowledge.applied.events.map(event => event.recordId),
      relationshipRecordIds: expectedRelationships.applied.events.map(event => event.recordId),
    };
    // 只补工作记录；正文和索引已在提交时写好，绝不在这里重写。
    const saved = await this.markAdopted(ctx.workspace, projectDir, work.record, adoption, work.version);
    if (saved !== null) {
      return failure('commit_record_pending', '提交证据齐全，但采用工作记录写入失败；结果待核对，重试只会补记录', {
        file: chapter.file,
      });
    }
    return { ok: true, adoption };
  }

  /**
   * 重启恢复用：按 previewId 在持久化工作记录里找回冻结计划。
   * 只做定位与读取，不做采用；调用方仍必须核对会话/原卡/submissionId 后才能补记录。
   */
  async findDurablePreview(
    ctx: CallContext,
    previewId: string,
  ): Promise<{ projectDir: string; continuationId: string; preview: PreviewRecord } | undefined> {
    const queue: { rel: string; depth: number }[] = [{ rel: '.', depth: 0 }];
    let visited = 0;
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      visited += 1;
      if (visited > 500) break;
      const workDir = joinPath(current.rel, WORK_DIR);
      const listed = await ctx.workspace.list(workDir);
      if (listed.ok) {
        for (const entry of listed.entries.slice(0, 200)) {
          if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue;
          const read = await ctx.workspace.readText(joinPath(workDir, entry.name));
          if (!read.ok) continue;
          let raw: unknown;
          try {
            raw = JSON.parse(read.text) as unknown;
          } catch {
            continue;
          }
          const parsed = parseWorkRecord(raw);
          if (!parsed.ok) continue;
          const preview = parsed.record.previews.find(item => item.previewId === previewId);
          if (preview !== undefined) {
            return {
              projectDir: current.rel,
              continuationId: parsed.record.continuation.continuationId,
              preview,
            };
          }
        }
      }
      // 扫描预算：只向下展开到第 4 层，更深的项目目录不在本轮恢复范围内。
      if (current.depth >= 4) continue;
      const dirs = await ctx.workspace.list(current.rel);
      if (!dirs.ok) continue;
      for (const entry of dirs.entries) {
        if (entry.kind !== 'directory') continue;
        if (entry.name === '.writing' || entry.name === 'node_modules' || entry.name === '.git') continue;
        queue.push({ rel: entry.relPath, depth: current.depth + 1 });
      }
    }
    return undefined;
  }

  /** 展示与审核正文完全一致的这一版试稿；不写正式状态。可同时冻结正式卡片采用计划。 */
  async previewDraft(ctx: CallContext, input: PreviewInput): Promise<PreviewResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const lockKey = await this.taskKey(ctx, projectDir, input.continuationId);
    return withTaskLock(lockKey, async () => {
      const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work)) return work;
      const identity = this.stageTrialWorkIdentityFailure(work, input.continuationId);
      if (identity !== null) return identity;
      let drafts: readonly DraftRecord[] = work.record.drafts;
      if (this.options.stageTrialOnly === true) {
        const lookup = this.stageTrialDraftLookup(work, input.continuationId, input.draftId);
        if (!lookup.ok) return lookup.failure;
        drafts = lookup.drafts;
      }
      if (work.record.continuation.status === 'adopted') return failure('already_adopted', '这个续写任务已经正式采用');
      if (work.record.continuation.status === 'suspended') {
        return failure('continuation_suspended', '原选前章已变化，任务已暂停；需要作者重新确认接点');
      }
      const checked = await this.checkPredecessor(ctx.workspace, work);
      if (isFailure(checked)) {
        await this.suspend(ctx.workspace, work, String(checked.reason ?? 'predecessor_invalidated'), checked.message);
        return checked;
      }
      const reviewed = checkSameVersionReview(drafts, work.record.reviews, input.draftId);
      if (!reviewed.ok) return failure(reviewed.code, reviewed.message);
      // 默认写作允许展示阻断稿；stageTrialOnly 由宿主传入 requirePassingReview，只交付同版 pass。
      const requirePassing = input.requirePassingReview === true;
      const ready = input.chapterTitle === undefined && !requirePassing
        ? reviewed
        : checkAdoptionReadiness(drafts, work.record.reviews, input.draftId);
      if (!ready.ok) return failure(ready.code, ready.message);
      const segmentDraft = work.record.segmentComposition;
      if (segmentDraft !== undefined) {
        if (segmentDraft.assembled?.revision !== segmentDraft.revision || segmentDraft.assembled.draftId !== input.draftId)
          return failure('segments_not_current', '片段工作稿有变化；先复核并组稿，再按新版本审核试读');
        if (input.chapterTitle !== undefined
          || (input.stateChanges?.length ?? 0) !== 0
          || (input.knowledgeChanges?.length ?? 0) !== 0
          || (input.relationshipChanges?.length ?? 0) !== 0)
          return failure('segments_preview_only', '此候选的分段组稿只试读，不接受采用计划、故事记录、人物所知或关系变化');
      }
      let plan: PreviewRecord['plan'];
      if (input.chapterTitle !== undefined) {
        const title = input.chapterTitle.trim();
        if (title.length === 0) return failure('invalid_chapter_title', '采用计划里的章节标题不能为空');
        if (/^第\s*\d+\s*章/u.test(title)) {
          return failure('invalid_chapter_title', '章节标题只填章名，不要带“第N章-”前缀（例如填“渡口的药包”）');
        }
        const stateChanges = [...input.stateChanges ?? []];
        const knowledgeChanges = [...input.knowledgeChanges ?? []];
        const relationshipChanges = [...input.relationshipChanges ?? []];
        const checkedChanges = checkStoryChanges(checked.index, work.record.continuation.branchId, stateChanges, ready.draft.text);
        if (!checkedChanges.ok) return failure(checkedChanges.code, checkedChanges.message);
        const checkedKnowledge = checkKnowledgeChanges(checked.index, work.record.continuation.branchId, knowledgeChanges, ready.draft.text);
        if (!checkedKnowledge.ok) return failure(checkedKnowledge.code, checkedKnowledge.message);
        const checkedRelationships = checkRelationshipChanges(checked.index, work.record.continuation.branchId, relationshipChanges, ready.draft.text);
        if (!checkedRelationships.ok) return failure(checkedRelationships.code, checkedRelationships.message);
        plan = {
          chapterTitle: title,
          predecessorChapterId: work.record.continuation.predecessor.chapterId,
          predecessorRevisionId: work.record.continuation.predecessor.revisionId,
          stateChanges,
          knowledgeChanges,
          relationshipChanges,
        };
      }
      // stage 展示通道按 JS 字符串长度最多 128000；不可完整展示就不生成成功试读回执。
      if (this.options.stageTrialOnly === true && plan === undefined
        && !isStageTrialPreviewText(ready.draft.text)) {
        return failure(
          'stage_trial_preview_not_displayable',
          `这张草稿超过 stage 只读试读通道可完整展示的 ${String(STAGE_TRIAL_PREVIEW_TEXT_MAX)} 个 JS 字符上限；未生成试读卡，草稿和审核保留`,
        );
      }
      const record = work.record.continuation;
      const trialIdentity: StageTrialPreviewSourceIdentity | undefined = this.options.stageTrialOnly === true
        && plan === undefined && ready.review.verdict === 'pass'
        && !ready.review.findings.some(finding => finding.severity === 'blocking')
        ? {
          projectId: record.projectId,
          projectDir: record.projectDir,
          branchId: record.branchId,
          predecessor: {
            chapterId: record.predecessor.chapterId,
            revisionId: record.predecessor.revisionId,
            order: record.predecessor.order,
          },
          sourceContinuationId: record.continuationId,
          draftId: ready.draft.draftId,
          draftTextSha256: ready.draft.textSha256,
          reviewId: ready.review.reviewId,
        }
        : undefined;
      let trialVersionId: string | undefined;
      let trialInflightSha256: string | undefined;
      let trialActionsSha256: string | undefined;
      if (trialIdentity !== undefined) {
        const markCheck = this.validateReviewTrialInflight(ready.draft.text, ready.review);
        if (isFailure(markCheck)) return markCheck;
        trialVersionId = stageTrialPreviewVersionId(trialIdentity);
        trialInflightSha256 = await this.ports.hasher.sha256(trialInflightSha256Payload(trialVersionId, markCheck.mark));
        if (this.trialInflightCardConflict(work.record.previews, trialVersionId, trialInflightSha256, markCheck.mark)) {
          return failure(
            'trial_inflight_card_conflict',
            '同版已有试读卡与当前审核的在途原文标注校验不一致；不能借重新出同版卡把已知冲突洗成有效；本次未生成新卡，请先处理冲突或重新审核。',
          );
        }
        // 0.2.46：只有选中审核带合法正选时才给本卡写动作摘要；同版旧卡与摘要冲突不得靠再发卡洗白。
        const actionsCheck = readReviewTrialActions(ready.review);
        if (actionsCheck.kind === 'invalid') {
          return failure('stage_trial_actions_invalid', '选中审核的动作记录结构无效；不能生成试读卡，未写新卡。');
        }
        if (actionsCheck.kind === 'recorded') {
          trialActionsSha256 = await this.ports.hasher.sha256(trialActionsSha256Payload(trialVersionId, actionsCheck.record));
        }
        if (this.trialActionsCardConflict(work.record.previews, trialVersionId, trialActionsSha256)) {
          return failure(
            'stage_trial_actions_card_conflict',
            '同版已有试读卡的动作摘要与当前审核不一致；不能借重新出同版卡把已知冲突洗成有效；本次未生成新卡，请先处理冲突或重新审核。',
          );
        }
      }
      const previewId = this.ports.ids.next('preview');
      const trialSource: PreviewRecord['trialSource'] | undefined = trialIdentity === undefined || trialVersionId === undefined
        ? undefined
        : {
          kind: 'stage-trial-preview',
          version: 1,
          versionId: trialVersionId,
          projectId: trialIdentity.projectId,
          projectDir: trialIdentity.projectDir,
          branchId: trialIdentity.branchId,
          predecessor: trialIdentity.predecessor,
          sourceContinuationId: trialIdentity.sourceContinuationId,
          previewId,
          draftId: trialIdentity.draftId,
          draftTextSha256: trialIdentity.draftTextSha256,
          reviewId: trialIdentity.reviewId,
        };
      const hasStageSpeech = trialSource !== undefined
        && work.record.previews.some(existing => existing.trialSource?.versionId === trialSource.versionId
          && existing.stageSpeech !== undefined);
      const stageSpeech: StageTrialSpeechVersionRecord | undefined = trialSource !== undefined
        && ready.draft.stageSpeechPending !== undefined && !hasStageSpeech
        ? { version: 1, versionId: trialSource.versionId, entries: ready.draft.stageSpeechPending.entries }
        : undefined;
      const preview: PreviewRecord = {
        previewId,
        draftId: ready.draft.draftId,
        draftTextSha256: ready.draft.textSha256,
        reviewId: ready.review.reviewId,
        deliveredAt: this.ports.clock.nowIso(),
        sessionId: ctx.sessionId,
        ...(plan === undefined ? {} : { plan }),
        ...(trialSource === undefined ? {} : { trialSource }),
        ...(trialInflightSha256 === undefined ? {} : { trialInflightSha256 }),
        ...(trialActionsSha256 === undefined ? {} : { trialActionsSha256 }),
        ...(stageSpeech === undefined ? {} : { stageSpeech }),
      };
      const updated: WorkRecord = { ...work.record, previews: [...work.record.previews, preview] };
      const saved = await this.saveWork(ctx.workspace, projectDir, updated, work.version);
      if (saved !== null) return saved;
      return {
        ok: true,
        continuationId: input.continuationId,
        previewId: preview.previewId,
        draftId: ready.draft.draftId,
        draftTextSha256: ready.draft.textSha256,
        reviewId: ready.review.reviewId,
        reviewVerdict: ready.review.verdict,
        reviewSummary: ready.review.summary,
        findings: ready.review.findings,
        charCount: ready.draft.text.length,
        text: ready.draft.text,
        ...(plan === undefined ? {} : { plan }),
        formalStateWritten: false,
      };
    });
  }

  /** 写盘前冻结的稳定提交身份：响应丢失/重试时只认它。 */
  private async submissionIdFor(
    draft: DraftRecord,
    review: ReviewRecord,
    predecessor: { readonly chapterId: string; readonly revisionId: string },
    chapterTitle: string,
    card?: CardActionAuthorization,
  ): Promise<string> {
    const material = [
      draft.draftId,
      draft.textSha256,
      review.reviewId,
      predecessor.chapterId,
      predecessor.revisionId,
      chapterTitle.trim(),
      card?.callId ?? '-',
      card?.previewId ?? '-',
    ].join('|');
    const hash = await this.ports.hasher.sha256(material);
    return `submission-${hash.slice('sha256:'.length, 'sha256:'.length + 32)}`;
  }

  /** 在作者通过问答渠道确认后，把这一版正文与故事记录一起提交为正式定稿。 */
  async adoptDraft(ctx: CallContext, input: AdoptInput): Promise<AdoptResult> {
    const projectDirResult = this.normalizeProjectDir(input.projectDir);
    if (isFailure(projectDirResult)) return projectDirResult;
    const projectDir = projectDirResult.dir;
    const work = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
    if (isFailure(work)) return work;
    if (work.record.segmentComposition !== undefined) return failure('segments_preview_only', '此候选的分段组稿只试读，不开放正式采用');
    if (work.record.continuation.status === 'adopted') {
      const existing = work.record.adoption;
      const cardEarly = input.cardAuthorization;
      // 已采用后的重放：必须仍是同一张卡的 Host 鉴权证据、同一会话、同一预览计划，
      // 不能换个 callId/会话或普通 JSON 授权对象来复用原结果。
      if (existing !== undefined && cardEarly !== undefined && isCardActionAuthorization(cardEarly)
        && existing.authorization.channel === 'action_card'
        && existing.authorization.callId === cardEarly.callId
        && existing.authorization.previewId === cardEarly.previewId) {
        const previewEarly = work.record.previews.find(item => item.previewId === cardEarly.previewId);
        if (previewEarly !== undefined
          && previewEarly.sessionId === ctx.sessionId
          && previewEarly.draftId === existing.draftId
          && previewEarly.draftTextSha256 === existing.draftTextSha256
          && previewEarly.reviewId === existing.reviewId
          && previewEarly.plan?.chapterTitle === existing.chapterTitle) {
          // 提交已成功但响应丢失：重放同一张卡复用它原有的采用结果，不再次写盘。
          return {
            ok: true,
            continuationId: input.continuationId,
            adoptionId: existing.adoptionId,
            projectDir,
            chapter: {
              chapterId: existing.chapterId,
              order: existing.chapterOrder,
              title: existing.chapterTitle,
              file: existing.chapterFile,
              revisionId: existing.chapterRevisionId,
            },
            storyStateKeys: existing.storyStateKeys,
            ...(existing.storyRecordIds === undefined ? {} : { storyRecordIds: existing.storyRecordIds }),
            ...(existing.knowledgeRecordIds === undefined ? {} : { knowledgeRecordIds: existing.knowledgeRecordIds }),
            ...(existing.relationshipRecordIds === undefined ? {} : { relationshipRecordIds: existing.relationshipRecordIds }),
            formalCommit: 'chapter_file+index',
            recovered: true,
          } as AdoptResult;
        }
      }
      return failure('already_adopted', '这个续写任务已经正式采用', {
        adoption: work.record.adoption === undefined ? undefined : { chapterId: work.record.adoption.chapterId },
      });
    }
    if (work.record.continuation.status === 'suspended') {
      return failure('continuation_suspended', '原选前章已变化，任务已暂停；不能采用', {
        suspended: work.record.continuation.suspended,
      });
    }
    const card = input.cardAuthorization;
    // 可恢复提交：正文/索引可能已在上次提交成功（工作记录或响应失败），此时分支接点已前移，
    // 必须先按持久化索引识别“这章已写过”，恢复采用记录，而不是当成前章失效。
    if (card !== undefined && isCardActionAuthorization(card)) {
      const preview = work.record.previews.find(item => item.previewId === card.previewId);
      const readiness = checkAdoptionReadiness(work.record.drafts, work.record.reviews, input.draftId);
      if (preview?.plan !== undefined && readiness.ok) {
        const latestDraft = work.record.drafts.at(-1)?.draftId;
        const previewBound = preview.sessionId === ctx.sessionId
          && preview.draftId === readiness.draft.draftId
          && preview.draftTextSha256 === readiness.draft.textSha256
          && preview.reviewId === readiness.review.reviewId
          && latestDraft === readiness.draft.draftId
          && preview.plan.predecessorChapterId === work.record.continuation.predecessor.chapterId
          && preview.plan.predecessorRevisionId === work.record.continuation.predecessor.revisionId
          && preview.plan.chapterTitle === input.chapterTitle.trim()
          && JSON.stringify(preview.plan.stateChanges) === JSON.stringify(input.stateChanges ?? [])
          && JSON.stringify(preview.plan.knowledgeChanges ?? []) === JSON.stringify(input.knowledgeChanges ?? [])
          && JSON.stringify(preview.plan.relationshipChanges ?? []) === JSON.stringify(input.relationshipChanges ?? []);
        if (previewBound) {
          const submissionId = await this.submissionIdFor(
            readiness.draft,
            readiness.review,
            work.record.continuation.predecessor,
            input.chapterTitle,
            card,
          );
          const indexRead = await ctx.workspace.readText(joinPath(projectDir, PROJECT_INDEX_PATH));
          if (indexRead.ok) {
            const parsedIndex = parseProjectIndex(JSON.parse(indexRead.text) as unknown);
            // 恢复只认写盘前生成的稳定提交身份；同名同文的其他章节（例如旁支旧稿）不能冒充本次提交。
            const existingChapter = parsedIndex.ok
              ? parsedIndex.index.chapters.find(chapter => chapter.submissionId === submissionId)
              : undefined;
            if (existingChapter !== undefined) {
              // 索引里已有本次提交：只能走与「核对结果」完全相同的严格证据核对；
              // 绝不回落到下面的重新写章路径。
              const repaired = await this.recoverMissingAdoption(ctx, projectDir, work, card);
              if (!repaired.ok) return repaired;
              const adoption = repaired.adoption;
              return {
                ok: true,
                continuationId: input.continuationId,
                adoptionId: adoption.adoptionId,
                projectDir,
                chapter: {
                  chapterId: adoption.chapterId,
                  order: adoption.chapterOrder,
                  title: adoption.chapterTitle,
                  file: adoption.chapterFile,
                  revisionId: adoption.chapterRevisionId,
                },
                storyStateKeys: adoption.storyStateKeys,
                ...(adoption.storyRecordIds === undefined ? {} : { storyRecordIds: adoption.storyRecordIds }),
                ...(adoption.knowledgeRecordIds === undefined ? {} : { knowledgeRecordIds: adoption.knowledgeRecordIds }),
                ...(adoption.relationshipRecordIds === undefined ? {} : { relationshipRecordIds: adoption.relationshipRecordIds }),
                formalCommit: 'chapter_file+index',
                recovered: true,
              } as AdoptResult;
            }
          }
        }
      }
    }
    const checked = await this.checkPredecessor(ctx.workspace, work);
    if (isFailure(checked)) return checked;
    const ready = checkAdoptionReadiness(work.record.drafts, work.record.reviews, input.draftId);
    if (!ready.ok) return failure(ready.code, ready.message);
    // 章节版本必须等于实际写入正文文件的文本哈希（含结尾换行）；它和草稿哈希是两个身份，
    // 混用会让下一次续写在读取前章时判定“文件与索引不一致”。
    const chapterRevisionId = await this.ports.hasher.sha256(finalizeChapterText(ready.draft.text));
    const chapterId = this.ports.ids.next('chapter');
    const now = this.ports.clock.nowIso();
    const stateChanges = input.stateChanges ?? [];
    const knowledgeChanges = input.knowledgeChanges ?? [];
    const relationshipChanges = input.relationshipChanges ?? [];
    const submissionId = await this.submissionIdFor(ready.draft, ready.review, work.record.continuation.predecessor, input.chapterTitle, card);
    const plan = planAdoption(checked.index, {
      branchId: work.record.continuation.branchId,
      predecessorChapterId: work.record.continuation.predecessor.chapterId,
      chapterId,
      chapterTitle: input.chapterTitle,
      draftText: ready.draft.text,
      chapterRevisionId,
      nowIso: now,
      stateChanges,
      knowledgeChanges,
      relationshipChanges,
      submissionId,
    });
    if (!plan.ok) return failure(plan.code, plan.message);

    let authorization: AdoptionAuthorization;
    if (card !== undefined) {
      if (!isCardActionAuthorization(card)) {
        return failure('authorization_unavailable', '作者点击证据必须来自 Host 鉴权回调；直接传入的授权字段不能当作作者授权');
      }
      const preview = work.record.previews.find(item => item.previewId === card.previewId);
      const latestDraftId = work.record.drafts.at(-1)?.draftId;
      const previewBound = preview !== undefined
        && preview.sessionId === ctx.sessionId
        && preview.draftId === ready.draft.draftId
        && preview.draftTextSha256 === ready.draft.textSha256;
      if (!previewBound) {
        return failure('preview_not_current', '作者点击的试稿不是当前这一版（或不是本会话看到的版本）；不能在旧卡上定稿，必须先重新试稿并重新点击');
      }
      if (preview.reviewId !== ready.review.reviewId) {
        return failure('review_not_current', '作者看到的那一版之后又发生了重新审核；旧卡不能带着新审核定稿，必须重新试稿并重新点击');
      }
      if (latestDraftId !== ready.draft.draftId) {
        return failure('draft_not_current', '作者点击之后又冻结了新版本；旧卡不能在新稿上定稿');
      }
      const latestPreview = work.record.previews.filter(item =>
        item.sessionId === ctx.sessionId
        && item.draftId === ready.draft.draftId
        && item.draftTextSha256 === ready.draft.textSha256).at(-1);
      if (latestPreview !== undefined && latestPreview.previewId !== card.previewId) {
        return failure('preview_not_current', '这张卡不是本会话最新一次试稿（采用计划可能已变化）；旧卡不能提交，请在新卡上点击');
      }
      const frozenPlan = preview.plan;
      if (frozenPlan === undefined) {
        return failure('plan_missing', '这张卡片没有冻结的采用计划（章名/故事记录变更），不能用于正式采用');
      }
      if (frozenPlan.predecessorChapterId !== work.record.continuation.predecessor.chapterId
        || frozenPlan.predecessorRevisionId !== work.record.continuation.predecessor.revisionId) {
        return failure('plan_not_current', '作者卡片上看到的承接前章已经变化，旧卡不能提交定稿');
      }
      if (frozenPlan.chapterTitle !== input.chapterTitle.trim()
        || JSON.stringify(frozenPlan.stateChanges) !== JSON.stringify(input.stateChanges ?? [])
        || JSON.stringify(frozenPlan.knowledgeChanges ?? []) !== JSON.stringify(input.knowledgeChanges ?? [])
        || JSON.stringify(frozenPlan.relationshipChanges ?? []) !== JSON.stringify(input.relationshipChanges ?? [])) {
        return failure('plan_not_current', '作者卡片上看到的章名、故事记录、人物所知或关系变化与本次提交不一致，旧卡不能提交定稿');
      }
      authorization = {
        kind: 'action_card',
        askedDraftId: ready.draft.draftId,
        askedTextSha256: ready.draft.textSha256,
        callId: card.callId,
        previewId: card.previewId,
        phase: card.phase,
        via: card.via,
      };
    } else {
      authorization = await this.ports.author.confirmAdoption({
        projectTitle: checked.index.title,
        branchTitle: work.record.continuation.branchTitle,
        chapterTitle: input.chapterTitle.trim(),
        draft: ready.draft,
        reviewId: ready.review.reviewId,
        predecessor: work.record.continuation.predecessor,
        previewed: work.record.previews.some(preview => preview.sessionId === ctx.sessionId
          && preview.draftId === ready.draft.draftId
          && preview.draftTextSha256 === ready.draft.textSha256),
      });
    }
    const authorized = checkAuthorAuthorization(ready.draft, authorization);
    if (!authorized.ok) return failure(authorized.code, authorized.message);

    const chapterTarget = joinPath(projectDir, plan.chapterFile.path);
    const lockKey = await this.taskKey(ctx, projectDir, input.continuationId);
    return withTaskLock(lockKey, async () => this.withTargetLock(ctx, chapterTarget, async () => {
      // 作者确认可能耗时：冻结、审核、均可能在此期间发生。锁内重新读取工作记录、索引与
      // 前章文件，重新做全部检查后才提交，提交期间不会有同任务的其它写入插入。
      const work2 = await this.loadWork(ctx.workspace, projectDir, input.continuationId);
      if (isFailure(work2)) return work2;
      if (work2.record.continuation.status === 'adopted') {
        return failure('already_adopted', '这个续写任务已经正式采用', {
          adoption: work2.record.adoption === undefined ? undefined : { chapterId: work2.record.adoption.chapterId },
        });
      }
      if (work2.record.continuation.status === 'suspended') {
        return failure('continuation_suspended', '原选前章已变化，任务已暂停；不能采用', {
          suspended: work2.record.continuation.suspended,
        });
      }
      const checked2 = await this.checkPredecessor(ctx.workspace, work2);
      if (isFailure(checked2)) {
        await this.suspend(ctx.workspace, work2, String(checked2.reason ?? 'predecessor_invalidated'), checked2.message);
        return failure('predecessor_invalidated', `作者确认期间前章发生变化：${checked2.message}`, {
          reason: checked2.reason,
          continuationStatus: 'suspended',
        });
      }
      const ready2 = checkAdoptionReadiness(work2.record.drafts, work2.record.reviews, input.draftId);
      if (!ready2.ok) return failure(ready2.code, ready2.message);
      if (ready2.draft.textSha256 !== ready.draft.textSha256) {
        return failure('draft_not_current', '作者确认期间稿件版本发生变化，必须在当前版本上重新审核与确认');
      }
      if (card !== undefined) {
        const preview2 = work2.record.previews.find(item => item.previewId === card.previewId);
        const latest2 = work2.record.drafts.at(-1)?.draftId;
        const previewBound2 = preview2 !== undefined
          && preview2.sessionId === ctx.sessionId
          && preview2.draftId === ready2.draft.draftId
          && preview2.draftTextSha256 === ready2.draft.textSha256;
        if (!previewBound2) {
          return failure('preview_not_current', '提交前核对发现作者点击的试稿已不是当前版本；已取消采用，没有写任何正式内容');
        }
        if (preview2.reviewId !== ready2.review.reviewId) {
          return failure('review_not_current', '提交前核对发现这一版又发生了重新审核；旧卡不能带着新审核定稿，已取消采用');
        }
        if (latest2 !== ready2.draft.draftId) {
          return failure('draft_not_current', '提交前核对发现之后又冻结了新版本；旧卡不能在新稿上定稿，已取消采用');
        }
        const latestPreview2 = work2.record.previews.filter(item =>
          item.sessionId === ctx.sessionId
          && item.draftId === ready2.draft.draftId
          && item.draftTextSha256 === ready2.draft.textSha256).at(-1);
        if (latestPreview2 !== undefined && latestPreview2.previewId !== card.previewId) {
          return failure('preview_not_current', '提交前核对发现这张卡不是最新一次试稿；旧卡不能提交，已取消采用');
        }
        if (preview2.plan === undefined) {
          return failure('plan_missing', '提交前核对发现这张卡片没有冻结的采用计划；已取消采用');
        }
        if (preview2.plan.predecessorChapterId !== work2.record.continuation.predecessor.chapterId
          || preview2.plan.predecessorRevisionId !== work2.record.continuation.predecessor.revisionId) {
          return failure('plan_not_current', '提交前核对发现作者卡片上看到的承接前章已变化；旧卡不能提交');
        }
        if (preview2.plan.chapterTitle !== input.chapterTitle.trim()
          || JSON.stringify(preview2.plan.stateChanges) !== JSON.stringify(stateChanges)
          || JSON.stringify(preview2.plan.knowledgeChanges ?? []) !== JSON.stringify(knowledgeChanges)
          || JSON.stringify(preview2.plan.relationshipChanges ?? []) !== JSON.stringify(relationshipChanges)) {
          return failure('plan_not_current', '提交前核对发现作者卡片上看到的章名、故事记录、人物所知或关系变化与本次提交不一致；旧卡不能提交');
        }
      }
      const adoptionPlan = planAdoption(checked2.index, {
        branchId: work2.record.continuation.branchId,
        predecessorChapterId: work2.record.continuation.predecessor.chapterId,
        chapterId,
        chapterTitle: input.chapterTitle,
        draftText: ready2.draft.text,
        chapterRevisionId,
        nowIso: this.ports.clock.nowIso(),
        stateChanges,
        knowledgeChanges,
        relationshipChanges,
        submissionId,
      });
      if (!adoptionPlan.ok) return failure(adoptionPlan.code, adoptionPlan.message);
      if (adoptionPlan.chapterFile.path !== plan.chapterFile.path) {
        return failure('chapter_file_conflict', '采用提交的目标路径在确认期间发生变化，已取消采用');
      }

      const workFileInfo = await ctx.workspace.stat(joinPath(projectDir, workPath(input.continuationId)));
      if (!workFileInfo.ok || !workFileInfo.exists || workFileInfo.version !== work2.version) {
        return failure('work_conflict', '续写工作记录在提交前发生变化；已取消采用，没有写任何正式内容');
      }
      const chapterWrite = await ctx.workspace.createFile(
        joinPath(projectDir, adoptionPlan.chapterFile.path),
        adoptionPlan.chapterFile.text,
      );
      if (!chapterWrite.ok) {
        if (chapterWrite.code === 'already_exists') {
          return failure('chapter_file_conflict', `正文文件已存在：${adoptionPlan.chapterFile.path}`, {
            file: adoptionPlan.chapterFile.path,
          });
        }
        return failure(
          chapterWrite.code === 'sandbox_denied' ? 'sandbox_denied' : 'commit_failed',
          `写入正式正文失败，未改动作品索引：${chapterWrite.message}`,
          { file: adoptionPlan.chapterFile.path },
        );
      }
      const indexWrite = await ctx.workspace.replaceFile(
        joinPath(projectDir, PROJECT_INDEX_PATH),
        `${JSON.stringify(adoptionPlan.nextIndex, null, 2)}\n`,
        checked2.version,
      );
      if (!indexWrite.ok) {
        const rollback = await ctx.workspace.deleteFile(joinPath(projectDir, adoptionPlan.chapterFile.path));
        if (!rollback.ok) {
          return failure(
            'commit_partial',
            `作品索引提交失败，且新正文文件回滚失败；正式状态未登记，但可能存在孤立正文文件：${adoptionPlan.chapterFile.path}`,
            { file: adoptionPlan.chapterFile.path, indexError: indexWrite.message, rollbackError: rollback.message },
          );
        }
        return failure(
          indexWrite.code === 'sandbox_denied' ? 'sandbox_denied' : indexWrite.code === 'stale' ? 'index_stale' : 'commit_failed',
          indexWrite.code === 'stale'
            ? '作品索引在采用期间被其他操作改动，已回滚新正文，未留下半个定稿'
            : `作品索引提交失败，已回滚新正文：${indexWrite.message}`,
          { file: adoptionPlan.chapterFile.path },
        );
      }

      const sameSessionPreview = work2.record.previews.filter(preview =>
        preview.sessionId === ctx.sessionId
        && preview.draftId === ready2.draft.draftId
        && preview.draftTextSha256 === ready2.draft.textSha256).at(-1);
      const adoption: AdoptionRecord = {
        adoptionId: this.ports.ids.next('adoption'),
        draftId: ready2.draft.draftId,
        draftTextSha256: ready2.draft.textSha256,
        reviewId: ready2.review.reviewId,
        submissionId,
        ...(sameSessionPreview === undefined ? {} : { previewId: sameSessionPreview.previewId }),
        chapterId: adoptionPlan.chapter.id,
        chapterOrder: adoptionPlan.chapter.order,
        chapterTitle: adoptionPlan.chapter.title,
        chapterFile: adoptionPlan.chapter.file,
        chapterRevisionId: adoptionPlan.chapter.revisionId,
        adoptedAt: adoptionPlan.chapter.adoptedAt,
        authorization: authorized.evidence.channel === 'action_card'
          ? {
            channel: 'action_card',
            callId: authorized.evidence.callId,
            previewId: authorized.evidence.previewId,
            phase: 'author_verified',
            via: 'host-authenticated-user-action',
          }
          : {
            channel: 'author_question',
            questionId: authorized.evidence.questionId,
            selected: authorized.evidence.selected,
          },
        storyStateKeys: adoptionPlan.storyStateKeys,
        storyRecordIds: adoptionPlan.storyRecordIds,
        knowledgeRecordIds: adoptionPlan.knowledgeRecordIds,
        relationshipRecordIds: adoptionPlan.relationshipRecordIds,
      };
      const recordFailure = await this.markAdopted(ctx.workspace, projectDir, work2.record, adoption, work2.version);
      if (recordFailure !== null && card !== undefined) {
        // 正式正文与索引已提交，但采用记录写失败：不能报“已采用”；重试同一张卡会按持久化状态恢复记录。
        return failure('commit_record_pending', '正式正文与索引已写入，但采用记录写入失败；不要重写正文，稍后重试同一张卡将恢复记录', {
          file: adoptionPlan.chapterFile.path,
          adoptionId: adoption.adoptionId,
        });
      }
      return {
        ok: true,
        continuationId: input.continuationId,
        adoptionId: adoption.adoptionId,
        projectDir,
        chapter: {
          chapterId: adoptionPlan.chapter.id,
          order: adoptionPlan.chapter.order,
          title: adoptionPlan.chapter.title,
          file: adoptionPlan.chapter.file,
          revisionId: adoptionPlan.chapter.revisionId,
        },
        storyStateKeys: adoptionPlan.storyStateKeys,
        storyRecordIds: adoptionPlan.storyRecordIds,
        knowledgeRecordIds: adoptionPlan.knowledgeRecordIds,
        relationshipRecordIds: adoptionPlan.relationshipRecordIds,
        formalCommit: 'chapter_file+index',
        ...recordFailure === null ? {} : { workRecordWarning: recordFailure.message },
      };
    }));
  }
}

function summarizeCandidate(candidate: PredecessorCandidate): Record<string, unknown> {
  return {
    branchId: candidate.branchId,
    branchTitle: candidate.branchTitle,
    chapterId: candidate.chapterId,
    chapterTitle: candidate.chapterTitle,
    order: candidate.order,
    revisionId: candidate.revisionId,
  };
}

type ParsedWorkRecord =
  | { readonly ok: true; readonly record: WorkRecord }
  | { readonly ok: false; readonly errors: readonly string[] };

function parseWorkRecord(raw: unknown): ParsedWorkRecord {
  const errors: string[] = [];
  const record = raw as Record<string, unknown> | null;
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return { ok: false, errors: ['记录必须是 JSON 对象'] };
  }
  if (record.version !== WORK_RECORD_VERSION) errors.push('version 不受支持');
  const continuation = record.continuation as Record<string, unknown> | undefined;
  if (typeof continuation !== 'object' || continuation === null) {
    return { ok: false, errors: [...errors, '缺少 continuation'] };
  }
  for (const key of ['continuationId', 'projectId', 'projectDir', 'branchId', 'branchTitle', 'createdAt', 'status'] as const) {
    if (typeof continuation[key] !== 'string') errors.push(`continuation.${key} 缺失`);
  }
  const predecessor = continuation.predecessor as Record<string, unknown> | undefined;
  if (typeof predecessor !== 'object' || predecessor === null) {
    errors.push('缺少 continuation.predecessor');
  } else {
    for (const key of ['chapterId', 'revisionId', 'title', 'file', 'textSha256'] as const) {
      if (typeof predecessor[key] !== 'string') errors.push(`continuation.predecessor.${key} 缺失`);
    }
    if (typeof predecessor.order !== 'number') errors.push('continuation.predecessor.order 缺失');
  }
  const drafts = record.drafts;
  const reviews = record.reviews;
  const previews = record.previews;
  if (!Array.isArray(drafts)) errors.push('drafts 必须是数组');
  if (!Array.isArray(reviews)) errors.push('reviews 必须是数组');
  if (!Array.isArray(previews)) errors.push('previews 必须是数组');
  const segmentComposition = record.segmentComposition === undefined ? undefined : parseSegmentComposition(record.segmentComposition);
  if (record.segmentComposition !== undefined && segmentComposition === undefined) errors.push('segmentComposition 无法验证');
  const stageHandoff = record.stageHandoff === undefined ? undefined : parseStageHandoffStamp(record.stageHandoff);
  if (record.stageHandoff !== undefined && (stageHandoff === undefined || !stageHandoff.ok)) errors.push('stageHandoff 无法验证；请重新开始并重新确认来源版本');
  if (segmentComposition?.assembled !== undefined && Array.isArray(drafts)
    && !drafts.some(draft => draft?.draftId === segmentComposition.assembled?.draftId)) errors.push('组稿的冻结版本不存在');
  if (Array.isArray(drafts)) {
    drafts.forEach((item, index) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return;
      const draft = item as Record<string, unknown>;
      if (draft.stageSpeechPending !== undefined && parseStageTrialSpeechDraft(draft.stageSpeechPending) === undefined) {
        errors.push(`drafts[${String(index)}].stageSpeechPending 无法验证；不能把未核资料当成本稿说听`);
      }
    });
  }
  if (Array.isArray(previews)) {
    previews.forEach((item, index) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        errors.push(`previews[${String(index)}] 必须是对象`);
        return;
      }
      const preview = item as Record<string, unknown>;
      const trialSource = preview.trialSource === undefined ? undefined : parseStageTrialPreviewSource(preview.trialSource);
      if (preview.trialSource !== undefined && trialSource === undefined) {
        errors.push(`previews[${String(index)}].trialSource 无法验证`);
        return;
      }
      if (trialSource !== undefined) {
        if (preview.plan !== undefined) {
          errors.push(`previews[${String(index)}] 不能同时是正式采用卡和 stage 试读来源`);
          return;
        }
        if (preview.previewId !== trialSource.previewId
          || preview.draftId !== trialSource.draftId
          || preview.draftTextSha256 !== trialSource.draftTextSha256
          || preview.reviewId !== trialSource.reviewId) {
          errors.push(`previews[${String(index)}].trialSource 与原卡/冻结稿/审核关联不一致`);
          return;
        }
      }
      if (preview.stageSpeech !== undefined) {
        const speech = parseStageTrialSpeechVersionRecord(preview.stageSpeech);
        if (speech === undefined) {
          errors.push(`previews[${String(index)}].stageSpeech 无法验证`);
          return;
        }
        if (trialSource === undefined || speech.versionId !== trialSource.versionId) {
          errors.push(`previews[${String(index)}].stageSpeech 与原试读版本不一致`);
          return;
        }
      }
      if (preview.plan === undefined) return;
      if (typeof preview.plan !== 'object' || preview.plan === null || Array.isArray(preview.plan)) {
        errors.push(`previews[${String(index)}].plan 必须是对象`);
        return;
      }
      const plan = preview.plan as Record<string, unknown>;
      if (!Array.isArray(plan.stateChanges)) {
        errors.push(`previews[${String(index)}].plan.stateChanges 必须是数组`);
        return;
      }
      plan.stateChanges.forEach((change, changeIndex) => {
        if (typeof change !== 'object' || change === null || Array.isArray(change)) {
          errors.push(`previews[${String(index)}].plan.stateChanges[${String(changeIndex)}] 必须是对象`);
          return;
        }
        const proposal = change as Record<string, unknown>;
        if (typeof proposal.basisQuote !== 'string' || proposal.basisQuote.trim().length === 0) {
          errors.push(`previews[${String(index)}].plan.stateChanges[${String(changeIndex)}].basisQuote 必须是非空字符串`);
        }
      });
      if (plan.knowledgeChanges !== undefined && !Array.isArray(plan.knowledgeChanges)) {
        errors.push(`previews[${String(index)}].plan.knowledgeChanges 必须是数组`);
        return;
      }
      if (Array.isArray(plan.knowledgeChanges)) {
        plan.knowledgeChanges.forEach((change, changeIndex) => {
          if (typeof change !== 'object' || change === null || Array.isArray(change)) {
            errors.push(`previews[${String(index)}].plan.knowledgeChanges[${String(changeIndex)}] 必须是对象`);
            return;
          }
          const proposal = change as Record<string, unknown>;
          if (typeof proposal.basisQuote !== 'string' || proposal.basisQuote.trim().length === 0) {
            errors.push(`previews[${String(index)}].plan.knowledgeChanges[${String(changeIndex)}].basisQuote 必须是非空字符串`);
          }
        });
      }
      if (plan.relationshipChanges !== undefined && !Array.isArray(plan.relationshipChanges)) {
        errors.push(`previews[${String(index)}].plan.relationshipChanges 必须是数组`);
        return;
      }
      if (Array.isArray(plan.relationshipChanges)) {
        plan.relationshipChanges.forEach((change, changeIndex) => {
          if (typeof change !== 'object' || change === null || Array.isArray(change)) {
            errors.push(`previews[${String(index)}].plan.relationshipChanges[${String(changeIndex)}] 必须是对象`);
            return;
          }
          const proposal = change as Record<string, unknown>;
          if (typeof proposal.basisQuote !== 'string' || proposal.basisQuote.trim().length === 0) {
            errors.push(`previews[${String(index)}].plan.relationshipChanges[${String(changeIndex)}].basisQuote 必须是非空字符串`);
          }
        });
      }
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    record: {
      version: 1,
      continuation: continuation as unknown as ContinuationRecord,
      drafts: drafts as DraftRecord[],
      reviews: reviews as ReviewRecord[],
      previews: previews as PreviewRecord[],
      ...(segmentComposition === undefined ? {} : { segmentComposition }),
      ...(stageHandoff === undefined || !stageHandoff.ok ? {} : { stageHandoff: stageHandoff.stamp }),
      ...record.adoption === undefined ? {} : { adoption: record.adoption as AdoptionRecord },
    },
  };
}

/** 组合端口到服务实例；夹具与宿主适配器共用。 */
export function createWritingService(ports: {
  readonly author: AuthorAuthorityPort;
  readonly clock: ClockPort;
  readonly ids: IdPort;
  readonly hasher: HasherPort;
}, options: { readonly stageTrialOnly?: boolean; readonly stageSpeech?: StageSpeechEvidence; readonly stageActions?: StageActionEvidence } = {}): WritingService {
  return new WritingService(ports, options);
}

/** 供适配器导出：批准文案集合与问题类型。 */
export const ADOPTION_APPROVE_LABEL = ADOPT_APPROVE_LABEL;
