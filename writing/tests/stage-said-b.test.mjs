/**
 * 0.2.36b 返修：来源待核、缺失章节的同链更新、以及时点夹带未听/未选发言内容。
 * 只看最终演员 packet / actorPrompt；不调用模型、不写正文、不动独立验收脚本。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { WritingService } from '../dist/application/writing-service.js';
import { buildActorPacket, actorPrompt } from '../dist/domain/actor-context.js';
import { createFixture } from './support/fixtures.mjs';

const SELLER = '掌柜';
const JUDGE = '县令';
const CLERK = '书吏';
const OTHER = '阿满';
const HEAD = '昨晚是我店里的伙计收的铺。';
const TAIL = '他叫余茂春';
const FULL = HEAD + TAIL + '。';
const PEER = '当晚另有其人。';
const QUOTE = '掌柜把昨夜的事向县令禀了一遍，便退了出去。';
const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const textJson = value => `${JSON.stringify(value, null, 2)}\n`;

function event(id, title, summary, timing, holders, perceptions) {
  return {
    id, node: `node-${id}`, title, summary, timing, cause: `${title}由来`, effects: [HEAD],
    scope: { holders }, status: 'established', conflictsWith: [], resolvesAnchorIds: [], revealsSecretIds: [],
    perceptions, createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function oneEventWorld({
  timing = '方才',
  channel = 'heard',
  speech = [{ id: 'S01', speaker: SELLER, text: FULL }],
  peer = false,
  fullListener = false,
  short = false,
} = {}) {
  const holders = fullListener ? [SELLER, JUDGE, OTHER] : [SELLER, JUDGE];
  const summary = fullListener ? `${QUOTE} 阿满也在场。` : QUOTE;
  const effects = short ? ['好'] : [HEAD];
  const item = event(
    'event-1', '禀报', summary, timing, holders,
    [{ holder: JUDGE, channel, fragment: short ? '好' : HEAD }],
  );
  item.effects = effects;
  item.speech = speech;
  if (fullListener) {
    item.perceptions.push({ holder: OTHER, channel: 'heard', fragment: FULL });
  }
  if (peer) {
    item.speech = [...item.speech, { id: 'S02', speaker: JUDGE, text: PEER }];
  }
  return { version: 1, anchors: [], events: [item] };
}

function defaultEntries(channel = 'heard') {
  return [{
    eventId: 'event-1', holder: JUDGE, channel,
    ...(channel === 'heard' ? { from: SELLER } : {}),
  }];
}

function handoffFor(source, worldText, entries, said) {
  return {
    version: 3,
    projectId: source.project.projectId,
    branchId: source.branch.id,
    chapterId: source.predecessor.chapterId,
    revisionId: source.predecessor.revisionId,
    sourceContinuationId: source.continuationId,
    worldSha256: digest(worldText),
    entries,
    said,
  };
}

async function readIndex(fixture) {
  return JSON.parse(await readFile(join(fixture.root, '.writing', 'project.json'), 'utf8'));
}

async function setKnowledge(fixture, records) {
  const index = await readIndex(fixture);
  index.knowledgeRecords = records;
  await writeFile(join(fixture.root, '.writing', 'project.json'), textJson(index), 'utf8');
}

async function addFutureChapter(fixture) {
  const chapter = {
    id: 'ch-main-002', branchId: 'main', order: 2, title: '第002章', file: '正文/第002章.md',
    revisionId: digest(QUOTE), origin: 'existing', adoptedAt: '2026-01-01T00:00:01.000Z',
  };
  await writeFile(join(fixture.root, '正文', '第002章.md'), QUOTE, 'utf8');
  const index = await readIndex(fixture);
  index.chapters.push(chapter);
  await writeFile(join(fixture.root, '.writing', 'project.json'), textJson(index), 'utf8');
  return chapter;
}

async function makeCase(t, {
  world = oneEventWorld(),
  entries = defaultEntries(),
  said = [{ eventId: 'event-1', speechId: 'S01' }],
  knowledge,
  knowledgeAfterBegin = false,
} = {}) {
  const fixture = await createFixture({
    title: '返修夹具',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章.md': QUOTE } }],
  });
  t.after(fixture.cleanup);
  const source = await fixture.service.begin(fixture.ctx, {});
  assert.equal(source.ok, true, JSON.stringify(source));
  const records = typeof knowledge === 'function' ? knowledge(source, fixture) : knowledge;
  if (!knowledgeAfterBegin && records !== undefined) await setKnowledge(fixture, records);
  const worldText = textJson(world);
  await writeFile(join(fixture.root, '.writing', 'work', `world-cont-${source.continuationId}.json`), worldText, 'utf8');
  const handoff = handoffFor(source, worldText, entries, said);
  await writeFile(join(fixture.root, '.writing', 'work', 'stage-handoff.json'), textJson(handoff), 'utf8');
  const stage = new WritingService({
    author: fixture.author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const current = await stage.begin(fixture.ctx, {});
  if (knowledgeAfterBegin && records !== undefined) await setKnowledge(fixture, records);
  return { fixture, stage, source, world, worldText, handoff, current };
}

function firstKnowledge(source, overrides = {}) {
  return {
    kind: 'knowledge', recordId: 'R1', knowledgeId: 'K1', branchId: 'main', holder: SELLER,
    content: '本人曾禀报', topics: [], acquisition: 'witnessed', belief: 'unknown', memory: 'remembers',
    perceivedText: '掌柜把昨夜的事向县令禀了一遍',
    speechId: 'S01', speechEventId: 'event-1', speechContinuationId: source.continuationId,
    basis: { chapterId: source.predecessor.chapterId, revisionId: source.predecessor.revisionId, quote: QUOTE },
    ...overrides,
  };
}

async function packetsFor(stage, fixture, current, actors = [SELLER, JUDGE, CLERK, OTHER]) {
  const packets = {};
  for (const actor of actors) {
    const heard = await stage.queryStagePriorHeard(fixture.ctx, { continuationId: current.continuationId, actor });
    const said = await stage.queryStagePriorSaid(fixture.ctx, { continuationId: current.continuationId, actor });
    assert.equal(heard.ok, true, JSON.stringify(heard));
    assert.equal(said.ok, true, JSON.stringify(said));
    packets[actor] = buildActorPacket({
      actor, location: '堂外', present: [], knowledge: [], relationships: [], perceptions: [],
      priorHeard: heard.priorHeard, priorSaid: said.priorSaid,
    }).packet;
  }
  return packets;
}

test('0.2.36b R1 最初感知不在 basis.quote 里时，旧话跟内部认知一起待核', async t => {
  const { fixture, stage, current } = await makeCase(t, {
    knowledge: source => [firstKnowledge(source, { perceivedText: '伙计当晚的姓名' })],
  });
  assert.equal(current.ok, true, JSON.stringify(current));
  const role = await stage.queryActorKnowledge(fixture.ctx, { continuationId: current.continuationId, holder: SELLER });
  assert.equal(role.ok, true, JSON.stringify(role));
  assert.equal(role.knowledge[0].withheld, 'source_unverified');
  const packets = await packetsFor(stage, fixture, current, [SELLER]);
  assert.equal(packets[SELLER].priorSaid, undefined);
  assert.equal(actorPrompt(packets[SELLER]).includes(TAIL), false);
});

test('0.2.36b 普通 queryKnowledge 角色视图保持原行为（已知判据差异，未擅改）', async t => {
  const { fixture, stage, current } = await makeCase(t, {
    knowledge: source => [firstKnowledge(source, { perceivedText: '伙计当晚的姓名' })],
  });
  assert.equal(current.ok, true, JSON.stringify(current));
  const ordinary = await stage.queryKnowledge(fixture.ctx, {
    continuationId: current.continuationId, view: 'character', holder: SELLER,
  });
  assert.equal(ordinary.ok, true, JSON.stringify(ordinary));
  assert.equal(ordinary.knowledge[0].withheld, undefined);
  assert.equal(ordinary.knowledge[0].content, '伙计当晚的姓名');
});

test('0.2.36b R2 同人同链的缺章后续更新暂扣旧话，begin 前后都生效', async t => {
  const makeRecords = (memory = 'forgot') => source => {
    const first = firstKnowledge(source);
    const { speechId, speechEventId, speechContinuationId, ...rest } = first;
    return [first, {
      ...rest, recordId: 'R2', previousRecordId: 'R1', memory,
      basis: { ...rest.basis, chapterId: 'ch-missing' },
    }];
  };
  for (const memory of ['forgot', 'remembers']) {
    const before = await makeCase(t, { knowledge: makeRecords(memory) });
    assert.equal(before.current.ok, true, JSON.stringify(before.current));
    assert.equal((await packetsFor(before.stage, before.fixture, before.current, [SELLER]))[SELLER].priorSaid, undefined);

    const late = await makeCase(t, { knowledge: makeRecords(memory), knowledgeAfterBegin: true });
    assert.equal(late.current.ok, true, JSON.stringify(late.current));
    assert.equal((await packetsFor(late.stage, late.fixture, late.current, [SELLER]))[SELLER].priorSaid, undefined);
  }
});

test('0.2.36b R2 缺章更新只沿同人同链连坐，无关坏链/人物/支线/未来章/任务不误挡', async t => {
  const { fixture, stage, current, source } = await makeCase(t, { knowledge: [] });
  assert.equal(current.ok, true, JSON.stringify(current));
  const future = await addFutureChapter(fixture);
  const first = firstKnowledge(source);
  const { speechId, speechEventId, speechContinuationId, ...rest } = first;
  const records = [
    first,
    { ...rest, recordId: 'other-chain', knowledgeId: 'K-other', previousRecordId: undefined, memory: 'forgot', basis: { ...rest.basis, chapterId: 'ch-missing' } },
    { ...rest, recordId: 'other-holder', holder: CLERK, previousRecordId: undefined, memory: 'forgot', basis: { ...rest.basis, chapterId: 'ch-missing' } },
    { ...rest, recordId: 'other-holder-in-scope', holder: CLERK, previousRecordId: undefined, memory: 'forgot', basis: rest.basis },
    { ...rest, recordId: 'other-branch', branchId: 'side', previousRecordId: undefined, memory: 'forgot', basis: { ...rest.basis, chapterId: 'ch-missing' } },
    { ...rest, recordId: 'future', previousRecordId: undefined, memory: 'forgot', basis: { ...rest.basis, chapterId: future.id } },
    { ...rest, recordId: 'other-task', knowledgeId: 'K-task', previousRecordId: undefined, memory: 'forgot', speechContinuationId: 'cont-other', basis: { ...rest.basis, chapterId: 'ch-missing' } },
  ];
  await setKnowledge(fixture, records);
  const packets = await packetsFor(stage, fixture, current, [SELLER]);
  assert.deepEqual(packets[SELLER].priorSaid, [{ timing: '方才', text: FULL }]);
});

test('0.2.36b 时点夹带未听尾句、未选他人话语：最终演员请求不出现隐藏字句', async t => {
  const hiddenCases = [
    { world: oneEventWorld({ timing: `说完“${TAIL}”时` }), entries: defaultEntries(), said: [], hidden: TAIL },
    { world: oneEventWorld({ timing: `说完“${TAIL}”时`, channel: 'half_heard' }), entries: defaultEntries('half_heard'), said: [], hidden: TAIL },
    { world: oneEventWorld({ timing: '说完“当晚另有其人”时', peer: true }), entries: defaultEntries(), said: [], hidden: PEER },
    { world: oneEventWorld({ timing: '说完“当晚另有其人”时', peer: true }), entries: [], said: [{ eventId: 'event-1', speechId: 'S01' }], hidden: PEER },
    { world: oneEventWorld({ timing: '说完“  当晚另有其人  ”时', peer: true }), entries: defaultEntries(), said: [{ eventId: 'event-1', speechId: 'S01' }], hidden: PEER },
    { world: oneEventWorld({ timing: `说完“${TAIL}”时`, fullListener: true }), entries: [...defaultEntries(), { eventId: 'event-1', holder: OTHER, channel: 'heard', from: SELLER }], said: [{ eventId: 'event-1', speechId: 'S01' }], hidden: TAIL },
  ];
  for (const item of hiddenCases) {
    const { current } = await makeCase(t, { world: item.world, entries: item.entries, said: item.said });
    assert.equal(current.ok, false, JSON.stringify(current));
    assert.equal(JSON.stringify(current).includes(item.hidden), false);
  }
});

test('0.2.36b 中性时点和单字常用字不误挡，已知来源/匿名分别正确', async t => {
  for (const mode of ['ordinary', 'anonymous']) {
    const world = oneEventWorld({ timing: '方才', channel: mode === 'anonymous' ? 'half_heard' : 'heard' });
    const { fixture, stage, current } = await makeCase(t, {
      world,
      entries: defaultEntries(mode === 'anonymous' ? 'half_heard' : 'heard'),
    });
    assert.equal(current.ok, true, JSON.stringify(current));
    const packets = await packetsFor(stage, fixture, current, [SELLER, JUDGE, OTHER]);
    assert.deepEqual(packets[SELLER].priorSaid, [{ timing: '方才', text: FULL }]);
    assert.equal(packets[JUDGE].priorSaid, undefined);
    assert.equal(packets[OTHER].priorSaid, undefined);
    if (mode === 'anonymous') {
      assert.deepEqual(packets[JUDGE].priorHeard, [{ channel: 'half_heard', timing: '方才', fragment: HEAD }]);
    } else {
      assert.deepEqual(packets[JUDGE].priorHeard, [{ from: SELLER, timing: '方才', fragment: HEAD }]);
    }
  }
  const short = await makeCase(t, {
    world: oneEventWorld({ timing: '方才好', short: true, speech: [{ id: 'S01', speaker: SELLER, text: '好。' }] }),
    entries: defaultEntries(),
  });
  assert.equal(short.current.ok, true, JSON.stringify(short.current));
  const packets = await packetsFor(short.stage, short.fixture, short.current, [SELLER, JUDGE]);
  assert.deepEqual(packets[SELLER].priorSaid, [{ timing: '方才好', text: '好。' }]);
  assert.equal(actorPrompt(packets[JUDGE]).includes(TAIL), false);
  const shortHalfWorld = oneEventWorld({
    timing: '方才好', channel: 'half_heard', short: true,
    speech: [{ id: 'S01', speaker: SELLER, text: '好。' }],
  });
  shortHalfWorld.events[0].scope.holders.push(OTHER);
  shortHalfWorld.events[0].summary += ' 阿满也在场。';
  shortHalfWorld.events[0].perceptions.push({ holder: OTHER, channel: 'heard', fragment: '好' });
  const shortHalf = await makeCase(t, {
    world: shortHalfWorld,
    entries: [
      ...defaultEntries('half_heard'),
      { eventId: 'event-1', holder: OTHER, channel: 'heard', from: SELLER },
    ],
  });
  assert.equal(shortHalf.current.ok, true, JSON.stringify(shortHalf.current));
});

test('0.2.36b 五事件原样投送：只有掌柜获 priorSaid，其他收件人材料逐字不变', async t => {
  const events = [
    (() => {
      const item = event('event-1', '禀报', QUOTE, '掌柜退下前', [SELLER, JUDGE],
        [{ holder: JUDGE, channel: 'heard', fragment: HEAD }]);
      item.speech = [{ id: 'S01', speaker: SELLER, text: FULL }];
      return item;
    })(),
    event('event-2', '转告书吏', `县令告诉书吏：“掌柜只说是他店里的伙计，没说叫什么。”`, '掌柜退下后', [JUDGE, CLERK],
      [{ holder: CLERK, channel: 'heard', fragment: '掌柜只说是他店里的伙计，没说叫什么。' }]),
    event('event-3', '转告掌柜', '书吏转告掌柜：“大人说，你只说那人是店里的伙计，没说叫什么。”', '紧接着', [CLERK, SELLER],
      [{ holder: SELLER, channel: 'heard', fragment: '大人说，你只说那人是店里的伙计，没说叫什么。' }]),
    event('event-4', '县令吩咐阿满', '县令对阿满说：“今日先散了。”', '再后', [JUDGE, OTHER],
      [{ holder: OTHER, channel: 'heard', fragment: '今日先散了。' }]),
    event('event-5', '书吏送阿满', '书吏对阿满说：“先生请回。”', '最后', [CLERK, OTHER],
      [{ holder: OTHER, channel: 'heard', fragment: '先生请回。' }]),
  ];
  const world = { version: 1, anchors: [], events };
  const entries = [
    { eventId: 'event-1', holder: JUDGE, channel: 'heard', from: SELLER },
    { eventId: 'event-2', holder: CLERK, channel: 'heard', from: JUDGE },
    { eventId: 'event-3', holder: SELLER, channel: 'heard', from: CLERK },
    { eventId: 'event-4', holder: OTHER, channel: 'heard', from: JUDGE },
    { eventId: 'event-5', holder: OTHER, channel: 'heard', from: CLERK },
  ];
  const said = [{ eventId: 'event-1', speechId: 'S01' }];
  const withSaid = await makeCase(t, { world, entries, said });
  assert.equal(withSaid.current.ok, true, JSON.stringify(withSaid.current));
  const packets = await packetsFor(withSaid.stage, withSaid.fixture, withSaid.current, [SELLER, JUDGE, CLERK, OTHER]);
  assert.deepEqual(packets[SELLER].priorSaid, [{ timing: '掌柜退下前', text: FULL }]);
  for (const actor of [JUDGE, CLERK, OTHER]) assert.equal(packets[actor].priorSaid, undefined);
  assert.equal(packets[CLERK].priorHeard.length, 1);
  assert.equal(packets[OTHER].priorHeard.length, 2);
  assert.equal(actorPrompt(packets[CLERK]).includes('余茂春'), false);
  assert.equal(actorPrompt(packets[OTHER]).includes('余茂春'), false);
  const controlWorld = structuredClone(world);
  delete controlWorld.events[0].speech;
  const control = await makeCase(t, { world: controlWorld, entries, said: [] });
  assert.equal(control.current.ok, true, JSON.stringify(control.current));
  const controlPackets = await packetsFor(control.stage, control.fixture, control.current, [SELLER, JUDGE, CLERK, OTHER]);
  assert.equal(controlPackets[SELLER].priorSaid, undefined);
  for (const actor of [SELLER, JUDGE, CLERK, OTHER]) {
    assert.deepEqual(packets[actor].priorHeard, controlPackets[actor].priorHeard);
  }
  for (const actor of [JUDGE, CLERK, OTHER]) {
    assert.equal(JSON.stringify(packets[actor]), JSON.stringify(controlPackets[actor]), actor);
  }
});
