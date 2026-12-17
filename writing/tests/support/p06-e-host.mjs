/**
 * 并行 06 E 线独立黑盒夹具：绑定首拍投递（priorActions）对照与目标验收。
 *
 * 只用合成编号、临时项目、真实工具入口、生产插件 apply 与确定性运行端替身；
 * 不调用真实模型/演员/作品/会话/凭据/外部服务，不读取真实作品，不写共享 dist。
 *
 * 两种宿主：
 * - createEHost：真实写作工具定义 + 真实 actor 工具 + 同一动作/说听登记器（手动装配，
 *   与 p05-a-host 同法）；运行端由确定性替身注入，便于逐请求核对最终材料包。
 * - createEPluginHost：真实 plugin.apply({stageTrialOnly:true}) 的实际注册路径，
 *   宿主子会话服务用编号运行端替身；用来证明生产插件注册路径也能拿到并投递 priorActions。
 *
 * 这里只提供测试夹具与通用断言，不预置任何期望投递结果，也不读取任务书生成期望。
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';
import { createNodeLocalBackend } from '../../dist/adapters/node-local/workspace.js';
import { WritingService } from '../../dist/application/writing-service.js';
import { actorPrompt, buildActorPacket } from '../../dist/domain/actor-context.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../../dist/domain/continuation.js';
import { createFakeActorRuntime, packetOf } from './fake-actor-runtime.mjs';
import { createFakeDshHost } from './fake-dsh-host.mjs';
import { actorPresetDocument } from './fake-native-host.mjs';
import { createManualStageHost } from './p05-a-host.mjs';
import {
  createProject, expectToolArgsError, readWork, snapshot,
} from './bound-beat-fixture.mjs';

export { createFakeActorRuntime, createProject, expectToolArgsError, packetOf, readWork, snapshot };

export const ROOM = '栈桥';
export const SILENT = { outcome: 'silent', text: '' };
/** 合成回包：一句发言并同刻做一个动作。 */
export const mixed = (text, actionText, privateNote) => ({
  outcome: 'speak', text, actionText, ...(privateNote === undefined ? {} : { privateNote }),
});
/** 合成回包：只做动作。 */
export const act = (text, privateNote) => ({
  outcome: 'act', text, ...(privateNote === undefined ? {} : { privateNote }),
});
/** 合成回包：只说话。 */
export const speak = (text, privateNote) => ({
  outcome: 'speak', text, ...(privateNote === undefined ? {} : { privateNote }),
});

/** 工作记录绝对路径（临时项目内）。 */
export function workPathOf(root, continuationId) {
  return join(root, '.writing', 'work', `${continuationId}.json`);
}

/** 手动装配宿主（真实写作/演员工具 + 同一登记器 + 注入确定运行端）。 */
export function createEHost(t, options) {
  return createManualStageHost(t, options);
}

/**
 * 生产插件 apply 实际注册宿主：apply({stageTrialOnly:true}) 注册全部写作/演员工具，
 * 宿主 subagents 服务用编号运行端替身回包；actorCalls 记录每次实际注册路径发出的请求。
 * 工具调用可显式指定 sessionId（绑定用写手会话，绑定首拍 open 用新会话）。
 */
export function createEPluginHost(t, {
  root,
  responses = {},
  sessionId = 'p06-e-plugin-session',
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
      // 编号运行端替身：与真实请求核对同样的结构化输出观察标记，不调用模型。
      markActorObserved(spec.childId, ['structured_output']);
      const value = responseFor(responses, actor, prompt) ?? SILENT;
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
  // 生产插件实际注册；本样本绑定首拍同场唤醒 4 人，用插件既有的 actorStage 限额配置。
  apply(host.ctx, { stageTrialOnly: true, allowGlobalTools: ['skill'], omitTools: [], actorStage: { maxConcurrent: 4 } });
  const agents = new Map();
  function agentFor(id) {
    const existing = agents.get(id);
    if (existing !== undefined) return existing;
    const agent = {
      id,
      session: {
        id,
        header: { cwd: root, id },
        requestHeader: () => ({ config: route }),
      },
      options: route,
    };
    agents.set(id, agent);
    return agent;
  }
  const call = (name, args = {}, options = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    const agent = agentFor(options.sessionId ?? sessionId);
    const exec = { ...host.exec(agent), callId: options.callId ?? 'p06-e-plugin-call' };
    return definition.execute(args, exec);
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
    try {
      host.disposers.splice(0).reverse().forEach(dispose => { try { dispose(); } catch { /* 测试收尾 */ } });
    } catch { /* 测试收尾 */ }
    return host.dispose();
  };
  t.after(() => close());
  return { root, host, call, render, actorCalls, agent: agentFor(sessionId), close };
}

function responseFor(responses, actor, prompt) {
  const plan = responses[actor];
  if (typeof plan === 'function') return plan({ actor, prompt });
  if (Array.isArray(plan)) return plan.shift();
  return plan;
}

/* ------------------------------------------------------------------ */
/* 真实工具调用小助手                                                  */
/* ------------------------------------------------------------------ */

export async function beginContinuation(call) {
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, `writing_begin 失败：${JSON.stringify(begun)}`);
  return begun.continuationId;
}

export function roomScene(holders, extra = {}) {
  return {
    location: ROOM,
    participants: holders.map(holder => ({ holder, feedback: 'now' })),
    ...extra,
  };
}

export async function openRegisteredScene(call, continuationId, holders, { extra = {}, options } = {}) {
  const opened = await call('writing_actor_stage', {
    action: 'open', continuationId, scene: roomScene(holders, extra),
  }, options);
  assert.equal(opened.ok, true, `open 失败：${JSON.stringify(opened)}`);
  return opened;
}

export async function dispatchRegisteredScene(call, sceneId, wake, options) {
  const dispatched = await call('writing_actor_stage', {
    action: 'dispatch', sceneId, ...(wake === undefined ? {} : { wake }),
  }, options);
  assert.equal(dispatched.ok, true, `dispatch 失败：${JSON.stringify(dispatched)}`);
  return dispatched;
}

export function candidateOf(dispatched, actor) {
  const row = dispatched.rows?.find(item => item.actor === actor);
  assert.ok(row?.candidate, `缺少 ${actor} 候选：${JSON.stringify(dispatched.rows)}`);
  return row.candidate;
}

export async function selectCandidates(call, sceneId, candidateIds, options) {
  const selected = await call('writing_actor_stage', { action: 'select', sceneId, candidateIds }, options);
  assert.equal(selected.ok, true, `select 失败：${JSON.stringify(selected)}`);
  return selected;
}

/** 取 next 返回的第 n 个动作引用（引用只给主写手，不投演员）。 */
export function actionChoiceOf(next, index = 0) {
  assert.equal(Array.isArray(next.actionChoices), true, `next 应带动作引用：${JSON.stringify(next)}`);
  const choice = next.actionChoices[index];
  assert.ok(choice, `缺少第 ${String(index)} 个动作引用：${JSON.stringify(next.actionChoices)}`);
  return choice;
}

/** 按视图下标取已核视图的短引用；不存在即测试夹具视图与回执不一致。 */
export function sawRefAt(choice, viewIndex) {
  const view = choice.saw?.find(item => item.viewIndex === viewIndex);
  assert.ok(view, `动作引用缺少 viewIndex=${String(viewIndex)}：${JSON.stringify(choice.saw)}`);
  return view.sawRef;
}

export async function nextBeat(call, sceneId, views, wake, options) {
  const next = await call('writing_actor_stage', {
    action: 'next', sceneId, views, ...(wake === undefined ? {} : { wake }),
  }, options);
  assert.equal(next.ok, true, `next 失败：${JSON.stringify(next)}`);
  return next;
}

export async function freezeDraft(call, { continuationId, text, speechRef, relation = 'keep' }, options) {
  const draft = await call('writing_draft', {
    continuationId,
    text,
    ...(speechRef === undefined ? {} : { speechRetentions: [{ speechRef, relation }] }),
  }, options);
  assert.equal(draft.ok, true, `冻结失败：${JSON.stringify(draft)}`);
  return draft;
}

export async function passReview(call, {
  continuationId, draftId, actionRetentions, trialInflight,
  verdict = 'pass', summary = '同版回读通过。', findings = [],
}, options) {
  const reviewed = await call('writing_review', {
    continuationId,
    draftId,
    verdict,
    summary,
    findings,
    ...(trialInflight === undefined ? {} : { trialInflight }),
    ...(actionRetentions === undefined ? {} : { actionRetentions }),
  }, options);
  assert.equal(reviewed.ok, true, `审核失败：${JSON.stringify(reviewed)}`);
  return reviewed;
}

export async function previewCard(call, { continuationId, draftId }, options) {
  const preview = await call('writing_preview', { continuationId, draftId }, options);
  assert.equal(preview.ok, true, `试读失败：${JSON.stringify(preview)}`);
  return preview;
}

/**
 * 由宿主作者问答选一张已展示卡并调用真实 writing_trial_bind。
 * 单卡时选唯一可用项；多卡时可按卡尾或原文短摘（hint）辨认，绝不替作者默认最新。
 */
export async function bindPreview(call, host, previewId, callId, { hint } = {}) {
  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const usable = question.options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
    const tail6 = String(previewId).slice(-6);
    const byTail = usable.find(option => option.label.includes(`卡尾${tail6}`));
    const byHint = hint === undefined
      ? []
      : usable.filter(option => option.label.includes(hint) || (option.description ?? '').includes(hint));
    const option = byTail ?? (usable.length === 1 ? usable[0] : undefined) ?? (byHint.length === 1 ? byHint[0] : undefined);
    assert.ok(option, `没有匹配的绑定选项：${JSON.stringify(usable)}`);
    return { selected: [option.label] };
  });
  const binding = await call('writing_trial_bind', {}, { callId });
  assert.equal(binding.ok, true, `绑定失败：${JSON.stringify(binding)}`);
  return binding;
}

/** 绑定首拍 open：只读绑定与来源；不派发任何演员。 */
export async function openBoundScene(call, {
  trialTaskId, scene, sessionId, callId, projectDir,
}) {
  return call('writing_actor_stage', {
    action: 'open',
    trialTaskId,
    ...(projectDir === undefined ? {} : { projectDir }),
    scene,
  }, { sessionId, callId });
}

/** 绑定首拍 dispatch：只唤醒 feedback=now 的人；绑定场不产生 speechRef/evidence。 */
export async function dispatchBoundScene(call, sceneId, sessionId) {
  return call('writing_actor_stage', { action: 'dispatch', sceneId }, { sessionId });
}

/* ------------------------------------------------------------------ */
/* 冷读：从磁盘重新构造 stage 服务，不共享宿主内存                       */
/* ------------------------------------------------------------------ */

export function coldStage(root, sessionId = 'p06-e-cold-reader') {
  const backend = createNodeLocalBackend({ root });
  const service = new WritingService({
    author: {},
    clock: backend.clock,
    ids: backend.ids,
    hasher: backend.hasher,
  }, { stageTrialOnly: true });
  return { service, ctx: { sessionId, workspace: backend.workspace } };
}

export async function coldActions(root, trialTaskId, actor) {
  const { service, ctx } = coldStage(root);
  return service.readStageTrialActorActions(ctx, { trialTaskId, actor });
}

export async function coldSpeech(root, trialTaskId, actor) {
  const { service, ctx } = coldStage(root);
  return service.readStageTrialActorSpeech(ctx, { trialTaskId, actor });
}

export function assertActionRead(result, expected, label = '') {
  assert.equal(result?.ok, true, `${label}: 动作冷读应成功：${JSON.stringify(result)}`);
  assert.equal(result.action, 'read-trial-actor-actions');
  assert.equal(result.readOnly, true);
  assert.equal(result.actionStatus, expected.status ?? 'recorded');
  assert.deepEqual(result.did, expected.did ?? [], `${label}: 本人 did 投影不符`);
  assert.deepEqual(result.saw, expected.saw ?? [], `${label}: 本人 saw 投影不符`);
}

export function assertSpeechRead(result, expected, label = '') {
  assert.equal(result?.ok, true, `${label}: 说听冷读应成功：${JSON.stringify(result)}`);
  assert.equal(result.speechStatus, expected.status ?? 'recorded');
  assert.deepEqual(result.said, expected.said ?? [], `${label}: 本人 said 投影不符`);
  assert.deepEqual(result.heard, expected.heard ?? [], `${label}: 本人 heard 投影不符`);
}

/* ------------------------------------------------------------------ */
/* 材料包与旧消息对照                                                  */
/* ------------------------------------------------------------------ */

/** 实际请求必须正好是 actorPrompt(材料包)，并返回材料包。 */
export function actorPacket(request, label = '') {
  const packet = packetOf(request);
  assert.equal(request.prompt, actorPrompt(packet), `${label}: 最终请求必须逐字等于 actorPrompt(packet)`);
  return packet;
}

/** 去掉 0.2.47 新增的顶层 priorActions，只留旧材料，用来核对旧消息。 */
export function withoutPriorActions(packet) {
  const copy = {};
  for (const [key, value] of Object.entries(packet)) {
    if (key !== 'priorActions') copy[key] = value;
  }
  return copy;
}

/**
 * 按 046b 旧材料期望独立构建旧材料包：只含本人旧说听、当前感知、情境与空知识/关系；
 * 不传 priorActions，因此结果就是旧请求的材料包基线。
 */
export function expectedOldPacket({ actor, location = ROOM, present, priorScene, perceived = [] }) {
  const perceptions = perceived.map(item => ({
    holder: actor,
    channel: item.channel,
    fragment: item.fragment,
    basis: '合成来路',
    ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
  }));
  return buildActorPacket({
    actor,
    location,
    present,
    ...(priorScene === undefined ? {} : { priorScene }),
    ...(perceptions.length === 0 ? {} : { perceptions }),
  }).packet;
}

/**
 * 由冷读说听构造旧 priorScene 期望：每次发生计 1（本夹具每个有效项只出现一次）。
 * 两桶都空时返回 undefined（整字段省略）。
 */
export function priorSceneFromSpeech(speech) {
  assert.equal(speech?.ok, true, `priorScene 需要成功的说听冷读：${JSON.stringify(speech)}`);
  const said = speech.said.map(item => ({ text: item.text, times: 1 }));
  const heard = speech.heard.map(item => ({
    channel: item.channel,
    fragment: item.fragment,
    ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
    times: 1,
  }));
  if (said.length === 0 && heard.length === 0) return undefined;
  return { said, heard };
}

/**
 * 核对“删除新增字段后，旧消息与同伴材料都不变”：
 * - 实际请求 = actorPrompt(实际材料包)；
 * - 去掉 priorActions 后的旧材料包逐项等于旧基线；
 * - 旧消息文本逐字等于旧基线提示。
 */
export function assertOldMessageUnchanged(request, expectedOld, label = '') {
  const packet = actorPacket(request, label);
  const stripped = withoutPriorActions(packet);
  assert.deepEqual(stripped, expectedOld, `${label}: 删除 priorActions 后旧材料必须逐字不变`);
  assert.equal(actorPrompt(stripped), actorPrompt(expectedOld), `${label}: 删除 priorActions 后旧消息必须逐字不变`);
}

/** 文本中不得夹带给定标记（对 packet JSON 与 prompt 分别核对）。 */
export function assertNoLeaks(request, packet, markers, label = '') {
  const packetText = JSON.stringify(packet);
  for (const marker of markers) {
    assert.equal(packetText.includes(marker), false, `${label}: 材料包不得夹带 ${marker}`);
    assert.equal(request.prompt.includes(marker), false, `${label}: 最终消息不得夹带 ${marker}`);
  }
}

/** 通信材料里不得出现路径、栈或后台运行端字段；这些标记适用于任何演员消息。 */
export function commonLeakMarkers(root, binding, { reviewId, previewId, draftId, continuationId, versionId, actionRefs = [], sawRefs = [], candidateIds = [], extra = [] } = {}) {
  const markers = [
    '.writing', root,
    'trialbind-', binding?.trialTaskId,
    'actionRef', 'sawRef', 'actionChoices', 'actionRetentions',
    'trialActions', 'trialInflight',
    'sha256', 'bindingDigest', 'speechDigest',
    'childSessionId', 'finalMessage', 'requestVerified', 'promptSha256', 'isolation', 'provider',
    'speaker', 'holder', 'acquisition',
    'privateNote',
    ...(reviewId === undefined ? [] : [reviewId]),
    ...(previewId === undefined ? [] : [previewId]),
    ...(draftId === undefined ? [] : [draftId]),
    ...(continuationId === undefined ? [] : [continuationId]),
    ...(versionId === undefined ? [] : [versionId]),
    ...actionRefs, ...sawRefs, ...candidateIds,
    ...extra,
  ].filter(marker => typeof marker === 'string' && marker.length > 0);
  return [...new Set(markers)];
}
