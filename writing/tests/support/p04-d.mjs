/**
 * 并行 04 · D 线（生命周期）离线校对辅助：只核“同一份已读 work 里，目标卡与所给版本
 * 是否仍是合法原版、原卡，以及同一版本还有几张合法且不同的实际卡”。
 *
 * 只供测试使用，不是产品 API：
 * - 只用传入的已读 work JSON；本模块不读盘、不写盘、不保存数据、不跨调用缓存。
 * - 不替代 readStageTrialBind 的磁盘重核：原正式前章文件、作品索引当前版本、工作文件名与
 *   内部任务号的对应、绑定文件快照与动作身份不在 work 里，仍须由原读口/绑定入口按磁盘重核。
 * - 版本身份只认 trialSource.versionId（其中包含作品、目录、支线、前章、来源任务、稿号、
 *   正文哈希与审核号）；不以数组末项、展示时间、正文位置或“正文/哈希相同”认证版本。
 *   正文实际哈希只用于复核同一冻结稿，不单独充当版本身份。
 * - 返回只有普通 JSON `{sameVersionCards:number, speechStatus:string}` 或 null；
 *   不回显正文、路径、人物身份、引文或私念。
 */
import { createHash } from 'node:crypto';
import {
  isStageTrialPreviewText,
  parseStageTrialPreviewSource,
  parseStoredTrialInflight,
  trialInflightSha256Payload,
} from '../../dist/domain/continuation.js';
import { readStageTrialSpeechFromWork } from '../../dist/domain/stage-speech.js';

const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isSha256(value) {
  return typeof value === 'string' && SHA256_PATTERN.test(value);
}

function sha256Text(value) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

function countId(items, key, id) {
  let count = 0;
  for (const item of items) {
    if (isRecord(item) && item[key] === id) count += 1;
  }
  return count;
}

function findingShape(value) {
  return isRecord(value)
    && (value.severity === 'blocking' || value.severity === 'advisory')
    && typeof value.quote === 'string' && value.quote.trim().length > 0
    && typeof value.note === 'string' && value.note.trim().length > 0;
}

/** 与原审记录/原读口一致的基础形状；只用于离线核对，不新增数据。 */
function reviewShape(value) {
  return isRecord(value)
    && nonEmptyString(value.reviewId)
    && nonEmptyString(value.draftId)
    && isSha256(value.draftTextSha256)
    && (value.verdict === 'pass' || value.verdict === 'blocked')
    && typeof value.summary === 'string'
    && typeof value.reviewedAt === 'string'
    && Array.isArray(value.findings)
    && value.findings.every(findingShape);
}

function draftShape(value) {
  return isRecord(value)
    && nonEmptyString(value.draftId)
    && nonEmptyString(value.continuationId)
    && typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0
    && typeof value.text === 'string'
    && isSha256(value.textSha256)
    && typeof value.frozenAt === 'string';
}

function previewShape(value) {
  return isRecord(value)
    && nonEmptyString(value.previewId)
    && nonEmptyString(value.draftId)
    && isSha256(value.draftTextSha256)
    && nonEmptyString(value.reviewId)
    && nonEmptyString(value.deliveredAt)
    && nonEmptyString(value.sessionId);
}

/** 来源任务必须仍是未结束的普通任务，且来源身份与当前 work 的项目/目录/支线/前章/任务一致。 */
function continuationMatches(source, continuation) {
  if (!isRecord(continuation) || continuation.status !== 'open') return false;
  if (!nonEmptyString(continuation.continuationId)
    || !nonEmptyString(continuation.projectId)
    || !nonEmptyString(continuation.projectDir)
    || !nonEmptyString(continuation.branchId)) return false;
  const predecessor = continuation.predecessor;
  if (!isRecord(predecessor)
    || !nonEmptyString(predecessor.chapterId)
    || !nonEmptyString(predecessor.revisionId)
    || typeof predecessor.order !== 'number' || !Number.isSafeInteger(predecessor.order) || predecessor.order <= 0) {
    return false;
  }
  return source.projectId === continuation.projectId
    && source.projectDir === continuation.projectDir
    && source.branchId === continuation.branchId
    && source.sourceContinuationId === continuation.continuationId
    && source.predecessor.chapterId === predecessor.chapterId
    && source.predecessor.revisionId === predecessor.revisionId
    && source.predecessor.order === predecessor.order;
}

/**
 * 复核审核在途原文标注与试读卡校验值：旧审核+旧卡（两侧均无新字段）未知有效；
 * 有标注无校验、错校验、错位字段或损坏标注意见原规则一律不算合法。
 */
function trialInflightMatches(preview, review, draftText, versionId) {
  if (Object.hasOwn(preview, 'trialInflight')) return false;
  if (Object.hasOwn(review, 'trialInflightSha256')) return false;
  const parsed = parseStoredTrialInflight(draftText, review.trialInflight);
  if (parsed.kind === 'invalid') return false;
  const mark = parsed.kind === 'marked' ? parsed.mark : undefined;
  if (!Object.hasOwn(preview, 'trialInflightSha256')) return mark === undefined;
  const checksum = preview.trialInflightSha256;
  if (!isSha256(checksum)) return false;
  return checksum === sha256Text(trialInflightSha256Payload(versionId, mark));
}

/**
 * 单张卡是否仍是给定版本在 work 内的合法原卡。与 validateStageTrialPreview 的 work 内
 * 规则同口径：作品/目录/支线/前章/来源任务、卡与来源字段一致、非正式计划卡、卡号/稿号/审核号
 * 唯一、冻结稿实际哈希、同版通过且无阻断、同稿最新审核仍通过、在途标注与校验值成对。
 * 磁盘上的前章当前版本与绑定快照不在本函数职责内。
 */
function legalCard(preview, source, context, versionId) {
  if (!previewShape(preview)) return false;
  if (preview.plan !== undefined) return false;
  if (preview.previewId !== source.previewId
    || preview.draftId !== source.draftId
    || preview.draftTextSha256 !== source.draftTextSha256
    || preview.reviewId !== source.reviewId) {
    return false;
  }
  if (!continuationMatches(source, context.continuation)) return false;
  if (countId(context.previews, 'previewId', source.previewId) !== 1) return false;
  if (countId(context.drafts, 'draftId', source.draftId) !== 1) return false;
  if (countId(context.reviews, 'reviewId', source.reviewId) !== 1) return false;

  const draft = context.drafts.find(item => item.draftId === source.draftId);
  if (draft === undefined || !draftShape(draft)) return false;
  if (draft.continuationId !== source.sourceContinuationId) return false;
  if (!isStageTrialPreviewText(draft.text)) return false;
  if (draft.textSha256 !== source.draftTextSha256) return false;
  if (sha256Text(draft.text) !== source.draftTextSha256) return false;

  const review = context.reviews.find(item => item.reviewId === source.reviewId);
  if (review === undefined || !reviewShape(review)) return false;
  if (review.draftId !== source.draftId || review.draftTextSha256 !== source.draftTextSha256) return false;
  if (review.verdict !== 'pass' || review.findings.some(finding => finding.severity === 'blocking')) return false;

  // 同稿（同 draftId + 同正文哈希）的复核必须都能读取，且当前最后一次仍是同版通过。
  // 顺序只用于原规则的“后续审核是否阻断”判断，不用于认定版本身份；版本仍由 trialSource.versionId 给出。
  const matchingReviews = context.reviews.filter(item =>
    item.draftId === source.draftId && item.draftTextSha256 === source.draftTextSha256);
  if (matchingReviews.length === 0 || !matchingReviews.every(reviewShape)) return false;
  const latest = matchingReviews[matchingReviews.length - 1];
  if (latest.verdict !== 'pass' || latest.findings.some(finding => finding.severity === 'blocking')) return false;

  return trialInflightMatches(preview, review, draft.text, versionId);
}

/**
 * 在已读 work 中核对本次指定的目标卡与版本。
 *
 * @param {{work: unknown, previewId: unknown, versionId: unknown}} input
 *   work 为已读 WorkRecord JSON 对象；previewId、versionId 为本次指定目标，二者都不能猜。
 * @returns {{sameVersionCards: number, speechStatus: string} | null}
 *   sameVersionCards 只计合法、同版、不同实际卡；speechStatus 沿用
 *   readStageTrialSpeechFromWork（missing 表示合法无记录，recorded/undecided/cancelled 表示有记录）。
 *   目标缺失、重复、版本不符、解析失败、目标不再合法，或原读口发现记录损坏/身份不符（invalid_metadata）
 *   均返回 null。畸形输入不抛异常，同样返回 null。
 */
export function traceVersion(input) {
  try {
    if (!isRecord(input)) return null;
    const { work, previewId, versionId } = input;
    if (!isRecord(work) || !nonEmptyString(previewId) || !nonEmptyString(versionId)) return null;

    const continuation = work.continuation;
    if (!isRecord(continuation)) return null;
    if (!Array.isArray(work.previews) || !Array.isArray(work.drafts) || !Array.isArray(work.reviews)) return null;
    // 卡列表出现空槽或非对象时，卡号/卡与来源的对应已不可信；不猜、不跳过。
    if (!work.previews.every(isRecord)) return null;
    const previews = work.previews;
    const drafts = work.drafts.filter(isRecord);
    const reviews = work.reviews.filter(isRecord);
    const context = { continuation, previews, drafts, reviews };

    // 精确按 previewId 定位唯一目标卡；缺失或重号都停止，不取数组末项或第一项。
    const targets = previews.filter(preview => preview.previewId === previewId);
    if (targets.length !== 1) return null;
    const target = targets[0];

    // 解析 trialSource：解析同时独立重算 versionId，任何身份字段被改都会解析失败。
    const targetSource = parseStageTrialPreviewSource(target.trialSource);
    if (targetSource === undefined) return null;
    if (targetSource.versionId !== versionId) return null;

    // 目标卡本身必须仍是合法、同版的原卡；否则不报成功（而不是给出 0 张的成功）。
    if (!legalCard(target, targetSource, context, versionId)) return null;

    // 只计合法、同版、不同实际卡：同版按 trialSource.versionId 认定，实际卡按唯一 previewId 去重。
    const counted = new Set();
    for (const preview of previews) {
      const source = parseStageTrialPreviewSource(preview.trialSource);
      if (source === undefined || source.versionId !== versionId) continue;
      if (!legalCard(preview, source, context, versionId)) continue;
      counted.add(preview.previewId);
    }
    const sameVersionCards = counted.size;
    if (sameVersionCards === 0) return null;

    // 用原有读口对同一份 work、同一精确版本复核：损坏或身份不符（invalid_metadata）不报成功；
    // 合法无说听记录（missing/not_recorded）与有记录（recorded/undecided/cancelled）原样分开。
    const read = readStageTrialSpeechFromWork(work, versionId);
    if (!isRecord(read)) return null;
    if (read.reason === 'invalid_metadata') return null;
    if (read.status === 'missing') {
      if (read.reason !== 'not_recorded') return null;
    } else if (read.status !== 'recorded' && read.status !== 'undecided' && read.status !== 'cancelled') {
      return null;
    }
    return { sameVersionCards, speechStatus: read.status };
  } catch {
    // 畸形、带抛错 getter 或原读口异常都不崩；不交出半份结果。
    return null;
  }
}
