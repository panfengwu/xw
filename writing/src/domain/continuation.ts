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

import type { ChapterRecord, ProjectIndex } from './project.js';
import { chaptersOfBranch, tipOfBranch } from './project.js';

/** 采用确认问题的固定选项标签；宿主适配器与领域规则共用这一常量，避免两份文案漂移。 */
export const ADOPT_APPROVE_LABEL = '采用该版';
/** 取消选项标签。 */
export const ADOPT_DECLINE_LABEL = '取消';
/** 试读来源选择问题的取消标签。 */
export const TRIAL_PREVIEW_CANCEL_LABEL = '取消';

/** stage 只读试读投影上限：按 JS 字符串 length 计，必须与投影解析、预览写入和来源核验一致。 */
export const STAGE_TRIAL_PREVIEW_TEXT_MAX = 128_000;

/** 判断一张正文能否由 stage 只读试读通道完整展示；普通模式不走这个资格判断。 */
export function isStageTrialPreviewText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= STAGE_TRIAL_PREVIEW_TEXT_MAX;
}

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
export type PredecessorDecision =
  | { readonly status: 'selected'; readonly candidate: PredecessorCandidate }
  | { readonly status: 'needs_author_choice'; readonly candidates: readonly PredecessorCandidate[] }
  | {
    readonly status: 'not_found';
    readonly code: 'branch_not_found' | 'chapter_not_found' | 'no_chapters';
    readonly message: string;
  }
  | {
    readonly status: 'invalid_request';
    readonly code: 'chapter_branch_conflict';
    readonly message: string;
  };

function candidateOf(index: ProjectIndex, chapter: ChapterRecord): PredecessorCandidate {
  const branch = index.branches.find(item => item.id === chapter.branchId);
  return {
    branchId: chapter.branchId,
    branchTitle: branch?.title ?? chapter.branchId,
    chapterId: chapter.id,
    chapterTitle: chapter.title,
    order: chapter.order,
    revisionId: chapter.revisionId,
    file: chapter.file,
  };
}

/**
 * 解析作者要从哪一章接。唯一接点直接选定；多个支线接点必须交给作者选，不代选。
 * @param index 作品索引。
 * @param request 作者指定的支线或章节（可省略）。
 * @returns 选定、需要作者选择或找不到。
 */
export function resolvePredecessor(index: ProjectIndex, request: PredecessorRequest): PredecessorDecision {
  if (request.chapterId !== undefined) {
    const chapter = index.chapters.find(item => item.id === request.chapterId);
    if (chapter === undefined) {
      return { status: 'not_found', code: 'chapter_not_found', message: `作品里没有章节 ${JSON.stringify(request.chapterId)}` };
    }
    if (request.branchId !== undefined && request.branchId !== chapter.branchId) {
      return {
        status: 'invalid_request',
        code: 'chapter_branch_conflict',
        message: `章节 ${chapter.id} 属于支线 ${chapter.branchId}，与指定的支线 ${request.branchId} 不一致`,
      };
    }
    return { status: 'selected', candidate: candidateOf(index, chapter) };
  }

  if (request.branchId !== undefined) {
    const branch = index.branches.find(item => item.id === request.branchId);
    if (branch === undefined) {
      return { status: 'not_found', code: 'branch_not_found', message: `作品里没有支线 ${JSON.stringify(request.branchId)}` };
    }
    const tip = tipOfBranch(index, branch.id);
    if (tip === undefined) {
      return { status: 'not_found', code: 'no_chapters', message: `支线《${branch.title}》还没有登记任何章节` };
    }
    return { status: 'selected', candidate: candidateOf(index, tip) };
  }

  const tips: PredecessorCandidate[] = [];
  for (const branch of index.branches) {
    const tip = tipOfBranch(index, branch.id);
    if (tip !== undefined) tips.push(candidateOf(index, tip));
  }
  tips.sort((left, right) => (left.order === right.order
    ? left.chapterTitle.localeCompare(right.chapterTitle)
    : right.order - left.order));
  if (tips.length === 0) {
    return { status: 'not_found', code: 'no_chapters', message: '作品还没有登记任何章节' };
  }
  if (tips.length === 1) {
    const only = tips[0];
    /* v8 ignore next -- length 1 guarantees an element */
    if (only === undefined) return { status: 'not_found', code: 'no_chapters', message: '作品还没有登记任何章节' };
    return { status: 'selected', candidate: only };
  }
  return { status: 'needs_author_choice', candidates: tips };
}

/**
 * 从作者给出的支线选择结果中确认候选。只接受插件自己提供的候选 id。
 * @param candidates 已提供给作者的候选。
 * @param chapterId 作者选中的章节 id。
 * @returns 匹配到的候选，或 `undefined`。
 */
export function pickCandidate(
  candidates: readonly PredecessorCandidate[],
  chapterId: string,
): PredecessorCandidate | undefined {
  return candidates.find(candidate => candidate.chapterId === chapterId);
}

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
export type PredecessorBindingCheck =
  | { readonly ok: true }
  | {
    readonly ok: false;
    readonly code:
      | 'project_changed'
      | 'branch_missing'
      | 'chapter_missing'
      | 'revision_changed'
      | 'branch_advanced'
      | 'file_missing'
      | 'file_changed';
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
export function checkPredecessorBinding(
  index: ProjectIndex,
  continuation: ContinuationRecord,
  currentFileSha256: string | null,
): PredecessorBindingCheck {
  if (index.projectId !== continuation.projectId) {
    return { ok: false, code: 'project_changed', message: '作品索引已换成另一部作品，当前任务不能继续' };
  }
  const branch = index.branches.find(item => item.id === continuation.branchId);
  if (branch === undefined) {
    return { ok: false, code: 'branch_missing', message: `支线 ${continuation.branchId} 已不在作品索引里` };
  }
  const chapter = index.chapters.find(item => item.id === continuation.predecessor.chapterId);
  if (chapter === undefined) {
    return { ok: false, code: 'chapter_missing', message: '当初选定的前章已不在作品索引里' };
  }
  if (chapter.revisionId !== continuation.predecessor.revisionId) {
    return {
      ok: false,
      code: 'revision_changed',
      message: '当初选定的前章已被替换成别的版本，不能把新稿接在旧判断上',
    };
  }
  if (chapter.file !== continuation.predecessor.file) {
    return { ok: false, code: 'project_changed', message: '前章的正文文件位置已改变，需要作者重新确认' };
  }
  const tip = tipOfBranch(index, branch.id);
  if (tip === undefined || tip.id !== continuation.predecessor.chapterId) {
    return {
      ok: false,
      code: 'branch_advanced',
      message: `支线《${branch.title}》的接点已变成《${tip?.title ?? '未知章节'}》，原任务不能静默改接`,
    };
  }
  if (currentFileSha256 === null) {
    return { ok: false, code: 'file_missing', message: '前章正文文件已不存在' };
  }
  if (currentFileSha256 !== continuation.predecessor.textSha256) {
    return { ok: false, code: 'file_changed', message: '前章正文文件内容已被改动，需要重新确认' };
  }
  return { ok: true };
}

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
export function normalizeDraftText(text: string): { ok: true; text: string } | { ok: false; code: 'empty_text'; message: string } {
  const normalized = text.replace(/\r\n?/gu, '\n');
  if (normalized.trim().length === 0) {
    return { ok: false, code: 'empty_text', message: '草稿正文为空，不能冻结版本' };
  }
  return { ok: true, text: normalized };
}

/**
 * 下一个草稿版本号。
 * @param drafts 已有草稿（任意顺序）。
 * @returns 最大版本号 + 1。
 */
export function nextDraftVersion(drafts: readonly DraftRecord[]): number {
  let version = 0;
  for (const draft of drafts) version = Math.max(version, draft.version);
  return version + 1;
}

/**
 * 当前草稿：版本号最大的那一份。
 * @param drafts 草稿列表。
 * @returns 当前草稿，或 `undefined`。
 */
export function currentDraft(drafts: readonly DraftRecord[]): DraftRecord | undefined {
  let current: DraftRecord | undefined;
  for (const draft of drafts) {
    if (current === undefined || draft.version > current.version) current = draft;
  }
  return current;
}

/** 判断某版本是否仍是当前版本。 */
export type DraftSelection =
  | { readonly ok: true; readonly draft: DraftRecord }
  | { readonly ok: false; readonly code: 'draft_not_found' | 'draft_not_current'; readonly message: string };

/**
 * 按 id 选中“当前版本”的草稿；旧版本不能审、不能展示、不能采用。
 * @param drafts 草稿列表。
 * @param draftId 模型指定的草稿 id。
 * @returns 选中的当前草稿或失败原因。
 */
export function selectCurrentDraft(drafts: readonly DraftRecord[], draftId: string): DraftSelection {
  const draft = drafts.find(item => item.draftId === draftId);
  if (draft === undefined) {
    return { ok: false, code: 'draft_not_found', message: `没有草稿 ${JSON.stringify(draftId)}` };
  }
  const current = currentDraft(drafts);
  if (current === undefined || current.draftId !== draft.draftId) {
    return {
      ok: false,
      code: 'draft_not_current',
      message: `草稿 ${draftId} 不是当前版本（当前是 ${current?.draftId ?? '无'}），改稿后必须重新审核`,
    };
  }
  return { ok: true, draft };
}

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
export type ReviewValidation =
  | {
    readonly ok: true;
    readonly verdict: 'pass' | 'blocked';
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    readonly trialInflight?: TrialInflightMark;
  }
  | {
    readonly ok: false;
    readonly code:
      | 'empty_summary'
      | 'verdict_mismatch'
      | 'quote_not_found'
      | 'invalid_finding'
      | 'trial_inflight_invalid'
      | 'trial_inflight_too_long'
      | 'trial_inflight_not_found'
      | 'trial_inflight_ambiguous';
    readonly message: string;
  };

/** 试读在途原文引文上限（JS UTF-16 单元）。 */
export const TRIAL_INFLIGHT_MAX_LENGTH = 160;

/** 试读在途原文输入解析结果：未标注、有效标注或可重试的拒绝。 */
export type TrialInflightParse =
  | { readonly kind: 'unmarked' }
  | { readonly kind: 'marked'; readonly mark: TrialInflightMark }
  | {
    readonly kind: 'invalid';
    readonly code: 'trial_inflight_invalid' | 'trial_inflight_too_long' | 'trial_inflight_not_found' | 'trial_inflight_ambiguous';
    readonly message: string;
  };

/** 只规范换行（CRLF/CR→LF），不 trim、不改标点，用于试读在途原文匹配。 */
export function normalizeTrialInflightText(text: string): string {
  return text.replace(/\r\n?/gu, '\n');
}

/** 在规范化正文中查引文：唯一、缺失或重复（重叠也计重复，不默认第一处）。 */
function findTrialInflightOccurrence(body: string, quote: string): 'missing' | 'ambiguous' | { readonly index: number } {
  let first = -1;
  let count = 0;
  let from = 0;
  while (from <= body.length - quote.length) {
    const index = body.indexOf(quote, from);
    if (index < 0) break;
    count += 1;
    if (count === 1) first = index;
    if (count > 1) return 'ambiguous';
    from = index + 1;
  }
  return count === 0 ? 'missing' : { index: first };
}

/**
 * 校验主笔提交的 trialInflight：缺省、undefined、精确空串按未标注；其余按固定口径检查。
 * 不 trim 后匹配；失败消息不回显引文、路径或栈。
 */
export function parseTrialInflightInput(draftText: string, value: unknown): TrialInflightParse {
  if (value === undefined || value === '') return { kind: 'unmarked' };
  if (typeof value !== 'string') {
    return {
      kind: 'invalid',
      code: 'trial_inflight_invalid',
      message: 'trialInflight 只能是一段连续原文的非空白字符串；不接受数组、对象、偏移、备注、哈希或确认字段，可省略（本次未写审核）。',
    };
  }
  const quote = normalizeTrialInflightText(value);
  if (quote.trim().length === 0) {
    return {
      kind: 'invalid',
      code: 'trial_inflight_invalid',
      message: 'trialInflight 不能是空白字符串；请给出一段非空连续原文，或省略不标注（本次未写审核）。',
    };
  }
  if (quote.length > TRIAL_INFLIGHT_MAX_LENGTH) {
    return {
      kind: 'invalid',
      code: 'trial_inflight_too_long',
      message: 'trialInflight 引文最长 160 个 JS UTF-16 单元；请缩短为唯一的一段连续原文，或省略不标注（本次未写审核）。',
    };
  }
  const found = findTrialInflightOccurrence(normalizeTrialInflightText(draftText), quote);
  if (found === 'missing') {
    return {
      kind: 'invalid',
      code: 'trial_inflight_not_found',
      message: 'trialInflight 引文没有原样出现在该版冻结正文中；请核对后扩大引文（换成更长的连续原文）或省略不标注（本次未写审核）。',
    };
  }
  if (found === 'ambiguous') {
    return {
      kind: 'invalid',
      code: 'trial_inflight_ambiguous',
      message: 'trialInflight 引文在该版冻结正文中出现不止一次（重叠也计重复）；请扩大引文到唯一的一段连续原文，或省略不标注（本次未写审核）。',
    };
  }
  return { kind: 'marked', mark: { quote, offset: found.index } };
}

function storedTrialInflightInvalid(
  code: 'trial_inflight_invalid' | 'trial_inflight_too_long' | 'trial_inflight_not_found' | 'trial_inflight_ambiguous',
  message: string,
): TrialInflightParse {
  return { kind: 'invalid', code, message };
}

/**
 * 严格校验已保存审核上的 trialInflight：形状精确（仅 quote/offset）、类型正确、范围、唯一原文与偏移一致。
 * 旧审核无该字段按未标注；任何损坏都不当作旧版放过。
 */
export function parseStoredTrialInflight(draftText: string, value: unknown): TrialInflightParse {
  if (value === undefined) return { kind: 'unmarked' };
  const record = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
  if (record === undefined) {
    return storedTrialInflightInvalid('trial_inflight_invalid', '试读卡的审核标注结构或偏移无效；未把它当作旧版放过，未显示内容（未改接）。');
  }
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== 'offset' || keys[1] !== 'quote') {
    return storedTrialInflightInvalid('trial_inflight_invalid', '试读卡的审核标注结构或偏移无效；未把它当作旧版放过，未显示内容（未改接）。');
  }
  const quoteRaw = record.quote;
  const offsetRaw = record.offset;
  if (typeof quoteRaw !== 'string' || typeof offsetRaw !== 'number' || !Number.isSafeInteger(offsetRaw) || offsetRaw < 0) {
    return storedTrialInflightInvalid('trial_inflight_invalid', '试读卡的审核标注结构或偏移无效；未把它当作旧版放过，未显示内容（未改接）。');
  }
  const quote = normalizeTrialInflightText(quoteRaw);
  if (quote.trim().length === 0) {
    return storedTrialInflightInvalid('trial_inflight_invalid', '试读卡的审核标注为空白原文；未把它当作旧版放过，未显示内容（未改接）。');
  }
  if (quote.length > TRIAL_INFLIGHT_MAX_LENGTH) {
    return storedTrialInflightInvalid('trial_inflight_too_long', '试读卡的审核标注超过 160 个 JS UTF-16 单元；未把它当作旧版放过，未显示内容（未改接）。');
  }
  const found = findTrialInflightOccurrence(normalizeTrialInflightText(draftText), quote);
  if (found === 'missing') {
    return storedTrialInflightInvalid('trial_inflight_not_found', '试读卡的审核标注原文不在该版冻结正文中；未把它当作旧版放过，未显示内容（未改接）。');
  }
  if (found === 'ambiguous') {
    return storedTrialInflightInvalid('trial_inflight_ambiguous', '试读卡的审核标注原文在该版冻结正文中不唯一；未把它当作旧版放过，未显示内容（未改接）。');
  }
  if (found.index !== offsetRaw) {
    return storedTrialInflightInvalid('trial_inflight_invalid', '试读卡的审核标注偏移与原句唯一位置不一致；未把它当作旧版放过，未显示内容（未改接）。');
  }
  return { kind: 'marked', mark: { quote, offset: found.index } };
}

/** 试读回执校验值的固定输入（UTF-8）：版本、版本号与选中标注。 */
export function trialInflightSha256Payload(versionId: string, mark: TrialInflightMark | undefined): string {
  return JSON.stringify(['trial-inflight-v1', versionId, mark === undefined ? null : [mark.offset, mark.quote]]);
}

/** 两份试读在途原文标注是否完全相同（undefined 仅与 undefined 相同）。 */
export function sameTrialInflightMark(left: TrialInflightMark | undefined, right: TrialInflightMark | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.quote === right.quote && left.offset === right.offset;
}

/**
 * 校验审核内容：说明非空、结论与阻断项一致、每条引用都原样出现在该版正文里。
 * 程序只核对版本、原句和一致性，不评价审美。
 * @param draft 被审的当前草稿。
 * @param request 模型给出的审核。
 * @returns 规范化审核内容或失败原因。
 */
export function validateReview(draft: DraftRecord, request: ReviewRequest): ReviewValidation {
  const summary = request.summary.trim();
  if (summary.length === 0) return { ok: false, code: 'empty_summary', message: '审核需要一段说明' };
  const findings: ReviewFinding[] = [];
  let blocking = 0;
  for (const finding of request.findings) {
    if (finding.severity !== 'blocking' && finding.severity !== 'advisory') {
      return { ok: false, code: 'invalid_finding', message: '审核问题的 severity 只能是 blocking 或 advisory' };
    }
    const note = finding.note.trim();
    const rawQuote = finding.quote.replace(/\r\n?/gu, '\n');
    const quote = rawQuote.trim();
    if (quote.length === 0 || note.length === 0) {
      return { ok: false, code: 'invalid_finding', message: '每条审核问题都必须同时给出原文引用和说明' };
    }
    if (!draft.text.includes(rawQuote) && !draft.text.includes(quote)) {
      return {
        ok: false,
        code: 'quote_not_found',
        message: `审核引用没有原样出现在草稿 ${draft.draftId} 里：${JSON.stringify(quote.slice(0, 40))}`,
      };
    }
    if (finding.severity === 'blocking') blocking += 1;
    findings.push({ severity: finding.severity, quote, note });
  }
  if (request.verdict === 'pass' && blocking > 0) {
    return { ok: false, code: 'verdict_mismatch', message: '结论为通过时不能带阻断问题' };
  }
  if (request.verdict === 'blocked' && blocking === 0) {
    return { ok: false, code: 'verdict_mismatch', message: '结论为阻断时必须至少给出一条阻断问题' };
  }
  const inflight = parseTrialInflightInput(draft.text, request.trialInflight);
  if (inflight.kind === 'invalid') {
    return { ok: false, code: inflight.code, message: inflight.message };
  }
  return {
    ok: true,
    verdict: request.verdict,
    summary,
    findings,
    ...(inflight.kind === 'marked' ? { trialInflight: inflight.mark } : {}),
  };
}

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
export function stageTrialPreviewVersionId(identity: StageTrialPreviewSourceIdentity): string {
  return `stage-trial-v1:${JSON.stringify([
    identity.projectId,
    identity.projectDir,
    identity.branchId,
    identity.predecessor.chapterId,
    identity.predecessor.revisionId,
    identity.predecessor.order,
    identity.sourceContinuationId,
    identity.draftId,
    identity.draftTextSha256,
    identity.reviewId,
  ])}`;
}

/** 只读校验持久化试读来源元数据；任何字段、哈希或版本身份不符都返回 undefined。 */
export function parseStageTrialPreviewSource(raw: unknown): StageTrialPreviewSource | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  const predecessor = value.predecessor;
  if (typeof predecessor !== 'object' || predecessor === null || Array.isArray(predecessor)) return undefined;
  const pred = predecessor as Record<string, unknown>;
  const stringField = (key: string): string | undefined => {
    const item = value[key];
    return typeof item === 'string' && item.trim().length > 0 ? item : undefined;
  };
  const projectId = stringField('projectId');
  const projectDir = stringField('projectDir');
  const branchId = stringField('branchId');
  const sourceContinuationId = stringField('sourceContinuationId');
  const previewId = stringField('previewId');
  const draftId = stringField('draftId');
  const reviewId = stringField('reviewId');
  const versionId = stringField('versionId');
  const draftTextSha256 = stringField('draftTextSha256');
  const chapterId = typeof pred.chapterId === 'string' && pred.chapterId.trim().length > 0 ? pred.chapterId : undefined;
  const revisionId = typeof pred.revisionId === 'string' && pred.revisionId.trim().length > 0 ? pred.revisionId : undefined;
  const order = typeof pred.order === 'number' && Number.isSafeInteger(pred.order) && pred.order > 0 ? pred.order : undefined;
  if (value.kind !== 'stage-trial-preview' || value.version !== 1
    || projectId === undefined || projectDir === undefined || branchId === undefined
    || sourceContinuationId === undefined || previewId === undefined || draftId === undefined
    || reviewId === undefined || versionId === undefined || draftTextSha256 === undefined
    || !/^sha256:[0-9a-f]{64}$/u.test(draftTextSha256)
    || chapterId === undefined || revisionId === undefined || order === undefined) return undefined;
  const identity: StageTrialPreviewSourceIdentity = {
    projectId, projectDir, branchId,
    predecessor: { chapterId, revisionId, order },
    sourceContinuationId, draftId, draftTextSha256, reviewId,
  };
  if (versionId !== stageTrialPreviewVersionId(identity)) return undefined;
  return {
    kind: 'stage-trial-preview', version: 1, versionId,
    ...identity,
    previewId,
  };
}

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
export type VersionReadiness =
  | {
    readonly ok: true;
    readonly draft: DraftRecord;
    readonly review: ReviewRecord;
  }
  | {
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
export function checkSameVersionReview(
  drafts: readonly DraftRecord[],
  reviews: readonly ReviewRecord[],
  draftId: string,
): VersionReadiness {
  const selected = selectCurrentDraft(drafts, draftId);
  if (!selected.ok) return selected;
  const matching = reviews.filter(review =>
    review.draftId === selected.draft.draftId
    && review.draftTextSha256 === selected.draft.textSha256);
  if (matching.length === 0) {
    const older = reviews.some(review => review.draftId === selected.draft.draftId);
    if (older) {
      return { ok: false, code: 'review_stale', message: '这份审核对应的稿件内容已改变，必须重新审核当前版本' };
    }
    return { ok: false, code: 'review_missing', message: `草稿 ${draftId} 还没有审核过，不能展示或采用` };
  }
  const review = matching[matching.length - 1];
  /* v8 ignore next -- matching is non-empty */
  if (review === undefined) return { ok: false, code: 'review_missing', message: '没有审核记录' };
  return { ok: true, draft: selected.draft, review };
}

/**
 * 采用前的版本一致性检查（不含作者授权）：当前草稿、同版审核、审核未被阻断。
 * @param drafts 草稿列表。
 * @param reviews 审核列表。
 * @param draftId 指定草稿。
 * @returns 可用于采用的草稿与审核。
 */
export function checkAdoptionReadiness(
  drafts: readonly DraftRecord[],
  reviews: readonly ReviewRecord[],
  draftId: string,
): VersionReadiness {
  const ready = checkSameVersionReview(drafts, reviews, draftId);
  if (!ready.ok) return ready;
  if (ready.review.verdict !== 'pass' || ready.review.findings.some(finding => finding.severity === 'blocking')) {
    return { ok: false, code: 'review_blocked', message: '这份审核仍有阻断问题，不能正式采用' };
  }
  return ready;
}

/** 作者卡片点击证据的私有品牌：只有 Host 鉴权回调能构造，JSON/模型参数无法伪造。 */
const CARD_ACTION_BRAND: unique symbol = Symbol('dsh-writing/card-action-authorization');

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
export function createCardActionAuthorization(input: {
  readonly callId: string;
  readonly previewId: string;
}): CardActionAuthorization {
  return {
    callId: input.callId,
    previewId: input.previewId,
    phase: 'author_verified',
    via: 'host-authenticated-user-action',
    [CARD_ACTION_BRAND]: true,
  };
}

/** 判断对象是否由 {@link createCardActionAuthorization} 构造（拒绝普通 JSON 伪造）。 */
export function isCardActionAuthorization(value: unknown): value is CardActionAuthorization {
  return typeof value === 'object' && value !== null
    && (value as Record<PropertyKey, unknown>)[CARD_ACTION_BRAND] === true;
}

/** 作者问答渠道给出的采用授权（来自宿主的真实作者操作，不接受模型参数声明）。 */
export type AdoptionAuthorization =
  | {
    readonly kind: 'confirmed';
    readonly askedDraftId: string;
    readonly askedTextSha256: string;
    readonly question: {
      readonly questionId: string;
      readonly selected: readonly string[];
      readonly custom?: string;
    };
  }
  | {
    /** 作者在卡片上的真实点击（Host 鉴权用户动作）；绑定预览与当时看到的正文版本。 */
    readonly kind: 'action_card';
    readonly askedDraftId: string;
    readonly askedTextSha256: string;
    readonly callId: string;
    readonly previewId: string;
    readonly phase: 'author_verified';
    readonly via: 'host-authenticated-user-action';
  }
  | {
    readonly kind: 'declined';
    readonly reason: 'selected_decline' | 'custom_only' | 'aborted' | 'skipped';
    /** 作者随取消一起填写的自定义文字，必须原样带回给模型。 */
    readonly custom?: string;
  }
  | { readonly kind: 'unavailable'; readonly code: string; readonly message: string };

/** 授权检查结果。 */
export type AuthorAuthorizationCheck =
  | {
    readonly ok: true;
    readonly evidence: {
      readonly channel: 'author_question';
      readonly questionId: string;
      readonly selected: readonly string[];
    };
  }
  | {
    readonly ok: true;
    readonly evidence: {
      readonly channel: 'action_card';
      readonly callId: string;
      readonly previewId: string;
    };
  }
  | {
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
export function checkAuthorAuthorization(
  draft: DraftRecord,
  authorization: AdoptionAuthorization,
): AuthorAuthorizationCheck {
  if (authorization.kind === 'unavailable') {
    return {
      ok: false,
      code: 'authorization_unavailable',
      message: `无法取得作者确认：${authorization.message}`,
    };
  }
  if (authorization.kind === 'declined') {
    const custom = authorization.custom?.trim() ?? '';
    return {
      ok: false,
      code: 'authorization_declined',
      message: `作者这一次没有确认采用这一版${custom.length === 0 ? '' : `；作者留言：${custom}`}。这只是本次确认未通过，不会锁死当前版本：作者之后明确说“采用 / 可以 / 定稿”时，可以再次调用 writing_adopt 对同一版本重新发起确认；只有作者要求修改时才需要重新冻结草稿并重新审核。不要自行反复催促作者。`,
    };
  }
  if (authorization.kind === 'action_card') {
    if (authorization.phase !== 'author_verified' || authorization.via !== 'host-authenticated-user-action') {
      return { ok: false, code: 'authorization_unavailable', message: '卡片点击证据不是经过 Host 鉴权的作者动作，不能当成作者授权' };
    }
    if (authorization.askedDraftId !== draft.draftId || authorization.askedTextSha256 !== draft.textSha256) {
      return { ok: false, code: 'authorization_version_mismatch', message: '作者点击的不是这一版稿件，不能把授权挪到别的版本上' };
    }
    return {
      ok: true,
      evidence: {
        channel: 'action_card',
        callId: authorization.callId,
        previewId: authorization.previewId,
      },
    };
  }
  if (authorization.askedDraftId !== draft.draftId || authorization.askedTextSha256 !== draft.textSha256) {
    return {
      ok: false,
      code: 'authorization_version_mismatch',
      message: '作者确认的不是这一版稿件，不能把授权挪到别的版本上',
    };
  }
  if (!authorization.question.selected.includes(ADOPT_APPROVE_LABEL)) {
    return { ok: false, code: 'authorization_declined', message: '作者没有选择采用该版' };
  }
  return {
    ok: true,
    evidence: {
      channel: 'author_question',
      questionId: authorization.question.questionId,
      selected: authorization.question.selected,
    },
  };
}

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
  readonly authorization:
    | {
      readonly channel: 'author_question';
      readonly questionId: string;
      readonly selected: readonly string[];
    }
    | {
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
export function candidateLabel(candidate: PredecessorCandidate): string {
  return `${candidate.branchTitle} · 接《${candidate.chapterTitle}》（${candidate.revisionId.slice(0, 15)}…）`;
}
