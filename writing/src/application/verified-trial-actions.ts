/**
 * 0.2.47 B 线：从同一次已核绑定读取的内存值中，按版核对并交出一份动作记录。
 *
 * 只做纯值核对，不读盘、不调模型、不重新绑定、不散列正文，也不按人展开；
 * 主笔在本版审核里明确保留的动作/所见才是这里核对的对象，不证明动作完成、人物记得或世界后果。
 * 已由上游核过作品、实际正文哈希、审核可用性与前章；这里只按 source 精确定位同一任务、接点、
 * 冻结稿、审核与那张真实试读卡，再核对动作记录、摘要与同版卡一致性。
 * 返回的 record 是独立值副本；任何失败都只含固定 code 与固定短句，不带引文、姓名、路径或原生异常。
 */

import type { StageTrialPreviewSource, WorkRecord } from '../domain/continuation.js';
import type { RecordV1 } from '../domain/trial-actions.js';
import { parseTrialActions } from '../domain/trial-actions.js';
import {
  readStoredTrialActions,
  sameVersionTrialActionsConflict,
  trialActionsSha256Payload,
} from './trial-action-retention.js';
import type { HasherPort } from './ports.js';

/** 共用契约锁定的按版核对结果；失败只含固定 code/message。 */
export type BoundActionRecordResult =
  | { readonly ok: true; readonly kind: 'unknown' }
  | { readonly ok: true; readonly kind: 'recorded'; readonly record: RecordV1; readonly digest: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

type FailureResult = { readonly ok: false; readonly code: string; readonly message: string };

/** 与 046b 冷读保持一致的固定错误码；不新增业务码。 */
const CODE_PARTIAL = 'stage_trial_actor_actions_partial';
const CODE_INVALID = 'stage_trial_actor_actions_invalid';
const CODE_CHECKSUM_MISMATCH = 'stage_trial_actor_actions_checksum_mismatch';
const CODE_CARD_CONFLICT = 'stage_trial_actor_actions_card_conflict';
/** 哈希端口异常沿用原冷读外层安全失败码，A 可原样透传。 */
const CODE_SOURCE_UNAVAILABLE = 'stage_trial_actor_actions_source_unavailable';

const MESSAGE = {
  partial: '选中审核与试读卡的动作记录一侧缺失；未把它当作没有记录，未交出动作',
  recordInvalid: '选中审核或试读卡的动作记录结构无效；未交出动作',
  checksum: '试读卡的动作摘要与选中审核不一致；未交出动作',
  sameVersionConflict: '同版试读卡的动作摘要存在冲突；未交出动作',
  cardLocate: '选中稿、审核或试读卡不能唯一定位；未交出动作记录',
  cardIdentity: '选中稿、审核或试读卡与试读来源不一致；未交出动作记录',
  trialSource: '试读卡自身或来源标识与目标版本不一致；未交出动作记录',
  taskMismatch: '试读来源与源工作记录的任务或接点不一致；未交出动作记录',
  sourceShape: '源工作记录或试读来源结构不完整；未交出动作记录',
  unavailable: '读取绑定版动作记录失败；未交出动作',
} as const;

type ObjectLike = Record<string, unknown>;

interface ReadSource {
  readonly kind: unknown;
  readonly version: unknown;
  readonly versionId: string;
  readonly previewId: string;
  readonly draftId: string;
  readonly draftTextSha256: string;
  readonly reviewId: string;
  readonly projectId: string;
  readonly projectDir: string;
  readonly branchId: string;
  readonly sourceContinuationId: string;
  readonly predecessor: {
    readonly chapterId: string;
    readonly revisionId: string;
    readonly order: number;
  };
}

function failure(code: string, message: string): FailureResult {
  return { ok: false, code, message };
}

function isObjectLike(value: unknown): value is ObjectLike {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * 只读取按 source 定位所需的最小身份字段；不重算 versionId、不校验 kind/version 是否完整，
 * 这些由上游解析与绑定复核负责。结构缺失或类型不符时整批安全失败，不做补全或猜测。
 */
function readSourceIdentity(value: ObjectLike): ReadSource | undefined {
  const {
    kind, version, versionId, previewId, draftId, draftTextSha256, reviewId,
    projectId, projectDir, branchId, sourceContinuationId, predecessor,
  } = value;
  if (!isNonEmptyString(versionId) || !isNonEmptyString(previewId) || !isNonEmptyString(draftId)
    || !isNonEmptyString(draftTextSha256) || !isNonEmptyString(reviewId)
    || !isNonEmptyString(projectId) || !isNonEmptyString(projectDir)
    || !isNonEmptyString(branchId) || !isNonEmptyString(sourceContinuationId)) {
    return undefined;
  }
  if (!isObjectLike(predecessor)) return undefined;
  const { chapterId, revisionId, order } = predecessor;
  if (!isNonEmptyString(chapterId) || !isNonEmptyString(revisionId)
    || typeof order !== 'number' || !Number.isSafeInteger(order)) {
    return undefined;
  }
  return {
    kind, version, versionId, previewId, draftId, draftTextSha256, reviewId,
    projectId, projectDir, branchId, sourceContinuationId,
    predecessor: { chapterId, revisionId, order },
  };
}

/** 只计同一字符串 id 的条数；非对象或类型不符的条目不参与定位，也不会被当成命中。 */
function countStringId(items: readonly unknown[], key: 'draftId' | 'reviewId' | 'previewId', id: string): number {
  let count = 0;
  for (const item of items) {
    if (isObjectLike(item) && item[key] === id) count += 1;
  }
  return count;
}

function sameIdRecord(
  items: readonly unknown[],
  key: 'draftId' | 'reviewId' | 'previewId',
  id: string,
): ObjectLike | undefined {
  return items.find((item): item is ObjectLike => isObjectLike(item) && item[key] === id);
}

/** 卡自身与存储的 trialSource 必须都指向 source 指定的同一版、同一张卡；不认“同版另一张”。 */
function sameTrialSourceIdentity(
  trialSource: unknown,
  source: ReadSource,
): boolean {
  if (!isObjectLike(trialSource)) return false;
  const predecessor = trialSource.predecessor;
  // kind/version 由上游解析与绑定复核保证；这里只拒绝双方都给出且不一致的情形，
  // 既有显式版本/种类不符必拒，也不因最小合成输入省略这两个字段而误伤。
  const sameKind = trialSource.kind === undefined || source.kind === undefined || trialSource.kind === source.kind;
  const sameVersion = trialSource.version === undefined || source.version === undefined
    || trialSource.version === source.version;
  return sameKind
    && sameVersion
    && trialSource.versionId === source.versionId
    && trialSource.previewId === source.previewId
    && trialSource.draftId === source.draftId
    && trialSource.draftTextSha256 === source.draftTextSha256
    && trialSource.reviewId === source.reviewId
    && trialSource.projectId === source.projectId
    && trialSource.projectDir === source.projectDir
    && trialSource.branchId === source.branchId
    && trialSource.sourceContinuationId === source.sourceContinuationId
    && isObjectLike(predecessor)
    && predecessor.chapterId === source.predecessor.chapterId
    && predecessor.revisionId === source.predecessor.revisionId
    && predecessor.order === source.predecessor.order;
}

/**
 * 按版核对一份已选动作记录。
 *
 * @param work 同一次已核绑定读取留下的源工作记录（不再读盘）。
 * @param source 该次读取核过的来源标识（选中任务、前章接点、冻结稿、审核与卡）。
 * @param hasher 既有哈希端口；合法记录每批只调用一次，双缺省不调用。
 *
 * 失败优先级与原 readTrialActionsForBind 一致：先定位/身份（card_conflict），再读字段
 * （partial / invalid），再核摘要（checksum_mismatch → 同版冲突），最后同版卡冲突。
 */
export async function verifyBoundActionRecord(
  work: WorkRecord,
  source: StageTrialPreviewSource,
  hasher: HasherPort,
): Promise<BoundActionRecordResult> {
  try {
    const workValue: unknown = work;
    const sourceValue: unknown = source;
    if (!isObjectLike(workValue) || !isObjectLike(sourceValue)) {
      return failure(CODE_INVALID, MESSAGE.sourceShape);
    }
    const sourceId = readSourceIdentity(sourceValue);
    if (sourceId === undefined) return failure(CODE_INVALID, MESSAGE.sourceShape);

    const continuation = workValue.continuation;
    const drafts = workValue.drafts;
    const reviews = workValue.reviews;
    const previews = workValue.previews;
    if (!isObjectLike(continuation) || !Array.isArray(drafts) || !Array.isArray(reviews) || !Array.isArray(previews)) {
      return failure(CODE_INVALID, MESSAGE.sourceShape);
    }

    // 1) source 必须精确匹配 source work 的任务与接点；不跨任务、不跨前章接点。
    const workPredecessor = isObjectLike(continuation.predecessor) ? continuation.predecessor : undefined;
    if (continuation.continuationId !== sourceId.sourceContinuationId
      || continuation.projectId !== sourceId.projectId
      || continuation.projectDir !== sourceId.projectDir
      || continuation.branchId !== sourceId.branchId
      || workPredecessor === undefined
      || workPredecessor.chapterId !== sourceId.predecessor.chapterId
      || workPredecessor.revisionId !== sourceId.predecessor.revisionId
      || workPredecessor.order !== sourceId.predecessor.order) {
      return failure(CODE_CARD_CONFLICT, MESSAGE.taskMismatch);
    }

    // 2) 原稿、审核与所选真实卡号都必须在该任务里唯一；缺一张就是缺，不取第一条、不换同版卡。
    if (countStringId(drafts, 'draftId', sourceId.draftId) !== 1
      || countStringId(reviews, 'reviewId', sourceId.reviewId) !== 1
      || countStringId(previews, 'previewId', sourceId.previewId) !== 1) {
      return failure(CODE_CARD_CONFLICT, MESSAGE.cardLocate);
    }
    const draft = sameIdRecord(drafts, 'draftId', sourceId.draftId);
    const review = sameIdRecord(reviews, 'reviewId', sourceId.reviewId);
    const preview = sameIdRecord(previews, 'previewId', sourceId.previewId);
    if (draft === undefined || review === undefined || preview === undefined) {
      return failure(CODE_CARD_CONFLICT, MESSAGE.cardLocate);
    }

    // 3) 定位到的稿、审核、卡自身字段必须与 source 的稿号、稿哈希、审号、版本、卡号相符。
    if (draft.draftId !== sourceId.draftId
      || draft.continuationId !== sourceId.sourceContinuationId
      || draft.textSha256 !== sourceId.draftTextSha256
      || review.reviewId !== sourceId.reviewId
      || review.draftId !== sourceId.draftId
      || review.draftTextSha256 !== sourceId.draftTextSha256
      || preview.previewId !== sourceId.previewId
      || preview.draftId !== sourceId.draftId
      || preview.draftTextSha256 !== sourceId.draftTextSha256
      || preview.reviewId !== sourceId.reviewId) {
      return failure(CODE_CARD_CONFLICT, MESSAGE.cardIdentity);
    }
    if (!sameTrialSourceIdentity(preview.trialSource, sourceId)) {
      return failure(CODE_CARD_CONFLICT, MESSAGE.trialSource);
    }

    // 4) 只从选中审核与选中卡读取动作字段；单侧缺、坏结构、双缺省分别处理。
    const stored = readStoredTrialActions(review, preview);
    if (stored.kind === 'partial') return failure(CODE_PARTIAL, MESSAGE.partial);
    if (stored.kind === 'invalid') return failure(CODE_INVALID, MESSAGE.recordInvalid);
    if (stored.kind === 'unknown') {
      // 双缺省且同版没有别的动作卡才可按无记录处理；同版卡冲突仍整场拒绝，不靠本卡无字段洗白。
      if (sameVersionTrialActionsConflict(previews, sourceId.versionId, undefined)) {
        return failure(CODE_CARD_CONFLICT, MESSAGE.sameVersionConflict);
      }
      return { ok: true, kind: 'unknown' };
    }

    // 5) 合法记录只算一次：摘要必须与选中卡保存值一致，再核对同版全部卡的摘要一致。
    const payload = trialActionsSha256Payload(sourceId.versionId, stored.record);
    let actual: unknown;
    try {
      actual = await hasher.sha256(payload);
    } catch {
      return failure(CODE_SOURCE_UNAVAILABLE, MESSAGE.unavailable);
    }
    if (typeof actual !== 'string') return failure(CODE_SOURCE_UNAVAILABLE, MESSAGE.unavailable);
    if (stored.sha256 !== actual) return failure(CODE_CHECKSUM_MISMATCH, MESSAGE.checksum);
    if (sameVersionTrialActionsConflict(previews, sourceId.versionId, actual)) {
      return failure(CODE_CARD_CONFLICT, MESSAGE.sameVersionConflict);
    }

    // 6) 核过后返回独立值副本；绝不把工作记录里的对象或数组直接交出去。
    const record = parseTrialActions(stored.record);
    if (record === undefined) return failure(CODE_INVALID, MESSAGE.recordInvalid);
    return { ok: true, kind: 'recorded', record, digest: actual };
  } catch {
    return failure(CODE_SOURCE_UNAVAILABLE, MESSAGE.unavailable);
  }
}
