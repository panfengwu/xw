import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  P01, P02, bindSingleProject, callerFor, createActorHost, createEmptyRoot,
  entriesA, expectToolArgsError, snapshot,
} from './support/bound-beat-fixture.mjs';

const stage = (s, args) => s.call('writing_actor_stage', args);
const room = {
  location: 'ROOM', viewpoint: '', perceptions: [], reach: [], unresolved: [],
  participants: [P01, P02].map(holder => ({ holder, feedback: 'now' })),
};
// 共享工具 schema 的所有可选键都有值，但未用的字符串和列表均为空。
const slots = {
  candidateIds: [], continuationId: '', opening: false, projectDir: '',
  sceneId: '', spokenCuts: [], trialTaskId: '', views: [], wake: [],
};
const bound = s => ({ action: 'open', trialTaskId: s.binding.trialTaskId, scene: room });
const padded = (sceneId, action) => ({ ...slots, action, sceneId, scene: { ...room, location: '', participants: [] } });
const fixture = t => bindSingleProject(t, {
  entries: entriesA(), responses: { [P01]: { outcome: 'speak', text: 'OK' }, [P02]: { outcome: 'silent' } },
});

test('绑定开场：完整空占位与最小参数产生相同人物材料；不重选、不落稿', async t => {
  const s = await fixture(t);
  const before = await snapshot(s.fixture.root);
  const asks = s.host.asks.length;
  const left = await stage(s, bound(s));
  const input = Object.freeze({ ...slots, ...bound(s) });
  const right = await stage(s, input);
  assert.equal(right.ok, true);
  assert.deepEqual(right.scene.trialBinding, left.scene.trialBinding);
  assert.deepEqual(right.wake, [P01, P02]);
  assert.equal(s.runtime.calls.length, 0);
  for (const { scene } of [left, right]) {
    const result = await stage(s, { action: 'dispatch', sceneId: scene.sceneId });
    assert.deepEqual(result.rows.map(row => row.status), ['candidate', 'silent']);
  }
  const prompts = s.runtime.calls.map(item => item.prompt);
  assert.equal(prompts.length, 4);
  assert.deepEqual(prompts.slice(0, 2), prompts.slice(2));
  assert.equal(s.host.asks.length, asks);
  assert.deepEqual(await snapshot(s.fixture.root), before);
});

test('绑定后续动作：空 trialTaskId 不是新身份，按 sceneId 只派一次；不放开选用、续拍和取证', async t => {
  const s = await fixture(t);
  const id = (await stage(s, bound(s))).scene.sceneId;
  const invoke = action => stage(s, padded(id, action));
  for (const action of ['dispatch', 'evidence', 'next', 'select', 'withdraw']) {
    await expectToolArgsError(() => stage(s, { ...padded(id, action), trialTaskId: s.binding.trialTaskId }), action);
  }
  assert.equal(s.runtime.calls.length, 0);
  const sent = await invoke('dispatch');
  assert.equal(sent.requestsSent, true);
  assert.deepEqual(sent.rows.map(x => x.actor), [P01, P02]);
  assert.equal((await invoke('dispatch')).code, 'stage_beat_open');
  for (const action of ['evidence', 'select', 'next']) assert.equal((await invoke(action)).ok, false);
  assert.equal((await invoke('withdraw')).ok, true);
  assert.equal((await invoke('dispatch')).ok, false);
  assert.equal(s.runtime.calls.length, 2);
});

test('绑定开场：拒绝有内容、错类型和未声明的空字段，不能夹带材料', async t => {
  const s = await fixture(t);
  const bad = extra => expectToolArgsError(() => stage(s, { ...slots, ...bound(s), ...extra }), Object.keys(extra)[0]);
  for (const key of ['candidateIds', 'spokenCuts', 'views', 'wake']) {
    for (const value of [[P01], [''], [null], '', {}, null, false]) await bad({ [key]: value });
  }
  for (const value of ['stage-1', ' ', null, [], 0]) await bad({ sceneId: value });
  for (const extra of [{ priorScene: [] }, { previewId: '' }, { versionId: '' }, { extra: [] },
    { opening: true }, { continuationId: s.version.continuationId }, { scene: { ...room, priorScene: {} } }]) await bad(extra);
  assert.equal(s.runtime.calls.length, 0);
});

test('绑定号占位只认精确空串，不能补出身份，不能把绑定号伪装成普通任务', async t => {
  const s = await fixture(t);
  for (const trialTaskId of ['', ' ', null, false, [], 0]) {
    await expectToolArgsError(() => stage(s, { ...slots, action: 'open', scene: room, trialTaskId }));
  }
  const guarded = await stage(s, { ...slots, action: 'open', scene: room, continuationId: s.binding.trialTaskId });
  assert.equal(guarded.code, 'stage_trial_bind_actor_unavailable');
  assert.equal(s.runtime.calls.length, 0);
});

test('旧试读任务允许空绑定占位，普通模式仍不接收 trialTaskId', async t => {
  const s = await fixture(t);
  const legacy = await stage(s, { ...slots, action: 'open', continuationId: s.version.continuationId, scene: room });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.scene.continuationId, s.version.continuationId);
  assert.equal(legacy.scene.trialBinding, undefined);
  const root = await createEmptyRoot(t);
  const normal = createActorHost(t, root, { mode: 'normal' });
  const caller = callerFor(normal.host, root);
  await expectToolArgsError(() => stage(caller, { action: 'open', trialTaskId: '', opening: true, scene: room }));
  assert.equal(normal.runtime.calls.length, 0);
});
