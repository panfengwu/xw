import { createHash, randomUUID } from 'node:crypto';
import type {
  DshAgent,
  DshContentBlock,
  DshHostContext,
  DshJsonValue,
  DshToolDefinition,
} from './dsh-types.js';
import {
  PROJECT_DIR_PROPERTY,
  ToolArgsError,
  argsRecord,
  callContext,
  genericCard,
  optionalString,
  renderFailure,
  requireRuntime,
  requiredString,
  textBlock,
  toJson,
} from './tools.js';
import { openingScope } from '../../application/opening-trial.js';
import { createTrialSelection, type OpeningProgressObserver } from '../../application/trial-progress.js';
import { createTrialProgressHost } from './trial-progress-host.js';
import {
  TRIAL_CONSENT_REMEMBER,
  TRIAL_CONSENT_TRIAL_ONLY,
  TRIAL_CONSENT_VERSION,
  TRIAL_ERROR_CONFLICT,
  TRIAL_ERROR_DECLINED,
  TRIAL_ERROR_INVALID,
  TRIAL_ERROR_MISSING,
  TRIAL_ERROR_NO_CANDIDATES,
  TRIAL_ERROR_STALE,
  TRIAL_ERROR_UNAVAILABLE,
  TRIAL_FORGET_CANCEL,
  TRIAL_FORGET_CONFIRM,
  TRIAL_LINE,
  TRIAL_PROGRESS_ACTIONS,
  TRIAL_PROGRESS_TOOL,
  TRIAL_QUESTION_CONSENT,
  TRIAL_QUESTION_FORGET,
  TRIAL_QUESTION_PICK,
} from '../../application/trial-progress-contract.js';
import type {
  TrialAnswer,
  TrialBookRecord,
  TrialCandidate,
  TrialErrorCode,
  TrialProgressFailure,
  TrialBooksTable,
  TrialProgressResult,
  TrialScopeIdentity,
  TrialWorkspaceInfo,
} from '../../application/trial-progress-contract.js';

/**
 * A1a 普通写作试读进度工具（A）：入参、串联、严格回包与 output.render。
 * 把 B 的选版业务与 C 的宿主端口接进 writing_opening_trial 的来源凭据：
 * 只认真实成功审核+交付动作身份，且与宿主当前会话已提交的投影逐件相符，
 * 才可成为候选；作者许可与选版只走真实根会话阻塞单选；没有许可不持久化。
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

const failure = (code: TrialErrorCode, message: string): TrialProgressFailure => ({ ok: false, code, message });

function errorCodeOf(error: unknown): TrialErrorCode | undefined {
  if (error === null || error === undefined || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  if (code === TRIAL_ERROR_CONFLICT) return TRIAL_ERROR_CONFLICT;
  if (code === TRIAL_ERROR_STALE) return TRIAL_ERROR_STALE;
  if (code === TRIAL_ERROR_UNAVAILABLE) return TRIAL_ERROR_UNAVAILABLE;
  return undefined;
}

/** 存储失败按业务码映射固定文案；无码异常一律按不可用收窄，不回显技术细节。 */
const storageFailure = (error: unknown): TrialProgressFailure => {
  const code = errorCodeOf(error);
  if (code === TRIAL_ERROR_CONFLICT) return failure(TRIAL_ERROR_CONFLICT, '试读进度已被其他操作更新，本次未变更；请重新确认后再试');
  if (code === TRIAL_ERROR_STALE) return failure(TRIAL_ERROR_STALE, '试读进度记录已不存在或已失效，未变更任何进度');
  return failure(TRIAL_ERROR_UNAVAILABLE, '试读进度存储暂不可用，未变更任何进度');
};

/** 旧入口作用域失败映射到锁定错误码；不透传内部路径。 */
const mappedScopeFailure = (reason: { readonly code: string }): TrialProgressFailure => {
  if (reason.code === 'opening_already_registered') {
    return failure(TRIAL_ERROR_STALE, '作品已登记；试读进度只用于未登记首章，续章走原续写流程');
  }
  if (reason.code === 'invalid_project_dir') {
    return failure(TRIAL_ERROR_INVALID, '项目目录不合法');
  }
  return failure(TRIAL_ERROR_UNAVAILABLE, '无法核对当前工作区内的项目目录，试读进度暂不可用');
};

interface CommittedPreviewRow {
  readonly callId: string;
  readonly draftId: string;
  readonly revision: string;
  readonly chapterTitle: string;
  readonly text: string;
}

/** 宿主当前会话实际已提交的 writingOpeningTrial 投影；失败或缺键即无可信输入。 */
function committedRows(ctx: DshHostContext, agent: DshAgent): readonly CommittedPreviewRow[] {
  const service = asRecord(ctx.get('sessionProjections'));
  const getProjections = service?.getProjections;
  if (typeof getProjections !== 'function') return [];
  let raw: unknown;
  try {
    raw = getProjections.call(service, agent.session, ['writingOpeningTrial']);
  } catch {
    return [];
  }
  const root = asRecord(raw);
  if (root === null || root.error != null) return [];
  const inner = asRecord(root.snapshot);
  if (inner?.error != null) return [];
  const values = asRecord(root.values ?? inner?.values);
  const projection = asRecord(values?.writingOpeningTrial);
  const byTurn = asRecord(projection?.byTurn);
  if (byTurn === null) return [];
  const rows: CommittedPreviewRow[] = [];
  for (const [turn, list] of Object.entries(byTurn)) {
    if (!/^\d+$/u.test(turn) || !Array.isArray(list)) continue;
    for (const item of list) {
      const row = asRecord(item);
      if (row === null) continue;
      if (typeof row.callId !== 'string' || typeof row.draftId !== 'string'
        || typeof row.revision !== 'string' || typeof row.chapterTitle !== 'string'
        || typeof row.text !== 'string') continue;
      rows.push({
        callId: row.callId,
        draftId: row.draftId,
        revision: row.revision,
        chapterTitle: row.chapterTitle,
        text: row.text,
      });
    }
  }
  return rows;
}

function isCommitted(rows: readonly CommittedPreviewRow[], candidate: TrialCandidate): boolean {
  const matching = rows.filter(row => row.callId === candidate.previewCallId);
  const row = matching[0];
  return matching.length === 1 && row !== undefined && row.draftId === candidate.draftId
    && row.revision === candidate.revision && row.chapterTitle === candidate.chapterTitle
    && row.text === candidate.text;
}

function sameSource(record: TrialBookRecord, candidate: TrialCandidate): boolean {
  const s = record.selected;
  return s.sessionId === candidate.sessionId && s.previewCallId === candidate.previewCallId
    && s.reviewCallId === candidate.reviewCallId && s.draftId === candidate.draftId
    && s.revision === candidate.revision && s.text === candidate.text && s.chapterTitle === candidate.chapterTitle;
}

function renderTrialProgress(value: DshJsonValue): DshContentBlock[] {
  const result = value as unknown as Record<string, unknown>;
  if (result.ok !== true) return renderFailure(result);
  if (result.action === 'resume') {
    return [textBlock(
      `已读回本书试读进度：《${String(result.chapterTitle)}》· ${String(result.revision)}\n\n`
      + '===== 已保存试读原文开始 =====\n'
      + String(result.text)
      + '\n===== 已保存试读原文结束 =====\n\n'
      + '只给主笔读回；未登记、未采用，不自动起下一章。',
    )];
  }
  if (result.action === 'remember') {
    return [textBlock('已记住本书试读进度：只保留所选原文与接续依据，未登记、未采用；直到清除。')];
  }
  return [textBlock('已清除本书试读进度；不影响会话与正式稿。')];
}

export interface TrialProgressToolRuntime {
  readonly tool: DshToolDefinition;
  readonly observer: OpeningProgressObserver;
  readonly dispose: () => void;
}

interface FoundRecord {
  readonly key: string;
  readonly record: TrialBookRecord;
}

export function createTrialProgressTool(ctx: DshHostContext): TrialProgressToolRuntime {
  const selection = createTrialSelection({
    now: Date.now,
    nextId: (prefix: string): string => `${prefix}-${randomUUID().replace(/-/gu, '').slice(0, 12)}`,
    sha256: (text: string): string => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
  });

  const host = createTrialProgressHost({
    workspaceRegistry: {
      async resolveByPath(path: string): Promise<TrialWorkspaceInfo | undefined> {
        const registry = asRecord(ctx.get('workspaceRegistry'));
        const resolveByPath = registry?.resolveByPath;
        if (typeof resolveByPath !== 'function') return undefined;
        let raw: unknown;
        try {
          raw = await resolveByPath.call(registry, path);
        } catch {
          return undefined;
        }
        const info = asRecord(raw);
        if (info === null) return undefined;
        const workspaceId = info.id;
        const canonicalPath = info.path;
        const status = info.status;
        if (typeof workspaceId !== 'string' || workspaceId.length === 0) return undefined;
        if (typeof canonicalPath !== 'string' || canonicalPath.length === 0) return undefined;
        if (typeof status !== 'function') return undefined;
        let resolved: unknown;
        try {
          resolved = await (status as () => Promise<unknown>).call(info);
        } catch {
          return undefined;
        }
        if (resolved !== 'ok' && resolved !== 'missing-dir') return undefined;
        return { workspaceId, canonicalPath, status: resolved };
      },
    },
    userQuestions: {
      async ask(request): Promise<{ readonly answers: readonly TrialAnswer[] }> {
        const service = asRecord(ctx.get('userQuestions'));
        const ask = service?.ask;
        if (typeof ask !== 'function') throw new Error('当前宿主没有作者问答渠道');
        const result = await ask.call(service, {
          questions: request.questions.map(spec => ({
            id: spec.id,
            question: spec.question,
            ...(spec.detail === undefined ? {} : { detail: spec.detail }),
            options: spec.options.map(label => ({ label })),
            multiSelect: false,
          })),
          agent: request.agent,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        }) as { readonly answers?: readonly unknown[] };
        return { answers: (result.answers ?? []) as readonly TrialAnswer[] };
      },
    },
    storageDomain: {
      open(request) {
        const service = asRecord(ctx.get('storageDomain'));
        const open = service?.open;
        if (typeof open !== 'function') throw new Error('当前宿主没有存储域服务');
        return open.call(service, request) as Promise<{
          readonly table: (name: string) => unknown;
          readonly close: () => Promise<void>;
        }>;
      },
    },
  });

  /** 候选必须同时过 B 的动作身份与宿主已提交投影两道闸。 */
  const qualifiedCandidates = (agent: DshAgent, scope: TrialScopeIdentity): readonly TrialCandidate[] => {
    const committed = committedRows(ctx, agent);
    return selection.candidates(scope).filter(candidate => isCommitted(committed, candidate));
  };

  // Count all writes to a book slot, including deletion. A late first grant
  // must not recreate a book that was created and forgotten while it waited.
  const epochs = new Map<string, number>();
  const epoch = (scope: TrialScopeIdentity): number => epochs.get(scope.projectIdentity) ?? 0;
  const advance = (scope: TrialScopeIdentity): void => { epochs.set(scope.projectIdentity, epoch(scope) + 1); };
  let disposed = false;
  const active = (agent: DshAgent, cwd: string, signal: AbortSignal): boolean => {
    if (disposed || signal.aborted) return false;
    try {
      const service = asRecord(ctx.get('workingDirectory'));
      return typeof service?.get === 'function' && service.get.call(service, agent.session) === cwd;
    } catch { return false; }
  };
  const matchingBooks = (books: TrialBooksTable, scope: TrialScopeIdentity): FoundRecord[] => {
    const found: FoundRecord[] = [];
    for (const [key, record] of books.entries()) {
      if (record.canonicalDirDigest === selection.dirDigest(record.workspaceId, scope.projectIdentity)) {
        found.push({ key, record });
      }
    }
    return found;
  };
  const findBook = (scope: TrialScopeIdentity): Promise<readonly FoundRecord[]> =>
    host.withBooks(async books => matchingBooks(books, scope));
  const authentic = ({key, record}: FoundRecord, scope: TrialScopeIdentity, binding: TrialWorkspaceInfo): boolean =>
    key === record.bookId && !('ok' in selection.verifyRecord(record, {
      workspaceId: binding.workspaceId,
      canonicalDirDigest: selection.dirDigest(binding.workspaceId, scope.projectIdentity),
      trialLine: TRIAL_LINE,
      consentVersion: TRIAL_CONSENT_VERSION,
    }));

  const askPick = async (
    agent: DshAgent,
    signal: AbortSignal,
    candidates: readonly TrialCandidate[],
  ): Promise<TrialCandidate | TrialProgressFailure> => {
    const outcome = await host.askBlocking({
      id: TRIAL_QUESTION_PICK,
      question: '选择要记住的这一版首章试稿？',
      detail: `${candidates.map(candidate => `〔${candidate.label}〕\n${candidate.excerpt}`).join('\n\n')}\n\n取消不写入任何进度。`,
      options: candidates.map(candidate => candidate.label),
    }, agent, signal);
    if (outcome.kind === 'unavailable') return failure(TRIAL_ERROR_UNAVAILABLE, outcome.message);
    if (outcome.kind === 'declined') return failure(TRIAL_ERROR_DECLINED, '作者未选择版本，未写入');
    const answer = outcome.answers[0];
    if (answer === undefined) return failure(TRIAL_ERROR_DECLINED, '作者未选择版本，未写入');
    return selection.pickChoice(candidates, answer);
  };

  const remember = async (
    callCtx: Awaited<ReturnType<typeof callContext>>,
    scope: TrialScopeIdentity,
    binding: TrialWorkspaceInfo,
    cwd: string,
    agent: DshAgent,
    signal: AbortSignal,
  ): Promise<TrialProgressResult> => {
    const started = epoch(scope);
    const candidates = qualifiedCandidates(agent, scope);
    let rows: readonly FoundRecord[];
    try {
      rows = await findBook(scope);
    } catch (error) {
      return storageFailure(error);
    }
    if (rows.length > 1) return failure(TRIAL_ERROR_CONFLICT, '本书存在多条试读进度记录，未恢复、未写入；请人工核对');
    const existing = rows[0];
    if (existing !== undefined && existing.record.workspaceId !== binding.workspaceId) {
      return failure(TRIAL_ERROR_CONFLICT, '同路径存在旧工作区的试读进度记录，未自动认领或覆盖');
    }
    if (!active(agent, cwd, signal)) return failure(TRIAL_ERROR_DECLINED, '操作已取消');
    if (existing && !authentic(existing, scope, binding)) return failure(TRIAL_ERROR_STALE, '进度身份不一致，未覆盖');
    let chosen: TrialCandidate;
    if (existing === undefined) {
      if (candidates.length === 0) {
        return failure(TRIAL_ERROR_NO_CANDIDATES, '当前会话没有已交付且通过同版回读的首章试稿；请先 prepare → review pass → preview');
      }
      const single = candidates.length === 1 ? candidates[0] : undefined;
      const consent = await host.askBlocking({
        id: TRIAL_QUESTION_CONSENT,
        question: '要记住这本书的试读进度吗？',
        detail: single === undefined
          ? '本机明文保留所选原文和接续依据，直到清除；不登记、不采用，清除进度不删原聊天。'
          : `本机明文保留所选原文和接续依据，直到清除；不登记、不采用，清除进度不删原聊天。\n本次将记住的唯一候选：《${single.chapterTitle}》· ${single.revision}`,
        options: [TRIAL_CONSENT_REMEMBER, TRIAL_CONSENT_TRIAL_ONLY],
      }, agent, signal);
      if (consent.kind === 'unavailable') return failure(TRIAL_ERROR_UNAVAILABLE, consent.message);
      if (consent.kind === 'declined') return failure(TRIAL_ERROR_DECLINED, '作者未选择记住，未保存进度');
      const answer = consent.answers[0];
      const label = answer === undefined ? undefined : answer.selected[0];
      if (label !== TRIAL_CONSENT_REMEMBER) return failure(TRIAL_ERROR_DECLINED, '作者选择仅本次试读，未保存进度');
      if (single !== undefined) {
        chosen = single;
      } else {
        const picked = await askPick(agent, signal, candidates);
        if ('ok' in picked) return picked;
        chosen = picked;
      }
    } else {
      if (candidates.length === 0) {
        return failure(TRIAL_ERROR_NO_CANDIDATES, '本书已授权进度，当前会话没有新的合格试稿可选；已授权进度保持原样');
      }
      const sameOnly = candidates.length === 1 && candidates[0] !== undefined && sameSource(existing.record, candidates[0]);
      if (sameOnly) return { ok: true, action: 'remember', remembered: true, formalStateWritten: false };
      const picked = await askPick(agent, signal, candidates);
      if ('ok' in picked) return picked;
      chosen = picked;
    }
    const reScope = await openingScope(callCtx, scope.projectDir);
    if ('ok' in reScope || reScope.key !== scope.key) {
      return failure(TRIAL_ERROR_STALE, '目标状态已变化，未写入试读进度');
    }
    const reBinding = await host.resolveWorkspace(cwd);
    if (reBinding === undefined || reBinding.workspaceId !== binding.workspaceId || reBinding.status !== 'ok') {
      return failure(TRIAL_ERROR_STALE, '工作区状态已变化，未写入试读进度');
    }
    const still = qualifiedCandidates(agent, scope).find(candidate => candidate.candidateKey === chosen.candidateKey);
    if (still === undefined) return failure(TRIAL_ERROR_STALE, '所选试稿已失效，未写入；请重新展示后再选');
    if (!active(agent, cwd, signal)) return failure(TRIAL_ERROR_DECLINED, '操作已取消');
    if (existing !== undefined && sameSource(existing.record, still)) {
      return { ok: true, action: 'remember', remembered: true, formalStateWritten: false };
    }
    const digest = selection.dirDigest(binding.workspaceId, scope.projectIdentity);
    const bookId = existing?.record.bookId ?? `trial-${randomUUID()}`;
    const record = selection.buildRecord(still, {
      workspaceId: binding.workspaceId,
      canonicalDirDigest: digest,
      trialLine: TRIAL_LINE,
      consentVersion: TRIAL_CONSENT_VERSION,
    }, bookId, existing?.record.grantedAtIso ?? new Date().toISOString(), existing === undefined ? 1 : existing.record.revisionCount + 1);
    try {
      const refused = await host.withBooks(async books => {
        // This runs inside a single serialized update; never hold the queue across user interaction.
        const check = await openingScope(callCtx, scope.projectDir);
        const ws = await host.resolveWorkspace(cwd);
        if (!active(agent, cwd, signal)) return failure(TRIAL_ERROR_DECLINED, '操作已取消');
        if ('ok' in check || check.key !== scope.key || ws?.workspaceId !== binding.workspaceId
          || ws.canonicalPath !== binding.canonicalPath || ws.status !== 'ok'
          || !qualifiedCandidates(agent, scope).some(c => sameSource(record, c))) {
          return failure(TRIAL_ERROR_STALE, '选定的依据已变化，未保存');
        }
        const now = matchingBooks(books, scope);
        const current = now[0];
        if (epoch(scope) !== started || (existing === undefined ? now.length !== 0
          : now.length !== 1 || !current || !authentic(current, scope, binding)
            || current.key !== existing.key || current.record.checksum !== existing.record.checksum)) {
          return failure(TRIAL_ERROR_CONFLICT, '进度已变化，未覆盖');
        }
        if (existing === undefined) await books.create(bookId, record);
        else await books.replace(existing.key, record, existing.record.revisionCount);
        advance(scope);
        return undefined;
      });
      if (refused !== undefined) return refused;
    } catch (error) {
      return storageFailure(error);
    }
    return { ok: true, action: 'remember', remembered: true, formalStateWritten: false };
  };

  const resume = async (scope: TrialScopeIdentity, binding: TrialWorkspaceInfo): Promise<TrialProgressResult> => {
    let rows: readonly FoundRecord[];
    try {
      rows = await findBook(scope);
    } catch (error) {
      return storageFailure(error);
    }
    if (rows.length === 0) return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
    if (rows.length > 1) return failure(TRIAL_ERROR_CONFLICT, '本书存在多条试读进度记录，未恢复；请人工核对');
    const found = rows[0];
    if (found === undefined) return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
    if (found.key !== found.record.bookId) return failure(TRIAL_ERROR_STALE, '书位与记录不符');
    const verified = selection.verifyRecord(found.record, {
      workspaceId: binding.workspaceId,
      canonicalDirDigest: selection.dirDigest(binding.workspaceId, scope.projectIdentity),
      trialLine: TRIAL_LINE,
      consentVersion: TRIAL_CONSENT_VERSION,
    });
    if ('ok' in verified) return verified;
    return {
      ok: true,
      action: 'resume',
      chapterTitle: verified.chapterTitle,
      text: verified.text,
      revision: verified.revision,
      formalStateWritten: false,
    };
  };

  const forget = async (
    callCtx: Awaited<ReturnType<typeof callContext>>,
    scope: TrialScopeIdentity,
    binding: TrialWorkspaceInfo,
    cwd: string,
    agent: DshAgent,
    signal: AbortSignal,
  ): Promise<TrialProgressResult> => {
    let rows: readonly FoundRecord[];
    try {
      rows = await findBook(scope);
    } catch (error) {
      return storageFailure(error);
    }
    if (rows.length === 0) return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
    if (rows.length > 1) return failure(TRIAL_ERROR_CONFLICT, '本书存在多条试读进度记录，未清除；请人工核对');
    const found = rows[0];
    if (found === undefined) return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
    if (!authentic(found, scope, binding)) {
      return failure(TRIAL_ERROR_STALE, '进度记录属于旧工作区，未清除');
    }
    const outcome = await host.askBlocking({
      id: TRIAL_QUESTION_FORGET,
      question: '清除本书试读进度？',
      detail: '只清除本机保存的试读进度；不影响会话和正式稿。',
      options: [TRIAL_FORGET_CONFIRM, TRIAL_FORGET_CANCEL],
    }, agent, signal);
    if (outcome.kind === 'unavailable') return failure(TRIAL_ERROR_UNAVAILABLE, outcome.message);
    if (outcome.kind === 'declined') return failure(TRIAL_ERROR_DECLINED, '作者未确认清除');
    const answer = outcome.answers[0];
    if (answer === undefined || answer.selected[0] !== TRIAL_FORGET_CONFIRM) {
      return failure(TRIAL_ERROR_DECLINED, '作者未确认清除');
    }
    const reScope = await openingScope(callCtx, scope.projectDir);
    if ('ok' in reScope || reScope.key !== scope.key) {
      return failure(TRIAL_ERROR_STALE, '目标状态已变化，未清除试读进度');
    }
    const reBinding = await host.resolveWorkspace(cwd);
    if (reBinding === undefined || reBinding.workspaceId !== binding.workspaceId || reBinding.status !== 'ok') {
      return failure(TRIAL_ERROR_STALE, '工作区状态已变化，未清除试读进度');
    }
    let reRows: readonly FoundRecord[];
    try {
      reRows = await findBook(scope);
    } catch (error) {
      return storageFailure(error);
    }
    const current = reRows[0];
    if (current === undefined || current.key !== found.key) {
      return failure(TRIAL_ERROR_CONFLICT, '试读进度已变化，未清除；请重新确认');
    }
    if (current.record.revisionCount !== found.record.revisionCount) {
      return failure(TRIAL_ERROR_CONFLICT, '试读进度已更新，未清除；请重新确认');
    }
    try {
      const refused = await host.withBooks(async books => {
        const check = await openingScope(callCtx, scope.projectDir);
        const ws = await host.resolveWorkspace(cwd);
        if (!active(agent, cwd, signal)) return failure(TRIAL_ERROR_DECLINED, '操作已取消');
        const now = matchingBooks(books, scope);
        const row = now[0];
        if ('ok' in check || check.key !== scope.key || ws?.workspaceId !== binding.workspaceId
          || ws.canonicalPath !== binding.canonicalPath || ws.status !== 'ok'
          || now.length !== 1 || !row || row.key !== found.key || !authentic(row, scope, binding)
          || row.record.checksum !== found.record.checksum) {
          return failure(TRIAL_ERROR_CONFLICT, '进度已变化，未清除');
        }
        await books.remove(found.key, found.record.revisionCount);
        advance(scope);
        return undefined;
      });
      if (refused !== undefined) return refused;
    } catch (error) {
      return storageFailure(error);
    }
    return { ok: true, action: 'forget', forgotten: true, formalStateWritten: false };
  };

  const tool: DshToolDefinition = {
    name: TRIAL_PROGRESS_TOOL,
    description: '未登记新作的首章试读进度（仅试读，不登记、不采用）：remember 在作者选择后记住本次已交付的某一版首章，resume 换会话读回原文，forget 经作者确认后清除本机进度。只接受 action 与可选 projectDir；版本与选择只由宿主问答决定，工具参数不能代选。没有作者许可不持久化；清除不删原聊天。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [...TRIAL_PROGRESS_ACTIONS],
          description: 'remember=记住当前已交付的首章试稿；resume=读回已保存进度；forget=清除本书进度',
        },
        projectDir: PROJECT_DIR_PROPERTY,
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => renderTrialProgress(value),
    },
    async execute(args, exec) {
      const parsed = argsRecord(args);
      if (Object.keys(parsed).some(key => key !== 'action' && key !== 'projectDir')) {
        throw new ToolArgsError('writing_trial_progress 只接受 action 与可选 projectDir；版本、卡、会话、书号、审批、确认、正文、来源与别名路径由宿主流程决定');
      }
      const action = requiredString(parsed, 'action');
      if (!(TRIAL_PROGRESS_ACTIONS as readonly string[]).includes(action)) {
        throw new ToolArgsError('action 只能是 remember、resume 或 forget');
      }
      const runtime = requireRuntime(ctx, exec);
      const agent = runtime.agent;
      if (agent.session.header?.origin === 'subagent') {
        return toJson(failure(TRIAL_ERROR_DECLINED, '试读进度只在根会话操作；子会话不能记住、恢复或清除进度'));
      }
      const callCtx = await callContext(runtime);
      const scopeResult = await openingScope(callCtx, optionalString(parsed, 'projectDir'));
      if ('ok' in scopeResult) return toJson(mappedScopeFailure(scopeResult));
      const scope = scopeResult;
      const cwd = runtime.workingDirectory.get(agent.session);
      const binding = await host.resolveWorkspace(cwd);
      if (binding === undefined) {
        return toJson(failure(TRIAL_ERROR_UNAVAILABLE, '当前宿主缺少工作区登记，无法核对试读进度范围'));
      }
      if (binding.status !== 'ok') {
        return toJson(failure(TRIAL_ERROR_STALE, '当前工作区目录不可用，不能读写试读进度'));
      }
      if (!active(agent, cwd, exec.signal)) return toJson(failure(TRIAL_ERROR_DECLINED, '操作已取消'));
      if (action === 'remember' || action === 'forget') {
        const identity = {
          sessionId: agent.session.id,
          callId: exec.callId,
          scope: { key: scope.key, projectDir: scope.projectDir, projectIdentity: scope.projectIdentity },
          draftId: action,
          revision: binding.workspaceId,
        };
        const run = action === 'remember' ? remember : forget;
        return toJson(await selection.guardShared(identity, () => run(callCtx, scope, binding, cwd, agent, exec.signal)));
      }
      const before = epoch(scope);
      const restored = await resume(scope, binding);
      if (!restored.ok) return toJson(restored);
      const check = await openingScope(callCtx, scope.projectDir);
      const ws = await host.resolveWorkspace(cwd);
      if (!active(agent, cwd, exec.signal) || before !== epoch(scope) || 'ok' in check || check.key !== scope.key
        || ws?.workspaceId !== binding.workspaceId || ws.canonicalPath !== binding.canonicalPath || ws.status !== 'ok') {
        return toJson(failure(TRIAL_ERROR_STALE, '进度状态已变，未交付正文'));
      }
      return toJson(restored);
    },
    presentCall: args => genericCard('首章试读进度', args),
  };

  const dispose = (): void => {
    disposed = true;
    selection.release();
    void host.dispose();
  };

  return {
    tool,
    observer: {
      noteReviewPass: event => selection.noteReviewPass(event),
      noteReviewBlocked: (scope, draft) => selection.noteReviewBlocked(scope, draft),
      notePreview: event => selection.notePreview(event),
    },
    dispose,
  };
}
