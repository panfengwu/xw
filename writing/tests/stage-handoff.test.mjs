/**
 * 0.2.31：指定旧任务的幕后场记只读交接。
 * 全部离线；外部夹具手放交接文件，演员运行时为确定性替身，不调模型、不采用、不写正文。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createFixture } from './support/fixtures.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';
import { addWorldAnchor, emptyWorldSandbox, establishWorldEvent, proposeWorldEvent, withdrawWorldEvent } from '../dist/domain/world-sandbox.js';

function hashText(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

async function readText(root, rel) {
  try {
    return await readFile(join(root, ...rel.split('/')), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

function worldEvent(overrides = {}) {
  return {
    id: 'event-1',
    node: '渡口-旧拍',
    title: '巡检早到一步',
    summary: '巡检在渡口对冯老六说不许擅自过河；阿满也在场。',
    timing: '前章略去的那一拍',
    cause: '巡检照例巡河，今日提前了半刻。',
    effects: ['冯老六听见不许擅自过河', '阿满听见不许擅自过河'],
    scope: { places: ['渡口'], holders: ['巡检', '冯老六', '阿满'], window: '前章略去的那一拍' },
    perceptions: [
      { holder: '冯老六', channel: 'heard', fragment: '不许擅自过河' },
      { holder: '阿满', channel: 'heard', fragment: '不许擅自过河' },
    ],
    ...overrides,
  };
}

function makeSandbox(events = [worldEvent()], anchors = [], { establish = true } = {}) {
  let sandbox = emptyWorldSandbox();
  for (const anchor of anchors) {
    const added = addWorldAnchor(sandbox, anchor);
    assert.equal('ok' in added, false, JSON.stringify(added));
    sandbox = added;
  }
  for (const event of events) {
    const proposed = proposeWorldEvent(sandbox, event, '2026-01-01T00:00:00.000Z');
    assert.equal(proposed.ok, true, JSON.stringify(proposed));
    sandbox = proposed.sandbox;
    if (establish) {
      const done = establishWorldEvent(sandbox, event.id);
      assert.equal(done.ok, true, JSON.stringify(done));
      sandbox = done.sandbox;
    }
  }
  return sandbox;
}

function customSandbox(specs, anchors = []) {
  let sandbox = emptyWorldSandbox();
  for (const anchor of anchors) {
    const added = addWorldAnchor(sandbox, anchor);
    assert.equal('ok' in added, false, JSON.stringify(added));
    sandbox = added;
  }
  for (const spec of specs) {
    const { establish = true, withdraw = false, ...event } = spec;
    const proposed = proposeWorldEvent(sandbox, event, '2026-01-01T00:00:00.000Z');
    assert.equal(proposed.ok, true, JSON.stringify(proposed));
    sandbox = proposed.sandbox;
    if (establish) {
      const done = establishWorldEvent(sandbox, event.id);
      assert.equal(done.ok, true, JSON.stringify(done));
      sandbox = done.sandbox;
    }
    if (withdraw) {
      const removed = withdrawWorldEvent(sandbox, event.id);
      assert.equal('ok' in removed, false, JSON.stringify(removed));
      sandbox = removed;
    }
  }
  return sandbox;
}
async function writeWorld(fixture, continuationId, sandbox) {
  const text = `${JSON.stringify(sandbox, null, 2)}\n`;
  await writeFile(join(fixture.root, '.writing', 'work', `world-cont-${continuationId}.json`), text, 'utf8');
  return { text, sha256: hashText(text) };
}

async function writeHandoff(fixture, handoff) {
  const text = `${JSON.stringify(handoff, null, 2)}\n`;
  await writeFile(join(fixture.root, '.writing', 'work', 'stage-handoff.json'), text, 'utf8');
  return { text, sha256: hashText(text) };
}

function handoffOf(source, sourceWorld, entries, overrides = {}) {
  return {
    version: 1,
    projectId: source.project.projectId,
    branchId: source.branch.id,
    chapterId: source.predecessor.chapterId,
    revisionId: source.predecessor.revisionId,
    sourceContinuationId: source.continuationId,
    worldSha256: sourceWorld.sha256,
    entries,
    ...overrides,
  };
}

async function addKnownMemory(fixture, continuation, holder, perceived, quote) {
  const indexFile = join(fixture.root, '.writing', 'project.json');
  const index = JSON.parse(await readFile(indexFile, 'utf8'));
  const chapter = index.chapters.find(item => item.id === continuation.predecessor.chapterId);
  assert.ok(chapter);
  index.knowledgeRecords = index.knowledgeRecords ?? [];
  index.knowledgeRecords.push({
    recordId: 'k-handoff-memory',
    kind: 'knowledge',
    knowledgeId: 'k-handoff',
    branchId: chapter.branchId,
    holder,
    content: `记得：${perceived}`,
    acquisition: 'heard',
    belief: 'believes',
    memory: 'remembers',
    perceivedText: perceived,
    topics: ['旧事'],
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
  });
  await writeFile(indexFile, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
}
function stageActor(host, runtime) {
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

function execFor(host, fixture, sessionId = fixture.ctx.sessionId) {
  return host.exec({
    id: sessionId,
    session: { id: sessionId, header: { cwd: fixture.root } },
  });
}

async function baseFixture(t, { events = [worldEvent()], anchors = [], establish = true, sourceSandbox, extraTasks = 2, chapterText = '起点。\n' } = {}) {
  const fixture = await createFixture({
    title: '幕后场记交接',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': chapterText } }],
  });
  t.after(fixture.cleanup);
  const source = await fixture.service.begin(fixture.ctx, {});
  assert.equal(source.ok, true, JSON.stringify(source));
  const sourceWorld = await writeWorld(fixture, source.continuationId, sourceSandbox ?? makeSandbox(events, anchors, { establish }));
  for (let index = 0; index < extraTasks; index += 1) {
    const extra = await fixture.service.begin(fixture.ctx, {});
    assert.equal(extra.ok, true, JSON.stringify(extra));
    // 其它旧任务有同前章同支线的不同内容；模拟“没听到”或“更新的废稿”。
    const extraWorld = await writeWorld(fixture, extra.continuationId, makeSandbox(
      [worldEvent({ id: `event-other-${String(index)}`, title: `另一版-${String(index)}`, summary: `巡检在渡口对冯老六说另一版${String(index)}；阿满也在场。`, effects: [`冯老六听见另一版${String(index)}`], perceptions: [{ holder: '冯老六', channel: 'heard', fragment: `另一版${String(index)}` }] })],
      [],
    ));
    void extraWorld;
  }
  return { fixture, source, sourceWorld };
}

test('0.2.31 交接：指定旧任务、主笔极简事实与演员本人 priorHeard', async t => {
  const { fixture, source, sourceWorld } = await baseFixture(t);
  const handoff = await writeHandoff(fixture, handoffOf(source, sourceWorld, [
    { eventId: 'event-1', holder: '冯老六', from: '巡检' },
  ]));
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  apply(host.ctx, { stageTrialOnly: true });
  const begin = host.registered.get('writing_begin');
  const newSession = 'handoff-new-session';
  const exec = execFor(host, fixture, newSession);
  assert.deepEqual(Object.keys(begin.parameters.properties), ['projectDir'], '主笔不能借参数指定或更换来源');
  assert.equal(begin.description.includes('交接'), false, '普通 writing_begin 说明不新增交接参数或提示');

  const beforeIndex = await readText(fixture.root, '.writing/project.json');
  const beforeChapter = await readText(fixture.root, '正文/第001章-起点.md');
  const beforeSourceWork = await readText(fixture.root, `.writing/work/${source.continuationId}.json`);
  const antes = {
    handoff: await readText(fixture.root, '.writing/work/stage-handoff.json'),
    world: await readText(fixture.root, `.writing/work/world-cont-${source.continuationId}.json`),
  };

  const begun = await begin.execute({}, exec);
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.deepEqual(begun.stageHandoff, {
    note: begun.stageHandoff.note,
    facts: [{
      title: '巡检早到一步',
      summary: '巡检在渡口对冯老六说不许擅自过河；阿满也在场。',
      timing: '前章略去的那一拍',
      heard: [
        { holder: '冯老六', from: '巡检', fragment: '不许擅自过河' },
      ],
    }],
  });
  assert.match(begun.stageHandoff.note, /只作上场依据/u);
  assert.equal(JSON.stringify(begun.stageHandoff).includes('event-1'), false, '不把旧事件 ID 塞给主笔');
  assert.equal(JSON.stringify(begun.stageHandoff).includes('另一版'), false, '不取更新的废稿或其它旧任务');
  const rendered = begin.output.render({}, begun).map(block => block.text).join('\n');
  assert.match(rendered, /旧任务交接/u);
  assert.match(rendered, /冯老六 曾听见 巡检：不许擅自过河/u);
  const currentWork = JSON.parse(await readText(fixture.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(currentWork.stageHandoff.sourceContinuationId, source.continuationId);
  assert.equal(currentWork.stageHandoff.worldSha256, sourceWorld.sha256);
  assert.equal(currentWork.stageHandoff.handoffSha256, handoff.sha256);

  const runtime = createFakeActorRuntime({
    responses: { 冯老六: { outcome: 'silent', text: '' } },
  });
  const actor = stageActor(host, runtime);
  t.after(() => actor.dispose());
  const actorExec = execFor(host, fixture, newSession);
  const opened = await actor.tool.execute({
    action: 'open', continuationId: begun.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, actorExec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, actorExec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const call = runtime.calls.find(item => item.actor === '冯老六');
  assert.ok(call);
  const packet = packetOf(call);
  assert.deepEqual(packet.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
  assert.deepEqual(packet.perceived, []);
  assert.equal(JSON.stringify(packet).includes('event-1'), false, '演员不拿事件 ID');
  assert.equal(JSON.stringify(packet).includes('另一版'), false, '演员不拿其它旧任务');
  assert.equal(JSON.stringify(packet).includes('巡检早到一步'), false, '演员不拿主笔事实标题/摘要');
  assert.equal(JSON.stringify(packet).includes(source.continuationId), false, '演员不拿来源任务 ID');

  assert.equal(await readText(fixture.root, '.writing/work/stage-handoff.json'), antes.handoff, '交接文件只读，不改写');
  assert.equal(await readText(fixture.root, `.writing/work/world-cont-${source.continuationId}.json`), antes.world);
  assert.equal(await readText(fixture.root, `.writing/work/${source.continuationId}.json`), beforeSourceWork);
  assert.equal(await readText(fixture.root, '.writing/project.json'), beforeIndex, '不写正式索引');
  assert.equal(await readText(fixture.root, '正文/第001章-起点.md'), beforeChapter);
});

test('0.2.31 交接：错作品/支线/章/版本、源任务、格式、摘要、条目与秘密都拒绝且不落空任务', async t => {
  const normalEvents = [
    worldEvent({ id: 'event-hypo' }),
    worldEvent({ id: 'event-withdrawn' }),
    worldEvent({ id: 'event-summary', summary: '渡口有人说话。', effects: ['不许擅自过河'] }),
    worldEvent({ id: 'event-scope', scope: { places: ['渡口'], holders: ['冯老六', '阿满'] } }),
    worldEvent({ id: 'event-self', scope: { places: ['渡口'], holders: ['巡检', '冯老六', '阿满'] } }),
    worldEvent({ id: 'event-saw', perceptions: [{ holder: '冯老六', channel: 'saw', fragment: '不许擅自过河' }] }),
    worldEvent({ id: 'event-secret', revealsSecretIds: ['secret-1'] }),
  ];
  const sourceSandbox = customSandbox(normalEvents.map((event, index) => ({
    ...event,
    ...(event.id === 'event-hypo' ? { establish: false } : {}),
    ...(event.id === 'event-withdrawn' ? { withdraw: true } : {}),
  })), [{ id: 'secret-1', kind: 'secret', text: '村正明天回来。', basis: '作者只告诉部分人。' }]);
  const template = sourceSandbox.events.find(event => event.id === 'event-saw');
  assert.ok(template);
  // 复现实测：parseWorldSandbox 只验形状，旧沙盘里可有摘要/影响都没有的 heard 片段。
  sourceSandbox.events.push({
    ...template,
    id: 'event-orphan',
    title: '孤儿片段',
    perceptions: [{ holder: '冯老六', channel: 'heard', fragment: 'P-ORPHAN' }],
  });
  // 复现实测：同事件同人先 heard 后 missed，取首条就是歧义；应整份拒绝。
  sourceSandbox.events.push({
    ...template,
    id: 'event-duplicate-holder',
    title: '同人两条感知',
    perceptions: [
      { holder: '冯老六', channel: 'heard', fragment: '不许擅自过河' },
      { holder: '冯老六', channel: 'missed', fragment: '' },
    ],
  });
  const { fixture, source, sourceWorld } = await baseFixture(t, { sourceSandbox, extraTasks: 1 });
  const stage = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const sourcePath = `.writing/work/world-cont-${source.continuationId}.json`;
  const beforeWork = (await readdir(join(fixture.root, '.writing', 'work'))).filter(name => /^cont-.*\.json$/u.test(name)).sort();
  const beforeWorld = await readText(fixture.root, sourcePath);
  const base = handoffOf(source, sourceWorld, [{ eventId: 'event-1', holder: '冯老六', from: '巡检' }]);
  const cases = [
    ['extra field', { ...base, extra: true }, 'stage_handoff_invalid'],
    ['missing field', (() => { const { entries: _entries, ...rest } = base; return rest; })(), 'stage_handoff_invalid'],
    ['bad version', { ...base, version: 2 }, 'stage_handoff_invalid'],
    ['bad world sha', { ...base, worldSha256: sourceWorld.sha256.toUpperCase() }, 'stage_handoff_invalid'],
    ['duplicate pair', { ...base, entries: [{ eventId: 'event-1', holder: '冯老六', from: '巡检' }, { eventId: 'event-1', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_invalid'],
    ['wrong project', { ...base, projectId: 'another-project' }, 'stage_handoff_target_mismatch'],
    ['wrong branch', { ...base, branchId: 'another-branch' }, 'stage_handoff_target_mismatch'],
    ['wrong chapter', { ...base, chapterId: 'another-chapter' }, 'stage_handoff_target_mismatch'],
    ['wrong revision', { ...base, revisionId: `sha256:${'0'.repeat(64)}` }, 'stage_handoff_target_mismatch'],
    ['source missing', { ...base, sourceContinuationId: 'cont-missing' }, 'stage_handoff_source_unavailable'],
    ['world hash changed', { ...base, worldSha256: `sha256:${'1'.repeat(64)}` }, 'stage_handoff_world_changed'],
    ['hypothesis', { ...base, entries: [{ eventId: 'event-hypo', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['withdrawn', { ...base, entries: [{ eventId: 'event-withdrawn', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['missing summary names', { ...base, entries: [{ eventId: 'event-summary', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['from outside holders', { ...base, entries: [{ eventId: 'event-scope', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['from self', { ...base, entries: [{ eventId: 'event-self', holder: '冯老六', from: '冯老六' }] }, 'stage_handoff_entry_invalid'],
    ['saw not heard', { ...base, entries: [{ eventId: 'event-saw', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['unrevealed secret', { ...base, entries: [{ eventId: 'event-secret', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['unknown event', { ...base, entries: [{ eventId: 'event-unknown', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['orphan fragment', { ...base, entries: [{ eventId: 'event-orphan', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
    ['duplicate perception', { ...base, entries: [{ eventId: 'event-duplicate-holder', holder: '冯老六', from: '巡检' }] }, 'stage_handoff_entry_invalid'],
  ];
  for (const [name, handoff, expectedCode] of cases) {
    await writeHandoff(fixture, handoff);
    const result = await stage.begin(fixture.ctx, {});
    assert.equal(result.ok, false, `${name}: ${JSON.stringify(result)}`);
    assert.equal('stageHandoff' in result, false, name);
    if (expectedCode !== null) assert.equal(result.code, expectedCode, `${name}: ${JSON.stringify(result)}`);
    assert.match(result.message, /重新确认|重新开始|来源版本/u, name);
    assert.equal(result.message.includes('P-ORPHAN'), false, `${name}: 错误不能带旧片段`);
    assert.equal(result.message.includes('不许擅自过河'), false, `${name}: 错误不能带旧片段`);
    assert.equal(result.message.includes('村正明天回来'), false, `${name}: 错误不能带秘密原文`);
    assert.equal(result.message.includes('巡检在渡口对冯老六说不许擅自过河'), false, `${name}: 错误不能带旧摘要`);
  }
  const afterWork = (await readdir(join(fixture.root, '.writing', 'work'))).filter(name => /^cont-.*\.json$/u.test(name)).sort();
  assert.deepEqual(afterWork, beforeWork, '失败的开拍不留下工作记录');
  assert.equal(await readText(fixture.root, sourcePath), beforeWorld, '失败尝试不改旧沙盘');
});
test('0.2.31 actor-context：只对等同旧闻去重，不因子串误删', () => {
  const built = buildActorPacket({
    actor: '冯老六',
    location: '渡口',
    present: [],
    knowledge: [
      { text: 'A-X-B', acquisition: 'heard', belief: 'believes', memory: 'remembers' },
      { text: 'Y', acquisition: 'heard', belief: 'believes', memory: 'remembers' },
    ],
    priorHeard: [
      { from: '巡检', timing: '旧拍', fragment: 'X' },
      { from: '巡检', timing: '旧拍', fragment: 'Y' },
      { from: '巡检', timing: '旧拍', fragment: 'Y' },
      { from: '阿满', timing: '旧拍', fragment: 'A-X-B' },
    ],
  });
  // A-X-B 含有 X 子串，但不是同一句旧闻；它只能去重它自己，不能抹掉 X。
  assert.equal(built.packet.memories.some(memory => memory.text === 'A-X-B'), true);
  assert.deepEqual(built.packet.priorHeard, [
    { from: '巡检', timing: '旧拍', fragment: 'X' },
  ], '只去等同记忆；A-X-B 不能因含 X 子串去重 X；Y 和其重复旧闻被去重');
});
test('0.2.31 演员旧闻：等同记忆去重、同人去重、他人与主笔信息不泄露', async t => {
  const { fixture, source, sourceWorld } = await baseFixture(t, {
    events: [
      worldEvent(),
      worldEvent({
        id: 'event-2', title: '别走东边', timing: '旧拍二',
        summary: '巡检在渡口对冯老六说别走东边；阿满也在场。',
        effects: ['冯老六听见别走东边'],
        perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '别走东边' }],
      }),
      worldEvent({
        id: 'event-3', title: '别走东边·重复', timing: '旧拍二',
        summary: '巡检在渡口对冯老六说别走东边；阿满也在场。',
        effects: ['冯老六听见别走东边'],
        perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '别走东边' }],
      }),
    ],
    extraTasks: 0,
    chapterText: '巡检在渡口说不许擅自过河。\n',
  });
  await addKnownMemory(fixture, source, '冯老六', '不许擅自过河', '巡检在渡口说不许擅自过河。');
  const handoff = await writeHandoff(fixture, handoffOf(source, sourceWorld, [
    { eventId: 'event-1', holder: '冯老六', from: '巡检' },
    { eventId: 'event-2', holder: '冯老六', from: '巡检' },
    { eventId: 'event-3', holder: '冯老六', from: '巡检' },
  ]));
  const stage = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const current = await stage.begin(fixture.ctx, {});
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(current.stageHandoff.facts.length, 3);
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({
    responses: {
      冯老六: { outcome: 'silent', text: '' },
      阿满: { outcome: 'silent', text: '' },
    },
  });
  const actor = stageActor(host, runtime);
  t.after(() => actor.dispose());
  const exec = execFor(host, fixture);
  const opened = await actor.tool.execute({
    action: 'open', continuationId: current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'now' }],
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const aCall = runtime.calls.find(call => call.actor === '冯老六');
  const bCall = runtime.calls.find(call => call.actor === '阿满');
  assert.ok(aCall && bCall);
  const aPacket = packetOf(aCall);
  const bPacket = packetOf(bCall);
  assert.equal(aPacket.memories.some(memory => memory.text === '不许擅自过河'), true, '等同记忆仍在本人的记忆里 ' + JSON.stringify(aPacket.memories));
  assert.deepEqual(aPacket.priorHeard, [
    { from: '巡检', timing: '旧拍二', fragment: '别走东边' },
  ], '等同旧闻去重；同人重复旧闻只留一条');
  assert.equal(Object.hasOwn(bPacket, 'priorHeard'), false, '他人没被写进别人的旧闻');
  assert.equal(JSON.stringify(bPacket).includes('不许擅自过河'), false);
  assert.equal(JSON.stringify(bPacket).includes('别走东边'), false);
  assert.equal(JSON.stringify(aPacket).includes('event-2'), false);
  assert.equal(JSON.stringify(aPacket).includes('别走东边·重复'), false);
  assert.equal(JSON.stringify(aPacket).includes(source.continuationId), false);
  assert.equal(JSON.stringify(aPacket).includes('巡检早到一步'), false, '演员不拿主笔事实');
  assert.equal(JSON.stringify(aPacket).includes(handoff.sha256), false, '演员不拿选择哈希');
  assert.deepEqual(aPacket.perceived, []);
});
test('0.2.31 交接只在 stageTrialOnly 已登记续写生效；无文件/普通模式/未登记首章照旧', async t => {
  // 无文件：旧行为，不出现 stageHandoff，也不写绑定。
  const plain = await createFixture({
    title: '无交接',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  t.after(plain.cleanup);
  const plainStage = new WritingService({
    author: plain.author, clock: plain.backend.clock, ids: plain.backend.ids, hasher: plain.backend.hasher,
  }, { stageTrialOnly: true });
  const plainBegin = await plainStage.begin(plain.ctx, {});
  assert.equal(plainBegin.ok, true, JSON.stringify(plainBegin));
  assert.equal(Object.hasOwn(plainBegin, 'stageHandoff'), false);
  const plainWork = JSON.parse(await readText(plain.root, `.writing/work/${plainBegin.continuationId}.json`));
  assert.equal(Object.hasOwn(plainWork, 'stageHandoff'), false);
  const plainHost = createFakeDshHost({ root: plain.root });
  t.after(() => plainHost.dispose());
  const plainRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const plainActor = stageActor(plainHost, plainRuntime);
  t.after(() => plainActor.dispose());
  const plainExec = plainHost.exec({ id: plain.ctx.sessionId, session: { id: plain.ctx.sessionId, header: { cwd: plain.root } } });
  const plainOpened = await plainActor.tool.execute({
    action: 'open', continuationId: plainBegin.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, plainExec);
  assert.equal(plainOpened.ok, true, JSON.stringify(plainOpened));
  await plainActor.tool.execute({ action: 'dispatch', sceneId: plainOpened.scene.sceneId }, plainExec);
  const plainPacket = packetOf(plainRuntime.calls.find(call => call.actor === '冯老六'));
  assert.equal(Object.hasOwn(plainPacket, 'priorHeard'), false);

  // 普通模式：即使手放了合法交接文件，也完全按旧行为，不建绑定、不给演员旧闻。
  const { fixture, source, sourceWorld } = await baseFixture(t, { extraTasks: 0 });
  await writeHandoff(fixture, handoffOf(source, sourceWorld, [
    { eventId: 'event-1', holder: '冯老六', from: '巡检' },
  ]));
  const normalBegin = await fixture.service.begin(fixture.ctx, {});
  assert.equal(normalBegin.ok, true, JSON.stringify(normalBegin));
  assert.equal(Object.hasOwn(normalBegin, 'stageHandoff'), false);
  const normalWork = JSON.parse(await readText(fixture.root, `.writing/work/${normalBegin.continuationId}.json`));
  assert.equal(Object.hasOwn(normalWork, 'stageHandoff'), false);
  const normalHost = createFakeDshHost({ root: fixture.root });
  t.after(() => normalHost.dispose());
  apply(normalHost.ctx);
  const normalBeginTool = normalHost.registered.get('writing_begin');
  const normalToolExec = execFor(normalHost, fixture);
  const normalToolBegin = await normalBeginTool.execute({}, normalToolExec);
  assert.equal(normalToolBegin.ok, true, JSON.stringify(normalToolBegin));
  assert.equal(Object.hasOwn(normalToolBegin, 'stageHandoff'), false, '普通 writing_begin 不读交接');
  const normalToolWork = JSON.parse(await readText(fixture.root, `.writing/work/${normalToolBegin.continuationId}.json`));
  assert.equal(Object.hasOwn(normalToolWork, 'stageHandoff'), false, '普通模式不写交接绑定');
  const normalRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const normalActor = createActorTool({
    ctx: normalHost.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 1000,
    maxBeats: 3,
    createRuntime: () => normalRuntime,
  });
  t.after(() => normalActor.dispose());
  const normalExec = execFor(normalHost, fixture);
  const normalOpened = await normalActor.tool.execute({
    action: 'open', continuationId: normalBegin.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }],
      perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '不许擅自过河', basis: '本场听见' }],
    },
  }, normalExec);
  assert.equal(normalOpened.ok, true, JSON.stringify(normalOpened));
  await normalActor.tool.execute({ action: 'dispatch', sceneId: normalOpened.scene.sceneId }, normalExec);
  const normalPacket = packetOf(normalRuntime.calls.find(call => call.actor === '冯老六'));
  assert.equal(Object.hasOwn(normalPacket, 'priorHeard'), false);
  assert.deepEqual(normalPacket.perceived, [{ channel: 'heard', fragment: '不许擅自过河' }], '普通入口照旧按本场感知投递');

  // 未登记首章：stage 工具也不读已登记交接文件。
  const openingRoot = await mkdtemp(join(tmpdir(), 'dsh-handoff-opening-'));
  t.after(() => rm(openingRoot, { recursive: true, force: true }));
  await writeFile(join(openingRoot, '.writing', 'work', 'stage-handoff.json'), '{"broken":true}', 'utf8').catch(async () => {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(openingRoot, '.writing', 'work'), { recursive: true });
    await writeFile(join(openingRoot, '.writing', 'work', 'stage-handoff.json'), '{"broken":true}', 'utf8');
  });
  const openingHost = createFakeDshHost({ root: openingRoot });
  t.after(() => openingHost.dispose());
  const openingRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const openingActor = stageActor(openingHost, openingRuntime);
  t.after(() => openingActor.dispose());
  const openingExec = openingHost.exec({ id: 'opening-session', session: { id: 'opening-session', header: { cwd: openingRoot } } });
  const openingOpened = await openingActor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, openingExec);
  assert.equal(openingOpened.ok, true, JSON.stringify(openingOpened));
  await openingActor.tool.execute({ action: 'dispatch', sceneId: openingOpened.scene.sceneId }, openingExec);
  const openingPacket = packetOf(openingRuntime.calls.find(call => call.actor === '冯老六'));
  assert.equal(Object.hasOwn(openingPacket, 'priorHeard'), false);
});
async function openCurrent(t, { events = [worldEvent()], entries, extraTasks = 0 } = {}) {
  const { fixture, source, sourceWorld } = await baseFixture(t, { events, extraTasks });
  const base = handoffOf(source, sourceWorld, entries ?? [{ eventId: 'event-1', holder: '冯老六', from: '巡检' }]);
  const handoff = await writeHandoff(fixture, base);
  const stage = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const current = await stage.begin(fixture.ctx, {});
  assert.equal(current.ok, true, JSON.stringify(current));
  return { fixture, source, sourceWorld, base, handoff, stage, current };
}

test('0.2.31 交接复核：选版/源/旧沙盘变化后旧场次作废，次拍不混用旧内容', async t => {
  // 任务开始后选版变动：演员开场就要求重新开始。
  const changedAtOpen = await openCurrent(t);
  const changedBase = {
    ...changedAtOpen.base,
    entries: [
      { eventId: 'event-1', holder: '冯老六', from: '巡检' },
      { eventId: 'event-1', holder: '阿满', from: '巡检' },
    ],
  };
  await writeHandoff(changedAtOpen.fixture, changedBase);
  const openedChangedHost = createFakeDshHost({ root: changedAtOpen.fixture.root });
  t.after(() => openedChangedHost.dispose());
  const openedChangedActor = stageActor(openedChangedHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => openedChangedActor.dispose());
  const openedChanged = await openedChangedActor.tool.execute({
    action: 'open', continuationId: changedAtOpen.current.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, execFor(openedChangedHost, changedAtOpen.fixture));
  assert.equal(openedChanged.ok, false, JSON.stringify(openedChanged));
  assert.equal(openedChanged.code, 'stage_handoff_stale', JSON.stringify(openedChanged));
  assert.match(openedChanged.message, /重新开始/u);

  // 首拍之后再改交接：next 必须在派发前拒绝，旧场次作废，不调用新来源。
  const changedBeforeNext = await openCurrent(t);
  const host = createFakeDshHost({ root: changedBeforeNext.fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'speak', text: '冯老六旧拍话' } } });
  const actor = stageActor(host, runtime);
  t.after(() => actor.dispose());
  const exec = execFor(host, changedBeforeNext.fixture);
  const opened = await actor.tool.execute({
    action: 'open', continuationId: changedBeforeNext.current.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'none' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidate = dispatched.rows.find(row => row.actor === '冯老六')?.candidate;
  assert.ok(candidate);
  await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [candidate.candidateId] }, exec);
  const callsBefore = runtime.calls.length;
  await writeHandoff(changedBeforeNext.fixture, {
    ...changedBeforeNext.base,
    entries: [
      { eventId: 'event-1', holder: '冯老六', from: '巡检' },
      { eventId: 'event-1', holder: '阿满', from: '巡检' },
    ],
  });
  const next = await actor.tool.execute({
    action: 'next', sceneId: opened.scene.sceneId,
    views: [{ fromCandidateId: candidate.candidateId, toHolder: '阿满', fragment: '冯老六旧拍', basis: '阿满听见', channel: 'heard' }],
    wake: ['冯老六'],
  }, exec);
  assert.equal(next.ok, false, JSON.stringify(next));
  assert.equal(next.code, 'stage_handoff_stale', JSON.stringify(next));
  assert.match(next.message, /重新开始/u);
  assert.equal(runtime.calls.length, callsBefore, '选版变化不能把新来源发给演员');
  assert.equal(next.message.includes('冯老六旧拍'), false, '错误不带旧文字');
  assert.equal((await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec)).code, 'stage_scene_withdrawn');

  // 旧沙盘改字节/撤回：交接文件未动，次拍也必须拒绝。
  const worldChanged = await openCurrent(t);
  const worldHost = createFakeDshHost({ root: worldChanged.fixture.root });
  t.after(() => worldHost.dispose());
  const worldRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'speak', text: '冯老六旧拍话' } } });
  const worldActor = stageActor(worldHost, worldRuntime);
  t.after(() => worldActor.dispose());
  const worldExec = execFor(worldHost, worldChanged.fixture);
  const worldOpened = await worldActor.tool.execute({
    action: 'open', continuationId: worldChanged.current.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'none' }] },
  }, worldExec);
  assert.equal(worldOpened.ok, true, JSON.stringify(worldOpened));
  const worldDispatched = await worldActor.tool.execute({ action: 'dispatch', sceneId: worldOpened.scene.sceneId }, worldExec);
  assert.equal(worldDispatched.ok, true, JSON.stringify(worldDispatched));
  const worldCandidate = worldDispatched.rows.find(row => row.actor === '冯老六')?.candidate;
  await worldActor.tool.execute({ action: 'select', sceneId: worldOpened.scene.sceneId, candidateIds: [worldCandidate.candidateId] }, worldExec);
  const worldCallsBefore = worldRuntime.calls.length;
  await writeFile(join(worldChanged.fixture.root, '.writing', 'work', `world-cont-${worldChanged.source.continuationId}.json`), `${await readFile(join(worldChanged.fixture.root, '.writing', 'work', `world-cont-${worldChanged.source.continuationId}.json`), 'utf8')}\n`, 'utf8');
  const worldNext = await worldActor.tool.execute({
    action: 'next', sceneId: worldOpened.scene.sceneId,
    views: [{ fromCandidateId: worldCandidate.candidateId, toHolder: '阿满', fragment: '冯老六旧拍', basis: '阿满听见', channel: 'heard' }],
    wake: ['冯老六'],
  }, worldExec);
  assert.equal(worldNext.ok, false, JSON.stringify(worldNext));
  assert.equal(worldNext.code, 'stage_handoff_world_changed', JSON.stringify(worldNext));
  assert.match(worldNext.message, /重新确认/u);
  assert.equal(worldRuntime.calls.length, worldCallsBefore);

  // 删除交接文件：已有任务不能退回旧行为。
  const removed = await openCurrent(t);
  await unlink(join(removed.fixture.root, '.writing', 'work', 'stage-handoff.json'));
  const removedHost = createFakeDshHost({ root: removed.fixture.root });
  t.after(() => removedHost.dispose());
  const removedActor = stageActor(removedHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => removedActor.dispose());
  const removedOpen = await removedActor.tool.execute({
    action: 'open', continuationId: removed.current.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, execFor(removedHost, removed.fixture));
  assert.equal(removedOpen.ok, false, JSON.stringify(removedOpen));
  assert.equal(removedOpen.code, 'stage_handoff_missing', JSON.stringify(removedOpen));
  assert.match(removedOpen.message, /重新开始/u);

  // 改稿：当前前章已变，旧交接不能带进演员材料。
  const revised = await openCurrent(t);
  await writeFile(join(revised.fixture.root, '正文', '第001章-起点.md'), '改稿后的起点。\n', 'utf8');
  const revisedHost = createFakeDshHost({ root: revised.fixture.root });
  t.after(() => revisedHost.dispose());
  const revisedActor = stageActor(revisedHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => revisedActor.dispose());
  await assert.rejects(
    revisedActor.tool.execute({
      action: 'open', continuationId: revised.current.continuationId,
      scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
    }, execFor(revisedHost, revised.fixture)),
    /前章已变化|前章版本|前章/u,
  );
});
test('0.2.31 交接复核：任务后新增交接/源任务消失都要求重新开始', async t => {
  // 任务起点没有交接，后来出现交接：不能中途接上。
  const appeared = await baseFixture(t, { extraTasks: 0 });
  const appearedStage = new WritingService({
    author: appeared.fixture.author, clock: appeared.fixture.backend.clock, ids: appeared.fixture.backend.ids, hasher: appeared.fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const appearedCurrent = await appearedStage.begin(appeared.fixture.ctx, {});
  assert.equal(appearedCurrent.ok, true, JSON.stringify(appearedCurrent));
  await writeHandoff(appeared.fixture, handoffOf(appeared.source, appeared.sourceWorld, [
    { eventId: 'event-1', holder: '冯老六', from: '巡检' },
  ]));
  const appearedHost = createFakeDshHost({ root: appeared.fixture.root });
  t.after(() => appearedHost.dispose());
  const appearedActor = stageActor(appearedHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => appearedActor.dispose());
  const appearedOpen = await appearedActor.tool.execute({
    action: 'open', continuationId: appearedCurrent.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, execFor(appearedHost, appeared.fixture));
  assert.equal(appearedOpen.ok, false, JSON.stringify(appearedOpen));
  assert.equal(appearedOpen.code, 'stage_handoff_changed', JSON.stringify(appearedOpen));
  assert.match(appearedOpen.message, /重新开始/u);

  // 源任务在任务中被删除：不能用旧沙盘继续。 
  const gone = await openCurrent(t);
  await unlink(join(gone.fixture.root, '.writing', 'work', `${gone.source.continuationId}.json`));
  const goneHost = createFakeDshHost({ root: gone.fixture.root });
  t.after(() => goneHost.dispose());
  const goneActor = stageActor(goneHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => goneActor.dispose());
  const goneOpen = await goneActor.tool.execute({
    action: 'open', continuationId: gone.current.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, execFor(goneHost, gone.fixture));
  assert.equal(goneOpen.ok, false, JSON.stringify(goneOpen));
  assert.equal(goneOpen.code, 'stage_handoff_source_unavailable', JSON.stringify(goneOpen));
  assert.match(goneOpen.message, /重新确认/u);
});
test('0.2.31 交接秘密：对本人已揭晓的 heard 才投，未揭晓在拒绝路径已验证', async t => {
  const { fixture, source, sourceWorld } = await baseFixture(t, {
    events: [worldEvent({ revealsSecretIds: ['secret-1'] })],
    anchors: [{
      id: 'secret-1', kind: 'secret', text: '村正明天回来。', basis: '作者只告诉冯老六。',
      revealedTo: ['冯老六'],
    }],
    extraTasks: 0,
  });
  await writeHandoff(fixture, handoffOf(source, sourceWorld, [
    { eventId: 'event-1', holder: '冯老六', from: '巡检' },
  ]));
  const stage = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const current = await stage.begin(fixture.ctx, {});
  assert.equal(current.ok, true, JSON.stringify(current));
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const actor = stageActor(host, runtime);
  t.after(() => actor.dispose());
  const exec = execFor(host, fixture);
  const opened = await actor.tool.execute({
    action: 'open', continuationId: current.continuationId,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  const packet = packetOf(runtime.calls.find(call => call.actor === '冯老六'));
  assert.deepEqual(packet.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
});
test('0.2.32 无来源开场重叠：派发前可重试拒绝，旧闻自动投递，position 不删改', async t => {
  const current = await openCurrent(t);
  const host = createFakeDshHost({ root: current.fixture.root });
  t.after(() => host.dispose());
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const actor = stageActor(host, runtime);
  t.after(() => actor.dispose());
  const exec = execFor(host, current.fixture);
  const overlap = await actor.tool.execute({
    action: 'open', continuationId: current.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now', position: '眼下站在渡口，手还抖。' }],
      perceptions: [{
        holder: '冯老六', channel: 'heard', fragment: '不许擅自过河',
        basis: '上场在渡口听见巡检说不许擅自过河', recognizedFrom: '',
      }],
    },
  }, exec);
  assert.equal(overlap.ok, false, JSON.stringify(overlap));
  assert.equal(overlap.code, 'stage_prior_heard_overlap', JSON.stringify(overlap));
  assert.match(overlap.message, /priorHeard/u);
  assert.match(overlap.message, /position/u);
  assert.match(overlap.message, /perceptions/u);
  assert.match(overlap.message, /reheard/u);
  assert.match(overlap.message, /重试 open/u);
  assert.match(overlap.message, /歧义/u);
  assert.equal(JSON.stringify(overlap).includes('不许擅自过河'), false, '错误不回显原话');
  assert.equal(JSON.stringify(overlap).includes('巡检在渡口对冯老六'), false, '错误不带走旧沙盘摘要');
  assert.equal(JSON.stringify(overlap).includes(current.source.continuationId), false, '错误不带走来源任务 ID');
  assert.equal(runtime.calls.length, 0, '拒绝发生在真正派发前');

  const retried = await actor.tool.execute({
    action: 'open', continuationId: current.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now', position: '刚才听见不许擅自过河，现在站在渡口。' }],
    },
  }, exec);
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.match(retried.priorHeardNote, /priorHeard/u);
  assert.match(retried.priorHeardNote, /position/u);
  const rendered = actor.tool.output.render({}, retried).map(block => block.text).join('\n');
  assert.match(rendered, /旧闻/u);
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: retried.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const packet = packetOf(runtime.calls.find(call => call.actor === '冯老六'));
  assert.equal(packet.situation.doing, '刚才听见不许擅自过河，现在站在渡口。', 'position 不被关键词删改');
  assert.deepEqual(packet.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
  assert.deepEqual(packet.perceived, [], '重试后没有在 perceived 重投');
});
test('0.2.32 同句有在场来源正常交；reheard 显式本场重听；标记不绕过来源校验', async t => {
  // 场上确实有说话人：按原有 recognizedFrom 规则正常交，不算无来源重叠。
  const sourced = await openCurrent(t);
  const sourcedHost = createFakeDshHost({ root: sourced.fixture.root });
  t.after(() => sourcedHost.dispose());
  const sourcedRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const sourcedActor = stageActor(sourcedHost, sourcedRuntime);
  t.after(() => sourcedActor.dispose());
  const sourcedExec = execFor(sourcedHost, sourced.fixture);
  const sourcedSchema = sourcedActor.tool.parameters.properties.scene.properties.perceptions.items.properties;
  assert.equal(sourcedSchema.reheard.type, 'boolean');
  assert.equal(sourcedActor.tool.parameters.properties.views.items.properties.reheard?.type, undefined, 'next 不扩 reheard');
  assert.equal(sourcedActor.tool.parameters.properties.scene.properties.perceptions.items.required.includes('reheard'), false);
  const normalSchemaActor = createActorTool({
    ctx: sourcedHost.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 1000,
    maxBeats: 3,
    createRuntime: () => createFakeActorRuntime({ responses: {} }),
  });
  t.after(() => normalSchemaActor.dispose());
  assert.equal(Object.hasOwn(normalSchemaActor.tool.parameters.properties.scene.properties.perceptions.items.properties, 'reheard'), false);

  const sourcedOpen = await sourcedActor.tool.execute({
    action: 'open', continuationId: sourced.current.continuationId,
    scene: {
      location: '渡口',
      participants: [
        { holder: '冯老六', feedback: 'now' },
        { holder: '巡检', feedback: 'none' },
      ],
      perceptions: [{
        holder: '冯老六', channel: 'heard', fragment: '不许擅自过河',
        basis: '巡检此刻在渡口当面说', recognizedFrom: '巡检',
      }],
    },
  }, sourcedExec);
  assert.equal(sourcedOpen.ok, true, JSON.stringify(sourcedOpen));
  const sourcedDispatched = await sourcedActor.tool.execute({ action: 'dispatch', sceneId: sourcedOpen.scene.sceneId }, sourcedExec);
  assert.equal(sourcedDispatched.ok, true, JSON.stringify(sourcedDispatched));
  const sourcedPacket = packetOf(sourcedRuntime.calls.find(call => call.actor === '冯老六'));
  assert.deepEqual(sourcedPacket.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
  assert.deepEqual(sourcedPacket.perceived, [
    { channel: 'heard', fragment: '不许擅自过河', recognizedFrom: '巡检' },
  ], '有在场来源时旧闻和本场听见可以并存');

  // 无来源但明确标为本场重听：允许，且不属于现场来源推断。
  const marked = await openCurrent(t);
  const markedHost = createFakeDshHost({ root: marked.fixture.root });
  t.after(() => markedHost.dispose());
  const markedRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const markedActor = stageActor(markedHost, markedRuntime);
  t.after(() => markedActor.dispose());
  const markedExec = execFor(markedHost, marked.fixture);
  const markedOpen = await markedActor.tool.execute({
    action: 'open', continuationId: marked.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }],
      perceptions: [{
        holder: '冯老六', channel: 'heard', fragment: '不许擅自过河',
        basis: '本场又听见同一句，来源不明', recognizedFrom: '', reheard: true,
      }],
    },
  }, markedExec);
  assert.equal(markedOpen.ok, true, JSON.stringify(markedOpen));
  const markedDispatched = await markedActor.tool.execute({ action: 'dispatch', sceneId: markedOpen.scene.sceneId }, markedExec);
  assert.equal(markedDispatched.ok, true, JSON.stringify(markedDispatched));
  const markedPacket = packetOf(markedRuntime.calls.find(call => call.actor === '冯老六'));
  assert.deepEqual(markedPacket.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
  assert.deepEqual(markedPacket.perceived, [{ channel: 'heard', fragment: '不许擅自过河' }]);

  // reheard 不能绕过原有来源校验：来源不在场仍拒绝。
  const bad = await openCurrent(t);
  const badHost = createFakeDshHost({ root: bad.fixture.root });
  t.after(() => badHost.dispose());
  const badRuntime = createFakeActorRuntime({ responses: {} });
  const badActor = stageActor(badHost, badRuntime);
  t.after(() => badActor.dispose());
  const badOpen = await badActor.tool.execute({
    action: 'open', continuationId: bad.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }],
      perceptions: [{
        holder: '冯老六', channel: 'heard', fragment: '不许擅自过河',
        basis: '本场又听见同一句', recognizedFrom: '巡检', reheard: true,
      }],
    },
  }, execFor(badHost, bad.fixture));
  assert.equal(badOpen.ok, false, JSON.stringify(badOpen));
  assert.equal(badOpen.code, 'stage_perception_invalid', JSON.stringify(badOpen));
  assert.equal(JSON.stringify(badOpen).includes('不许擅自过河'), false);
  assert.equal(badRuntime.calls.length, 0);

  // reheard 只用于 heard；不能拿它绕过渠道校验。
  const wrongChannel = await openCurrent(t);
  const wrongHost = createFakeDshHost({ root: wrongChannel.fixture.root });
  t.after(() => wrongHost.dispose());
  const wrongActor = stageActor(wrongHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => wrongActor.dispose());
  const wrongOpen = await wrongActor.tool.execute({
    action: 'open', continuationId: wrongChannel.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }],
      perceptions: [{
        holder: '冯老六', channel: 'saw', fragment: '不许擅自过河',
        basis: '本场看见', reheard: true,
      }],
    },
  }, execFor(wrongHost, wrongChannel.fixture));
  assert.equal(wrongOpen.ok, false, JSON.stringify(wrongOpen));
  assert.equal(wrongOpen.code, 'stage_perception_invalid', JSON.stringify(wrongOpen));
});
test('0.2.32 边界保持：next 新说同句、同句不同人、不同片段、未选场记不被误拦', async t => {
  // next 中真正新说的同句：不扩到 next，正常转送并进入 perceived。
  const nextCase = await openCurrent(t, { entries: [{ eventId: 'event-1', holder: '阿满', from: '巡检' }] });
  const nextHost = createFakeDshHost({ root: nextCase.fixture.root });
  t.after(() => nextHost.dispose());
  const nextRuntime = createFakeActorRuntime({
    responses: { 冯老六: { outcome: 'speak', text: '不许擅自过河' }, 阿满: { outcome: 'silent', text: '' } },
  });
  const nextActor = stageActor(nextHost, nextRuntime);
  t.after(() => nextActor.dispose());
  const nextExec = execFor(nextHost, nextCase.fixture);
  const nextOpened = await nextActor.tool.execute({
    action: 'open', continuationId: nextCase.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'later' }],
    },
  }, nextExec);
  assert.equal(nextOpened.ok, true, JSON.stringify(nextOpened));
  const nextDispatched = await nextActor.tool.execute({ action: 'dispatch', sceneId: nextOpened.scene.sceneId }, nextExec);
  assert.equal(nextDispatched.ok, true, JSON.stringify(nextDispatched));
  const speaker = nextDispatched.rows.find(row => row.actor === '冯老六')?.candidate;
  assert.ok(speaker);
  await nextActor.tool.execute({ action: 'select', sceneId: nextOpened.scene.sceneId, candidateIds: [speaker.candidateId] }, nextExec);
  const next = await nextActor.tool.execute({
    action: 'next', sceneId: nextOpened.scene.sceneId,
    views: [{ fromCandidateId: speaker.candidateId, toHolder: '阿满', fragment: '不许擅自过河', basis: '阿满听见', channel: 'heard' }],
    wake: ['阿满'],
  }, nextExec);
  assert.equal(next.ok, true, JSON.stringify(next));
  const nextPacket = packetOf(nextRuntime.calls.find(call => call.actor === '阿满'));
  assert.deepEqual(nextPacket.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
  assert.deepEqual(nextPacket.perceived, [{ channel: 'heard', fragment: '不许擅自过河' }]);

  // 同句不同人：阿满没有旧闻选择，冯老六的旧闻不拦阿满的开场感知。
  const otherPerson = await openCurrent(t);
  const otherHost = createFakeDshHost({ root: otherPerson.fixture.root });
  t.after(() => otherHost.dispose());
  const otherActor = stageActor(otherHost, createFakeActorRuntime({ responses: {} }));
  t.after(() => otherActor.dispose());
  const otherOpened = await otherActor.tool.execute({
    action: 'open', continuationId: otherPerson.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'now' }],
      perceptions: [{ holder: '阿满', channel: 'heard', fragment: '不许擅自过河', basis: '本场听见', recognizedFrom: '' }],
    },
  }, execFor(otherHost, otherPerson.fixture));
  assert.equal(otherOpened.ok, true, JSON.stringify(otherOpened));

  // 不同片段且属于未选场记：不能按关键词/旧沙盘任意匹配拦住本次开场。
  const different = await openCurrent(t, {
    events: [
      worldEvent(),
      worldEvent({
        id: 'event-2', title: '未选场记', timing: '旧拍二',
        summary: '巡检在渡口对冯老六说别走东边；阿满也在场。',
        effects: ['冯老六听见别走东边'],
        perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '别走东边' }],
      }),
    ],
    entries: [{ eventId: 'event-1', holder: '冯老六', from: '巡检' }],
  });
  const diffHost = createFakeDshHost({ root: different.fixture.root });
  t.after(() => diffHost.dispose());
  const diffRuntime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  const diffActor = stageActor(diffHost, diffRuntime);
  t.after(() => diffActor.dispose());
  const diffExec = execFor(diffHost, different.fixture);
  const diffOpened = await diffActor.tool.execute({
    action: 'open', continuationId: different.current.continuationId,
    scene: {
      location: '渡口',
      participants: [{ holder: '冯老六', feedback: 'now' }],
      perceptions: [{ holder: '冯老六', channel: 'heard', fragment: '别走东边', basis: '本场听见', recognizedFrom: '' }],
    },
  }, diffExec);
  assert.equal(diffOpened.ok, true, JSON.stringify(diffOpened));
  const diffDispatched = await diffActor.tool.execute({ action: 'dispatch', sceneId: diffOpened.scene.sceneId }, diffExec);
  assert.equal(diffDispatched.ok, true, JSON.stringify(diffDispatched));
  const diffPacket = packetOf(diffRuntime.calls.find(call => call.actor === '冯老六'));
  assert.deepEqual(diffPacket.priorHeard, [
    { from: '巡检', timing: '前章略去的那一拍', fragment: '不许擅自过河' },
  ]);
  assert.deepEqual(diffPacket.perceived, [{ channel: 'heard', fragment: '别走东边' }]);
});