/**
 * 最后一轮边界复核：三处真实工具入口的正反例。
 *
 * 1. visibleTo：省略=在场者都看得见；[]=谁都看不见；[P2]=只有 P2 看得见。
 * 2. 已登记项目/无法核实/无效目录不能拿 opening:true 冒充临时首章。
 * 3. 未登记首章开场后，同目录作品被登记：各阶段重核，旧场景失效、零新派发、不回迟到候选。
 *
 * 全部通过真实工具入口 `writing_actor_stage` 执行；演员运行时用确定性替身，不是模型回包。
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture, createFixedClock, ScriptedAuthor } from './support/fixtures.mjs';

const HIDDEN = '影卫';

function actorFor(host, runtime) {
  return createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 500,
    maxBeats: 2,
    createRuntime: () => runtime,
  });
}

async function emptyWorkspace(t, prefix = 'dsh-boundary-') {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  const actor = actorFor(host, createFakeActorRuntime({ responses: {} }));
  t.after(() => actor.dispose());
  return { root, host, actor, exec: host.exec() };
}

test('① 工具入口 visibleTo: []：谁都看不见的人，姓名不进任何人消息', async t => {
  const { host, actor, exec } = await emptyWorkspace(t);
  const runtime = createFakeActorRuntime({
    responses: {
      P1: { outcome: 'silent', text: '' },
      P2: { outcome: 'silent', text: '' },
    },
  });
  // 用另一个带同一 host 的演员工具，确保换成本用例的替身。
  const scoped = actorFor(host, runtime);
  t.after(() => scoped.dispose());
  const opened = await scoped.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [
        { holder: 'P1', feedback: 'now' },
        { holder: 'P2', feedback: 'now' },
        { holder: HIDDEN, feedback: 'none', visibleTo: [] },
      ],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await scoped.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p1 = packetOf(runtime.calls.find(call => call.actor === 'P1'));
  const p2 = packetOf(runtime.calls.find(call => call.actor === 'P2'));
  assert.equal(p1.situation.present.includes(HIDDEN), false);
  assert.equal(p2.situation.present.includes(HIDDEN), false);
  assert.equal(JSON.stringify(p1).includes(HIDDEN), false);
  assert.equal(JSON.stringify(p2).includes(HIDDEN), false);
  assert.equal(p1.situation.present.includes('P2'), true, '没有 visibleTo 的 P2 仍按默认互相看得见');
  void actor;
});

test('② 工具入口 visibleTo: [P2]：只有 P2 看见，P1 看不见；省略时默认看得见（正例）', async t => {
  const { host, exec } = await emptyWorkspace(t);
  const runtime = createFakeActorRuntime({
    responses: {
      P1: { outcome: 'silent', text: '' },
      P2: { outcome: 'silent', text: '' },
    },
  });
  const actor = actorFor(host, runtime);
  t.after(() => actor.dispose());
  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [
        { holder: 'P1', feedback: 'now' },
        { holder: 'P2', feedback: 'now' },
        { holder: HIDDEN, feedback: 'none', visibleTo: ['P2'] },
      ],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p1 = packetOf(runtime.calls.find(call => call.actor === 'P1'));
  const p2 = packetOf(runtime.calls.find(call => call.actor === 'P2'));
  assert.equal(p1.situation.present.includes(HIDDEN), false);
  assert.equal(p2.situation.present.includes(HIDDEN), true, '指定 P2 时只有 P2 得到姓名');
  assert.equal(JSON.stringify(p1).includes(HIDDEN), false);

  // 省略 visibleTo 的正例：另一位默认看得见。
  const runtime2 = createFakeActorRuntime({
    responses: { P1: { outcome: 'silent', text: '' }, P2: { outcome: 'silent', text: '' } },
  });
  const actor2 = actorFor(host, runtime2);
  t.after(() => actor2.dispose());
  const opened2 = await actor2.tool.execute({
    action: 'open', opening: true,
    scene: {
      location: '渡口',
      participants: [
        { holder: 'P1', feedback: 'now' },
        { holder: 'P2', feedback: 'now' },
        { holder: HIDDEN, feedback: 'none' },
      ],
    },
  }, exec);
  assert.equal(opened2.ok, true, JSON.stringify(opened2));
  await actor2.tool.execute({ action: 'dispatch', sceneId: opened2.scene.sceneId }, exec);
  const defaultSeen = packetOf(runtime2.calls.find(call => call.actor === 'P1'));
  assert.equal(defaultSeen.situation.present.includes(HIDDEN), true, '省略不等于空名单');
});

test('③ 已登记项目 opening:true：在 open 这一步拒绝，不建场景、不派发；真实接点仍可用', async t => {
  const fixture = await createFixture({
    title: '已登记不能冒充首章·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）起点。' } }],
  });
  t.after(() => fixture.cleanup());
  const host = createFakeDshHost({ root: fixture.root });
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const actor = actorFor(host, runtime);
  t.after(() => actor.dispose());
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const refused = await actor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(refused.code, 'stage_opening_project_registered');
  assert.equal(runtime.calls.length, 0, '拒绝发生在派发之前');
  const noScene = await actor.tool.execute({ action: 'evidence', sceneId: 'stage-1' }, exec);
  assert.equal(noScene.ok, false, '没有建立临时首章场景');

  // 正例：同一作品用真实 continuation 仍能正常开。
  const begun = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const real = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(real.ok, true, JSON.stringify(real));
  assert.equal(real.scene.registered, true);
});

test('④ 无法核实/无效目录 opening:true：拒绝，不用临时身份兜底', async t => {
  const broken = await emptyWorkspace(t, 'dsh-opening-broken-');
  await mkdir(join(broken.root, '.writing'), { recursive: true });
  await writeFile(join(broken.root, '.writing', 'project.json'), '{ not json', 'utf8');
  const brokenResult = await broken.actor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, broken.exec);
  assert.equal(brokenResult.ok, false, JSON.stringify(brokenResult));
  assert.equal(brokenResult.code, 'stage_opening_unverified');

  const missing = await emptyWorkspace(t, 'dsh-opening-missing-');
  const missingResult = await missing.actor.tool.execute({
    action: 'open', opening: true, projectDir: 'not-there',
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, missing.exec);
  assert.equal(missingResult.ok, false, JSON.stringify(missingResult));
  assert.equal(missingResult.code, 'stage_opening_project_invalid');
});

test('⑤ 真正未登记首章的正常路径仍保留', async t => {
  const { host, actor, exec } = await emptyWorkspace(t, 'dsh-opening-real-');
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'speak', text: '“鞋是新的。”' } } });
  const scoped = actorFor(host, runtime);
  t.after(() => scoped.dispose());
  const opened = await scoped.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.scene.opening, true);
  assert.equal(opened.scene.registered, false);
  const dispatched = await scoped.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(dispatched.rows[0].status, 'candidate');
  void actor;
});

test('⑥ 未登记首章期间目录被登记：各阶段重核，旧场景失效、零新派发、不回迟到候选', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-opening-registered-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = createFakeDshHost({ root });
  const runtime = createFakeActorRuntime({
    responses: { 冯老六: { outcome: 'speak', text: '“迟到的候选。”' } },
    delay: 120,
  });
  const actor = actorFor(host, runtime);
  t.after(() => actor.dispose());
  const exec = host.exec({ id: 'session-opening', session: { id: 'session-opening', header: { cwd: root } } });
  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));

  const pending = actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  await new Promise(resolve => setTimeout(resolve, 10));
  // 同目录登记作品：真实 initProject，不是伪文件。
  await mkdir(join(root, '正文'), { recursive: true });
  const backend = createNodeLocalBackend({ root, now: createFixedClock().nowIso, idSeed: 0 });
  const service = new WritingService({
    author: new ScriptedAuthor(), clock: backend.clock, ids: backend.ids, hasher: backend.hasher,
  });
  const init = await service.initProject({ sessionId: 'session-opening', workspace: backend.workspace }, {
    title: '登记后的作品·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文' }],
  });
  assert.equal(init.ok, true, JSON.stringify(init));

  const late = await pending;
  assert.equal(late.ok, false, JSON.stringify(late));
  assert.equal(late.code, 'stage_opening_project_registered');
  assert.equal('rows' in late, false, '不把迟到候选交回写手');
  const callsAfterLate = runtime.calls.length;
  const again = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.match(again.code, /withdrawn|predecessor|opening|unknown/u);
  assert.equal(runtime.calls.length, callsAfterLate, '失效后零新派发');
  assert.equal(await readFile(join(root, '.writing', 'project.json'), 'utf8').then(text => text.includes('"version"')), true);
});
