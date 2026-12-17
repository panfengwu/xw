/**
 * 0.2.46 A 线黑盒夹具：只在测试里使用，不是生产适配器。
 *
 * 两种宿主：
 * - createPluginStageHost：走真实 plugin.apply({stageTrialOnly:true}) 与原生演员适配器，
 *   在假宿主里注入确定性子会话替身，用来证明插件正式注册路径能拿到 actionChoices。
 * - createManualStageHost：真实写作工具 + 真实 actor 工具 + 共享 D 登记器，直接注入
 *   确定性运行时，便于做未核/失败/撤场等边界对照；不经过插件默认装配。
 *
 * 只用合成编号、临时目录与确定性替身；不调用真实模型、演员、作品或外部服务。
 */
import assert from 'node:assert/strict';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';
import { createActorTool } from '../../dist/adapters/desktop/actor-tools.js';
import { createWritingToolDefinitions } from '../../dist/adapters/desktop/tools.js';
import { createStageTrialRuntime } from '../../dist/adapters/desktop/stage-trial.js';
import { StageActionEvidence } from '../../dist/application/stage-action-evidence.js';
import { StageSpeechEvidence } from '../../dist/application/stage-speech.js';
import { callerFor } from './bound-beat-fixture.mjs';
import { createFakeActorRuntime } from './fake-actor-runtime.mjs';
import { createFakeDshHost } from './fake-dsh-host.mjs';
import { actorPresetDocument } from './fake-native-host.mjs';

export const P01 = 'P01';
export const P02 = 'P02';
export const P03 = 'P03';
export const P04 = 'P04';
export const ROOM = '栈桥';
export const EMPTY_MATERIALS = {
  async load() { return { ok: true, knowledge: [], relationships: [] }; },
};

/** 合成回包：主动沉默。 */
export const SILENT = { outcome: 'silent', text: '' };
/** 合成回包：一句发言并同刻做一个动作。 */
export const mixed = (text, actionText) => ({ outcome: 'speak', text, actionText });
/** 合成回包：只做动作。 */
export const act = text => ({ outcome: 'act', text });
/** 合成回包：只说话。 */
export const speak = text => ({ outcome: 'speak', text });

function hexId() {
  let n = 0;
  return () => {
    n += 1;
    return n.toString(16).padStart(32, '0');
  };
}

function cleanupHost(host, extra = []) {
  for (const dispose of extra.splice(0).reverse()) {
    try { dispose(); } catch { /* 测试收尾：单项卸载失败不掩盖已发生的工具结果 */ }
  }
  for (const dispose of host.disposers.splice(0).reverse()) {
    try { dispose(); } catch { /* 测试收尾：插件 effect 清理允许失败 */ }
  }
  return host.dispose();
}

/**
 * 手动装配：真实写作工具 + 真实 actor 工具 + 同一个 D 登记器，运行时由测试注入。
 * @param {object} t node:test 上下文。
 * @param {object} options root/responses/runtime/materials/sessionId/maxBeats/timeoutMs。
 */
export function createManualStageHost(t, {
  root,
  responses = {},
  runtime: providedRuntime,
  materials = EMPTY_MATERIALS,
  sessionId = 'p05-manual-session',
  maxConcurrent = 4,
  maxBeats = 4,
  timeoutMs = 2000,
} = {}) {
  const host = createFakeDshHost({ root });
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  const speechEvidence = new StageSpeechEvidence({
    nextRef: (() => { let n = 0; return () => `p05-speech-${String(++n)}`; })(),
  });
  const actionEvidence = new StageActionEvidence({ nextId: hexId() });
  const stageRuntime = createStageTrialRuntime();
  const definitions = createWritingToolDefinitions(
    host.ctx, undefined, false, undefined, false, undefined, true, stageRuntime, true, speechEvidence, false, actionEvidence,
  );
  const disposers = [];
  for (const definition of definitions) {
    disposers.push(host.ctx.tools.register(definition));
  }
  const runtime = providedRuntime ?? createFakeActorRuntime({ responses });
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent,
    timeoutMs,
    maxBeats,
    stageTrialOnly: true,
    speechEvidence,
    actionEvidence,
    materials,
    createRuntime: () => runtime,
  });
  disposers.push(host.ctx.tools.register(actor.tool));
  const c = callerFor(host, root, { sessionId });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { actor.dispose(); } catch { /* 重复关闭 */ }
    try { speechEvidence.dispose(); } catch { /* 重复关闭 */ }
    try { actionEvidence.dispose(); } catch { /* 重复关闭 */ }
    return cleanupHost(host, disposers);
  };
  t.after(() => close());
  return {
    root,
    host,
    runtime,
    actor,
    speech: speechEvidence,
    actions: actionEvidence,
    stageRuntime,
    c,
    call: c.call,
    render: c.render,
    close,
  };
}

function responseFor(responses, actor, prompt) {
  const plan = responses[actor];
  if (typeof plan === 'function') return plan({ actor, prompt });
  if (Array.isArray(plan)) return plan.shift();
  return plan;
}

/**
 * 插件正式注册路径：apply({stageTrialOnly:true}) + 假宿主上的原生演员子会话替身。
 * 写作工具与 actor 工具共享插件内部创建的同一个 D 登记器；调用记录由 actorCalls 提供。
 */
export function createPluginStageHost(t, {
  root,
  responses = {},
  unverifiedActors = [],
  sessionId = 'p05-plugin-session',
  route = { provider: 'fake-provider', model: 'fake-model' },
  timeoutMs = 2000,
  maxBeats = 4,
} = {}) {
  const host = createFakeDshHost({ root });
  const actorCalls = [];
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  host.services.set('agentPresets', {
    async resolve(id) { return { id }; },
    async readDocument(id) { return { agentPreset: id, content: actorPresetDocument() }; },
    async register() { return async () => undefined; },
  });
  host.services.set('llm', {
    async resolveCallConfig(config) { return { ...config }; },
  });
  host.services.set('subagents', {
    getProvider(name) {
      if (name !== 'spawn') return undefined;
      return {
        name: 'spawn',
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
        inheritsParentContext: false,
      };
    },
    async startActivation(spec) {
      const label = typeof spec.label === 'string' ? spec.label : '';
      const actor = label.startsWith('人物演员·') ? label.slice('人物演员·'.length) : '';
      const prompt = Array.isArray(spec.prompt) && typeof spec.prompt[0]?.text === 'string' ? spec.prompt[0].text : '';
      actorCalls.push({ actor, prompt });
      if (!unverifiedActors.includes(actor)) markActorObserved(spec.childId, ['structured_output']);
      const value = responseFor(responses, actor, prompt) ?? { outcome: 'silent', text: '' };
      const result = value?.kind === 'failed'
        ? Promise.resolve({ stopReason: 'error', structured: undefined })
        : Promise.resolve({ stopReason: 'completed', structured: value });
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `message-${String(actorCalls.length)}`,
        result,
        async dispose() {},
      };
    },
  });
  apply(host.ctx, { stageTrialOnly: true, allowGlobalTools: ['skill'], omitTools: [] });
  const agent = {
    id: sessionId,
    session: {
      id: sessionId,
      header: { cwd: root, id: sessionId },
      requestHeader: () => ({ config: route }),
    },
    options: route,
  };
  const makeExec = callId => ({ ...host.exec(agent), callId: callId ?? 'p05-call' });
  const call = (name, args = {}, options = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.execute(args, options.exec ?? makeExec(options.callId));
  };
  call.root = root;
  const render = (name, value) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.output.render({}, value).map(block => block.text ?? '').join('\n');
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { host.disposers.splice(0).reverse().forEach(dispose => { try { dispose(); } catch { /* 测试收尾 */ } }); } catch { /* 测试收尾 */ }
    return host.dispose();
  };
  t.after(() => close());
  return { root, host, call, render, actorCalls, agent, close };
}

/** 取一次 open 的 participants 列表。 */
export function participants(holders) {
  return holders.map(holder => ({ holder, feedback: 'now' }));
}

/** 等待当前 call 的 `writing_begin` 成功并返回 continuationId。 */
export async function begin(call) {
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  return begun.continuationId;
}
