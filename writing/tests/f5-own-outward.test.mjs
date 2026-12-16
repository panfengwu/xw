/**
 * F5 同场后续：已用于转送的本人 speak/act 原文回到本人材料包。
 * 编号夹具 A/B/C；不写小说正文，不调用模型。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ActorStage } from '../dist/index.js';
import { advanceStageScene, openStageScene } from '../dist/domain/actor-stage.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const now = '2026-01-01T00:00:00.000Z';
const identity = {
  sessionId: 'session-own-outward',
  workspaceKey: 'C:/work/own-outward',
  registered: false,
  opening: true,
};
const domainIdentity = { ...identity, sceneId: 'scene-own-outward' };
const scene = {
  location: '编号场地',
  participants: [{ holder: 'A', feedback: 'now' }, { holder: 'B', feedback: 'now' }],
};

function makeStage(runtime, overrides = {}) {
  let count = 0;
  return new ActorStage({
    runtime,
    materials: createFakeMaterials({}),
    now: () => now,
    nextSceneId: () => `stage-${String(++count)}`,
    timeoutMs: 50,
    maxBeats: 3,
    ...overrides,
  });
}

function candidateOf(dispatched, actor) {
  const row = dispatched.rows.find(item => item.actor === actor);
  assert.equal(row?.candidate !== undefined, true, JSON.stringify(dispatched));
  return row.candidate;
}

test('领域：跨拍追加本人外显言行，只保留本人、按顺序；不混入他人', () => {
  const opened = openStageScene(domainIdentity, { ...scene, participants: [...scene.participants] }, now);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const first = advanceStageScene(opened.scene, [], ['A'], now, 3, [
    { holder: 'A', kind: 'speak', text: 'A-ONE' },
    { holder: 'B', kind: 'speak', text: 'B-ONE' },
  ]);
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = advanceStageScene(first.scene, [], ['A'], now, 3, [
    { holder: 'A', kind: 'act', text: 'A-TWO' },
  ]);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second.scene.ownOutward, [
    { holder: 'A', kind: 'speak', text: 'A-ONE' },
    { holder: 'B', kind: 'speak', text: 'B-ONE' },
    { holder: 'A', kind: 'act', text: 'A-TWO' },
  ]);
  const packet = buildActorPacket({
    actor: 'A',
    location: '编号场地',
    present: ['B'],
    ownOutward: second.scene.ownOutward,
  }).packet;
  assert.deepEqual(packet.ownOutward?.items, [
    { kind: 'said', text: 'A-ONE' },
    { kind: 'did', text: 'A-TWO' },
  ]);
  assert.equal(JSON.stringify(packet.ownOutward).includes('B-ONE'), false, '只给本人，不广播别人的话');
  assert.equal(JSON.stringify(packet.ownOutward).includes('candidate'), false);
  assert.match(packet.ownOutward?.note ?? '', /不是听见别人/u);
});

test('真实桌面工具入口：两人互送半句后，第二拍各自收到自己的原话/动作，听者仍只得半句', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-own-outward-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const exec = host.exec({ id: 'session-own-outward', session: { id: 'session-own-outward', header: { cwd: root } } });
  const runtime = createFakeActorRuntime({
    responses: {
      A: [
        { outcome: 'speak', text: 'A-LINE-FIRST' },
        { outcome: 'silent', text: '' },
      ],
      B: [
        { outcome: 'act', text: 'B-ACT-FIRST' },
        { outcome: 'silent', text: '' },
      ],
    },
  });
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 200,
    maxBeats: 3,
    createRuntime: () => runtime,
  });
  t.after(() => actor.dispose());

  const opened = await actor.tool.execute({ action: 'open', opening: true, scene }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(Object.hasOwn(packetOf(runtime.calls[0]), 'ownOutward'), false, '首拍不凭空多字段');
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  const selected = await actor.tool.execute({
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [a.candidateId, b.candidateId],
  }, exec);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [
      { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-LINE', basis: 'B 在场听见', channel: 'heard' },
      { fromCandidateId: b.candidateId, toHolder: 'A', fragment: 'B-ACT', basis: 'A 在场看见', channel: 'saw' },
    ],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(runtime.calls.length, 4, '第二拍只唤醒 A/B 各一次');

  const aPacket = packetOf(runtime.calls.find((call, index) => index >= 2 && call.actor === 'A'));
  const bPacket = packetOf(runtime.calls.find((call, index) => index >= 2 && call.actor === 'B'));
  assert.deepEqual(aPacket.ownOutward?.items, [{ kind: 'said', text: 'A-LINE-FIRST' }]);
  assert.deepEqual(bPacket.ownOutward?.items, [{ kind: 'did', text: 'B-ACT-FIRST' }]);
  assert.deepEqual(aPacket.perceived, [{ channel: 'saw', fragment: 'B-ACT' }]);
  assert.deepEqual(bPacket.perceived, [{ channel: 'heard', fragment: 'A-LINE' }]);
  assert.equal(aPacket.ownOutward.items.some(item => item.text.includes('B-ACT')), false, '本人条目不含对方原话');
  assert.equal(bPacket.ownOutward.items.some(item => item.text.includes('A-LINE')), false);
  assert.equal(JSON.stringify(aPacket.ownOutward).includes(b.candidateId), false, '不带内部候选 ID');
  assert.equal(JSON.stringify(aPacket.ownOutward).includes('privateNote'), false);
  assert.match(aPacket.ownOutward.note, /不是听见别人/u);
  assert.match(aPacket.ownOutward.note, /正文已采用/u);
  const rendered = actor.tool.output.render({}, opened).map(item => item.text).join('\\n');
  assert.match(rendered, /跨会话续写提醒/u);
  assert.match(rendered, /position/u);
  assert.match(actor.tool.description, /答过的旧话/u);
});

test('已选未用、propose 不进本人外显；多接收人不重复', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'speak', text: 'A-ONLY' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'propose', text: 'B-PROPOSE' }, { outcome: 'silent', text: '' }],
      C: [{ outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, {
    location: '编号场地',
    participants: [{ holder: 'A', feedback: 'now' }, { holder: 'B', feedback: 'now' }, { holder: 'C', feedback: 'later' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  const selected = await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const next = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-ONLY', basis: 'B 在场听见', channel: 'heard' },
    { fromCandidateId: a.candidateId, toHolder: 'C', fragment: 'A-ONLY', basis: 'C 在场听见', channel: 'heard' },
    { fromCandidateId: b.candidateId, toHolder: 'A', fragment: 'B-PROPOSE', basis: 'A 在场听见', channel: 'heard' },
  ], ['A', 'B', 'C']);
  assert.equal(next.ok, true, JSON.stringify(next));
  const calls = runtime.calls.slice(2);
  const aPacket = packetOf(calls.find(call => call.actor === 'A'));
  const bPacket = packetOf(calls.find(call => call.actor === 'B'));
  const cPacket = packetOf(calls.find(call => call.actor === 'C'));
  assert.deepEqual(aPacket.ownOutward?.items, [{ kind: 'said', text: 'A-ONLY' }], '多接收人也只一条');
  assert.equal(Object.hasOwn(bPacket, 'ownOutward'), false, '已选并用于转送的 propose 也不进本人外显');
  assert.deepEqual(aPacket.perceived.find(item => item.fragment === 'B-PROPOSE')?.channel, 'heard');
  assert.equal(Object.hasOwn(cPacket, 'ownOutward'), false);
  assert.equal(JSON.stringify(bPacket).includes('A-ONLY'), true, 'B 仍能收到授权片段');
});

test('未选、失败和撤换都不串：失败 next 之后成功的第二拍只带本次有效转送', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'speak', text: 'A-ONE' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'speak', text: 'B-ONE' }, { outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, scene);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  const failed = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: '不在原话里的片段', basis: 'B 在场', channel: 'heard' },
  ], ['A']);
  assert.equal(failed.ok, false);
  const retry = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-ONE', basis: 'B 在场', channel: 'heard' },
  ], ['A']);
  assert.equal(retry.ok, true, JSON.stringify(retry));
  const aPacket = packetOf(runtime.calls.at(-1));
  assert.deepEqual(aPacket.ownOutward?.items, [{ kind: 'said', text: 'A-ONE' }], '失败尝试没有留下重复条目');
  const before = runtime.calls.length;
  await stage.withdraw(identity.sessionId, opened.scene.sceneId);
  const afterWithdraw = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-ONE', basis: 'B 在场', channel: 'heard' },
  ], ['A']);
  assert.equal(afterWithdraw.ok, false);
  assert.equal(runtime.calls.length, before, '撤换后没有再派发或串材料');
});

test('只选未用：没有被任何有效 views 使用的本人候选，不回送外显言行', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'speak', text: 'A-USED' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'speak', text: 'B-UNUSED' }, { outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, scene);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  const next = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-USED', basis: 'B 在场听见', channel: 'heard' },
  ], ['B']);
  assert.equal(next.ok, true, JSON.stringify(next));
  const bPacket = packetOf(runtime.calls.at(-1));
  assert.equal(Object.hasOwn(bPacket, 'ownOutward'), false, 'B 的候选只选未用，不能回送自己的话');
  assert.equal(JSON.stringify(bPacket).includes('B-UNUSED'), false);
});
test('失败下一步整体回滚：保留上一拍/选用/拍号/原感知，dispatch 不能代发，另一条转送可重试', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'speak', text: 'AA-FAILED' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'speak', text: 'BB-OTHER' }, { outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime, { maxBeats: 2 });
  const opened = stage.open(identity, scene);
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  const originalPreflight = runtime.preflight.bind(runtime);
  runtime.preflight = async () => ({ ok: false, code: 'actor_isolation_unavailable', message: '测试：预检失败' });
  const failed = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'AA-FAILED', basis: 'B 在场', channel: 'heard' },
  ], ['A']);
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'actor_isolation_unavailable');
  assert.equal(runtime.calls.length, 2, '预检失败零派发');
  runtime.preflight = originalPreflight;
  const before = runtime.calls.length;
  const dispatchAfterFailure = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatchAfterFailure.ok, false, '失败拍不能由普通 dispatch 代发');
  assert.equal(dispatchAfterFailure.code, 'stage_beat_open');
  assert.equal(runtime.calls.length, before);
  const retry = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: b.candidateId, toHolder: 'A', fragment: 'BB-OTHER', basis: 'A 在场', channel: 'heard' },
  ], ['A', 'B']);
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(retry.beat, 2, '失败推进没有占掉第二拍');
  const second = runtime.calls.slice(before);
  assert.equal(second.length, 2);
  const aPacket = packetOf(second.find(call => call.actor === 'A'));
  const bPacket = packetOf(second.find(call => call.actor === 'B'));
  assert.equal(JSON.stringify(aPacket).includes('AA-FAILED'), false, '失败拍 AA 的话不能进入 A 的材料');
  assert.equal(JSON.stringify(bPacket).includes('AA-FAILED'), false, '失败拍 AA 的话不能进入 B 的感知');
  assert.deepEqual(aPacket.perceived, [{ channel: 'heard', fragment: 'BB-OTHER' }]);
  assert.deepEqual(bPacket.ownOutward?.items, [{ kind: 'said', text: 'BB-OTHER' }]);
  assert.equal(Object.hasOwn(aPacket, 'ownOutward'), false, 'AA 未被重试使用，不回送');
});

test('并发 next：忙时拒绝，不会回滚或覆盖先成功的推进', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      A: [{ outcome: 'speak', text: 'A-CONCURRENT' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'speak', text: 'B-CONCURRENT' }, { outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime, { maxBeats: 2 });
  const opened = stage.open(identity, scene);
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  const originalPreflight = runtime.preflight.bind(runtime);
  let releasePreflight;
  runtime.preflight = async () => {
    await new Promise(resolve => { releasePreflight = resolve; });
    return originalPreflight();
  };
  const first = stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-CONCURRENT', basis: 'B 在场', channel: 'heard' },
  ], ['A', 'B']);
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: b.candidateId, toHolder: 'A', fragment: 'B-CONCURRENT', basis: 'A 在场', channel: 'heard' },
  ], ['B']);
  assert.equal(second.ok, false);
  assert.equal(second.code, 'stage_dispatch_busy');
  assert.equal(typeof releasePreflight, 'function');
  releasePreflight();
  const firstResult = await first;
  assert.equal(firstResult.ok, true, JSON.stringify(firstResult));
  assert.equal(firstResult.beat, 2);
  assert.equal(runtime.calls.length, 4, '并发失败那次没有派发，也没有回滚成功推进');
});

test('next 已发出请求后复核失败：整场作废，不能恢复旧拍或旧感知', async () => {
  let failVerify = false;
  const runtime = createFakeActorRuntime({
    delay: 30,
    responses: {
      A: [{ outcome: 'speak', text: 'A-SENT' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'speak', text: 'B-SENT' }, { outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime, {
    maxBeats: 2,
    verifyScene: async () => failVerify
      ? { ok: false, code: 'stage_contact_invalid', message: '测试：发出后复核失败' }
      : { ok: true },
  });
  const opened = stage.open(identity, scene);
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  setTimeout(() => { failVerify = true; }, 5);
  const failed = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-SENT', basis: 'B 在场', channel: 'heard' },
  ], ['A']);
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'stage_contact_invalid');
  assert.match(failed.message, /作废/u);
  const calls = runtime.calls.length;
  const after = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(after.ok, false);
  assert.equal(after.code, 'stage_scene_withdrawn', '已发出的失败拍不能被普通 dispatch 恢复');
  assert.equal(runtime.calls.length, calls, '作废后不再派发');
});

test('next 等待回包时撤换：迟到回执不能复活旧拍或旧感知', async () => {
  const runtime = createFakeActorRuntime({
    delay: 30,
    responses: {
      A: [{ outcome: 'speak', text: 'A-LATE' }, { outcome: 'silent', text: '' }],
      B: [{ outcome: 'speak', text: 'B-LATE' }, { outcome: 'silent', text: '' }],
    },
  });
  const stage = makeStage(runtime, { maxBeats: 2 });
  const opened = stage.open(identity, scene);
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const a = candidateOf(dispatched, 'A');
  const b = candidateOf(dispatched, 'B');
  await stage.select(identity.sessionId, opened.scene.sceneId, [a.candidateId, b.candidateId]);
  const pending = stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A-LATE', basis: 'B 在场', channel: 'heard' },
  ], ['A']);
  setTimeout(() => { void stage.withdraw(identity.sessionId, opened.scene.sceneId); }, 5);
  const late = await pending;
  assert.equal(late.ok, false);
  const calls = runtime.calls.length;
  const after = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(after.ok, false);
  assert.equal(after.code, 'stage_scene_withdrawn');
  assert.equal(runtime.calls.length, calls, '撤换后迟到回执没有重新派发');
});