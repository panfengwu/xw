/**
 * F5 可见范围归一：visibleTo 只去掉本人的冗余自指，不扩大别人的可见范围。
 * 编号夹具 A/B/C；不写小说正文，不调用模型。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { advanceStageScene, openStageScene } from '../dist/domain/actor-stage.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const now = '2026-01-01T00:00:00.000Z';
const domainIdentity = {
  sessionId: 'session-domain',
  workspaceKey: 'C:/work/visibleto',
  registered: false,
  opening: true,
  sceneId: 'scene-domain-visibleto',
};

function domainOpen(participants) {
  return openStageScene(domainIdentity, { location: '编号场地', participants }, now);
}

function toolFor(host, runtime) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 2,
    timeoutMs: 200,
    maxBeats: 1,
    createRuntime: () => runtime,
  });
}

test('领域：三人互相全写含本人时，只去掉各自的自指，其他名单原样保留', () => {
  const raw = [
    { holder: 'A', feedback: 'now', visibleTo: ['A', 'B', 'C'] },
    { holder: 'B', feedback: 'now', visibleTo: ['B', 'A', 'C'] },
    { holder: 'C', feedback: 'later', visibleTo: ['C', 'A', 'B'] },
  ];
  const original = raw.map(item => [...item.visibleTo]);
  const originalReferences = raw.map(item => item.visibleTo);
  const opened = domainOpen(raw);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.scene.participants.map(item => item.visibleTo), [
    ['B', 'C'],
    ['A', 'C'],
    ['A', 'B'],
  ]);
  assert.deepEqual(raw.map(item => item.visibleTo), original, '调用方数组不被改写');
  raw.forEach((item, index) => assert.equal(item.visibleTo, originalReferences[index], '原数组引用保留'));
  assert.deepEqual(opened.scene.participants.map(item => item.feedback), ['now', 'now', 'later']);
});

test('领域：本人单独写=[本人] 归为显式 []；原 [] 仍无人可见；省略仍为 undefined', () => {
  const opened = domainOpen([
    { holder: 'A', feedback: 'now', visibleTo: ['A'] },
    { holder: 'B', feedback: 'now', visibleTo: [] },
    { holder: 'C', feedback: 'later' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.scene.participants[0].visibleTo, []);
  assert.deepEqual(opened.scene.participants[1].visibleTo, []);
  assert.equal(opened.scene.participants[2].visibleTo, undefined);
});

test('领域：[本人, B] 只留下 B，不补其他人；不同自指不扩张可见范围', () => {
  const opened = domainOpen([
    { holder: 'A', feedback: 'now', visibleTo: ['A', 'B'] },
    { holder: 'B', feedback: 'now', visibleTo: ['B'] },
    { holder: 'C', feedback: 'later' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.scene.participants[0].visibleTo, ['B']);
  assert.deepEqual(opened.scene.participants[1].visibleTo, []);
});

test('领域：名单外、重复、自指重复、坏格式、超长仍在归一前拒绝', () => {
  const cases = [
    [[{ holder: 'A', feedback: 'now', visibleTo: ['A', 'D'] }], /不在场/u],
    [[{ holder: 'A', feedback: 'now', visibleTo: ['A', 'B', 'B'] }], /去重/u],
    [[{ holder: 'A', feedback: 'now', visibleTo: ['A', 'A'] }], /去重/u],
    [[{ holder: 'A', feedback: 'now', visibleTo: 'B' }], /去重/u],
    [[{ holder: 'A', feedback: 'now', visibleTo: [''] }], /去重/u],
    [[{ holder: 'A', feedback: 'now', visibleTo: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] }], /去重/u],
  ];
  for (const [participants, pattern] of cases) {
    const opened = domainOpen(participants);
    assert.equal(opened.ok, false, JSON.stringify(participants));
    assert.equal(opened.code, 'stage_scene_invalid');
    assert.match(opened.message, pattern);
  }
});

test('真实桌面工具入口：三人全写含本人时 open 成功，归一后的 visibleTo 可见，且保留三人', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-visibleto-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const exec = host.exec({ id: 'session-tool-visibleto', session: { id: 'session-tool-visibleto', header: { cwd: root } } });
  const runtime = createFakeActorRuntime();
  const actor = toolFor(host, runtime);
  t.after(() => actor.dispose());

  const scene = {
    location: '编号场地',
    participants: [
      { holder: 'A', feedback: 'now', position: '站在左边', visibleTo: ['A', 'B', 'C'] },
      { holder: 'B', feedback: 'now', visibleTo: ['B', 'A', 'C'] },
      { holder: 'C', feedback: 'later', visibleTo: ['C', 'A', 'B'] },
    ],
  };
  const original = scene.participants.map(item => [...item.visibleTo]);
  const opened = await actor.tool.execute({ action: 'open', opening: true, scene }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.scene.participants.map(item => item.visibleTo), [
    ['B', 'C'],
    ['A', 'C'],
    ['A', 'B'],
  ]);
  assert.equal(opened.scene.participants.length, 3, '没有因为人数删掉任何人物');
  assert.deepEqual(opened.wake, ['A', 'B']);
  assert.deepEqual(opened.limits, { maxConcurrent: 2, maxBeats: 1 });
  assert.deepEqual(scene.participants.map(item => item.visibleTo), original, '工具不原地改写调用方数组');
  assert.equal(runtime.calls.length, 0, 'open 不派发');
  const rendered = actor.tool.output.render({}, opened).map(item => item.text).join('\n');
  assert.match(rendered, /每拍最多唤醒 2 人/u);
  assert.match(rendered, /最多 1 拍/u);
  assert.match(rendered, /不会悄悄删人/u);
  const visibleDescription = actor.tool.parameters.properties.scene.properties.participants.items.properties.visibleTo.description;
  assert.match(visibleDescription, /其他/u);
  assert.match(visibleDescription, /察觉/u);
  assert.match(visibleDescription, /本人/u);
  assert.match(actor.tool.description, /limits\.maxConcurrent/u);
});

test('真实桌面工具入口：open 阶段仍拒绝名单外/重复/坏格式，零派发', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-visibleto-bad-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const exec = host.exec({ id: 'session-tool-bad', session: { id: 'session-tool-bad', header: { cwd: root } } });
  const runtime = createFakeActorRuntime();
  const actor = toolFor(host, runtime);
  t.after(() => actor.dispose());

  const badScenes = [
    { participants: [{ holder: 'A', feedback: 'now', visibleTo: ['A', 'B', 'C', 'D'] }] },
    { participants: [{ holder: 'A', feedback: 'now', visibleTo: ['A', 'B', 'B'] }] },
  ];
  for (const scene of badScenes) {
    const opened = await actor.tool.execute({ action: 'open', opening: true, scene: { location: '编号场地', ...scene } }, exec);
    assert.equal(opened.ok, false, JSON.stringify(opened));
    assert.equal(opened.code, 'stage_scene_invalid');
  }
  await assert.rejects(async () => {
    await actor.tool.execute({
      action: 'open', opening: true,
      scene: { location: '编号场地', participants: [{ holder: 'A', feedback: 'now', visibleTo: 'B' }] },
    }, exec);
  }, /visibleTo/u);
  assert.equal(runtime.calls.length, 0);
});

test('真实桌面工具入口：配置上限 2 时 open 报实际上限，三人都保留；dispatch 超限明确拒绝且不偷删', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-visibleto-limit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const exec = host.exec({ id: 'session-tool-limit', session: { id: 'session-tool-limit', header: { cwd: root } } });
  const runtime = createFakeActorRuntime();
  const actor = toolFor(host, runtime);
  t.after(() => actor.dispose());
  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '编号场地',
      participants: [
        { holder: 'A', feedback: 'now', visibleTo: ['A', 'B', 'C'] },
        { holder: 'B', feedback: 'now', visibleTo: ['B', 'A', 'C'] },
        { holder: 'C', feedback: 'now', visibleTo: ['C', 'A', 'B'] },
      ],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.limits, { maxConcurrent: 2, maxBeats: 1 });
  assert.deepEqual(opened.wake, ['A', 'B', 'C']);
  assert.equal(opened.scene.participants.length, 3);
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, false, JSON.stringify(dispatched));
  assert.equal(dispatched.code, 'stage_concurrency_limit');
  assert.match(dispatched.message, /并发上限 2/u);
  assert.equal(runtime.calls.length, 0, '超限没有偷偷派发或删人');
});

test('领域：下一拍唤醒上限使用传入的实际配置，不是写死三人', () => {
  const opened = domainOpen([
    { holder: 'A', feedback: 'now' },
    { holder: 'B', feedback: 'now' },
    { holder: 'C', feedback: 'now' },
  ]);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const over = advanceStageScene(opened.scene, [], ['A', 'B', 'C'], now, 2);
  assert.equal(over.ok, false);
  assert.equal(over.code, 'stage_wake_limit');
  assert.match(over.message, /最多唤醒 2 人/u);
  const within = advanceStageScene(opened.scene, [], ['A', 'B'], now, 3);
  assert.equal(within.ok, true, JSON.stringify(within));
});