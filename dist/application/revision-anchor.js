/**
 * 并行 12｜B：从已选试读卡锁定可试改的正式旧章（只读应用服务）。
 *
 * 只借旧应用/领域代码完成一次“同一张卡、同一支线、同一旧章”的只读核对：
 * - 业务输入、本次 sessionId、workspace 对象与 rootDisplay 在第一处等待前固定；
 *   每次 await 返回先核现场，会话/工作区对象/根目录一旦不一致立即 stale，不再往下读。
 * - 只调一次真实 `readStageTrialBind`，从成功视图取项目、支线、前章与选中卡身份；
 *   无有效绑定 scope，目标章序超过前章 scope，不退回其它支线或最新卡。
 * - 再按 `indexPath()` 读一次索引、按索引精确路径读一次目标章；目标章即使是接点也重核，
 *   LF 规范后用原 hasher 实算摘要。索引范围外 scope，已核接点/目标与索引不一致 stale，
 *   文件消失 stale，读/哈希端口异常 read，目标文本超过 100 万 JS 单元 limit。
 * - 成功只向 A 交出目标章 LF 原文与锚；不回传前章全文、绑定稿、源 work 或台账。
 * - `stamp` 用固定键序编码后由原 hasher 求得，覆盖会话/根、项目/目录、支线、绑定号、
 *   完整选中 source 与实际卡、卡 sessionId/deliveredAt、旧章身份与索引原始字符串。
 *   不保存跨调用状态，同一现场两次调用得到同一 stamp。
 */
import { indexPath, isRevisionId, joinPath, normalizeProjectDir, normalizeRelativePath, parseProjectIndex, } from '../domain/project.js';
import { parseStageTrialPreviewSource } from '../domain/continuation.js';
import { STAGE_TRIAL_BIND_ID_PATTERN } from '../domain/stage-trial-bind.js';
const MAX_TEXT_UNITS = 1_000_000;
const MAX_ID_UNITS = 200;
const INPUT_KEYS = new Set(['trialTaskId', 'chapterOrder', 'projectDir']);
const FORBIDDEN_IN_ID = /[\p{Cc}\u2028\u2029]/u;
/** 与 11 同口径：控制目录固定从索引路径首段取得；大小写变体也算控制目录。 */
const CONTROL_DIRECTORY = (indexPath().split('/')[0] ?? '.writing').toLowerCase();
function fail(code) {
    return { ok: false, code };
}
/** 普通对象：只接受 Object.prototype 或 null 原型；数组、类实例、日期等都不算。 */
function isPlainRecord(value) {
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
/** 编号：非空、无首尾空白、无控制字符/行段分隔符、最多 200 个 JS 单元。 */
function isCleanId(value) {
    return typeof value === 'string'
        && value.length > 0
        && value.length <= MAX_ID_UNITS
        && value.trim() === value
        && !FORBIDDEN_IN_ID.test(value);
}
function isPositiveOrder(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}
/** 11 的控制目录边界：路径任一段按大小写折叠后等于控制目录即拒绝。 */
function hasControlDirectorySegment(path) {
    return path.split('/').some(segment => segment.toLowerCase() === CONTROL_DIRECTORY);
}
/** 与 11 的 isSafeChapterPath 同口径：规范投影、在支线目录内、非控制目录大小写变体。 */
function isSafeChapterPath(file, branchDir) {
    const normalized = normalizeRelativePath(file);
    if (!normalized.ok || normalized.path !== file)
        return false;
    if (!file.startsWith(`${branchDir}/`))
        return false;
    return !hasControlDirectorySegment(file);
}
/**
 * 逐项读取输入自己的数据描述符并复制；不接受多余键、symbol、访问器、非枚举项、
 * 显式 undefined 或继承属性，读取过程不触发 getter，也不改输入。
 */
function parseRequest(input) {
    try {
        if (!isPlainRecord(input))
            return undefined;
        if (Object.getOwnPropertySymbols(input).length > 0)
            return undefined;
        const values = new Map();
        for (const name of Object.getOwnPropertyNames(input)) {
            if (!INPUT_KEYS.has(name))
                return undefined;
            const descriptor = Object.getOwnPropertyDescriptor(input, name);
            if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor))
                return undefined;
            values.set(name, descriptor.value);
        }
        if (!values.has('trialTaskId') || !values.has('chapterOrder'))
            return undefined;
        const trialTaskId = values.get('trialTaskId');
        if (typeof trialTaskId !== 'string' || !STAGE_TRIAL_BIND_ID_PATTERN.test(trialTaskId))
            return undefined;
        const chapterOrder = values.get('chapterOrder');
        if (!isPositiveOrder(chapterOrder))
            return undefined;
        let projectDir = '.';
        if (values.has('projectDir')) {
            const rawDir = values.get('projectDir');
            if (typeof rawDir !== 'string')
                return undefined;
            const normalizedDir = normalizeProjectDir(rawDir);
            if (!normalizedDir.ok)
                return undefined;
            projectDir = normalizedDir.path;
        }
        return { trialTaskId, chapterOrder, projectDir };
    }
    catch {
        return undefined;
    }
}
/**
 * 在第一处 await 前固定依赖方法、this、会话、工作区对象与根目录标识。
 * 之后只通过这里绑定的方法读写；请求入参已复制，不再重读可变请求或 ctx 根。
 */
function captureRuntime(deps, ctx) {
    try {
        if (deps === null || typeof deps !== 'object')
            return undefined;
        const service = deps.service;
        const hasher = deps.hasher;
        if (service === null || (typeof service !== 'object' && typeof service !== 'function'))
            return undefined;
        if (hasher === null || (typeof hasher !== 'object' && typeof hasher !== 'function'))
            return undefined;
        const servicePort = service;
        const hasherPort = hasher;
        if (typeof servicePort.readStageTrialBind !== 'function' || typeof hasherPort.sha256 !== 'function') {
            return undefined;
        }
        if (ctx === null || typeof ctx !== 'object')
            return undefined;
        const sessionId = ctx.sessionId;
        const workspace = ctx.workspace;
        if (!isCleanId(sessionId))
            return undefined;
        if (workspace === null || (typeof workspace !== 'object' && typeof workspace !== 'function'))
            return undefined;
        const workspacePort = workspace;
        if (typeof workspacePort.readText !== 'function')
            return undefined;
        const rootDisplay = workspacePort.rootDisplay;
        if (typeof rootDisplay !== 'string' || rootDisplay.trim().length === 0)
            return undefined;
        return {
            sessionId,
            workspace: workspacePort,
            rootDisplay,
            // 原服务只需要当前会话与工作区；固定一份最小上下文，原 ctx 的异步改动不影响它。
            readBind: servicePort.readStageTrialBind.bind(servicePort),
            readText: workspacePort.readText.bind(workspacePort),
            sha256: hasherPort.sha256.bind(hasherPort),
        };
    }
    catch {
        return undefined;
    }
}
/** 每个 await 返回后先核现场；任一会话/工作区对象/根目录变化都算 stale。 */
function sameContext(ctx, runtime) {
    try {
        const current = ctx;
        return current.sessionId === runtime.sessionId
            && current.workspace === runtime.workspace
            && runtime.workspace.rootDisplay === runtime.rootDisplay;
    }
    catch {
        return false;
    }
}
/** 把一次读取结果收窄为固定成功或 read/stale：io 与坏形状为 read，缺失/非文件为 stale。 */
function classifyRead(raw) {
    try {
        if (typeof raw !== 'object' || raw === null)
            return { ok: false, code: 'read' };
        const value = raw;
        if (value.ok === true) {
            return typeof value.text === 'string' ? { ok: true, text: value.text } : { ok: false, code: 'read' };
        }
        if (value.ok === false) {
            if (value.code === 'io')
                return { ok: false, code: 'read' };
            if (value.code === 'not_found' || value.code === 'not_a_file')
                return { ok: false, code: 'stale' };
        }
        return { ok: false, code: 'read' };
    }
    catch {
        return { ok: false, code: 'read' };
    }
}
function isIoFailureCode(code) {
    return typeof code === 'string' && (code === 'io' || code === 'io_error' || /_io$/u.test(code));
}
/**
 * 只接受原 readStageTrialBind 的成功只读视图，并复核绑定号、目录、来源、实际卡、
 * 前章章序与稿摘要；任何不一致都视为无有效绑定 scope。端口不是对象才是 read。
 * 原服务的 stage_trial_bind_io 属于读端口失败，按 read 交出；其余失败为 scope。
 */
function interpretBinding(raw, request) {
    try {
        if (!isPlainRecord(raw))
            return { ok: false, code: 'read' };
        const value = raw;
        if (value.ok !== true) {
            if (value.ok === false && isIoFailureCode(value.code))
                return { ok: false, code: 'read' };
            return { ok: false, code: 'scope' };
        }
        if (value.readOnly !== true)
            return { ok: false, code: 'scope' };
        if (value.trialTaskId !== request.trialTaskId)
            return { ok: false, code: 'scope' };
        if (value.projectDir !== request.projectDir)
            return { ok: false, code: 'scope' };
        if (typeof value.bindingFile !== 'string' || value.bindingFile.length === 0) {
            return { ok: false, code: 'scope' };
        }
        const source = parseStageTrialPreviewSource(value.source);
        if (source === undefined || source.projectDir !== request.projectDir)
            return { ok: false, code: 'scope' };
        const rawCard = value.card;
        if (!isPlainRecord(rawCard))
            return { ok: false, code: 'scope' };
        const card = rawCard;
        const previewId = card.previewId;
        const cardSessionId = card.sessionId;
        const deliveredAt = card.deliveredAt;
        if (typeof previewId !== 'string' || previewId !== source.previewId)
            return { ok: false, code: 'scope' };
        if (!isCleanId(cardSessionId) || !isCleanId(deliveredAt))
            return { ok: false, code: 'scope' };
        if (!isCleanId(source.predecessor.chapterId) || !isRevisionId(source.predecessor.revisionId)) {
            return { ok: false, code: 'scope' };
        }
        if (value.predecessorOrder !== source.predecessor.order)
            return { ok: false, code: 'scope' };
        const textSha256 = value.textSha256;
        // 只比较稿摘要身份，不读取/使用候选正文来决定可用范围。
        if (typeof textSha256 !== 'string' || !isRevisionId(textSha256) || textSha256 !== source.draftTextSha256) {
            return { ok: false, code: 'scope' };
        }
        if (typeof value.charCount !== 'number' || !Number.isSafeInteger(value.charCount) || value.charCount < 0) {
            return { ok: false, code: 'scope' };
        }
        return {
            ok: true,
            view: {
                source,
                card: { previewId, sessionId: cardSessionId, deliveredAt },
            },
        };
    }
    catch {
        return { ok: false, code: 'scope' };
    }
}
/** 逐项固定键序编码；任何被覆盖的身份变化都会改变字符串，交给原 hasher 得到 stamp。 */
function encodeStamp(input) {
    return JSON.stringify({
        v: 'parallel-12-b-revision-anchor-v1',
        sessionId: input.sessionId,
        rootDisplay: input.rootDisplay,
        projectId: input.projectId,
        projectDir: input.projectDir,
        branchId: input.branchId,
        trialTaskId: input.trialTaskId,
        source: {
            kind: input.source.kind,
            version: input.source.version,
            versionId: input.source.versionId,
            projectId: input.source.projectId,
            projectDir: input.source.projectDir,
            branchId: input.source.branchId,
            predecessor: {
                chapterId: input.source.predecessor.chapterId,
                revisionId: input.source.predecessor.revisionId,
                order: input.source.predecessor.order,
            },
            sourceContinuationId: input.source.sourceContinuationId,
            previewId: input.source.previewId,
            draftId: input.source.draftId,
            draftTextSha256: input.source.draftTextSha256,
            reviewId: input.source.reviewId,
        },
        card: {
            previewId: input.card.previewId,
            sessionId: input.card.sessionId,
            deliveredAt: input.card.deliveredAt,
        },
        chapterId: input.chapterId,
        order: input.order,
        throughOrder: input.throughOrder,
        revisionId: input.revisionId,
        indexText: input.indexText,
    });
}
/**
 * 内部主流程：一次绑定冷读、一次索引读、一次目标章读、两次原 hasher（目标摘要与 stamp）。
 * 每一步 await 返回先核现场；失败只给固定码，不把上游消息、路径或正文交给调用方。
 */
async function runAnchor(ctx, request, runtime) {
    // 1) 原 readStageTrialBind 恰好一次。抛错：现场变了 stale，否则 read。
    // 绑定服务内部还会独立读索引、work 和接点。逐次核现场，保留真正的 IO 失败；
    // 不从旧服务包装后的动态消息猜测原因。这里只开放绑定冷读所需的 readText/stat。
    let drifted = false;
    let ioFailed = false;
    const current = () => {
        if (!sameContext(ctx, runtime))
            drifted = true;
        return !drifted;
    };
    const unavailable = () => { throw new Error('只允许绑定冷读'); };
    const check = async (read) => {
        if (!current() || ioFailed)
            return unavailable();
        try {
            const item = await read();
            if (!item.ok && item.code === 'io')
                ioFailed = true;
            return item;
        }
        catch (error) {
            ioFailed = true;
            throw error;
        }
        finally {
            current();
        }
    };
    const stat = runtime.workspace.stat?.bind(runtime.workspace);
    const bindingWorkspace = {
        rootDisplay: runtime.rootDisplay,
        readText: path => check(() => runtime.readText(path)),
        stat: path => check(() => stat ? stat(path) : unavailable()),
        identityOf: unavailable, list: unavailable, createFile: unavailable,
        replaceFile: unavailable, deleteFile: unavailable,
    };
    let rawBinding;
    try {
        rawBinding = await runtime.readBind({ sessionId: runtime.sessionId, workspace: bindingWorkspace }, {
            trialTaskId: request.trialTaskId,
            projectDir: request.projectDir,
        });
    }
    catch {
        return fail(current() ? 'read' : 'stale');
    }
    if (!current())
        return fail('stale');
    if (ioFailed)
        return fail('read');
    const binding = interpretBinding(rawBinding, request);
    if (!binding.ok)
        return fail(binding.code);
    const { source, card } = binding.view;
    // 目标只能在本绑定冻结的前章之内，不能越过接点，更不能改退到别支线或最新卡。
    if (request.chapterOrder > source.predecessor.order)
        return fail('scope');
    // 2) 按该项目 indexPath() 另读一次索引。绑定已核过，此处缺失/坏格式按已核依据变化 stale。
    const indexRel = joinPath(request.projectDir, indexPath());
    let rawIndexRead;
    try {
        rawIndexRead = await runtime.readText(indexRel);
    }
    catch {
        return fail(sameContext(ctx, runtime) ? 'read' : 'stale');
    }
    if (!sameContext(ctx, runtime))
        return fail('stale');
    const indexRead = classifyRead(rawIndexRead);
    if (!indexRead.ok)
        return fail(indexRead.code);
    const indexText = indexRead.text;
    let rawIndex;
    try {
        rawIndex = JSON.parse(indexText);
    }
    catch {
        return fail('stale');
    }
    let parsedIndex;
    try {
        parsedIndex = parseProjectIndex(rawIndex);
    }
    catch {
        return fail('stale');
    }
    if (!parsedIndex.ok)
        return fail('stale');
    const index = parsedIndex.index;
    if (index.projectId !== source.projectId)
        return fail('scope');
    const branch = index.branches.find(item => item.id === source.branchId);
    if (branch === undefined)
        return fail('scope');
    const predecessor = index.chapters.find(item => item.id === source.predecessor.chapterId);
    if (predecessor === undefined)
        return fail('stale');
    if (predecessor.branchId !== source.branchId
        || predecessor.order !== source.predecessor.order
        || predecessor.revisionId !== source.predecessor.revisionId)
        return fail('stale');
    const atOrder = index.chapters.filter(item => item.branchId === source.branchId && item.order === request.chapterOrder);
    if (atOrder.length !== 1)
        return fail('scope');
    const target = atOrder[0];
    if (target === undefined)
        return fail('scope');
    if (!isSafeChapterPath(target.file, branch.dir))
        return fail('scope');
    // 3) 按索引精确路径另读一次目标章；即使它就是接点也重核。缺失/非文件 stale，io read。
    const targetRel = joinPath(request.projectDir, target.file);
    let rawTargetRead;
    try {
        rawTargetRead = await runtime.readText(targetRel);
    }
    catch {
        return fail(sameContext(ctx, runtime) ? 'read' : 'stale');
    }
    if (!sameContext(ctx, runtime))
        return fail('stale');
    const targetRead = classifyRead(rawTargetRead);
    if (!targetRead.ok)
        return fail(targetRead.code);
    // 上限与 P 的旧文、11 的拟稿和修订哈希同用 LF 字符串。
    const text = targetRead.text.replace(/\r\n?/gu, '\n');
    if (text.length > MAX_TEXT_UNITS)
        return fail('limit');
    let digest;
    try {
        digest = await runtime.sha256(text);
    }
    catch {
        return fail(sameContext(ctx, runtime) ? 'read' : 'stale');
    }
    if (!sameContext(ctx, runtime))
        return fail('stale');
    if (typeof digest !== 'string' || !isRevisionId(digest))
        return fail('read');
    if (digest !== target.revisionId)
        return fail('stale');
    // 4) stamp 覆盖固定键序的完整选中身份与原始索引字符串，由原 hasher 实算。
    const payload = encodeStamp({
        sessionId: runtime.sessionId,
        rootDisplay: runtime.rootDisplay,
        projectId: source.projectId,
        projectDir: request.projectDir,
        branchId: source.branchId,
        trialTaskId: request.trialTaskId,
        source,
        card,
        chapterId: target.id,
        order: target.order,
        throughOrder: source.predecessor.order,
        revisionId: target.revisionId,
        indexText,
    });
    let stamp;
    try {
        stamp = await runtime.sha256(payload);
    }
    catch {
        return fail(sameContext(ctx, runtime) ? 'read' : 'stale');
    }
    if (!sameContext(ctx, runtime))
        return fail('stale');
    if (typeof stamp !== 'string' || !isRevisionId(stamp))
        return fail('read');
    return {
        ok: true,
        anchor: {
            projectId: source.projectId,
            projectDir: request.projectDir,
            branchId: source.branchId,
            chapterId: target.id,
            revisionId: target.revisionId,
            order: target.order,
            throughOrder: source.predecessor.order,
            text,
            stamp,
        },
    };
}
/**
 * 从已选试读卡锁定一个可试改的正式旧章。
 *
 * @param deps 只读依赖：原 WritingService 的 readStageTrialBind 与真实 HasherPort。
 * @param ctx 原 CallContext；只使用本次 sessionId、workspace 对象与 rootDisplay。
 * @param input 精确业务输入 `{trialTaskId,chapterOrder,projectDir?}`；省略/空串/`.` 等价。
 * @returns 成功 `{ok:true,anchor}`；失败仅 `{ok:false,code}`。不修改输入，不共享可变结果。
 */
export async function readRevisionAnchor(deps, ctx, input) {
    let request;
    try {
        request = parseRequest(input);
    }
    catch {
        return fail('invalid');
    }
    if (request === undefined)
        return fail('invalid');
    let runtime;
    try {
        runtime = captureRuntime(deps, ctx);
    }
    catch {
        return fail('invalid');
    }
    if (runtime === undefined)
        return fail('invalid');
    // 项目目录任一段是控制目录的大小写变体都属范围外；在任何读取之前拒绝。
    if (hasControlDirectorySegment(request.projectDir))
        return fail('scope');
    try {
        return await runAnchor(ctx, request, runtime);
    }
    catch {
        return fail(sameContext(ctx, runtime) ? 'read' : 'stale');
    }
}
