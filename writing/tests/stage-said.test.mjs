/**
 * 0.2.36：旧任务显式 speech 与 v3 交接 said。
 * 只用编号夹具与确定性替身；不调用模型、不写正文。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { WritingService } from '../dist/application/writing-service.js';
import { runWorldSandbox } from '../dist/application/world-sandbox.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { parseKnowledgeRecord, parseKnowledgeRecords, applyKnowledgeChanges } from '../dist/domain/knowledge.js';
import { parseStageHandoff, resolveStageHandoff } from '../dist/domain/stage-handoff.js';
import { parseWorldSandbox, proposeWorldEvent, emptyWorldSandbox, establishWorldEvent, summarizeWorldSandbox } from '../dist/domain/world-sandbox.js';
import { createFixture } from './support/fixtures.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';

const STORE = '掌柜';
const MAGISTRATE = '县令';
const CLERK = '书吏';
const OTHER = '阿满';
const FULL = '昨晚是我店里的伙计收的铺。他叫余茂春。';
const FIRST = '昨晚是我店里的伙计收的铺。';
const TELL2 = '掌柜只说是他店里的伙计，没说叫什么。';
const TELL3 = '大人说，你只说那人是店里的伙计，没说叫什么。';
const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const textJson = value => `${JSON.stringify(value, null, 2)}\n`;

function event(id, title, summary, timing, holders, perceptions) {
  return {
    id, node: `node-${id}`, title, summary, timing, cause: `${title}的由来`,
    effects: [], scope: { holders }, status: 'established',
    conflictsWith: [], resolvesAnchorIds: [], revealsSecretIds: [],
    perceptions, createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function sourceWorld({ withSpeech = true, timing = '掌柜退下前', summary = `掌柜向县令说：“${FULL}”`, effects = [] } = {}) {
  const store = event(
    'event-1', '掌柜禀报', summary, timing, [STORE, MAGISTRATE],
    [{ holder: MAGISTRATE, channel: 'heard', fragment: FIRST }],
  );
  store.effects = effects;
  if (withSpeech) store.speech = [{ id: 'S01', speaker: STORE, text: FULL }];
  return {
    version: 1,
    anchors: [],
    events: [
      store,
      event('event-2', '县令告诉书吏', `县令告诉书吏：“${TELL2}”`, '掌柜退下后', [MAGISTRATE, CLERK],
        [{ holder: CLERK, channel: 'heard', fragment: TELL2 }]),
      event('event-3', '书吏转告掌柜', `书吏转告掌柜：“${TELL3}”`, '紧接着', [CLERK, STORE],
        [{ holder: STORE, channel: 'heard', fragment: TELL3 }]),
    ],
  };
}

function handoffOf(source, worldText, entries, extra = {}, version = 3) {
  return {
    version,
    projectId: source.project.projectId,
    branchId: source.branch.id,
    chapterId: source.predecessor.chapterId,
    revisionId: source.predecessor.revisionId,
    sourceContinuationId: source.continuationId,
    worldSha256: digest(worldText),
    entries,
    ...(version === 3 ? { said: [{ eventId: 'event-1', speechId: 'S01' }] } : {}),
    ...extra,
  };
}

async function writeJson(root, path, value) {
  const text = textJson(value);
  await writeFile(join(root, ...path.split('/')), text, 'utf8');
  return text;
}

async function readIndex(fixture) {
  return JSON.parse(await readFile(join(fixture.root, '.writing', 'project.json'), 'utf8'));
}

async function writeIndex(fixture, index) {
  await writeJson(fixture.root, '.writing/project.json', index);
}

async function addKnowledge(fixture, input) {
  const index = await readIndex(fixture);
  const chapterId = input.chapterId ?? index.chapters[0].id;
  const chapter = index.chapters.find(item => item.id === chapterId);
  if (!input.allowMissingChapter) assert.ok(chapter, `missing chapter ${chapterId}`);
  const quote = input.quote ?? '掌柜把昨夜的事向县令禀了一遍，便退了出去。';
  const record = {
    recordId: input.recordId,
    kind: 'knowledge',
    knowledgeId: input.knowledgeId ?? input.recordId,
    branchId: input.branchId === null ? undefined : (input.branchId ?? chapter?.branchId ?? 'main'),
    holder: input.holder ?? STORE,
    content: input.content ?? '我曾向县令禀报昨夜的事。',
    acquisition: input.acquisition ?? 'witnessed',
    belief: input.belief ?? 'believes',
    memory: input.memory ?? 'remembers',
    ...(input.perceivedText === null
      ? {}
      : { perceivedText: input.perceivedText ?? '掌柜把昨夜的事向县令禀了一遍' }),
    ...(input.speechId === null ? {} : { speechId: input.speechId ?? 'S01' }),
    ...(input.speechEventId === null ? {} : { speechEventId: input.speechEventId ?? 'event-1' }),
    ...(input.speechContinuationId === null
      ? {}
      : { speechContinuationId: input.speechContinuationId ?? fixture.__sourceContinuationId }),
    topics: input.topics ?? ['旧事'],
    basis: input.basis ?? {
      chapterId,
      revisionId: input.revisionId ?? chapter?.revisionId ?? digest('missing-chapter'),
      quote,
    },
    ...(input.previousRecordId === undefined ? {} : { previousRecordId: input.previousRecordId }),
  };
  if (record.branchId === undefined) delete record.branchId;
  index.knowledgeRecords = [...(index.knowledgeRecords ?? []), record];
  await writeIndex(fixture, index);
}

async function addChapter(fixture, { id, order, fileName, text, branchId = 'main' }) {
  const file = `正文/${fileName}`;
  await writeFile(join(fixture.root, ...file.split('/')), text, 'utf8');
  const index = await readIndex(fixture);
  index.chapters.push({
    id,
    branchId,
    order,
    title: fileName.replace(/\.md$/u, ''),
    file,
    revisionId: digest(text),
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00.000Z',
  });
  await writeIndex(fixture, index);
}

async function baseFixture(t, { world = sourceWorld(), extraTasks = 0, chapters } = {}) {
  const fixture = await createFixture({
    title: '掌柜旧话',
    branches: [{
      id: 'main', title: '正文', dir: '正文',
      chapters: chapters ?? { '第001章.md': '掌柜把昨夜的事向县令禀了一遍，便退了出去。\n\n书吏这才进来，摊开簿子：“大人，昨晚收铺的那人叫什么？”\n' },
    }],
  });
  t.after(fixture.cleanup);
  const source = await fixture.service.begin(fixture.ctx, {});
  assert.equal(source.ok, true, JSON.stringify(source));
  fixture.__sourceContinuationId = source.continuationId;
  const worldText = await writeJson(fixture.root, `.writing/work/world-cont-${source.continuationId}.json`, world);
  const extras = [];
  for (let i = 0; i < extraTasks; i += 1) {
    const extra = await fixture.service.begin(fixture.ctx, {});
    assert.equal(extra.ok, true, JSON.stringify(extra));
    extras.push(extra);
    await writeJson(fixture.root, `.writing/work/world-cont-${extra.continuationId}.json`, {
      version: 1, anchors: [], events: [event(`event-other-${i}`, `另一版${i}`, `另一版${i}`, `时点${i}`, [STORE], [])],
    });
  }
  return { fixture, source, worldText, extras };
}

function defaultEntries() {
  return [
    { eventId: 'event-1', holder: MAGISTRATE, channel: 'heard', from: STORE },
    { eventId: 'event-2', holder: CLERK, channel: 'heard', from: MAGISTRATE },
    { eventId: 'event-3', holder: STORE, channel: 'heard', from: CLERK },
  ];
}

async function beginCurrent(t, {
  world,
  entries = defaultEntries(),
  handoffExtra = {},
  worldText,
  extraTasks = 0,
  version = 3,
  chapters,
} = {}) {
  const base = await baseFixture(t, { world, extraTasks, chapters });
  const handoff = handoffOf(base.source, worldText ?? base.worldText, entries, handoffExtra, version);
  const handoffText = await writeJson(base.fixture.root, '.writing/work/stage-handoff.json', handoff);
  const stage = new WritingService({
    author: base.fixture.author,
    clock: base.fixture.backend.clock,
    ids: base.fixture.backend.ids,
    hasher: base.fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const current = await stage.begin(base.fixture.ctx, {});
  return { ...base, handoff, handoffText, stage, current };
}

async function actorPackets(t, fixture, current, holders = [STORE, MAGISTRATE, CLERK, OTHER]) {
  assert.equal(current.ok, true, JSON.stringify(current));
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  apply(host.ctx, { stageTrialOnly: true });
  const runtime = createFakeActorRuntime({
    responses: Object.fromEntries(holders.map(holder => [holder, { outcome: 'silent', text: '' }])),
  });
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 4,
    timeoutMs: 2000,
    maxBeats: 2,
    stageTrialOnly: true,
    createRuntime: () => runtime,
  });
  t.after(() => actor.dispose());
  const exec = host.exec({
    id: 'stage-said-session',
    session: { id: 'stage-said-session', header: { cwd: fixture.root } },
  });
  const opened = await actor.tool.execute({
    action: 'open',
    continuationId: current.continuationId,
    scene: {
      location: '县衙',
      participants: holders.map(holder => ({ holder, feedback: 'now' })),
    },
  }, exec);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  return {
    packets: Object.fromEntries(runtime.calls.map(call => [call.actor, packetOf(call)])),
    calls: runtime.calls,
  };
}

async function priorSaidFor(stage, fixture, current, actor = STORE) {
  const result = await stage.queryStagePriorSaid(fixture.ctx, {
    continuationId: current.continuationId,
    actor,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.priorSaid;
}

function expectedPacket(actor, present, prior, extra = {}) {
  return {
    version: 1,
    actor,
    situation: { location: '县衙', present },
    memories: [],
    relationships: [],
    ...prior,
    perceived: [],
    ...extra,
  };
}

test('0.2.36 v3 交还本人原话：掌柜同时收到自己的完整原话和书吏转述', async t => {
  const { fixture, current } = await beginCurrent(t);
  const { packets } = await actorPackets(t, fixture, current);
  assert.equal(JSON.stringify(packets[STORE]), JSON.stringify(expectedPacket(
    STORE, [MAGISTRATE, CLERK, OTHER],
    {
      priorHeard: [{ from: CLERK, timing: '紧接着', fragment: TELL3 }],
      priorSaid: [{ timing: '掌柜退下前', text: FULL }],
    },
  )));
  assert.equal(JSON.stringify(packets[MAGISTRATE]), JSON.stringify(expectedPacket(
    MAGISTRATE, [STORE, CLERK, OTHER],
    { priorHeard: [{ from: STORE, timing: '掌柜退下前', fragment: FIRST }] },
  )));
  assert.equal(JSON.stringify(packets[CLERK]), JSON.stringify(expectedPacket(
    CLERK, [STORE, MAGISTRATE, OTHER],
    { priorHeard: [{ from: MAGISTRATE, timing: '掌柜退下后', fragment: TELL2 }] },
  )));
  assert.equal(JSON.stringify(packets[OTHER]), JSON.stringify(expectedPacket(
    OTHER, [STORE, MAGISTRATE, CLERK], {},
  )));
});

test('0.2.36 只有旧摘要/无 speech 时保持旧行为，不自动补 priorSaid', async t => {
  const world = sourceWorld({
    withSpeech: false,
    summary: '掌柜把昨夜的事向县令禀了一遍，便退了出去。',
    effects: [FIRST],
  });
  const { fixture, current } = await beginCurrent(t, { world, version: 2 });
  assert.equal(current.ok, true, JSON.stringify(current));
  const { packets } = await actorPackets(t, fixture, current);
  assert.equal(Object.hasOwn(packets[STORE], 'priorSaid'), false);
  assert.deepEqual(packets[STORE].priorHeard, [
    { from: CLERK, timing: '紧接着', fragment: TELL3 },
  ]);
  assert.equal(JSON.stringify(packets[STORE]).includes(FULL), false);
  assert.equal(JSON.stringify(current).includes(FULL), false, '开场字段不补出完整旧话');
  assert.equal(JSON.stringify(packets[OTHER]), JSON.stringify(expectedPacket(
    OTHER, [STORE, MAGISTRATE, CLERK], {},
  )));
});

test('0.2.36 空知识库可投；否定内容不挡，忘记说过后整条链抑制', async t => {
  const { fixture, current, stage } = await beginCurrent(t);
  const expected = [{ timing: '掌柜退下前', text: FULL }];
  assert.deepEqual(await priorSaidFor(stage, fixture, current), expected, '空知识库没有限制');
  await addKnowledge(fixture, {
    recordId: 'K01', memory: 'remembers', belief: 'rejects',
  });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), expected, '否定内容不等于忘记说过');
  await addKnowledge(fixture, {
    recordId: 'K01-2', knowledgeId: 'K01', previousRecordId: 'K01', memory: 'forgot',
    speechId: null, speechEventId: null, speechContinuationId: null,
  });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), [], '后续遗忘未重复关联也要拦住');
});

test('0.2.36 关联来源待核时抑制，不把读不到当没有链', async t => {
  const { fixture, current, stage } = await beginCurrent(t);
  assert.equal((await priorSaidFor(stage, fixture, current)).length, 1);
  await addKnowledge(fixture, {
    recordId: 'K-stale', memory: 'remembers', revisionId: digest('wrong-revision'),
  });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), []);
});

test('0.2.36 关联缺损不得当原本没有链', async t => {
  const { fixture, current, stage } = await beginCurrent(t);
  await addKnowledge(fixture, {
    recordId: 'K-partial', memory: 'remembers', speechEventId: null, speechContinuationId: null,
  });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), []);
});

test('0.2.36 限制所在章节缺失时不得当成没有链', async t => {
  const { fixture, current, stage } = await beginCurrent(t);
  await addKnowledge(fixture, {
    recordId: 'K-missing-chapter', chapterId: 'chapter-missing', allowMissingChapter: true,
    memory: 'remembers',
  });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), []);
});

test('0.2.36 角色各说各的，priorSaid 不串人', async t => {
  const world = sourceWorld({ timing: '前章略去的那一拍' });
  world.events[0].speech.push({ id: 'S02', speaker: MAGISTRATE, text: '县令的旧话。' });
  const { fixture, current, stage } = await beginCurrent(t, {
    world,
    handoffExtra: {
      said: [
        { eventId: 'event-1', speechId: 'S02' },
        { eventId: 'event-1', speechId: 'S01' },
      ],
    },
  });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.deepEqual(await priorSaidFor(stage, fixture, current, STORE), [
    { timing: '前章略去的那一拍', text: FULL },
  ]);
  assert.deepEqual(await priorSaidFor(stage, fixture, current, MAGISTRATE), [
    { timing: '前章略去的那一拍', text: '县令的旧话。' },
  ]);
  assert.deepEqual(await priorSaidFor(stage, fixture, current, CLERK), []);
});

test('0.2.36 无关任务/事件/人物/支线/发言的限制不误挡', async t => {
  const { fixture, current, stage, extras } = await beginCurrent(t, { extraTasks: 1 });
  await addKnowledge(fixture, { recordId: 'K-other-task', memory: 'forgot', speechContinuationId: extras[0].continuationId });
  await addKnowledge(fixture, { recordId: 'K-other-event', memory: 'forgot', speechEventId: 'event-2' });
  await addKnowledge(fixture, { recordId: 'K-other-holder', memory: 'forgot', holder: CLERK });
  await addKnowledge(fixture, { recordId: 'K-other-branch', memory: 'forgot', branchId: 'side' });
  await addKnowledge(fixture, { recordId: 'K-other-speech', memory: 'forgot', speechId: 'S99' });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), [{ timing: '掌柜退下前', text: FULL }]);
});

test('0.2.36 旧任务追加无关事件并换世界哈希后，原限制仍按稳定身份生效', async t => {
  const { fixture, source, current, stage, handoff } = await beginCurrent(t);
  await addKnowledge(fixture, { recordId: 'K-stays', memory: 'forgot' });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), []);
  const worldPath = join(fixture.root, '.writing', 'work', `world-cont-${source.continuationId}.json`);
  const worldFile = JSON.parse(await readFile(worldPath, 'utf8'));
  const parsed = parseWorldSandbox(worldFile);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  const proposed = proposeWorldEvent(parsed.sandbox, {
    id: 'event-4', node: 'node-4', title: '追加事件', summary: '县令随后离场。', timing: '再后',
    cause: '事情说完', scope: { holders: [MAGISTRATE] }, perceptions: [],
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  const established = establishWorldEvent(proposed.sandbox, 'event-4');
  assert.equal(established.ok, true, JSON.stringify(established));
  const newWorldText = textJson(established.sandbox);
  await writeFile(worldPath, newWorldText, 'utf8');
  const newHandoff = structuredClone(handoff);
  newHandoff.worldSha256 = digest(newWorldText);
  await writeJson(fixture.root, '.writing/work/stage-handoff.json', newHandoff);
  const stage2 = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const current2 = await stage2.begin(fixture.ctx, {});
  assert.equal(current2.ok, true, JSON.stringify(current2));
  const result = await stage2.queryStagePriorSaid(fixture.ctx, {
    continuationId: current2.continuationId, actor: STORE,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.priorSaid, []);
});

test('0.2.36 world speech 在解析/追加事件/写入/摘要中保留，公开摘要不新增透传', async t => {
  const { fixture, source, worldText } = await baseFixture(t);
  const parsed = parseWorldSandbox(JSON.parse(worldText));
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.deepEqual(parsed.sandbox.events[0].speech, [{ id: 'S01', speaker: STORE, text: FULL }]);
  const proposed = proposeWorldEvent(parsed.sandbox, {
    id: 'event-4', node: 'node-4', title: '追加事件', summary: '县令随后离场。', timing: '再后',
    cause: '事情说完', scope: { holders: [MAGISTRATE] }, perceptions: [],
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  let sandbox = proposed.sandbox;
  const established = establishWorldEvent(sandbox, 'event-4');
  assert.equal(established.ok, true, JSON.stringify(established));
  sandbox = established.sandbox;
  const reloaded = parseWorldSandbox(JSON.parse(JSON.stringify(sandbox)));
  assert.equal(reloaded.ok, true, JSON.stringify(reloaded));
  assert.deepEqual(reloaded.sandbox.events[0].speech, [{ id: 'S01', speaker: STORE, text: FULL }]);
  assert.equal(Object.hasOwn(summarizeWorldSandbox(sandbox).established.find(item => item.id === 'event-1'), 'speech'), false);
  const anchored = await runWorldSandbox(fixture.ctx, {
    continuationId: source.continuationId, action: 'anchor', kind: 'direction', text: '方向', basis: '作者',
  }, '2026-01-01T00:00:00.000Z', async () => ({ ok: true }));
  assert.equal(anchored.ok, true, JSON.stringify(anchored));
  assert.equal(Object.hasOwn(anchored.sandbox.established.find(item => item.id === 'event-1'), 'speech'), false);
  const after = parseWorldSandbox(JSON.parse(await readFile(join(fixture.root, '.writing', 'work', `world-cont-${source.continuationId}.json`), 'utf8')));
  assert.equal(after.ok, true, JSON.stringify(after));
  assert.deepEqual(after.sandbox.events[0].speech, [{ id: 'S01', speaker: STORE, text: FULL }]);
});

test('0.2.36 knowledge 关联读写往返，其他更新不丢失限制字段', () => {
  const baselineRecord = {
    recordId: 'r1', knowledgeId: 'K-r1', kind: 'knowledge', holder: STORE, branchId: 'main',
    content: '曾经禀告', speechId: 'S01', acquisition: 'witnessed', belief: 'unknown', memory: 'forgot',
    basis: { chapterId: 'ch-main-001', revisionId: digest('rev'), quote: '掌柜把昨夜的事向县令禀了一遍，便退了出去。' },
  };
  const baseline = parseKnowledgeRecord(baselineRecord);
  assert.equal(baseline.ok, true, JSON.stringify(baseline));
  assert.equal(baseline.record.speechId, 'S01');
  const completeRecord = {
    ...baselineRecord,
    recordId: 'r2', knowledgeId: 'K-r2', speechEventId: 'event-1', speechContinuationId: 'cont-old',
    perceivedText: '掌柜把昨夜的事向县令禀了一遍',
  };
  const parsed = parseKnowledgeRecords([completeRecord]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  const serialized = parseKnowledgeRecords(JSON.parse(JSON.stringify(parsed.records)));
  assert.equal(serialized.ok, true, JSON.stringify(serialized));
  assert.deepEqual(serialized.records[0].speechId, 'S01');
  assert.deepEqual(serialized.records[0].speechEventId, 'event-1');
  assert.deepEqual(serialized.records[0].speechContinuationId, 'cont-old');
  const applied = applyKnowledgeChanges(parsed.records, [{
    holder: CLERK, content: '县令只说了第一句。', acquisition: 'heard', basisQuote: '书吏这才进来',
  }], { chapterId: 'ch-main-001', revisionId: digest('rev'), quote: '书吏这才进来' }, 'main', () => 'r3');
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.records.find(item => item.recordId === 'r2').speechContinuationId, 'cont-old');
});

test('0.2.36 v3 协议只引用、v2原样、v3匿名条目可解析且可解析旧听闻', () => {
  const base = {
    version: 3, projectId: 'P', branchId: 'main', chapterId: 'ch-main-001',
    revisionId: digest('rev'), sourceContinuationId: 'cont-old', worldSha256: digest('world'),
    entries: [{ eventId: 'event-1', holder: MAGISTRATE, channel: 'heard', from: STORE }],
    said: [{ eventId: 'event-1', speechId: 'S01' }],
  };
  const parsed = parseStageHandoff(base);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.deepEqual(parsed.handoff.said, [{ eventId: 'event-1', speechId: 'S01' }]);
  const extras = [
    ['speaker', MAGISTRATE], ['holder', MAGISTRATE], ['text', FULL], ['timing', 't'],
    ['memory', 'forgot'], ['knowledgeRef', 'K01'], ['limit', 'none'],
  ];
  for (const [field, value] of extras) {
    const forged = structuredClone(base);
    forged.said[0][field] = value;
    const rejected = parseStageHandoff(forged);
    assert.equal(rejected.ok, false, field);
    assert.equal(rejected.code, 'stage_handoff_invalid', field);
    if (field === 'text') assert.equal(rejected.message.includes(FULL), false, '错误信息不回显旧话');
  }
  const v2 = structuredClone(base);
  v2.version = 2;
  delete v2.said;
  assert.equal(parseStageHandoff(v2).ok, true);
  const v3half = structuredClone(base);
  v3half.entries = [{ eventId: 'event-1', holder: MAGISTRATE, channel: 'half_heard' }];
  v3half.said = [];
  assert.equal(parseStageHandoff(v3half).ok, true);
  const missingSaid = structuredClone(base);
  delete missingSaid.said;
  assert.equal(parseStageHandoff(missingSaid).ok, false);
  const duplicated = structuredClone(base);
  duplicated.said.push({ eventId: 'event-1', speechId: 'S01' });
  assert.equal(parseStageHandoff(duplicated).ok, false);
});

test('0.2.36 v3 解析器继续接受匿名半句，旧 v2 语义不受影响', () => {
  const world = sourceWorld({
    withSpeech: false, summary: '掌柜把昨夜的事向县令禀了一遍，便退了出去。', effects: [FIRST], timing: '方才',
  });
  world.events[0].perceptions = [{ holder: MAGISTRATE, channel: 'half_heard', fragment: FIRST }];
  const parsedWorld = parseWorldSandbox(world);
  assert.equal(parsedWorld.ok, true, JSON.stringify(parsedWorld));
  const handoff = {
    version: 3, projectId: 'P', branchId: 'main', chapterId: 'ch-main-001',
    revisionId: digest('rev'), sourceContinuationId: 'cont-old', worldSha256: digest('world'),
    entries: [{ eventId: 'event-1', holder: MAGISTRATE, channel: 'half_heard' }], said: [],
  };
  const parsedHandoff = parseStageHandoff(handoff);
  assert.equal(parsedHandoff.ok, true, JSON.stringify(parsedHandoff));
  const resolved = resolveStageHandoff(parsedHandoff.handoff, parsedWorld.sandbox);
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  assert.deepEqual(resolved.resolved.priorHeard.get(MAGISTRATE), [
    { channel: 'half_heard', timing: '方才', fragment: FIRST },
  ]);
});

test('0.2.36 未选/未消费旧话不新增透传，状态、开场与错误都不带', async t => {
  const secret = '不应透传的未选原话。';
  const world = sourceWorld({
    summary: '掌柜把昨夜的事向县令禀了一遍，便退了出去。', effects: [FIRST],
  });
  world.events[0].speech.push({ id: 'S02', speaker: STORE, text: secret });
  const { fixture, source, current, stage } = await beginCurrent(t, { world });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(JSON.stringify(current).includes(FULL), false, '主笔开场不新增传全话');
  assert.equal(JSON.stringify(current).includes(secret), false, '未选原话不传');
  const status = await runWorldSandbox(fixture.ctx, {
    continuationId: source.continuationId, action: 'status',
  }, '2026-01-01T00:00:00.000Z', async () => ({ ok: true }));
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.equal(JSON.stringify(status).includes(FULL), false);
  assert.equal(JSON.stringify(status).includes(secret), false);
  assert.equal(Object.hasOwn(status.sandbox.established.find(item => item.id === 'event-1'), 'speech'), false);
  const { packets } = await actorPackets(t, fixture, current);
  assert.deepEqual(packets[STORE].priorSaid, [{ timing: '掌柜退下前', text: FULL }]);
  assert.equal(JSON.stringify(packets[STORE]).includes(secret), false);
  assert.equal(JSON.stringify(packets[MAGISTRATE]).includes(secret), false);
  assert.equal(JSON.stringify(packets[CLERK]).includes(secret), false);
  assert.equal(JSON.stringify(packets[OTHER]).includes(secret), false);
  const atCurrent = await stage.queryStagePriorSaid(fixture.ctx, {
    continuationId: current.continuationId, actor: STORE,
  });
  assert.equal(atCurrent.ok, true);
});

test('0.2.36 显式发言绑定时不能把听闻来源改成另一个在场者', async t => {
  const world = sourceWorld();
  world.events[0].scope.holders = [STORE, MAGISTRATE, OTHER];
  world.events[0].summary += '阿满也在场。';
  const entries = defaultEntries().map(item => item.eventId === 'event-1' && item.holder === MAGISTRATE
    ? { ...item, from: OTHER }
    : item);
  const { current } = await beginCurrent(t, { world, entries });
  assert.equal(current.ok, false, JSON.stringify(current));
  assert.equal(current.code, 'stage_handoff_entry_invalid');
});

test('0.2.36 显式发言同样受秘密、时点和事件状态约束', async t => {
  const secret = sourceWorld();
  secret.anchors = [{
    id: 'secret-1', kind: 'secret', text: '不能让掌柜知道的事。', basis: '作者保留', revealedTo: [MAGISTRATE],
  }];
  secret.events[0].revealsSecretIds = ['secret-1'];
  const hidden = await beginCurrent(t, { world: secret });
  assert.equal(hidden.current.ok, false, JSON.stringify(hidden.current));
  assert.equal(hidden.current.code, 'stage_handoff_entry_invalid');

  const namedTiming = await beginCurrent(t, { world: sourceWorld({ timing: '掌柜退下前，县令在场' }) });
  assert.equal(namedTiming.current.ok, false, JSON.stringify(namedTiming.current));
  const textTiming = await beginCurrent(t, { world: sourceWorld({ timing: `掌柜退下前：${FULL}` }) });
  assert.equal(textTiming.current.ok, false, JSON.stringify(textTiming.current));

  for (const status of ['withdrawn', 'hypothesis']) {
    const world = sourceWorld();
    world.events[0].status = status;
    const done = await beginCurrent(t, { world, entries: defaultEntries().slice(1) });
    assert.equal(done.current.ok, false, status);
    assert.equal(done.current.code, 'stage_handoff_entry_invalid', status);
  }
});

test('0.2.36 说话文本就是实际出口边界：截断不补尾，没人听清也能交还', async t => {
  const truncatedWorld = sourceWorld();
  truncatedWorld.events[0].speech[0].text = FIRST;
  const truncated = await beginCurrent(t, { world: truncatedWorld });
  assert.equal(truncated.current.ok, true, JSON.stringify(truncated.current));
  assert.deepEqual(await priorSaidFor(truncated.stage, truncated.fixture, truncated.current), [
    { timing: '掌柜退下前', text: FIRST },
  ]);

  const soloWorld = sourceWorld();
  soloWorld.events[0].perceptions = [];
  const solo = await beginCurrent(t, {
    world: soloWorld,
    entries: [],
  });
  assert.equal(solo.current.ok, true, JSON.stringify(solo.current));
  assert.deepEqual(await priorSaidFor(solo.stage, solo.fixture, solo.current), [
    { timing: '掌柜退下前', text: FULL },
  ]);
});

test('0.2.36 多个本人发言按 v3 said 选择顺序逐条交还', async t => {
  const world = sourceWorld();
  world.events[0].speech.push({ id: 'S02', speaker: STORE, text: '第二句。' });
  const { fixture, current, stage } = await beginCurrent(t, {
    world,
    handoffExtra: {
      said: [
        { eventId: 'event-1', speechId: 'S02' },
        { eventId: 'event-1', speechId: 'S01' },
      ],
    },
  });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.deepEqual(await priorSaidFor(stage, fixture, current), [
    { timing: '掌柜退下前', text: '第二句。' },
    { timing: '掌柜退下前', text: FULL },
  ]);
});

test('0.2.36 有效接点之前的限制生效，之后的限制不生效', async t => {
  const page = '掌柜把昨夜的事向县令禀了一遍，便退了出去。\n';
  const { fixture, current, stage } = await beginCurrent(t, {
    chapters: { '第001章.md': page, '第002章.md': page },
  });
  assert.equal(current.ok, true, JSON.stringify(current));
  const beforeIndex = await readIndex(fixture);
  const first = beforeIndex.chapters.find(item => item.order === 1);
  const second = beforeIndex.chapters.find(item => item.order === 2);
  assert.ok(first && second);
  assert.equal(second.id, current.predecessor.chapterId);
  await addChapter(fixture, { id: 'ch-main-003', order: 3, fileName: '第003章.md', text: page });
  await addKnowledge(fixture, { recordId: 'K-through', chapterId: second.id, memory: 'remembers' });
  assert.equal((await priorSaidFor(stage, fixture, current)).length, 1);
  await addKnowledge(fixture, { recordId: 'K-future', chapterId: 'ch-main-003', memory: 'forgot' });
  assert.equal((await priorSaidFor(stage, fixture, current)).length, 1, '时点之后的更新不能影响当前');
  await addKnowledge(fixture, { recordId: 'K-before', chapterId: first.id, memory: 'forgot' });
  assert.deepEqual(await priorSaidFor(stage, fixture, current), [], '有效接点之前的遗忘必须生效');
});

test('0.2.36 begin 后删除/改写 said 选项不能复活或投递', async t => {
  const { fixture, current, stage, handoff } = await beginCurrent(t);
  const changed = structuredClone(handoff);
  changed.said = [];
  await writeJson(fixture.root, '.writing/work/stage-handoff.json', changed);
  const result = await stage.queryStagePriorSaid(fixture.ctx, {
    continuationId: current.continuationId, actor: STORE,
  });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'stage_handoff_stale');
});

test('0.2.36 v3 仍受版本/世界哈希/分支绑定约束，普通服务不加载旧话', async t => {
  const wrongWorld = await beginCurrent(t, { handoffExtra: { worldSha256: digest('wrong-world') } });
  assert.equal(wrongWorld.current.ok, false, JSON.stringify(wrongWorld.current));
  assert.equal(wrongWorld.current.code, 'stage_handoff_world_changed');
  const wrongBranch = await beginCurrent(t, { handoffExtra: { branchId: 'side' } });
  assert.equal(wrongBranch.current.ok, false, JSON.stringify(wrongBranch.current));
  assert.equal(wrongBranch.current.code, 'stage_handoff_target_mismatch');
  const normalCase = await beginCurrent(t);
  assert.equal(normalCase.current.ok, true);
  const normal = new WritingService({
    author: normalCase.fixture.author,
    clock: normalCase.fixture.backend.clock,
    ids: normalCase.fixture.backend.ids,
    hasher: normalCase.fixture.backend.hasher,
  });
  const normalQuery = await normal.queryStagePriorSaid(normalCase.fixture.ctx, {
    continuationId: normalCase.current.continuationId, actor: STORE,
  });
  assert.equal(normalQuery.ok, true, JSON.stringify(normalQuery));
  assert.deepEqual(normalQuery.priorSaid, []);
});

test('0.2.36 知识更新发生在 begin 之后、派发之前，派发前复核会压掉旧话', async t => {
  const { fixture, current, stage } = await beginCurrent(t);
  await addKnowledge(fixture, { recordId: 'K-late', memory: 'forgot' });
  const { packets } = await actorPackets(t, fixture, current);
  assert.equal(Object.hasOwn(packets[STORE], 'priorSaid'), false);
  const again = await stage.queryStagePriorSaid(fixture.ctx, {
    continuationId: current.continuationId, actor: STORE,
  });
  assert.equal(again.ok, true);
  assert.deepEqual(again.priorSaid, []);
});

test('0.2.36 speech/said 重复、歧义和越界署名在结构上拒绝', () => {
  const duplicate = sourceWorld();
  duplicate.events[0].speech.push({ ...duplicate.events[0].speech[0] });
  const duplicateParsed = parseWorldSandbox(duplicate);
  assert.equal(duplicateParsed.ok, false);
  const outOfScope = sourceWorld();
  outOfScope.events[0].speech[0].speaker = OTHER;
  assert.equal(parseWorldSandbox(outOfScope).ok, false);
  const extraField = sourceWorld();
  extraField.events[0].speech[0].basis = '写手自证';
  assert.equal(parseWorldSandbox(extraField).ok, false);
});
