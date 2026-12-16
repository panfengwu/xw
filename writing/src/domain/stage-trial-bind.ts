/**
 * 0.2.40：独立试读绑定文件的形状与解析。
 *
 * 这份文件不是普通 WorkRecord，也不是正式章节或采用记录；它只保存读者选定的一版
 * 冻结原文快照及其可重新核验的来源身份。旧版和普通续写不能把它当作 open 任务。
 */
import { parseStageTrialPreviewSource } from './continuation.js';
import type { FrozenPredecessor, StageTrialPreviewSource } from './continuation.js';
import { WORK_DIR } from './project.js';

export const STAGE_TRIAL_BIND_KIND = 'dsh-writing-stage-trial-bind';
export const STAGE_TRIAL_BIND_VERSION = 1;
export const STAGE_TRIAL_BIND_ID_PATTERN = /^trialbind-[0-9a-f]{24}$/u;
export const STAGE_TRIAL_BIND_NOTE = '独立试读绑定：只保存读者选中的试读原文快照；未产生新稿、未正式写入、未采用、未登记；人物经历尚未具备，不能接戏。';

/** 当前动作的持久身份；key 仅用于同一宿主动作的核对与重放，不是读者授权。 */
export interface StageTrialBindAction {
  readonly key: string;
  readonly sessionId: string;
  readonly callId: string;
}

/** 绑定任务所属作品、支线和原正式接点。 */
export interface StageTrialBindProject {
  readonly projectId: string;
  readonly projectDir: string;
  readonly projectTitle: string;
  readonly branchId: string;
  readonly branchTitle: string;
  readonly predecessor: FrozenPredecessor;
}

/** 读者实际点选的那张试读卡；previewId 只是展示卡身份，不是版本身份。 */
export interface StageTrialBindCard {
  readonly previewId: string;
  readonly sessionId: string;
  readonly deliveredAt: string;
}

/** 独立试读绑定文件。 */
export interface StageTrialBindRecord {
  readonly kind: typeof STAGE_TRIAL_BIND_KIND;
  readonly version: typeof STAGE_TRIAL_BIND_VERSION;
  readonly trialTaskId: string;
  readonly createdAt: string;
  readonly action: StageTrialBindAction;
  readonly project: StageTrialBindProject;
  readonly source: StageTrialPreviewSource;
  readonly card: StageTrialBindCard;
  readonly text: string;
  readonly textSha256: string;
  readonly charCount: number;
  readonly experiencesReady: false;
  readonly experiencesStatus: 'not_implemented';
  readonly note: string;
}

/** 工作区相对路径：新试读任务号对应的独立绑定文件。 */
export function stageTrialBindPath(trialTaskId: string): string {
  return `${WORK_DIR}/${trialTaskId}.trial.json`;
}

const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonemptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function sha256(value: unknown): string | undefined {
  return typeof value === 'string' && SHA256_PATTERN.test(value) ? value : undefined;
}

function parsePredecessor(value: unknown): FrozenPredecessor | undefined {
  const raw = objectRecord(value);
  if (raw === undefined) return undefined;
  const chapterId = nonemptyString(raw.chapterId);
  const revisionId = sha256(raw.revisionId);
  const title = nonemptyString(raw.title);
  const file = nonemptyString(raw.file);
  const textSha256 = sha256(raw.textSha256);
  const order = typeof raw.order === 'number' && Number.isSafeInteger(raw.order) && raw.order > 0
    ? raw.order
    : undefined;
  if (chapterId === undefined || revisionId === undefined || title === undefined
    || file === undefined || textSha256 === undefined || order === undefined) return undefined;
  return { chapterId, revisionId, title, file, order, textSha256 };
}

/** 严格解析独立绑定文件；任何必需身份、哈希或快照关联不符都返回 undefined。 */
export function parseStageTrialBindRecord(
  raw: unknown,
  expectedTrialTaskId?: string,
): StageTrialBindRecord | undefined {
  const value = objectRecord(raw);
  if (value === undefined) return undefined;
  if (value.kind !== STAGE_TRIAL_BIND_KIND || value.version !== STAGE_TRIAL_BIND_VERSION) return undefined;
  const trialTaskId = typeof value.trialTaskId === 'string' && STAGE_TRIAL_BIND_ID_PATTERN.test(value.trialTaskId)
    ? value.trialTaskId
    : undefined;
  if (trialTaskId === undefined) return undefined;
  if (expectedTrialTaskId !== undefined && trialTaskId !== expectedTrialTaskId) return undefined;
  const createdAt = nonemptyString(value.createdAt);
  if (createdAt === undefined) return undefined;

  const actionRaw = objectRecord(value.action);
  const projectRaw = objectRecord(value.project);
  const cardRaw = objectRecord(value.card);
  if (actionRaw === undefined || projectRaw === undefined || cardRaw === undefined) return undefined;
  const actionKey = sha256(actionRaw.key);
  const sessionId = nonemptyString(actionRaw.sessionId);
  const callId = nonemptyString(actionRaw.callId);
  if (actionKey === undefined || sessionId === undefined || callId === undefined) return undefined;

  const projectId = nonemptyString(projectRaw.projectId);
  const projectDir = nonemptyString(projectRaw.projectDir);
  const projectTitle = nonemptyString(projectRaw.projectTitle);
  const branchId = nonemptyString(projectRaw.branchId);
  const branchTitle = nonemptyString(projectRaw.branchTitle);
  const predecessor = parsePredecessor(projectRaw.predecessor);
  if (projectId === undefined || projectDir === undefined || projectTitle === undefined
    || branchId === undefined || branchTitle === undefined || predecessor === undefined) return undefined;

  const source = parseStageTrialPreviewSource(value.source);
  if (source === undefined) return undefined;
  if (source.projectId !== projectId || source.projectDir !== projectDir || source.branchId !== branchId
    || source.predecessor.chapterId !== predecessor.chapterId
    || source.predecessor.revisionId !== predecessor.revisionId
    || source.predecessor.order !== predecessor.order) return undefined;

  const previewId = nonemptyString(cardRaw.previewId);
  const cardSessionId = nonemptyString(cardRaw.sessionId);
  const deliveredAt = nonemptyString(cardRaw.deliveredAt);
  if (previewId === undefined || cardSessionId === undefined || deliveredAt === undefined
    || previewId !== source.previewId) return undefined;

  const text = typeof value.text === 'string' ? value.text : undefined;
  const textSha256 = sha256(value.textSha256);
  const charCount = typeof value.charCount === 'number' && Number.isSafeInteger(value.charCount)
    ? value.charCount
    : undefined;
  if (text === undefined || text.length === 0 || textSha256 === undefined || charCount === undefined
    || charCount !== text.length || textSha256 !== source.draftTextSha256) return undefined;
  if (value.experiencesReady !== false || value.experiencesStatus !== 'not_implemented') return undefined;
  const note = nonemptyString(value.note);
  if (note === undefined) return undefined;

  return {
    kind: STAGE_TRIAL_BIND_KIND,
    version: STAGE_TRIAL_BIND_VERSION,
    trialTaskId,
    createdAt,
    action: { key: actionKey, sessionId, callId },
    project: { projectId, projectDir, projectTitle, branchId, branchTitle, predecessor },
    source,
    card: { previewId, sessionId: cardSessionId, deliveredAt },
    text,
    textSha256,
    charCount,
    experiencesReady: false,
    experiencesStatus: 'not_implemented',
    note,
  };
}
