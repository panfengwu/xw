/**
 * 0.2.53 第二轮返修正例：真实宿主 relay 转发形状 → 发前复核 → 规范单块出站 → 离线替身
 * → candidate / evidence；覆盖首拍与次拍、三人并发、合法直投回归、普通主笔/其它预设对照。
 *
 * 合成宿主按已安装宿主公开代码模拟：根 writing 父会话（模型侧名称 lead）用
 * `createAgentMessage(parent, 'lead', spec.prompt)` 把初始任务投成 user 消息——
 * source 恰为 `{kind:'agent-message', form:'relay', senderSessionId:父会话id}`，
 * content 恰为两块 text：固定标头 `Agent lead sent a message: `（末尾一个 ASCII 空格）+ 登记材料；
 * 另追加独立 runtime-context。工具面同时保留上轮 dsh-cua `cua_run_code` own-layer 注册与
 * 预设工具根过滤，证明两轮修复都不回归。
 *
 * 全部人物、材料、指令均为合成测试占位，不是作品正文；模型/桌面/cua/网络全部离线替身，
 * 不 import 宿主安装包，也不启动桌面。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { apply as applyActorScope } from '../dist/adapters/desktop/actor-scope.js';
import {
  ACTOR_STRUCTURED_TOOL,
  ACTOR_SYSTEM_PROMPT,
  bindActor,
  peekActorBinding,
  planActorRequest,
  resetActorBindingsForTests,
  validateActorRequest,
} from '../dist/adapters/desktop/actor-binding.js';
import { createNativeActorRuntime } from '../dist/adapters/desktop/actor-runtime.js';
import { createActorPresetManager } from '../dist/adapters/desktop/actor-preset.js';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import {
  ACTOR_PRESET,
  CANARY,
  DEFAULT_CWD,
  OTHER_PRESET,
  PARENT_ID,
  RELAY_HEADER,
  ROOT_AGENT_NAME,
  WRITER_PRESET,
  createRelayHost,
  relayHeaderFor,
} from './support/actor-053-relay-forward-host.mjs';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const CUA_TOOL = 'cua_run_code';
/** 宿主 `createAgentMessage` 给根父会话 lead 的逐字标头；末尾恰一个 ASCII 空格。 */
const HOST_HEADER = 'Agent lead sent a message: ';

const ACTORS = ['甲一', '乙二', '丙三'];
const MARKERS = {
  甲一: 'SYNTH053R2-ONLY-A1 合成材料：甲一只记得自己把三只合成空桶摆到渡口边。',
  乙二: 'SYNTH053R2-ONLY-B2 合成材料：乙二只听说合成巡检今天会经过渡口。',
  丙三: 'SYNTH053R2-ONLY-C3 合成材料：丙三只记得自己补过一只合成旧鞋。',
};
const BEAT1_MARKER = 'SYNTH053R2-BEAT1-ONLY-A1 合成材料：甲一首拍只看见合成渡口起了风。';
const BEAT2_MARKER = 'SYNTH053R2-BEAT2-ONLY-A1 合成材料：甲一第二拍只听见合成巡检问话。';

/** 用真实材料包拼出合成演员请求；人物与材料均为测试占位。 */
function materialFor(actor, marker = MARKERS[actor]) {
  const built = buildActorPacket({
    actor,
    location: '合成渡口·053二轮',
    present: ['合成巡检'],
    knowledge: [{
      text: marker,
      acquisition: 'witnessed',
      belief: 'believes',
      memory: 'remembers',
    }],
  });
  assert.equal(typeof built.packet?.actor, 'string', `合成材料包应构建成功：${actor}`);
  return { packet: built.packet, prompt: actorPrompt(built.packet) };
}

/** 挂真实 actor-scope + 真实演员预设管理器；返回真实 runtime 所需的 ensurePreset。 */
function mountActorScope(host) {
  const presets = createActorPresetManager(host.ctx, ACTOR_PRESET);
  const ensurePreset = async () => {
    const ensured = await presets.ensure();
    return ensured.ok ? { ok: true } : { ok: false, code: ensured.code, message: ensured.message };
  };
  applyActorScope(host.ctx, { actorPresetId: ACTOR_PRESET });
  return { presets, ensurePreset };
}

function runtimeOf(host, ensurePreset, timeoutMs = 5000) {
  return createNativeActorRuntime({
    ctx: host.ctx,
    agent: host.agent,
    actorPreset: ACTOR_PRESET,
    ensurePreset,
    timeoutMs,
  });
}

function runActor(runtime, material, timeoutMs = 5000) {
  return runtime.run({
    actor: material.packet.actor,
    packet: material.packet,
    prompt: material.prompt,
    signal: new AbortController().signal,
    timeoutMs,
  });
}

function outcomeDigest(result) {
  return JSON.stringify({
    status: result?.status,
    code: result?.code,
    message: result?.message,
    rejectionReason: result?.evidence?.rejectionReason,
    requestVerified: result?.evidence?.requestVerified,
    toolNames: result?.evidence?.toolNames,
  }, null, 2);
}

function relayOf(messages) {
  return messages.find(message => message.source?.kind === 'agent-message');
}

/**
 * 逐层核对入站确为宿主真实 relay 形状：两块 text + 精确 agent-message 来源 + 独立 runtime-context。
 * 这不是直投假环境。
 */
function assertRelayInboundMessages(messages, { prompt, parentId, runtimeContext = true }) {
  assert.equal(Array.isArray(messages), true);
  assert.equal(messages.length, runtimeContext ? 3 : 2, '入站应为 system + relay +（可选）独立 runtime-context');
  const [systemMessage, relayMessage] = messages;
  assert.equal(systemMessage.role, 'system');
  assert.deepEqual(systemMessage.content, [{ type: 'text', text: ACTOR_SYSTEM_PROMPT }], '入站系统提示应为 ACTOR_SYSTEM_PROMPT');
  assert.equal(systemMessage.source?.kind, 'system-prompt');
  assert.equal(typeof systemMessage.id, 'string');

  assert.equal(relayMessage.role, 'user');
  assert.deepEqual(
    Object.keys(relayMessage).sort(),
    ['content', 'id', 'role', 'source'],
    '真实 UserMessage 只含 id/role/content/source',
  );
  assert.equal(typeof relayMessage.id, 'string');
  assert.deepEqual(
    Object.keys(relayMessage.source ?? {}).sort(),
    ['form', 'kind', 'senderSessionId'],
    'relay 来源应恰为三项，不能多也不能少',
  );
  assert.deepEqual(relayMessage.source, { kind: 'agent-message', form: 'relay', senderSessionId: parentId });
  assert.equal(Array.isArray(relayMessage.content), true);
  assert.equal(relayMessage.content.length, 2, '真实 relay content 恰为两块 text');
  for (const block of relayMessage.content) {
    assert.deepEqual(Object.keys(block).sort(), ['text', 'type']);
    assert.equal(block.type, 'text');
  }
  assert.equal(relayMessage.content[0].text, HOST_HEADER, '首块应为宿主固定标头（末尾恰一个 ASCII 空格）');
  assert.equal(relayMessage.content[0].text.endsWith(' '), true);
  assert.equal(relayMessage.content[0].text.endsWith('  '), false);
  assert.equal(relayMessage.content[1].text, prompt, '次块应逐字等于登记的人物包');

  if (runtimeContext) {
    const env = messages[2];
    assert.equal(env.role, 'user');
    assert.equal(env.source?.kind, 'runtime-context');
    assert.equal(env.content.length, 1);
    assert.equal(env.content[0].text.includes(CANARY.runtimeEnv), true, '入站确有环境快照');
    assert.equal(env.content[0].text.includes(CANARY.cuaSection), true, '入站确有 CUA 附加指令');
    assert.equal(env.content[0].text.includes(CANARY.structuredSection), true, '入站确有 structured_output 附加指令');
    assert.equal(env.content[0].text.includes(CANARY.extraInstruction), true, '入站确有附加指令金丝雀');
  }
  return relayMessage;
}

/** 最终出站（options）不得带转发标头、父会话 id、relay 来源字段、runtime-context 或任何金丝雀。 */
function assertCleanActorOutbound(options, { parentId, extraForbidden = [] }) {
  const json = JSON.stringify(options);
  assert.equal(json.includes(HOST_HEADER), false, '最终请求不得含转发标头');
  assert.equal(json.includes('Agent lead sent'), false);
  assert.equal(json.includes(parentId), false, '最终请求不得含父会话 id');
  for (const token of [
    'agent-message',
    'senderSessionId',
    '"form"',
    '"relay"',
    'relay',
    'runtime-context',
    ...Object.values(CANARY),
    ...extraForbidden,
  ]) {
    assert.equal(json.includes(token), false, `最终请求不得含 ${token}`);
  }
}

/** 最终交付给离线替身的 options：仅原系统边界 + 规范单块本人材料，且 tools 仅 structured_output。 */
function assertNormalizedDelivery(delivery, { prompt, relayId, parentId, extraForbidden = [] }) {
  assert.deepEqual(delivery.toolNames, [ACTOR_STRUCTURED_TOOL], '最终交付 tools 仅 structured_output');
  assert.equal(delivery.messages.length, 2, '最终交付恰只有系统边界 + 本人一份原材料');
  assert.deepEqual(delivery.messages.map(message => message.role), ['system', 'user']);
  const [systemMessage, userMessage] = delivery.messages;
  assert.deepEqual(systemMessage.content, [{ type: 'text', text: ACTOR_SYSTEM_PROMPT }], '原系统边界应单块保留');
  assert.equal(systemMessage.source?.kind, 'system-prompt');
  assert.equal(userMessage.role, 'user');
  assert.deepEqual(userMessage.content, [{ type: 'text', text: prompt }], '最终本人材料应为单 text 块且逐字等于 prompt');
  assert.deepEqual(userMessage.source, { kind: 'user' }, '规范出站的来源应为 {kind:"user"}');
  assert.ok(
    Object.keys(userMessage).every(key => ['id', 'role', 'content', 'source'].includes(key)),
    '规范 user 消息不得夹带 relay/sender/form 等字段',
  );
  if (relayId !== undefined) {
    assert.ok(userMessage.id === undefined || userMessage.id === relayId, '可选保留的 id 只能来自原 relay 消息');
  }
  assert.equal(delivery.systemText, ACTOR_SYSTEM_PROMPT);
  assert.equal(delivery.userText, prompt);
  assertCleanActorOutbound(delivery.options, { parentId, extraForbidden });
}

/** candidate 回执与 evidence：逐项正确，且 evidence 脱敏、不含转发/环境正文。 */
function assertActorEvidence(result, { actor, prompt, childId, strippedContexts, parentId }) {
  const evidence = result.evidence;
  assert.equal(evidence.actor, actor);
  assert.equal(evidence.provider, 'spawn');
  assert.equal(evidence.childSessionId, childId);
  assert.equal(evidence.isolation, 'declared-fresh');
  assert.deepEqual(evidence.model, { provider: 'synthetic-053-r2', model: 'offline-double-053-r2' });
  assert.equal(evidence.requestVerified, true);
  assert.deepEqual(evidence.toolNames, [ACTOR_STRUCTURED_TOOL]);
  assert.equal(evidence.finalMessage, prompt);
  assert.equal(evidence.promptSha256, sha(prompt));
  assert.equal(evidence.finalMaterialSha256, sha(prompt));
  assert.equal(evidence.strippedContexts, strippedContexts);
  assert.equal(evidence.rejectionReason, undefined);
  const json = JSON.stringify(evidence);
  assert.equal(json.includes(HOST_HEADER), false, 'evidence 不得含转发标头');
  assert.equal(json.includes(parentId), false, 'evidence 不得含父会话 id');
  for (const token of ['agent-message', 'senderSessionId', 'relay', 'runtime-context', ...Object.values(CANARY)]) {
    assert.equal(json.includes(token), false, `evidence 不得含 ${token}`);
  }
}

test('053-r2 正例：真实 relay 入站 → 发前复核 → 规范单块出站 → candidate/evidence（cua 根不回归）', async () => {
  resetActorBindingsForTests();
  const material = materialFor('甲一');
  const peer = 'SYNTH053R2-PEER-ONLY-不能出现在演员请求里的其他人资料';
  const host = createRelayHost({ peerMaterials: [peer] });
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);
  const result = await runActor(runtime, material);

  assert.equal(host.calls.length, 1, '宿主只启动一次演员子会话');
  const childId = host.calls[0].childId;
  const child = host.agentFor(childId);
  assert.equal(child.session.header.origin, 'subagent');
  assert.equal(child.session.header.parentSession, host.parentId);
  assert.equal(child.session.header.isSeeded, false);
  assert.equal(child.session.header.agentPreset, ACTOR_PRESET);
  assert.equal(host.agent.name, ROOT_AGENT_NAME, '根 writing 父会话的模型侧名称应为 lead');

  // 1) 入站确为真实 relay 转发形状（不是直投假环境）。
  const inbound = host.requestFor(childId);
  const inboundRelay = assertRelayInboundMessages(inbound.messages, { prompt: material.prompt, parentId: host.parentId });
  assert.equal(inbound.messages[1].content[0].text, RELAY_HEADER);
  assert.equal(RELAY_HEADER, HOST_HEADER);
  assert.equal(relayHeaderFor(ROOT_AGENT_NAME), HOST_HEADER);
  assert.equal(inbound.messages.some(message => message.source?.kind === 'runtime-context'), true, '入站确有独立 runtime-context');
  assert.deepEqual(inbound.tools.map(tool => tool.name), [ACTOR_STRUCTURED_TOOL], '入站声明工具面已只剩 structured_output');

  // 2) 上轮工具根/guard 不回归：原始 own layer 仍有两项，组装只留 structured_output。
  const registration = host.registrationFor(childId);
  assert.deepEqual(registration.ownAfterSpawn, [ACTOR_STRUCTURED_TOOL]);
  assert.deepEqual(registration.ownAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL], 'dsh-cua 仍在 agent/created 追加 cua_run_code');
  assert.equal(registration.cuaAttachedAt, 'agent/created');
  assert.deepEqual(registration.rawVisibleAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL], 'restrict 只过滤继承工具，own 两项仍原样可见');
  assert.deepEqual(host.assembledFor(childId).toolNames, [ACTOR_STRUCTURED_TOOL], '组装后用工具根收窄到 structured_output');
  assert.equal(host.setRootCalls.length, 1);
  assert.equal(host.setRootCalls[0].preset, ACTOR_PRESET);
  assert.deepEqual(host.restrictCalls, [{ allow: [] }]);
  assert.equal(host.guardCalls.length, 1);
  assert.equal(host.guardCheck(ACTOR_STRUCTURED_TOOL), undefined);
  assert.match(host.guardCheck(CUA_TOOL) ?? '', /人物只提交自己的候选/u);
  assert.equal(host.suppressRuntimeContextCalls, 1);
  assert.equal(host.resolveCallable(child, CUA_TOOL), undefined);
  assert.equal(host.executeTool(child, CUA_TOOL).code, 'UNKNOWN_TOOL');
  assert.equal(host.cuaExecutions, 0, '全程没有实际调用 cua_run_code');

  // 3) 修复后真实 relay 走通：candidate 回执 + evidence。
  assert.equal(result.status, 'candidate', `真实 relay 应被接受并拿到 candidate 回执：${outcomeDigest(result)}`);
  assert.deepEqual(result.structured, {
    outcome: 'speak',
    text: '“合成候选·甲一。”',
    privateNote: '合成私下顾虑·甲一。',
  }, '候选回执应来自本人离线替身');
  assertActorEvidence(result, {
    actor: '甲一', prompt: material.prompt, childId, strippedContexts: 1, parentId: host.parentId,
  });

  // 4) 最终交给离线替身：严格一次，只有规范单块本人材料，无标头/父 id/转发来源/环境/他人资料。
  const deliveries = host.deliveriesFor(childId);
  assert.equal(deliveries.length, 1, '离线替身严格只收到一次');
  assertNormalizedDelivery(deliveries[0], {
    prompt: material.prompt, relayId: inboundRelay.id, parentId: host.parentId, extraForbidden: [peer],
  });
  assert.equal(host.streamResultFor(childId), deliveries[0].structured, '离线替身返回值沿 next 原样传回');
  assert.deepEqual(host.chainEntries.map(entry => entry.kind), ['host-entry', 'reentry'], '转写+去环境后恰好重入一次');
  assert.equal(host.activationErrors.length, 0, `宿主链路不应有错误：${JSON.stringify(host.activationErrors)}`);
  assert.equal(host.disposed, 1);
  assert.equal(peekActorBinding(childId), undefined, '调用结束后绑定已释放');
});

test('053-r2 正例：真实 relay 无 runtime-context 时仍转写为单块并恰好重入一次，strippedContexts=0', async () => {
  resetActorBindingsForTests();
  const material = materialFor('甲一', BEAT1_MARKER);
  const host = createRelayHost({ runtimeContext: false });
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);
  const result = await runActor(runtime, material);

  assert.equal(host.calls.length, 1);
  const childId = host.calls[0].childId;
  const inbound = host.requestFor(childId);
  assert.equal(inbound.messages.length, 2, '无 runtime-context 时入站只有 system + 两块 relay');
  const inboundRelay = assertRelayInboundMessages(inbound.messages, {
    prompt: material.prompt, parentId: host.parentId, runtimeContext: false,
  });
  assert.equal(inbound.messages[1], inboundRelay);

  assert.equal(result.status, 'candidate', `仅 relay 时也应转写并成功交付：${outcomeDigest(result)}`);
  assertActorEvidence(result, {
    actor: '甲一', prompt: material.prompt, childId, strippedContexts: 0, parentId: host.parentId,
  });

  const deliveries = host.deliveriesFor(childId);
  assert.equal(deliveries.length, 1, '仅转写也不能双发');
  assertNormalizedDelivery(deliveries[0], { prompt: material.prompt, relayId: inboundRelay.id, parentId: host.parentId });
  assert.deepEqual(
    host.chainEntries.map(entry => entry.kind),
    ['host-entry', 'reentry'],
    '没有 runtime-context 可去，但 relay 被转写仍须重放一次再走最终守卫',
  );
  assert.equal(host.deliveries.length, 1, '总交付仍恰好一次');
  assert.equal(host.activationErrors.length, 0, JSON.stringify(host.activationErrors));
  assert.equal(host.cuaExecutions, 0);
});

test('053-r2 正例：首拍与次拍是两个独立 child，都走真实 relay 并各自规范出站', async () => {
  resetActorBindingsForTests();
  const beat1 = materialFor('甲一', BEAT1_MARKER);
  const beat2 = materialFor('甲一', BEAT2_MARKER);
  const host = createRelayHost({ peerMaterials: ['SYNTH053R2-PEER-ONLY-两拍共用他人资料'] });
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);

  const first = await runActor(runtime, beat1);
  const second = await runActor(runtime, beat2);
  const digest = [first, second].map(outcomeDigest);

  assert.equal(host.calls.length, 2, '两拍各启动一次独立子会话');
  const id1 = host.calls[0].childId;
  const id2 = host.calls[1].childId;
  assert.notEqual(id1, id2, '首拍与次拍必须是两个独立 child');
  assert.equal(host.registrations.size, 2);
  const relay1 = assertRelayInboundMessages(host.requestFor(id1).messages, { prompt: beat1.prompt, parentId: host.parentId });
  const relay2 = assertRelayInboundMessages(host.requestFor(id2).messages, { prompt: beat2.prompt, parentId: host.parentId });
  assert.notEqual(relay1.id, relay2.id, '两拍 relay 消息各有自己的消息身份');
  assert.notEqual(beat1.prompt, beat2.prompt);

  assert.deepEqual(
    [first.status, second.status],
    ['candidate', 'candidate'],
    `两拍都应拿到 candidate 回执：\n${digest.join('\n')}`,
  );
  assertActorEvidence(first, { actor: '甲一', prompt: beat1.prompt, childId: id1, strippedContexts: 1, parentId: host.parentId });
  assertActorEvidence(second, { actor: '甲一', prompt: beat2.prompt, childId: id2, strippedContexts: 1, parentId: host.parentId });
  assert.notEqual(first.evidence.finalMaterialSha256, second.evidence.finalMaterialSha256, '两拍材料哈希不同');

  const deliveries1 = host.deliveriesFor(id1);
  const deliveries2 = host.deliveriesFor(id2);
  assert.equal(deliveries1.length, 1);
  assert.equal(deliveries2.length, 1);
  assertNormalizedDelivery(deliveries1[0], {
    prompt: beat1.prompt, relayId: relay1.id, parentId: host.parentId, extraForbidden: [BEAT2_MARKER],
  });
  assertNormalizedDelivery(deliveries2[0], {
    prompt: beat2.prompt, relayId: relay2.id, parentId: host.parentId, extraForbidden: [BEAT1_MARKER],
  });
  assert.equal(host.deliveries.length, 2, '两拍各严格一次，共两次交付');
  assert.deepEqual(
    host.chainEntries.map(entry => entry.kind),
    ['host-entry', 'reentry', 'host-entry', 'reentry'],
    '每拍各重入一次，无额外重放',
  );
  assert.equal(host.cuaExecutions, 0);
  assert.equal(host.activationErrors.length, 0, JSON.stringify(host.activationErrors));
  assert.equal(host.disposed, 2);
});

test('053-r2 正例：三人并发经真实 runtime，各只收到本人 relay 材料、严格一次交付、互不串人', async () => {
  resetActorBindingsForTests();
  const materials = ACTORS.map(actor => materialFor(actor));
  const host = createRelayHost({ peerMaterials: materials.map(material => material.prompt) });
  host.armBarrier(3);
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);

  const results = await Promise.all(materials.map(material => runActor(runtime, material)));
  const digest = results.map(outcomeDigest);

  assert.equal(host.calls.length, 3, '三名演员各自一次宿主启动');
  assert.equal(host.barrier.arrivals, 3, '三份请求在组装前同时在场（并发栅栏到齐）');
  assert.equal(host.setRootCalls.length, 1, '并发下仍只安装一个演员工具根');
  assert.deepEqual(
    results.map(result => result.status),
    ['candidate', 'candidate', 'candidate'],
    `三人并发都应拿到 candidate 回执：\n${digest.join('\n')}`,
  );

  const seenChildIds = new Set();
  const seenRelayIds = new Set();
  for (let index = 0; index < ACTORS.length; index += 1) {
    const actor = ACTORS[index];
    const material = materials[index];
    const result = results[index];
    const childId = result.evidence?.childSessionId;
    assert.equal(typeof childId, 'string');
    assert.equal(seenChildIds.has(childId), false, '每人单独子会话身份');
    seenChildIds.add(childId);

    const registration = host.registrationFor(childId);
    assert.deepEqual(registration.ownAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL]);
    assert.deepEqual(registration.rawVisibleAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL]);
    assert.deepEqual(host.assembledFor(childId).toolNames, [ACTOR_STRUCTURED_TOOL]);

    const inboundRelay = assertRelayInboundMessages(host.requestFor(childId).messages, {
      prompt: material.prompt, parentId: host.parentId,
    });
    assert.equal(seenRelayIds.has(inboundRelay.id), false, '每条 relay 都是独立消息');
    seenRelayIds.add(inboundRelay.id);

    assertActorEvidence(result, {
      actor, prompt: material.prompt, childId, strippedContexts: 1, parentId: host.parentId,
    });
    assert.deepEqual(result.structured, {
      outcome: 'speak',
      text: `“合成候选·${actor}。”`,
      privateNote: `合成私下顾虑·${actor}。`,
    });

    const deliveries = host.deliveriesFor(childId);
    assert.equal(deliveries.length, 1, '每位演员的离线替身严格只收到一次');
    assertNormalizedDelivery(deliveries[0], {
      prompt: material.prompt,
      relayId: inboundRelay.id,
      parentId: host.parentId,
      extraForbidden: ACTORS.filter(other => other !== actor).flatMap(other => [MARKERS[other]]),
    });
    const deliveredJson = JSON.stringify(deliveries[0].options);
    assert.equal(deliveredJson.includes(MARKERS[actor]), true, '最终请求必须带本人材料');
    for (const other of ACTORS) {
      if (other !== actor) assert.equal(deliveredJson.includes(MARKERS[other]), false, `${actor} 的最终请求不得串入 ${other} 的材料`);
    }
  }
  assert.equal(host.deliveries.length, 3, '总共只交付三次，无重复/重放');
  assert.equal(host.disposed, 3);
  assert.equal(host.cuaExecutions, 0);
  assert.equal(host.activationErrors.length, 0, JSON.stringify(host.activationErrors));
  for (const spec of host.calls) {
    const child = host.agentFor(spec.childId);
    assert.equal(host.resolveCallable(child, CUA_TOOL), undefined);
    assert.equal(host.executeTool(child, CUA_TOOL).code, 'UNKNOWN_TOOL');
  }
  assert.equal(host.cuaExecutions, 0);
});

test('053-r2 正例：原合法直投（无 source / {kind:"user"} 单块）仍过，且不触发 relay 转写', async () => {
  const cases = [
    { name: 'user-no-env', inboundForm: 'user', runtimeContext: false, expectedStripped: 0, expectedChain: ['host-entry'] },
    { name: 'none-with-env', inboundForm: 'none', runtimeContext: true, expectedStripped: 1, expectedChain: ['host-entry', 'reentry'] },
    { name: 'user-with-env', inboundForm: 'user', runtimeContext: true, expectedStripped: 1, expectedChain: ['host-entry', 'reentry'] },
  ];
  for (const item of cases) {
    resetActorBindingsForTests();
    const material = materialFor('甲一');
    const host = createRelayHost({ inboundForm: item.inboundForm, runtimeContext: item.runtimeContext });
    const { ensurePreset } = mountActorScope(host);
    const runtime = runtimeOf(host, ensurePreset);
    const result = await runActor(runtime, material);
    const childId = host.calls[0].childId;
    const inbound = host.requestFor(childId);
    assert.equal(inbound.messages.some(message => message.source?.kind === 'agent-message'), false, `${item.name}: 直投入站不得含 agent-message`);
    const directMessage = inbound.messages.find(message => message.role === 'user' && message.source?.kind !== 'runtime-context');
    assert.equal(directMessage.content.length, 1);
    assert.equal(directMessage.content[0].type, 'text');
    assert.equal(directMessage.content[0].text, material.prompt);
    if (item.inboundForm === 'user') assert.deepEqual(directMessage.source, { kind: 'user' });
    else assert.equal('source' in directMessage, false, '无 source 的合法直投保持无 source');
    assert.equal(inbound.messages.length, item.runtimeContext ? 3 : 2);

    assert.equal(result.status, 'candidate', `${item.name}: 合法直投仍应通过：${outcomeDigest(result)}`);
    assertActorEvidence(result, {
      actor: '甲一', prompt: material.prompt, childId, strippedContexts: item.expectedStripped, parentId: host.parentId,
    });
    const deliveries = host.deliveriesFor(childId);
    assert.equal(deliveries.length, 1, `${item.name}: 严格一次交付`);
    const delivered = deliveries[0];
    assert.deepEqual(delivered.toolNames, [ACTOR_STRUCTURED_TOOL]);
    assert.equal(delivered.messages.length, 2);
    assert.deepEqual(delivered.messages.map(message => message.role), ['system', 'user']);
    assert.deepEqual(delivered.messages[0].content, [{ type: 'text', text: ACTOR_SYSTEM_PROMPT }]);
    assert.equal(delivered.messages[1], directMessage, `${item.name}: 合法直投消息对象必须原样保留，不得被 relay 转写`);
    assert.equal(delivered.messages[0], inbound.messages[0], '系统消息对象原样保留');
    assert.equal(delivered.userText, material.prompt);
    if (item.inboundForm === 'user') assert.deepEqual(delivered.messages[1].source, { kind: 'user' });
    else assert.equal('source' in delivered.messages[1], false);
    assert.deepEqual(host.chainEntries.map(entry => entry.kind), item.expectedChain, `${item.name}: 重放次数/原因应只来自 runtime-context`);
    if (item.expectedChain.length === 1) {
      assert.equal(delivered.options, inbound, `${item.name}: 无过滤无转写时不应重建请求对象`);
    }
    assertCleanActorOutbound(delivered.options, { parentId: host.parentId });
    assert.equal(host.cuaExecutions, 0);
    assert.equal(host.activationErrors.length, 0, JSON.stringify(host.activationErrors));
  }
});

test('053-r2 正例：普通主笔与其它预设收到真实 agent-message relay 时原样放行，不按演员过滤/规范化', async () => {
  resetActorBindingsForTests();
  const host = createRelayHost();
  mountActorScope(host);
  assert.equal(host.setRootCalls.length, 1, '演员预设作用域工具根仍安装');
  assert.equal(host.setRootCalls[0].preset, ACTOR_PRESET);
  assert.equal(host.rootFor(WRITER_PRESET), undefined);
  assert.equal(host.rootFor(OTHER_PRESET), undefined);

  // 普通主笔（根 writing 会话）收到真实 relay：不按演员语义过滤/改写。
  const writer = host.agent;
  const writerPrompt = 'SYNTH053R2-WRITER-MATERIAL 合成主笔收到的转发材料，不是演员材料。';
  const writerSender = 'session-subagent-053-r2-writer-sender';
  const writerTools = host.assembleToolNames(writer);
  for (const name of ['read', 'skill', 'write', 'propose_action', 'writing_adopt', 'writing_opening_trial', 'writing_actor_stage', CUA_TOOL]) {
    assert.ok(writerTools.includes(name), `主笔应仍可见 ${name}`);
  }
  assert.deepEqual(writerTools, host.rawVisibleNames(writer), '主笔工具面即原始 visible，不被演员根过滤');
  assert.equal(writerTools.includes(ACTOR_STRUCTURED_TOOL), false);
  const writerSent = host.sendNonActorRelay(writer, {
    prompt: writerPrompt, senderSessionId: writerSender, senderName: 'agent-1', withRuntimeContext: true,
  });
  assert.equal(host.deliveries.length, 1);
  const writerDelivery = host.deliveries[0];
  assert.equal(writerDelivery.sessionId, writer.session.id);
  assert.equal(writerDelivery.options, writerSent.options, '主笔请求必须原对象原样交付，不重放/不改写');
  assert.deepEqual(writerDelivery.toolNames, writerTools, '主笔工具面不被演员根过滤');
  assert.equal(writerDelivery.messages.length, 3, '主笔保留 relay 两块与 runtime-context');
  const writerRelay = writerDelivery.messages[1];
  assert.equal(writerRelay, writerSent.options.messages[1], '主笔收到的 relay 消息对象原样保留');
  assert.equal(writerRelay.role, 'user');
  assert.equal(writerRelay.content.length, 2, '主笔的 relay 保留两块，不被压成一块');
  assert.equal(writerRelay.content[0].text, 'Agent agent-1 sent a message: ');
  assert.equal(writerRelay.content[1].text, writerPrompt);
  assert.deepEqual(writerRelay.source, {
    kind: 'agent-message', form: 'relay', senderSessionId: writerSender,
  }, '主笔的 relay 来源原样保留，不被成 {kind:"user"}');
  assert.equal(writerDelivery.messages[2].source.kind, 'runtime-context', '主笔的 runtime-context 不被演员守卫删除');
  assert.equal(writerDelivery.systemText, host.buildSystemPrompt(writer));
  assert.equal(JSON.stringify(writerDelivery.options).includes('agent-message'), true);
  assert.deepEqual(host.chainEntries.map(entry => entry.kind), ['host-entry'], '主笔请求不重入、不转写');
  assert.equal(peekActorBinding(writer.session.id), undefined, '主笔不会被登记成演员');

  // 另一个非演员预设收到真实 relay：同样原样放行。
  const other = host.addAgent({ id: 'session-other-preset-053-r2', preset: OTHER_PRESET });
  const otherPrompt = 'SYNTH053R2-OTHER-PRESET-MATERIAL 合成其它预设收到的转发材料。';
  const otherTools = host.assembleToolNames(other);
  for (const name of ['read', 'skill', 'writing_stage_review', 'writing_stage_probe', CUA_TOOL]) {
    assert.ok(otherTools.includes(name), `其它预设应仍可见 ${name}`);
  }
  assert.deepEqual(otherTools, host.rawVisibleNames(other));
  assert.equal(otherTools.includes(ACTOR_STRUCTURED_TOOL), false);
  const otherSent = host.sendNonActorRelay(other, {
    prompt: otherPrompt, senderSessionId: host.parentId, senderName: ROOT_AGENT_NAME, withRuntimeContext: true,
  });
  assert.equal(host.deliveries.length, 2);
  const otherDelivery = host.deliveries[1];
  assert.equal(otherDelivery.options, otherSent.options, '其它预设请求原对象原样交付');
  assert.deepEqual(otherDelivery.toolNames, otherTools);
  assert.equal(otherDelivery.messages.length, 3);
  const otherRelay = otherDelivery.messages[1];
  assert.equal(otherRelay, otherSent.options.messages[1]);
  assert.equal(otherRelay.content.length, 2);
  assert.equal(otherRelay.content[0].text, HOST_HEADER);
  assert.equal(otherRelay.content[1].text, otherPrompt);
  assert.deepEqual(otherRelay.source, {
    kind: 'agent-message', form: 'relay', senderSessionId: host.parentId,
  });
  assert.equal(otherDelivery.messages[2].source.kind, 'runtime-context');
  assert.deepEqual(host.chainEntries.map(entry => entry.kind), ['host-entry', 'host-entry'], '非演员会话均不重入');
  assert.equal(peekActorBinding(other.session.id), undefined);
  assert.equal(host.activationErrors.length, 0);
});

test('053-r2 正例：validateActorRequest 精确接受真实 relay；planActorRequest 规范化为单块并仍拒未过滤环境', () => {
  resetActorBindingsForTests();
  const host = createRelayHost();
  const childId = 'actor-relay-validate-053';
  const prompt = materialFor('甲一').prompt;
  const fakeAgent = {
    session: { id: childId, header: { agentPreset: ACTOR_PRESET, cwd: DEFAULT_CWD } },
  };
  const inbound = host.buildInboundMessages(fakeAgent, prompt);
  const relay = assertRelayInboundMessages(inbound, { prompt, parentId: host.parentId });
  const tools = [{ name: ACTOR_STRUCTURED_TOOL }];

  const handle = bindActor({ childId, parentId: host.parentId, actor: '甲一', prompt });
  try {
    const binding = peekActorBinding(childId);
    assert.ok(binding, '应能读到绑定');

    // validate 本身不剥环境：仍含 runtime-context 时应按环境拒绝（而非来源拒绝）。
    const fullCheck = validateActorRequest({ sessionId: childId, messages: inbound, tools }, binding);
    assert.equal(fullCheck.ok, false, 'validate 不负责过滤：未过滤的 runtime-context 仍应拒绝');
    assert.match(fullCheck.reason, /运行环境/u, '修复后应先通过 relay 来源/格式，再按运行环境正文拒绝');

    // 真实 relay（无 runtime-context）逐字被接受。
    const relayOnly = inbound.filter(message => message.source?.kind !== 'runtime-context');
    assert.equal(relayOnly.length, 2);
    const relayCheck = validateActorRequest({ sessionId: childId, messages: relayOnly, tools }, binding);
    assert.equal(relayCheck.ok, true, `validateActorRequest 应精确接受真实 relay：${JSON.stringify(relayCheck)}`);
    assert.deepEqual(relayCheck.toolNames, [ACTOR_STRUCTURED_TOOL]);

    // plan：去掉 runtime-context + 把已核准 relay 转写成规范单块本人材料；stripped 仅记 runtime-context 数。
    const plan = planActorRequest({ sessionId: childId, messages: inbound, tools }, binding);
    assert.equal(plan.ok, true, `planActorRequest 应接受并转写真实 relay：${JSON.stringify(plan)}`);
    assert.equal(plan.stripped, 1, 'stripped 仍只数 runtime-context 消息，不含标头/转发');
    assert.deepEqual(plan.options.messages.map(message => message.role), ['system', 'user']);
    const normalized = plan.options.messages[1];
    assert.equal(normalized.role, 'user');
    assert.deepEqual(normalized.content, [{ type: 'text', text: prompt }], '最终材料必须只剩单 text 块且逐字等于绑定 prompt');
    assert.deepEqual(normalized.source, { kind: 'user' });
    assert.ok(normalized.id === undefined || normalized.id === relay.id, '保留可选 id 时只能来自原 relay');
    assert.equal(JSON.stringify(plan.options).includes(HOST_HEADER), false);
    assert.equal(JSON.stringify(plan.options).includes(host.parentId), false);
    assert.equal(JSON.stringify(plan.options).includes('agent-message'), false);

    // 即使没有 runtime-context，已核准 relay 也必须被转写（stripped=0 但 options 已规范）。
    const planNoEnv = planActorRequest({ sessionId: childId, messages: relayOnly, tools }, binding);
    assert.equal(planNoEnv.ok, true, JSON.stringify(planNoEnv));
    assert.equal(planNoEnv.stripped, 0, '无 runtime-context 时 stripped 为 0');
    assert.deepEqual(planNoEnv.options.messages.map(message => message.role), ['system', 'user']);
    assert.deepEqual(planNoEnv.options.messages[1].content, [{ type: 'text', text: prompt }]);
    assert.deepEqual(planNoEnv.options.messages[1].source, { kind: 'user' });

    // 合法直投（无 source / {kind:'user'} 单块）仍直接通过，且 plan 不把它当 relay 转写。
    const directNone = { id: 'synthetic-direct-none', role: 'user', content: [{ type: 'text', text: prompt }] };
    const directUser = { id: 'synthetic-direct-user', role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'user' } };
    for (const direct of [directNone, directUser]) {
      const check = validateActorRequest({ sessionId: childId, messages: [inbound[0], direct], tools }, binding);
      assert.equal(check.ok, true, JSON.stringify(check));
      const directPlan = planActorRequest({ sessionId: childId, messages: [inbound[0], direct], tools }, binding);
      assert.equal(directPlan.ok, true, JSON.stringify(directPlan));
      assert.equal(directPlan.stripped, 0);
      assert.equal(directPlan.options.messages[1], direct, '合法直投消息对象不得被 relay 转写');
    }

    // 精确性对照：错父会话/缺尾随空格/两块但来源为 user 都不能被当作合法 relay。
    const wrongSender = host.relayMessage(prompt, { senderSessionId: 'session-not-the-parent', senderName: ROOT_AGENT_NAME });
    const wrongHeader = { ...relay, content: [{ type: 'text', text: 'Agent lead sent a message:' }, { type: 'text', text: prompt }] };
    const twoBlocksUserSource = { ...relay, source: { kind: 'user' } };
    for (const bad of [wrongSender, wrongHeader, twoBlocksUserSource]) {
      const check = validateActorRequest({ sessionId: childId, messages: [inbound[0], bad], tools }, binding);
      assert.equal(check.ok, false, `非精确 relay 不得被接受：${JSON.stringify(bad)}`);
    }
  } finally {
    handle.close();
    resetActorBindingsForTests();
  }
});
