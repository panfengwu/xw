/**
 * A1a B｜版本与选择：把某一张已交付的卡，认回到这一稿和这一审。
 *
 * 只依赖已锁公共契约（trial-progress-contract.ts）与注入端口，不 import 适配器层、
 * Node 内置模块或任何盘上数据。正文以本次交付原文为准，不能从渲染文本反解；
 * 时钟、标识、哈希全部经 ports（now/nextId/sha256）注入，sha256 返回 "sha256:<小写十六进制>"。
 *
 * - noteReviewPass / notePreview 只认真实动作身份（sessionId+callId+scope+draftId+revision）；
 *   preview 凭据只有在同稿最新 review pass 之后且 revision === sha256(text) 才合格；
 *   blocked、失败、未提交的展示绝不产生凭据。
 * - 同一 scope+draftId 重审通过：该稿旧审核凭据与旧卡失效，新审通过还须重新展示；
 *   同稿再次 preview 只追加新卡；新 draftId/revision 不抹其他稿的合格展示。
 * - candidates(scope) 只回当前作用域合格候选；同文异稿按来源身份区分，不按全文或哈希合并；
 *   标签同批唯一（同文用标题、展示顺序、内部短尾区分），短摘取首个差异附近的原文。
 * - pickChoice 只认恰好一个对应题号、唯一已知标签、无夹带非空自定义的回答。
 * - buildRecord 只取选中一份组装不可变记录；checksum 覆盖范围（workspaceId+canonicalDirDigest）、
 *   来源（sessionId/draftId/revision/reviewCallId/previewCallId）、正文（textSha256）、
 *   标题与选择（bookId/trialLine/consentVersion）。
 * - verifyRecord 重算 textSha256 与 checksum，核对工作区与规范目录；不符、损坏或
 *   同路径新身份 → trial_progress_stale。
 * - guardShared 同一动作身份并发重入共享首个结果（成功或失败），不重复执行、不重复问；
 *   release 撤销后不再出新候选，也不从历史复建。
 */

import {
  TRIAL_ERROR_DECLINED,
  TRIAL_ERROR_STALE,
  TRIAL_LINE,
  TRIAL_QUESTION_PICK,
  TRIAL_RECORD_VERSION,
  TRIAL_REVISION_PATTERN,
} from './trial-progress-contract.js';
import type {
  TrialProgressObserver,
  TrialActionIdentity,
  TrialAnswer,
  TrialBookRecord,
  TrialCandidate,
  TrialProgressFailure,
  TrialRecordBinding,
  TrialResumePayload,
  TrialReviewPassEvent,
  TrialPreviewEvent,
  TrialScopeIdentity,
  TrialSelection,
  TrialSelectionPorts,
} from './trial-progress-contract.js';

/** 保留有限候选：与首章暂存同口径的稿数上限，超出按最早审核先后淘汰最旧稿。 */
const MAX_DRAFT_ENTRIES = 24;
/** 同一稿可辨认展示卡的上限；超出淘汰最早一张，保留最近展示。 */
const MAX_CARDS_PER_DRAFT = 8;
/** 短摘窗口：差异前回溯与总长度（JS 单元）。 */
const EXCERPT_BACK = 6;
const EXCERPT_UNITS = 48;
/** 摘要载荷版本，避免与其他摘要串义。 */
const DIR_PAYLOAD_VERSION = 'writing-trial-progress-dir-v1';
const RECORD_PAYLOAD_VERSION = 'writing-trial-progress-record-v1';

interface AcceptedIdentity {
  readonly sessionId: string;
  readonly callId: string;
  readonly scope: TrialScopeIdentity;
  readonly draftId: string;
  readonly revision: string;
}

interface ReviewCredential {
  readonly callId: string;
  readonly revision: string;
  readonly at: number;
  readonly seq: number;
}

interface PreviewCard {
  readonly previewCallId: string;
  readonly reviewCallId: string;
  readonly chapterTitle: string;
  readonly text: string;
  readonly revision: string;
  readonly at: number;
  readonly seq: number;
}

interface DraftEntry {
  readonly scope: TrialScopeIdentity;
  readonly sessionId: string;
  readonly draftId: string;
  review: ReviewCredential;
  readonly cards: PreviewCard[];
}

interface GuardEntry {
  readonly sessionId: string;
  readonly promise: Promise<unknown>;
}

/** 组装候选的中间形态：label 需要在整批统计后落定。 */
interface PendingCandidate {
  readonly candidateKey: string;
  readonly sessionId: string;
  readonly scope: TrialScopeIdentity;
  readonly draftId: string;
  readonly revision: string;
  readonly chapterTitle: string;
  readonly text: string;
  readonly reviewCallId: string;
  readonly previewCallId: string;
  readonly reviewedAt: number;
  readonly previewedAt: number;
  readonly excerpt: string;
  label: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && TRIAL_REVISION_PATTERN.test(value);
}

/** 作用域身份：key 含会话与工作区身份，不能只按目录字符串认。 */
function acceptScope(value: unknown): TrialScopeIdentity | undefined {
  if (!isPlainRecord(value)) return undefined;
  const key = value.key;
  const projectDir = value.projectDir;
  const projectIdentity = value.projectIdentity;
  if (!isNonEmptyString(key) || !isNonEmptyString(projectDir) || !isNonEmptyString(projectIdentity)) {
    return undefined;
  }
  return { key, projectDir, projectIdentity };
}

/** 只认真实动作身份；字段缺失、类型不符或 revision 不是 sha256 摘要都不产生凭据。 */
function acceptIdentity(event: TrialActionIdentity): AcceptedIdentity | undefined {
  if (!isPlainRecord(event)) return undefined;
  const scope = acceptScope(event.scope);
  if (scope === undefined) return undefined;
  const sessionId = event.sessionId;
  const callId = event.callId;
  const draftId = event.draftId;
  const revision = event.revision;
  if (!isNonEmptyString(sessionId) || !isNonEmptyString(callId)
    || !isNonEmptyString(draftId) || !isRevision(revision)) {
    return undefined;
  }
  return { sessionId, callId, scope, draftId, revision };
}

/** 首个差异位置；完全一致且等长返回 undefined，只差长度返回公共前缀长度。 */
function firstDifference(base: string, text: string): number | undefined {
  const shared = Math.min(base.length, text.length);
  for (let index = 0; index < shared; index += 1) {
    if (base[index] !== text[index]) return index;
  }
  return base.length === text.length ? undefined : shared;
}

/** 首个差异附近的原文短摘：折叠换行与连续空白，不夹带全文。 */
function excerptNear(text: string, diff: number | undefined): string {
  const start = diff === undefined ? 0 : Math.max(0, diff - EXCERPT_BACK);
  const end = Math.min(text.length, start + EXCERPT_UNITS);
  let piece = text.slice(start, end).replace(/[\r\n\t]+/gu, ' ').replace(/ {2,}/gu, ' ').trim();
  if (piece.length > EXCERPT_UNITS) piece = `${piece.slice(0, EXCERPT_UNITS)}…`;
  return piece;
}

/** An effective blocked review withdraws this draft, not the rest of the session. */
export interface OpeningProgressObserver extends TrialProgressObserver {
  readonly noteReviewBlocked: (scope: TrialScopeIdentity, draftId: string) => void;
}

export const createTrialSelection = (ports: TrialSelectionPorts): TrialSelection & OpeningProgressObserver => {
  const entries = new Map<string, DraftEntry>();
  const guards = new Map<string, GuardEntry>();
  const releasedSessions = new Set<string>();
  let releasedAll = false;
  let sequence = 0;

  const entryKey = (scopeKey: string, draftId: string): string => JSON.stringify([scopeKey, draftId]);
  const candidateKeyOf = (entry: DraftEntry, card: PreviewCard): string =>
    JSON.stringify([entry.scope.key, entry.draftId, card.revision, card.previewCallId]);
  const guardKeyOf = (identity: TrialActionIdentity): string => {
    const scope = identity.scope;
    const scopeKey = isPlainRecord(scope) && typeof scope.key === 'string' ? scope.key : '';
    return JSON.stringify(['trial', identity.sessionId, identity.callId, scopeKey, identity.draftId, identity.revision]);
  };

  const noteReviewPass = (event: TrialReviewPassEvent): void => {
    const identity = acceptIdentity(event);
    if (identity === undefined || event.kind !== 'review' || event.verdict !== 'pass') return;
    if (releasedAll || releasedSessions.has(identity.sessionId)) return;
    const key = entryKey(identity.scope.key, identity.draftId);
    const existing = entries.get(key);
    if (existing !== undefined && existing.review.callId === identity.callId
      && existing.review.revision === identity.revision) return;
    sequence += 1;
    const entry: DraftEntry = {
      scope: identity.scope,
      sessionId: identity.sessionId,
      draftId: identity.draftId,
      review: { callId: identity.callId, revision: identity.revision, at: ports.now(), seq: sequence },
      cards: [],
    };
    if (existing === undefined && entries.size >= MAX_DRAFT_ENTRIES) {
      let oldestKey: string | undefined;
      let oldestSeq = Number.POSITIVE_INFINITY;
      for (const [candidateKey, candidate] of entries) {
        if (candidate.review.seq < oldestSeq) {
          oldestSeq = candidate.review.seq;
          oldestKey = candidateKey;
        }
      }
      if (oldestKey !== undefined) entries.delete(oldestKey);
    }
    entries.set(key, entry);
  };

  const notePreview = (event: TrialPreviewEvent): void => {
    const identity = acceptIdentity(event);
    if (identity === undefined || event.kind !== 'preview') return;
    const chapterTitle = event.chapterTitle;
    const text = event.text;
    if (!isNonEmptyString(chapterTitle) || typeof text !== 'string') return;
    if (releasedAll || releasedSessions.has(identity.sessionId)) return;
    if (ports.sha256(text) !== identity.revision) return;
    const key = entryKey(identity.scope.key, identity.draftId);
    const entry = entries.get(key);
    if (entry === undefined || entry.sessionId !== identity.sessionId) return;
    if (entry.review.revision !== identity.revision) return;
    if (entry.cards.some(card => card.previewCallId === identity.callId)) return;
    sequence += 1;
    if (entry.cards.length >= MAX_CARDS_PER_DRAFT) entry.cards.shift();
    entry.cards.push({
      previewCallId: identity.callId,
      reviewCallId: entry.review.callId,
      chapterTitle,
      text,
      revision: identity.revision,
      at: ports.now(),
      seq: sequence,
    });
  };

  const candidates = (scope: TrialScopeIdentity): readonly TrialCandidate[] => {
    const accepted = acceptScope(scope);
    if (accepted === undefined || releasedAll) return [];
    const rows: { readonly entry: DraftEntry; readonly card: PreviewCard }[] =
      [...entries.values()].flatMap(entry => {
        if (entry.scope.key !== accepted.key || releasedSessions.has(entry.sessionId)) return [];
        return entry.cards.map(card => ({ entry, card }));
      });
    rows.sort((left, right) => left.card.seq - right.card.seq);
    // Compare both sides of the first real difference, even for the oldest card.
    const baselineText = rows[0]?.card.text;
    const alternative = rows.find(row => row.card.text !== baselineText)?.card.text;
    const pending: PendingCandidate[] = rows.map(({ entry, card }) => {
      const peer = card.text === baselineText ? alternative : baselineText;
      const diff = peer === undefined ? undefined : firstDifference(peer, card.text);
      return {
        candidateKey: candidateKeyOf(entry, card),
        sessionId: entry.sessionId,
        scope: { key: entry.scope.key, projectDir: entry.scope.projectDir, projectIdentity: entry.scope.projectIdentity },
        draftId: entry.draftId,
        revision: card.revision,
        chapterTitle: card.chapterTitle,
        text: card.text,
        reviewCallId: card.reviewCallId,
        previewCallId: card.previewCallId,
        reviewedAt: entry.review.at,
        previewedAt: card.at,
        excerpt: excerptNear(card.text, diff),
        label: '',
      };
    });
    // Keep the discriminating excerpt in the clickable option as well as its detail.
    for (let index = 0; index < pending.length; index += 1) {
      const item = pending[index];
      if (item === undefined) continue;
      const same = pending.some(other => other !== item && other.text === item.text);
      const tail = same ? `·尾${item.previewCallId.slice(-6)}` : '';
      const title = [...item.chapterTitle.replace(/\s+/gu, ' ')].slice(0, 24).join('');
      item.label = `第${index + 1}份${tail} ${title} · “${item.excerpt}”`;
    }
    return pending.map(item => ({ ...item }));
  };

  const declined = (): TrialProgressFailure => ({
    ok: false,
    code: TRIAL_ERROR_DECLINED,
    message: '没有唯一对应的试读进度选择，请重新确认后选择',
  });

  const pickChoice = (
    candidateList: readonly TrialCandidate[],
    answer: TrialAnswer,
  ): TrialCandidate | TrialProgressFailure => {
    if (!isPlainRecord(answer) || answer.id !== TRIAL_QUESTION_PICK) return declined();
    const selected = answer.selected;
    if (!Array.isArray(selected) || selected.length !== 1) return declined();
    const custom = answer.custom;
    if (custom !== undefined && custom !== null && custom !== '') return declined();
    const label = selected[0];
    if (!isNonEmptyString(label)) return declined();
    if (!Array.isArray(candidateList)) return declined();
    const matches = candidateList.filter(
      item => item !== null && typeof item === 'object' && item.label === label,
    );
    if (matches.length !== 1) return declined();
    const match = matches[0];
    if (match === undefined) return declined();
    return match;
  };

  /** 规范目录绑定摘要：只含真实工作区 ID 与规范项目身份，不含原文与内部标识。 */
  const dirDigest = (workspaceId: string, projectIdentity: string): string =>
    ports.sha256(JSON.stringify({ v: DIR_PAYLOAD_VERSION, workspaceId, projectIdentity }));

  interface ChecksumFields {
    readonly workspaceId: string;
    readonly canonicalDirDigest: string;
    readonly sessionId: string;
    readonly draftId: string;
    readonly revision: string;
    readonly reviewCallId: string;
    readonly previewCallId: string;
    readonly textSha256: string;
    readonly chapterTitle: string;
    readonly bookId: string;
    readonly trialLine: string;
    readonly consentVersion: number;
    readonly grantedAtIso: string;
    readonly previewedAt: number;
    readonly revisionCount: number;
  }

  /** Preserve the generation and the actual grant, not just the selected text. */
  const checksumPayload = (fields: ChecksumFields): string => JSON.stringify({
    v: RECORD_PAYLOAD_VERSION,
    workspaceId: fields.workspaceId,
    canonicalDirDigest: fields.canonicalDirDigest,
    sessionId: fields.sessionId,
    draftId: fields.draftId,
    revision: fields.revision,
    reviewCallId: fields.reviewCallId,
    previewCallId: fields.previewCallId,
    textSha256: fields.textSha256,
    chapterTitle: fields.chapterTitle,
    bookId: fields.bookId,
    trialLine: fields.trialLine,
    consentVersion: fields.consentVersion,
    grantedAtIso: fields.grantedAtIso,
    previewedAt: fields.previewedAt,
    revisionCount: fields.revisionCount,
  });

  const buildRecord = (
    candidate: TrialCandidate,
    binding: TrialRecordBinding,
    bookId: string,
    grantedAtIso: string,
    revisionCount: number,
  ): TrialBookRecord => {
    const textSha256 = ports.sha256(candidate.text);
    const workspaceId = binding.workspaceId;
    const canonicalDirDigest = binding.canonicalDirDigest;
    const trialLine = binding.trialLine;
    const consentVersion = binding.consentVersion;
    const checksum = ports.sha256(checksumPayload({
      workspaceId,
      canonicalDirDigest,
      sessionId: candidate.sessionId,
      draftId: candidate.draftId,
      revision: candidate.revision,
      reviewCallId: candidate.reviewCallId,
      previewCallId: candidate.previewCallId,
      textSha256,
      chapterTitle: candidate.chapterTitle,
      bookId,
      trialLine,
      consentVersion,
      grantedAtIso,
      previewedAt: candidate.previewedAt,
      revisionCount,
    }));
    const record: TrialBookRecord = {
      recordVersion: TRIAL_RECORD_VERSION,
      bookId,
      workspaceId,
      canonicalDirDigest,
      trialLine,
      consentVersion,
      grantedAtIso,
      selected: Object.freeze({
        sessionId: candidate.sessionId,
        draftId: candidate.draftId,
        revision: candidate.revision,
        chapterTitle: candidate.chapterTitle,
        text: candidate.text,
        reviewCallId: candidate.reviewCallId,
        previewCallId: candidate.previewCallId,
        previewedAt: candidate.previewedAt,
      }),
      textSha256,
      revisionCount,
      checksum,
    };
    return Object.freeze(record);
  };

  const verifyRecord = (
    record: TrialBookRecord,
    binding: TrialRecordBinding,
  ): TrialResumePayload | TrialProgressFailure => {
    const stale = (): TrialProgressFailure => ({
      ok: false,
      code: TRIAL_ERROR_STALE,
      message: '试读进度记录与当前工作区不一致或已损坏，请重新选择',
    });
    if (!isPlainRecord(record) || !isPlainRecord(binding)) return stale();
    if (record.recordVersion !== TRIAL_RECORD_VERSION) return stale();
    if (record.workspaceId !== binding.workspaceId) return stale();
    if (record.canonicalDirDigest !== binding.canonicalDirDigest) return stale();
    if (record.trialLine !== TRIAL_LINE || binding.trialLine !== TRIAL_LINE) return stale();
    if (record.consentVersion !== binding.consentVersion
      || !Number.isSafeInteger(binding.consentVersion) || binding.consentVersion < 1) return stale();
    if (!isNonEmptyString(record.bookId) || !isNonEmptyString(record.grantedAtIso)
      || typeof record.revisionCount !== 'number' || !Number.isSafeInteger(record.revisionCount)
      || record.revisionCount < 0) return stale();
    const selected = record.selected;
    if (!isPlainRecord(selected)) return stale();
    const sessionId = selected.sessionId;
    const draftId = selected.draftId;
    const revision = selected.revision;
    const chapterTitle = selected.chapterTitle;
    const text = selected.text;
    const reviewCallId = selected.reviewCallId;
    const previewCallId = selected.previewCallId;
    if (!isNonEmptyString(sessionId) || !isNonEmptyString(draftId) || !isRevision(revision)
      || !isNonEmptyString(chapterTitle) || typeof text !== 'string'
      || !isNonEmptyString(reviewCallId) || !isNonEmptyString(previewCallId)) return stale();
    if (typeof selected.previewedAt !== 'number' || !Number.isFinite(selected.previewedAt)) return stale();
    const textSha256 = ports.sha256(text);
    if (record.textSha256 !== textSha256 || revision !== textSha256) return stale();
    const expected = ports.sha256(checksumPayload({
      workspaceId: record.workspaceId,
      canonicalDirDigest: record.canonicalDirDigest,
      sessionId,
      draftId,
      revision,
      reviewCallId,
      previewCallId,
      textSha256,
      chapterTitle,
      bookId: record.bookId,
      trialLine: record.trialLine,
      consentVersion: record.consentVersion,
      grantedAtIso: record.grantedAtIso,
      previewedAt: selected.previewedAt,
      revisionCount: record.revisionCount,
    }));
    if (expected !== record.checksum || !isRevision(expected)) return stale();
    return { chapterTitle, text, revision };
  };

  const guardShared = <T>(identity: TrialActionIdentity, run: () => Promise<T>): Promise<T> => {
    const key = guardKeyOf(identity);
    const existing = guards.get(key);
    if (existing !== undefined) return existing.promise as Promise<T>;
    const promise = (async (): Promise<T> => run())();
    guards.set(key, { sessionId: identity.sessionId, promise });
    return promise;
  };

  const release = (sessionId?: string): void => {
    if (sessionId === undefined) {
      releasedAll = true;
      entries.clear();
      guards.clear();
      return;
    }
    if (!isNonEmptyString(sessionId)) return;
    releasedSessions.add(sessionId);
    for (const [key, entry] of entries) if (entry.sessionId === sessionId) entries.delete(key);
    for (const [key, guard] of guards) if (guard.sessionId === sessionId) guards.delete(key);
  };

  return {
    noteReviewPass,
    noteReviewBlocked: (scope, draftId) => { entries.delete(entryKey(scope.key, draftId)); },
    notePreview,
    candidates,
    pickChoice,
    dirDigest,
    buildRecord,
    verifyRecord,
    guardShared,
    release,
  };
};
