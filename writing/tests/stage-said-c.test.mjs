/**
 * 0.2.36c 组合返修回归：实际走 writing_actor_stage 的 open/dispatch，
 * 检查最终请求文字；不调用模型，不把内部数组当最终材料。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { WritingService } from '../dist/application/writing-service.js';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';

const F = '掌柜';
const H = '县令';
const S = '书吏';
const OTHER = '阿满';
const name = '余茂春';
const head = '昨晚是我店里的伙计收的铺。';
const tail = `他叫${name}`;
const original = `${head}${tail}。`;
const other = '另请查阅账簿。';
const quote = '掌柜把昨夜的事向县令禀了一遍，便退了出去。';
const clock = `说完“${tail}”时`;
const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const json = value => `${JSON.stringify(value, null, 2)}\n`;

/**
 * 复用 0.2.36c 外部夹具的形状，但通过真实 actor tool 做最终请求截取。
 * mode=base: 单句 S01；mode=pair: S01 + S02。hears 时 S02 由县令说出，掌柜只听闻。
 */
async function setup(t, {
  mode = 'base', foreign = false, reverse = false, otherId = false, bad = false,
  forget = true, stamp = '方才', hears = false, late = false, newSource = false, participants = [F],
} = {}) {
  const temp = await realpath(tmpdir());
  const root = await mkdtemp(join(temp, 'said-c-'));
  assert.ok((await realpath(root)).startsWith(`${temp}${sep}`));
  t.after(() => import('node:fs/promises').then(fs => fs.rm(root, { recursive: true, force: true })));
  const chapter = {
    id: 'ch-main-001', order: 1, branchId: 'main', title: '第001章', file: '正文/第001章.md',
    revisionId: sha(quote), origin: 'existing', adoptedAt: '2026-01-01T00:00:01.000Z',
  };
  const index = {
    version: 4, projectId: 'combo-036c', title: '组合返修夹具', branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [chapter], knowledgeRecords: [], storyRecords: [], relationshipRecords: [], storyState: [],
  };
  await mkdir(join(root, '正文'));
  await mkdir(join(root, '.writing', 'work'), { recursive: true });
  await writeFile(join(root, chapter.file), quote, { flag: 'wx' });
  const indexPath = join(root, '.writing', 'project.json');
  const saveIndex = async () => writeFile(indexPath, json(index), 'utf8');
  await saveIndex();
  const backend = createNodeLocalBackend({ root });
  const ctx = { workspace: backend.workspace, sessionId: 'old-channel' };
  const ports = { clock: backend.clock, ids: backend.ids, hasher: backend.hasher };
  const author = {
    async choosePredecessor() { throw new Error('禁止代选'); },
    async confirmAdoption() { throw new Error('不采用'); },
  };
  const srcSvc = new WritingService({ ...ports, author }, { stageTrialOnly: true });
  const old = await srcSvc.begin(ctx, {});
  assert.equal(old.ok, true, JSON.stringify(old));
  const id = old.continuationId;
  const event = {
    id: 'event-1', node: 'N', title: '禀报', timing: stamp, scope: { holders: [F, H] }, status: 'established',
    summary: quote, cause: '堂上问话', effects: hears ? [other] : [],
    perceptions: hears ? [{ holder: F, channel: 'heard', fragment: other }] : [],
    speech: [{ id: 'S01', speaker: F, text: original }], conflictsWith: [], resolvesAnchorIds: [], revealsSecretIds: [],
    createdAt: '2026-01-01T00:02:01.000Z',
  };
  const events = [event];
  let entries = hears ? [{ eventId: event.id, holder: F, channel: 'heard', from: H }] : [];
  let said = [{ eventId: event.id, speechId: 'S01' }];
  if (mode === 'pair') {
    event.speech.push({ id: 'S02', speaker: hears ? H : F, text: other });
    if (!hears) said.push({ eventId: event.id, speechId: 'S02' });
  }
  if (newSource) {
    entries = [{ eventId: 'event-2', holder: F, channel: 'heard', from: H }];
    said = [{ eventId: 'event-1', speechId: 'S01' }];
    events.push({
      id: 'event-2', node: 'N2', title: '县令转述', timing: '方才', scope: { holders: [F, H] },
      status: 'established', summary: `县令对掌柜转述：“${original}”`, cause: '县令重新转述', effects: [original],
      perceptions: [{ holder: F, channel: 'heard', fragment: original }],
      speech: [{ id: 'S02', speaker: H, text: original }],
      conflictsWith: [], resolvesAnchorIds: [], revealsSecretIds: [], createdAt: '2026-01-01T00:03:01.000Z',
    });
  }
  const world = json({ version: 1, anchors: [], events });
  const handoff = json({
    version: 3, projectId: index.projectId, branchId: 'main', chapterId: chapter.id, revisionId: chapter.revisionId,
    sourceContinuationId: id, worldSha256: sha(world),
    entries,
    said,
  });
  const worldPath = join(root, '.writing', 'work', `world-cont-${id}.json`);
  const handoffPath = join(root, '.writing', 'work', 'stage-handoff.json');
  await writeFile(worldPath, world, { flag: 'wx' });
  await writeFile(handoffPath, handoff, { flag: 'wx' });
  const base = {
    kind: 'knowledge', knowledgeId: 'K1', branchId: 'main', holder: F, content: '本人曾禀报', topics: [],
    acquisition: 'witnessed', belief: 'unknown', memory: 'remembers',
    perceivedText: '掌柜把昨夜的事向县令禀了一遍',
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
  };
  const first = {
    ...base, recordId: 'R1', speechId: 'S01', speechEventId: event.id, speechContinuationId: id,
    ...(bad ? { perceivedText: '不在原文中的片段' } : {}),
  };
  const update = { ...base, recordId: 'R2', previousRecordId: 'R1', memory: 'forgot' };
  const stranger = {
    ...base, recordId: 'R3', knowledgeId: otherId ? 'K2' : 'K1', holder: S, content: '另一个人的记录',
    perceivedText: '昨夜的事', memory: forget ? 'remembers' : 'forgot',
  };
  const rows = [first, ...(forget ? [update] : [])];
  if (foreign) {
    if (reverse) rows.unshift(stranger);
    else rows.push(stranger);
  }
  const writeRows = async value => {
    index.knowledgeRecords = value;
    await saveIndex();
  };
  if (!late) await writeRows(rows);
  ctx.sessionId = 'new-channel';
  const current = await srcSvc.begin(ctx, {});
  assert.equal(current.ok, true, JSON.stringify(current));

  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  apply(host.ctx, { stageTrialOnly: true });
  const runtime = createFakeActorRuntime({
    responses: Object.fromEntries(participants.map(actor => [actor, { outcome: 'silent', text: '' }])),
  });
  const actorTool = createActorTool({
    ctx: host.ctx, actorPreset: 'writing-character-actor', ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 4, timeoutMs: 2000, maxBeats: 2, stageTrialOnly: true, createRuntime: () => runtime,
  });
  t.after(() => actorTool.dispose());
  const exec = host.exec({
    id: `stage-c-${Math.random().toString(36).slice(2)}`,
    session: { id: `stage-c-${Math.random().toString(36).slice(2)}`, header: { cwd: root } },
  });
  return {
    root, index, old, current, srcSvc, ctx, backend, ports, author, runtime, actorTool, exec, rows,
    writeRows, readFile: path => readFile(join(root, ...path.split('/')), 'utf8'),
    async open() {
      return actorTool.tool.execute({
        action: 'open', continuationId: current.continuationId,
        scene: { location: '堂外', participants: participants.map(holder => ({ holder, feedback: 'now' })) },
      }, exec);
    },
    async dispatch(sceneId) {
      return actorTool.tool.execute({ action: 'dispatch', sceneId }, exec);
    },
  };
}

function promptOf(setup, actor = F) {
  const call = setup.runtime.calls.find(item => item.actor === actor);
  assert.ok(call, `没有找到 ${actor} 的实际请求`);
  return { call, prompt: call.prompt, packet: packetOf(call) };
}

function noPromptName(setup, hidden = name) {
  assert.equal(setup.runtime.calls.length, 0, '不安全时不应把请求交给演员运行时');
  assert.equal(JSON.stringify(setup.runtime.calls).includes(hidden), false);
}

test('0.2.36c R6a 同号旁人追加在后：最终请求不恢复掌柜已忘的旧话', async t => {
  const c = await setup(t, { foreign: true, participants: [F, OTHER] });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.equal(packet.priorSaid, undefined);
  assert.equal(prompt.includes(name), false);
});

test('0.2.36c R6b 同号旁人置前：最终请求仍不恢复本人旧话', async t => {
  const c = await setup(t, { foreign: true, reverse: true });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.equal(packet.priorSaid, undefined);
  assert.equal(prompt.includes(name), false);
});

test('0.2.36c R6c 本人来源不符 + 同号旁人：最终请求不恢复旧话', async t => {
  const c = await setup(t, { foreign: true, forget: false, bad: true });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.equal(packet.priorSaid, undefined);
  assert.equal(prompt.includes(name), false);
});

test('0.2.36c R6 反向对照：只旁人同号遗忘、本人记得，最终请求保留本人旧话', async t => {
  const c = await setup(t, { foreign: true, forget: false });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.equal(packet.priorSaid[0].text, original);
  assert.equal(prompt.includes(name), true);
});

test('0.2.36c R7 同人多句、已遗忘：不安全时点在最终工具请求前被拒绝', async t => {
  const c = await setup(t, { mode: 'pair', stamp: clock });
  const opened = await c.open();
  assert.equal(opened.ok, false, JSON.stringify(opened));
  noPromptName(c);
  assert.match(opened.code, /^stage_handoff_/);
  assert.equal(JSON.stringify(opened).includes(name), false);
});

test('0.2.36c R7 同人多句、来源待核：不安全时点在最终工具请求前被拒绝', async t => {
  const c = await setup(t, { mode: 'pair', stamp: clock, forget: false, bad: true });
  const opened = await c.open();
  assert.equal(opened.ok, false, JSON.stringify(opened));
  noPromptName(c);
  assert.match(opened.code, /^stage_handoff_/);
  assert.equal(JSON.stringify(opened).includes(name), false);
});

test('0.2.36c R7 本人听闻：另一条听闻的时点不能夹回已暂扣旧话', async t => {
  const c = await setup(t, { mode: 'pair', stamp: clock, hears: true });
  const opened = await c.open();
  assert.equal(opened.ok, false, JSON.stringify(opened));
  noPromptName(c);
  assert.match(opened.code, /^stage_handoff_/);
  assert.equal(JSON.stringify(opened).includes(name), false);
});

test('0.2.36c R7 begin 后才遗忘：派发前重新核验，拒绝最终请求', async t => {
  const c = await setup(t, { mode: 'pair', stamp: clock, late: true });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  await c.writeRows(c.rows);
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const row = dispatched.rows.find(item => item.actor === F);
  assert.equal(row?.status, 'missing_material');
  assert.match(row?.message ?? '', /时点|实际交付/u);
  noPromptName(c);
  assert.equal(JSON.stringify(dispatched).includes(name), false);
});

test('0.2.36c R7 中性时点：合法 S02 与无关第四人仍实际送达', async t => {
  const c = await setup(t, { mode: 'pair', participants: [F, OTHER] });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.deepEqual(packet.priorSaid, [{ timing: '方才', text: other }]);
  assert.equal(prompt.includes(name), false);
  const unrelated = promptOf(c, OTHER);
  assert.equal(unrelated.packet.priorSaid, undefined);
  assert.equal(unrelated.prompt.includes(name), false);
});

test('0.2.36c R7 本人听闻的中性时点：按独立来路保留听闻、不把旧话恢复成已知', async t => {
  const c = await setup(t, { mode: 'pair', hears: true });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.equal(packet.priorSaid, undefined);
  assert.deepEqual(packet.priorHeard, [{ timing: '方才', from: H, fragment: other }]);
  assert.equal(prompt.includes(name), false);
});

test('0.2.36c R7 独立新来源重听：按听闻来路保留，不把旧话恢复成当时已知', async t => {
  const c = await setup(t, { newSource: true });
  const opened = await c.open();
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await c.dispatch(opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const { prompt, packet } = promptOf(c, F);
  assert.equal(packet.priorSaid, undefined);
  assert.deepEqual(packet.priorHeard, [{ timing: '方才', from: H, fragment: original }]);
  assert.equal(prompt.includes(name), true);
});

test('0.2.36c 普通模式不读取旧话材料；无关联人也不串入', async t => {
  const c = await setup(t, { mode: 'pair', participants: [F, OTHER] });
  const normal = new WritingService({ ...c.ports, author: c.author }, {});
  const said = await normal.queryStagePriorSaid(c.ctx, { continuationId: c.current.continuationId, actor: F });
  const heard = await normal.queryStagePriorHeard(c.ctx, { continuationId: c.current.continuationId, actor: F });
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.equal(heard.ok, true, JSON.stringify(heard));
  assert.deepEqual(said.priorSaid, []);
  assert.deepEqual(heard.priorHeard, []);
});
