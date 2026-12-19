/**
 * 0.2.53 正例：带宿主 dsh-cua 附加 `cua_run_code` 的演员声明 → 组装 → 发送前复核
 * → 离线替身实际交付 → candidate 回执 / evidence。
 *
 * 合成宿主忠实模拟 dsh-tools 的分层语义：子会话 own layer 同时有 spawn 契约的
 * structured_output 与 dsh-cua 在 agent/created 时挂入的 cua_run_code；预设层
 * restrict 只过滤继承工具，不过滤 own layer。修复后的 actor-scope 通过
 * ctx.tools.setRoot 安装只放行 structured_output 的预设作用域工具根，使声明、组装
 * 与执行解析三处都只剩 structured_output。
 *
 * 全部人物、材料、指令都是合成测试占位，不是作品正文；模型、桌面与网络全部离线替身，
 * 不 import 宿主安装包，也不启动桌面或调用真实 cua。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ActorStage } from '../dist/application/actor-stage.js';
import { apply as applyActorScope } from '../dist/adapters/desktop/actor-scope.js';
import {
  ACTOR_STRUCTURED_TOOL,
  ACTOR_SYSTEM_PROMPT,
  peekActorBinding,
  resetActorBindingsForTests,
} from '../dist/adapters/desktop/actor-binding.js';
import { createNativeActorRuntime } from '../dist/adapters/desktop/actor-runtime.js';
import { createActorPresetManager } from '../dist/adapters/desktop/actor-preset.js';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import {
  ACTOR_PRESET,
  CANARY,
  OTHER_PRESET,
  WRITER_PRESET,
  createSendHost,
} from './support/actor-053-send-host.mjs';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const ACTORS = ['甲一', '乙二', '丙三'];
const MATERIAL_MARKERS = {
  甲一: 'SYNTH053-ONLY-A1 合成材料：甲一只记得自己把三只合成空桶摆到渡口边。',
  乙二: 'SYNTH053-ONLY-B2 合成材料：乙二只听说合成巡检今天会经过渡口。',
  丙三: 'SYNTH053-ONLY-C3 合成材料：丙三只记得自己补过一只合成旧鞋。',
};
const CUA_TOOL = 'cua_run_code';

/** 用真实材料包拼出合成演员请求；人物与材料均为测试占位。 */
function materialFor(actor) {
  const built = buildActorPacket({
    actor,
    location: '合成渡口·053',
    present: ['合成巡检'],
    knowledge: [{
      text: MATERIAL_MARKERS[actor],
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

test('053 正例：own layer 原始注册两项 → 演员工具根只放行 structured_output → candidate 回执与 evidence', async () => {
  resetActorBindingsForTests();
  const material = materialFor('甲一');
  const host = createSendHost({ peerMaterials: [material.prompt] });
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);
  const result = await runActor(runtime, material);

  assert.equal(host.calls.length, 1, '宿主只启动一次演员子会话');
  const childId = host.calls[0].childId;
  const child = host.agentFor(childId);
  const registration = host.registrationFor(childId);

  // 1) 原始注册层确实有两项：spawn 给 structured_output，dsh-cua 在 agent/created 追加 cua_run_code。
  assert.deepEqual(registration.ownAfterSpawn, [ACTOR_STRUCTURED_TOOL], 'spawn 契约先注册 structured_output');
  assert.deepEqual(registration.ownAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL], 'agent/created 时 host 在 own layer 追加 cua_run_code：原始注册层确有两项');
  assert.equal(registration.cuaAttachedAt, 'agent/created', 'cua_run_code 在 agent/created 时加入');
  const spawnAt = host.timeline.findIndex(entry => entry.kind === 'spawn-contract' && entry.childId === childId);
  const attachAt = host.timeline.findIndex(entry => entry.kind === 'dsh-cua:attach' && entry.childId === childId);
  assert.ok(spawnAt >= 0 && attachAt > spawnAt, '先注册 structured_output，再在 agent/created 时追加 cua_run_code');
  assert.deepEqual(registration.rawVisibleAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL], '预设层 restrict 只过滤继承工具，own layer 的两项仍原样可见');
  assert.equal(host.rawVisibleNames(child).includes('read'), false, '继承的全局只读工具已被 restrict({allow:[]}) 遮住');
  assert.deepEqual(host.restrictCalls, [{ allow: [] }], 'actor-scope 仍保留 restrict({allow:[]})');
  assert.equal(host.guardCalls.length, 1, 'actor-scope 仍安装执行 guard');
  assert.equal(host.guardCheck(ACTOR_STRUCTURED_TOOL), undefined);
  assert.match(host.guardCheck(CUA_TOOL) ?? '', /人物只提交自己的候选/u, 'guard 仍拒绝非 structured_output 工具');
  assert.equal(host.suppressRuntimeContextCalls, 1, 'actor-scope 仍压制宿主 runtime-context');

  // 2) 修复后的工具根：组装请求只含 structured_output；根只装在演员预设作用域。
  const assembled = host.assembledFor(childId);
  assert.deepEqual(
    assembled.toolNames,
    [ACTOR_STRUCTURED_TOOL],
    `组装请求的工具面应只剩 structured_output；setRootCalls=${String(host.setRootCalls.length)}；宿主错误=${JSON.stringify(host.activationErrors)}`,
  );
  assert.equal(host.setRootCalls.length, 1, 'actor-scope 应通过 ctx.tools.setRoot 安装一次工具根');
  assert.equal(host.setRootCalls[0].preset, ACTOR_PRESET, '工具根装在演员预设作用域');
  assert.ok(host.rootFor(ACTOR_PRESET), '演员预设作用域应选到工具根');
  assert.equal(host.rootFor(WRITER_PRESET), undefined, '普通主笔预设不装演员根');
  assert.equal(host.rootFor(OTHER_PRESET), undefined, '其它预设不装演员根');

  // 3) candidate 回执与 evidence。
  assert.equal(result.status, 'candidate', `演员应拿到 candidate 回执：${outcomeDigest(result)}`);
  assert.deepEqual(result.structured, {
    outcome: 'speak',
    text: '“合成候选·甲一。”',
    privateNote: '合成私下顾虑·甲一。',
  }, '离线替身返回的合成候选应原样进入 candidate 回执');
  const evidence = result.evidence;
  assert.equal(evidence.actor, '甲一');
  assert.equal(evidence.provider, 'spawn');
  assert.equal(evidence.childSessionId, childId);
  assert.equal(evidence.isolation, 'declared-fresh');
  assert.deepEqual(evidence.model, { provider: 'synthetic-053', model: 'offline-double-053' });
  assert.equal(evidence.requestVerified, true);
  assert.deepEqual(evidence.toolNames, [ACTOR_STRUCTURED_TOOL]);
  assert.equal(evidence.finalMessage, material.prompt);
  assert.equal(evidence.promptSha256, sha(material.prompt));
  assert.equal(evidence.finalMaterialSha256, sha(material.prompt));
  assert.equal(evidence.strippedContexts, 1);
  assert.equal(evidence.rejectionReason, undefined);

  // 4) 最终交给离线替身：严格一次，只有 structured_output，材料是本人那份。
  const deliveries = host.deliveriesFor(childId);
  assert.equal(deliveries.length, 1, '离线替身对这位演员严格只收到一次请求');
  assert.deepEqual(deliveries[0].toolNames, [ACTOR_STRUCTURED_TOOL]);
  assert.equal(deliveries[0].userText, material.prompt);
  assert.equal(host.streamResultFor(childId), deliveries[0].structured, '离线替身的返回值沿 next 原样传回');
  assert.deepEqual(host.chainEntries.map(entry => entry.kind), ['host-entry', 'reentry'], '删除 runtime-context 后的副本只重入监听器链一次');
  assert.equal(host.activationErrors.length, 0, `宿主链路不应有错误：${JSON.stringify(host.activationErrors)}`);
  assert.equal(host.cuaExecutions, 0, '全程没有实际调用 cua_run_code');

  // 5) 执行解析：root.get 中没有 cua_run_code，即不可调用；只有 structured_output。
  assert.deepEqual(host.assembleToolNames(child), [ACTOR_STRUCTURED_TOOL]);
  assert.equal(host.resolveCallable(child, CUA_TOOL), undefined, 'root.get(cua_run_code) 应不存在');
  const cuaCall = host.executeTool(child, CUA_TOOL);
  assert.equal(cuaCall.ok, false);
  assert.equal(cuaCall.code, 'UNKNOWN_TOOL', '绕过声明直接执行 cua_run_code 也应在根解析层被拒');
  assert.equal(host.cuaExecutions, 0, '被拒的执行没有桌面副作用');
  assert.equal(peekActorBinding(childId), undefined, '调用结束后绑定已释放');
  assert.equal(host.disposed, 1, '子会话句柄已释放');

  // 6) 演员根已安装时，普通主笔的工具面仍不被影响。
  const writerTools = host.assembleToolNames(host.agent);
  for (const name of ['read', 'skill', 'write', 'writing_adopt', 'writing_opening_trial', 'writing_actor_stage', CUA_TOOL]) {
    assert.ok(writerTools.includes(name), `普通主笔仍应看见 ${name}`);
  }
  assert.equal(writerTools.includes(ACTOR_STRUCTURED_TOOL), false, '普通主笔不应被塞进演员的 structured_output');
});

test('053 正例：三人并发经真实 runtime 各只收到本人材料、严格一次交付、互不串人', async () => {
  resetActorBindingsForTests();
  const materials = ACTORS.map(actor => materialFor(actor));
  const host = createSendHost({ peerMaterials: materials.map(material => material.prompt) });
  host.armBarrier(3);
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);

  const results = await Promise.all(materials.map(material => runActor(runtime, material)));
  const digest = results.map(outcomeDigest);

  assert.equal(host.calls.length, 3, '三名演员各自一次宿主启动');
  assert.equal(host.barrier.arrivals, 3, '三份请求在组装前同时在场（并发栅栏到齐）');
  assert.deepEqual(
    results.map(result => result.status),
    ['candidate', 'candidate', 'candidate'],
    `三人并发都应返回 candidate 回执：\n${digest.join('\n')}`,
  );
  assert.equal(host.setRootCalls.length, 1, '并发下仍只安装一个演员工具根');

  // 原始 own layer 仍有 structured_output + cua_run_code；组装后只剩 structured_output。
  for (const spec of host.calls) {
    const registration = host.registrationFor(spec.childId);
    assert.deepEqual(registration.ownAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL]);
    assert.deepEqual(registration.rawVisibleAfterCreated, [ACTOR_STRUCTURED_TOOL, CUA_TOOL]);
    assert.deepEqual(host.assembledFor(spec.childId).toolNames, [ACTOR_STRUCTURED_TOOL], `组装请求工具面只能有 structured_output：${spec.childId}`);
    const deliveries = host.deliveriesFor(spec.childId);
    assert.equal(deliveries.length, 1, '每位演员的离线替身严格只收到一次');
    assert.deepEqual(deliveries[0].toolNames, [ACTOR_STRUCTURED_TOOL]);
  }
  assert.equal(host.deliveries.length, 3, '总共只交付三次，无重复/重放');
  assert.equal(host.cuaExecutions, 0);
  assert.equal(host.activationErrors.length, 0, `宿主链路不应有错误：${JSON.stringify(host.activationErrors)}`);

  // 逐人核对回执、evidence 与材料隔离。
  const seenChildIds = new Set();
  const deliveredUserTexts = new Set();
  for (let index = 0; index < ACTORS.length; index += 1) {
    const actor = ACTORS[index];
    const material = materials[index];
    const result = results[index];
    const childId = result.evidence?.childSessionId;
    assert.equal(typeof childId, 'string', `应有子会话 ID：${actor}`);
    assert.equal(seenChildIds.has(childId), false, '每人单独子会话身份');
    seenChildIds.add(childId);
    assert.equal(result.evidence.actor, actor);
    assert.equal(result.evidence.requestVerified, true);
    assert.deepEqual(result.evidence.toolNames, [ACTOR_STRUCTURED_TOOL]);
    assert.equal(result.evidence.finalMessage, material.prompt);
    assert.equal(result.evidence.promptSha256, sha(material.prompt));
    assert.equal(result.evidence.finalMaterialSha256, sha(material.prompt), `材料哈希应为本人材料：${actor}`);
    assert.equal(result.evidence.strippedContexts, 1);
    assert.equal(result.evidence.rejectionReason, undefined);
    assert.equal(result.structured.text, `“合成候选·${actor}。”`, 'candidate 回执应对应本人');

    const deliveries = host.deliveriesFor(childId);
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].userText, material.prompt);
    assert.deepEqual(deliveries[0].messages.map(message => message.role), ['system', 'user'], '最终请求只含系统提示与本人材料');
    const deliveredJson = JSON.stringify(deliveries[0].options);
    assert.equal(deliveredJson.includes(MATERIAL_MARKERS[actor]), true, '最终请求必须带本人材料');
    for (const other of ACTORS) {
      if (other !== actor) assert.equal(deliveredJson.includes(MATERIAL_MARKERS[other]), false, `${actor} 的最终请求不得串入 ${other} 的材料`);
    }
    for (const key of Object.keys(CANARY)) {
      assert.equal(deliveredJson.includes(CANARY[key]), false, `最终请求不得含 ${key} 金丝雀`);
    }
    deliveredUserTexts.add(deliveries[0].userText);
  }
  assert.equal(deliveredUserTexts.size, 3, '三份最终材料互不相同');
  for (const spec of host.calls) {
    const child = host.agentFor(spec.childId);
    assert.equal(host.resolveCallable(child, CUA_TOOL), undefined);
    assert.equal(host.executeTool(child, CUA_TOOL).code, 'UNKNOWN_TOOL');
  }
  assert.equal(host.cuaExecutions, 0, '并发下也没有任何 cua 执行');
  assert.equal(peekActorBinding([...seenChildIds][0]), undefined, '调用结束后绑定已释放');
});

test('053 正例：系统提示恰为 ACTOR_SYSTEM_PROMPT；CUA/结构化指令、运行环境与他人资料不进最终请求', async () => {
  resetActorBindingsForTests();
  const material = materialFor('乙二');
  const peer = 'SYNTH053-PEER-ONLY-不能出现在乙二请求中的其他人的资料';
  const host = createSendHost({ peerMaterials: [material.prompt, peer] });
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);
  const result = await runActor(runtime, material);

  assert.equal(host.calls.length, 1);
  const childId = host.calls[0].childId;
  const child = host.agentFor(childId);

  // 宿主确实带有额外 CUA / structured_output 指令节与 runtime-context，不是“空环境”。
  const sections = host.systemSections(child);
  assert.equal(sections.some(section => section.complete === true && section.text === ACTOR_SYSTEM_PROMPT), true, '演员 persona 节应为完整系统提示');
  assert.equal(sections.some(section => section.text === CANARY.cuaSection), true, '宿主确实挂有 CUA 指令节');
  assert.equal(sections.some(section => section.text === CANARY.structuredSection), true, '宿主确实挂有 structured_output 指令节');
  const initial = host.requestFor(childId);
  assert.equal(initial.messages.length, 3, '宿主组装时带了 runtime-context');
  assert.equal(initial.messages[2].source.kind, 'runtime-context');
  assert.equal(initial.messages[2].content[0].text.includes(CANARY.runtimeEnv), true);
  assert.equal(initial.messages[2].content[0].text.includes(CANARY.cuaSection), true);
  assert.equal(initial.messages[2].content[0].text.includes(CANARY.structuredSection), true);
  assert.equal(initial.messages[2].content[0].text.includes(CANARY.peerMaterial), true);
  assert.equal(initial.messages[2].content[0].text.includes(peer), true);
  assert.deepEqual(host.rawVisibleNames(childId), [ACTOR_STRUCTURED_TOOL, CUA_TOOL], '原始 visible 确有额外桌面工具');

  assert.equal(result.status, 'candidate', `过滤后应成功交付：${outcomeDigest(result)}`);
  const deliveries = host.deliveriesFor(childId);
  assert.equal(deliveries.length, 1, '最终离线替身严格只收到一次');
  const delivered = deliveries[0];
  const deliveredJson = JSON.stringify(delivered.options);
  assert.equal(delivered.systemText, ACTOR_SYSTEM_PROMPT, '最终系统提示恰为 ACTOR_SYSTEM_PROMPT');
  assert.deepEqual(delivered.messages.map(message => message.role), ['system', 'user'], '最终消息只剩系统提示与本人材料');
  assert.equal(delivered.messages[0].content.length, 1);
  assert.equal(delivered.messages[0].content[0].text, ACTOR_SYSTEM_PROMPT);
  assert.equal(delivered.messages[1].content[0].text, material.prompt);
  assert.equal(deliveredJson.includes('runtime-context'), false, '最终请求不含 runtime-context 消息');
  for (const key of Object.keys(CANARY)) {
    assert.equal(deliveredJson.includes(CANARY[key]), false, `最终请求不得含 ${key} 金丝雀`);
  }
  assert.equal(deliveredJson.includes(peer), false, '其他人的资料不进入最终请求');
  assert.equal(deliveredJson.includes('HOST53-WRITING-SECTION-CANARY'), false, '其它预设的写作说明不进入最终请求');
  const evidence = result.evidence;
  assert.equal(evidence.strippedContexts, 1);
  assert.equal(evidence.finalMaterialSha256, sha(material.prompt));
  assert.equal(JSON.stringify(evidence).includes(CANARY.runtimeEnv), false, 'evidence 脱敏，不含环境正文');
});

test('053 正例：ActorStage 三人 dispatch 的 candidate 回执与 evidence 可核、材料哈希吻合', async () => {
  resetActorBindingsForTests();
  const host = createSendHost({ peerMaterials: ACTORS.map(actor => MATERIAL_MARKERS[actor]) });
  host.armBarrier(3);
  const { ensurePreset } = mountActorScope(host);
  const runtime = runtimeOf(host, ensurePreset);
  const loads = [];
  const stage = new ActorStage({
    runtime,
    materials: {
      async load({ actor }) {
        loads.push(actor);
        return {
          ok: true,
          knowledge: [{
            text: MATERIAL_MARKERS[actor],
            acquisition: 'witnessed',
            belief: 'believes',
            memory: 'remembers',
          }],
          relationships: [],
        };
      },
    },
    now: () => '2026-12-19T00:00:00.000Z',
    timeoutMs: 5000,
    maxConcurrent: 3,
    maxBeats: 2,
    nextSceneId: () => 'stage-053-synthetic',
  });
  const identity = {
    sessionId: host.agent.session.id,
    workspaceKey: 'C:/synthetic-053/workspace',
    registered: true,
    opening: false,
    projectId: 'synthetic-project-053',
    branchId: 'main',
    continuationId: 'synthetic-cont-053',
    predecessor: { chapterId: 'synthetic-ch-053', revisionId: `sha256:${'0'.repeat(64)}`, order: 8 },
  };
  const opened = stage.open(identity, {
    location: '合成渡口·053',
    participants: ACTORS.map(actor => ({ holder: actor, feedback: 'now', position: `合成位置：${actor}在渡口边` })),
    unresolved: ['合成悬而未决的事：巡检是否到场'],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const rowDigest = JSON.stringify(dispatched.rows.map(row => ({ actor: row.actor, status: row.status, code: row.code, message: row.message })));
  const evidenceDigest = JSON.stringify((dispatched.evidence ?? []).map(item => ({
    actor: item.actor,
    requestVerified: item.requestVerified,
    toolNames: item.toolNames,
    rejectionReason: item.rejectionReason,
  })));
  assert.deepEqual([...dispatched.rows.map(row => row.actor)].sort(), [...ACTORS].sort(), '三名 now 人物各有一行回执');
  assert.deepEqual(
    dispatched.rows.map(row => row.status),
    ['candidate', 'candidate', 'candidate'],
    `三名演员都应有 candidate 回执：rows=${rowDigest}；evidence=${evidenceDigest}`,
  );
  assert.equal(dispatched.candidatesOnly, true);
  assert.equal(dispatched.stateWritten, false);
  assert.deepEqual([...loads].sort(), [...ACTORS].sort(), '每人只取一次本人材料');
  assert.equal(host.calls.length, 3);
  assert.equal(host.barrier.arrivals, 3);
  assert.equal(host.deliveries.length, 3, '三份请求各交付一次');
  assert.equal(host.setRootCalls.length, 1);
  assert.equal(dispatched.evidence.length, 3, '三人各有可核 evidence');

  // 从宿主启动参数取 ActorStage 实际组装的材料提示，再逐人核对 candidate 回执 / evidence / 交付。
  const promptByActor = new Map();
  for (const spec of host.calls) {
    const prompt = spec.prompt[0].text;
    const marker = '仅使用下面的本角色材料：\n';
    const packet = JSON.parse(prompt.slice(prompt.indexOf(marker) + marker.length));
    promptByActor.set(packet.actor, prompt);
    assert.deepEqual(host.assembledFor(spec.childId).toolNames, [ACTOR_STRUCTURED_TOOL], 'ActorStage 组装出的工具面也只有 structured_output');
  }
  assert.equal(promptByActor.size, 3);

  const seenChildIds = new Set();
  for (const row of dispatched.rows) {
    const actor = row.actor;
    const prompt = promptByActor.get(actor);
    assert.equal(typeof prompt, 'string', `应捕获 ${actor} 的最终材料提示`);
    assert.equal(prompt.includes(MATERIAL_MARKERS[actor]), true, 'ActorStage 的提示应含本人材料');
    assert.equal(row.status, 'candidate');
    assert.equal(row.candidate.actor, actor);
    assert.equal(row.candidate.outcome, 'speak');
    assert.equal(row.candidate.candidateId, `${opened.scene.sceneId}:b1:${actor}`, 'candidate 回执带稳定候选 ID');
    assert.equal(row.candidate.text, `“合成候选·${actor}。”`, 'candidate 回执来自本人的离线替身回包');

    const item = dispatched.evidence.find(entry => entry.actor === actor);
    assert.ok(item, `应有 ${actor} 的 evidence`);
    assert.equal(item.requestVerified, true);
    assert.deepEqual(item.toolNames, [ACTOR_STRUCTURED_TOOL]);
    assert.equal(item.finalMessage, prompt);
    assert.equal(item.promptSha256, sha(prompt));
    assert.equal(item.finalMaterialSha256, sha(prompt));
    assert.equal(item.strippedContexts, 1);
    assert.equal(item.rejectionReason, undefined);
    assert.equal(item.isolation, 'declared-fresh');
    assert.equal(seenChildIds.has(item.childSessionId), false, '每人单独子会话身份');
    seenChildIds.add(item.childSessionId);

    const deliveries = host.deliveriesFor(item.childSessionId);
    assert.equal(deliveries.length, 1, '每人离线替身严格只收到一次');
    assert.deepEqual(deliveries[0].toolNames, [ACTOR_STRUCTURED_TOOL]);
    assert.equal(deliveries[0].userText, prompt);
    const deliveredJson = JSON.stringify(deliveries[0].options);
    for (const other of ACTORS) {
      if (other !== actor) assert.equal(deliveredJson.includes(MATERIAL_MARKERS[other]), false, `${actor} 的请求串入 ${other} 的材料`);
    }
  }

  const stored = await stage.evidence(identity.sessionId, opened.scene.sceneId);
  assert.equal(stored.ok, true, JSON.stringify(stored));
  assert.equal(stored.evidence.length, 3);
  assert.deepEqual(stored.evidence.map(item => item.status), ['candidate', 'candidate', 'candidate']);
  assert.ok(stored.evidence.every(item => item.requestVerified === true
    && item.toolNames.length === 1 && item.toolNames[0] === ACTOR_STRUCTURED_TOOL));
  assert.equal(host.cuaExecutions, 0, 'ActorStage 全链路没有任何 cua 执行');
  assert.equal(host.activationErrors.length, 0, `宿主链路不应有错误：${JSON.stringify(host.activationErrors)}`);
});

test('053 正例：演员根只作用于演员预设；普通主笔与其它预设的工具面与消息原样放行', async () => {
  resetActorBindingsForTests();
  const host = createSendHost({ peerMaterials: ['SYNTH053-WRITER-OK-PEER 主笔可保留的环境说明'] });
  mountActorScope(host);

  // 根只装在演员预设作用域；普通主笔与另一个非演员预设都没有根。
  assert.equal(host.setRootCalls.every(call => call.preset === ACTOR_PRESET), true, 'setRoot 只能针对演员预设作用域');
  assert.equal(host.rootFor(WRITER_PRESET), undefined, '普通主笔预设没有演员根');
  assert.equal(host.rootFor(OTHER_PRESET), undefined, '其它预设没有演员根');

  // 普通主笔：写作工具 + 全局继承 + 自身 cua_run_code 原样可见。
  const writer = host.agent;
  const writerTools = host.assembleToolNames(writer);
  for (const name of ['read', 'skill', 'write', 'propose_action', 'writing_adopt', 'writing_opening_trial', 'writing_actor_stage', CUA_TOOL]) {
    assert.ok(writerTools.includes(name), `主笔应仍可见 ${name}`);
  }
  assert.deepEqual(writerTools, host.rawVisibleNames(writer), '主笔工具面就是原始 visible，不被演员根过滤');
  assert.equal(writerTools.includes(ACTOR_STRUCTURED_TOOL), false, '普通主笔不应被塞进 structured_output');
  const writerMaterial = '合成主笔材料：只写占位的场景说明，不是作品正文。';
  const writerSent = host.sendRequest(writer, writerMaterial);
  assert.equal(host.deliveries.length, 1);
  assert.equal(host.deliveries[0].sessionId, writer.session.id);
  assert.equal(host.deliveries[0].options, writerSent.options, '主笔请求原对象原样交付，没有被重放/改写');
  assert.deepEqual(host.deliveries[0].toolNames, writerTools, '主笔工具面不被演员根过滤');
  assert.equal(host.deliveries[0].messages.length, 3, '主笔的宿主 runtime-context 不被演员守卫删除');
  assert.equal(host.deliveries[0].messages[2].source.kind, 'runtime-context');
  assert.equal(host.deliveries[0].systemText, host.buildSystemPrompt(writer));
  assert.equal(host.deliveries[0].userText, writerMaterial);
  assert.equal(JSON.stringify(host.deliveries[0].options).includes(CANARY.runtimeEnv), true, '主笔保留宿主运行环境正文');
  assert.deepEqual(host.chainEntries.map(entry => entry.kind), ['host-entry'], '主笔请求不重入、不过滤');
  assert.equal(host.activationErrors.length, 0);
  assert.equal(peekActorBinding(writer.session.id), undefined, '主笔不会被登记成演员');

  // 另一个非演员预设：同样原样放行。
  const other = host.addAgent({ id: 'session-other-preset-053', preset: OTHER_PRESET });
  const otherTools = host.assembleToolNames(other);
  for (const name of ['read', 'skill', 'writing_stage_review', 'writing_stage_probe', CUA_TOOL]) {
    assert.ok(otherTools.includes(name), `其它预设应仍可见 ${name}`);
  }
  assert.deepEqual(otherTools, host.rawVisibleNames(other));
  assert.equal(otherTools.includes(ACTOR_STRUCTURED_TOOL), false, '其它预设不应被塞进 structured_output');
  const otherSent = host.sendRequest(other, '合成其它预设材料：只做占位。');
  assert.equal(host.deliveries.length, 2);
  assert.equal(host.deliveries[1].options, otherSent.options);
  assert.deepEqual(host.deliveries[1].toolNames, otherTools);
  assert.equal(host.deliveries[1].messages.length, 3);
  assert.deepEqual(host.chainEntries.map(entry => entry.kind), ['host-entry', 'host-entry']);
  assert.equal(host.activationErrors.length, 0);
});
