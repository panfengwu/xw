/**
 * 并行 12｜A：旧章试改预检工具 `writing_trial_revision`。
 *
 * 只在 stageTrialOnly、trialDesk、trialRevision 三开关同时严格为 true 时注册。
 * 主笔只给绑定号、旧正式章序、唯一原句、拟替换文字与可选目录；本工具不动正式预设，
 * 不接收版本、接点、分支、源任务、旧章修订或确认，也不批量替换。
 *
 * 一次调用只在内存中试改：B 首尾两次锁定同一张卡、同一旧章与同一索引；P 只改唯一一处；
 * 原 11 previewRevisionImpact 恰调用一次；V 收成唯一可交主笔的报告；R 只按白名单重建提示。
 * 全程只读；工作区 readText 与 hasher.sha256 每次异步调用前后核当前会话、根与关闭状态，
 * 首次失效即锁存并拒绝后续读取。任何失败只给固定两键，不交部分位置或内部材料。
 */
import { createHash } from 'node:crypto';
import { readRevisionAnchor } from '../../application/revision-anchor.js';
import { previewRevisionImpact } from '../../application/revision-preview.js';
import { indexPath, isRevisionId, joinPath, normalizeProjectDir } from '../../domain/project.js';
import { proposeSingleEdit } from '../../domain/revision-edit.js';
import { projectRevisionReport } from '../../domain/revision-report.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from '../../domain/stage-trial-bind.js';
import { renderRevisionReport } from './revision-render.js';
import { callContext, createService, requireRuntime, toJson } from './tools.js';
const TOOL_NAME = 'writing_trial_revision';
const MAX_ID_UNITS = 200;
const MAX_QUOTE_UNITS = 600;
const MAX_REPLACEMENT_UNITS = 2_000;
const MAX_TEXT_UNITS = 1_000_000;
const REQUIRED_KEYS = ['trialTaskId', 'chapterOrder', 'quote', 'replacement'];
const INPUT_KEYS = new Set([...REQUIRED_KEYS, 'projectDir']);
/** 与 P 同口径：除 tab/LF/CR 外的 Cc，以及 U+2028/U+2029。 */
const FORBIDDEN_EDIT_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029]/u;
const STALE_SENTINEL = Symbol('trial-revision-stale');
const FAILURE_CODES = new Set([
    'invalid', 'scope', 'stale', 'read', 'limit', 'missing', 'multiple',
]);
function failure(code) {
    return { ok: false, code };
}
function isPlainObject(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    try {
        const prototype = Object.getPrototypeOf(value);
        return prototype === Object.prototype || prototype === null;
    }
    catch {
        return false;
    }
}
/** 检测孤立代理项；成对代理项正常通过。 */
function hasLoneSurrogate(value) {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
            if (next < 0xdc00 || next > 0xdfff)
                return true;
            index += 1;
        }
        else if (code >= 0xdc00 && code <= 0xdfff) {
            return true;
        }
    }
    return false;
}
/** 与 P 完全同口径的 quote 原始规则：1–600、非空白、无首尾空白、无禁用字符/孤立代理。 */
function isValidQuote(value) {
    return value.length >= 1
        && value.length <= MAX_QUOTE_UNITS
        && value.trim() === value
        && !FORBIDDEN_EDIT_CHARS.test(value)
        && !hasLoneSurrogate(value);
}
/** 与 P 完全同口径的 replacement 原始规则：0–2000、不裁边、可为空或纯空白。 */
function isValidReplacement(value) {
    return value.length <= MAX_REPLACEMENT_UNITS
        && !FORBIDDEN_EDIT_CHARS.test(value)
        && !hasLoneSurrogate(value);
}
/**
 * 同步校验精确自有数据字段并复制；不触发 getter、不改输入。
 * @param input 模型业务入参。
 * @returns 已校验副本，或 undefined（统一 invalid，零读取）。
 */
function parseInput(input) {
    try {
        if (!isPlainObject(input))
            return undefined;
        const keys = Reflect.ownKeys(input);
        const values = new Map();
        for (const key of keys) {
            if (typeof key !== 'string' || !INPUT_KEYS.has(key))
                return undefined;
            const descriptor = Object.getOwnPropertyDescriptor(input, key);
            if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
                return undefined;
            }
            values.set(key, descriptor.value);
        }
        for (const key of REQUIRED_KEYS) {
            if (!values.has(key))
                return undefined;
        }
        const trialTaskId = values.get('trialTaskId');
        if (typeof trialTaskId !== 'string' || trialTaskId.length > MAX_ID_UNITS
            || !STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId))
            return undefined;
        const chapterOrder = values.get('chapterOrder');
        if (typeof chapterOrder !== 'number' || !Number.isSafeInteger(chapterOrder) || chapterOrder < 1)
            return undefined;
        const quote = values.get('quote');
        if (typeof quote !== 'string' || !isValidQuote(quote))
            return undefined;
        const replacement = values.get('replacement');
        if (typeof replacement !== 'string' || !isValidReplacement(replacement))
            return undefined;
        let projectDir = '.';
        if (values.has('projectDir')) {
            const rawDir = values.get('projectDir');
            if (typeof rawDir !== 'string')
                return undefined;
            const normalized = normalizeProjectDir(rawDir);
            if (!normalized.ok)
                return undefined;
            projectDir = normalized.path;
        }
        return { trialTaskId, chapterOrder, quote, replacement, projectDir };
    }
    catch {
        return undefined;
    }
}
/**
 * 读取对象自有数据描述符值；不触发 getter。
 * @returns present=false 表示缺字段、访问器或对象无效。
 */
function ownValue(value, key) {
    try {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            return { present: false, value: undefined };
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !('value' in descriptor))
            return { present: false, value: undefined };
        return { present: true, value: descriptor.value };
    }
    catch {
        return { present: false, value: undefined };
    }
}
function readPositiveOwnNumber(value, key) {
    const field = ownValue(value, key);
    return field.present && typeof field.value === 'number' && Number.isSafeInteger(field.value) && field.value >= 1
        ? field.value
        : undefined;
}
function isPlainString(value, allowEmpty = false) {
    return typeof value === 'string' && (allowEmpty || value.length > 0);
}
/** 只读取统一两键失败；坏码、动态消息或坏形状不算有效失败。 */
function asFailure(value) {
    try {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            return undefined;
        const record = value;
        if (record.ok !== false)
            return undefined;
        const code = record.code;
        if (typeof code === 'string' && FAILURE_CODES.has(code))
            return { ok: false, code: code };
    }
    catch {
        // 下游内部返回异常时按不可用处理。
    }
    return undefined;
}
/** 只接受 B 结构完整的成功锚，并把所需字段复制为本次局部对象。 */
function readAnchor(value) {
    try {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            return undefined;
        if (ownValue(value, 'ok').value !== true)
            return undefined;
        const raw = ownValue(value, 'anchor').value;
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
            return undefined;
        const projectId = ownValue(raw, 'projectId').value;
        const projectDir = ownValue(raw, 'projectDir').value;
        const branchId = ownValue(raw, 'branchId').value;
        const chapterId = ownValue(raw, 'chapterId').value;
        const revisionId = ownValue(raw, 'revisionId').value;
        const order = readPositiveOwnNumber(raw, 'order');
        const throughOrder = readPositiveOwnNumber(raw, 'throughOrder');
        const text = ownValue(raw, 'text').value;
        const stamp = ownValue(raw, 'stamp').value;
        if (!isPlainString(projectId, false) || projectId.length > MAX_ID_UNITS)
            return undefined;
        if (!isPlainString(projectDir, false))
            return undefined;
        if (!isPlainString(branchId, false) || branchId.length > MAX_ID_UNITS)
            return undefined;
        if (!isPlainString(chapterId, false) || chapterId.length > MAX_ID_UNITS)
            return undefined;
        if (!isPlainString(revisionId, false) || !isRevisionId(revisionId))
            return undefined;
        if (order === undefined || throughOrder === undefined || order > throughOrder)
            return undefined;
        if (typeof text !== 'string' || text.length > MAX_TEXT_UNITS)
            return undefined;
        if (!isPlainString(stamp, false) || !isRevisionId(stamp))
            return undefined;
        return { projectId, projectDir, branchId, chapterId, revisionId, order, throughOrder, text, stamp };
    }
    catch {
        return undefined;
    }
}
/** 只接受 P 的结构成功结果。 */
function readEdit(value) {
    try {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
            return undefined;
        if (ownValue(value, 'ok').value !== true)
            return undefined;
        const proposedText = ownValue(value, 'proposedText').value;
        const editLine = readPositiveOwnNumber(value, 'editLine');
        if (typeof proposedText !== 'string' || proposedText.length > MAX_TEXT_UNITS)
            return undefined;
        if (editLine === undefined)
            return undefined;
        return { proposedText, editLine };
    }
    catch {
        return undefined;
    }
}
function sameAnchor(left, right) {
    return left.projectId === right.projectId
        && left.projectDir === right.projectDir
        && left.branchId === right.branchId
        && left.chapterId === right.chapterId
        && left.revisionId === right.revisionId
        && left.order === right.order
        && left.throughOrder === right.throughOrder
        && left.text === right.text
        && left.stamp === right.stamp;
}
function makeAnchorInput(parsed) {
    return { trialTaskId: parsed.trialTaskId, chapterOrder: parsed.chapterOrder, projectDir: parsed.projectDir };
}
/**
 * 一次工具调用的完整只读流程；所有上下文与方法均在首个 await 前固定。
 */
async function runTrialRevision(ctx, exec, parsed, closed) {
    // 入场先看生命周期与取消；缺 exec 或读服务由 requireRuntime 交 read。
    let entrySignal;
    try {
        entrySignal = exec.signal;
    }
    catch {
        return failure('read');
    }
    let entryAborted = false;
    try {
        entryAborted = entrySignal !== undefined && entrySignal !== null && entrySignal.aborted === true;
    }
    catch {
        entryAborted = true;
    }
    if (closed() || entryAborted)
        return failure('stale');
    let runtime;
    try {
        runtime = requireRuntime(ctx, exec);
    }
    catch {
        return failure('read');
    }
    let sessionId;
    let signal;
    let root;
    try {
        sessionId = runtime.agent.session.id;
        signal = runtime.exec.signal;
        if (typeof sessionId !== 'string' || sessionId.length === 0)
            return failure('invalid');
        if (signal === undefined || signal === null || typeof signal.aborted !== 'boolean')
            return failure('read');
        root = runtime.workingDirectory.get(runtime.agent.session);
        if (typeof root !== 'string' || root.length === 0)
            return failure('read');
    }
    catch {
        return failure(closed() ? 'stale' : 'read');
    }
    let latch = false;
    let callCtx;
    let baseWorkspace;
    let baseReadText;
    const invalidate = () => {
        latch = true;
        return false;
    };
    /** 每次异步调用前后及模块返回时都核当前现场；首次失效即锁存。 */
    const alive = () => {
        if (latch)
            return false;
        try {
            if (closed() || signal.aborted)
                return invalidate();
            if (runtime.agent.session.id !== sessionId)
                return invalidate();
            if (runtime.workingDirectory.get(runtime.agent.session) !== root)
                return invalidate();
            if (callCtx !== undefined) {
                if (callCtx.sessionId !== sessionId)
                    return invalidate();
                if (baseWorkspace !== undefined && callCtx.workspace !== baseWorkspace)
                    return invalidate();
            }
            if (baseWorkspace !== undefined && baseWorkspace.rootDisplay !== root)
                return invalidate();
        }
        catch {
            return invalidate();
        }
        return true;
    };
    if (!alive())
        return failure('stale');
    let context;
    try {
        // WorkspacePort 的一次 readText 内还会等待路径解析与 stat。取消或切根时，
        // 不等文件内容读完才发现；方法只在本次入口绑定一次，不修改宿主服务。
        const fs = runtime.fs;
        const resolve = fs.resolve.bind(fs);
        const stat = fs.stat.bind(fs);
        const read = fs.readText.bind(fs);
        const guarded = async (operation) => {
            if (!alive())
                throw STALE_SENTINEL;
            try {
                return await operation();
            }
            finally {
                alive();
            }
        };
        const disallowed = () => { throw new Error('旧章试改只读'); };
        context = await callContext({ ...runtime, fs: {
                resolve: (...args) => guarded(() => resolve(...args)),
                stat: (...args) => guarded(() => stat(...args)),
                readText: (...args) => guarded(() => read(...args)),
                contains: fs.contains.bind(fs), processPath: fs.processPath.bind(fs),
                writeText: disallowed, deleteFile: disallowed, listDir: disallowed,
            } });
    }
    catch {
        return failure(alive() ? 'read' : 'stale');
    }
    if (!alive())
        return failure('stale');
    callCtx = context;
    if (callCtx.sessionId !== sessionId) {
        latch = true;
        return failure('stale');
    }
    let workspace;
    try {
        workspace = callCtx.workspace;
    }
    catch {
        latch = true;
        return failure('read');
    }
    if (typeof workspace !== 'object' || workspace === null) {
        latch = true;
        return failure('read');
    }
    baseWorkspace = workspace;
    if (!alive())
        return failure('stale');
    if (typeof baseWorkspace.readText !== 'function') {
        latch = true;
        return failure('read');
    }
    baseReadText = baseWorkspace.readText;
    // 本次守卫：保留原 workspace / 原方法 this；不改原对象方法。
    // 首尾两份 stamp 相同不能排除中间的预检用了另一份索引。三段的实际读取
    // 共用第一次看到的原文；有差异时只允许收尾复核读过的路径，不接新路径。
    const indexRel = joinPath(parsed.projectDir, indexPath());
    let firstIndex;
    let indexDrift = false;
    const observed = new Set();
    const guardedReadText = async (relPath) => {
        if (!alive() || (indexDrift && !observed.has(relPath)))
            throw STALE_SENTINEL;
        observed.add(relPath);
        const read = baseReadText;
        const owner = baseWorkspace;
        if (read === undefined || owner === undefined)
            throw STALE_SENTINEL;
        let result;
        try {
            result = await read.call(owner, relPath);
        }
        catch (error) {
            if (!alive())
                throw STALE_SENTINEL;
            throw error;
        }
        if (!alive())
            throw STALE_SENTINEL;
        if (relPath === indexRel && result.ok) {
            firstIndex ??= result.text;
            if (result.text !== firstIndex)
                indexDrift = true;
        }
        return result;
    };
    // 与 tools.ts 同口径的 Node SHA-256；hasher.sha256 同样前后核现场、保留 this。
    const nodeHasher = {
        async sha256(text) {
            return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
        },
    };
    const nodeSha256 = nodeHasher.sha256;
    const guardedSha256 = async (text) => {
        if (!alive())
            throw STALE_SENTINEL;
        let digest;
        try {
            digest = await nodeSha256.call(nodeHasher, text);
        }
        catch (error) {
            if (!alive())
                throw STALE_SENTINEL;
            throw error;
        }
        if (!alive())
            throw STALE_SENTINEL;
        return digest;
    };
    const guardedHasher = { sha256: guardedSha256 };
    const guardedWorkspace = {
        rootDisplay: root,
        readText: guardedReadText,
        identityOf(relPath) {
            return baseWorkspace.identityOf.call(baseWorkspace, relPath);
        },
        stat(relPath) {
            return baseWorkspace.stat.call(baseWorkspace, relPath);
        },
        list(relDir) {
            return baseWorkspace.list.call(baseWorkspace, relDir);
        },
        createFile(relPath, text) {
            return baseWorkspace.createFile.call(baseWorkspace, relPath, text);
        },
        replaceFile(relPath, text, expectedVersion) {
            return baseWorkspace.replaceFile.call(baseWorkspace, relPath, text, expectedVersion);
        },
        deleteFile(relPath, expectedVersion) {
            return baseWorkspace.deleteFile.call(baseWorkspace, relPath, expectedVersion);
        },
    };
    const guardedCtx = { sessionId, workspace: guardedWorkspace };
    let service;
    try {
        service = createService(runtime, true);
    }
    catch {
        return failure(alive() ? 'read' : 'stale');
    }
    if (!alive())
        return failure('stale');
    const anchorDeps = { service, hasher: guardedHasher };
    // 1) 首次 B：锁定同一绑定、同一张卡、同一支线与旧章。
    let firstRaw;
    try {
        firstRaw = await readRevisionAnchor(anchorDeps, guardedCtx, makeAnchorInput(parsed));
    }
    catch {
        return failure(alive() && !indexDrift ? 'read' : 'stale');
    }
    if (!alive() || indexDrift)
        return failure('stale');
    const firstFailure = asFailure(firstRaw);
    if (firstFailure !== undefined)
        return firstFailure;
    const anchor = readAnchor(firstRaw);
    if (anchor === undefined)
        return failure('read');
    if (anchor.order !== parsed.chapterOrder || anchor.projectDir !== parsed.projectDir)
        return failure('stale');
    // 2) P：只在内存精确试改一处；无/多命中不执行 11。
    let editRaw;
    try {
        editRaw = proposeSingleEdit({ text: anchor.text, quote: parsed.quote, replacement: parsed.replacement });
    }
    catch {
        return failure(alive() && !indexDrift ? 'read' : 'stale');
    }
    if (!alive() || indexDrift)
        return failure('stale');
    const editFailure = asFailure(editRaw);
    if (editFailure !== undefined)
        return editFailure;
    const edit = readEdit(editRaw);
    if (edit === undefined)
        return failure('read');
    // 3) 原 11 预检恰一次；只用 B 的六项锚身份与 P 的拟稿，不用主笔目录、试稿或标题。
    const previewInput = {
        projectId: anchor.projectId,
        branchId: anchor.branchId,
        chapterId: anchor.chapterId,
        revisionId: anchor.revisionId,
        throughOrder: anchor.throughOrder,
        proposedText: edit.proposedText,
        projectDir: anchor.projectDir,
    };
    let previewRaw;
    try {
        previewRaw = await previewRevisionImpact({ hasher: guardedHasher }, guardedCtx, previewInput);
    }
    catch {
        return failure(alive() && !indexDrift ? 'read' : 'stale');
    }
    if (!alive() || indexDrift)
        return failure('stale');
    const previewFailure = asFailure(previewRaw);
    if (previewFailure !== undefined)
        return previewFailure;
    if (ownValue(previewRaw, 'ok').value !== true)
        return failure('invalid');
    const previewOrder = readPositiveOwnNumber(previewRaw, 'order');
    if (previewOrder === undefined)
        return failure('invalid');
    if (previewOrder !== anchor.order)
        return failure('stale');
    // 4) 第二次 B：同一参数重核；错卡、换版本、接点/索引/旧章漂移或读不到同一绑定均整份 stale。
    let secondRaw;
    try {
        secondRaw = await readRevisionAnchor(anchorDeps, guardedCtx, makeAnchorInput(parsed));
    }
    catch {
        return failure(alive() && !indexDrift ? 'read' : 'stale');
    }
    if (!alive() || indexDrift)
        return failure('stale');
    if (asFailure(secondRaw) !== undefined)
        return failure('stale');
    const secondAnchor = readAnchor(secondRaw);
    if (secondAnchor === undefined || !sameAnchor(anchor, secondAnchor))
        return failure('stale');
    // 5) V 全量校验并折叠；只有 V 的成功报告可送主笔，失败保留固定两键码。
    let reportRaw;
    try {
        reportRaw = projectRevisionReport({
            result: previewRaw,
            throughOrder: anchor.throughOrder,
            editLine: edit.editLine,
        });
    }
    catch {
        return failure(alive() ? 'read' : 'stale');
    }
    if (!alive())
        return failure('stale');
    const reportFailure = asFailure(reportRaw);
    if (reportFailure !== undefined)
        return reportFailure;
    if (ownValue(reportRaw, 'ok').value !== true)
        return failure('read');
    const reportOrder = readPositiveOwnNumber(reportRaw, 'order');
    const reportThroughOrder = readPositiveOwnNumber(reportRaw, 'throughOrder');
    const reportEditLine = readPositiveOwnNumber(reportRaw, 'editLine');
    if (reportOrder === undefined || reportThroughOrder === undefined || reportEditLine === undefined) {
        return failure('read');
    }
    if (reportOrder !== anchor.order)
        return failure('stale');
    if (reportThroughOrder !== anchor.throughOrder || reportEditLine !== edit.editLine)
        return failure('read');
    if (!alive())
        return failure('stale');
    return reportRaw;
}
const DESCRIPTION = '对已登记旧章做一次只读试改预检（仅三开关的绑定试读可用）。用 trialTaskId 指定已绑定试读任务，chapterOrder 指定该支线旧正式章的章序，quote 给本章只出现一次的原话，replacement 给拟替换文字；删除传空串。只在内存试改一次，不写回、不自动改后文、不采用，也不是通用检索器。返回值得回看的位置与旧依据本来就不足的地方；原字仍命中不等于原意未变，搜索未命中也不代表文学影响不存在。不能指定版本、接点、分支、源任务或旧章修订号，不能传确认或批量替换。';
/**
 * 创建三开关下的旧章试改预检工具。
 * @param ctx 预设作用域的插件上下文；文件/会话均走 requireRuntime/callContext。
 * @returns DSH 工具定义；工具本体不写文件、不开试演、不触发作者问答。
 */
export function createTrialRevisionTool(ctx) {
    let disposed = false;
    ctx.effect?.(() => () => { disposed = true; }, 'writing-core: trial revision lifetime');
    return {
        name: TOOL_NAME,
        description: DESCRIPTION,
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: [...REQUIRED_KEYS],
            properties: {
                trialTaskId: {
                    type: 'string', minLength: 1, maxLength: MAX_ID_UNITS,
                    description: '已绑定试读任务号（trialbind-…）；只查这一个绑定，不按最新卡、试稿或其它支线替代。',
                },
                chapterOrder: {
                    type: 'integer', minimum: 1,
                    description: '要试改的旧正式章章序（正安全整数）；不能超过绑定冻结的前章。',
                },
                quote: {
                    type: 'string', minLength: 1, maxLength: MAX_QUOTE_UNITS,
                    description: '旧章中唯一的一句原话（1–600 个 JS UTF-16 单元，无首尾空白）；不能拿原字命中替代意义判断。',
                },
                replacement: {
                    type: 'string', maxLength: MAX_REPLACEMENT_UNITS,
                    description: '拟替换文字（0–2000 个 JS UTF-16 单元，不裁边）；删除给空串。',
                },
                projectDir: {
                    type: 'string',
                    description: '可选：作品目录（工作区相对）；省略、空串与 . 等价。',
                },
            },
        },
        output: {
            schema: { type: 'object', additionalProperties: true },
            render: (_args, value) => renderRevisionReport(value),
        },
        async execute(args, exec) {
            let parsed;
            try {
                parsed = parseInput(args);
            }
            catch {
                parsed = undefined;
            }
            if (parsed === undefined)
                return failure('invalid');
            try {
                return toJson(await runTrialRevision(ctx, exec, parsed, () => disposed));
            }
            catch (error) {
                return failure(error === STALE_SENTINEL ? 'stale' : 'read');
            }
        },
        presentCall: () => ({
            card: 'generic',
            title: '旧章试改预检',
            kind: 'read',
        }),
    };
}
