/**
 * 0.2.30：silent privateNote 精确空串等同未提供；不把沉默变成可选择/可转送候选。
 * 只使用编号临时夹具与确定性演员替身，不调用模型、不访问真实会话或作品。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { validateActorOutput } from '../dist/domain/actor-stage.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

async function tempHost(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-silent-note-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  return { host, root };
}

function actorFor(host, runtime) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 1000,
    maxBeats: 3,
    stageTrialOnly: true,
    createRuntime: () => runtime,
  });
}

function execFor(host, root) {
  return host.exec({ id: 'silent-note-session', session: { id: 'silent-note-session', header: { cwd: root } } });
}

test('validateActorOutput：silent privateNote 精确空串省略；非空/非法形状原校验不变', () => {
  const realShape = validateActorOutput({ outcome: 'silent', privateNote: '', text: '' });
  assert.deepEqual(realShape, { ok: true, outcome: 'silent', text: '' });
  assert.equal(Object.hasOwn(realShape, 'privateNote'), false, '成功结果不保留空备注');

  const omitted = validateActorOutput({ outcome: 'silent', text: '' });
  assert.deepEqual(omitted, { ok: true, outcome: 'silent', text: '' });
  const short = validateActorOutput({ outcome: 'silent', privateNote: '她不想接话', text: '' });
  assert.deepEqual(short, { ok: true, outcome: 'silent', text: '', privateNote: '她不想接话' });
  const boundary = validateActorOutput({ outcome: 'silent', privateNote: '字'.repeat(400), text: '' });
  assert.equal(boundary.ok, true, '原 400 字符上限不放开也不收紧');

  const negatives = [
    { outcome: 'silent', privateNote: '   ', text: '' },
    { outcome: 'silent', privateNote: '字'.repeat(401), text: '' },
    { outcome: 'silent', privateNote: '好\u0001', text: '' },
    { outcome: 'silent', privateNote: 42, text: '' },
    { outcome: 'silent', privateNote: null, text: '' },
    { outcome: 'silent', privateNote: [], text: '' },
    { outcome: 'silent', privateNote: '短句', text: '带台词' },
    { outcome: 'silent', privateNote: '短句', text: '   ' },
    { outcome: 'silent', privateNote: '短句', text: null },
    { outcome: 'shout', privateNote: '', text: '' },
  ];
  for (const value of negatives) {
    const checked = validateActorOutput(value);
    assert.equal(checked.ok, false, JSON.stringify(value));
    assert.equal(checked.code, 'actor_output_invalid');
  }

  const speak = validateActorOutput({ outcome: 'speak', text: '一句', privateNote: '' });
  assert.deepEqual(speak, { ok: true, outcome: 'speak', text: '一句' });
});

test('桌面工具：dispatch 与 next 收到 silent 真实形状后都返回主动沉默，不成为候选', async t => {
  const { host, root } = await tempHost(t);
  const exec = execFor(host, root);

  // dispatch：真实 {outcome:'silent', privateNote:'', text:''} 必须不是失败。
  const dispatchRuntime = createFakeActorRuntime({
    responses: { A: { outcome: 'silent', privateNote: '', text: '' } },
  });
  const dispatchActor = actorFor(host, dispatchRuntime);
  t.after(() => dispatchActor.dispose());
  const opened = await dispatchActor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: 'A', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchActor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const dispatchRow = dispatched.rows.find(row => row.actor === 'A');
  assert.equal(dispatchRow?.status, 'silent', JSON.stringify(dispatched));
  assert.equal(dispatchRow?.candidate, undefined, '失败或沉默不能变成候选');
  assert.equal(dispatchRow?.code, undefined);
  assert.equal(Object.hasOwn(dispatchRow ?? {}, 'privateNote'), false);
  assert.equal(dispatchRuntime.calls.length, 1);

  // next：首拍候选后，第二拍真实 silent 空备注仍是主动沉默，不是候选。
  const nextRuntime = createFakeActorRuntime({
    responses: {
      A: [
        { outcome: 'speak', text: 'A一句' },
        { outcome: 'silent', privateNote: '', text: '' },
      ],
    },
  });
  const nextActor = actorFor(host, nextRuntime);
  t.after(() => nextActor.dispose());
  const openedNext = await nextActor.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [{ holder: 'A', feedback: 'now' }, { holder: 'B', feedback: 'none' }],
    },
  }, exec);
  assert.equal(openedNext.ok, true, JSON.stringify(openedNext));
  const first = await nextActor.tool.execute({ action: 'dispatch', sceneId: openedNext.scene.sceneId }, exec);
  assert.equal(first.ok, true, JSON.stringify(first));
  const candidate = first.rows.find(row => row.actor === 'A')?.candidate;
  assert.ok(candidate);
  const selected = await nextActor.tool.execute({
    action: 'select', sceneId: openedNext.scene.sceneId, candidateIds: [candidate.candidateId],
  }, exec);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const next = await nextActor.tool.execute({
    action: 'next', sceneId: openedNext.scene.sceneId,
    views: [{ fromCandidateId: candidate.candidateId, toHolder: 'B', fragment: 'A一句', basis: 'B听见', channel: 'heard' }],
    wake: ['A'],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  const nextRow = next.rows.find(row => row.actor === 'A');
  assert.equal(nextRow?.status, 'silent', JSON.stringify(next));
  assert.equal(nextRow?.candidate, undefined, '沉默不成为下一拍候选');
  assert.equal(nextRow?.code, undefined);
  assert.equal(nextRuntime.calls.length, 2);
  assert.equal(next.beat, 2);
});
