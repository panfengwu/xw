/**
 * F8 验收与可观测：逐人最终消息、工具面与状态；旧独写和新演员参与同题同接点分开启用。
 *
 * 证据只证明夹具里的请求边界与正式状态没有互相污染；真实演员回包与文学效果另行待验。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ActorStage } from '../dist/application/actor-stage.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture, listRel, readRel } from './support/fixtures.mjs';

const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const identity = {
  sessionId: 'session-writer-1', workspaceKey: 'C:/work/book-a', registered: false, opening: true,
};
const scene = {
  location: '渡口',
  participants: [
    { holder: '冯老六', feedback: 'now' },
    { holder: '阿满', feedback: 'now' },
    { holder: '青舟', feedback: 'later' },
  ],
};

const materials = createFakeMaterials({
  冯老六: { knowledge: [{ text: 'MARKER-冯-自己记得挑过两趟水。', acquisition: 'witnessed' }] },
  阿满: { knowledge: [{ text: 'MARKER-满-听说封渡了。', acquisition: 'told' }] },
  青舟: { knowledge: [{ text: 'MARKER-舟-不该在首拍被唤醒。', acquisition: 'heard' }] },
});

test('F8 逐人证据：每个演员的最终消息只含本人材料；工具面、模型、子会话各自可核', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: { outcome: 'speak', text: '“鞋是新的。”' },
      阿满: { outcome: 'silent', text: '' },
    },
  });
  const stage = new ActorStage({
    runtime, materials, now: () => '2026-01-01T00:00:00.000Z', timeoutMs: 100, nextSceneId: () => 'stage-f8',
  });
  const opened = stage.open(identity, scene);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status]), [['冯老六', 'candidate'], ['阿满', 'silent']]);
  assert.equal(dispatched.evidence.length, 2);
  for (const item of dispatched.evidence) {
    assert.equal(item.requestVerified, true);
    assert.deepEqual(item.toolNames, ['structured_output']);
    assert.equal(item.isolation, 'declared-fresh');
    assert.match(item.promptSha256, /^sha256:/u);
    assert.match(item.childSessionId, /^[0-9a-f-]{36}$/u);
    assert.deepEqual(item.model, { provider: 'fake', model: 'fake-model' });
    const other = item.actor === '冯老六' ? 'MARKER-满' : 'MARKER-冯';
    assert.equal(item.finalMessage.includes(other), false, '最终消息不能串人');
    assert.equal(item.finalMessage.includes(item.actor === '冯老六' ? 'MARKER-冯' : 'MARKER-满'), true);
    assert.equal(item.finalMessage.includes('MARKER-舟'), false);
  }
  assert.notEqual(dispatched.evidence[0].childSessionId, dispatched.evidence[1].childSessionId, '每人单独子会话身份');
  assert.notEqual(dispatched.evidence[0].finalMessage, dispatched.evidence[1].finalMessage, '不是同一份请求换名');

  // 工具不会把后台证据塞进任何宿主投影。
  const host = await (async () => {
    const f = await createFixture({ title: '证据投影·测试占位', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）起点。' } }] });
    return { fixture: f, host: createFakeDshHost({ root: f.root }) };
  })();
  try {
    const actor = createActorTool({
      ctx: host.host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
      maxConcurrent: 3, timeoutMs: 100, maxBeats: 2, createRuntime: () => runtime,
    });
    assert.equal(actor.tool.output.presentationMeta, undefined, '演员证据没有额外的宿主投影通道');
    actor.dispose();
  } finally {
    await host.fixture.cleanup();
  }

  // 撤换后仍能复查当时发了什么，但旧候选不可再选。
  await stage.withdraw(identity.sessionId, opened.scene.sceneId);
  const evidence = await stage.evidence(identity.sessionId, opened.scene.sceneId);
  assert.equal(evidence.ok, true, JSON.stringify(evidence));
  assert.equal(evidence.scene.withdrawn, true);
  assert.equal(evidence.evidence.length, 2);
  const old = dispatched.rows[0].candidate.candidateId;
  const selectOld = await stage.select(identity.sessionId, opened.scene.sceneId, [old]);
  assert.equal(selectOld.ok, false);
  assert.equal(selectOld.code, 'stage_scene_withdrawn');
});

test('F8 状态区分：成功、沉默、失败、超时、缺材料分别可读，不合并成沉默', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: { outcome: 'speak', text: '“鞋是新的。”' },
      阿满: { kind: 'failed', code: 'actor_crash', message: '进程退出' },
    },
  });
  const partial = createFakeMaterials({ 青舟: { kind: 'missing', code: 'no_material', message: '青舟没有本场材料' } });
  const stage = new ActorStage({
    runtime, materials: partial, now: () => '2026-01-01T00:00:00.000Z', timeoutMs: 50, nextSceneId: () => 'stage-f8-status',
  });
  const opened = stage.open(identity, {
    location: '渡口',
    participants: [
      { holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'now' }, { holder: '青舟', feedback: 'now' },
    ],
  });
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status, row.code]).sort(), [
    ['冯老六', 'candidate', undefined], ['阿满', 'failed', 'actor_crash'], ['青舟', 'missing_material', 'stage_material_missing'],
  ].sort());
  assert.ok(dispatched.rows.every(row => row.status !== 'silent'));
});

test('F8 同题同接点两种入口：旧主写手独写 / 新演员参与，只在启用项上不同', async t => {
  const fixture = await createFixture({
    title: '同题对照·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）渡口起了风。' } }],
  });
  t.after(() => fixture.cleanup());
  const draftText = '（测试占位·主写手稿）他把空桶放下。';
  const previewOf = async begun => {
    const frozen = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begun.continuationId, text: draftText });
    assert.equal(frozen.ok, true, JSON.stringify(frozen));
    const reviewed = await fixture.service.reviewDraft(fixture.ctx, {
      continuationId: begun.continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '测试占位回读。', findings: [],
    });
    assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
    const preview = await fixture.service.previewDraft(fixture.ctx, {
      continuationId: begun.continuationId, draftId: frozen.draftId, chapterTitle: '接戏', 
    });
    assert.equal(preview.ok, true, JSON.stringify(preview));
    return preview;
  };
  const begun = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const indexBefore = await sha(join(fixture.root, '.writing', 'project.json'));

  // 入口 A：关闭演员阶段（默认配置），主写手独写。
  const hostA = createFakeDshHost({ root: fixture.root });
  apply(hostA.ctx);
  assert.equal(hostA.registered.has('writing_actor_stage'), false);
  const previewA = await previewOf(begun);

  // 入口 B：同一个接点，显式开启演员阶段；演员只交候选，稿仍由主写手冻结。
  const hostB = createFakeDshHost({ root: fixture.root });
  const runtime = createFakeActorRuntime({ responses: { 冯老六: [{ outcome: 'speak', text: '“鞋是新的。”' }], 阿满: [{ outcome: 'silent', text: '' }] } });
  const actor = createActorTool({
    ctx: hostB.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3, timeoutMs: 100, maxBeats: 2, createRuntime: () => runtime,
  });
  const exec = hostB.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const opened = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'none' }],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 1, '演员入口确实唤醒了人物');
  const frozenBefore = await fixture.service.readDraft(fixture.ctx, { continuationId: begun.continuationId, draftId: 'nope' });
  assert.equal(frozenBefore.ok, false);
  assert.equal(runtime.calls.length, 1, '只读回读不触发试演');
  const previewB = await previewOf(begun);
  assert.equal(runtime.calls.length, 1, '冻结/审核/试稿都不额外唤醒演员');
  actor.dispose();

  assert.equal(previewA.text, previewB.text, '同一版正文');
  assert.equal(previewA.draftTextSha256, previewB.draftTextSha256);
  assert.equal(await sha(join(fixture.root, '.writing', 'project.json')), indexBefore, '两种入口都停在试读，没改正式索引');
  assert.deepEqual(await listRel(fixture.root, '正文'), ['第001章-起点.md']);
  assert.equal((await readRel(fixture.root, '正文/第001章-起点.md')).includes('鞋是新的'), false);
});
