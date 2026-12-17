/**
 * 0.2.42 绑定版首拍 · 独立黑盒回归。
 *
 * 只经真实工具入口（writing_trial_bind / writing_actor_stage）与编号运行时替身；
 * 合成编号与临时工作区，不调用真实模型/演员/外部服务，不冒充原生模型结果。
 * 期望依据任务书、编号验收 JSON 与共享契约（task-1 §2–§6），不看生产实现反推。
 */
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import {
  EXPECTED_A, EXPECTED_B, P01, P02, P03, P04, RAW_BODY_A, RAW_BODY_B,
  entriesA,
  assertJsonSafe, assertNoMarkers, assertNoPause, assertNoUndefined,
  bindSingleProject, bindingPathOf, callerFor, changedKeys, countFsReads,
  createActorHost, createEmptyRoot, createProject, createVersion,
  expectToolArgsError, injectionMaterials, installSpeech, mutateSpeechOneSide,
  readWork, setupAB, snapshot, swapBindingSource, wrapRuntime,
  createFakeActorRuntime, packetOf,
} from './support/bound-beat-fixture.mjs';

const OLD_AB_MARKERS = ['X01', 'Y01', 'Z01', 'X02', '甲版试读正文', '乙版独有开头'];
const ROOM = 'ROOM';

/** 验收 JSON 的现场：P01/P02 now，P03 none；P01/P02 当面听见 P03 的 NOW-03。 */
function roomScene() {
  return {
    location: ROOM,
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
      { holder: P03, feedback: 'none' },
    ],
    perceptions: [
      { holder: P01, channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03, basis: 'P03 当面发问' },
      { holder: P02, channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03, basis: 'P03 当面发问' },
    ],
  };
}

function assertBindScene(scene, binding) {
  assertJsonSafe(scene, '绑定 sceneView');
  assert.equal(scene.kind, 'stage-trial-bind');
  assert.equal(scene.trialTaskId, binding.trialTaskId);
  assert.equal(scene.registered, false);
  assert.equal(scene.opening, false);
  assert.equal(Object.hasOwn(scene, 'continuationId'), false, '绑定场 sceneView 不得显示 continuationId');
  assert.equal(scene.projectId, binding.source.projectId);
  assert.equal(scene.branchId, binding.source.branchId);
  assert.deepEqual(scene.predecessor, binding.source.predecessor);
  const expectedBinding = {
    trialTaskId: binding.trialTaskId,
    sourceContinuationId: binding.source.sourceContinuationId,
    versionId: binding.source.versionId,
    previewId: binding.source.previewId,
    draftId: binding.source.draftId,
    reviewId: binding.source.reviewId,
    textSha256: binding.textSha256,
  };
  assert.deepEqual(scene.trialBinding, expectedBinding);
  assert.equal(Object.hasOwn(scene.trialBinding, 'projectDir'), false, 'sceneView 的 trialBinding 不得带 projectDir');
  assert.deepEqual(Object.keys(scene.trialBinding).sort(), Object.keys(expectedBinding).sort());
}

function assertBindOpenRender(render) {
  assert.equal(typeof render, 'string');
  assert.ok(render.includes('绑定试读'), '绑定 open 渲染应明确“绑定试读”');
  assert.ok(/仅候选|只出候选|只给候选|只交候选/u.test(render), '绑定 open 渲染应明确“仅候选”');
  assert.ok(/仅一拍|只一拍|只打一拍/u.test(render), '绑定 open 渲染应明确“仅一拍”');
  assert.ok(/整套经历/u.test(render), '绑定 open 渲染应明确“不是整套经历”');
  assert.equal(/最多\s*[2-9]\s*拍/u.test(render), false, '绑定场不得显示多拍上限');
  assert.equal(/继续下一拍|开下一拍|再开一拍|进入下一拍|下一拍再/u.test(render), false, '不得给出继续下一拍的提示');
  assert.equal(render.includes('接点：未登记首章的临时身份'), false, '绑定场不得渲染成未登记首章临时身份');
  assertNoPause(render, '绑定 open 渲染');
  assertNoUndefined(render, '绑定 open 渲染');
}

function assertPacketKeys(packet, { hasPriorScene }) {
  const expected = ['actor', 'memories', 'perceived', 'relationships', 'situation', 'version',
    ...(hasPriorScene ? ['priorScene'] : [])].sort();
  assert.deepEqual(Object.keys(packet).sort(), expected, '材料包只应有白名单字段');
}

function assertCommonPacket(packet, { actor, present, perceived, doing }) {
  assert.equal(packet.version, 1);
  assert.equal(packet.actor, actor);
  assert.equal(packet.situation.location, ROOM);
  assert.deepEqual(packet.situation.present, present);
  const situationKeys = ['location', 'present', ...(doing === undefined ? [] : ['doing'])].sort();
  assert.deepEqual(Object.keys(packet.situation).sort(), situationKeys);
  if (doing !== undefined) assert.equal(packet.situation.doing, doing);
  assert.deepEqual(packet.memories, []);
  assert.deepEqual(packet.relationships, []);
  assert.equal(Object.hasOwn(packet, 'ownOutward'), false, '绑定首拍不得有 ownOutward');
  assert.equal(Object.hasOwn(packet, 'priorHeard'), false, '绑定首拍不得走旧 priorHeard');
  assert.equal(Object.hasOwn(packet, 'priorSaid'), false, '绑定首拍不得走旧 priorSaid');
  assert.deepEqual(packet.perceived, perceived);
  assertJsonSafe(packet, `packet ${actor}`);
}

function assertPriorScene(packet, expected) {
  assert.deepEqual(packet.priorScene, expected, 'priorScene 必须与验收期望逐项一致');
  assert.deepEqual(Object.keys(packet.priorScene).sort(), ['heard', 'said'], 'said 与 heard 两个数组都必须出现');
  for (const item of packet.priorScene.said) {
    assert.deepEqual(Object.keys(item).sort(), ['text', 'times']);
    assert.equal(Number.isSafeInteger(item.times) && item.times > 0, true);
  }
  for (const item of packet.priorScene.heard) {
    const keys = ['channel', 'fragment', 'times', ...(item.recognizedFrom === undefined ? [] : ['recognizedFrom'])];
    assert.deepEqual(Object.keys(item).sort(), keys.sort(), 'heard 条目不得夹带说者/holder/额外字段');
    assert.equal(['heard', 'half_heard'].includes(item.channel), true);
    assert.equal(Number.isSafeInteger(item.times) && item.times > 0, true);
  }
}

async function openBindScene(s, scene, extra = {}) {
  return s.c.call('writing_actor_stage', { action: 'open', trialTaskId: s.binding.trialTaskId, ...extra, scene });
}

async function dispatchScene(c, sceneId, extra = {}) {
  const call = typeof c === 'function' ? c : c.call;
  return call('writing_actor_stage', { action: 'dispatch', sceneId, ...extra });
}

function findRow(result, actor) {
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row, `缺少 ${actor} 的结果行：${JSON.stringify(result.rows)}`);
  return row;
}

/* ------------------------------------------------------------------ */
/* 组 1 · 正向                                                         */
/* ------------------------------------------------------------------ */

test('[组1] A/B 同源两版与同版第二卡：真实 open→dispatch、最终请求、render、零选版问答与前后文件哈希', async t => {
  const s = await setupAB(t, {
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲一', privateNote: '私下·甲一' },
      [P02]: { outcome: 'speak', text: '候选·乙一', privateNote: '私下·乙一' },
    },
  });
  const { fixture, host, c, runtime, bindingA, bindingB, versionA, versionB } = s;

  // 夹具事实：同源两版、绑定到同版第二张卡、B 绑定到另一版。
  assert.equal(bindingA.source.sourceContinuationId, versionA.continuationId);
  assert.equal(bindingB.source.sourceContinuationId, versionB.continuationId);
  assert.equal(bindingA.source.sourceContinuationId, bindingB.source.sourceContinuationId, 'A/B 必须同一源 work');
  assert.notEqual(bindingA.source.versionId, bindingB.source.versionId, 'A/B 必须是不同版本');
  assert.equal(bindingA.source.previewId, versionA.previewIds[1], 'A 绑定同版第二张卡');
  assert.equal(bindingB.source.previewId, versionB.previewIds[0]);
  const work = await readWork(versionA.workPath);
  assert.ok(work.previews.find(item => item.previewId === versionA.previewIds[0]).stageSpeech, 'A 版说听记录在首卡');
  assert.equal(work.previews.find(item => item.previewId === versionA.previewIds[1]).stageSpeech, undefined, '同版第二卡本身不带记录');

  const asksAfterBind = host.asks.length;
  assert.equal(asksAfterBind, 2, '两次绑定各问一次');
  const before = await snapshot(fixture.root);

  const openedA = await c.call('writing_actor_stage', { action: 'open', trialTaskId: bindingA.trialTaskId, scene: roomScene() });
  assert.equal(openedA.ok, true, JSON.stringify(openedA));
  assert.equal(openedA.action, 'open');
  assertBindScene(openedA.scene, bindingA);
  assert.deepEqual(openedA.wake, [P01, P02], '只唤醒 now；P03 none 不唤醒');
  assert.deepEqual(openedA.limits, { maxConcurrent: 3, maxBeats: 1 }, '绑定场 maxBeats=1');
  assert.equal(runtime.calls.length, 0, 'open 不派发任何演员');
  assertBindOpenRender(c.render('writing_actor_stage', openedA));

  const openedB = await c.call('writing_actor_stage', { action: 'open', trialTaskId: bindingB.trialTaskId, scene: roomScene() });
  assert.equal(openedB.ok, true, JSON.stringify(openedB));
  assertBindScene(openedB.scene, bindingB);
  assert.equal(openedB.scene.kind, 'stage-trial-bind');
  assert.equal(openedB.scene.trialBinding.versionId, bindingB.source.versionId);
  assert.notEqual(openedA.scene.sceneId, openedB.scene.sceneId);
  assert.deepEqual(openedB.wake, [P01, P02]);
  assertBindOpenRender(c.render('writing_actor_stage', openedB));
  assert.equal(runtime.calls.length, 0, 'open 都不派发');

  // ---- A 版首拍 ----
  const dispatchedA = await dispatchScene(c.call, openedA.scene.sceneId);
  assert.equal(dispatchedA.ok, true, JSON.stringify(dispatchedA));
  assert.equal(dispatchedA.beat, 1);
  assert.equal(dispatchedA.candidatesOnly, true);
  assert.equal(dispatchedA.stateWritten, false);
  assert.equal(Object.hasOwn(dispatchedA, 'evidence'), false, '绑定 dispatch 必须省略 evidence');
  assert.equal(Object.hasOwn(dispatchedA, 'speechRef'), false, '绑定 dispatch 不得产生 speechRef');
  assert.equal(Object.hasOwn(dispatchedA, 'speechItems'), false);
  assertJsonSafe(dispatchedA, '绑定 A dispatch');
  assert.deepEqual(dispatchedA.rows.map(row => [row.actor, row.status]), [[P01, 'candidate'], [P02, 'candidate']]);
  assert.deepEqual(dispatchedA.inactive, [{ actor: P03, feedback: 'none' }]);
  assert.equal(runtime.calls.length, 2, '只请求 P01/P02，P03 不调用');
  assert.deepEqual(runtime.calls.slice(0, 2).map(call => call.actor), [P01, P02]);

  const packetsA = {};
  for (const request of runtime.calls.slice(0, 2)) {
    const packet = packetOf(request);
    packetsA[request.actor] = packet;
    assert.equal(request.prompt, actorPrompt(packet), '最终请求必须正好是 actorPrompt(packet)');
    assert.equal(request.prompt.startsWith('只反应眼前这一拍。仅使用下面的本角色材料：\n'), true);
    assertPacketKeys(packet, { hasPriorScene: true });
  }
  assertCommonPacket(packetsA[P01], {
    actor: P01, present: [P02, P03], perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
  });
  assertCommonPacket(packetsA[P02], {
    actor: P02, present: [P01, P03], perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
  });
  assertPriorScene(packetsA[P01], EXPECTED_A[P01]);
  assertPriorScene(packetsA[P02], EXPECTED_A[P02]);

  // X02 从未说出 → 任何人不得收到；A 的 Z01 只给 P01。
  for (const actor of [P01, P02]) {
    const text = JSON.stringify(packetsA[actor]);
    assert.equal(text.includes('X02'), false, `${actor} 不得收到未说出的 X02`);
    assert.equal(text.includes('甲版试读正文'), false, `${actor} 不得收到整段正文`);
    assert.equal(text.includes('乙版独有开头'), false, `${actor} 不得串入乙版正文`);
  }
  assert.equal(JSON.stringify(packetsA[P01]).includes('Z01'), true, 'Z01 只应给说者 P01');
  assert.equal(JSON.stringify(packetsA[P02]).includes('Z01'), false, 'Z01 不应给 P02');

  const renderA = c.render('writing_actor_stage', dispatchedA);
  assert.ok(renderA.includes('候选·甲一'));
  assert.ok(renderA.includes('候选·乙一'));
  assert.ok(renderA.includes('私下·甲一'), '绑定场候选渲染仍只给主写手私下顾虑');
  for (const hidden of ['实际调用证据', '请求已核对', '最终消息', '最终材料', 'finalMessage', 'promptSha256', 'requestVerified', '只反应眼前这一拍']) {
    assert.equal(renderA.includes(hidden), false, `绑定 dispatch 渲染不得出现 ${hidden}`);
  }
  assert.equal(renderA.includes('.writing'), false, '渲染不得出现路径');
  assertNoMarkers(renderA, OLD_AB_MARKERS, 'A dispatch 渲染');
  assertNoMarkers(dispatchedA, OLD_AB_MARKERS, 'A dispatch 返回值');
  assertNoPause(renderA, 'A dispatch 渲染');
  assertNoUndefined(renderA, 'A dispatch 渲染');

  // ---- B 版首拍（A/B 同源两版，同一 host、同一源 work，不串料）----
  const dispatchedB = await dispatchScene(c.call, openedB.scene.sceneId);
  assert.equal(dispatchedB.ok, true, JSON.stringify(dispatchedB));
  assert.equal(Object.hasOwn(dispatchedB, 'evidence'), false);
  assert.equal(runtime.calls.length, 4, 'A/B 各请求一次，各两人');
  assert.deepEqual(dispatchedB.rows.map(row => [row.actor, row.status]), [[P01, 'candidate'], [P02, 'candidate']]);
  const packetsB = {};
  for (const request of runtime.calls.slice(2, 4)) {
    const packet = packetOf(request);
    packetsB[request.actor] = packet;
    assert.equal(request.prompt, actorPrompt(packet), 'B 最终请求必须正好是 actorPrompt(packet)');
    assertPacketKeys(packet, { hasPriorScene: true });
  }
  assertCommonPacket(packetsB[P01], {
    actor: P01, present: [P02, P03], perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
  });
  assertCommonPacket(packetsB[P02], {
    actor: P02, present: [P01, P03], perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P03 }],
  });
  assertPriorScene(packetsB[P01], EXPECTED_B[P01]);
  assertPriorScene(packetsB[P02], EXPECTED_B[P02]);
  for (const actor of [P01, P02]) {
    const text = JSON.stringify(packetsB[actor]);
    assert.equal(text.includes('X02'), false, `${actor} 不得收到未说出的 X02`);
    assert.equal(text.includes('Z01'), false, 'B 的 undecided 末拍不得投递');
    assert.equal(text.includes('Y01'), false, 'B 的 not_kept 同拍项不得投递');
  }
  const renderB = c.render('writing_actor_stage', dispatchedB);
  assert.ok(renderB.includes('候选·甲一'));
  assert.ok(renderB.includes('候选·乙一'));
  assert.equal(renderB.includes('实际调用证据'), false);
  assertNoMarkers(renderB, OLD_AB_MARKERS, 'B dispatch 渲染');
  assertNoMarkers(dispatchedB, OLD_AB_MARKERS, 'B dispatch 返回值');
  assertNoUndefined(renderB, 'B dispatch 渲染');

  // ---- 绑定场拒绝 select/next/evidence 与第二次 dispatch；不产生 speechRef，不再请求 ----
  const callsBeforeRejects = runtime.calls.length;
  const p01Candidate = findRow(dispatchedA, P01).candidate;
  assert.equal(p01Candidate.candidateId, `${openedA.scene.sceneId}:b1:${P01}`);
  assert.equal(p01Candidate.outcome, 'speak');
  assert.equal(p01Candidate.text, '候选·甲一');

  const selectRejected = await c.call('writing_actor_stage', {
    action: 'select', sceneId: openedA.scene.sceneId, candidateIds: [p01Candidate.candidateId],
  });
  assert.equal(selectRejected.ok, false, JSON.stringify(selectRejected));
  assert.equal(selectRejected.code, 'stage_trial_selection_unavailable');
  assert.equal(Object.hasOwn(selectRejected, 'speechRef'), false);
  const renderSelect = c.render('writing_actor_stage', selectRejected);
  assert.ok(renderSelect.includes('stage_trial_selection_unavailable'));
  assertNoPause(renderSelect, 'select 拒绝渲染');
  assertNoUndefined(renderSelect, 'select 拒绝渲染');

  const nextRejected = await c.call('writing_actor_stage', {
    action: 'next', sceneId: openedA.scene.sceneId,
    views: [{ fromCandidateId: p01Candidate.candidateId, toHolder: P02, fragment: '候选·甲一', basis: '当面对话' }],
  });
  assert.equal(nextRejected.ok, false, JSON.stringify(nextRejected));
  assert.equal(nextRejected.code, 'stage_trial_next_unavailable');
  assert.equal(Object.hasOwn(nextRejected, 'speechRef'), false);
  const renderNext = c.render('writing_actor_stage', nextRejected);
  assert.ok(renderNext.includes('stage_trial_next_unavailable'));
  assertNoPause(renderNext, 'next 拒绝渲染');
  assertNoUndefined(renderNext, 'next 拒绝渲染');

  const secondDispatch = await dispatchScene(c.call, openedA.scene.sceneId);
  assert.equal(secondDispatch.ok, false, JSON.stringify(secondDispatch));
  assert.equal(secondDispatch.code, 'stage_beat_open', '绑定场第二次 dispatch 必须拒绝');
  assert.equal(runtime.calls.length, callsBeforeRejects, 'select/next/第二次 dispatch 都不得再请求');

  const evidenceRejected = await c.call('writing_actor_stage', { action: 'evidence', sceneId: openedA.scene.sceneId });
  assert.equal(evidenceRejected.ok, false, JSON.stringify(evidenceRejected));
  assert.equal(evidenceRejected.code, 'stage_trial_evidence_unavailable');
  assert.equal(Object.hasOwn(evidenceRejected, 'evidence'), false);
  const renderEvidence = c.render('writing_actor_stage', evidenceRejected);
  assert.ok(renderEvidence.includes('stage_trial_evidence_unavailable'));
  assert.equal(renderEvidence.includes('最终消息开始'), false);
  assertNoPause(renderEvidence, 'evidence 拒绝渲染');
  assertNoUndefined(renderEvidence, 'evidence 拒绝渲染');

  // ---- 撤场：可撤；撤场后 dispatch 仍 withdrawn，evidence 仍拒绝 ----
  const withdrawn = await c.call('writing_actor_stage', { action: 'withdraw', sceneId: openedA.scene.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  assert.equal(withdrawn.action, 'withdraw');
  assert.equal(withdrawn.scene.withdrawn, true);
  assertBindScene(withdrawn.scene, bindingA);
  assert.equal(withdrawn.stateWritten, false);
  const renderWithdraw = c.render('writing_actor_stage', withdrawn);
  assert.ok(renderWithdraw.includes('撤换'), '撤场渲染应说明已撤换');
  assertNoPause(renderWithdraw, '撤场渲染');
  assertNoUndefined(renderWithdraw, '撤场渲染');

  const afterWithdraw = await dispatchScene(c.call, openedA.scene.sceneId);
  assert.equal(afterWithdraw.ok, false, JSON.stringify(afterWithdraw));
  assert.equal(afterWithdraw.code, 'stage_scene_withdrawn');
  assert.equal(Object.hasOwn(afterWithdraw, 'evidence'), false);
  const evidenceAfterWithdraw = await c.call('writing_actor_stage', { action: 'evidence', sceneId: openedA.scene.sceneId });
  assert.equal(evidenceAfterWithdraw.ok, false, JSON.stringify(evidenceAfterWithdraw));
  assert.equal(evidenceAfterWithdraw.code, 'stage_trial_evidence_unavailable', '绑定场撤场后 evidence 仍拒绝');
  assert.equal(runtime.calls.length, callsBeforeRejects, '撤场/拒绝/第二次 dispatch 均不再请求');

  for (const value of [openedA, openedB, dispatchedA, dispatchedB, selectRejected, nextRejected, secondDispatch,
    evidenceRejected, withdrawn, afterWithdraw, evidenceAfterWithdraw]) {
    const text = JSON.stringify(value);
    assert.equal(text.includes('speechRef'), false, '绑定场任何回包不得产生 speechRef');
    assert.equal(text.includes('speechItems'), false, '绑定场任何回包不得产生 speechItems');
  }

  // 零选版问答；前后文件哈希不变。
  assert.equal(host.asks.length, asksAfterBind, '绑定后 actor 全流程不得再发起选版问答');
  assert.deepEqual(changedKeys(before, await snapshot(fixture.root)), [], 'open/dispatch/select/next/evidence/withdraw 不得写任何文件');
});

test('[组1] 无前场项的 P03 被 now 唤醒：priorScene 整字段省略、无 null，请求与无旧话基线逐字一致', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P03]: { outcome: 'speak', text: '候选·丙一' } },
  });
  const { fixture, host, c, runtime, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId, projectDir: '.',
    scene: { location: ROOM, participants: [{ holder: P03, feedback: 'now' }] },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assertBindScene(opened.scene, binding);
  assert.deepEqual(opened.wake, [P03]);
  assert.deepEqual(opened.limits, { maxConcurrent: 3, maxBeats: 1 });
  assertBindOpenRender(c.render('writing_actor_stage', opened));
  assert.equal(runtime.calls.length, 0, 'open 不派发');

  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 1);
  const request = runtime.calls[0];
  assert.equal(request.actor, P03);
  const packet = packetOf(request);
  const baseline = buildActorPacket({ actor: P03, location: ROOM, present: [], perceptions: [] }).packet;
  assert.deepEqual(packet, baseline, '无前场项时材料包应与无旧话基线完全一致');
  assert.equal(request.prompt, actorPrompt(baseline), '无前场项时最终请求应与无旧话基线逐字一致');
  assert.equal(Object.hasOwn(packet, 'priorScene'), false, 'P03 无项时整个 priorScene 字段必须省略');
  assert.equal(JSON.stringify(packet).includes('priorScene'), false);
  assert.equal(JSON.stringify(packet).includes('null'), false, '不得用 null 表示省略');
  assert.equal(request.prompt.includes('"priorScene"'), false, '实际请求中不得出现 priorScene:null');
  assert.equal(request.prompt.includes('null'), false);
  assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
  assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
  assertPacketKeys(packet, { hasPriorScene: false });
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  assertNoMarkers(dispatched, OLD_AB_MARKERS, 'P03 dispatch');
  assertNoMarkers(c.render('writing_actor_stage', dispatched), OLD_AB_MARKERS, 'P03 dispatch 渲染');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '绑定场 open/dispatch 不得写文件');
});

/* ------------------------------------------------------------------ */
/* 组 2 · 计数与边界                                                   */
/* ------------------------------------------------------------------ */

test('[组2] 计数：匿名整句/半听、不同认源、同字独立两次、同字普通记忆不误去重', async t => {
  const countingEntries = () => [{
    relation: 'keep',
    utterances: [
      {
        speaker: P01, text: 'X01-X02-X03',
        heard: [
          { holder: P02, fragment: 'X01-X02-X03', channel: 'heard' },
          { holder: P03, fragment: 'X02', channel: 'half_heard' },
        ],
        heardState: 'complete',
      },
      {
        speaker: P01, text: '同片',
        heard: [
          { holder: P02, fragment: '同片', channel: 'heard', recognizedFrom: P01 },
          { holder: P03, fragment: '同片', channel: 'heard' },
        ],
        heardState: 'complete',
      },
      {
        speaker: P01, text: '同片',
        heard: [
          { holder: P02, fragment: '同片', channel: 'heard', recognizedFrom: P01 },
          { holder: P03, fragment: '同片', channel: 'half_heard' },
        ],
        heardState: 'complete',
      },
      {
        speaker: P04, text: '同片',
        heard: [{ holder: P02, fragment: '同片', channel: 'heard', recognizedFrom: P04 }],
        heardState: 'complete',
      },
    ],
  }];
  // 注入同字普通记忆（以及故意夹带的旧 priorHeard/priorSaid，绑定场必须忽略旧字段）。
  const materials = injectionMaterials({
    [P02]: {
      knowledge: [{ text: '同片', acquisition: 'heard', belief: 'believes', memory: 'remembers' }],
      priorHeard: [{ from: P04, timing: '旧时', fragment: '注入旧闻不应出现' }],
      priorSaid: [{ timing: '旧时', text: '注入旧话不应出现' }],
    },
  });
  const s = await bindSingleProject(t, {
    entries: countingEntries(),
    materials,
    responses: {
      [P02]: { outcome: 'speak', text: '候选·乙' },
      [P03]: { outcome: 'speak', text: '候选·丙' },
    },
  });
  const { fixture, host, c, runtime, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: { location: ROOM, participants: [{ holder: P02, feedback: 'now' }, { holder: P03, feedback: 'now' }] },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.wake, [P02, P03]);
  assert.equal(runtime.calls.length, 0);

  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 2);
  assert.deepEqual(runtime.calls.map(call => call.actor), [P02, P03]);
  const p02 = packetOf(runtime.calls[0]);
  const p03 = packetOf(runtime.calls[1]);

  // P02：匿名整句保留 heard；同片按 (channel, fragment, recognizedFrom) 分组；同字两次计 2；不同认源分开。
  assertPacketKeys(p02, { hasPriorScene: true });
  const expectedP02Prior = {
    said: [],
    heard: [
      { channel: 'heard', fragment: 'X01-X02-X03', times: 1 },
      { channel: 'heard', fragment: '同片', recognizedFrom: P01, times: 2 },
      { channel: 'heard', fragment: '同片', recognizedFrom: P04, times: 1 },
    ],
  };
  assertPriorScene(p02, expectedP02Prior);
  assert.deepEqual(Object.keys(p02.priorScene.heard[0]).sort(), ['channel', 'fragment', 'times'], '匿名整句不得补后台说者或 holder');
  assert.equal(p02.priorScene.heard[1].recognizedFrom, P01);
  assert.equal(p02.priorScene.heard[2].recognizedFrom, P04);
  assert.equal(p02.situation.location, ROOM);
  assert.deepEqual(p02.situation.present, [P03]);
  assert.equal(Object.hasOwn(p02.situation, 'doing'), false);
  assert.equal(Object.hasOwn(p02.situation, 'atCut'), false);
  assert.deepEqual(p02.perceived, []);
  // 注入的同字普通记忆确实进入了材料，priorScene 仍未按 memories 去重。
  assert.deepEqual(p02.memories, [{ text: '同片', channel: 'heard', belief: 'believes', memory: 'remembers' }], '测试注入的同字记忆应进入材料，才能验证不按 memories 去重');
  assert.deepEqual(p02.relationships, []);
  assert.equal(Object.hasOwn(p02, 'priorHeard'), false, '注入的旧 priorHeard 在绑定场必须忽略');
  assert.equal(Object.hasOwn(p02, 'priorSaid'), false, '注入的旧 priorSaid 在绑定场必须忽略');
  assert.equal(Object.hasOwn(p02, 'ownOutward'), false);
  assertNoMarkers(p02, ['注入旧闻不应出现', '注入旧话不应出现', '甲版试读正文', RAW_BODY_B], 'P02 packet');

  // P03：半听仍是半听、匿名 heard 仍是 heard，不补名；同片段 heard 与 half_heard 分组计。
  assertPacketKeys(p03, { hasPriorScene: true });
  assertCommonPacket(p03, { actor: P03, present: [P02], perceived: [] });
  assertPriorScene(p03, {
    said: [],
    heard: [
      { channel: 'half_heard', fragment: 'X02', times: 1 },
      { channel: 'heard', fragment: '同片', times: 1 },
      { channel: 'half_heard', fragment: '同片', times: 1 },
    ],
  });
  assert.deepEqual(Object.keys(p03.priorScene.heard[0]).sort(), ['channel', 'fragment', 'times'], '匿名半听不得补来源');
  assert.deepEqual(Object.keys(p03.priorScene.heard[1]).sort(), ['channel', 'fragment', 'times'], '匿名整听不得补来源');
  assert.deepEqual(Object.keys(p03.priorScene.heard[2]).sort(), ['channel', 'fragment', 'times']);
  assert.equal(JSON.stringify(p03).includes('P01'), false, '不得把后台说者 Name 给未认源的听者');
  assert.equal(JSON.stringify(p03).includes('P04'), false);
  assert.equal(JSON.stringify(p03).includes('speaker'), false, '材料包不得含 speaker 字段');
  assert.equal(JSON.stringify(p03).includes('holder'), false, '材料包不得含 holder 字段');
  assert.equal(JSON.stringify(p03).includes('speechStatus'), false, '材料包不得含后台状态');

  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  const render = c.render('writing_actor_stage', dispatched);
  assertNoMarkers(render, ['注入旧闻不应出现', '注入旧话不应出现', '甲版试读正文', '只反应眼前这一拍', 'finalMessage', '.writing'], '计数 dispatch 渲染');
  assertNoPause(render, '计数 dispatch 渲染');
  assertNoUndefined(render, '计数 dispatch 渲染');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '绑定场 open/dispatch 不得写文件');
});

test('[组2] 单条同人重复 holder：仅该人缺料不请求并带 materialCode，同伴正常派发', async t => {
  const duplicated = () => [{
    relation: 'keep',
    utterances: [{
      speaker: P01, text: 'DUP-公开句',
      heard: [
        { holder: P02, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
        { holder: P02, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
        { holder: P03, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
      ],
      heardState: 'complete',
    }],
  }];
  const s = await bindSingleProject(t, {
    entries: duplicated(),
    responses: { [P03]: { outcome: 'speak', text: '候选·丙' } },
  });
  const { fixture, host, c, runtime, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: { location: ROOM, participants: [{ holder: P02, feedback: 'now' }, { holder: P03, feedback: 'now' }] },
  });
  assert.equal(opened.ok, true, '单条重复 holder 不得让整场 open 失败');
  assert.equal(runtime.calls.length, 0);
  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 1, '只该重复者缺料不请求；同伴仍请求一次');
  assert.deepEqual(runtime.calls.map(call => call.actor), [P03]);

  const p02Row = findRow(dispatched, P02);
  assert.equal(p02Row.status, 'missing_material');
  assert.equal(p02Row.materialCode, 'stage_trial_actor_speech_conflict', '重复 holder 缺料须带 materialCode');
  assert.equal(Object.hasOwn(p02Row, 'candidate'), false, '冲突者不能空包上场');
  assert.equal(typeof p02Row.message, 'string');
  assertNoMarkers(p02Row.message, ['DUP-公开句', '.writing', fixture.root, 'SyntaxError'], 'P02 缺料行');
  const p03Row = findRow(dispatched, P03);
  assert.equal(p03Row.status, 'candidate');
  assert.equal(p03Row.candidate.text, '候选·丙');

  const packet = packetOf(runtime.calls[0]);
  assertPacketKeys(packet, { hasPriorScene: true });
  assertCommonPacket(packet, { actor: P03, present: [P02], perceived: [] });
  assertPriorScene(packet, {
    said: [],
    heard: [{ channel: 'heard', fragment: 'DUP-公开句', recognizedFrom: P01, times: 1 }],
  });

  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  const render = c.render('writing_actor_stage', dispatched);
  assert.ok(render.includes('missing_material') || render.includes('缺料'), '渲染应显示该人缺料状态');
  assert.ok(render.includes(P02));
  assertNoMarkers(dispatched, ['DUP-公开句', '只反应眼前这一拍', 'finalMessage', 'requestVerified', '.writing'], '重复 holder dispatch');
  assertNoMarkers(render, ['DUP-公开句', '只反应眼前这一拍', 'finalMessage', 'requestVerified', '.writing'], '重复 holder 渲染');
  assertNoPause(render, '重复 holder 渲染');
  assertNoUndefined(render, '重复 holder 渲染');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '绑定场 open/dispatch 不得写文件');
});

test('[组2] speech_only、整版 cancelled、有效但个人无项：空包省略旧话且整场仍可接', async t => {
  // speech_only：本人实说，无听闻；两个数组都要出现，heard 为 []。
  {
    const s = await bindSingleProject(t, {
      entries: [{ relation: 'speech_only', utterances: [{ speaker: P01, text: '独白句', heard: [], heardState: 'not_retained' }] }],
      responses: { [P01]: { outcome: 'speak', text: '候选·甲' } },
    });
    const before = await snapshot(s.fixture.root);
    const opened = await openBindScene(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const dispatched = await dispatchScene(s.c.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    assert.equal(s.runtime.calls.length, 1);
    const packet = packetOf(s.runtime.calls[0]);
    assertPacketKeys(packet, { hasPriorScene: true });
    assertCommonPacket(packet, { actor: P01, present: [], perceived: [] });
    assertPriorScene(packet, { said: [{ text: '独白句', times: 1 }], heard: [] });
    assert.equal(JSON.stringify(packet.priorScene.heard), '[]');
    assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
    assert.deepEqual(await snapshot(s.fixture.root), before, 'open/dispatch 不得写文件');
  }

  // 整版 cancelled：允许接当前现场，但旧话全部省略（不是失败，也不是空包上场）。
  {
    const s = await bindSingleProject(t, {
      entries: [{ relation: 'not_kept', utterances: [] }],
      responses: { [P01]: { outcome: 'speak', text: '候选·甲' } },
    });
    const before = await snapshot(s.fixture.root);
    const opened = await openBindScene(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
    assert.equal(opened.ok, true, `整版 cancelled 应可接当前现场：${JSON.stringify(opened)}`);
    assertBindScene(opened.scene, s.binding);
    assertBindOpenRender(s.c.render('writing_actor_stage', opened));
    const dispatched = await dispatchScene(s.c.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    assert.equal(s.runtime.calls.length, 1);
    const packet = packetOf(s.runtime.calls[0]);
    assertPacketKeys(packet, { hasPriorScene: false });
    assertCommonPacket(packet, { actor: P01, present: [], perceived: [] });
    assert.equal(Object.hasOwn(packet, 'priorScene'), false, '整版 cancelled 且无项时 priorScene 整个字段省略');
    assert.equal(JSON.stringify(packet).includes('priorScene'), false);
    assert.equal(JSON.stringify(packet).includes('null'), false);
    assertNoMarkers(dispatched, ['priorScene', '只反应眼前这一拍', 'finalMessage'], 'cancelled dispatch');
    assertNoMarkers(s.c.render('writing_actor_stage', dispatched), ['只反应眼前这一拍', 'finalMessage', '.writing'], 'cancelled 渲染');
    assert.equal(s.host.asks.length, 1);
    assert.deepEqual(await snapshot(s.fixture.root), before, 'open/dispatch 不得写文件');
  }

  // 有效 recorded 但个人无项：无项者省略字段，有项者照常拿本人材料。
  {
    const s = await bindSingleProject(t, {
      entries: [{ relation: 'keep', utterances: [{ speaker: P01, text: '只给P01的话', heard: [], heardState: 'none' }] }],
      responses: {
        [P01]: { outcome: 'speak', text: '候选·甲' },
        [P02]: { outcome: 'speak', text: '候选·乙' },
      },
    });
    const before = await snapshot(s.fixture.root);
    const opened = await openBindScene(s, {
      location: ROOM, participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
    });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const dispatched = await dispatchScene(s.c.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    assert.equal(s.runtime.calls.length, 2);
    const p01 = packetOf(s.runtime.calls.find(call => call.actor === P01));
    const p02 = packetOf(s.runtime.calls.find(call => call.actor === P02));
    assertPacketKeys(p01, { hasPriorScene: true });
    assertCommonPacket(p01, { actor: P01, present: [P02], perceived: [] });
    assertPriorScene(p01, { said: [{ text: '只给P01的话', times: 1 }], heard: [] });
    assertPacketKeys(p02, { hasPriorScene: false });
    assertCommonPacket(p02, { actor: P02, present: [P01], perceived: [] });
    assert.equal(Object.hasOwn(p02, 'priorScene'), false, '有效但个人无项时该人省略 priorScene');
    assert.equal(JSON.stringify(p02).includes('只给P01的话'), false, '他人旧话不得给无项者');
    assert.equal(JSON.stringify(p02).includes('null'), false);
    assertNoMarkers(dispatched, ['只给P01的话'], '个人无项 dispatch 返回值');
    assertNoMarkers(s.c.render('writing_actor_stage', dispatched), ['只给P01的话', '.writing'], '个人无项渲染');
    assert.deepEqual(await snapshot(s.fixture.root), before, 'open/dispatch 不得写文件');
  }
});

test('[组2] 整版 missing/undecided/损坏与绑定不存在：整场停止、零请求、零落盘、错误安全', async t => {
  // 记录自身结构合法（heard 是 utterance 的子串），但与到期冻结稿的待核区不一致 → invalid_metadata。
  const brokenEntries = [{
    relation: 'keep',
    utterances: [{
      speaker: P01, text: 'BROKEN',
      heard: [{ holder: P02, fragment: 'BROKEN', channel: 'heard' }],
      heardState: 'complete',
    }],
  }];
  const markers = ['X01', 'Y01', 'Z01', 'X02', '甲版试读正文', '乙版独有开头', 'BROKEN', 'SECRET'];
  const scene = { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] };

  async function assertOpenFails({ label, ctx, trialTaskId, expectedCode }) {
    const before = await snapshot(ctx.fixture.root);
    const asksBefore = ctx.host.asks.length;
    const opened = await ctx.c.call('writing_actor_stage', {
      action: 'open', trialTaskId: trialTaskId ?? ctx.binding.trialTaskId, scene,
    });
    assert.equal(opened.ok, false, `${label}: ${JSON.stringify(opened)}`);
    assert.equal(opened.code, expectedCode, `${label}: ${JSON.stringify(opened)}`);
    for (const key of ['reason', 'scene', 'wake', 'rows', 'evidence', 'speechStatus', 'trialBinding']) {
      assert.equal(Object.hasOwn(opened, key), false, `${label}: 失败对象不得带 ${key}`);
    }
    assert.equal(Object.hasOwn(opened, 'text'), false, `${label}: 失败不得交正文`);
    const render = ctx.c.render('writing_actor_stage', opened);
    assert.ok(render.includes(expectedCode), `${label}: 渲染应包含错误码`);
    assertNoPause(render, `${label} 渲染`);
    assertNoUndefined(render, `${label} 渲染`);
    assertNoMarkers(opened, markers, `${label} 返回值`);
    assertNoMarkers(render, markers, `${label} 渲染`);
    for (const forbidden of ['.writing', ctx.fixture.root, 'SyntaxError', 'Unexpected token', 'at Object.', 'finalMessage']) {
      assert.equal(JSON.stringify(opened).includes(forbidden), false, `${label}: 返回值不得含 ${forbidden}`);
      assert.equal(render.includes(forbidden), false, `${label}: 渲染不得含 ${forbidden}`);
    }
    assert.equal(ctx.runtime.calls.length, 0, `${label}: 不得派发任何演员`);
    assert.equal(ctx.host.asks.length, asksBefore, `${label}: 不得发起选版问答`);
    assert.deepEqual(await snapshot(ctx.fixture.root), before, `${label}: 不得写任何文件`);
  }

  // 1) 绑定号存在但来源缺少整版说听记录 → stage_trial_speech_missing。
  {
    const s = await bindSingleProject(t, { entries: undefined, responses: {} });
    await assertOpenFails({ label: 'missing', ctx: s, expectedCode: 'stage_trial_speech_missing' });
  }
  // 2) 整版 undecided → stage_trial_speech_undecided。
  {
    const s = await bindSingleProject(t, { entries: [{ relation: 'undecided', utterances: [] }], responses: {} });
    await assertOpenFails({ label: 'undecided', ctx: s, expectedCode: 'stage_trial_speech_undecided' });
  }
  // 3) 说听损坏（单侧改坏 → invalid_metadata）→ stage_trial_speech_invalid，不得当遗忘/取消。
  {
    const s = await bindSingleProject(t, { entries: [{ relation: 'keep', utterances: [{ speaker: P01, text: 'X01', heard: [], heardState: 'none' }] }], responses: {} });
    await mutateSpeechOneSide(s.workPath, { recordPreviewId: s.version.previewIds[0], entries: brokenEntries });
    await assertOpenFails({ label: '损坏', ctx: s, expectedCode: 'stage_trial_speech_invalid' });
  }
  // 4) 绑定号不存在 → stage_trial_bind_not_found。
  {
    const fixture = await createProject(t);
    const actorHost = createActorHost(t, fixture.root, { responses: {} });
    const c = callerFor(actorHost.host, fixture.root);
    await assertOpenFails({
      label: '绑定不存在',
      ctx: { fixture, host: actorHost.host, c, runtime: actorHost.runtime },
      trialTaskId: `trialbind-${'a'.repeat(24)}`,
      expectedCode: 'stage_trial_bind_not_found',
    });
  }
});

test('[组2] 失败/超时/取消/主动沉默分列：安全投影、候选不交出、无假沉默', async t => {
  const base = createFakeActorRuntime({
    responses: {
      [P01]: { kind: 'failed', code: 'remote_bug_500', message: 'RAW-FAIL /secret/path X01' },
      [P02]: { kind: 'timeout' },
      [P03]: { outcome: 'speak', text: '取消候选不应交付' },
      [P04]: { outcome: 'silent', text: '' },
    },
  });
  const runtime = wrapRuntime(base, {
    afterRun: (outcome, request) => request.actor === P03
      ? { ...outcome, status: 'cancelled', code: 'actor_cancelled', message: 'RAW-CANCEL /secret/path' }
      : outcome,
  });
  const s = await bindSingleProject(t, { entries: entriesA(), runtime, responses: {}, maxConcurrent: 4 });
  const { fixture, host, c, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: {
      location: ROOM,
      participants: [P01, P02, P03, P04].map(holder => ({ holder, feedback: 'now' })),
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(runtime.calls.length, 0);
  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 4);
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);

  const p01 = findRow(dispatched, P01);
  assert.equal(p01.status, 'failed', '失败保持 failed，不当沉默');
  assert.equal(['actor_crash', 'remote_bug_500'].includes(p01.code), false, '未知 code 应投影为安全 code');
  assert.match(p01.code, /^actor_[a-z_]+$/u);
  assert.equal(typeof p01.message, 'string');
  assertNoMarkers(p01.message, ['RAW-FAIL', '/secret/path', 'X01', '.writing'], '失败行 message');
  assert.equal(Object.hasOwn(p01, 'candidate'), false, '失败不得交候选');

  const p02 = findRow(dispatched, P02);
  assert.equal(p02.status, 'timeout', '超时保持 timeout，不当沉默');
  assert.match(p02.code, /^actor_[a-z_]+$/u);
  assertNoMarkers(p02.message, ['RAW', '/secret/path', '.writing'], '超时行 message');
  assert.equal(Object.hasOwn(p02, 'candidate'), false);

  const p03 = findRow(dispatched, P03);
  assert.equal(p03.status, 'cancelled', '取消保持 cancelled，不当沉默');
  assert.match(p03.code, /^actor_[a-z_]+$/u);
  assertNoMarkers(p03.message, ['RAW-CANCEL', '/secret/path', '.writing'], '取消行 message');
  assert.equal(Object.hasOwn(p03, 'candidate'), false, '取消候选不得交出');

  const p04 = findRow(dispatched, P04);
  assert.equal(p04.status, 'silent', '只有已核验的主动沉默才是 silent');
  assert.equal(Object.hasOwn(p04, 'candidate'), false);

  const resultText = JSON.stringify(dispatched);
  for (const hidden of ['RAW-FAIL', 'RAW-CANCEL', '/secret/path', '取消候选不应交付', '只反应眼前这一拍', 'finalMessage', 'promptSha256', 'requestVerified', 'X01', '.writing', fixture.root]) {
    assert.equal(resultText.includes(hidden), false, `绑定 dispatch 返回值不得含 ${hidden}`);
  }
  const render = c.render('writing_actor_stage', dispatched);
  for (const hidden of ['RAW-FAIL', 'RAW-CANCEL', '/secret/path', '取消候选不应交付', '只反应眼前这一拍', 'finalMessage', 'promptSha256', 'X01', '.writing', fixture.root]) {
    assert.equal(render.includes(hidden), false, `绑定 dispatch 渲染不得含 ${hidden}`);
  }
  assert.ok(render.includes('failed') || render.includes('失败'), '渲染应显示失败状态');
  assert.ok(render.includes('timeout') || render.includes('超时'), '渲染应显示超时状态');
  assert.ok(render.includes('cancelled') || render.includes('取消'), '渲染应显示取消状态');
  const activeSilence = render.split('主动沉默').length - 1;
  const rawSilence = (render.match(/\bsilent\b/gu) ?? []).length;
  assert.equal(activeSilence + rawSilence, 1, '只有真正的主动沉默才显示沉默，不把失败/超时/取消当沉默');
  assertNoPause(render, '失败分列渲染');
  assertNoUndefined(render, '失败分列渲染');

  // 不自动补跑：再次 dispatch 仍被拒绝，不再请求。
  const again = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(again.code, 'stage_beat_open');
  assert.equal(runtime.calls.length, 4, '失败后不自动补跑、不重复请求');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '绑定场 open/dispatch 不得写文件');
});

/* ------------------------------------------------------------------ */
/* 组 3 · 重放与身份                                                   */
/* ------------------------------------------------------------------ */

test('[组3] 重放：无认源整句/片段、position 重贴拒绝；有效来源/reheard 放行且不复制旧说者', async t => {
  const replayEntries = () => [{
    relation: 'keep',
    utterances: [
      { speaker: P01, text: '旧话整句回放', heard: [{ holder: P02, fragment: '旧话整句回放', channel: 'heard' }], heardState: 'complete' },
      { speaker: P01, text: '前半半句残片长后半', heard: [{ holder: P02, fragment: '半句残片长', channel: 'half_heard' }], heardState: 'partial' },
      { speaker: P01, text: '嗯', heard: [{ holder: P02, fragment: '嗯', channel: 'half_heard' }], heardState: 'partial' },
    ],
  }];
  const replayPrior = {
    said: [],
    heard: [
      { channel: 'heard', fragment: '旧话整句回放', times: 1 },
      { channel: 'half_heard', fragment: '半句残片长', times: 1 },
      { channel: 'half_heard', fragment: '嗯', times: 1 },
    ],
  };
  const s = await bindSingleProject(t, {
    entries: replayEntries(),
    responses: { [P02]: { outcome: 'speak', text: '候选·乙' } },
  });
  const { fixture, host, c, runtime, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const baseMarkers = ['旧话整句回放', '半句残片长'];

  async function assertOverlapRejected({ label, participants, perceptions, extraMarkers = [] }) {
    const callsBefore = runtime.calls.length;
    const opened = await c.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId,
      scene: {
        location: ROOM, participants,
        ...(perceptions === undefined ? {} : { perceptions }),
      },
    });
    assert.equal(opened.ok, false, `${label}: ${JSON.stringify(opened)}`);
    assert.equal(opened.code, 'stage_prior_heard_overlap', `${label}: ${JSON.stringify(opened)}`);
    for (const key of ['reason', 'scene', 'wake', 'rows', 'evidence']) {
      assert.equal(Object.hasOwn(opened, key), false, `${label}: 失败对象不得带 ${key}`);
    }
    assert.equal(Object.hasOwn(opened, 'text'), false, `${label}: 失败不得交正文`);
    const markers = [...baseMarkers, ...extraMarkers];
    assertNoMarkers(opened, markers, `${label} 返回值`);
    assertNoMarkers(opened.message, markers, `${label} 安全消息`);
    for (const forbidden of ['.writing', fixture.root, 'SyntaxError', 'Unexpected token', 'finalMessage']) {
      assert.equal(JSON.stringify(opened).includes(forbidden), false, `${label}: 返回值不得含 ${forbidden}`);
    }
    const render = c.render('writing_actor_stage', opened);
    assert.ok(render.includes('stage_prior_heard_overlap'), `${label}: 渲染应包含拒绝码`);
    assertNoMarkers(render, markers, `${label} 渲染`);
    assertNoPause(render, `${label} 渲染`);
    assertNoUndefined(render, `${label} 渲染`);
    assert.equal(runtime.calls.length, callsBefore, `${label}: 拒绝发生在派发前，零请求`);
  }

  // 反例：position 明显重贴旧 heard（长片段包含）、短片段独立成词、当前无认源整句/片段/半句重放。
  await assertOverlapRejected({
    label: 'position 重贴旧整句',
    participants: [{ holder: P02, feedback: 'now', position: '我复述旧话整句回放。' }],
    extraMarkers: ['我复述旧话整句回放。'],
  });
  await assertOverlapRejected({
    label: 'position 重贴长半句',
    participants: [{ holder: P02, feedback: 'now', position: '刚才半句残片长，现在站好。' }],
    extraMarkers: ['刚才半句残片长，现在站好。'],
  });
  await assertOverlapRejected({
    label: 'position 短字独立成词',
    participants: [{ holder: P02, feedback: 'now', position: '嗯。' }],
    extraMarkers: ['嗯。'],
  });
  await assertOverlapRejected({
    label: '当前无认源整句重放',
    participants: [{ holder: P02, feedback: 'now' }],
    perceptions: [{ holder: P02, channel: 'heard', fragment: '旧话整句回放', basis: '本场又听见' }],
  });
  await assertOverlapRejected({
    label: '当前无认源片段重放',
    participants: [{ holder: P02, feedback: 'now' }],
    perceptions: [{ holder: P02, channel: 'heard', fragment: '整句回放', basis: '本场又听见片段' }],
    extraMarkers: ['整句回放'],
  });
  await assertOverlapRejected({
    label: '当前无认源半句重放',
    participants: [{ holder: P02, feedback: 'now' }],
    perceptions: [{ holder: P02, channel: 'heard', fragment: '半句残片长', basis: '本场又听见半句' }],
  });

  // 正例：短字嵌入普通句子不误伤；有效 recognizedFrom / reheard 放行；新信息放行；半听片段局部子串不误伤。
  const positives = [
    {
      label: '短字嵌入普通句子',
      scene: { location: ROOM, participants: [{ holder: P02, feedback: 'now', position: '他嗯了一声，站着没动。' }] },
      doing: '他嗯了一声，站着没动。',
      present: [],
      perceived: [],
    },
    {
      label: '有效 recognizedFrom 放行',
      scene: {
        location: ROOM,
        participants: [{ holder: P02, feedback: 'now' }, { holder: P03, feedback: 'none' }],
        perceptions: [{ holder: P02, channel: 'heard', fragment: '旧话整句回放', basis: 'P03 当面又说一遍', recognizedFrom: P03 }],
      },
      present: [P03],
      perceived: [{ channel: 'heard', fragment: '旧话整句回放', recognizedFrom: P03 }],
    },
    {
      label: 'reheard 放行',
      scene: {
        location: ROOM,
        participants: [{ holder: P02, feedback: 'now' }],
        perceptions: [{ holder: P02, channel: 'heard', fragment: '旧话整句回放', basis: '本场又听见，来源不明', reheard: true }],
      },
      present: [],
      perceived: [{ channel: 'heard', fragment: '旧话整句回放' }],
    },
    {
      label: '当前新信息不重叠放行',
      scene: {
        location: ROOM,
        participants: [{ holder: P02, feedback: 'now' }],
        perceptions: [{ holder: P02, channel: 'heard', fragment: '全新现场话', basis: '刚听到' }],
      },
      present: [],
      perceived: [{ channel: 'heard', fragment: '全新现场话' }],
    },
    {
      label: '半听旧片段局部子串不误伤',
      scene: {
        location: ROOM,
        participants: [{ holder: P02, feedback: 'now' }],
        perceptions: [{ holder: P02, channel: 'saw', fragment: '他手里拿着残片。', basis: '看见' }],
      },
      present: [],
      perceived: [{ channel: 'saw', fragment: '他手里拿着残片。' }],
    },
  ];
  let expectedCalls = 0;
  for (const item of positives) {
    const opened = await c.call('writing_actor_stage', { action: 'open', trialTaskId: binding.trialTaskId, scene: item.scene });
    assert.equal(opened.ok, true, `${item.label}: ${JSON.stringify(opened)}`);
    assertBindScene(opened.scene, binding);
    assertBindOpenRender(c.render('writing_actor_stage', opened));
    const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, `${item.label}: ${JSON.stringify(dispatched)}`);
    expectedCalls += 1;
    assert.equal(runtime.calls.length, expectedCalls, `${item.label}: 只应请求 P02`);
    const request = runtime.calls.at(-1);
    assert.equal(request.actor, P02);
    const packet = packetOf(request);
    assert.equal(request.prompt, actorPrompt(packet));
    assertPacketKeys(packet, { hasPriorScene: true });
    assertCommonPacket(packet, {
      actor: P02, present: item.present, perceived: item.perceived, ...(item.doing === undefined ? {} : { doing: item.doing }),
    });
    assertPriorScene(packet, replayPrior);
    const text = JSON.stringify(packet);
    if (item.label !== '短字嵌入普通句子') {
      // 旧匿名 heard 的后台说者 P01 不得被复制进新来源或当前材料。
      assert.equal(text.includes('P01'), false, `${item.label}: 不得复制旧后台说者 P01`);
    }
    if (item.label === '有效 recognizedFrom 放行') {
      assert.equal(Object.hasOwn(packet.priorScene.heard[0], 'recognizedFrom'), false, '旧匿名 heard 不得被补成有来源');
      assert.equal(packet.perceived[0].recognizedFrom, P03, '新来源必须是本次现场校验通过的 P03，而不是旧说者 P01');
      assert.equal(text.includes('reheard'), false);
    }
    if (item.label === 'reheard 放行') {
      assert.equal(JSON.stringify(packet.perceived).includes('recognizedFrom'), false, 'reheard 不得自动补来源姓名');
      assert.equal(text.includes('reheard'), false, 'reheard 标记不进入材料包');
    }
    assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
    const render = c.render('writing_actor_stage', dispatched);
    assertNoMarkers(render, ['旧话整句回放', '半句残片长', '全新现场话', '残片', '只反应眼前这一拍', 'finalMessage', '.writing'], `${item.label} 渲染`);
    assertNoPause(render, `${item.label} 渲染`);
    assertNoUndefined(render, `${item.label} 渲染`);
  }

  assert.equal(host.asks.length, asksBefore, '重放核对不得发起选版问答');
  assert.deepEqual(await snapshot(fixture.root), before, '重放拒绝与放行都不得写任何作品文件');
});

test('[组3] 身份与入口：三种身份互斥、普通模式无 trialTaskId、直接执行拒绝、旧 guard 不变', async t => {
  const s = await bindSingleProject(t, { entries: entriesA(), responses: { [P01]: { outcome: 'speak', text: '候选·甲' } } });
  const { fixture, host, c, runtime, binding } = s;
  const before = await snapshot(fixture.root);
  const asksBefore = host.asks.length;

  // stage 模式 schema：仅新增 trialTaskId（string，非必填），场景/参与者/感知仍只有既有字段。
  const stageTool = host.registered.get('writing_actor_stage');
  assert.ok(stageTool, 'stage 模式应注册 writing_actor_stage');
  const stageProps = stageTool.parameters.properties;
  assert.equal(stageProps.trialTaskId.type, 'string', '仅 stage 模式新增 trialTaskId');
  assert.equal(stageTool.parameters.required.includes('trialTaskId'), false, 'trialTaskId 不是所有动作必填');
  assert.equal(stageProps.scene.additionalProperties, false);
  assert.deepEqual(Object.keys(stageProps.scene.properties).sort(),
    ['location', 'participants', 'perceptions', 'reach', 'unresolved', 'viewpoint'], '绑定 open 的 scene 只接受既有字段');
  assert.equal(Object.hasOwn(stageProps.scene.properties, 'priorScene'), false, 'schema 不得暴露 priorScene');
  assert.deepEqual(Object.keys(stageProps.scene.properties.participants.items.properties).sort(),
    ['feedback', 'holder', 'position', 'visibleTo'], 'participant 只接受既有字段');
  assert.deepEqual(Object.keys(stageProps.scene.properties.perceptions.items.properties).sort(),
    ['basis', 'channel', 'fragment', 'holder', 'recognizedFrom', 'reheard'], 'perception 只接受既有字段');
  assert.equal(Object.hasOwn(stageProps, 'priorScene'), false);
  assert.equal(Object.hasOwn(stageProps, 'trialBinding'), false);

  const validScene = { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] };

  // 普通模式：没有 writing_trial_bind，也没有 trialTaskId 字段。
  const normalRoot = await createEmptyRoot(t, 'bound-beat-normal-');
  const normal = createActorHost(t, normalRoot, { mode: 'normal', responses: { [P01]: { outcome: 'speak', text: '普通场候选' } } });
  const normalCaller = callerFor(normal.host, normalRoot);
  const normalTool = normal.host.registered.get('writing_actor_stage');
  assert.ok(normalTool, '普通模式应注册 writing_actor_stage');
  assert.equal(Object.hasOwn(normalTool.parameters.properties, 'trialTaskId'), false, '普通模式 schema 不得暴露 trialTaskId');
  assert.equal(normal.host.registered.has('writing_trial_bind'), false, '普通模式不得注册绑定入口');

  // 普通模式直接执行带 trialTaskId（含 opening:true）必须抛 ToolArgsError，不建场、不落盘。
  await expectToolArgsError(() => normalCaller.call('writing_actor_stage', {
    action: 'open', opening: true, trialTaskId: binding.trialTaskId, scene: validScene,
  }), '普通模式 open+trialTaskId+opening');
  await expectToolArgsError(() => normalCaller.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId, scene: validScene,
  }), '普通模式 open+trialTaskId');
  assert.equal(normal.runtime.calls.length, 0);
  assert.deepEqual(await readdir(normalRoot), [], '普通模式拒绝不得建场或写文件');

  // stage 模式直接执行边界。
  await expectToolArgsError(() => c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId, opening: true, scene: validScene,
  }), 'trialTaskId+opening');
  await expectToolArgsError(() => c.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId, continuationId: 'cont-other-000', scene: validScene,
  }), 'trialTaskId+continuationId');
  await expectToolArgsError(() => c.call('writing_actor_stage', {
    action: 'open', trialTaskId: '   ', opening: true, scene: validScene,
  }), '空白 trialTaskId');
  await expectToolArgsError(() => c.call('writing_actor_stage', {
    action: 'open', trialTaskId: 123, opening: true, scene: validScene,
  }), '非字符串 trialTaskId');
  for (const action of ['dispatch', 'select', 'next', 'withdraw', 'evidence']) {
    await expectToolArgsError(() => c.call('writing_actor_stage', {
      action, trialTaskId: binding.trialTaskId, sceneId: 'stage-never-existed',
    }), `非 open 动作 ${action} 带 trialTaskId`);
  }
  assert.equal(runtime.calls.length, 0, '参数拒绝都发生在派发前');
  assert.equal(host.asks.length, asksBefore, '参数拒绝不得发起选版问答');
  assert.deepEqual(await snapshot(fixture.root), before, '参数拒绝不得建场或写文件');

  // 旧 guard 不变：把绑定号当 continuationId 仍返回 stage_trial_bind_actor_unavailable。
  const guarded = await c.call('writing_actor_stage', {
    action: 'open', continuationId: binding.trialTaskId, scene: validScene,
  });
  assert.equal(guarded.ok, false, JSON.stringify(guarded));
  assert.equal(guarded.code, 'stage_trial_bind_actor_unavailable');
  assert.match(guarded.message, /人物尚不能接戏/u);
  for (const key of ['scene', 'wake', 'rows', 'evidence', 'reason']) {
    assert.equal(Object.hasOwn(guarded, key), false, `旧 guard 拒绝不得带 ${key}`);
  }
  const guardRender = c.render('writing_actor_stage', guarded);
  assert.ok(guardRender.includes('stage_trial_bind_actor_unavailable'));
  assertNoPause(guardRender, '旧 guard 渲染');
  assertNoUndefined(guardRender, '旧 guard 渲染');
  assert.equal(runtime.calls.length, 0, '旧 guard 拒绝不得派发');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '旧 guard 拒绝不得写文件');

  // 绑定路径本身可用（三种身份互斥：只有 trialTaskId 走绑定身份）。
  const opened = await c.call('writing_actor_stage', { action: 'open', trialTaskId: binding.trialTaskId, scene: validScene });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assertBindScene(opened.scene, binding);
  assert.equal(runtime.calls.length, 0, 'open 仍不派发');
});

test('[组3] 自填 priorScene/旧说听/版本字段不被接受或不被采信，错误与渲染安全', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: { [P01]: { outcome: 'speak', text: '候选·甲' } },
  });
  const { fixture, host, c, runtime, binding } = s;
  const before = await snapshot(fixture.root);
  const asksBefore = host.asks.length;
  const baseScene = () => ({ location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  const forgedPrior = { said: [{ text: '伪造旧话', times: 9 }], heard: [{ channel: 'heard', fragment: '伪造旧闻', times: 9 }] };

  // 顶层自填字段：绑定 open 只接受 action/trialTaskId/projectDir/scene。
  const forgedTop = [
    ['priorScene', forgedPrior],
    ['trialBinding', { trialTaskId: binding.trialTaskId, versionId: 'stage-trial-v1:fake' }],
    ['versionId', 'stage-trial-v1:fake'],
    ['previewId', 'preview-forged'],
    ['card', { previewId: 'preview-forged' }],
    ['speechStatus', 'recorded'],
  ];
  for (const [field, value] of forgedTop) {
    await expectToolArgsError(() => c.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId, scene: baseScene(), [field]: value,
    }), `顶层自填 ${field}`);
  }
  assert.equal(runtime.calls.length, 0, '顶层自填拒绝不得派发');
  assert.deepEqual(await snapshot(fixture.root), before, '顶层自填拒绝不得写文件');
  assert.equal(host.asks.length, asksBefore);

  // scene / participant / perception 层自填：若拒绝必须是参数错误；若被忽略则绝不能采信。
  const variants = [
    {
      label: 'scene 自填 priorScene',
      scene: { ...baseScene(), priorScene: forgedPrior },
      present: [],
      perceived: [],
    },
    {
      label: 'scene 自填 trialBinding',
      scene: { ...baseScene(), trialBinding: { trialTaskId: binding.trialTaskId, versionId: 'stage-trial-v1:fake' } },
      present: [],
      perceived: [],
    },
    {
      label: 'participant 自填 priorScene',
      scene: { location: ROOM, participants: [{ holder: P01, feedback: 'now', priorScene: forgedPrior }] },
      present: [],
      perceived: [],
    },
    {
      label: 'perception 自填 priorScene',
      scene: {
        location: ROOM,
        participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'none' }],
        perceptions: [{ holder: P01, channel: 'heard', fragment: 'NOW-03', basis: '当面听见', recognizedFrom: P02, priorScene: forgedPrior }],
      },
      present: [P02],
      perceived: [{ channel: 'heard', fragment: 'NOW-03', recognizedFrom: P02 }],
    },
  ];
  let expectedCalls = 0;
  for (const variant of variants) {
    let opened;
    try {
      opened = await c.call('writing_actor_stage', { action: 'open', trialTaskId: binding.trialTaskId, scene: variant.scene });
    } catch (error) {
      assert.equal(error?.name, 'ToolArgsError', `${variant.label}: 若拒绝应为 ToolArgsError，实际 ${error?.name ?? String(error)}`);
      continue;
    }
    if (opened.ok !== true) {
      // 若实现选择以失败回包拒绝自填字段，也必须是安全失败且不建场、不落盘。
      assert.equal(Object.hasOwn(opened, 'scene'), false, `${variant.label}: 拒绝不得建场`);
      assert.equal(typeof opened.code, 'string', `${variant.label}: 拒绝应有安全错误码`);
      assertNoMarkers(opened, ['伪造旧话', '伪造旧闻', '.writing', fixture.root], `${variant.label} 拒绝`);
      assertNoPause(c.render('writing_actor_stage', opened), `${variant.label} 拒绝渲染`);
      continue;
    }
    const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, `${variant.label}: ${JSON.stringify(dispatched)}`);
    expectedCalls += 1;
    assert.equal(runtime.calls.length, expectedCalls);
    const request = runtime.calls.at(-1);
    assert.equal(request.actor, P01);
    const packet = packetOf(request);
    assertPacketKeys(packet, { hasPriorScene: false });
    assertCommonPacket(packet, { actor: P01, present: variant.present, perceived: variant.perceived });
    assert.equal(Object.hasOwn(packet, 'priorScene'), false, `${variant.label}: 无真实前场项时必须省略，不得出现伪造 priorScene`);
    assertNoMarkers(packet, ['伪造旧话', '伪造旧闻'], `${variant.label} packet`);
    assertNoMarkers(request.prompt, ['伪造旧话', '伪造旧闻'], `${variant.label} 最终请求`);
    assertNoMarkers(dispatched, ['伪造旧话', '伪造旧闻'], `${variant.label} dispatch`);
    assertNoMarkers(c.render('writing_actor_stage', dispatched), ['伪造旧话', '伪造旧闻'], `${variant.label} 渲染`);
    assert.equal(Object.hasOwn(dispatched, 'evidence'), false);
  }
  assert.equal(runtime.calls.length, expectedCalls);
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '自填字段拒绝或忽略都不得写文件');
});

/* ------------------------------------------------------------------ */
/* 组 4 · 机制                                                         */
/* ------------------------------------------------------------------ */

/** 两侧自洽地换掉整版说听（供派前/回包时漂移测试）。 */
function alteredEntries() {
  return [{
    relation: 'keep',
    utterances: [{
      speaker: P01, text: 'ALTERED-新话',
      heard: [{ holder: P02, fragment: 'ALTERED-新话', channel: 'heard', recognizedFrom: P01 }],
      heardState: 'complete',
    }],
  }];
}

test('[组4] 共享预载：open 一次绑定+一次源 work、不按人读盘；dispatch 复核不按人放大', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    maxConcurrent: 4,
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲' },
      [P02]: { outcome: 'speak', text: '候选·乙' },
      [P03]: { outcome: 'silent', text: '' },
      [P04]: { outcome: 'silent', text: '' },
    },
  });
  const { fixture, host, c, runtime, binding, version } = s;
  const spy = countFsReads(host, key => key.endsWith(`/${binding.trialTaskId}.trial.json`) ? 'binding'
    : key.endsWith(`/${version.continuationId}.json`) ? 'source' : undefined);
  t.after(() => spy.restore());
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBindScene(s, {
    location: ROOM,
    participants: [P01, P02, P03, P04].map(holder => ({ holder, feedback: 'now' })),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.wake, [P01, P02, P03, P04]);
  assert.deepEqual(opened.limits, { maxConcurrent: 4, maxBeats: 1 });
  assert.equal(runtime.calls.length, 0, 'open 不派人');
  const openCounts = spy.snapshot();
  assert.deepEqual(openCounts, { binding: 1, source: 1 }, '一次 open 只读一份绑定和一份源 work，不按 4 人读盘');

  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 4, '4 人各一次请求');
  const total = spy.snapshot();
  const dispatchBinding = total.binding - openCounts.binding;
  const dispatchSource = total.source - openCounts.source;
  // 健康 open→dispatch：ActorStage 三处 verify（requireScene、发前、回包后）各读一批；4 人也不得按人放大。
  assert.equal(dispatchBinding, 3, `健康 open→dispatch 应固定 3 个复核点各读一批绑定（实际 ${dispatchBinding}），不得按 4 人放大`);
  assert.equal(dispatchSource, 3, `健康 open→dispatch 应固定 3 个复核点各读一批源 work（实际 ${dispatchSource}），不得按 4 人放大`);
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false);

  const p01 = packetOf(runtime.calls.find(call => call.actor === P01));
  const p02 = packetOf(runtime.calls.find(call => call.actor === P02));
  const p03 = packetOf(runtime.calls.find(call => call.actor === P03));
  const p04 = packetOf(runtime.calls.find(call => call.actor === P04));
  assertCommonPacket(p01, { actor: P01, present: [P02, P03, P04], perceived: [] });
  assertCommonPacket(p02, { actor: P02, present: [P01, P03, P04], perceived: [] });
  assertCommonPacket(p03, { actor: P03, present: [P01, P02, P04], perceived: [] });
  assertCommonPacket(p04, { actor: P04, present: [P01, P02, P03], perceived: [] });
  assertPriorScene(p01, EXPECTED_A[P01]);
  assertPriorScene(p02, EXPECTED_A[P02]);
  for (const packet of [p03, p04]) {
    assertPacketKeys(packet, { hasPriorScene: false });
    assert.equal(Object.hasOwn(packet, 'priorScene'), false, '无项者省略 priorScene 字段');
  }
  assert.equal(JSON.stringify(p01).includes('X02'), false);
  assert.equal(JSON.stringify(p02).includes('Z01'), false);
  assertNoMarkers(dispatched, OLD_AB_MARKERS, '预载 dispatch 返回值');
  assertNoMarkers(c.render('writing_actor_stage', dispatched), OLD_AB_MARKERS, '预载 dispatch 渲染');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '绑定场 open/dispatch 不得写文件');
});

test('[组4] wake 限制、并发重入只各触发一次、第二次 dispatch 拒绝', async t => {
  const runtime = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'speak', text: '并发候选·甲' },
      [P02]: { outcome: 'speak', text: '并发候选·乙' },
    },
    delay: 150,
  });
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  const { fixture, host, c, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBindScene(s, {
    location: ROOM,
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
      { holder: P03, feedback: 'none' },
    ],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));

  // 显式 wake 只能取 now 且场内者；拒绝都零请求。
  const wakeNotNow = await dispatchScene(c.call, opened.scene.sceneId, { wake: [P03] });
  assert.equal(wakeNotNow.ok, false, JSON.stringify(wakeNotNow));
  assert.equal(wakeNotNow.code, 'stage_wake_not_now');
  assert.equal(Object.hasOwn(wakeNotNow, 'evidence'), false);
  const wakeUnknown = await dispatchScene(c.call, opened.scene.sceneId, { wake: ['OUT'] });
  assert.equal(wakeUnknown.ok, false, JSON.stringify(wakeUnknown));
  assert.equal(wakeUnknown.code, 'stage_unknown_actor');
  assert.equal(runtime.calls.length, 0, '非法 wake 不得请求任何演员');
  for (const result of [wakeNotNow, wakeUnknown]) {
    const render = c.render('writing_actor_stage', result);
    assert.ok(render.includes(result.code));
    assertNoPause(render, 'wake 拒绝渲染');
    assertNoUndefined(render, 'wake 拒绝渲染');
  }

  // 并发重入：同一拍只能被一个 dispatch 占用；每人只触发一次。
  const [left, right] = await Promise.all([
    dispatchScene(c.call, opened.scene.sceneId),
    dispatchScene(c.call, opened.scene.sceneId),
  ]);
  const results = [left, right];
  const success = results.find(item => item.ok === true);
  const busy = results.find(item => item.ok === false);
  assert.ok(success, `并发重入应有一个成功：${JSON.stringify(results)}`);
  assert.ok(busy, `并发重入第二个应被拒绝：${JSON.stringify(results)}`);
  assert.equal(busy.code, 'stage_dispatch_busy', '并发重入的第二个应明确 busy');
  assert.notEqual(busy.requestsSent, true, 'busy 拒绝不应声称已发请求');
  assert.equal(runtime.calls.length, 2, '并发重入只各触发一次');
  assert.deepEqual(runtime.calls.map(call => call.actor).sort(), [P01, P02].sort());
  assert.deepEqual(success.rows.map(row => row.actor).sort(), [P01, P02].sort());
  assert.equal(success.rows.every(row => row.status === 'candidate'), true);
  assert.equal(Object.hasOwn(success, 'evidence'), false);

  // 拍已收尾后再次 dispatch：stage_beat_open，不再请求。
  const again = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(again.code, 'stage_beat_open');
  assert.equal(runtime.calls.length, 2, '已收尾后重复 dispatch 不得再请求');

  // 显式 wake 只取 now 且场内者：只唤醒 P01，每人一次。
  const secondScene = await openBindScene(s, {
    location: ROOM,
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
      { holder: P03, feedback: 'none' },
    ],
  });
  assert.equal(secondScene.ok, true, JSON.stringify(secondScene));
  const onlyP01 = await dispatchScene(c.call, secondScene.scene.sceneId, { wake: [P01] });
  assert.equal(onlyP01.ok, true, JSON.stringify(onlyP01));
  assert.deepEqual(onlyP01.rows.map(row => row.actor), [P01], '显式 wake 只唤醒指定 now 者');
  assert.equal(runtime.calls.length, 3);
  assert.equal(runtime.calls[2].actor, P01);
  assert.equal(runtime.calls.some(call => call.actor === P03), false, 'P03 none 从未被请求');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '绑定场 open/dispatch 不得写文件');
});

test('[组4] 换件/派前漂移：两侧自洽改说听与换绑均零请求、requestsSent:false、错误安全', async t => {
  const cases = [
    {
      label: '同源 work 两侧自洽改说听',
      async setup() {
        const s = await bindSingleProject(t, {
          entries: entriesA(),
          responses: {
            [P01]: { outcome: 'speak', text: '漂移前候选' },
            [P02]: { outcome: 'speak', text: '漂移前候选乙' },
          },
        });
        const opened = await openBindScene(s, {
          location: ROOM, participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
        });
        assert.equal(opened.ok, true, JSON.stringify(opened));
        const before = await snapshot(s.fixture.root);
        await installSpeech(s.workPath, alteredEntries(), { recordPreviewId: s.version.previewIds[0] });
        return { ...s, opened, before };
      },
    },
    {
      label: '绑定文件自洽换到另一版',
      async setup() {
        const s = await setupAB(t, { responses: { [P01]: { outcome: 'speak', text: '换件前候选' } } });
        const opened = await openBindScene({ ...s, binding: s.bindingA }, {
          location: ROOM, participants: [{ holder: P01, feedback: 'now' }],
        });
        assert.equal(opened.ok, true, JSON.stringify(opened));
        const before = await snapshot(s.fixture.root);
        await swapBindingSource(bindingPathOf(s.fixture.root, s.bindingA), bindingPathOf(s.fixture.root, s.bindingB));
        return { ...s, binding: s.bindingA, opened, before };
      },
    },
  ];
  for (const item of cases) {
    const ctx = await item.setup();
    const afterMutate = await snapshot(ctx.fixture.root);
    const diff = changedKeys(ctx.before, afterMutate);
    assert.equal(diff.length, 1, `${item.label}: 夹具只应改动一个文件：${diff.join(',')}`);
    const callsBefore = ctx.runtime.calls.length;
    const result = await dispatchScene(ctx.c.call, ctx.opened.scene.sceneId);
    assert.equal(result.ok, false, `${item.label}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'stage_trial_bind_stale', `${item.label}: 相关内容已变应返回安全 stale：${JSON.stringify(result)}`);
    assert.equal(result.requestsSent, false, `${item.label}: 发前变化必须 requestsSent=false`);
    assert.equal(Object.hasOwn(result, 'reason'), false, `${item.label}: 不得带顶层 reason`);
    assert.equal(Object.hasOwn(result, 'evidence'), false);
    assert.equal(ctx.runtime.calls.length, callsBefore, `${item.label}: 发前变化 runtime.run 次数必须为 0`);
    assert.equal(ctx.runtime.calls.length, 0);
    const markers = ['X01', 'Y01', 'Z01', 'X02', 'ALTERED-新话', '漂移前候选', '换件前候选', '换件前候选乙',
      '只反应眼前这一拍', 'finalMessage', 'requestVerified', '.writing', ctx.fixture.root];
    assertNoMarkers(result, markers, `${item.label} 返回值`);
    const render = ctx.c.render('writing_actor_stage', result);
    assert.ok(render.includes('stage_trial_bind_stale'), `${item.label}: 渲染应包含 stale 码`);
    assertNoMarkers(render, markers, `${item.label} 渲染`);
    assertNoPause(render, `${item.label} 渲染`);
    assertNoUndefined(render, `${item.label} 渲染`);
    assert.deepEqual(await snapshot(ctx.fixture.root), afterMutate, `${item.label}: 派前拒绝不得写文件`);
    const again = await dispatchScene(ctx.c.call, ctx.opened.scene.sceneId);
    assert.equal(again.ok, false, `${item.label}: 漂移后再次 dispatch 仍应拒绝`);
    assert.equal(ctx.runtime.calls.length, 0, `${item.label}: 再次 dispatch 仍零请求`);
  }
});

test('[组4] 回包时漂移：运行时已被调用、丢弃回包、无候选、requestsSent:true', async t => {
  let driftTarget;
  const runtime = wrapRuntime(createFakeActorRuntime({
    responses: { [P01]: { outcome: 'speak', text: '漂移前候选' } },
  }), {
    afterRun: async outcome => {
      // 回包已产生、复核之前：把源 work 两侧自洽改掉。
      await installSpeech(driftTarget.workPath, alteredEntries(), { recordPreviewId: driftTarget.previewId });
      return outcome;
    },
  });
  const s = await bindSingleProject(t, { entries: entriesA(), runtime });
  driftTarget = { workPath: s.workPath, previewId: s.version.previewIds[0] };
  const { fixture, host, c, binding } = s;
  const asksBefore = host.asks.length;
  const before = await snapshot(fixture.root);
  const opened = await openBindScene(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(runtime.calls.length, 0);

  const result = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(result.ok, false, `发后变化必须丢弃回包：${JSON.stringify(result)}`);
  assert.equal(result.code, 'stage_trial_bind_stale');
  assert.equal(result.requestsSent, true, '已发后变化必须标明请求已发出（requestsSent:true）');
  assert.equal(Object.hasOwn(result, 'reason'), false);
  assert.equal(runtime.calls.length, 1, '运行时确实已被调用一次，不能冒称从未发出');
  assert.equal(runtime.calls[0].actor, P01);
  assert.equal(Object.hasOwn(result, 'evidence'), false);

  const markers = ['X01', 'Y01', 'Z01', 'X02', 'ALTERED-新话', '漂移前候选', '只反应眼前这一拍',
    'finalMessage', 'requestVerified', '.writing', fixture.root];
  assertNoMarkers(result, markers, '回包漂移返回值');
  const render = c.render('writing_actor_stage', result);
  assert.ok(render.includes('stage_trial_bind_stale'));
  assertNoMarkers(render, markers, '回包漂移渲染');
  assertNoPause(render, '回包漂移渲染');
  assertNoUndefined(render, '回包漂移渲染');
  assert.equal(JSON.stringify(result).includes('"silent"'), false, '回包漂移不得当沉默');

  // 只有夹具的漂移改动了源 work；dispatch 自身不写文件。
  const after = await snapshot(fixture.root);
  const diff = changedKeys(before, after);
  assert.equal(diff.length, 1, `dispatch 自身不得写文件，仅漂移改动源 work：${diff.join(',')}`);
  assert.ok(diff[0].endsWith(`${s.version.continuationId}.json`), `改动应仅为源 work：${diff[0]}`);
  assert.equal(host.asks.length, asksBefore);

  const again = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(again.ok, false, '漂移后再次 dispatch 仍应拒绝');
  assert.equal(runtime.calls.length, 1, '再次 dispatch 不得重新请求运行时');
});

test('[组4] 撤场、迟到与撤场后拒绝：stage_late_receipt/requestsSent:true，evidence 始终拒绝', async t => {
  // 直接撤场：不派发、不写文件；撤场后 dispatch 仍 withdrawn，evidence 始终拒绝。
  {
    const s = await bindSingleProject(t, {
      entries: entriesA(),
      responses: { [P01]: { outcome: 'speak', text: '撤场候选' } },
    });
    const before = await snapshot(s.fixture.root);
    const opened = await openBindScene(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const withdrawn = await s.c.call('writing_actor_stage', { action: 'withdraw', sceneId: opened.scene.sceneId });
    assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
    assert.equal(withdrawn.action, 'withdraw');
    assert.equal(withdrawn.scene.withdrawn, true);
    assertBindScene(withdrawn.scene, s.binding);
    const renderWithdraw = s.c.render('writing_actor_stage', withdrawn);
    assert.ok(renderWithdraw.includes('撤换'));
    assertNoPause(renderWithdraw, '撤场渲染');
    assertNoUndefined(renderWithdraw, '撤场渲染');
    const afterWithdraw = await dispatchScene(s.c.call, opened.scene.sceneId);
    assert.equal(afterWithdraw.ok, false, JSON.stringify(afterWithdraw));
    assert.equal(afterWithdraw.code, 'stage_scene_withdrawn');
    const evidence = await s.c.call('writing_actor_stage', { action: 'evidence', sceneId: opened.scene.sceneId });
    assert.equal(evidence.ok, false, JSON.stringify(evidence));
    assert.equal(evidence.code, 'stage_trial_evidence_unavailable');
    assert.equal(Object.hasOwn(evidence, 'evidence'), false);
    assert.equal(s.runtime.calls.length, 0, '撤场与撤场后拒绝不得派发');
    assert.deepEqual(await snapshot(s.fixture.root), before, '撤场/dispatch 拒绝/evidence 拒绝不得写文件');
  }

  // 迟到：请求已发出、回包前撤场；迟到回执不采用、不冒称未发出、不当沉默。
  {
    const started = Promise.withResolvers();
    const runtime = wrapRuntime(createFakeActorRuntime({
      responses: { [P01]: { outcome: 'speak', text: '迟到候选' } },
      delay: 150,
    }), { onStart: () => started.resolve() });
    const s = await bindSingleProject(t, { entries: entriesA(), runtime });
    const before = await snapshot(s.fixture.root);
    const opened = await openBindScene(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const pending = dispatchScene(s.c.call, opened.scene.sceneId);
    await started.promise;
    assert.equal(runtime.calls.length, 1, '迟到测试中请求确实已发出');
    const withdrawn = await s.c.call('writing_actor_stage', { action: 'withdraw', sceneId: opened.scene.sceneId });
    assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
    const late = await pending;
    assert.equal(late.ok, false, `迟到回执不得采用：${JSON.stringify(late)}`);
    assert.equal(late.code, 'stage_late_receipt', '迟到回执必须返回 stage_late_receipt');
    assert.equal(late.requestsSent, true, '迟到必须标明请求已发出');
    assert.equal(Object.hasOwn(late, 'reason'), false);
    assert.equal(Object.hasOwn(late, 'evidence'), false);
    assert.equal(runtime.calls.length, 1);
    const markers = ['迟到候选', 'X01', 'Y01', 'Z01', 'X02', '只反应眼前这一拍', 'finalMessage', 'requestVerified', '.writing', s.fixture.root];
    assertNoMarkers(late, markers, '迟到回执');
    const renderLate = s.c.render('writing_actor_stage', late);
    assert.ok(renderLate.includes('stage_late_receipt'));
    assertNoMarkers(renderLate, markers, '迟到渲染');
    assertNoPause(renderLate, '迟到渲染');
    assertNoUndefined(renderLate, '迟到渲染');
    assert.equal(JSON.stringify(late).includes('"silent"'), false, '迟到不得当沉默');

    const afterWithdraw = await dispatchScene(s.c.call, opened.scene.sceneId);
    assert.equal(afterWithdraw.ok, false, JSON.stringify(afterWithdraw));
    assert.equal(afterWithdraw.code, 'stage_scene_withdrawn');
    const evidence = await s.c.call('writing_actor_stage', { action: 'evidence', sceneId: opened.scene.sceneId });
    assert.equal(evidence.ok, false, JSON.stringify(evidence));
    assert.equal(evidence.code, 'stage_trial_evidence_unavailable', '撤场后 evidence 仍拒绝');
    assert.equal(runtime.calls.length, 1, '撤场后 dispatch/evidence 拒绝不得再请求');
    assert.deepEqual(await snapshot(s.fixture.root), before, '迟到/撤场/拒绝不得写文件');
  }
});

test('[组4] 未核请求与错人 evidence：unverified 行、候选不交出、不冒充沉默', async t => {
  const s = await bindSingleProject(t, { entries: entriesA(), responses: {} });
  const cases = [
    {
      label: '未核候选',
      responses: { [P01]: { outcome: 'speak', text: '未核候选甲' }, [P02]: { outcome: 'speak', text: '正常候选乙' } },
      mutate: (outcome, request) => request.actor === P01
        ? { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } }
        : outcome,
      expectedCode: 'actor_request_unverified',
    },
    {
      label: '错人 evidence',
      responses: { [P01]: { outcome: 'speak', text: '错人候选甲' }, [P02]: { outcome: 'speak', text: '正常候选乙' } },
      mutate: (outcome, request) => request.actor === P01
        ? { ...outcome, evidence: { ...outcome.evidence, actor: 'OTHER' } }
        : outcome,
      expectedCode: 'actor_request_identity_mismatch',
    },
    {
      label: '未核沉默',
      responses: { [P01]: { outcome: 'silent', text: '' }, [P02]: { outcome: 'speak', text: '正常候选乙' } },
      mutate: (outcome, request) => request.actor === P01
        ? { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } }
        : outcome,
      expectedCode: 'actor_request_unverified',
    },
  ];
  for (const item of cases) {
    const runtime = wrapRuntime(createFakeActorRuntime({ responses: item.responses }), {
      afterRun: (outcome, request) => item.mutate(outcome, request),
    });
    const actorHost = createActorHost(t, s.fixture.root, { runtime });
    const c = callerFor(actorHost.host, s.fixture.root);
    const before = await snapshot(s.fixture.root);
    const opened = await c.call('writing_actor_stage', {
      action: 'open', trialTaskId: s.binding.trialTaskId,
      scene: { location: ROOM, participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }] },
    });
    assert.equal(opened.ok, true, `${item.label}: ${JSON.stringify(opened)}`);
    const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, `${item.label}: ${JSON.stringify(dispatched)}`);
    assert.equal(runtime.calls.length, 2);
    assert.equal(Object.hasOwn(dispatched, 'evidence'), false);

    const p01 = findRow(dispatched, P01);
    assert.equal(p01.status, 'unverified', `${item.label}: 未核/错人回包不能交出候选，也不能冒充沉默`);
    assert.equal(p01.code, item.expectedCode, `${item.label}: ${JSON.stringify(p01)}`);
    assert.equal(Object.hasOwn(p01, 'candidate'), false, `${item.label}: 不交出候选/沉默内容`);
    assert.equal(typeof p01.message, 'string');
    assertNoMarkers(p01.message, ['未核候选甲', '错人候选甲', '只反应眼前这一拍', '.writing', s.fixture.root], `${item.label} 行消息`);

    const p02 = findRow(dispatched, P02);
    assert.equal(p02.status, 'candidate', `${item.label}: 同伴正常候选不受影响`);
    assert.equal(p02.candidate.text, '正常候选乙');
    assert.equal(p02.candidate.actor, P02);
    assert.equal(dispatched.rows.some(row => row.status === 'silent'), false, `${item.label}: 未核/错人不得被当作沉默`);

    const markers = ['未核候选甲', '错人候选甲', '只反应眼前这一拍', 'finalMessage', 'requestVerified', '.writing', s.fixture.root];
    assertNoMarkers(dispatched, markers, `${item.label} 返回值`);
    const render = c.render('writing_actor_stage', dispatched);
    assert.ok(render.includes('正常候选乙'), `${item.label}: 渲染应保留同伴候选`);
    assert.ok(render.includes('unverified') || render.includes('未核'), `${item.label}: 渲染应显示未核状态`);
    assert.equal(render.includes('主动沉默'), false, `${item.label}: 未核/错人不得渲染成沉默`);
    assertNoMarkers(render, markers, `${item.label} 渲染`);
    assertNoPause(render, `${item.label} 渲染`);
    assertNoUndefined(render, `${item.label} 渲染`);
    assert.deepEqual(await snapshot(s.fixture.root), before, `${item.label}: 不得写文件`);
  }
});

test('[组4] 无关新版本/无关卡不误伤：复核仍放行、原 priorScene 不变', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    previews: 2,
    previewIndex: 1,
    responses: {
      [P01]: { outcome: 'speak', text: '正常候选甲' },
      [P02]: { outcome: 'speak', text: '正常候选乙' },
    },
  });
  const { fixture, host, c, runtime, binding, version } = s;
  assert.equal(binding.source.previewId, version.previewIds[1], '绑定同版第二张卡');
  const opened = await openBindScene(s, {
    location: ROOM, participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));

  // 1) 同版再加一张无关卡（不改选中卡、不改说听）。
  const extraCard = await c.call('writing_preview', { continuationId: version.continuationId, draftId: version.draftId });
  assert.equal(extraCard.ok, true, JSON.stringify(extraCard));
  assert.notEqual(extraCard.previewId, binding.source.previewId);
  // 2) 同一源任务新增无关版本（新稿/审核/新卡）。
  const unrelated = await createVersion(c.call, {
    continuationId: version.continuationId, text: '无关新版本正文，不应影响已绑定版本的复核。\n', previews: 1,
  });
  assert.notEqual(unrelated.draftId, version.draftId);
  assert.notEqual(unrelated.previewIds[0], binding.source.previewId);

  const asksBefore = host.asks.length;
  const beforeDispatch = await snapshot(fixture.root);
  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, `只新增无关版本/卡不应误伤复核：${JSON.stringify(dispatched)}`);
  assert.equal(runtime.calls.length, 2, '原两人仍各请求一次');
  const p01 = packetOf(runtime.calls.find(call => call.actor === P01));
  const p02 = packetOf(runtime.calls.find(call => call.actor === P02));
  assertPacketKeys(p01, { hasPriorScene: true });
  assertPacketKeys(p02, { hasPriorScene: true });
  assertCommonPacket(p01, { actor: P01, present: [P02], perceived: [] });
  assertCommonPacket(p02, { actor: P02, present: [P01], perceived: [] });
  assertPriorScene(p01, EXPECTED_A[P01]);
  assertPriorScene(p02, EXPECTED_A[P02]);
  assertNoMarkers(p01, ['无关新版本正文'], 'P01 packet');
  assertNoMarkers(p02, ['无关新版本正文'], 'P02 packet');
  assert.deepEqual(await snapshot(fixture.root), beforeDispatch, 'dispatch 不得写文件（新增的无关卡/版本保持原样）');
  const work = await readWork(version.workPath);
  assert.ok(work.previews.some(item => item.previewId === extraCard.previewId), '无关新卡不得被清理');
  assert.ok(work.drafts.some(item => item.draftId === unrelated.draftId), '无关新版本不得被清理');
  assert.equal(host.asks.length, asksBefore);
});

test('[组4] 跨会话/跨工作区/跨场隔离：他处 sceneId 拒绝，两个绑定场各取各料', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: {
      [P01]: { outcome: 'speak', text: '候选·甲' },
      [P02]: { outcome: 'speak', text: '候选·乙' },
    },
  });
  const { fixture, host, c, runtime, binding } = s;
  const before = await snapshot(fixture.root);
  const asksBefore = host.asks.length;
  const openedA = await openBindScene(s, { location: ROOM, participants: [{ holder: P01, feedback: 'now' }] });
  const openedB = await openBindScene(s, { location: ROOM, participants: [{ holder: P02, feedback: 'now' }] });
  assert.equal(openedA.ok, true, JSON.stringify(openedA));
  assert.equal(openedB.ok, true, JSON.stringify(openedB));
  assert.notEqual(openedA.scene.sceneId, openedB.scene.sceneId);

  // 跨会话：同 host/同工作区、另一写手会话看不到这一场，也不得触发演员。
  const otherSession = callerFor(host, fixture.root, { sessionId: 'other-writer-session', callId: 'other-call' });
  const foreignEvidence = await otherSession.call('writing_actor_stage', { action: 'evidence', sceneId: openedA.scene.sceneId });
  assert.equal(foreignEvidence.ok, false, JSON.stringify(foreignEvidence));
  assert.ok(['stage_scene_unknown', 'stage_scene_foreign'].includes(foreignEvidence.code), `跨会话应拒绝：${foreignEvidence.code}`);
  const foreignDispatch = await otherSession.call('writing_actor_stage', { action: 'dispatch', sceneId: openedA.scene.sceneId });
  assert.equal(foreignDispatch.ok, false, JSON.stringify(foreignDispatch));
  assert.ok(['stage_scene_unknown', 'stage_scene_foreign'].includes(foreignDispatch.code));
  assert.equal(runtime.calls.length, 0, '跨会话不得触发本场演员');

  // 跨工作区：换到另一空工作区后，同一会话号与旧 sceneId 不会自动接上。
  const otherRoot = await createEmptyRoot(t, 'bound-beat-other-root-');
  const otherHost = createActorHost(t, otherRoot, { responses: {} });
  const otherCaller = callerFor(otherHost.host, otherRoot, { sessionId: 'bound-beat-session', callId: 'other-root-call' });
  const crossWorkspace = await otherCaller.call('writing_actor_stage', { action: 'dispatch', sceneId: openedA.scene.sceneId });
  assert.equal(crossWorkspace.ok, false, JSON.stringify(crossWorkspace));
  assert.equal(crossWorkspace.code, 'stage_scene_unknown', '换工作区后旧 sceneId 不得自动接上');
  assert.equal(otherHost.runtime.calls.length, 0);

  // 跨场隔离：两个绑定场各自只取本场对应人物的材料，不互相污染。
  const dispatchedA = await dispatchScene(c.call, openedA.scene.sceneId);
  const dispatchedB = await dispatchScene(c.call, openedB.scene.sceneId);
  assert.equal(dispatchedA.ok, true, JSON.stringify(dispatchedA));
  assert.equal(dispatchedB.ok, true, JSON.stringify(dispatchedB));
  assert.equal(runtime.calls.length, 2);
  assert.deepEqual(runtime.calls.map(call => call.actor).sort(), [P01, P02].sort());
  const pA = packetOf(runtime.calls.find(call => call.actor === P01));
  const pB = packetOf(runtime.calls.find(call => call.actor === P02));
  assertCommonPacket(pA, { actor: P01, present: [], perceived: [] });
  assertCommonPacket(pB, { actor: P02, present: [], perceived: [] });
  assertPriorScene(pA, EXPECTED_A[P01]);
  assertPriorScene(pB, EXPECTED_A[P02]);
  assert.equal(JSON.stringify(pA).includes('Y01'), true, 'P01 场应收到本人听到的 Y01');
  assert.equal(JSON.stringify(pA).includes('候选·乙'), false, 'P01 场不得混入 P02 的候选');
  assert.equal(JSON.stringify(pB).includes('候选·甲'), false, 'P02 场不得混入 P01 的候选');
  assert.equal(JSON.stringify(pA).includes('P02'), true, 'P01 的旧听闻可有来源 P02');
  assert.equal(JSON.stringify(pB).includes('P01'), true, 'P02 的旧听闻可有来源 P01');
  assert.equal(host.asks.length, asksBefore);
  assert.deepEqual(await snapshot(fixture.root), before, '跨会话/跨工作区/跨场拒绝与隔离不得写文件');
});

test('[组4] 普通 opening 场 select/next/evidence 仍可用，普通模式无绑定入口', async t => {
  const root = await createEmptyRoot(t, 'bound-beat-normal-opening-');
  const runtime = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'speak', text: '普通场候选' },
      [P02]: { outcome: 'silent', text: '' },
    },
  });
  const actorHost = createActorHost(t, root, { mode: 'normal', runtime });
  const { host } = actorHost;
  const c = callerFor(host, root);
  assert.equal(host.registered.has('writing_trial_bind'), false, '普通模式不得注册绑定工具');
  const tool = host.registered.get('writing_actor_stage');
  assert.equal(Object.hasOwn(tool.parameters.properties, 'trialTaskId'), false, '普通模式 schema 不得有 trialTaskId');

  const opened = await c.call('writing_actor_stage', {
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'none' }],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.scene.opening, true);
  assert.equal(opened.scene.registered, false);
  for (const key of ['kind', 'trialTaskId', 'trialBinding', 'continuationId']) {
    assert.equal(Object.hasOwn(opened.scene, key), false, `普通首章 sceneView 保持旧形状，不得新增 ${key}`);
  }
  assertJsonSafe(opened.scene, '普通首章 sceneView');
  const openRender = c.render('writing_actor_stage', opened);
  assert.equal(openRender.includes('绑定试读'), false, '普通场渲染不得出现绑定试读提示');
  assert.equal(openRender.includes('整套经历'), false);
  assertNoPause(openRender, '普通首章 open 渲染');
  assertNoUndefined(openRender, '普通首章 open 渲染');
  assert.equal(runtime.calls.length, 0, 'open 不派人');

  // dispatch：普通场仍返回完整 evidence（旧行为不改）。
  const dispatched = await dispatchScene(c.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 1);
  assert.equal(runtime.calls[0].actor, P01);
  assert.equal(Array.isArray(dispatched.evidence), true, '普通场 dispatch 仍返回 evidence');
  assert.equal(dispatched.evidence[0].requestVerified, true);
  assert.equal(dispatched.evidence[0].finalMessage, runtime.calls[0].prompt, '普通场 evidence 仍含完整请求');
  const p01Row = findRow(dispatched, P01);
  assert.equal(p01Row.status, 'candidate');
  const candidateId = p01Row.candidate.candidateId;
  const renderDispatch = c.render('writing_actor_stage', dispatched);
  assert.ok(renderDispatch.includes('实际调用证据'), '普通场渲染仍显示调用证据摘要');
  assert.equal(renderDispatch.includes('只反应眼前这一拍'), false, '普通场渲染仍只给摘要，不贴完整请求');

  // select 仍可用。
  const selected = await c.call('writing_actor_stage', {
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.equal(selected.selected.length, 1);
  assert.equal(selected.selected[0].candidateId, candidateId);
  assert.equal(Object.hasOwn(selected, 'speechRef'), false, '普通场（无 stage 说听证据）不产生 speechRef');

  // next 仍可用：只转送已选用候选片段并唤醒 P02。
  const next = await c.call('writing_actor_stage', {
    action: 'next', sceneId: opened.scene.sceneId, wake: [P02],
    views: [{ fromCandidateId: candidateId, toHolder: P02, fragment: '普通场候选', basis: '同场听见' }],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(runtime.calls.length, 2, 'next 正常唤醒 P02 一次');
  assert.equal(runtime.calls[1].actor, P02);
  const p02Row = findRow(next, P02);
  assert.equal(p02Row.status, 'silent', '普通场已核验的沉默仍为 silent');

  // evidence 仍可用，含完整最终消息（旧场 evidence 不改）。
  const evidence = await c.call('writing_actor_stage', { action: 'evidence', sceneId: opened.scene.sceneId });
  assert.equal(evidence.ok, true, JSON.stringify(evidence));
  assert.equal(Array.isArray(evidence.evidence), true);
  assert.equal(evidence.evidence.length, 2);
  assert.ok(evidence.evidence.every(item => typeof item.finalMessage === 'string'));
  assert.ok(evidence.evidence.some(item => item.finalMessage === runtime.calls[0].prompt));
  const evidenceRender = c.render('writing_actor_stage', evidence);
  assert.ok(evidenceRender.includes('最终消息开始'), '普通场 evidence 渲染仍显示逐字最终消息');
  assert.ok(evidenceRender.includes(runtime.calls[0].prompt), '普通场 evidence 渲染仍含完整请求（旧行为不改）');
  assertNoPause(evidenceRender, '普通场 evidence 渲染');
  assertNoUndefined(evidenceRender, '普通场 evidence 渲染');
});
