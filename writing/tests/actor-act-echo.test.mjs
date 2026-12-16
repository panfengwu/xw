/**
 * 0.2.34：显式试读里，纯动作回包把同一动作同时写入 text/actionText 的兼容。
 * 只用编号临时夹具与确定性替身，不冒充真实模型。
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
  const root = await mkdtemp(join(tmpdir(), 'dsh-actor-act-echo-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  return { root, host };
}

function actorFor(host, runtime, stageTrialOnly) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 1000,
    maxBeats: 3,
    createRuntime: () => runtime,
    ...(stageTrialOnly === true ? { stageTrialOnly: true } : {}),
  });
}

function execFor(host, root, sessionId) {
  return host.exec({ id: sessionId, session: { id: sessionId, header: { cwd: root } } });
}

async function openAndDispatch(actor, exec) {
  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: 'A', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  return { opened, dispatched };
}

async function dispatchRow(t, raw, stageTrialOnly, sessionId) {
  const { root, host } = await tempHost(t);
  const runtime = createFakeActorRuntime({ responses: { A: raw } });
  const actor = actorFor(host, runtime, stageTrialOnly);
  t.after(() => actor.dispose());
  const { dispatched } = await openAndDispatch(actor, execFor(host, root, sessionId));
  const row = dispatched.rows.find(item => item.actor === 'A');
  assert.ok(row, '缺少 A 的派发行');
  return row;
}

test('0.2.34 显式试读纯动作 act 回包 text=actionText：首拍和 next 都可作为单动作，saw 转送且本人只有一项 did', async t => {
  const { root, host } = await tempHost(t);
  const rawA = { outcome: 'act', text: 'A17', actionText: 'A17', privateNote: '' };
  const rawB = { outcome: 'act', text: 'B17', actionText: 'B17', privateNote: '' };
  const originalA = { ...rawA };
  const originalB = { ...rawB };
  const silent = { outcome: 'silent', text: '' };
  const runtime = createFakeActorRuntime({
    responses: {
      A: [rawA, silent, silent],
      B: [rawB, silent],
    },
  });
  const actor = actorFor(host, runtime, true);
  t.after(() => actor.dispose());
  const exec = execFor(host, root, 'act-echo-session');
  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [{ holder: 'A', feedback: 'now' }, { holder: 'B', feedback: 'later' }],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const a = dispatched.rows.find(row => row.actor === 'A')?.candidate;
  assert.ok(a);
  assert.equal(a.outcome, 'act', '仍是一份 act 候选');
  assert.equal(a.text, 'A17');
  assert.equal(Object.hasOwn(a, 'actionText'), false, '兼容后不再夹带副动作');
  assert.equal(Object.hasOwn(a, 'privateNote'), false, '空私念不保留');
  assert.equal(dispatched.rows.filter(row => row.status === 'candidate').length, 1);
  assert.deepEqual(rawA, originalA, '原始回包不被改写');

  await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [a.candidateId] }, exec);
  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: a.candidateId, toHolder: 'B', fragment: 'A17', basis: 'B看见', channel: 'saw' }],
    wake: ['A', 'B'],
  }, exec);
  assert.equal(next.ok, true, JSON.stringify(next));
  const b = next.rows.find(row => row.actor === 'B')?.candidate;
  assert.ok(b, 'next 收到的同形状纯动作回包应成为候选');
  assert.equal(b.outcome, 'act');
  assert.equal(b.text, 'B17');
  assert.equal(Object.hasOwn(b, 'actionText'), false);
  assert.equal(Object.hasOwn(b, 'privateNote'), false);
  assert.equal(next.rows.filter(row => row.status === 'candidate').length, 1);
  assert.deepEqual(rawB, originalB, 'next 原始回包不被改写');
  const aPacket = packetOf(runtime.calls.filter(call => call.actor === 'A').at(-1));
  assert.deepEqual(aPacket.ownOutward?.items, [{ kind: 'did', text: 'A17' }], '本人后续只有一项 did');
  assert.equal(aPacket.ownOutward.items.some(item => item.kind === 'said'), false);

  await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [b.candidateId] }, exec);
  const finalNext = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: b.candidateId, toHolder: 'A', fragment: 'B17', basis: 'A看见', channel: 'saw' }],
    wake: ['A', 'B'],
  }, exec);
  assert.equal(finalNext.ok, true, JSON.stringify(finalNext));
  const aFinal = packetOf(runtime.calls.filter(call => call.actor === 'A').at(-1));
  const bFinal = packetOf(runtime.calls.filter(call => call.actor === 'B').at(-1));
  assert.deepEqual(aFinal.ownOutward?.items, [{ kind: 'did', text: 'A17' }], '本人看到别人动作后仍只有自己一项 did');
  assert.deepEqual(aFinal.perceived, [{ channel: 'saw', fragment: 'B17' }], '动作只按看见转送');
  assert.deepEqual(bFinal.ownOutward?.items, [{ kind: 'did', text: 'B17' }], 'B 后续也只有一项 did');
});

test('0.2.34 兼容边界：不同文本/空白/类型/空白串/控制/超长/静默/提案/普通模式仍严格，正常说做不变', async t => {
  const cases = [
    ['不同字', { outcome: 'act', text: 'A17', actionText: 'B17', privateNote: '' }],
    ['首尾空白不同', { outcome: 'act', text: 'A17', actionText: 'A17 ', privateNote: '' }],
    ['动作非字符串', { outcome: 'act', text: 'A17', actionText: 17, privateNote: '' }],
    ['纯空白相同', { outcome: 'act', text: '   ', actionText: '   ', privateNote: '' }],
    ['控制字符相同', { outcome: 'act', text: 'A\u000117', actionText: 'A\u000117', privateNote: '' }],
    ['超长相同', { outcome: 'act', text: 'A'.repeat(601), actionText: 'A'.repeat(601), privateNote: '' }],
    ['静默夹动作', { outcome: 'silent', text: '', actionText: 'A17', privateNote: '' }],
    ['提案同字', { outcome: 'propose', text: 'A17', actionText: 'A17', privateNote: '' }],
  ];
  let index = 0;
  for (const [label, raw] of cases) {
    const row = await dispatchRow(t, raw, true, `shape-${String(++index)}`);
    assert.equal(row.status, 'failed', label);
    assert.equal(row.code, 'actor_output_invalid', label);
  }
  const silent = await dispatchRow(t, { outcome: 'silent', text: '', actionText: '', privateNote: '' }, true, 'shape-silent');
  assert.equal(silent.status, 'silent', '静默空动作仍可按原规则沉默');
  const normal = await dispatchRow(t, { outcome: 'act', text: 'A17', actionText: 'A17', privateNote: '' }, false, 'shape-normal');
  assert.equal(normal.status, 'failed', '普通模式不启用该兼容');
  assert.equal(normal.code, 'actor_output_invalid');
  const speak = await dispatchRow(t, { outcome: 'speak', text: 'A17', actionText: '抬手', privateNote: '' }, true, 'shape-speak');
  assert.equal(speak.status, 'candidate', '正常同刻说做不动');
  assert.equal(speak.candidate.outcome, 'speak');
  assert.equal(speak.candidate.text, 'A17');
  assert.equal(speak.candidate.actionText, '抬手');
});
