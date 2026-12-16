/**
 * 0.2.29：stage 只试读演员明确认出的现场来源（recognizedFrom）。
 * 经实际桌面工具定义入口；演员运行时是确定性替身，不冒充模型实跑。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

async function tempHost(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-recognized-from-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  return { host, root };
}

function actorFor(host, runtime, stageTrialOnly, maxConcurrent = 3) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent,
    timeoutMs: 1000,
    maxBeats: 3,
    createRuntime: () => runtime,
    ...(stageTrialOnly === true ? { stageTrialOnly: true } : {}),
  });
}

function execFor(host, root) {
  return host.exec({ id: 'recognized-from-session', session: { id: 'recognized-from-session', header: { cwd: root } } });
}

function packetOfCall(runtime, actor, index = -1) {
  const calls = runtime.calls.filter(call => call.actor === actor);
  assert.ok(calls.length > 0, `缺少 ${actor} 的演员请求`);
  return packetOf(index < 0 ? calls.at(-1) : calls[index]);
}

async function openScene(actorTool, exec, participants, perceptions) {
  return actorTool.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants,
      ...(perceptions === undefined ? {} : { perceptions }),
    },
  }, exec);
}

test('stage recognizedFrom：open 本人明确认出、空串/未传旧路径、同场不同人、visibleTo 方向', async t => {
  const { host, root } = await tempHost(t);
  const runtime = createFakeActorRuntime({
    responses: { A: { outcome: 'silent', text: '' }, B: { outcome: 'silent', text: '' } },
  });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  const exec = execFor(host, root);
  const schema = actor.tool.parameters.properties.scene.properties.perceptions.items.properties;
  assert.equal(schema.recognizedFrom?.type, 'string');
  assert.equal(actor.tool.parameters.properties.views.items.properties.recognizedFrom?.type, 'string');
  assert.equal(actor.tool.parameters.properties.scene.properties.perceptions.items.required.includes('recognizedFrom'), false);

  const opened = await openScene(actor, exec, [
    { holder: 'A', feedback: 'now' },
    { holder: 'B', feedback: 'now', visibleTo: ['A', 'C'] },
    { holder: 'C', feedback: 'none' },
  ], [
    { holder: 'A', channel: 'heard', fragment: '谁在问', basis: 'A当面听见B问', recognizedFrom: 'B' },
    { holder: 'A', channel: 'saw', fragment: 'B抬手', basis: 'A看见B抬手', recognizedFrom: 'B' },
    { holder: 'A', channel: 'half_heard', fragment: '只听见半句', basis: 'A只听半句', recognizedFrom: '' },
    { holder: 'A', channel: 'heard', fragment: '听见但没认出', basis: 'A没认出是谁' },
    { holder: 'B', channel: 'heard', fragment: '谁在问', basis: 'B当面听见C问', recognizedFrom: 'C' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const aPacket = packetOfCall(runtime, 'A');
  const bPacket = packetOfCall(runtime, 'B');
  assert.deepEqual(aPacket.perceived, [
    { channel: 'heard', fragment: '谁在问', recognizedFrom: 'B' },
    { channel: 'saw', fragment: 'B抬手', recognizedFrom: 'B' },
    { channel: 'half_heard', fragment: '只听见半句' },
    { channel: 'heard', fragment: '听见但没认出' },
  ]);
  assert.deepEqual(bPacket.perceived, [{ channel: 'heard', fragment: '谁在问', recognizedFrom: 'C' }]);
  assert.equal(JSON.stringify(aPacket).includes('A当面听见B问'), false, 'basis 不传给演员');
  assert.equal(JSON.stringify(aPacket).includes('sourceId'), false);
  assert.equal(JSON.stringify(aPacket).includes('B:'), false, '不下发候选或内部 id');
  assert.equal(JSON.stringify(bPacket).includes('A没认出是谁'), false, '别人的感知不进本人材料');
  for (const item of aPacket.perceived.slice(2)) assert.equal(Object.hasOwn(item, 'recognizedFrom'), false);
  assert.equal(JSON.stringify(aPacket).includes('@cut:'), false);
});

test('stage recognizedFrom：open 非空错误在派发前拒绝且可重试', async t => {
  const { host, root } = await tempHost(t);
  const runtime = createFakeActorRuntime({ responses: { A: { outcome: 'silent', text: '' } } });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  const exec = execFor(host, root);
  const baseParticipants = [
    { holder: 'A', feedback: 'now' },
    { holder: 'B', feedback: 'now' },
    { holder: 'C', feedback: 'none' },
  ];
  const invalid = [
    [{ channel: 'half_heard', fragment: '半句', basis: 'A半听', recognizedFrom: 'B' }],
    [{ channel: 'told', fragment: '听说', basis: 'A被告知', recognizedFrom: 'B' }],
    [{ channel: 'inferred', fragment: '推测', basis: 'A推断', recognizedFrom: 'B' }],
    [{ channel: 'heard', fragment: '问', basis: 'A听见', recognizedFrom: 'A' }],
    [{ channel: 'heard', fragment: '问', basis: 'A听见', recognizedFrom: 'D' }],
    [{ channel: 'heard', fragment: '看不见', basis: 'A听见', recognizedFrom: 'B' }],
  ];
  for (const perceptions of invalid) {
    const participants = perceptions[0].fragment === '看不见'
      ? baseParticipants.map(row => row.holder === 'B' ? { ...row, visibleTo: ['C'] } : row)
      : baseParticipants;
    const opened = await openScene(actor, exec, participants, perceptions.map(item => ({ holder: 'A', ...item })));
    assert.equal(opened.ok, false, JSON.stringify(opened));
    assert.equal(opened.code, 'stage_perception_invalid', JSON.stringify(opened));
    assert.equal(runtime.calls.length, 0);
  }
  const badBatch = await openScene(actor, exec, baseParticipants, [
    { holder: 'A', channel: 'heard', fragment: '能听见', basis: 'A听见B', recognizedFrom: 'B' },
    { holder: 'A', channel: 'half_heard', fragment: '半句', basis: 'A半听', recognizedFrom: 'B' },
  ]);
  assert.equal(badBatch.ok, false);
  assert.equal(badBatch.code, 'stage_perception_invalid');
  assert.equal(runtime.calls.length, 0);

  const opened = await openScene(actor, exec, baseParticipants, [
    { holder: 'A', channel: 'heard', fragment: '谁在问', basis: 'A当面听见B问', recognizedFrom: 'B' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(packetOfCall(runtime, 'A').perceived, [
    { channel: 'heard', fragment: '谁在问', recognizedFrom: 'B' },
  ]);
});

test('stage recognizedFrom：next 候选实际 actor、heard/speak、saw/act、坏批次拒绝与重试', async t => {
  const { host, root } = await tempHost(t);
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
      B: { outcome: 'speak', text: 'B当面问' },
      C: { outcome: 'act', text: 'C抬手' },
    },
  });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  const exec = execFor(host, root);
  const opened = await openScene(actor, exec, [
    { holder: 'A', feedback: 'now' },
    { holder: 'B', feedback: 'now' },
    { holder: 'C', feedback: 'now' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const bCandidate = dispatched.rows.find(row => row.actor === 'B')?.candidate;
  const cCandidate = dispatched.rows.find(row => row.actor === 'C')?.candidate;
  assert.ok(bCandidate && cCandidate, JSON.stringify(dispatched));
  const selected = await actor.tool.execute({
    action: 'select', sceneId: opened.scene.sceneId,
    candidateIds: [bCandidate.candidateId, cCandidate.candidateId],
  }, exec);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const baseCalls = runtime.calls.length;
  const view = (fromCandidateId, channel, recognizedFrom, fragment = 'B当面') => ({
    fromCandidateId, toHolder: 'A', fragment, basis: 'A当场感知', channel,
    ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
  });
  const invalidBatches = [
    [view(bCandidate.candidateId, 'half_heard', 'B')],
    [view(bCandidate.candidateId, 'told', 'B')],
    [view(bCandidate.candidateId, 'inferred', 'B')],
    [view(bCandidate.candidateId, 'heard', 'C')],
    [view(bCandidate.candidateId, 'saw', 'B')],
    [view(cCandidate.candidateId, 'heard', 'C', 'C抬手')],
    [view(bCandidate.candidateId, 'heard', 'A')],
    [view(bCandidate.candidateId, 'heard', 'D')],
    [view(bCandidate.candidateId, 'heard', 'B'), view(cCandidate.candidateId, 'heard', 'C', 'C抬手')],
  ];
  for (const views of invalidBatches) {
    const next = await actor.tool.execute({ action: 'next', sceneId: opened.scene.sceneId, views }, exec);
    assert.equal(next.ok, false, JSON.stringify(next));
    assert.equal(next.code, 'stage_delivery_invalid', JSON.stringify(next));
    assert.equal(runtime.calls.length, baseCalls, '失败批次不能派发');
  }

  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [
      view(bCandidate.candidateId, 'heard', 'B'),
      view(cCandidate.candidateId, 'saw', 'C', 'C抬手'),
    ],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.beat, 2);
  assert.equal(runtime.calls.length, baseCalls + 1, '只唤醒接收者 A 一次');
  const aSecond = packetOfCall(runtime, 'A');
  assert.deepEqual(aSecond.perceived, [
    { channel: 'heard', fragment: 'B当面', recognizedFrom: 'B' },
    { channel: 'saw', fragment: 'C抬手', recognizedFrom: 'C' },
  ]);
  assert.equal(JSON.stringify(aSecond.perceived).includes('basis'), false);
  assert.equal(JSON.stringify(aSecond.perceived).includes('sourceId'), false);
  assert.equal(JSON.stringify(aSecond).includes(bCandidate.candidateId), false, '不下发候选 ID');
  for (const item of aSecond.perceived) assert.deepEqual(Object.keys(item).sort(), ['channel', 'fragment', 'recognizedFrom']);
});

test('stage recognizedFrom：next 可见方向、旧路径无字段、普通 actor 工具不增加识别', async t => {
  const { host, root } = await tempHost(t);
  // B 只对 C 可见：A 不能把 B 写成 next 的认出来源；C 可以。
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'silent', text: '' }],
      B: { outcome: 'speak', text: 'B当面问' },
      C: [{ outcome: 'silent', text: '' }],
    },
  });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  const exec = execFor(host, root);
  const opened = await openScene(actor, exec, [
    { holder: 'A', feedback: 'now' },
    { holder: 'B', feedback: 'now', visibleTo: ['C'] },
    { holder: 'C', feedback: 'none' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const bCandidate = dispatched.rows.find(row => row.actor === 'B')?.candidate;
  assert.ok(bCandidate);
  const selected = await actor.tool.execute({
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [bCandidate.candidateId],
  }, exec);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const baseCalls = runtime.calls.length;
  const bad = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: bCandidate.candidateId, toHolder: 'A', fragment: 'B当面', basis: 'A听见', channel: 'heard', recognizedFrom: 'B' }],
  }, exec);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'stage_delivery_invalid');
  assert.equal(runtime.calls.length, baseCalls);
  const good = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: bCandidate.candidateId, toHolder: 'C', fragment: 'B当面', basis: 'C听见', channel: 'heard', recognizedFrom: 'B' }],
  }, exec);
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.deepEqual(packetOfCall(runtime, 'C').perceived, [
    { channel: 'heard', fragment: 'B当面', recognizedFrom: 'B' },
  ]);

  // 普通 actor 工具不增加 recognizedFrom：schema 无字段，直接传也按旧路径省略。
  const normalRuntime = createFakeActorRuntime({
    responses: { A: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }], B: [{ outcome: 'speak', text: 'B当面问' }] },
  });
  const normalActor = actorFor(host, normalRuntime, false);
  t.after(() => normalActor.dispose());
  const normalExec = execFor(host, root);
  const normalSchema = normalActor.tool.parameters.properties.scene.properties.perceptions.items.properties;
  assert.equal(Object.hasOwn(normalSchema, 'recognizedFrom'), false);
  assert.equal(Object.hasOwn(normalActor.tool.parameters.properties.views.items.properties, 'recognizedFrom'), false);
  assert.equal(normalActor.tool.parameters.properties.scene.properties.perceptions.items.required.includes('recognizedFrom'), false);
  const normalOpen = await normalActor.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [{ holder: 'A', feedback: 'now' }, { holder: 'B', feedback: 'now' }],
      perceptions: [{ holder: 'A', channel: 'heard', fragment: 'B当面问', basis: 'A听见', recognizedFrom: 'B' }],
    },
  }, normalExec);
  assert.equal(normalOpen.ok, true, JSON.stringify(normalOpen));
  const normalDispatched = await normalActor.tool.execute({ action: 'dispatch', sceneId: normalOpen.scene.sceneId }, normalExec);
  assert.equal(normalDispatched.ok, true, JSON.stringify(normalDispatched));
  const normalPacket = packetOfCall(normalRuntime, 'A');
  assert.deepEqual(normalPacket.perceived, [{ channel: 'heard', fragment: 'B当面问' }]);
  const normalCandidate = normalDispatched.rows.find(row => row.actor === 'B')?.candidate;
  assert.ok(normalCandidate);
  await normalActor.tool.execute({ action: 'select', sceneId: normalOpen.scene.sceneId, candidateIds: [normalCandidate.candidateId] }, normalExec);
  const normalNext = await normalActor.tool.execute({
    action: 'next', sceneId: normalOpen.scene.sceneId,
    views: [{ fromCandidateId: normalCandidate.candidateId, toHolder: 'A', fragment: 'B当面', basis: 'A听见', channel: 'heard', recognizedFrom: 'B' }],
  }, normalExec);
  assert.equal(normalNext.ok, true, JSON.stringify(normalNext));
  const normalSecond = packetOfCall(normalRuntime, 'A');
  assert.deepEqual(normalSecond.perceived, [
    { channel: 'heard', fragment: 'B当面问' },
    { channel: 'heard', fragment: 'B当面' },
  ]);
});

test('stage recognizedFrom：next 空串/未传不产生字段，旧路径输出不变', async t => {
  const { host, root } = await tempHost(t);
  const runtime = createFakeActorRuntime({
    responses: { A: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }], B: { outcome: 'speak', text: 'B当面问' } },
  });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  const exec = execFor(host, root);
  const opened = await openScene(actor, exec, [
    { holder: 'A', feedback: 'now' }, { holder: 'B', feedback: 'now' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidate = dispatched.rows.find(row => row.actor === 'B')?.candidate;
  assert.ok(candidate);
  await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [candidate.candidateId] }, exec);
  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: candidate.candidateId, toHolder: 'A', fragment: 'B当面', basis: 'A听见', channel: 'heard', recognizedFrom: '' }],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  const packet = packetOfCall(runtime, 'A');
  assert.deepEqual(packet.perceived, [{ channel: 'heard', fragment: 'B当面' }]);
  assert.equal(Object.hasOwn(packet.perceived[0], 'recognizedFrom'), false);
});