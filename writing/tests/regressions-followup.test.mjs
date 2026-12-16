/**
 * 中途独立复核的五点回归 + 两项边界确认。
 *
 * ① 两段内容投给同一旁听者：按顺序收两段，只唤醒一次。
 * ② 同场同拍并发 dispatch：限额 1 时只能成功一次，派发前占位、收尾释放。
 * ③ 等待期间接点失效：落回包前重新核对，失效不把旧候选交给写手。
 * ④ 未登记首章同工作区不同会话同 taskId：不得共享未采用沙盘。
 * ⑤ 空目录/伪造 continuationId：桌面入口核对真实作品、支线、会话与有效接点，失败不留文件。
 * ⑥ 演员收不到未察觉的旁听者姓名、视角说明与私有依据。
 * ⑦ 演员能取到本人有据的画像（人物所知与关系），不是只有人名和台词。
 *
 * 全部离线；没有真实模型或原生子会话回包。
 */

import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ActorStage } from '../dist/application/actor-stage.js';
import { runWorldSandbox } from '../dist/application/world-sandbox.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime, createFakeMaterials, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture, createFixedClock } from './support/fixtures.mjs';
import { adoptNext, openNext } from './support/story-fixtures.mjs';

const identity = {
  sessionId: 'session-writer-1',
  workspaceKey: 'C:/work/book-a',
  registered: false,
  opening: true,
};

function makeStage(runtime, materials = createFakeMaterials(), overrides = {}) {
  let count = 0;
  return new ActorStage({
    runtime,
    materials,
    now: () => '2026-01-01T00:00:00.000Z',
    nextSceneId: () => `stage-${String(++count)}`,
    timeoutMs: 100,
    ...overrides,
  });
}

test('回归① 两段已选内容都给同一旁听者：按顺序收两段，只唤醒此人一次', async () => {
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: { outcome: 'speak', text: '“第一句。”' },
      阿满: { outcome: 'speak', text: '“第二句。”' },
      青舟: { outcome: 'speak', text: '“我听见了。”' },
    },
  });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, {
    location: '渡口',
    participants: [
      { holder: '冯老六', feedback: 'now' },
      { holder: '阿满', feedback: 'now' },
      { holder: '青舟', feedback: 'later' },
    ],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const first = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(first.ok, true, JSON.stringify(first));
  const feng = first.rows.find(row => row.actor === '冯老六').candidate;
  const aman = first.rows.find(row => row.actor === '阿满').candidate;
  const selected = await stage.select(identity.sessionId, opened.scene.sceneId, [feng.candidateId, aman.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const callsBefore = runtime.calls.length;

  const next = await stage.next(identity.sessionId, opened.scene.sceneId, [
    { fromCandidateId: feng.candidateId, toHolder: '青舟', fragment: '第一句', basis: '青舟刚走上渡口' },
    { fromCandidateId: aman.candidateId, toHolder: '青舟', fragment: '第二句', basis: '青舟刚走上渡口' },
  ]);
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.rows.length, 1, '同一拍同一个人只应有一次结果');
  assert.equal(next.rows[0].actor, '青舟');
  assert.equal(next.rows[0].status, 'candidate');
  assert.equal(runtime.calls.length, callsBefore + 1, '只唤醒青舟一次');
  const packet = packetOf(runtime.calls.at(-1));
  assert.deepEqual(packet.perceived, [
    { channel: 'heard', fragment: '第一句' },
    { channel: 'heard', fragment: '第二句' },
  ], '两段按投递顺序进入同一份材料');
});

test('回归② 同场同拍并发 dispatch：限额 1 时只成功一次，占位在收尾释放', async () => {
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'speak', text: '“一句。”' } }, delay: 40 });
  const stage = makeStage(runtime, createFakeMaterials(), { maxConcurrent: 1 });
  const opened = stage.open(identity, {
    location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }],
  });
  const first = stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const second = stage.dispatch(identity.sessionId, opened.scene.sceneId);
  const results = await Promise.all([first, second]);
  const ok = results.filter(result => result.ok === true);
  const failed = results.filter(result => result.ok === false);
  assert.equal(ok.length, 1, JSON.stringify(results));
  assert.equal(failed.length, 1, JSON.stringify(results));
  assert.equal(failed[0].code, 'stage_dispatch_busy');
  assert.equal(runtime.calls.length, 1, '并发调用只发出一次演员请求');
  const candidate = ok[0].rows.find(row => row.status === 'candidate').candidate;
  const selected = await stage.select(identity.sessionId, opened.scene.sceneId, [candidate.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const after = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(after.ok, false);
  assert.equal(after.code, 'stage_beat_open', '收尾后占位已释放，回到正常拍次状态而不是一直 busy');
});

test('回归③ 等待期间接点失效：落回包前重新核对，不把旧候选交给写手', async () => {
  let valid = true;
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'speak', text: '“旧候选。”' } }, delay: 40 });
  const stage = makeStage(runtime, createFakeMaterials(), {
    verifyScene: async () => valid ? { ok: true } : { ok: false, code: 'stage_predecessor_changed', message: '前章在等待期间变了' },
  });
  const opened = stage.open(identity, {
    location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const pending = stage.dispatch(identity.sessionId, opened.scene.sceneId);
  await new Promise(resolve => setTimeout(resolve, 5));
  valid = false;
  const result = await pending;
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'stage_predecessor_changed');
  assert.equal('rows' in result, false, '失效时不返回任何旧候选');
  const evidence = await stage.evidence(identity.sessionId, opened.scene.sceneId);
  assert.equal(evidence.ok, true, JSON.stringify(evidence));
  assert.equal(evidence.scene.withdrawn, true, '场景已作废');
  assert.equal(evidence.beat, undefined, '没有把这一拍登记成可用候选');
});

test('回归④ 未登记首章：同一工作区不同会话同 taskId 不共享未采用沙盘', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-world-session-'));
  try {
    const backend = createNodeLocalBackend({ root, now: createFixedClock().nowIso, idSeed: 0 });
    const first = { sessionId: 'session-a', workspace: backend.workspace };
    const second = { sessionId: 'session-b', workspace: backend.workspace };
    const a = await runWorldSandbox(first, {
      action: 'anchor', taskId: 'opening-book', kind: 'direction', text: '甲的沙盘', basis: '作者',
    }, '2026-01-01T00:00:00.000Z');
    assert.equal(a.ok, true, JSON.stringify(a));
    const b = await runWorldSandbox(second, { action: 'status', taskId: 'opening-book' }, '2026-01-01T00:00:00.000Z');
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.notEqual(a.taskKey, b.taskKey, 'taskId 相同也要按会话分');
    assert.notEqual(a.path, b.path);
    assert.deepEqual(b.sandbox.anchors, [], '另一个会话看不到未采用的锚点');
    assert.deepEqual((await readdir(join(root, '.writing', 'work'))).sort(), [a.path.split('/').at(-1)]);
    const bAnchor = await runWorldSandbox(second, {
      action: 'anchor', taskId: 'opening-book', kind: 'direction', text: '乙的沙盘', basis: '作者',
    }, '2026-01-01T00:00:00.000Z');
    assert.equal(bAnchor.ok, true, JSON.stringify(bAnchor));
    assert.equal((await readdir(join(root, '.writing', 'work'))).length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('回归⑤ 空目录伪造 continuationId：桌面入口核对失败，读写为零、文件为零', async t => {
  const emptyRoot = await mkdtemp(join(tmpdir(), 'dsh-world-empty-'));
  t.after(() => rm(emptyRoot, { recursive: true, force: true }));
  const emptyHost = createFakeDshHost({ root: emptyRoot });
  apply(emptyHost.ctx, { worldSandbox: true });
  const tool = emptyHost.registered.get('writing_world_sandbox');
  const exec = emptyHost.exec();
  for (const action of ['anchor', 'propose', 'status', 'dispatch']) {
    const args = action === 'anchor'
      ? { action, continuationId: 'cont-forged', kind: 'hard', text: '伪造', basis: '伪造' }
      : action === 'propose'
        ? { action, continuationId: 'cont-forged', title: '伪造', node: 'n', summary: 's', timing: 't', cause: 'c' }
        : action === 'dispatch'
          ? { action, continuationId: 'cont-forged', holders: ['冯老六'] }
          : { action, continuationId: 'cont-forged' };
    const result = await tool.execute(args, exec);
    assert.equal(result.ok, false, `${action} 不应成功：${JSON.stringify(result)}`);
    assert.match(result.code, /continuation|project|predecessor|not_found|unverified/u);
  }
  assert.deepEqual(await readdir(emptyRoot), [], '核对失败不留 .writing 或沙盘文件');

  // 真实作品 + 真实 continuation 才能写；前章一改，新的写请求被拒。
  const fixture = await createFixture({
    title: '世界沙盘核对·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）起点。' } }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  apply(host.ctx, { worldSandbox: true });
  const exec2 = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const begun = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const real = await host.registered.get('writing_world_sandbox').execute({
    action: 'anchor', continuationId: begun.continuationId, kind: 'hard', text: '真实任务', basis: '作者',
  }, exec2);
  assert.equal(real.ok, true, JSON.stringify(real));
  const file = join(fixture.root, ...real.path.split('/'));
  assert.equal(JSON.parse(await readFile(file, 'utf8')).anchors.length, 1);

  await writeFile(join(fixture.root, '正文', '第001章-起点.md'), '（测试占位）前章被改了。', 'utf8');
  const stale = await host.registered.get('writing_world_sandbox').execute({
    action: 'anchor', continuationId: begun.continuationId, kind: 'hard', text: '不该写进去', basis: '作者',
  }, exec2);
  assert.equal(stale.ok, false, JSON.stringify(stale));
  assert.equal(stale.code, 'stage_predecessor_changed');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).anchors.length, 1, '失效时没有追加内容');
});

test('边界⑥ 演员收不到未察觉的旁听者姓名、视角说明和私有依据', async () => {
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const stage = makeStage(runtime);
  const opened = stage.open(identity, {
    location: '渡口',
    viewpoint: '贴身第三人称-CANARY-视角说明',
    participants: [
      { holder: '冯老六', feedback: 'now', position: '两只空桶搁在脚边' },
      { holder: '影卫', feedback: 'none', visibleTo: ['青舟'] },
      { holder: '青舟', feedback: 'later' },
    ],
    perceptions: [
      { holder: '冯老六', channel: 'heard', fragment: '回去告诉村正', basis: '私有依据-CANARY' },
    ],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const packet = packetOf(runtime.calls.at(-1));
  assert.deepEqual(Object.keys(packet).sort(), ['actor', 'memories', 'perceived', 'relationships', 'situation', 'version']);
  assert.equal(packet.situation.present.includes('青舟'), true, '默认看得见的在场者仍要告知');
  assert.equal(packet.situation.present.includes('影卫'), false, '没察觉的旁听者姓名不出现');
  assert.equal(JSON.stringify(packet).includes('影卫'), false);
  assert.equal(Object.hasOwn(packet.situation, 'viewpoint'), false, '视角说明是写手用，不发演员');
  assert.equal(JSON.stringify(packet).includes('CANARY-视角说明'), false);
  assert.deepEqual(packet.perceived, [{ channel: 'heard', fragment: '回去告诉村正' }]);
  assert.equal(JSON.stringify(packet).includes('私有依据-CANARY'), false, '私有依据不发给演员');
  assert.equal(Object.hasOwn(packet.perceived[0], 'basis'), false);

  const invalid = stage.open(identity, {
    location: '渡口',
    participants: [
      { holder: '冯老六', feedback: 'now' },
      { holder: '影卫', feedback: 'none', visibleTo: ['不在场'] },
    ],
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'stage_scene_invalid');

  // 桌面入口同样接受 visibleTo，并保持同样的裁剪。
  const root = await mkdtemp(join(tmpdir(), 'dsh-actor-hidden-'));
  try {
    const host = createFakeDshHost({ root });
    const toolRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
    const actor = createActorTool({
      ctx: host.ctx,
      actorPreset: 'writing-character-actor',
      ensurePreset: async () => ({ ok: true }),
      maxConcurrent: 3,
      timeoutMs: 100,
      maxBeats: 2,
      createRuntime: () => toolRuntime,
    });
    const exec = host.exec();
    const opened = await actor.tool.execute({
      action: 'open', opening: true,
      scene: {
        location: '渡口', viewpoint: '只给写手的视角-CANARY',
        participants: [
          { holder: '冯老六', feedback: 'now' },
          { holder: '影卫', feedback: 'none', visibleTo: ['青舟'] },
          { holder: '青舟', feedback: 'later' },
        ],
      },
    }, exec);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    const packet = packetOf(toolRuntime.calls.at(-1));
    assert.deepEqual(packet.situation.present, ['青舟']);
    assert.equal(JSON.stringify(packet).includes('影卫'), false);
    actor.dispose();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('边界⑦ 本人有据的画像：人物所知与关系进入材料包，别人的不进入', async t => {
  const fixture = await createFixture({
    title: '演员画像·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）起点。' } }],
  });
  t.after(() => fixture.cleanup());
  const sceneText = '巡检站在岸边说：“不许擅自过河。”\n他又低声说：“阿满只听清了半句。”\n他把空桶放下。';
  await adoptNext(fixture, {
    title: '立规矩',
    text: sceneText,
    knowledgeChanges: [{
      holder: '冯老六',
      content: '巡检不许擅自过河',
      acquisition: 'heard',
      belief: 'believes',
      memory: 'remembers',
      perceivedText: '不许擅自过河',
      basisQuote: '“不许擅自过河。”',
    }, {
      holder: '阿满',
      content: '阿满只听见半句',
      acquisition: 'heard',
      belief: 'doubts',
      memory: 'uncertain',
      perceivedText: '阿满只听清了半句',
      basisQuote: '“阿满只听清了半句。”',
    }],
    relationshipChanges: [{
      holder: '冯老六',
      target: '巡检',
      aspect: 'trust',
      change: '对巡检多了一分提防',
      cause: '巡检当众立规矩',
      knownByTarget: 'unknown',
      basisQuote: '巡检站在岸边说：“不许擅自过河。”',
    }],
  });
  const begun = await openNext(fixture);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: { outcome: 'silent', text: '' },
      阿满: { outcome: 'silent', text: '' },
    },
  });
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 100,
    maxBeats: 2,
    createRuntime: () => runtime,
  });
  t.after(() => actor.dispose());
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const opened = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const fengCall = runtime.calls.find(call => call.actor === '冯老六');
  const amanCall = runtime.calls.find(call => call.actor === '阿满');
  const feng = packetOf(fengCall);
  const aman = packetOf(amanCall);
  assert.deepEqual(feng.memories, [{
    text: '不许擅自过河', channel: 'heard', belief: 'believes', memory: 'remembers',
  }], '本人有据的所知要进材料包，不是只有人名和台词');
  assert.deepEqual(feng.relationships, [{
    direction: 'self', person: '巡检', change: '对巡检多了一分提防', cause: '巡检当众立规矩',
  }]);
  assert.deepEqual(aman.memories, [{
    text: '阿满只听清了半句', channel: 'heard', belief: 'doubts', memory: 'uncertain',
  }], '每个人只拿自己的画像');
  assert.equal(JSON.stringify(feng).includes('阿满只听清了半句'), false);
  for (const canary of ['basisQuote', 'chapterId', 'revisionId', 'perceivedText']) {
    assert.equal(JSON.stringify(feng).includes(canary), false, `材料包泄漏了 ${canary}`);
  }
});
