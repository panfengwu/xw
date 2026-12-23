/**
 * F4 原生演员适配（DSH Desktop）：把应用层演员端口接到宿主 `ctx.subagents`。
 *
 * 每次唤醒都是单独一次 `spawn` 子会话：不继承父级会话、显式选演员预设、跟随本次
 * 会话模型选择、带结构化输出契约。发出前核对后端隔离声明与预设组合；请求发出后由
 * 演员预设里的 `actor-scope` 守卫再核对一次实际输入。超时、取消、失败与主动沉默
 * 分别返回；句柄在每次调用结束时释放。
 *
 * 本轮未安装、未调用模型：这里的成功路径是代码与夹具可核的调用面，真实回包待验。
 */
import { createHash, randomUUID } from 'node:crypto';
import { ACTOR_OUTCOME_GUIDANCE } from '../../domain/actor-context.js';
import { bindActor, ACTOR_SYSTEM_PROMPT } from './actor-binding.js';
import { verifyActorPresetComposition } from './actor-preset.js';
const ACTOR_TEXT_DESCRIPTION = 'speak 填本拍说出口的原话；act 填可见动作；propose 填只供主笔考虑且本拍未说未做的走法；silent 传空字符串。';
/** 演员候选的结构化输出契约。 */
export const ACTOR_OUTPUT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['outcome', 'text'],
    properties: {
        outcome: {
            type: 'string',
            enum: ['speak', 'act', 'propose', 'silent'],
            description: ACTOR_OUTCOME_GUIDANCE,
        },
        text: { type: 'string', description: ACTOR_TEXT_DESCRIPTION },
        privateNote: { type: 'string', description: '可空。只给主写手的私下顾虑，不传给下一个人物' },
    },
};
/** 仅 stage 试读的结构化契约：speak 可附同刻外显动作 actionText，仍只提交一个候选。 */
export const STAGE_ACTOR_OUTPUT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['outcome', 'text'],
    properties: {
        outcome: {
            type: 'string',
            enum: ['speak', 'act', 'propose', 'silent'],
            description: ACTOR_OUTCOME_GUIDANCE,
        },
        text: { type: 'string', description: ACTOR_TEXT_DESCRIPTION },
        actionText: { type: 'string', description: '仅 speak 可选：同刻本人外显动作，省略或传空串表示只说不做；act 请只用 text，不能把非空动作塞进其它 outcome' },
        privateNote: { type: 'string', description: '可空。只给主写手的私下顾虑，不传给下一个人物' },
    },
};
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function sha256(text) {
    return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}
/** 与取消信号赛跑；调用方稍后仍会释放句柄。 */
function raceSignal(promise, signal) {
    return new Promise((resolve, reject) => {
        const stop = () => { reject(signal.reason instanceof Error ? signal.reason : new Error('aborted')); };
        if (signal.aborted) {
            stop();
            return;
        }
        signal.addEventListener('abort', stop, { once: true });
        promise.then(value => { signal.removeEventListener('abort', stop); resolve(value); }, error => { signal.removeEventListener('abort', stop); reject(error); });
    });
}
function servicesOf(ctx) {
    const subagents = ctx.get('subagents');
    const llm = ctx.get('llm');
    const workingDirectory = ctx.get('workingDirectory');
    return {
        ...(typeof subagents?.getProvider === 'function' && typeof subagents.startActivation === 'function'
            ? { subagents: subagents } : {}),
        ...(typeof llm?.resolveCallConfig === 'function' ? { llm: llm } : {}),
        ...(typeof workingDirectory?.get === 'function' ? { workingDirectory: workingDirectory } : {}),
    };
}
/** 读取当前主写手的模型路由：请求头优先，创建选项回退。 */
function routeOf(agent) {
    const header = agent.session.requestHeader?.()?.config;
    if (header !== undefined && typeof header.provider === 'string' && typeof header.model === 'string'
        && header.provider.length > 0 && header.model.length > 0) {
        return {
            provider: header.provider,
            model: header.model,
            ...(header.reasoningEffort === undefined ? {} : { reasoningEffort: header.reasoningEffort }),
        };
    }
    const options = agent.options;
    if (options?.provider !== undefined && options.provider.length > 0
        && options.model !== undefined && options.model.length > 0) {
        return {
            provider: options.provider,
            model: options.model,
            ...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
        };
    }
    return undefined;
}
/**
 * 创建一个绑定到当前主写手 Agent 的原生演员运行时。
 * @param options 宿主上下文、Agent、演员预设与时限。
 */
export function createNativeActorRuntime(options) {
    const { ctx, agent, actorPreset } = options;
    const expectedSystemPrompt = options.actorBoundary ?? ACTOR_SYSTEM_PROMPT;
    const outputSchema = options.actorOutputSchema ?? ACTOR_OUTPUT_SCHEMA;
    let model;
    const remember = (config) => {
        model = {
            provider: config.provider,
            model: config.model,
            ...(config.reasoningEffort === undefined ? {} : { reasoningEffort: config.reasoningEffort }),
        };
        return model;
    };
    async function preflight() {
        const ensured = await options.ensurePreset();
        if (!ensured.ok)
            return ensured;
        const services = servicesOf(ctx);
        if (services.subagents === undefined) {
            return { ok: false, code: 'actor_subagents_unavailable', message: '当前宿主没有子会话能力；按普通写作继续，不拿父上下文补救' };
        }
        const provider = services.subagents.getProvider('spawn');
        if (provider === undefined) {
            return { ok: false, code: 'actor_isolation_unavailable', message: '宿主的 spawn 子会话后端不可用；无法确认隔离，未发出请求' };
        }
        if (provider.inheritsParentContext !== false) {
            return { ok: false, code: 'actor_isolation_unverified', message: '会话被后端标为继承父级上下文；不满足独立人物演员，未发出请求' };
        }
        const capabilities = provider.capabilities;
        if (capabilities.agentPreset !== true || capabilities.agentOptions !== true || capabilities.outputSchema !== true) {
            return { ok: false, code: 'actor_isolation_unverified', message: '子会话后端不能同时指定演员预设、模型与结构化输出；未发出请求' };
        }
        const composition = await verifyActorPresetComposition(ctx, actorPreset, expectedSystemPrompt);
        if (!composition.ok)
            return composition;
        const route = routeOf(agent);
        if (route === undefined) {
            return { ok: false, code: 'actor_model_unselected', message: '还没有可用的本次模型选择；请先在 DSH 选择模型' };
        }
        if (services.llm === undefined) {
            return { ok: false, code: 'actor_llm_unavailable', message: '宿主没有模型服务，无法跟随本次模型选择；未发出请求' };
        }
        return { ok: true, provider: provider.name, isolation: 'declared-fresh', note: `演员预设 ${actorPreset}` };
    }
    async function resolveModel(signal) {
        const services = servicesOf(ctx);
        const route = routeOf(agent);
        if (route === undefined || services.llm === undefined) {
            throw new Error('没有可用的本次模型选择；未发出请求');
        }
        const resolved = await services.llm.resolveCallConfig(route, signal);
        return remember(resolved);
    }
    async function run(request) {
        const startedAt = new Date().toISOString();
        // 宿主启动事实只增不清：not-started(1) → start-attempted(2) → started(3)。
        // 回调异常只影响回调本身，绝不改变本次结果，也不把异常文本交给演员/作者。
        let hostStartStage = 0;
        const emitHostStart = (event) => {
            const next = event === 'not-started' ? 1 : event === 'start-attempted' ? 2 : 3;
            if (next <= hostStartStage)
                return;
            hostStartStage = next;
            try {
                request.onHostStart?.(event);
            }
            catch {
                // 只记录启动事实；事件回调异常不外泄。
            }
        };
        try {
            const preflightResult = await preflight();
            if (!preflightResult.ok) {
                return { status: 'failed', code: preflightResult.code, message: preflightResult.message };
            }
            const services = servicesOf(ctx);
            if (services.subagents === undefined)
                return { status: 'failed', code: 'actor_subagents_unavailable', message: '没有子会话能力' };
            const controller = new AbortController();
            const timeoutMs = Math.max(1000, options.timeoutMs ?? 90_000);
            let timedOut = false;
            const onOuterAbort = () => controller.abort(request.signal.reason);
            if (request.signal.aborted)
                onOuterAbort();
            else
                request.signal.addEventListener('abort', onOuterAbort, { once: true });
            const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('actor timeout')); }, timeoutMs);
            const childId = randomUUID();
            const prompt = request.prompt;
            let binding;
            let activation;
            let evidence;
            const modelSelection = model ?? await (async () => {
                try {
                    // 配置解析的等待也受本次取消/时限约束：宿主不响应 signal 时不能卡住整个 run。
                    return await raceSignal(resolveModel(controller.signal), controller.signal);
                }
                catch (error) {
                    controller.abort(error);
                    return undefined;
                }
            })();
            try {
                if (request.signal.aborted)
                    return { status: 'cancelled', code: 'actor_cancelled', message: '场景已撤换或关闭' };
                if (timedOut)
                    return { status: 'timeout', code: 'actor_timeout', message: '演员没有在时限内交回候选' };
                if (modelSelection === undefined) {
                    return { status: 'failed', code: 'actor_model_unselected', message: '没有可用的本次模型选择；未发出请求' };
                }
                // 异步配置解析完成之后、真正启动宿主之前的最后复核：只有明确 true 才继续。
                // 复核本身可能挂起（例如排队核活），同样受本次取消/时限约束。
                const canStart = request.canStart;
                if (typeof canStart === 'function') {
                    let allowed = false;
                    try {
                        allowed = (await raceSignal(Promise.resolve().then(() => canStart()), controller.signal)) === true;
                    }
                    catch {
                        allowed = false;
                    }
                    if (request.signal.aborted)
                        return { status: 'cancelled', code: 'actor_cancelled', message: '场景已撤换或关闭' };
                    if (timedOut)
                        return { status: 'timeout', code: 'actor_timeout', message: '演员没有在时限内交回候选' };
                    if (!allowed) {
                        return { status: 'failed', code: 'actor_start_blocked', message: '启动前复核未通过；未发出请求' };
                    }
                }
                if (request.signal.aborted)
                    return { status: 'cancelled', code: 'actor_cancelled', message: '场景已撤换或关闭' };
                if (timedOut)
                    return { status: 'timeout', code: 'actor_timeout', message: '演员没有在时限内交回候选' };
                binding = bindActor({
                    childId,
                    parentId: agent.session.id,
                    presetId: actorPreset,
                    actor: request.actor,
                    prompt,
                    systemPrompt: expectedSystemPrompt,
                });
                const cwd = services.workingDirectory?.get(agent.session) ?? agent.session.header?.cwd;
                // 从这里起才是向宿主发出的启动尝试：先同步记录 start-attempted，再调用 startActivation。
                emitHostStart('start-attempted');
                const activationPromise = services.subagents.startActivation({
                    provider: 'spawn',
                    childId,
                    label: `人物演员·${request.actor}`,
                    parent: agent,
                    ...(cwd === undefined ? {} : { cwd }),
                    agentPreset: actorPreset,
                    agentOptions: {
                        provider: modelSelection.provider,
                        model: modelSelection.model,
                        ...(modelSelection.reasoningEffort === undefined ? {} : { reasoningEffort: modelSelection.reasoningEffort }),
                    },
                    outputSchema,
                    prompt: [{ type: 'text', text: prompt }],
                    signal: controller.signal,
                    delivery: 'caller',
                });
                // 超时/取消可能先于 startActivation 返回；晚到的句柄也要释放。
                // started 只在 activation promise 真正 resolve 时补发：真实启动的计数必须保真。
                activationPromise.then(handle => {
                    emitHostStart('started');
                    if (controller.signal.aborted && activation === undefined) {
                        void handle.dispose().catch(() => undefined);
                    }
                }, () => undefined);
                activation = await raceSignal(activationPromise, controller.signal);
                const result = await raceSignal(activation.result, controller.signal);
                const endedAt = new Date().toISOString();
                const summary = binding.summary();
                evidence = {
                    actor: request.actor,
                    provider: preflightResult.provider,
                    childSessionId: activation.childId,
                    model: modelSelection,
                    isolation: 'declared-fresh',
                    requestVerified: binding.observed(),
                    toolNames: summary.toolNames,
                    finalMessage: prompt,
                    promptSha256: sha256(prompt),
                    strippedContexts: summary.strippedContexts,
                    ...(summary.finalMaterialSha256 === undefined ? {} : { finalMaterialSha256: summary.finalMaterialSha256 }),
                    ...(summary.failure === undefined ? {} : { rejectionReason: summary.failure }),
                    startedAt,
                    endedAt,
                };
                if (!binding.observed()) {
                    return { status: 'failed', code: 'actor_isolation_unverified', message: '子会话守卫没有核对到这份请求；不声称演员已经演出', evidence };
                }
                if (result.stopReason !== 'completed') {
                    return { status: 'failed', code: `actor_stopped_${result.stopReason}`, message: `人物子会话未正常完成（${result.stopReason}）`, evidence };
                }
                if (result.structured === undefined) {
                    return { status: 'failed', code: 'actor_output_missing', message: '人物没有交回结构化候选', evidence };
                }
                return { status: 'candidate', structured: result.structured, evidence };
            }
            catch (error) {
                if (request.signal.aborted)
                    return { status: 'cancelled', code: 'actor_cancelled', message: '场景已撤换或关闭' };
                if (timedOut)
                    return { status: 'timeout', code: 'actor_timeout', message: '演员没有在时限内交回候选' };
                if (evidence === undefined && binding !== undefined && modelSelection !== undefined) {
                    const summary = binding.summary();
                    evidence = {
                        actor: request.actor,
                        provider: preflightResult.provider,
                        ...(activation === undefined ? {} : { childSessionId: activation.childId }),
                        model: modelSelection,
                        isolation: 'declared-fresh',
                        requestVerified: binding.observed(),
                        toolNames: summary.toolNames,
                        finalMessage: prompt,
                        promptSha256: sha256(prompt),
                        strippedContexts: summary.strippedContexts,
                        ...(summary.finalMaterialSha256 === undefined ? {} : { finalMaterialSha256: summary.finalMaterialSha256 }),
                        ...(summary.failure === undefined ? {} : { rejectionReason: summary.failure }),
                        startedAt,
                        endedAt: new Date().toISOString(),
                    };
                }
                return { status: 'failed', code: 'actor_runtime_failed', message: errorMessage(error), ...(evidence === undefined ? {} : { evidence }) };
            }
            finally {
                clearTimeout(timer);
                request.signal.removeEventListener('abort', onOuterAbort);
                binding?.close();
                if (activation !== undefined) {
                    try {
                        await activation.dispose();
                    }
                    catch {
                        // 清理失败不再改变本次结果；宿主会回收会话作用域。
                    }
                }
            }
        }
        finally {
            // 任何未走到 start-attempted 的返回/抛出路径都补发 not-started；已发过则不重复。
            if (hostStartStage < 2)
                emitHostStart('not-started');
        }
    }
    return { preflight: async () => preflight(), run, modelSelection: () => model };
}
