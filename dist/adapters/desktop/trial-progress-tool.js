import { createHash, randomUUID } from 'node:crypto';
import { PROJECT_DIR_PROPERTY, ToolArgsError, argsRecord, callContext, genericCard, optionalString, renderFailure, requireRuntime, requiredString, textBlock, toJson, } from './tools.js';
import { openingScope } from '../../application/opening-trial.js';
import { createTrialSelection } from '../../application/trial-progress.js';
import { createTrialProgressHost } from './trial-progress-host.js';
import { createContinuityBookAccess, isContinuityRecord, resolveBookScope, sameStoredRecord, } from './continuity-book.js';
import { TRIAL_CONSENT_REMEMBER, TRIAL_CONSENT_TRIAL_ONLY, TRIAL_CONSENT_VERSION, TRIAL_ERROR_CONFLICT, TRIAL_ERROR_DECLINED, TRIAL_ERROR_INVALID, TRIAL_ERROR_MISSING, TRIAL_ERROR_NO_CANDIDATES, TRIAL_ERROR_STALE, TRIAL_ERROR_UNAVAILABLE, TRIAL_FORGET_CANCEL, TRIAL_FORGET_CONFIRM, TRIAL_LINE, TRIAL_PROGRESS_ACTIONS, TRIAL_PROGRESS_TOOL, TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_FORGET, TRIAL_QUESTION_PICK, } from '../../application/trial-progress-contract.js';
import { dialogueVersionKey, parseDialogueVersion } from '../../domain/full-cast-dialogue.js';
/**
 * A1a 普通写作试读进度工具（A）：入参、串联、严格回包与 output.render。
 * 把 B 的选版业务与 C 的宿主端口接进 writing_opening_trial 的来源凭据：
 * 只认真实成功审核+交付动作身份，且与宿主当前会话已提交的投影逐件相符，
 * 才可成为候选；作者许可与选版只走真实根会话阻塞单选；没有许可不持久化。
 */
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : null;
}
const failure = (code, message) => ({ ok: false, code, message });
function errorCodeOf(error) {
    if (error === null || error === undefined || typeof error !== 'object')
        return undefined;
    const code = error.code;
    if (code === TRIAL_ERROR_CONFLICT)
        return TRIAL_ERROR_CONFLICT;
    if (code === TRIAL_ERROR_STALE)
        return TRIAL_ERROR_STALE;
    if (code === TRIAL_ERROR_UNAVAILABLE)
        return TRIAL_ERROR_UNAVAILABLE;
    return undefined;
}
/** 存储失败按业务码映射固定文案；无码异常一律按不可用收窄，不回显技术细节。 */
const storageFailure = (error) => {
    const code = errorCodeOf(error);
    if (code === TRIAL_ERROR_CONFLICT)
        return failure(TRIAL_ERROR_CONFLICT, '试读进度已被其他操作更新，本次未变更；请重新确认后再试');
    if (code === TRIAL_ERROR_STALE)
        return failure(TRIAL_ERROR_STALE, '试读进度记录已不存在或已失效，未变更任何进度');
    return failure(TRIAL_ERROR_UNAVAILABLE, '试读进度存储暂不可用，未变更任何进度');
};
/** 旧入口作用域失败映射到锁定错误码；不透传内部路径。 */
const mappedScopeFailure = (reason) => {
    if (reason.code === 'opening_already_registered') {
        return failure(TRIAL_ERROR_STALE, '作品已登记；试读进度只用于未登记首章，续章走原续写流程');
    }
    if (reason.code === 'invalid_project_dir') {
        return failure(TRIAL_ERROR_INVALID, '项目目录不合法');
    }
    return failure(TRIAL_ERROR_UNAVAILABLE, '无法核对当前工作区内的项目目录，试读进度暂不可用');
};
/** 书位适配的固定业务码 → 旧工具固定业务码；不暴露路径、正文或内部标识。 */
function failureFromBookCode(code) {
    switch (code) {
        case 'missing':
            return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
        case 'declined':
            return failure(TRIAL_ERROR_DECLINED, '操作已取消');
        case 'conflict':
            return failure(TRIAL_ERROR_CONFLICT, '试读进度已变化或存在冲突，未变更；请重新确认后再试');
        case 'stale':
            return failure(TRIAL_ERROR_STALE, '试读进度记录已失效或与当前状态不一致，未变更；请重新选择');
        case 'invalid':
            return failure(TRIAL_ERROR_INVALID, '试读进度记录或请求不合法，未变更');
        case 'scope':
            return failure(TRIAL_ERROR_INVALID, '当前会话或项目范围不合法，未变更');
        case 'blocked':
            return failure(TRIAL_ERROR_STALE, '当前状态已阻断该试读进度操作，未变更');
        case 'limit':
            return failure(TRIAL_ERROR_UNAVAILABLE, '试读进度超出可处理范围，未变更');
        case 'unavailable':
        default:
            return failure(TRIAL_ERROR_UNAVAILABLE, '试读进度存储暂不可用，未变更任何进度');
    }
}
/** 宿主当前会话实际已提交的 writingOpeningTrial 投影；失败或缺键即无可信输入。 */
function committedRows(ctx, agent) {
    const service = asRecord(ctx.get('sessionProjections'));
    const getProjections = service?.getProjections;
    if (typeof getProjections !== 'function')
        return [];
    let raw;
    try {
        raw = getProjections.call(service, agent.session, ['writingOpeningTrial']);
    }
    catch {
        return [];
    }
    const root = asRecord(raw);
    if (root === null || root.error != null)
        return [];
    const inner = asRecord(root.snapshot);
    if (inner?.error != null)
        return [];
    const values = asRecord(root.values ?? inner?.values);
    const projection = asRecord(values?.writingOpeningTrial);
    const byTurn = asRecord(projection?.byTurn);
    if (byTurn === null)
        return [];
    const rows = [];
    for (const [turn, list] of Object.entries(byTurn)) {
        if (!/^\d+$/u.test(turn) || !Array.isArray(list))
            continue;
        for (const item of list) {
            const row = asRecord(item);
            if (row === null)
                continue;
            if (typeof row.callId !== 'string' || typeof row.draftId !== 'string'
                || typeof row.revision !== 'string' || typeof row.chapterTitle !== 'string'
                || typeof row.text !== 'string')
                continue;
            let speech;
            if (row.speech !== undefined) {
                speech = parseDialogueVersion(row.speech);
                if (speech === undefined)
                    continue;
            }
            rows.push({
                callId: row.callId,
                draftId: row.draftId,
                revision: row.revision,
                chapterTitle: row.chapterTitle,
                text: row.text,
                ...(speech === undefined ? {} : { speech }),
            });
        }
    }
    return rows;
}
function isCommitted(rows, candidate) {
    const matching = rows.filter(row => row.callId === candidate.previewCallId);
    const row = matching[0];
    return matching.length === 1 && row !== undefined && row.draftId === candidate.draftId
        && row.revision === candidate.revision && row.chapterTitle === candidate.chapterTitle
        && row.text === candidate.text
        && dialogueVersionKey(row.speech) === dialogueVersionKey(candidate.speech);
}
function sameSource(record, candidate) {
    const s = record.selected;
    return s.sessionId === candidate.sessionId && s.previewCallId === candidate.previewCallId
        && s.reviewCallId === candidate.reviewCallId && s.draftId === candidate.draftId
        && s.revision === candidate.revision && s.text === candidate.text && s.chapterTitle === candidate.chapterTitle
        && dialogueVersionKey(record.speech) === dialogueVersionKey(candidate.speech);
}
function renderTrialProgress(value) {
    const result = value;
    if (result.ok !== true)
        return renderFailure(result);
    if (result.action === 'resume') {
        return [textBlock(`已读回本书试读进度：《${String(result.chapterTitle)}》· ${String(result.revision)}\n\n`
                + '===== 已保存试读原文开始 =====\n'
                + String(result.text)
                + '\n===== 已保存试读原文结束 =====\n\n'
                + '只给主笔读回；未采用、不改正式稿，不自动起下一章。')];
    }
    if (result.action === 'remember') {
        return [textBlock('已记住本书试读进度：只保留所选原文与接续依据，未登记、未采用；直到清除。')];
    }
    return [textBlock('已清除本书试读进度；不影响会话与正式稿。')];
}
export function createTrialProgressTool(ctx) {
    const selection = createTrialSelection({
        now: Date.now,
        nextId: (prefix) => `${prefix}-${randomUUID().replace(/-/gu, '').slice(0, 12)}`,
        sha256: (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
    });
    const host = createTrialProgressHost({
        workspaceRegistry: {
            async resolveByPath(path) {
                const registry = asRecord(ctx.get('workspaceRegistry'));
                const resolveByPath = registry?.resolveByPath;
                if (typeof resolveByPath !== 'function')
                    return undefined;
                let raw;
                try {
                    raw = await resolveByPath.call(registry, path);
                }
                catch {
                    return undefined;
                }
                const info = asRecord(raw);
                if (info === null)
                    return undefined;
                const workspaceId = info.id;
                const canonicalPath = info.path;
                const status = info.status;
                if (typeof workspaceId !== 'string' || workspaceId.length === 0)
                    return undefined;
                if (typeof canonicalPath !== 'string' || canonicalPath.length === 0)
                    return undefined;
                if (typeof status !== 'function')
                    return undefined;
                let resolved;
                try {
                    resolved = await status.call(info);
                }
                catch {
                    return undefined;
                }
                if (resolved !== 'ok' && resolved !== 'missing-dir')
                    return undefined;
                return { workspaceId, canonicalPath, status: resolved };
            },
        },
        userQuestions: {
            async ask(request) {
                const service = asRecord(ctx.get('userQuestions'));
                const ask = service?.ask;
                if (typeof ask !== 'function')
                    throw new Error('当前宿主没有作者问答渠道');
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
                });
                return { answers: (result.answers ?? []) };
            },
        },
        storageDomain: {
            open(request) {
                const service = asRecord(ctx.get('storageDomain'));
                const open = service?.open;
                if (typeof open !== 'function')
                    throw new Error('当前宿主没有存储域服务');
                return open.call(service, request);
            },
        },
    });
    /** 候选必须同时过 B 的动作身份与宿主已提交投影两道闸。 */
    const qualifiedCandidates = (agent, scope) => {
        const committed = committedRows(ctx, agent);
        return selection.candidates(scope).filter(candidate => isCommitted(committed, candidate));
    };
    // Count all writes to a book slot, including deletion. A late first grant
    // must not recreate a book that was created and forgotten while it waited.
    const epochs = new Map();
    const epoch = (scope) => epochs.get(scope.projectIdentity) ?? 0;
    const advance = (scope) => { epochs.set(scope.projectIdentity, epoch(scope) + 1); };
    let disposed = false;
    const active = (agent, cwd, signal) => {
        if (disposed || signal.aborted)
            return false;
        try {
            const service = asRecord(ctx.get('workingDirectory'));
            return typeof service?.get === 'function' && service.get.call(service, agent.session) === cwd;
        }
        catch {
            return false;
        }
    };
    const books = createContinuityBookAccess({
        ctx,
        host,
        selection,
        isDisposed: () => disposed,
        active,
        epochOf: (projectIdentity) => epochs.get(projectIdentity) ?? 0,
        advanceEpoch: (projectIdentity) => {
            epochs.set(projectIdentity, (epochs.get(projectIdentity) ?? 0) + 1);
        },
    });
    const matchingBooks = (books, scope) => {
        const found = [];
        for (const [key, record] of books.entries()) {
            if (record.canonicalDirDigest === selection.dirDigest(record.workspaceId, scope.projectIdentity)) {
                found.push({ key, record });
            }
        }
        return found;
    };
    const findBook = (scope) => host.withBooks(async (books) => matchingBooks(books, scope));
    const authentic = ({ key, record }, scope, binding) => key === record.bookId && !('ok' in selection.verifyRecord(record, {
        workspaceId: binding.workspaceId,
        canonicalDirDigest: selection.dirDigest(binding.workspaceId, scope.projectIdentity),
        trialLine: TRIAL_LINE,
        consentVersion: TRIAL_CONSENT_VERSION,
    }));
    const askPick = async (agent, signal, candidates) => {
        const outcome = await host.askBlocking({
            id: TRIAL_QUESTION_PICK,
            question: '选择要记住的这一版首章试稿？',
            detail: `${candidates.map(candidate => `〔${candidate.label}〕\n${candidate.excerpt}`).join('\n\n')}\n\n取消不写入任何进度。`,
            options: candidates.map(candidate => candidate.label),
        }, agent, signal);
        if (outcome.kind === 'unavailable')
            return failure(TRIAL_ERROR_UNAVAILABLE, outcome.message);
        if (outcome.kind === 'declined')
            return failure(TRIAL_ERROR_DECLINED, '作者未选择版本，未写入');
        const answer = outcome.answers[0];
        if (answer === undefined)
            return failure(TRIAL_ERROR_DECLINED, '作者未选择版本，未写入');
        return selection.pickChoice(candidates, answer);
    };
    const remember = async (callCtx, scope, binding, cwd, agent, signal) => {
        const started = epoch(scope);
        const candidates = qualifiedCandidates(agent, scope);
        let rows;
        try {
            rows = await findBook(scope);
        }
        catch (error) {
            return storageFailure(error);
        }
        if (rows.length > 1)
            return failure(TRIAL_ERROR_CONFLICT, '本书存在多条试读进度记录，未恢复、未写入；请人工核对');
        const existing = rows[0];
        if (existing !== undefined && existing.record.workspaceId !== binding.workspaceId) {
            return failure(TRIAL_ERROR_CONFLICT, '同路径存在旧工作区的试读进度记录，未自动认领或覆盖');
        }
        // v2/已进入续章的同一书位不能被旧首章 remember 静默覆盖成首章。
        if (existing !== undefined && isContinuityRecord(existing.record)) {
            return failure(TRIAL_ERROR_CONFLICT, '本书试读进度已续章或已绑定资料，旧首章记住不能覆盖；请用续章试读入口');
        }
        if (!active(agent, cwd, signal))
            return failure(TRIAL_ERROR_DECLINED, '操作已取消');
        if (existing && !authentic(existing, scope, binding))
            return failure(TRIAL_ERROR_STALE, '进度身份不一致，未覆盖');
        let chosen;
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
            if (consent.kind === 'unavailable')
                return failure(TRIAL_ERROR_UNAVAILABLE, consent.message);
            if (consent.kind === 'declined')
                return failure(TRIAL_ERROR_DECLINED, '作者未选择记住，未保存进度');
            const answer = consent.answers[0];
            const label = answer === undefined ? undefined : answer.selected[0];
            if (label !== TRIAL_CONSENT_REMEMBER)
                return failure(TRIAL_ERROR_DECLINED, '作者选择仅本次试读，未保存进度');
            if (single !== undefined) {
                chosen = single;
            }
            else {
                const picked = await askPick(agent, signal, candidates);
                if ('ok' in picked)
                    return picked;
                chosen = picked;
            }
        }
        else {
            if (candidates.length === 0) {
                return failure(TRIAL_ERROR_NO_CANDIDATES, '本书已授权进度，当前会话没有新的合格试稿可选；已授权进度保持原样');
            }
            const sameOnly = candidates.length === 1 && candidates[0] !== undefined && sameSource(existing.record, candidates[0]);
            if (sameOnly)
                return { ok: true, action: 'remember', remembered: true, formalStateWritten: false };
            const picked = await askPick(agent, signal, candidates);
            if ('ok' in picked)
                return picked;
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
        if (still === undefined)
            return failure(TRIAL_ERROR_STALE, '所选试稿已失效，未写入；请重新展示后再选');
        if (!active(agent, cwd, signal))
            return failure(TRIAL_ERROR_DECLINED, '操作已取消');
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
            const refused = await host.withBooks(async (books) => {
                // This runs inside a single serialized update; never hold the queue across user interaction.
                const check = await openingScope(callCtx, scope.projectDir);
                const ws = await host.resolveWorkspace(cwd);
                if (!active(agent, cwd, signal))
                    return failure(TRIAL_ERROR_DECLINED, '操作已取消');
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
                if (existing === undefined)
                    await books.create(bookId, record);
                else
                    await books.replace(existing.key, record, existing.record.revisionCount);
                advance(scope);
                return undefined;
            });
            if (refused !== undefined)
                return refused;
        }
        catch (error) {
            return storageFailure(error);
        }
        return { ok: true, action: 'remember', remembered: true, formalStateWritten: false };
    };
    const forget = async (callCtx, scope, binding, cwd, agent, signal) => {
        let rows;
        try {
            rows = await findBook(scope);
        }
        catch (error) {
            return storageFailure(error);
        }
        if (rows.length === 0)
            return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
        if (rows.length > 1)
            return failure(TRIAL_ERROR_CONFLICT, '本书存在多条试读进度记录，未清除；请人工核对');
        const found = rows[0];
        if (found === undefined)
            return failure(TRIAL_ERROR_MISSING, '没有这本书的试读进度记录');
        // 清除只认本书位这一条试读记录：即使资料或正式锚已漂移、记录校验已失效，也允许
        // 作者一次确认后撤掉它；能不能撤销不由材料或正式索引决定。清除不碰正式稿。
        const outcome = await host.askBlocking({
            id: TRIAL_QUESTION_FORGET,
            question: '清除本书试读进度？',
            detail: '只清除本机保存的试读进度；不影响会话和正式稿。',
            options: [TRIAL_FORGET_CONFIRM, TRIAL_FORGET_CANCEL],
        }, agent, signal);
        if (outcome.kind === 'unavailable')
            return failure(TRIAL_ERROR_UNAVAILABLE, outcome.message);
        if (outcome.kind === 'declined')
            return failure(TRIAL_ERROR_DECLINED, '作者未确认清除');
        const answer = outcome.answers[0];
        if (answer === undefined || answer.selected[0] !== TRIAL_FORGET_CONFIRM) {
            return failure(TRIAL_ERROR_DECLINED, '作者未确认清除');
        }
        const reScope = await resolveBookScope(callCtx, scope.projectDir);
        if (!reScope.ok || reScope.value.key !== scope.key
            || reScope.value.projectIdentity !== scope.projectIdentity) {
            return failure(TRIAL_ERROR_STALE, '目标状态已变化，未清除试读进度');
        }
        const reBinding = await host.resolveWorkspace(cwd);
        if (reBinding === undefined || reBinding.workspaceId !== binding.workspaceId
            || reBinding.canonicalPath !== binding.canonicalPath || reBinding.status !== 'ok') {
            return failure(TRIAL_ERROR_STALE, '工作区状态已变化，未清除试读进度');
        }
        let reRows;
        try {
            reRows = await findBook(scope);
        }
        catch (error) {
            return storageFailure(error);
        }
        const current = reRows[0];
        if (reRows.length !== 1 || current === undefined || current.key !== found.key
            || !sameStoredRecord(current.record, found.record)) {
            return failure(TRIAL_ERROR_CONFLICT, '试读进度已变化，未清除；请重新确认');
        }
        try {
            const refused = await host.withBooks(async (books) => {
                if (disposed)
                    return failure(TRIAL_ERROR_UNAVAILABLE, '试读进度存储暂不可用，未变更任何进度');
                if (!active(agent, cwd, signal))
                    return failure(TRIAL_ERROR_DECLINED, '操作已取消');
                const check = await resolveBookScope(callCtx, scope.projectDir);
                const ws = await host.resolveWorkspace(cwd);
                const now = matchingBooks(books, scope);
                const row = now[0];
                if (!check.ok || check.value.key !== scope.key || check.value.projectIdentity !== scope.projectIdentity
                    || ws?.workspaceId !== binding.workspaceId || ws.canonicalPath !== binding.canonicalPath
                    || ws.status !== 'ok' || now.length !== 1 || !row || row.key !== found.key
                    || !sameStoredRecord(row.record, found.record)) {
                    return failure(TRIAL_ERROR_CONFLICT, '进度已变化，未清除');
                }
                await books.remove(found.key, found.record.revisionCount);
                advance(scope);
                return undefined;
            });
            if (refused !== undefined)
                return refused;
        }
        catch (error) {
            return storageFailure(error);
        }
        return { ok: true, action: 'forget', forgotten: true, formalStateWritten: false };
    };
    const tool = {
        name: TRIAL_PROGRESS_TOOL,
        description: '普通写作试读进度（仅试读，不登记、不采用、不改正式稿）：remember 在作者选择后记住本次已交付的某一版首章，resume 换会话读回当前试读章原文（包括经续章试读推进后的当前章），forget 经作者确认后一次清除本机试读进度。只接受 action 与可选 projectDir；版本与选择只由宿主问答决定，工具参数不能代选。没有作者许可不持久化；清除不删原聊天。',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: {
                    type: 'string',
                    enum: [...TRIAL_PROGRESS_ACTIONS],
                    description: 'remember=记住当前已交付的首章试稿；resume=读回当前试读章原文；forget=清除本书试读进度',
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
            if (!TRIAL_PROGRESS_ACTIONS.includes(action)) {
                throw new ToolArgsError('action 只能是 remember、resume 或 forget');
            }
            const runtime = requireRuntime(ctx, exec);
            const agent = runtime.agent;
            if (agent.session.header?.origin === 'subagent') {
                return toJson(failure(TRIAL_ERROR_DECLINED, '试读进度只在根会话操作；子会话不能记住、恢复或清除进度'));
            }
            const callCtx = await callContext(runtime);
            const projectDirArg = optionalString(parsed, 'projectDir');
            let scope;
            if (action === 'remember') {
                // 旧首章 remember 仍只用于未登记项目；已登记项目不得静默转为试读首章。
                const scopeResult = await openingScope(callCtx, projectDirArg);
                if ('ok' in scopeResult)
                    return toJson(mappedScopeFailure(scopeResult));
                scope = scopeResult;
            }
            else {
                // resume / forget 需要覆盖已登记正式接点上的试读记录；目录与作用域核验同源。
                const scopeResult = await resolveBookScope(callCtx, projectDirArg);
                if (!scopeResult.ok) {
                    if (scopeResult.code === 'invalid')
                        return toJson(failure(TRIAL_ERROR_INVALID, '项目目录不合法'));
                    return toJson(failureFromBookCode(scopeResult.code));
                }
                scope = scopeResult.value;
            }
            const cwd = runtime.workingDirectory.get(agent.session);
            const binding = await host.resolveWorkspace(cwd);
            if (binding === undefined) {
                return toJson(failure(TRIAL_ERROR_UNAVAILABLE, '当前宿主缺少工作区登记，无法核对试读进度范围'));
            }
            if (binding.status !== 'ok') {
                return toJson(failure(TRIAL_ERROR_STALE, '当前工作区目录不可用，不能读写试读进度'));
            }
            if (!active(agent, cwd, exec.signal))
                return toJson(failure(TRIAL_ERROR_DECLINED, '操作已取消'));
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
            // resume：同一书位适配读回当前章（v1 首章只读映射或 v2 连续记录），复核后交付原文；
            // 不加载资料内容，不改写任何记录。成功字段与旧 resume 相同。
            const restored = await books.current(exec, projectDirArg);
            if (!restored.ok)
                return toJson(failureFromBookCode(restored.code));
            const chapter = restored.value.selected.chapter;
            return toJson({
                ok: true,
                action: 'resume',
                chapterTitle: chapter.title,
                text: chapter.text,
                revision: chapter.revision,
                formalStateWritten: false,
            });
        },
        presentCall: args => genericCard('首章试读进度', args),
    };
    const dispose = () => {
        disposed = true;
        selection.release();
        void host.dispose();
    };
    return {
        tool,
        books,
        observer: {
            noteReviewPass: event => selection.noteReviewPass(event),
            noteReviewBlocked: (scope, draft) => selection.noteReviewBlocked(scope, draft),
            notePreview: event => selection.notePreview(event),
        },
        dispose,
    };
}
