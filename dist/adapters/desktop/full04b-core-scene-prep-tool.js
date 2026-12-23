/**
 * 全线 04B｜普通写作的长篇构思与本场备料：唯一新增的主笔侧工具 `writing_scene_prep`。
 *
 * - 会话内有效：只在内存保留构思/已确认备料；不写盘、不登记、不选版、不采用、不派发演员。
 * - 独立开关 `scenePrep`（缺省关闭）；仅随普通 writing 预设显式接入；尊重 omitTools 与失败释放。
 * - 唯一跨入口动作：作者逐条确认后，把本场备料装进原 `writing_entry_scene` 状态机；
 *   之后的 rehearse/respond/freeze(retain) 仍由原入口、原授权问答与原执行器负责。
 * - 资料来自作者已选 Markdown（先取得只读许可）或口头；无资料不搜目录、不猜编年史。
 */
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { stat as statPath } from 'node:fs/promises';
import { PROJECT_DIR_PROPERTY, ToolArgsError, argsRecord, callContext, genericCard, optionalString, renderFailure, renderLines, requireRuntime, requiredString, toJson, } from './tools.js';
import { normalizeProjectDir, normalizeRelativePath } from '../../domain/project.js';
import { canonicalEntryBrief, entryQuoteProblem, entryReservedTextConflict, entrySceneProjection, validateEntryBrief, } from '../../domain/entry-scene.js';
import { applyFull04bConception, full04bConceptionMissing } from '../../application/full04b-a-conception.js';
import { buildFull04bCast } from '../../application/full04b-b-life.js';
import { buildFull04bWorld } from '../../application/full04b-c-world.js';
import { deriveFull04bConsequences } from '../../application/full04b-d-consequences.js';
import { SCENE_PREP_ACTIONS, SCENE_PREP_CANCEL, SCENE_PREP_CONFIRM_BRIEF, SCENE_PREP_CONFIRM_READ, SCENE_PREP_LIMITS, SCENE_PREP_QUESTION_BRIEF, SCENE_PREP_QUESTION_READ, SCENE_PREP_TOOL, renderScenePrepDetail, renderScenePrepReadDetail, renderScenePrepResult, scenePrepBookStamp, scenePrepCounts, scenePrepSelectionOf, } from '../../application/full04b-core-prep.js';
export { SCENE_PREP_TOOL };
const MAX_ACTIVE_RECORDS = 8;
const MAX_ACTION_RECORDS = 256;
const ACTION_KEYS = {
    conceive: new Set([
        'action', 'projectDir', 'intent', 'premise', 'fixed', 'delegated', 'reserved', 'unrevealed',
        'tentative', 'direction', 'focus', 'protagonist', 'authorChanged',
    ]),
    prepare: new Set(['action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'scene', 'dialogueMode']),
    view: new Set(['action', 'projectDir']),
    forget: new Set(['action', 'projectDir']),
};
const SCENE_KEYS = new Set([
    'at', 'place', 'day', 'people', 'life', 'reach', 'space', 'world', 'consequences', 'claims', 'bookProtagonist',
    'dialogueMode',
]);
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
function sha256(text) {
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}
function sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
function failure(code, message) {
    return { ok: false, code, message };
}
function failureFromEntry(code, message) {
    switch (code) {
        case 'entry_scene_declined':
            return failure('scene_prep_declined', message);
        case 'entry_scene_conflict':
            return failure('scene_prep_conflict', message);
        case 'entry_scene_stale':
            return failure('scene_prep_stale', message);
        case 'entry_scene_unavailable':
            return failure('scene_prep_unavailable', message);
        default:
            return failure('scene_prep_invalid', message);
    }
}
function failureFromDomain(code, message) {
    const text = message !== undefined && message.length > 0 ? message : '本场备料未通过检查；未确认、未派发';
    switch (code) {
        case 'conflict':
            return failure('scene_prep_conflict', text);
        case 'stale':
        case 'scope':
        case 'blocked':
            return failure('scene_prep_stale', text);
        case 'declined':
            return failure('scene_prep_declined', text);
        case 'unavailable':
            return failure('scene_prep_unavailable', text);
        case 'limit':
            return failure('scene_prep_invalid', text);
        default:
            return failure('scene_prep_invalid', text);
    }
}
function cleanLabel(value, max) {
    if (typeof value !== 'string')
        return undefined;
    if (value.trim().length === 0 || value.length > max)
        return undefined;
    if (/[\p{Cc}\u2028\u2029]/u.test(value))
        return undefined;
    return value;
}
function cleanName(value) {
    if (typeof value !== 'string')
        return undefined;
    if (value.length === 0 || value.length > 80 || value.trim() !== value)
        return undefined;
    if (/[\p{Cc}\u2028\u2029]/u.test(value))
        return undefined;
    return value;
}
function isSafeDay(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function normalizeLf(value) {
    return value.replace(/\r\n?/g, '\n');
}
async function pathFingerprint(canonicalPath) {
    if (canonicalPath === undefined || canonicalPath.length === 0)
        return undefined;
    try {
        const info = await statPath(canonicalPath);
        return [
            String(info.dev), String(info.ino), String(Math.trunc(info.birthtimeMs)),
            String(Math.trunc(info.ctimeMs)), String(Math.trunc(info.mtimeMs)), String(info.size),
        ].join(':');
    }
    catch {
        return undefined;
    }
}
async function readWorkspaceRegistration(ctx, cwd) {
    const registry = asRecord(ctx.get('workspaceRegistry'));
    const resolveByPath = registry?.resolveByPath;
    if (typeof resolveByPath !== 'function')
        return undefined;
    try {
        const raw = await resolveByPath.call(registry, cwd);
        const info = asRecord(raw);
        if (info === undefined)
            return undefined;
        const id = info.id;
        const path = info.path;
        const status = info.status;
        if (typeof id !== 'string' || id.length === 0 || typeof path !== 'string' || path.length === 0)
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
        if (resolved !== 'ok')
            return undefined;
        return { id, path };
    }
    catch {
        return undefined;
    }
}
/** 方向和镜头可自由修改。既有作者条件只能在本次宿主确认后撤回，模型的声明不是回执。 */
function anchorLines(state) {
    return [
        `主角：${state.protagonist ?? '未定'}（${state.protagonistBasis === 'author' ? '作者指定' : '未指定或委托'}）`,
        `作者原话：${state.premise ?? '未记录'}`,
        `已定：${state.fixed.join('；') || '无'}`,
        `委托：${state.delegated.join('；') || '无'}`,
        `保留未定：${state.reserved.join('；') || '无'}`,
        `已定未揭：${state.unrevealed.join('；') || '无'}`,
        ...(state.direction?.origin === 'author' ? [`作者指定方向：${state.direction.text}`] : []),
    ].join('\n');
}
function touchesAnchors(before, after) {
    if (before.protagonistBasis === 'author' && before.protagonist !== after?.protagonist)
        return true;
    if (before.premise !== null && before.premise !== after?.premise)
        return true;
    if (before.direction?.origin === 'author' && !isDeepStrictEqual(before.direction, after?.direction))
        return true;
    return ['fixed', 'delegated', 'reserved', 'unrevealed'].some(key => before[key].some(line => !after?.[key].includes(line)));
}
function sameScope(left, right) {
    return left.key === right.key && left.mode === right.mode && left.bookEpoch === right.bookEpoch
        && left.hasOpeningDraft === right.hasOpeningDraft && isDeepStrictEqual(left.stamp, right.stamp)
        && isDeepEqualSelection(scenePrepSelectionOf(left.book), scenePrepSelectionOf(right.book));
}
function askConfirm(ctx, spec, agent, signal) {
    return (async () => {
        if (signal.aborted)
            return 'declined';
        const service = asRecord(ctx.get('userQuestions'));
        const ask = service?.ask;
        if (typeof ask !== 'function')
            return 'unavailable';
        let raw;
        try {
            raw = await ask.call(service, {
                questions: [{
                        id: spec.id,
                        question: spec.question,
                        detail: spec.detail,
                        options: [{ label: spec.confirm }, { label: SCENE_PREP_CANCEL }],
                        multiSelect: false,
                    }],
                agent,
                signal,
            });
        }
        catch (error) {
            if (signal.aborted)
                return 'declined';
            const text = error instanceof Error ? `${error.name} ${error.message}`.toLowerCase() : '';
            if (/(cancel|abort|dismiss|close|reject|refuse|deny|decline|busy)/u.test(text))
                return 'declined';
            return 'unavailable';
        }
        if (signal.aborted)
            return 'declined';
        const answers = asRecord(raw)?.answers;
        if (!Array.isArray(answers) || answers.length !== 1)
            return 'declined';
        const answer = asRecord(answers[0]);
        if (answer === undefined || answer.id !== spec.id)
            return 'declined';
        const selected = answer.selected;
        if (!Array.isArray(selected) || selected.length !== 1 || typeof selected[0] !== 'string')
            return 'declined';
        if (answer.custom !== undefined && answer.custom !== '')
            return 'declined';
        return selected[0] === spec.confirm ? 'confirmed' : 'declined';
    })();
}
/** 只核世界材料里可选的 quote 字段：有 quote 就必须在已读 Markdown 原文逐字出现；无原文不能声称引文。 */
function worldQuoteProblem(world, sourceText) {
    if (world === undefined)
        return undefined;
    const record = asRecord(world);
    if (record === undefined)
        return '世界材料必须是对象；未确认、未派发';
    const lists = ['roads', 'rules', 'facts', 'notices', 'stays'];
    const source = sourceText === undefined ? undefined : normalizeLf(sourceText);
    for (const key of ['world', ...lists]) {
        const list = key === 'world' ? [record] : record[key];
        if (!Array.isArray(list))
            continue;
        for (const item of list) {
            const row = asRecord(item);
            if (row === undefined || row.quote === undefined)
                continue;
            if (typeof row.quote !== 'string' || row.quote.trim().length === 0) {
                return '世界材料有空白引文；未确认、未派发';
            }
            if (source === undefined) {
                return '没有所选 Markdown 原文时，世界材料不能声称逐字引文；请改标为口头整理或不带 quote';
            }
            if (!source.includes(normalizeLf(row.quote))) {
                return '世界材料有引文未能在所选 Markdown 中逐字找到；未确认、未派发';
            }
        }
    }
    return undefined;
}
/** 去掉确认前的「同类模板空项」：只接受和该动作无关、但严格为空的占位，不静默接受实义数据。 */
function dropEmptyTemplateFields(action, args) {
    const allowed = ACTION_KEYS[action];
    const out = {};
    for (const [key, value] of Object.entries(args)) {
        if (allowed.has(key)) {
            out[key] = value;
            continue;
        }
        const empty = (typeof value === 'string' && value === '')
            || (Array.isArray(value) && value.length === 0)
            || value === null;
        if ((empty || (key === 'authorChanged' && value === false))
            && Object.values(ACTION_KEYS).some(keys => keys.has(key)))
            continue;
        throw new ToolArgsError(`动作 ${action} 不接受参数 ${key}；未执行`);
    }
    return out;
}
// 不在入口“清洗掉”错类型的载荷；已知字段的互斥关系仍由领域层严格判断。
const LIFE_KEYS = new Set(['holder', 'at', 'kind', 'text', 'basis', 'quote', 'heard', 'origin',
    'sourceKnown', 'meaningKnown', 'belief', 'debtKind', 'role', 'counterparty', 'status']);
export function createScenePrepTool(ctx, options) {
    const entry = options.entry;
    const fullCastEnabled = options.fullCastDialogue === true;
    const records = new Map();
    const actions = new Map();
    const inFlight = new Map();
    const pendingScopes = new Set();
    let disposed = false;
    const dispose = () => {
        if (disposed)
            return;
        disposed = true;
        records.clear();
        actions.clear();
        inFlight.clear();
        pendingScopes.clear();
    };
    let serial = 0;
    const clearPrepared = (key, record) => {
        if (record.prepared !== null)
            entry.prepared.drop(key, record.prepared.briefId);
        record.prepared = null;
        record.token = ++serial;
    };
    const recordOf = (key) => {
        let record = records.get(key);
        if (!record) {
            if (records.size >= MAX_ACTIVE_RECORDS) {
                const victim = [...records].find(([id]) => !pendingScopes.has(id));
                if (!victim)
                    throw new Error('正在处理的构思过多');
                clearPrepared(victim[0], victim[1]);
                records.delete(victim[0]);
            }
            record = { token: ++serial, conception: null, conceptionMode: null, prepared: null };
            records.set(key, record);
        }
        return record;
    };
    const snapshotScope = async (runtime, exec, projectDir) => {
        const inspected = await entry.prepared.inspect(exec, projectDir);
        if (!inspected.ok)
            return { ok: false, value: failureFromEntry(inspected.code, inspected.message) };
        let cwd;
        try {
            cwd = runtime.workingDirectory.get(runtime.agent.session);
        }
        catch {
            return { ok: false, value: failure('scene_prep_unavailable', '无法确认当前会话工作区；未读取或写入任何内容') };
        }
        if (inspected.value.cwd !== cwd) {
            return { ok: false, value: failure('scene_prep_unavailable', '当前会话工作目录与书位检查不一致；未使用任何材料') };
        }
        const registration = await readWorkspaceRegistration(ctx, cwd);
        if (registration === undefined || registration.id !== inspected.value.workspaceId) {
            return { ok: false, value: failure('scene_prep_unavailable', '当前宿主缺少可核的工作区登记身份；未使用任何材料') };
        }
        let callCtx;
        try {
            callCtx = await callContext(runtime);
        }
        catch {
            return { ok: false, value: failure('scene_prep_unavailable', '无法读取当前工作区；未使用任何材料') };
        }
        let root;
        try {
            root = await callCtx.workspace.identityOf('.');
        }
        catch {
            return { ok: false, value: failure('scene_prep_unavailable', '无法确认工作区身份；未使用任何材料') };
        }
        if (!root.ok)
            return { ok: false, value: failure('scene_prep_unavailable', '无法确认工作区身份；未使用任何材料') };
        return { ok: true, value: { info: inspected.value, workspaceRegistration: registration, rootIdentity: root.identity } };
    };
    // 换章只使当前场失效；明确回到无书位时不把另一本书的旧构思带回来。
    const syncRecord = async (record, scope, exec, verifySource = false) => {
        const { mode, key, book } = scope.info;
        if (record.conceptionMode === 'continuation' && mode === 'opening') {
            record.conception = null;
            record.conceptionMode = null;
            clearPrepared(key, record);
            return;
        }
        const stored = record.prepared;
        if (stored && (stored.bookStamp !== scenePrepBookStamp(mode, scenePrepSelectionOf(book))
            || (verifySource && !await entry.prepared.live(exec, key, stored.briefId)))) {
            if (!exec.signal.aborted && record.prepared === stored)
                clearPrepared(key, record);
        }
    };
    const confirmAnchors = async (before, after, scope, runtime, exec, projectDir) => {
        const detail = `当前设定\n${anchorLines(before)}\n\n` + (after === null
            ? '只清除本会话构思和临时备料，不删除正文或试读进度。'
            : `改后设定\n${anchorLines(after)}\n请核对保留的条件是否仍适用于主角。`) + '\n取消则维持原状。';
        if (detail.length > SCENE_PREP_LIMITS.detail)
            return failure('scene_prep_invalid', '设定过长，无法完整展示变动；未修改');
        const question = after === null
            ? { id: 'scene-prep-clear', question: '清除本会话已经确定的设定和备料吗？', confirm: '清除本会话构思' }
            : { id: 'scene-prep-amend', question: '是否按下面的差异改定作者设定？', confirm: '确认改定' };
        const answer = await askConfirm(ctx, { ...question, detail }, runtime.agent, exec.signal);
        if (answer !== 'confirmed' || disposed || exec.signal.aborted) {
            return failure(answer === 'unavailable' ? 'scene_prep_unavailable' : 'scene_prep_declined', '未获作者确认；原设定不变');
        }
        const current = await snapshotScope(runtime, exec, projectDir);
        if (disposed || exec.signal.aborted || !current.ok || !sameScope(scope.info, current.value.info)) {
            return failure('scene_prep_stale', '确认期间作品或书位变化；未改动设定');
        }
        return undefined;
    };
    const sourceRead = async (scope, runtime, exec, projectDir, sourcePathInput, meta) => {
        const normalized = normalizeRelativePath(sourcePathInput);
        if (!normalized.ok)
            return { ok: false, value: failure('scene_prep_invalid', '来源 Markdown 路径必须是工作区相对路径') };
        const path = normalized.path;
        if (path.split('/').some(part => part.toLowerCase() === '.writing')) {
            return { ok: false, value: failure('scene_prep_invalid', '来源 Markdown 不能位于 .writing 内部') };
        }
        if (!/\.md$/iu.test(path)) {
            return { ok: false, value: failure('scene_prep_invalid', '本场只接受工作区中一份 Markdown（.md）作为已定来源') };
        }
        try {
            const callCtx = await callContext(runtime);
            const workspace = callCtx.workspace;
            const identity = await workspace.identityOf(path);
            if (!identity.ok)
                return { ok: false, value: failure('scene_prep_invalid', '无法定位来源 Markdown') };
            const rootBase = scope.rootIdentity.replace(/\/+$/u, '');
            if (!identity.identity.startsWith(`${rootBase}/`)) {
                return { ok: false, value: failure('scene_prep_invalid', '来源 Markdown 必须在当前工作区内') };
            }
            const stat = await workspace.stat(path);
            if (!stat.ok || !stat.exists || stat.kind !== 'file') {
                return { ok: false, value: failure('scene_prep_invalid', '来源 Markdown 不存在或不是普通文件') };
            }
            const originalFingerprint = await pathFingerprint(identity.canonicalPath);
            const detail = renderScenePrepReadDetail({
                path, owner: meta.owner, cutoff: meta.cutoff, at: meta.at,
                protagonist: meta.protagonist, people: meta.people,
            });
            const answer = await askConfirm(ctx, {
                id: SCENE_PREP_QUESTION_READ,
                question: '允许本场只读使用这份 Markdown 备料来源吗？',
                detail,
                confirm: SCENE_PREP_CONFIRM_READ,
            }, runtime.agent, exec.signal);
            if (disposed || exec.signal.aborted)
                return { ok: false, value: failure('scene_prep_declined', '操作已取消；未读取正文、未确认本场备料') };
            if (answer === 'unavailable')
                return { ok: false, value: failure('scene_prep_unavailable', '作者问答不可用；未读取正文、未确认本场备料') };
            if (answer !== 'confirmed')
                return { ok: false, value: failure('scene_prep_declined', '作者未允许只读这份 Markdown；未读取正文、未确认本场备料') };
            // 读之前再核同一路径身份未变；读后核文本哈希与路径身份稳定。
            const current = await snapshotScope(runtime, exec, projectDir);
            const identityAgain = await workspace.identityOf(path);
            const statAgain = await workspace.stat(path);
            if (!current.ok || !sameScope(scope.info, current.value.info) || !identityAgain.ok
                || identityAgain.identity !== identity.identity || !statAgain.ok || !statAgain.exists
                || statAgain.version !== stat.version || await pathFingerprint(identityAgain.canonicalPath) !== originalFingerprint
                || disposed || exec.signal.aborted) {
                return { ok: false, value: failure('scene_prep_stale', '读取许可等待期间来源路径已变化；旧许可失效，未读取正文') };
            }
            const read = await workspace.readText(path);
            if (!read.ok)
                return { ok: false, value: failure('scene_prep_invalid', '来源 Markdown 无法作为文本读取') };
            if (Buffer.byteLength(read.text, 'utf8') > SCENE_PREP_LIMITS.sourceBytes) {
                return { ok: false, value: failure('scene_prep_invalid', '来源 Markdown 超过 512 KiB 限制；请缩小材料后重试') };
            }
            const after = await workspace.identityOf(path);
            if (!after.ok || after.identity !== identity.identity) {
                return { ok: false, value: failure('scene_prep_stale', '读取来源时路径身份发生变化；未使用') };
            }
            const afterStat = await workspace.stat(path);
            if (!afterStat.ok || afterStat.exists !== true || (stat.version !== undefined && afterStat.version !== stat.version)) {
                return { ok: false, value: failure('scene_prep_stale', '读取来源时文件版本发生变化；未使用') };
            }
            const fingerprint = await pathFingerprint(after.canonicalPath);
            if (fingerprint !== originalFingerprint) {
                return { ok: false, value: failure('scene_prep_stale', '读取时资料已更改；未使用') };
            }
            return {
                ok: true,
                value: {
                    kind: 'markdown', path, revision: sha256(read.text), owner: meta.owner, cutoff: meta.cutoff, text: read.text,
                    identity: after.identity, canonicalPath: after.canonicalPath,
                    ...(fingerprint === undefined ? {} : { fingerprint }),
                    ...(stat.version === undefined ? {} : { statVersion: stat.version }),
                },
            };
        }
        catch {
            return { ok: false, value: failure('scene_prep_unavailable', '来源 Markdown 暂不可读；未使用') };
        }
    };
    const scopeKeyOf = (info) => info.key;
    const prepareAction = async (parsed, exec, runtime, scope, projectDir) => {
        const record = recordOf(scopeKeyOf(scope.info));
        await syncRecord(record, scope, exec);
        let conception = record.conception;
        const sceneRaw = asRecord(parsed.scene);
        if (sceneRaw === undefined)
            return failure('scene_prep_invalid', 'prepare 需要 scene 对象；未确认、未派发');
        for (const key of Object.keys(sceneRaw)) {
            if (!SCENE_KEYS.has(key))
                return failure('scene_prep_invalid', `scene 含未知字段 ${key}；未确认、未派发`);
        }
        const sceneMode = sceneRaw.dialogueMode;
        if (parsed.dialogueMode !== undefined && sceneMode !== undefined && parsed.dialogueMode !== sceneMode) {
            return failure('scene_prep_invalid', 'dialogueMode 不能同时在顶层与 scene 里给出不同值；未确认、未派发');
        }
        const dialogueMode = parsed.dialogueMode ?? sceneMode;
        if (dialogueMode !== undefined && dialogueMode !== '' && dialogueMode !== 'inherit' && dialogueMode !== 'full-cast') {
            throw new ToolArgsError('dialogueMode 只能是 full-cast（显式开启全人物对白）或 inherit（沿用旧行为）');
        }
        if (!fullCastEnabled && dialogueMode !== undefined && dialogueMode !== '') {
            return failure('scene_prep_invalid', '当前普通预设未开启全人物对白开关；不能使用 dialogueMode');
        }
        const at = cleanLabel(sceneRaw.at, 200);
        const place = cleanLabel(sceneRaw.place, 200);
        const day = sceneRaw.day;
        if (at === undefined || place === undefined)
            return failure('scene_prep_invalid', 'scene.at 与 scene.place 必须是 1–200 字单行文本');
        if (!isSafeDay(day))
            return failure('scene_prep_invalid', 'scene.day 必须是非负安全整数日');
        const peopleRaw = sceneRaw.people;
        if (!Array.isArray(peopleRaw) || peopleRaw.length === 0)
            return failure('scene_prep_invalid', 'scene.people 至少需要一位在场人物');
        if (peopleRaw.length > SCENE_PREP_LIMITS.people)
            return failure('scene_prep_invalid', `scene.people 最多 ${String(SCENE_PREP_LIMITS.people)} 位`);
        const people = [];
        const seenPeople = new Set();
        for (const raw of peopleRaw) {
            const name = cleanName(raw);
            if (name === undefined)
                return failure('scene_prep_invalid', 'scene.people 的每一项必须是 1–80 字、无首尾空白的姓名');
            if (seenPeople.has(name))
                return failure('scene_prep_invalid', 'scene.people 不能重复');
            seenPeople.add(name);
            people.push(name);
        }
        let bookProtagonist;
        if (sceneRaw.bookProtagonist !== undefined) {
            bookProtagonist = cleanName(sceneRaw.bookProtagonist);
            if (bookProtagonist === undefined)
                return failure('scene_prep_invalid', 'scene.bookProtagonist 必须是 1–80 字姓名');
        }
        if (conception === null) {
            const fallback = bookProtagonist ?? null;
            if (fallback === null) {
                return failure('scene_prep_invalid', '还没有构思记录；请先 conceive（作者原话、已定条件），或为本场明确给出 scene.bookProtagonist');
            }
            const seeded = applyFull04bConception(null, {
                intent: 'scene', protagonist: { name: fallback, basis: 'delegated' },
            });
            if (!seeded.ok)
                return failureFromDomain(seeded.code, seeded.message);
            conception = seeded.value;
        }
        else if (conception.protagonist === null && bookProtagonist !== undefined) {
            const seeded = applyFull04bConception(conception, { protagonist: { name: bookProtagonist, basis: 'delegated' } });
            if (!seeded.ok)
                return failureFromDomain(seeded.code, seeded.message);
            conception = seeded.value;
        }
        const chosenProtagonist = bookProtagonist ?? conception.protagonist;
        if (chosenProtagonist === null) {
            return failure('scene_prep_invalid', '本场备料缺少全书主角；请先在 conceive 记录作者定下的主角');
        }
        if (bookProtagonist !== undefined && conception.protagonist !== null && bookProtagonist !== conception.protagonist) {
            return failure('scene_prep_conflict', '全书主角已定；本场不能借 bookProtagonist 换成另一个人（主角可以不在场，但书的主角不变）');
        }
        if (scope.info.mode === 'opening' && scope.info.hasOpeningDraft) {
            return failure('scene_prep_conflict', '本会话已有首章试稿；不能再用演员照演已写稿件。请先完成当前试稿，或明确放弃后再从先试演开始');
        }
        if (sceneRaw.reach !== undefined && sceneRaw.space !== undefined) {
            return failure('scene_prep_invalid', 'scene.reach 与 scene.space 只能给一种，避免两套可达口径打架');
        }
        const reachInput = sceneRaw.reach;
        if (reachInput !== undefined) {
            if (!Array.isArray(reachInput) || reachInput.length > SCENE_PREP_LIMITS.reachRows) {
                return failure('scene_prep_invalid', `scene.reach 必须是不超过 ${String(SCENE_PREP_LIMITS.reachRows)} 行的数组`);
            }
        }
        // 来源：没有 sourcePath 时绝不搜索目录，也不读取任何文件。
        const owner = optionalString(parsed, 'owner') ?? '作者';
        const cutoff = optionalString(parsed, 'cutoff') ?? '本场备料前';
        if (cleanLabel(owner, 200) === undefined || cleanLabel(cutoff, 200) === undefined) {
            return failure('scene_prep_invalid', 'owner 与 cutoff 必须是 1–200 字单行文本');
        }
        const sourcePathInput = optionalString(parsed, 'sourcePath');
        let source;
        let sourceText;
        if (sourcePathInput !== undefined) {
            if (sourcePathInput.trim().length === 0) {
                return failure('scene_prep_invalid', 'sourcePath 必须是非空的工作区相对 Markdown 路径；没有文件请省略 sourcePath');
            }
            const read = await sourceRead(scope, runtime, exec, projectDir, sourcePathInput, {
                owner, cutoff, at, protagonist: chosenProtagonist, people,
            });
            if (!read.ok)
                return read.value;
            source = read.value;
            sourceText = read.value.text;
        }
        else {
            source = { kind: 'oral', revision: '', owner, cutoff };
        }
        const scopeAfterRead = await snapshotScope(runtime, exec, projectDir);
        if (!scopeAfterRead.ok)
            return scopeAfterRead.value;
        const scopeNow = scopeAfterRead.value;
        if (scopeNow.info.key !== scope.info.key || scopeNow.info.mode !== scope.info.mode
            || scopeNow.info.bookEpoch !== scope.info.bookEpoch) {
            return failure('scene_prep_stale', '读取/确认材料期间书位或工作区已变化；旧许可失效，请重新开始本场');
        }
        const bookNow = scopeNow.info.book;
        const selection = scopeNow.info.mode === 'continuation' ? scenePrepSelectionOf(bookNow) : null;
        if (scopeNow.info.mode === 'continuation' && (bookNow === undefined || selection === null)) {
            return failure('scene_prep_stale', '当前书位没有可用的已选稿；未确认、未派发');
        }
        // 世界/历史/空间：C 线真实 evolveHistory + findRoute + 空间矩阵。
        const worldCheck = worldQuoteProblem(sceneRaw.world, sourceText);
        if (worldCheck !== undefined)
            return failure('scene_prep_invalid', worldCheck);
        const worldResult = buildFull04bWorld({
            through: day, place, people, bookProtagonist: chosenProtagonist,
            ...(sceneRaw.world === undefined ? {} : { world: sceneRaw.world }),
            ...(sceneRaw.space === undefined ? {} : { space: sceneRaw.space }),
        }, 'scene');
        if (!worldResult.ok)
            return failureFromDomain(worldResult.code, worldResult.message);
        const world = worldResult.value;
        // D 线：已选稿后果（逐字对齐宿主当前已选章文本）。
        let selectedSnapshot = null;
        if (scopeNow.info.mode === 'continuation' && bookNow !== undefined) {
            const chapter = bookNow.selected.chapter;
            selectedSnapshot = {
                order: chapter.order, title: chapter.title, text: chapter.text,
                revision: chapter.revision, generation: bookNow.selected.generation,
            };
        }
        const consequencesRaw = sceneRaw.consequences === undefined ? [] : sceneRaw.consequences;
        const claimsRaw = sceneRaw.claims === undefined ? [] : sceneRaw.claims;
        if (!Array.isArray(consequencesRaw) || consequencesRaw.length > SCENE_PREP_LIMITS.consequences) {
            return failure('scene_prep_invalid', `scene.consequences 必须是不超过 ${String(SCENE_PREP_LIMITS.consequences)} 条的数组`);
        }
        if (!Array.isArray(claimsRaw) || claimsRaw.length > SCENE_PREP_LIMITS.claims) {
            return failure('scene_prep_invalid', `scene.claims 必须是不超过 ${String(SCENE_PREP_LIMITS.claims)} 条的数组`);
        }
        const consequenceResult = deriveFull04bConsequences({
            selected: selectedSnapshot,
            ...(sourceText === undefined ? {} : { materialText: sourceText }),
            consequences: consequencesRaw,
            claims: claimsRaw,
            day,
            people,
            bookProtagonist: chosenProtagonist,
        }, sha256);
        if (!consequenceResult.ok)
            return failureFromDomain(consequenceResult.code, consequenceResult.message);
        const consequenceView = consequenceResult.value;
        // B 线：本人生活台账（含后果与确收消息）；先按 holder + at 过滤，再逐人取材。
        const rawLife = sceneRaw.life === undefined ? [] : sceneRaw.life;
        if (!Array.isArray(rawLife) || rawLife.length > 512) {
            return failure('scene_prep_invalid', 'scene.life 必须是不超过 512 条的数组');
        }
        const normalizedSource = sourceText === undefined ? undefined : normalizeLf(sourceText);
        for (const raw of rawLife) {
            const row = asRecord(raw);
            if (!row || Object.keys(row).some(k => !LIFE_KEYS.has(k))) {
                return failure('scene_prep_invalid', '人物材料形状或字段不正确；未使用');
            }
            // 手填生活条目不能借已选章文本冒充 Markdown 引文，缺席主角也要校核。
            if (normalizedSource !== undefined && typeof row.at === 'number' && row.at <= day
                && (row.basis === 'fixed' || row.quote !== undefined)
                && (typeof row.quote !== 'string' || !row.quote.trim() || !normalizedSource.includes(normalizeLf(row.quote)))) {
                return failure('scene_prep_invalid', '人物材料与授权来源引文不符；当前已选章中的原句请通过后果条目提交');
            }
        }
        const receivedLedger = [];
        const relevantReceipts = Object.entries(world.receivedBy)
            .filter(([holder]) => holder === chosenProtagonist || seenPeople.has(holder));
        for (const [holder, rows] of relevantReceipts) {
            for (const row of rows) {
                receivedLedger.push({
                    holder, at: row.received, kind: 'history', text: row.fragment, basis: 'fixed', quote: row.fragment,
                });
            }
        }
        const mergedLife = [...rawLife, ...consequenceView.life, ...receivedLedger];
        const castResult = buildFull04bCast({
            bookProtagonist: chosenProtagonist,
            people,
            life: mergedLife,
            throughDay: day,
        });
        if (!castResult.ok)
            return failureFromDomain(castResult.code, castResult.message);
        const castPlan = castResult.value;
        // 作者锚点与 brief：已定 / 保留（含已定未揭）分开；未揭只在主笔锚点里出现，不进演员。
        const reservedForBrief = [...new Set([...conception.reserved, ...conception.unrevealed])];
        const briefInput = {
            at, place, protagonist: chosenProtagonist,
            locked: [...conception.fixed], reserved: reservedForBrief,
            people: castPlan.people.map(person => ({ name: person.name, life: [...person.life] })),
        };
        if (reachInput !== undefined) {
            briefInput.reach = reachInput;
        }
        else if (world.reach !== null) {
            briefInput.reach = world.reach.map(row => ({ ...row }));
        }
        const validated = validateEntryBrief(briefInput, { allowAbsentProtagonist: true });
        if (!validated.ok) {
            const mapped = validated.code === 'conflict' ? 'scene_prep_conflict'
                : validated.code === 'scope' ? 'scene_prep_stale' : 'scene_prep_invalid';
            return failure(mapped, validated.message);
        }
        const brief = validated.value;
        if (sourceText !== undefined) {
            const quoteProblem = entryQuoteProblem(brief, sourceText, selectedSnapshot === null ? [] : [selectedSnapshot.text]);
            if (quoteProblem !== undefined) {
                return failure('scene_prep_invalid', quoteProblem === 'missing_quote'
                    ? '有已定（fixed）材料缺少逐字来源引文；未确认、未派发。请补 quote，或改标为主笔提议/传闻/未知'
                    : '有来源引文未能在所选 Markdown 或当前已选稿中逐字找到；未确认、未派发');
            }
        }
        else if (consequenceView.life.length > 0) {
            // 口头无 Markdown 但来自宿主已选稿的后果自带 quote；无需 Markdown 引文核对。
        }
        let projection;
        try {
            projection = entrySceneProjection(brief);
            if (world.space !== undefined) {
                if (Object.values(world.space.at).some(spot => entryReservedTextConflict(spot, reservedForBrief))) {
                    return failure('scene_prep_conflict', '入场位置与作者保留项冲突；未确认、未派发');
                }
                projection = { ...projection, space: world.space };
            }
        }
        catch {
            return failure('scene_prep_invalid', '无法整理本场逐人材料；未确认、未派发');
        }
        // 构造与 edition 一致的场景（不调用 composeScene 的旧资料绑定；世界结果已经 C 线计算）。
        const editionSeed = sha256Hex(JSON.stringify([scope.info.key, chosenProtagonist, at, place, day]));
        const edition = scopeNow.info.mode === 'continuation' && bookNow !== undefined
            ? { ...bookNow.selected.chapter.edition }
            : {
                workspace: `prep-ws-${editionSeed.slice(0, 16)}`, book: `prep-book-${editionSeed.slice(16, 32)}`,
                line: 'prep-opening', version: `prep-v-${editionSeed.slice(32, 48)}`,
                world: `prep-w-${editionSeed.slice(48, 64)}`, anchors: `prep-a-${editionSeed.slice(0, 16)}`,
            };
        const protagonistInScene = people.includes(chosenProtagonist);
        // 入场只声明本场时点的实际在场人，不把全书主角或出生到今天的行踪编进来。
        const castRows = people.map(id => ({ id, born: 0, stays: [{ place, start: day, end: day }], details: [] }));
        const localForWriter = world.localFacts.map(fact => ({ at: fact.at, text: fact.text }));
        const scene = {
            request: {
                atlas: { edition: { ...edition }, places: [place], roads: [] },
                past: { edition: { ...edition }, through: day, initial: {}, rules: [], facts: [], notices: [] },
                cast: castRows,
                author: {
                    edition: { ...edition }, protagonist: chosenProtagonist,
                    locked: [...conception.fixed], delegated: [...conception.delegated], reserved: reservedForBrief,
                },
                exchange: {
                    edition: { ...edition }, through: day, place, people: [...people],
                    reach: projection.reach.map(row => ({ ...row })),
                    candidates: [], chosen: [], deliveries: [],
                },
            },
            lives: people.map(person => ({
                edition: { ...edition }, through: day, holder: person, place, entries: [],
            })),
            writer: {
                protagonist: chosenProtagonist, locked: [...conception.fixed], delegated: [...conception.delegated],
                reserved: reservedForBrief, local: localForWriter, partial: false,
            },
            entry: projection,
        };
        const book = scopeNow.info.mode === 'continuation' && bookNow !== undefined
            ? structuredClone(bookNow)
            : { opening: 'entry-no-chapter', carry: [] };
        if (source.kind === 'oral') {
            source.revision = sha256(JSON.stringify([
                canonicalEntryBrief(brief), conception.revision, selection?.revision ?? null, day, world.space, world.localFacts, world.notices,
            ]));
        }
        // 主笔可见视图（不含逐人 life；逐人材料只随已确认备料进本人请求）。
        const withheld = castPlan.withheld.map(row => ({ holder: row.holder, count: row.count }));
        const received = relevantReceipts.flatMap(([holder, rows]) => rows.map(row => ({ holder, id: row.id, fact: row.fact, fragment: row.fragment, received: row.received })));
        const protagonistThread = (castPlan.threads[chosenProtagonist] ?? []).map(item => ({
            at: item.at, kind: item.kind, text: item.text, basis: item.basis,
        }));
        const writer = {
            premise: conception.premise, intent: conception.intent,
            fixed: [...conception.fixed], delegated: [...conception.delegated], reserved: [...conception.reserved],
            unrevealed: [...conception.unrevealed], tentative: [...conception.tentative],
            direction: conception.direction, focus: conception.focus,
            protagonist: chosenProtagonist, protagonistBasis: conception.protagonistBasis ?? 'delegated',
            protagonistThread, localFacts: world.localFacts.map(fact => ({ id: fact.id, at: fact.at, text: fact.text })),
            received, balances: world.balances,
            changes: consequenceView.changes, plans: consequenceView.plans, judgments: consequenceView.judgments,
            claims: consequenceView.claims, olderClaims: consequenceView.olderClaims, withheld,
            notes: [
                '引文逐字出现只证明引字在原文/已选稿里出现，不证明据此概括、关系或结论成立；解释分歧由主笔/作者判断。',
                '逐人材料不在本回执里；确认后的备料只随各人自己的演员请求投递，演员费用与授权仍另问。',
                '未选稿、被弃演员回包、读者解读不在当前已选文本中，不能当作既成事实或后果依据。',
            ],
        };
        const counts = scenePrepCounts(brief);
        const detail = renderScenePrepDetail({
            brief, source: { kind: source.kind, ...(source.path === undefined ? {} : { path: source.path }),
                revision: source.revision, owner, cutoff },
            counts, conception, world,
            worldSupplied: sceneRaw.world !== undefined, spaceSupplied: sceneRaw.space !== undefined,
            consequences: consequencesRaw.length > 0 || claimsRaw.length > 0 ? consequenceView : null,
            selection, protagonistInScene, withheld,
        });
        if (detail.length > SCENE_PREP_LIMITS.detail) {
            return failure('scene_prep_invalid', '本场备料全文超过作者确认一次可完整展示的上限；请压缩材料后重提');
        }
        const briefId = `scene-prep-${sha256Hex(JSON.stringify([
            canonicalEntryBrief(brief), conception.revision, source.kind, source.path ?? null, source.revision,
            selection?.revision ?? null, day, world.space, world.localFacts, world.notices, consequenceView.changes,
            consequenceView.plans, consequenceView.judgments,
        ])).slice(0, 24)}`;
        const confirm = await askConfirm(ctx, {
            id: SCENE_PREP_QUESTION_BRIEF,
            question: source.kind === 'markdown'
                ? '确认这份本场备料与所引原文，并采用为本场试演资料吗？（尚未派发演员）'
                : '确认这份口头本场备料，并采用为本场试演资料吗？（尚未派发演员）',
            detail,
            confirm: SCENE_PREP_CONFIRM_BRIEF,
        }, runtime.agent, exec.signal);
        if (disposed || exec.signal.aborted)
            return failure('scene_prep_declined', '操作已取消；未确认本场备料、未派发演员');
        if (confirm === 'unavailable')
            return failure('scene_prep_unavailable', '作者问答不可用；未确认本场备料、未派发演员');
        if (confirm !== 'confirmed')
            return failure('scene_prep_declined', '作者未确认本场备料；未保留本场备料、未派发演员');
        const afterConfirm = await snapshotScope(runtime, exec, projectDir);
        if (!afterConfirm.ok)
            return afterConfirm.value;
        if (afterConfirm.value.info.key !== scope.info.key || afterConfirm.value.info.mode !== scope.info.mode
            || afterConfirm.value.info.bookEpoch !== scope.info.bookEpoch
            || !isDeepEqualSelection(scenePrepSelectionOf(afterConfirm.value.info.book), selection)) {
            return failure('scene_prep_stale', '确认期间书位或工作区已变化；旧确认失效，未保留本场备料、未派发演员');
        }
        const installed = {
            expected: scope.info,
            source: {
                kind: source.kind, revision: source.revision, owner, cutoff,
                ...(source.path === undefined ? {} : { path: source.path }),
                ...(source.text === undefined ? {} : { text: source.text }),
                ...(source.identity === undefined ? {} : { identity: source.identity }),
                ...(source.canonicalPath === undefined ? {} : { canonicalPath: source.canonicalPath }),
                ...(source.fingerprint === undefined ? {} : { fingerprint: source.fingerprint }),
                ...(source.statVersion === undefined ? {} : { statVersion: source.statVersion }),
            },
            brief, projection, book, scene, briefId,
            ...(dialogueMode === 'full-cast' || dialogueMode === 'inherit' ? { dialogueMode } : {}),
        };
        const installResult = await entry.prepared.install(exec, projectDir, installed);
        if (!installResult.ok)
            return failureFromEntry(installResult.code, installResult.message);
        const mode = scopeNow.info.mode;
        const stored = {
            briefId, mode, bookStamp: scenePrepBookStamp(mode, selection), conceptionRevision: conception.revision,
            selection, source: { kind: source.kind, ...(source.path === undefined ? {} : { path: source.path }), revision: source.revision },
            writer,
            scene: {
                at, place, day, people: [...people], protagonist: chosenProtagonist, protagonistInScene,
                ...(world.space === undefined ? {} : { space: world.space }),
                reach: brief.reach.map(row => ({ ...row })),
            },
            cast: brief.people.map(person => ({ name: person.name })),
            counts,
        };
        record.token = ++serial;
        record.prepared = stored;
        record.conception = conception;
        record.conceptionMode = mode;
        return {
            ok: true,
            action: 'prepare',
            formalStateWritten: false,
            briefId,
            mode,
            ...(fullCastEnabled && dialogueMode === 'full-cast' ? { dialogueMode: 'full-cast' } : {}),
            conceptionRevision: conception.revision,
            selection,
            scene: stored.scene,
            writer,
            cast: stored.cast,
            counts,
        };
    };
    const conceiveAction = async (parsed, exec, runtime, scope, projectDir) => {
        const record = recordOf(scopeKeyOf(scope.info));
        await syncRecord(record, scope, exec);
        const update = {};
        for (const key of ACTION_KEYS.conceive) {
            if (key === 'action' || key === 'projectDir')
                continue;
            if (Object.hasOwn(parsed, key))
                update[key] = parsed[key];
        }
        if (Object.keys(update).length === 0) {
            return failure('scene_prep_invalid', 'conceive 至少需要给出一个构思字段（premise/fixed/delegated/reserved/unrevealed/tentative/direction/focus/protagonist/intent）');
        }
        const applied = applyFull04bConception(record.conception, update);
        if (!applied.ok)
            return failureFromDomain(applied.code, applied.message);
        if (record.conception && touchesAnchors(record.conception, applied.value)) {
            if (parsed.authorChanged !== true) {
                return failure('scene_prep_conflict', '不能自行改定作者设定。未修改的字段请省略；确要撤回或换人，须提请作者确认');
            }
            const declined = await confirmAnchors(record.conception, applied.value, scope, runtime, exec, projectDir);
            if (declined)
                return declined;
        }
        if (disposed || exec.signal.aborted)
            return failure('scene_prep_declined', '已取消；原设定不变');
        record.conception = applied.value;
        record.conceptionMode = scope.info.mode;
        clearPrepared(scope.info.key, record);
        const missing = full04bConceptionMissing(applied.value);
        return {
            ok: true,
            action: 'conceive',
            formalStateWritten: false,
            revision: applied.value.revision,
            state: applied.value,
            writer: {
                premise: applied.value.premise, intent: applied.value.intent,
                fixed: applied.value.fixed, delegated: applied.value.delegated, reserved: applied.value.reserved,
                unrevealed: applied.value.unrevealed, tentative: applied.value.tentative,
                direction: applied.value.direction, focus: applied.value.focus,
                protagonist: applied.value.protagonist, protagonistBasis: applied.value.protagonistBasis,
            },
            missing,
            canPrepare: missing.length === 0 && applied.value.protagonist !== null,
        };
    };
    const viewAction = async (exec, scope, projectDir) => {
        const record = recordOf(scopeKeyOf(scope.info));
        await syncRecord(record, scope, exec, true);
        const conception = record.conception;
        return {
            ok: true,
            action: 'view',
            formalStateWritten: false,
            conceptionRevision: conception?.revision ?? 0,
            state: conception,
            missing: conception === null ? ['conception'] : full04bConceptionMissing(conception),
            prepared: record.prepared,
        };
    };
    const forgetAction = async (exec, scope, projectDir) => {
        const key = scopeKeyOf(scope.info);
        const record = records.get(key);
        if (record) {
            if (record.conception && touchesAnchors(record.conception, null)) {
                const declined = await confirmAnchors(record.conception, null, scope, requireRuntime(ctx, exec), exec, projectDir);
                if (declined)
                    return declined;
            }
            clearPrepared(key, record);
            records.delete(key);
        }
        return { ok: true, action: 'forget', formalStateWritten: false, cleared: true };
    };
    const executeAction = async (action, parsed, exec, runtime, scope, projectDir) => {
        if (action === 'conceive')
            return conceiveAction(parsed, exec, runtime, scope, projectDir);
        if (action === 'prepare')
            return prepareAction(parsed, exec, runtime, scope, projectDir);
        if (action === 'view')
            return viewAction(exec, scope, projectDir);
        return forgetAction(exec, scope, projectDir);
    };
    const tool = {
        name: SCENE_PREP_TOOL,
        description: [
            '普通写作的可选长篇构思与本场备料（会话内有效；不写盘、不登记、不选版、不采用、不派发演员）。',
            'conceive：由主笔把作者简短原话整理成有分类的构思——已定 fixed、委托主笔 delegated、保留未定 reserved、已定未揭 unrevealed、写手暂想 tentative、全书方向 direction（可改可撤，不是情节结论）、切入处 focus、全书主角 protagonist（basis=author|delegated，作者已定的主角不能被后一次方向覆盖；保留未定不能被写手抢答）。',
            'prepare：为一场提交 scene{at,place,day,people,life,reach?,space?,world?,consequences?,claims?,bookProtagonist?}。必要时先只读一份作者选定的工作区 Markdown（sourcePath，先问 scene-prep-read），逐字核引文后把逐人逐条与锚点/世界/空间/后果展示给作者确认（scene-prep-brief），确认后把已确认备料装进原 writing_entry_scene 的同一状态机。主角与在场名单分开：protagonist（全书主角）可以不在场，不派发、不冒名。无资料照常口头备料。',
            '确认后可直接独写。只有作者另行同意试演才调用 writing_entry_scene 的 rehearse（另问拍数与演员费用；默认两拍，不重抽），按需 respond；续章 retain/选择仍走 writing_trial_chapter。不同选版的后果要在下一场 prepare 里用 consequences 逐字引用当前已选稿原文，plan/judgment 不会被当成已发生。',
            ...(fullCastEnabled ? ['全人物对白（显式启用、默认关闭）：prepare 传 dialogueMode="full-cast" 把本场标记为可按字面版本接回下一章的全人物对白；拍数与预算不变，收场仍用 writing_entry_scene 的 conclude 只选不唤醒。'] : []),
            'view：只读当前会话构思与上次备料的主笔可见概览；forget：只清本会话临时构思/备料，不碰书位与正文。',
        ].join(''),
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: { type: 'string', enum: [...SCENE_PREP_ACTIONS], description: 'conceive=记录/修订作者构思；prepare=整理并请作者确认本场备料；view=看当前构思与备料；forget=清本会话构思与备料。' },
                projectDir: PROJECT_DIR_PROPERTY,
                intent: { type: 'string', enum: ['discuss', 'prose', 'scene'], description: 'conceive：只讨论 / 只要正文 / 要准备本场；缺省 discuss。' },
                premise: { type: 'string', description: 'conceive：作者简短原话（1–4000 字）。' },
                fixed: { type: 'array', items: { type: 'string' }, description: 'conceive：作者已定的不可改条件（最多 64 条）。' },
                delegated: { type: 'array', items: { type: 'string' }, description: 'conceive：作者委托主笔的空处。' },
                reserved: { type: 'array', items: { type: 'string' }, description: 'conceive：作者保留未定、不要替作者抢答的事项。' },
                unrevealed: { type: 'array', items: { type: 'string' }, description: 'conceive：作者已定但尚未揭出的事项（只在主笔锚点，不投演员）。' },
                tentative: { type: 'array', items: { type: 'string' }, description: 'conceive：写手暂想（可换可撤，不是结论或必经情节）。' },
                direction: {
                    type: ['object', 'null'],
                    description: 'conceive：当前全书方向（想写哪件事、为什么是现在、什么还说不准）；属主笔暂想/作者方向，不是已发生事实。null 清空。',
                    additionalProperties: false, required: ['text'],
                    properties: {
                        text: { type: 'string' }, whyNow: { type: 'string' }, uncertain: { type: 'string' },
                        origin: { type: 'string', enum: ['author', 'writer'] },
                    },
                },
                focus: { type: ['string', 'null'], description: 'conceive：另换切入处。' },
                protagonist: {
                    type: ['object', 'null'],
                    description: 'conceive：全书主角。basis=author 表示作者已定（不可被后一次方向覆盖）；delegated 表示作者委托主笔取名等细节。',
                    additionalProperties: false, required: ['name', 'basis'],
                    properties: { name: { type: 'string' }, basis: { type: 'string', enum: ['author', 'delegated'] } },
                },
                authorChanged: { type: 'boolean', description: 'conceive：只在作者要求撤回旧条件或改定主角时提请确认。true 不是许可；未修改的条件请省略。' },
                sourcePath: { type: 'string', description: 'prepare：作者选定的那一份工作区相对 Markdown 路径（.md）；会先单独问只读许可。没有文件时省略，不搜目录。' },
                owner: { type: 'string', description: 'prepare：材料所属人（1–200 字，缺省“作者”）。' },
                cutoff: { type: 'string', description: 'prepare：材料截止点（1–200 字，缺省“本场备料前”）。' },
                ...(fullCastEnabled ? {
                    dialogueMode: {
                        type: 'string', enum: ['inherit', 'full-cast'],
                        description: 'prepare 可选：full-cast=显式开启全人物对白（收场后可把经核版本说听随作者选版接到下一章）；inherit 或省略=旧行为。',
                    },
                } : {}),
                scene: {
                    type: 'object',
                    description: 'prepare：本场备料。at/place/day/people 必填；life 是本人生活台账（holder/at/kind/text/basis/quote）；world 是来自授权材料的世界历史/地图/消息；space 是局部位置与有向视听关系；consequences 是来自宿主当前已选稿的后果（quote 必须逐字出现在已选原文）；claims 用于同称同时点冲突检测。',
                    additionalProperties: false,
                    required: ['at', 'place', 'day', 'people'],
                    properties: {
                        at: { type: 'string' }, place: { type: 'string' }, day: { type: 'number' },
                        people: { type: 'array', items: { type: 'string' }, maxItems: 8 },
                        life: { type: 'array', maxItems: 512, items: { type: 'object' },
                            description: '按人给 {holder,at:整数日,kind:history/feeling/plan/doing/saying/obligation/unknown,text,basis:fixed/proposal/rumor/unknown,quote?}。有 Markdown 时 fixed 必须逐字引文；saying 和 obligation 的附加字段同入场提案。' },
                        reach: { type: 'array', items: { type: 'object' },
                            description: '按人给 {from,to,sight:布尔,hearing:none/partial/clear}，不可与 space 同给。' },
                        space: { type: 'object', description: '局部地点 {spots:[地点],at:{人名:地点},views:[{from,to,sight,hearing}],moves:[{from,to,open:布尔}]}。方向是地点到地点；移动只许列明开放的直达方向。' },
                        world: { type: 'object', description: '可选 {places,roads:[{id,from,to,days,open,close}],initial:{键:值},rules:[{id,first,last,every,key,delta,place,text}],facts:[{id,at,place,text,readerAt}],notices:[{id,fact,holder,to,depart,received,fragment}],stays:[{person,place,start,end}]}。places 与 roads 必填；共用整数日；未披露、未确收用 null。' },
                        consequences: { type: 'array', items: { type: 'object' }, description: '{id,holder,kind,text,quote,source:selected/material,status:effective/plan/judgment}，分别对应已发生、只是打算、个人判断。' },
                        claims: { type: 'array', items: { type: 'object' }, description: '同一事项的说法 {key,value,at:时点字符串,origin:material/selected/consequence,quote?}。' },
                        bookProtagonist: { type: 'string' },
                        ...(fullCastEnabled ? {
                            dialogueMode: { type: 'string', enum: ['inherit', 'full-cast'], description: '可选：与顶层 dialogueMode 同义；两处同时给时必须一致。' },
                        } : {}),
                    },
                },
            },
        },
        output: {
            schema: { type: 'object', additionalProperties: true },
            render: (_args, value) => {
                const record = asRecord(value) ?? {};
                if (record.ok === false)
                    return renderFailure(record);
                if (record.action === 'prepare') {
                    return renderLines(renderScenePrepResult(record));
                }
                if (record.action === 'conceive' || record.action === 'view') {
                    const lines = [];
                    lines.push(record.action === 'conceive' ? '【已记录构思 · 会话内】' : '【当前会话构思】');
                    const state = asRecord(record.state);
                    if (state === undefined) {
                        lines.push('（还没有构思记录；可先用 writing_scene_prep 的 conceive 开始）');
                    }
                    else {
                        lines.push(`修订：${String(state.revision)}；意图：${String(state.intent)}`);
                        lines.push(`作者原话：${String(state.premise ?? '（未记录）')}`);
                        lines.push(`已定：${state.fixed?.join('；') || '（无）'}`);
                        lines.push(`委托主笔：${state.delegated?.join('；') || '（无）'}`);
                        lines.push(`保留未定：${state.reserved?.join('；') || '（无）'}`);
                        lines.push(`已定未揭：${state.unrevealed?.join('；') || '（无）'}`);
                        lines.push(`写手暂想：${state.tentative?.join('；') || '（无）'}`);
                        const direction = asRecord(state.direction);
                        lines.push(`当前方向：${direction === undefined ? '（未定）' : String(direction.text)}`);
                        lines.push(`主角：${String(state.protagonist ?? '（未定）')}`);
                    }
                    const prepared = record.action === 'view' ? asRecord(record.prepared) : undefined;
                    if (prepared !== undefined)
                        lines.push(...renderScenePrepResult({ ...prepared, ok: true }));
                    return renderLines(lines);
                }
                return renderLines(['已清除本会话的构思与本场备料（不碰书位、正文与试读进度）。']);
            },
        },
        async execute(args, exec) {
            if (disposed)
                return toJson(failure('scene_prep_unavailable', '构思备料入口已释放；未执行'));
            const rawArgs = argsRecord(args);
            let requestArgs;
            try {
                if (Buffer.byteLength(JSON.stringify(rawArgs), 'utf8') > SCENE_PREP_LIMITS.requestBytes) {
                    return toJson(failure('scene_prep_invalid', '一次构思备料不能超过 1 MiB，请只选与本场有关的材料'));
                }
                requestArgs = structuredClone(rawArgs);
            }
            catch {
                return toJson(failure('scene_prep_invalid', '无法读取本次备料参数'));
            }
            const actionRaw = requiredString(requestArgs, 'action');
            if (!SCENE_PREP_ACTIONS.includes(actionRaw)) {
                throw new ToolArgsError('action 只能是 conceive、prepare、view 或 forget');
            }
            const action = actionRaw;
            const parsed = dropEmptyTemplateFields(action, requestArgs);
            const projectInput = optionalString(parsed, 'projectDir');
            const normalized = normalizeProjectDir(projectInput);
            if (!normalized.ok)
                return toJson(failure('scene_prep_invalid', '项目目录不合法'));
            const projectDir = normalized.path;
            const runtime = requireRuntime(ctx, exec);
            const agent = runtime.agent;
            if (agent.session.header?.origin === 'subagent') {
                return toJson(failure('scene_prep_declined', '构思备料只在根会话操作；子会话不能读写书位、提问或唤醒演员'));
            }
            if (exec.signal.aborted)
                return toJson(failure('scene_prep_declined', '操作已取消；未执行'));
            if (typeof exec.callId !== 'string' || exec.callId.length === 0 || exec.callId.length > 512) {
                return toJson(failure('scene_prep_invalid', '缺少有效的工具调用身份'));
            }
            const scopeSnap = await snapshotScope(runtime, exec, projectDir);
            if (!scopeSnap.ok)
                return toJson(scopeSnap.value);
            const scope = scopeSnap.value;
            const actionKey = JSON.stringify([agent.session.id, exec.callId]);
            const fingerprint = sha256Hex(JSON.stringify([scope.info.key, requestArgs]));
            const pending = inFlight.get(actionKey);
            if (pending !== undefined) {
                if (pending.fingerprint !== fingerprint)
                    return toJson(failure('scene_prep_conflict', '同一调用号不能提交不同请求'));
                const result = await pending.result;
                return toJson(disposed || exec.signal.aborted ? failure('scene_prep_declined', '操作已取消') : result);
            }
            const previous = actions.get(actionKey);
            if (previous !== undefined) {
                if (previous.action !== action || previous.fingerprint !== fingerprint) {
                    return toJson(failure('scene_prep_conflict', '同一调用号不能提交不同请求'));
                }
                const current = records.get(scope.info.key);
                if (current && !pendingScopes.has(scope.info.key))
                    await syncRecord(current, scope, exec, true);
                if (disposed || exec.signal.aborted || pendingScopes.has(scope.info.key)
                    || previous.epoch !== scope.info.bookEpoch || previous.token !== (records.get(scope.info.key)?.token ?? 0)) {
                    return toJson(failure('scene_prep_stale', '原回执对应的设定、备料或书位已变化；不能重用'));
                }
                return toJson(structuredClone(previous.result));
            }
            const scopePendingKey = scope.info.key;
            if (pendingScopes.size >= MAX_ACTIVE_RECORDS || pendingScopes.has(scopePendingKey)) {
                return toJson(failure('scene_prep_conflict', '本会话当前项目正在处理另一项构思备料操作，请稍后再试'));
            }
            pendingScopes.add(scopePendingKey);
            const task = (async () => {
                try {
                    return await executeAction(action, parsed, exec, runtime, scope, projectDir);
                }
                catch (error) {
                    if (error instanceof ToolArgsError)
                        throw error;
                    return failure('scene_prep_unavailable', '构思备料入口暂时不可用；未写入或采用任何正文');
                }
            })();
            inFlight.set(actionKey, { fingerprint, result: task });
            try {
                const value = await task;
                if (!disposed) {
                    actions.set(actionKey, {
                        fingerprint, result: structuredClone(value), action,
                        token: records.get(scope.info.key)?.token ?? 0, epoch: scope.info.bookEpoch,
                    });
                    while (actions.size > MAX_ACTION_RECORDS) {
                        const oldest = actions.keys().next().value;
                        if (oldest === undefined)
                            break;
                        actions.delete(oldest);
                    }
                }
                return toJson(value);
            }
            finally {
                inFlight.delete(actionKey);
                pendingScopes.delete(scopePendingKey);
            }
        },
        presentCall: args => genericCard('长篇构思与本场备料（会话内，不写盘）', args),
    };
    return { tool, dispose };
}
function isDeepEqualSelection(left, right) {
    if (left === null || right === null)
        return left === right;
    return left.order === right.order && left.revision === right.revision && left.generation === right.generation;
}
