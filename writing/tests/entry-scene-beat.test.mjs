/**
 * 全线 03｜B 线：入场前生活进入 ActorPacket、两拍派发与 openBeat 的新路线。
 * 全部为合成材料/编号替身；不联网、不调用真模型、不读真实资料。
 *
 * 断言只看最终 prompt、实际请求记录与公开回执，不反推生产实现。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { dispatchBeat } from '../dist/application/series-beat.js';
import { openBeat } from '../dist/application/continuity-actors.js';
import { ENTRY_LIFE_NOTE, entrySceneProjection, validateEntryBrief } from '../dist/domain/entry-scene.js';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';

/* ------------------------------------------------------------------ */
/* 合成夹具                                                            */
/* ------------------------------------------------------------------ */

const EDITION = Object.freeze({
  workspace: 'WS-B03', book: 'BOOK-B03', line: 'LINE-B03', version: 'VER-B03', world: 'WORLD-B03', anchors: 'ANCHORS-B03',
});
const THROUGH = 4200;
const PLACE = '渡口茶棚';
const AS_OF = '第三日申时末';
const NOTE = ENTRY_LIFE_NOTE;
const PEOPLE = ['周衡', '白露', '老掌柜'];
const [ZHOU, BAI, LAO] = PEOPLE;
const PROVIDER = 'fake-actor-b03';

const OLD_OUTWARD_NOTE = '以下是你自己在本场已经说出/做出的外显言行；不是听见别人说的，也不表示事实已成立或正文已采用。';

function reachRow(from, to, sight, hearing) {
  return { from, to, sight, hearing };
}

/** 全体有序人对的完整 reach 矩阵；未列方向默认不可见、不可传。 */
function reachMatrix(people, overrides = {}) {
  const rows = [];
  for (const from of people) {
    for (const to of people) {
      if (from === to) continue;
      const row = overrides[`${from}>${to}`] ?? { sight: false, hearing: 'none' };
      rows.push(reachRow(from, to, row.sight, row.hearing));
    }
  }
  return rows;
}

function allReach(people, sight = true, hearing = 'clear') {
  return people.flatMap(from => people.filter(to => to !== from).map(to => reachRow(from, to, sight, hearing)));
}

function fact(text, basis = 'fixed') {
  return { text, basis };
}

function saying(text, over = {}) {
  return {
    text,
    basis: 'rumor',
    heard: 'whole',
    origin: 'in-world',
    sourceKnown: false,
    meaningKnown: false,
    belief: 'unknown',
    ...over,
  };
}

function obligation(text, over = {}) {
  return {
    text,
    basis: 'fixed',
    debtKind: 'debt',
    role: 'debtor',
    counterparty: BAI,
    status: 'open',
    ...over,
  };
}

function entryLife(asOf = AS_OF, over = {}) {
  return {
    asOf,
    history: [],
    feelings: [],
    plans: [],
    doing: [],
    sayings: [],
    obligations: [],
    unknowns: [],
    note: NOTE,
    ...over,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** 旧路线 Life（entries 为空）：entry 模式仍要求每人一条合法 Life，但不从 entries 投知识/近况。 */
function oldEntry(id, kind, text, at = THROUGH - 10) {
  return { id, at, kind, text };
}

function oldLife(holder, entries = []) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries };
}

function emptyLives(people = PEOPLE) {
  return people.map(person => oldLife(person, []));
}

function exchangeOf({
  people = PEOPLE, reach = allReach(PEOPLE), candidates = [], chosen = [], deliveries = [],
} = {}) {
  return {
    edition: { ...EDITION },
    through: THROUGH,
    place: PLACE,
    people: [...people],
    reach: reach.map(row => ({ ...row })),
    candidates,
    chosen: [...chosen],
    deliveries: deliveries.map(item => ({ ...item })),
  };
}

function projectionOf(people, reach, { asOf = AS_OF, place = PLACE } = {}) {
  return {
    asOf,
    place,
    people: people.map(person => ({ name: person.name, life: person.life })),
    reach: reach.map(row => ({ ...row })),
  };
}

function castMarkers() {
  return {
    [ZHOU]: ['Z1_', 'Z2_', 'Z3_', 'Z4_', 'Z5_', 'Z6_', 'Z7_', 'Z8_', 'Z9_'],
    [BAI]: ['B1_', 'B2_', 'B3_', 'B4_', 'B5_', 'B6_', 'B7_', 'B8_'],
    [LAO]: ['L1_', 'L2_', 'L3_', 'L4_', 'L5_', 'L6_', 'L7_'],
  };
}

/** 每个人的入场前生活：七类齐全、basis/origin/role 方向各不相同，方便逐人核对。 */
function castFixture() {
  const zhou = entryLife(AS_OF, {
    history: [fact('Z1_周衡小时候落过水')],
    feelings: [fact('Z2_周衡先前心口发紧', 'proposal')],
    plans: [fact('Z3_周衡原打算天亮离岸', 'unknown')],
    doing: [fact('Z4_周衡正在补渔网'), fact('Z5_周衡脚边放着一盏灯', 'proposal')],
    sayings: [
      saying('Z6_周衡听说河神要收人', { basis: 'rumor', belief: 'doubts' }),
      saying('Z7_周衡听过书外掌故', {
        basis: 'proposal', heard: 'half', origin: 'real-world', belief: 'unknown',
      }),
    ],
    obligations: [obligation('Z8_周衡欠白露三文钱', { counterparty: BAI, role: 'debtor', status: 'open' })],
    unknowns: ['Z9_周衡不知谁在夜里敲钟'],
  });
  const bai = entryLife(AS_OF, {
    history: [fact('B1_白露在县学抄过书')],
    feelings: [fact('B2_白露怕黑', 'proposal')],
    plans: [fact('B3_白露想离开渡口', 'unknown')],
    doing: [fact('B4_白露正把药包收进袖子')],
    sayings: [
      saying('B5_白露听过一句老话', { basis: 'rumor', origin: 'unknown', belief: 'rejects' }),
      saying('B6_白露只听过半句', { basis: 'rumor', heard: 'half', origin: 'unknown' }),
    ],
    obligations: [obligation('B7_白露答应替人看灯', {
      debtKind: 'promise', role: 'promisor', counterparty: ZHOU, status: 'claimed', basis: 'fixed',
    })],
    unknowns: ['B8_白露不知道灯是谁点的'],
  });
  const lao = entryLife(AS_OF, {
    history: [fact('L1_老掌柜当过船工')],
    feelings: [fact('L2_老掌柜今日心烦', 'proposal')],
    plans: [fact('L3_老掌柜想早些关门', 'unknown')],
    doing: [fact('L4_老掌柜正在擦柜台')],
    sayings: [saying('L5_老掌柜听过一句老话', { origin: 'in-world', sourceKnown: true, belief: 'believes' })],
    obligations: [obligation('L6_老掌柜被欠了酒钱', {
      basis: 'rumor', role: 'creditor', counterparty: ZHOU, status: 'done',
    })],
    unknowns: ['L7_老掌柜不知道谁偷了酒'],
  });
  return [zhou, bai, lao];
}

/** 给 life 塞进所有不该进演员包的额外键；白名单拷贝必须全部剥掉，也不能因此把整份判坏。 */
function addLeaks(life, tag) {
  const dirty = structuredClone(life);
  dirty.owner = `OWNER_LEAK_${tag}`;
  dirty.sourcePath = `PATH_LEAK_${tag}.md`;
  dirty.authorComment = `AUTHOR_LEAK_${tag}`;
  dirty.privateNote = `PRIVATE_LEAK_${tag}`;
  dirty.extra = `EXTRA_LEAK_${tag}`;
  dirty.locked = [`LOCKED_LEAK_${tag}`];
  dirty.reserved = [`RESERVED_LEAK_${tag}`];
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
    for (const item of dirty[bucket]) item.quote = `QUOTE_LEAK_${tag}`;
  }
  for (const item of dirty.sayings) item.quote = `QUOTE_LEAK_${tag}`;
  for (const item of dirty.obligations) item.quote = `QUOTE_LEAK_${tag}`;
  return dirty;
}

function assertAbsent(text, markers, label) {
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `${label} 不得出现 ${marker}`);
  }
}

/* ------------------------------------------------------------------ */
/* 运行端 / 端口 / openBeat 接入替身                                    */
/* ------------------------------------------------------------------ */

function evidenceOf(request, over = {}) {
  return {
    actor: request.actor,
    provider: PROVIDER,
    model: { provider: 'fake-llm', model: 'fake-model' },
    isolation: 'declared-fresh',
    requestVerified: true,
    toolNames: ['structured_output'],
    finalMessage: request.prompt,
    promptSha256: 'sha256:test-fixture',
    startedAt: 'T0',
    endedAt: 'T1',
    ...over,
  };
}

function reply(request, structured, over = {}) {
  return { status: 'candidate', structured, evidence: evidenceOf(request, over) };
}

/**
 * 可完整控制回包的运行端替身：候选、silent、failed、timeout、cancelled、证据不合(未核)。
 * 缺省回包是 silent；函数回包在调用时求值；对象带 status 时按完整运行端结果处理。
 */
function makeRuntime(responses = {}) {
  const calls = { preflight: [], run: [] };
  const runtime = {
    async preflight(input) {
      calls.preflight.push(input);
      return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' };
    },
    run(request) {
      calls.run.push(request);
      const value = Object.hasOwn(responses, request.actor) ? responses[request.actor] : undefined;
      let produced;
      try {
        if (value === undefined) produced = reply(request, { outcome: 'silent', text: '' });
        else if (typeof value === 'function') produced = value(request, calls.run.length);
        else if (value !== null && typeof value === 'object' && 'status' in value) produced = value;
        else produced = reply(request, value);
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(produced);
    },
  };
  return { runtime, calls };
}

function makePort({ timeoutMs = 500 } = {}) {
  const controller = new AbortController();
  let issued = 0;
  const port = {
    verify: async () => true,
    issue: () => `K-${++issued}`,
    signal: controller.signal,
    timeoutMs,
  };
  return { port, controller };
}

function chapterOf(over = {}) {
  return {
    edition: { ...EDITION }, order: 7, parent: null, title: '上一章', text: '前章旧话。另有一句。',
    revision: 'REV-7', draft: 'DRAFT-7', review: 'REVIEW-7', card: 'CARD-7', ...over,
  };
}

function makeAccess({
  people = PEOPLE, reach = allReach(PEOPLE), entry, responses = {}, carry = [], timeoutMs = 1000,
} = {}) {
  const scene = {
    request: {
      atlas: { edition: { ...EDITION }, places: [PLACE], roads: [] },
      past: { edition: { ...EDITION }, through: THROUGH, initial: {}, rules: [], facts: [], notices: [] },
      cast: people.map(id => ({ id, born: 1, stays: [{ place: PLACE, start: 1, end: THROUGH + 50 }], details: [] })),
      author: { edition: { ...EDITION }, protagonist: people[0], locked: [], delegated: [], reserved: [] },
      exchange: exchangeOf({ people, reach }),
    },
    lives: emptyLives(people),
    writer: { protagonist: people[0], locked: [], delegated: [], reserved: [], local: [], partial: false },
  };
  if (entry !== undefined) scene.entry = entry;
  const book = { selected: { generation: 1, chapter: chapterOf() }, pin: null, carry: carry.map(item => ({ ...item })) };
  const { runtime, calls } = makeRuntime(responses);
  const state = { alive: true, issueCount: 0, verifyCalls: 0 };
  const access = {
    book,
    scene,
    runtime,
    issue: () => `REF-${++state.issueCount}`,
    verify: async () => {
      state.verifyCalls += 1;
      return state.alive;
    },
    signal: new AbortController().signal,
    timeoutMs,
  };
  return { access, runtime, calls, state, scene, book, responses };
}

function ok(result, label = '') {
  assert.equal(result?.ok, true, `${label} ${JSON.stringify(result)}`);
  return result.value;
}

function failed(result, code, label = '') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], label);
  if (code !== undefined) assert.equal(result.code, code, label);
  return result;
}

function refOf(rows, actor) {
  // openBeat 的公开行用 actor/ref；dispatchBeat 的原始 BeatRow 用 holder/candidate.candidateId。
  const row = rows.find(item => (item.actor ?? item.holder) === actor);
  assert.ok(row, `缺少 ${actor} 的行`);
  assert.equal(row.state, 'candidate', `${actor} 应为候选`);
  const ref = row.ref ?? row.candidate?.candidateId;
  assert.equal(typeof ref, 'string');
  return ref;
}

function byActor(calls) {
  const map = new Map();
  for (const call of calls) {
    assert.equal(map.has(call.actor), false, `同一拍同一人只应有一个请求：${call.actor}`);
    map.set(call.actor, call);
  }
  return map;
}

function assertOwnEntryOnly(calls, markers, label) {
  for (const call of calls) {
    const json = JSON.stringify(call.packet);
    for (const [actor, own] of Object.entries(markers)) {
      if (actor === call.actor) {
        for (const marker of own) assert.ok(json.includes(marker), `${label} ${call.actor} 应含本人材料 ${marker}`);
      } else {
        for (const marker of own) {
          assert.equal(json.includes(marker), false, `${label} ${call.actor} 不得含 ${actor} 的 ${marker}`);
        }
      }
    }
  }
}

/* ================================================================== */
/* 1. buildActorPacket：旧无 entry 路径逐字段不变                        */
/* ================================================================== */

test('buildActorPacket：旧无 entry 路径逐字段不变（无 entryLife，旧 doing/知识/近况/说听/外显原样）', () => {
  const oldInput = {
    actor: '甲',
    location: '渡口',
    present: ['乙'],
    doing: '整理绳索',
    knowledge: [
      { text: '甲记得小时候落过水。', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
      { text: '不应出现的保留记忆', acquisition: 'witnessed', withheld: 'reserved' },
    ],
    relationships: [{ direction: 'self', person: '乙', change: '更信任' }],
    priorHeard: [{ timing: '先前', from: '乙', fragment: '旧时传闻' }],
    priorSaid: [{ timing: '先前', text: '旧时自己说过' }],
    perceptions: [{ holder: '甲', channel: 'heard', fragment: '乙咳了一声', basis: '同处一室' }],
    ownOutward: [{ holder: '甲', kind: 'speak', text: '甲开口说了一句话' }, { holder: '乙', kind: 'speak', text: '别人的话' }],
  };
  const built = buildActorPacket(oldInput);
  assert.deepEqual(built.packet, {
    version: 1,
    actor: '甲',
    situation: { location: '渡口', present: ['乙'], doing: '整理绳索' },
    memories: [{ text: '甲记得小时候落过水。', channel: 'witnessed', belief: 'believes', memory: 'remembers' }],
    relationships: [{ direction: 'self', person: '乙', change: '更信任' }],
    priorHeard: [{ from: '乙', timing: '先前', fragment: '旧时传闻' }],
    priorSaid: [{ timing: '先前', text: '旧时自己说过' }],
    perceived: [{ channel: 'heard', fragment: '乙咳了一声' }],
    ownOutward: { note: OLD_OUTWARD_NOTE, items: [{ kind: 'said', text: '甲开口说了一句话' }] },
  });
  assert.deepEqual(Object.keys(built.packet), [
    'version', 'actor', 'situation', 'memories', 'relationships', 'priorHeard', 'priorSaid', 'perceived', 'ownOutward',
  ]);
  assert.equal(JSON.stringify(built.packet), JSON.stringify({
    version: 1,
    actor: '甲',
    situation: { location: '渡口', present: ['乙'], doing: '整理绳索' },
    memories: [{ text: '甲记得小时候落过水。', channel: 'witnessed', belief: 'believes', memory: 'remembers' }],
    relationships: [{ direction: 'self', person: '乙', change: '更信任' }],
    priorHeard: [{ from: '乙', timing: '先前', fragment: '旧时传闻' }],
    priorSaid: [{ timing: '先前', text: '旧时自己说过' }],
    perceived: [{ channel: 'heard', fragment: '乙咳了一声' }],
    ownOutward: { note: OLD_OUTWARD_NOTE, items: [{ kind: 'said', text: '甲开口说了一句话' }] },
  }), '旧输出 JSON 逐字不变（含键序）');

  // 最简旧输入：没有 doing 就不造 doing；没有 entryLife 就不造 entryLife。
  const bare = buildActorPacket({ actor: '甲', location: '渡口', present: [] });
  assert.equal(
    JSON.stringify(bare.packet),
    '{"version":1,"actor":"甲","situation":{"location":"渡口","present":[]},"memories":[],"relationships":[],"perceived":[]}',
  );
  assert.equal(Object.hasOwn(bare.packet, 'entryLife'), false);
  assert.equal(Object.hasOwn(bare.packet.situation, 'doing'), false);
});

/* ================================================================== */
/* 2. buildActorPacket：entryLife 白名单拷贝、note、doing 拼接 ≤600      */
/* ================================================================== */

test('buildActorPacket：entryLife 白名单拷贝（quote/owner/保留不进包）、note 原样、doing 用「；」拼接且≤600', () => {
  const clean = entryLife(AS_OF, {
    history: [fact('Z1_小时候落过水')],
    feelings: [fact('Z2_先前心口发紧', 'proposal')],
    plans: [fact('Z3_原打算天亮离岸', 'unknown')],
    doing: [fact('Z4_正在补渔网'), fact('Z5_脚边放着一盏灯', 'proposal')],
    sayings: [
      saying('Z6_听闻河神要收人', { basis: 'rumor', belief: 'doubts' }),
      saying('Z7_听过书外掌故', { basis: 'proposal', heard: 'half', origin: 'real-world', belief: 'unknown' }),
    ],
    obligations: [
      obligation('Z8_欠白露三文钱', { basis: 'fixed', debtKind: 'debt', role: 'debtor', counterparty: BAI, status: 'open' }),
      obligation('Z9_答应替人看灯', { basis: 'rumor', debtKind: 'promise', role: 'promisee', counterparty: BAI, status: 'claimed' }),
    ],
    unknowns: ['Z10_不知谁在夜里敲钟'],
  });
  const dirty = structuredClone(clean);
  dirty.owner = 'OWNER_LEAK_LIFE';
  dirty.sourcePath = 'PATH_LEAK_LIFE.md';
  dirty.authorComment = 'AUTHOR_LEAK_LIFE';
  dirty.reserved = ['RESERVED_LEAK_LIFE'];
  dirty.locked = ['LOCKED_LEAK_LIFE'];
  dirty.quote = 'QUOTE_LEAK_LIFE';
  dirty.extra = 'EXTRA_LEAK_LIFE';
  for (const bucket of ['history', 'feelings', 'plans', 'doing']) dirty[bucket][0].quote = 'QUOTE_LEAK_ITEM';
  for (const item of dirty.sayings) item.quote = 'QUOTE_LEAK_ITEM';
  for (const item of dirty.obligations) item.quote = 'QUOTE_LEAK_ITEM';
  for (const item of dirty.sayings) item.sourcePath = 'SOURCE_PATH_LEAK_ITEM';
  const before = JSON.stringify(dirty);
  deepFreeze(dirty);

  const built = buildActorPacket({ actor: ZHOU, location: PLACE, present: ['白露'], entryLife: dirty });
  const { packet } = built;
  assert.deepEqual(packet.entryLife, clean, '只保留 EntryActorLife 的白名单字段，额外键全部剥掉');
  assert.equal(packet.entryLife.note, NOTE, 'note 原样来自上层（A 的 ENTRY_LIFE_NOTE）');
  assert.deepEqual(Object.keys(packet.entryLife).sort(), [
    'asOf', 'doing', 'feelings', 'history', 'note', 'obligations', 'plans', 'sayings', 'unknowns',
  ]);
  assert.deepEqual(Object.keys(packet.entryLife.history[0]).sort(), ['basis', 'text']);
  assert.deepEqual(Object.keys(packet.entryLife.sayings[0]).sort(), [
    'basis', 'belief', 'heard', 'meaningKnown', 'origin', 'sourceKnown', 'text',
  ]);
  assert.deepEqual(Object.keys(packet.entryLife.obligations[0]).sort(), [
    'basis', 'counterparty', 'debtKind', 'role', 'status', 'text',
  ]);
  assert.equal(packet.situation.doing, 'Z4_正在补渔网；Z5_脚边放着一盏灯', 'doing 取本人 entryLife.doing 原文用「；」连接');

  // 所有 leakage 标记都不出现在材料包里。
  const json = JSON.stringify(packet);
  assertAbsent(json, [
    'QUOTE_LEAK', 'OWNER_LEAK', 'PATH_LEAK', 'AUTHOR_LEAK', 'RESERVED_LEAK', 'LOCKED_LEAK',
    'EXTRA_LEAK', 'SOURCE_PATH_LEAK',
  ], 'entryLife 材料包');
  assert.equal(JSON.stringify(dirty), before, '不修改调用方输入');

  // 未选中的旧 knowledge/atCut 不会在 entry 模式混进来；本人材料在 entryLife 里。
  assert.deepEqual(packet.memories, []);
  assert.deepEqual(packet.relationships, []);
  assert.equal(Object.hasOwn(packet.situation, 'atCut'), false);
  assert.deepEqual(packet.perceived, []);
  assert.equal(Object.hasOwn(packet, 'ownOutward'), false);

  // doing 恰好 600 不截断；超过 600 截到 600 以内并带省略号，不拆代理对；原文/依据仍留在 entryLife.doing。
  const exact = entryLife(AS_OF, { doing: [fact('A'.repeat(299)), fact('B'.repeat(300))] });
  const exactPacket = buildActorPacket({ actor: ZHOU, location: PLACE, present: [], entryLife: exact }).packet;
  assert.equal(exactPacket.situation.doing.length, 600);
  assert.equal(exactPacket.situation.doing, `${'A'.repeat(299)}；${'B'.repeat(300)}`);
  assert.equal(exactPacket.situation.doing.includes('…'), false);

  const longA = '甲'.repeat(400);
  const longB = '乙'.repeat(400);
  const long = entryLife(AS_OF, { doing: [fact(longA), fact(longB)] });
  const longPacket = buildActorPacket({ actor: ZHOU, location: PLACE, present: [], entryLife: long }).packet;
  assert.ok(longPacket.situation.doing.length <= 600, `doing 必须 ≤600：${longPacket.situation.doing.length}`);
  assert.equal(longPacket.situation.doing.length, 600);
  assert.equal(longPacket.situation.doing.endsWith('…'), true);
  assert.deepEqual(longPacket.entryLife.doing, [{ text: longA, basis: 'fixed' }, { text: longB, basis: 'fixed' }],
    'doing 原文与依据不因拼接截断而丢失');

  const emoji = '😀'.repeat(400);
  const emojiPacket = buildActorPacket({
    actor: ZHOU, location: PLACE, present: [], entryLife: entryLife(AS_OF, { doing: [fact(emoji)] }),
  }).packet;
  assert.ok(emojiPacket.situation.doing.length <= 600);
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(emojiPacket.situation.doing), false,
    '截断不得拆开代理对');

  // doing 为空就不造 situation.doing；不会从旧 input.doing 偷渡。
  const emptyDoing = entryLife(AS_OF, { doing: [], history: [fact('仍有历史')] });
  const emptyPacket = buildActorPacket({ actor: ZHOU, location: PLACE, present: [], entryLife: emptyDoing }).packet;
  assert.equal(Object.hasOwn(emptyPacket.situation, 'doing'), false);
  assert.deepEqual(emptyPacket.entryLife.history, [{ text: '仍有历史', basis: 'fixed' }]);
});

test('buildActorPacket：坏 entryLife 整份不采信、不半投；不得借坏包顺手多投 doing', () => {
  const valid = entryLife(AS_OF, {
    history: [fact('Z1_历史原文')],
    doing: [fact('Z4_手头事原文')],
    sayings: [saying('Z6_说法', { heard: 'half', origin: 'real-world' })],
    obligations: [obligation('Z8_欠款')],
    unknowns: ['Z9_未知'],
  });
  const cases = [
    ['半听却自称认源', (life) => { life.sayings[0].sourceKnown = true; }],
    ['缺 note', (life) => { delete life.note; }],
    ['history 不是数组', (life) => { life.history = 'bad'; }],
    ['obligation 方向对不上', (life) => { life.obligations[0].role = 'promisor'; }],
    ['unknowns 混入非字符串', (life) => { life.unknowns = [7]; }],
    ['basis 非法', (life) => { life.history[0].basis = 'guess'; }],
    ['条数超上限', (life) => { life.history = Array.from({ length: 65 }, (_, i) => fact(`H${i + 1}_历史`)); }],
  ];
  for (const [label, corrupt] of cases) {
    const life = structuredClone(valid);
    corrupt(life);
    const built = buildActorPacket({ actor: ZHOU, location: PLACE, present: [], entryLife: life });
    assert.equal(Object.hasOwn(built.packet, 'entryLife'), false, `${label}：坏 entryLife 必须整份省略`);
    assert.equal(Object.hasOwn(built.packet.situation, 'doing'), false, `${label}：不得半投 doing`);
    const json = JSON.stringify(built.packet);
    assertAbsent(json, ['Z1_', 'Z4_', 'Z6_', 'Z8_', 'Z9_', 'H65_'], `${label} 的包`);
  }

  // 合法但带额外键：仍然是完整的合法 entryLife（额外键只是被剥掉，不是坏形状）。
  const clean = structuredClone(valid);
  const dirty = structuredClone(valid);
  dirty.history[0].quote = 'QUOTE_NEVER';
  dirty.owner = 'OWNER_NEVER';
  const built = buildActorPacket({ actor: ZHOU, location: PLACE, present: [], entryLife: dirty });
  assert.deepEqual(built.packet.entryLife, clean);
  assert.equal(JSON.stringify(built.packet).includes('QUOTE_NEVER'), false);
  assert.equal(JSON.stringify(built.packet).includes('OWNER_NEVER'), false);
});

/* ================================================================== */
/* 3. dispatchBeat：entry 模式逐人只投本人 materials，同一 asOf          */
/* ================================================================== */

test('dispatchBeat（entry）：按人只投本人七类生活+同一 asOf；doing 进 situation；quote/reserved/点评/别人私事不进包', async () => {
  const clean = castFixture();
  const dirty = clean.map((life, index) => addLeaks(life, String(index + 1)));
  const reach = allReach(PEOPLE);
  const entry = {
    ...projectionOf(PEOPLE.map((name, index) => ({ name, life: dirty[index] })), reach),
    // 顶层塞进绝不能进演员包的东西（投影本身不会有；B 也必须不读它们）。
    owner: 'TOP_OWNER_LEAK',
    sourcePath: 'TOP_PATH_LEAK.md',
    cutoff: 'TOP_CUTOFF_LEAK',
    locked: ['TOP_LOCKED_LEAK'],
    reserved: ['TOP_RESERVED_LEAK'],
    authorComment: 'TOP_AUTHOR_LEAK',
    protagonist: ZHOU,
  };
  const fake = createFakeActorRuntime({
    responses: Object.fromEntries(PEOPLE.map(name => [name, { outcome: 'silent', text: '' }])),
  });
  const { port } = makePort();
  const result = await dispatchBeat(exchangeOf({ reach }), emptyLives(), fake, port, [], entry);
  const rows = ok(result, 'entry 逐人投递');
  assert.deepEqual(rows.map(row => [row.holder, row.state]), PEOPLE.map(name => [name, 'silent']));
  assert.equal(fake.calls.length, 3);

  const markers = castMarkers();
  for (const call of fake.calls) {
    assert.equal(call.prompt, actorPrompt(call.packet), '实际请求必须正好是 actorPrompt(packet)');
    assert.deepEqual(packetOf(call), call.packet, 'prompt 里的材料包 JSON 与 packet 完全一致');
    const index = PEOPLE.indexOf(call.actor);
    assert.equal(call.packet.entryLife.asOf, AS_OF);
    assert.deepEqual(call.packet.entryLife, clean[index], `${call.actor} 只投本人 clean 生活`);
    assert.equal(call.packet.entryLife.note, NOTE);
    assert.equal(call.packet.situation.location, PLACE);
    assert.deepEqual(call.packet.situation.present, PEOPLE.filter(name => name !== call.actor), '默认全见全清时 present 为其他全部人');
    assert.equal(call.packet.situation.doing, clean[index].doing.map(item => item.text).join('；'));
    assert.deepEqual(call.packet.memories, [], 'entry 模式不从旧 Life.entries 再投知识');
    assert.deepEqual(call.packet.relationships, []);
    assert.equal(Object.hasOwn(call.packet.situation, 'atCut'), false, 'entry 模式不从旧 Life.entries 再投近况');
    assert.deepEqual(call.packet.perceived, []);
    assert.equal(Object.hasOwn(call.packet, 'ownOutward'), false);
    assert.equal(Object.hasOwn(call.packet, 'entryLife'), true);
  }
  assertOwnEntryOnly(fake.calls, markers, '首拍');

  for (const call of fake.calls) {
    const all = `${call.prompt}\n${JSON.stringify(call.packet)}`;
    assertAbsent(all, [
      'QUOTE_LEAK', 'OWNER_LEAK', 'PATH_LEAK', 'AUTHOR_LEAK', 'PRIVATE_LEAK', 'EXTRA_LEAK',
      'LOCKED_LEAK', 'RESERVED_LEAK', 'TOP_OWNER_LEAK', 'TOP_PATH_LEAK', 'TOP_CUTOFF_LEAK',
      'TOP_LOCKED_LEAK', 'TOP_RESERVED_LEAK', 'TOP_AUTHOR_LEAK',
    ], `${call.actor} 的请求`);
  }
});

/* ================================================================== */
/* 4. dispatchBeat：entry 最小校验                                      */
/* ================================================================== */

test('dispatchBeat（entry）：人名同序/asOf/place/reach/life 形状不合一律 invalid 且零调用；reach 缺省语义一致可通过', async () => {
  const clean = castFixture();
  const reach = allReach(PEOPLE);
  const baseEntry = projectionOf(PEOPLE.map((name, index) => ({ name, life: clean[index] })), reach);
  const goodScene = exchangeOf({ reach });

  const expectInvalid = async (makeEntry, label) => {
    const runtime = makeRuntime({});
    const { port } = makePort();
    const entry = typeof makeEntry === 'function' ? makeEntry() : makeEntry;
    const result = await dispatchBeat(goodScene, emptyLives(), runtime.runtime, port, [], entry);
    failed(result, 'invalid', label);
    assert.equal(runtime.calls.run.length, 0, `${label}：不得调用 runtime.run`);
    assert.equal(runtime.calls.preflight.length, 0, `${label}：不得调用 runtime.preflight`);
  };

  await expectInvalid(null, 'entry 为 null');
  await expectInvalid(() => ({ ...structuredClone(baseEntry), asOf: '' }), 'asOf 为空');
  await expectInvalid(() => ({ ...structuredClone(baseEntry), asOf: '   ' }), 'asOf 只有空白');
  await expectInvalid(() => { const e = structuredClone(baseEntry); delete e.asOf; return e; }, '缺 asOf');
  await expectInvalid(() => ({ ...structuredClone(baseEntry), place: '' }), 'place 为空');
  await expectInvalid(() => { const e = structuredClone(baseEntry); delete e.place; return e; }, '缺 place');
  await expectInvalid(() => ({ ...structuredClone(baseEntry), people: [...baseEntry.people].reverse() }), 'people 顺序错');
  await expectInvalid(() => ({ ...structuredClone(baseEntry), people: baseEntry.people.slice(0, 2) }), 'people 少一人');
  await expectInvalid(() => ({ ...structuredClone(baseEntry), people: [...baseEntry.people, { name: '多出的人', life: structuredClone(baseEntry.people[0].life) }] }), 'people 多一人');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.people[1].name = '冒名者'; return e; }, 'people 换名');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.people[0].life.asOf = '另一时点'; return e; }, '某人的 life.asOf 不同');
  await expectInvalid(() => { const e = structuredClone(baseEntry); delete e.people[0].life; return e; }, '缺 life');
  await expectInvalid(() => { const e = structuredClone(baseEntry); delete e.people[0].life.note; return e; }, 'life 缺 note');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.people[0].life.history = '坏'; return e; }, 'life.history 不是数组');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.people[0].life.history[0].basis = '猜的'; return e; }, 'life 条目 basis 非法');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.people[0].life.sayings[1].sourceKnown = true; return e; }, '半听自称认源');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.people[0].life.obligations[0].role = 'promisor'; return e; }, '欠付角色方向错');
  await expectInvalid(() => { const e = structuredClone(baseEntry); delete e.reach; return e; }, '缺 reach');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach[0].sight = !e.reach[0].sight; return e; }, 'reach sight 不一致');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach[0].hearing = e.reach[0].hearing === 'clear' ? 'none' : 'clear'; return e; }, 'reach hearing 不一致');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach = e.reach.slice(1); return e; }, 'reach 少一行（exchange 里是可达）');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach.push(reachRow(ZHOU, ZHOU, true, 'clear')); return e; }, 'reach 自指行');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach.push({ ...e.reach[0] }); return e; }, 'reach 重复行');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach[0].from = '不在场的人'; return e; }, 'reach 未知人物');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach[0].sight = 'yes'; return e; }, 'reach sight 非布尔');
  await expectInvalid(() => { const e = structuredClone(baseEntry); e.reach = '坏'; return e; }, 'reach 不是数组');

  // 正向：exchange.reach 只用缺省（空数组 → 所有人不可见、不可传），
  // entry.reach 给出完整矩阵且全部 false/none —— 语义一致，应当通过。
  const noneReach = allReach(PEOPLE, false, 'none');
  const noneEntry = projectionOf(PEOPLE.map((name, index) => ({ name, life: clean[index] })), noneReach);
  const noneRuntime = makeRuntime({});
  const noneResult = await dispatchBeat(exchangeOf({ reach: [] }), emptyLives(), noneRuntime.runtime, makePort().port, [], noneEntry);
  const noneRows = ok(noneResult, '稀疏 reach 场景 + 完整全 false reach');
  assert.equal(noneRows.length, 3);
  assert.equal(noneRuntime.calls.run.length, 3);
  for (const call of noneRuntime.calls.run) {
    assert.deepEqual(call.packet.situation.present, [], 'exchange 缺行 = 不可见');
    assert.deepEqual(call.packet.perceived, []);
  }

  // 正向：稀疏部分 reach 与 entry 完整矩阵按“缺省=不可见不可传”对齐后一致，也可通过。
  const partialOverrides = { [`${ZHOU}>${BAI}`]: { sight: true, hearing: 'clear' } };
  const partialEntry = projectionOf(
    PEOPLE.map((name, index) => ({ name, life: clean[index] })),
    reachMatrix(PEOPLE, partialOverrides),
  );
  const partialRuntime = makeRuntime({});
  const partialResult = await dispatchBeat(
    exchangeOf({ reach: [reachRow(ZHOU, BAI, true, 'clear')] }),
    emptyLives(), partialRuntime.runtime, makePort().port, [], partialEntry,
  );
  ok(partialResult, '稀疏部分 reach 语义一致');
  const partialByActor = byActor(partialRuntime.calls.run);
  assert.deepEqual(partialByActor.get(BAI).packet.situation.present, [ZHOU]);
  assert.deepEqual(partialByActor.get(ZHOU).packet.situation.present, []);
  assert.deepEqual(partialByActor.get(LAO).packet.situation.present, []);

  // 负向兜底：场景 reach 缺行并不等于“随便”，entry 能见但 exchange 不能见仍必须 invalid。
  const mismatchEntry = projectionOf(PEOPLE.map((name, index) => ({ name, life: clean[index] })), allReach(PEOPLE));
  const mismatchRuntime = makeRuntime({});
  const mismatch = await dispatchBeat(exchangeOf({ reach: [] }), emptyLives(), mismatchRuntime.runtime, makePort().port, [], mismatchEntry);
  failed(mismatch, 'invalid', 'entry 全见但 exchange 全不可见');
  assert.equal(mismatchRuntime.calls.run.length, 0);
});

/* ================================================================== */
/* 5. dispatchBeat 两拍：首拍独立、第二拍只投本人且仅实际转送            */
/* ================================================================== */

test('dispatchBeat 两拍（entry）：首拍同拍互不可见；第二拍仅实际转送、半听不补全不认源、未见不到、未选不进', async () => {
  const clean = castFixture();
  const reach = reachMatrix(PEOPLE, {
    [`${ZHOU}>${BAI}`]: { sight: true, hearing: 'clear' },
    [`${ZHOU}>${LAO}`]: { sight: false, hearing: 'partial' },
    [`${BAI}>${ZHOU}`]: { sight: true, hearing: 'clear' },
    [`${BAI}>${LAO}`]: { sight: true, hearing: 'none' },
  });
  const entry = projectionOf(PEOPLE.map((name, index) => ({ name, life: clean[index] })), reach);
  const markers = castMarkers();

  const responses = {
    [ZHOU]: (request) => reply(request, {
      outcome: 'speak', text: 'ZD_开场台词甲乙', actionText: 'ZA_抬手示意', privateNote: 'Z_PRIVATE_TURN1',
    }),
    [BAI]: (request) => reply(request, { outcome: 'speak', text: 'BD_未选台词', privateNote: 'B_PRIVATE_TURN1' }),
    [LAO]: (request) => reply(request, { outcome: 'silent', text: '', privateNote: 'L_PRIVATE_TURN1' }),
  };
  const runtime = makeRuntime(responses);
  const { port } = makePort();
  const first = ok(await dispatchBeat(exchangeOf({ reach }), emptyLives(), runtime.runtime, port, [], entry), '首拍');
  assert.deepEqual(first.map(row => [row.holder, row.state]), [[ZHOU, 'candidate'], [BAI, 'candidate'], [LAO, 'silent']]);
  assert.equal(runtime.calls.run.length, 3);

  const firstByActor = byActor(runtime.calls.run);
  assert.deepEqual(firstByActor.get(ZHOU).packet.situation.present, [BAI], '周衡只看得见白露，看不见老掌柜');
  assert.deepEqual(firstByActor.get(BAI).packet.situation.present, [ZHOU]);
  assert.deepEqual(firstByActor.get(LAO).packet.situation.present, [BAI]);
  assertOwnEntryOnly(runtime.calls.run, markers, '首拍');
  for (const call of runtime.calls.run) {
    assert.deepEqual(call.packet.perceived, [], '首拍没有转送感知');
    assert.equal(Object.hasOwn(call.packet, 'ownOutward'), false, '首拍没有已选外显');
    assert.equal(call.packet.entryLife.asOf, AS_OF);
  }
  // 同拍互不可见：首拍没有人收到同拍任何候选文本或动作。
  for (const call of runtime.calls.run) {
    assertAbsent(call.prompt, ['ZD_开场台词甲乙', 'ZA_抬手示意', 'BD_未选台词'], `首拍 ${call.actor}`);
  }

  const zRef = refOf(first, ZHOU);
  const bRef = refOf(first, BAI);

  const secondScene = exchangeOf({
    reach,
    candidates: [
      { candidateId: zRef, actor: ZHOU, outcome: 'speak', text: 'ZD_开场台词甲乙', actionText: 'ZA_抬手示意' },
      { candidateId: bRef, actor: BAI, outcome: 'speak', text: 'BD_未选台词' },
    ],
    chosen: [zRef],
    deliveries: [
      { fromCandidateId: zRef, toHolder: BAI, fragment: 'ZD_开场台词甲乙', basis: '本拍：周衡→白露 heard', channel: 'heard', recognizedFrom: ZHOU },
      { fromCandidateId: zRef, toHolder: BAI, fragment: 'ZA_抬手示意', basis: '本拍：周衡→白露 saw', channel: 'saw', recognizedFrom: ZHOU },
      { fromCandidateId: zRef, toHolder: LAO, fragment: 'ZD_开', basis: '本拍：周衡→老掌柜 half_heard', channel: 'half_heard' },
    ],
  });

  responses[ZHOU] = (request) => reply(request, { outcome: 'silent', text: '' });
  responses[BAI] = (request) => reply(request, { outcome: 'speak', text: 'B_SECOND_REPLY' });
  responses[LAO] = (request) => reply(request, { outcome: 'speak', text: 'L_SECOND_REPLY' });

  const second = ok(await dispatchBeat(secondScene, emptyLives(), runtime.runtime, port, [], entry), '第二拍');
  assert.deepEqual(second.map(row => [row.holder, row.state]), [[ZHOU, 'silent'], [BAI, 'candidate'], [LAO, 'candidate']]);
  assert.equal(runtime.calls.run.length, 6);
  const secondByActor = byActor(runtime.calls.run.slice(3));

  assert.deepEqual(secondByActor.get(BAI).packet.perceived, [
    { channel: 'heard', fragment: 'ZD_开场台词甲乙', recognizedFrom: ZHOU },
    { channel: 'saw', fragment: 'ZA_抬手示意', recognizedFrom: ZHOU },
  ]);
  assert.deepEqual(secondByActor.get(LAO).packet.perceived, [
    { channel: 'half_heard', fragment: 'ZD_开' },
  ], '半听只给实际片段，不补全、不认源');
  assert.equal(Object.hasOwn(secondByActor.get(LAO).packet.perceived[0], 'recognizedFrom'), false);
  assert.deepEqual(secondByActor.get(ZHOU).packet.perceived, [], '未见不到：周衡没有收到任何转送');
  assert.deepEqual(secondByActor.get(ZHOU).packet.ownOutward.items, [
    { kind: 'said', text: 'ZD_开场台词甲乙' }, { kind: 'did', text: 'ZA_抬手示意' },
  ], '本人已选外显只回本人，说/做分开');
  assert.equal(Object.hasOwn(secondByActor.get(BAI).packet, 'ownOutward'), false, '未选候选没有外显');
  assert.equal(Object.hasOwn(secondByActor.get(LAO).packet, 'ownOutward'), false);

  for (const call of runtime.calls.run.slice(3)) {
    assert.equal(call.prompt, actorPrompt(call.packet));
    assert.equal(call.packet.entryLife.asOf, AS_OF);
    assert.deepEqual(call.packet.entryLife, clean[PEOPLE.indexOf(call.actor)], '第二拍仍是同一份本人 entryLife');
    assert.equal(call.packet.situation.doing, clean[PEOPLE.indexOf(call.actor)].doing.map(item => item.text).join('；'));
    assert.equal(call.packet.memories.length, 0);
    assert.equal(Object.hasOwn(call.packet.situation, 'atCut'), false);
  }
  assertOwnEntryOnly(runtime.calls.run.slice(3), markers, '第二拍');

  // 半听不补全：老掌柜看不到整句，也看不到动作；未见不到：老掌柜看不到周衡的动作。
  const laoPrompt = secondByActor.get(LAO).prompt;
  assert.equal(laoPrompt.includes('ZD_开场台词甲乙'), false, '半听不得看到整句');
  assert.equal(laoPrompt.includes('ZA_抬手示意'), false, 'sight=false 不得看到动作');
  assert.equal(laoPrompt.includes('"recognizedFrom"'), false, '半听匿名，不带来源字段');
  assert.ok(laoPrompt.includes('ZD_开'));
  const baiPrompt = secondByActor.get(BAI).prompt;
  assert.ok(baiPrompt.includes('ZD_开场台词甲乙'));
  assert.ok(baiPrompt.includes('ZA_抬手示意'));
  assert.equal(baiPrompt.includes('ZD_开"'), false, '白露只收到明确转送的整句，不混入别人的半句');

  // 未选候选不进任何第二拍请求；同拍互不可见继续成立。
  for (const call of runtime.calls.run.slice(3)) {
    assertAbsent(call.prompt, ['BD_未选台词', 'B_SECOND_REPLY', 'L_SECOND_REPLY'], `第二拍 ${call.actor}`);
  }
  assertAbsent(JSON.stringify(second), ['Z_PRIVATE_TURN1', 'B_PRIVATE_TURN1', 'L_PRIVATE_TURN1', 'privateNote'], 'dispatchBeat 公开行');
});

/* ================================================================== */
/* 6. openBeat 两拍：无对白 act、retainable/carryFor/priorFor 原规则      */
/* ================================================================== */

test('openBeat 两拍（entry）：无对白 act 改变下一拍；carry/retainable/priorFor 原规则；entryLife 两拍同 asOf；未选与私念不泄', async () => {
  const clean = castFixture();
  const reach = reachMatrix(PEOPLE, {
    [`${ZHOU}>${BAI}`]: { sight: true, hearing: 'clear' },
    [`${ZHOU}>${LAO}`]: { sight: false, hearing: 'partial' },
    [`${BAI}>${ZHOU}`]: { sight: true, hearing: 'clear' },
    [`${BAI}>${LAO}`]: { sight: true, hearing: 'none' },
  });
  const entry = projectionOf(PEOPLE.map((name, index) => ({ name, life: clean[index] })), reach);
  const markers = castMarkers();
  const carry = [
    { holder: ZHOU, kind: 'said', fragment: '前章旧话', offset: 0 },
    { holder: BAI, kind: 'saw', fragment: '另有一句', offset: 5 },
  ];
  const responses = {
    [ZHOU]: (request) => reply(request, {
      outcome: 'speak', text: 'ZD_开场台词', actionText: 'ZA_抬手示意', privateNote: 'Z_私念_第一拍',
    }),
    [BAI]: (request) => reply(request, { outcome: 'act', text: 'BA_推窗', privateNote: 'B_私念_第一拍' }),
    [LAO]: (request) => reply(request, { outcome: 'speak', text: 'LD_未选台词', privateNote: 'L_私念_第一拍' }),
  };
  const built = makeAccess({ reach, entry, responses, carry });
  const bookBefore = JSON.stringify(built.access.book);
  const sceneBefore = JSON.stringify(built.access.scene);
  const entryBefore = JSON.stringify(built.access.scene.entry);
  const opened = openBeat(built.access);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const beat = opened.value;

  const first = ok(await beat.first(), '首拍');
  assert.equal(built.calls.run.length, 3);
  assert.deepEqual(first.rows.map(row => [row.actor, row.state]), [[ZHOU, 'candidate'], [BAI, 'candidate'], [LAO, 'candidate']]);
  assert.deepEqual(first.retainable, [], '首拍不产 retainable');

  const firstByActor = byActor(built.calls.run);
  for (const call of built.calls.run) {
    assert.equal(call.prompt, actorPrompt(call.packet));
    assert.equal(call.packet.entryLife.asOf, AS_OF);
    assert.deepEqual(call.packet.entryLife, clean[PEOPLE.indexOf(call.actor)]);
    assert.equal(call.packet.situation.doing, clean[PEOPLE.indexOf(call.actor)].doing.map(item => item.text).join('；'));
    assert.deepEqual(call.packet.perceived, [], '首拍没有转送感知');
    assert.equal(Object.hasOwn(call.packet, 'ownOutward'), false);
  }
  assertOwnEntryOnly(built.calls.run, markers, 'openBeat 首拍');
  assert.deepEqual(firstByActor.get(ZHOU).packet.situation.present, [BAI]);
  assert.deepEqual(firstByActor.get(BAI).packet.situation.present, [ZHOU]);
  assert.deepEqual(firstByActor.get(LAO).packet.situation.present, [BAI], 'sight 才进 present：老掌柜看不见周衡');

  // priorFor 原样：旧书位 carry 仍按人分别进 priorScene / priorActions，不混入 entryLife。
  assert.deepEqual(firstByActor.get(ZHOU).packet.priorScene, { said: [{ text: '前章旧话', times: 1 }], heard: [] });
  assert.equal(Object.hasOwn(firstByActor.get(ZHOU).packet, 'priorActions'), false);
  assert.deepEqual(firstByActor.get(BAI).packet.priorActions, { did: [], saw: [{ fragment: '另有一句' }] });
  assert.equal(Object.hasOwn(firstByActor.get(BAI).packet, 'priorScene'), false);
  assert.equal(Object.hasOwn(firstByActor.get(LAO).packet, 'priorScene'), false);
  assert.equal(Object.hasOwn(firstByActor.get(LAO).packet, 'priorActions'), false);

  // 首拍同拍互不可见。
  for (const call of built.calls.run) {
    assertAbsent(call.prompt, ['ZD_开场台词', 'ZA_抬手示意', 'BA_推窗', 'LD_未选台词'], `openBeat 首拍 ${call.actor}`);
  }

  const zRef = refOf(first.rows, ZHOU);
  const bRef = refOf(first.rows, BAI);
  const lRef = refOf(first.rows, LAO);

  responses[ZHOU] = (request) => reply(request, { outcome: 'silent', text: '' });
  responses[BAI] = (request) => reply(request, { outcome: 'speak', text: 'BD_第二拍回应', privateNote: 'B_私念_第二拍' });
  responses[LAO] = (request) => reply(request, { outcome: 'speak', text: 'LD_第二拍回应', privateNote: 'L_私念_第二拍' });

  const second = ok(await beat.next([zRef, bRef], [
    { ref: zRef, to: BAI, channel: 'heard', fragment: 'ZD_开场台词', recognized: true },
    { ref: zRef, to: BAI, channel: 'saw', fragment: 'ZA_抬手示意', recognized: true },
    { ref: zRef, to: LAO, channel: 'half_heard', fragment: 'ZD_开' },
    { ref: bRef, to: LAO, channel: 'saw', fragment: 'BA_推窗', recognized: true },
  ]), '第二拍');
  assert.equal(built.calls.run.length, 6);
  assert.deepEqual(second.retainable, [zRef, bRef], 'retainable 仅第一拍已选 speak/act；未选老掌柜不入');
  assert.deepEqual(second.rows.map(row => [row.actor, row.state]), [
    [ZHOU, 'silent'], [BAI, 'candidate'], [LAO, 'candidate'],
  ]);

  const secondByActor = byActor(built.calls.run.slice(3));
  assert.deepEqual(secondByActor.get(BAI).packet.perceived, [
    { channel: 'heard', fragment: 'ZD_开场台词', recognizedFrom: ZHOU },
    { channel: 'saw', fragment: 'ZA_抬手示意', recognizedFrom: ZHOU },
  ]);
  // 无对白 act 能改变下一拍：老掌柜没听见白露说话（hearing=none），但实际看见了她的动作。
  assert.deepEqual(secondByActor.get(LAO).packet.perceived, [
    { channel: 'half_heard', fragment: 'ZD_开' },
    { channel: 'saw', fragment: 'BA_推窗', recognizedFrom: BAI },
  ]);
  assert.equal(Object.hasOwn(secondByActor.get(LAO).packet.perceived[0], 'recognizedFrom'), false);
  assert.ok(secondByActor.get(LAO).prompt.includes('BA_推窗'), '无对白动作应进入下一拍');
  assert.equal(secondByActor.get(LAO).prompt.includes('BD_第二拍回应'), false, '同拍别人的新候选不可见');
  assert.equal(secondByActor.get(LAO).prompt.includes('ZD_开场台词'), false, '半听不得补全整句');
  assert.equal(secondByActor.get(LAO).prompt.includes('ZA_抬手示意'), false, '未见不到周衡的动作');
  assert.deepEqual(secondByActor.get(ZHOU).packet.perceived, [], '只投实际转送：周衡没收到任何人的片段');
  assert.deepEqual(secondByActor.get(ZHOU).packet.ownOutward.items, [
    { kind: 'said', text: 'ZD_开场台词' }, { kind: 'did', text: 'ZA_抬手示意' },
  ]);
  assert.deepEqual(secondByActor.get(BAI).packet.ownOutward.items, [{ kind: 'did', text: 'BA_推窗' }],
    '无对白 act 作为本人 did 外显保留');
  assert.equal(Object.hasOwn(secondByActor.get(LAO).packet, 'ownOutward'), false, '未选候选不进 ownOutward');

  for (const call of built.calls.run.slice(3)) {
    assert.equal(call.prompt, actorPrompt(call.packet));
    assert.equal(call.packet.entryLife.asOf, AS_OF);
    assert.deepEqual(call.packet.entryLife, clean[PEOPLE.indexOf(call.actor)], '第二拍仍按人给同一份本人 entryLife');
    assert.equal(call.packet.situation.doing, clean[PEOPLE.indexOf(call.actor)].doing.map(item => item.text).join('；'));
  }
  assertOwnEntryOnly(built.calls.run.slice(3), markers, 'openBeat 第二拍');

  // 未选台词不进任何第二拍请求；公开结果不含私念/内部字段。
  for (const call of built.calls.run.slice(3)) {
    assertAbsent(call.prompt, ['LD_未选台词', 'BD_第二拍回应', 'LD_第二拍回应'], `openBeat 第二拍 ${call.actor}`);
  }
  for (const value of [first, second]) {
    const json = JSON.stringify(value);
    assertAbsent(json, [
      '私念', 'privateNote', 'packet', 'prompt', 'evidence', 'finalMessage', 'candidateId', 'basis',
    ], '公开回执');
  }
  assert.deepEqual(Object.keys(second.rows[0]).sort(), ['actor', 'state'], '非候选行只有公开字段');
  assert.equal(Object.hasOwn(second.rows[0], 'ref'), false);

  // carryFor 原规则：只收 retainable 里明确点的 refs，逐人五类片段唯一定位。
  const frozenText = 'ZD_开场台词，同时 ZA_抬手示意。白露 BA_推窗。';
  const carried = ok(beat.carryFor(frozenText, [zRef, bRef]), 'carryFor');
  const tuples = carried.map(item => [item.holder, item.kind, item.fragment, item.recognizedFrom ?? '-'].join('|')).sort();
  assert.deepEqual(tuples, [
    `${ZHOU}|said|ZD_开场台词|-`,
    `${ZHOU}|did|ZA_抬手示意|-`,
    `${BAI}|heard|ZD_开场台词|${ZHOU}`,
    `${BAI}|saw|ZA_抬手示意|${ZHOU}`,
    `${LAO}|half_heard|ZD_开|-`,
    `${BAI}|did|BA_推窗|-`,
    `${LAO}|saw|BA_推窗|${BAI}`,
  ].sort());
  for (const item of carried) {
    assert.equal(frozenText.slice(item.offset, item.offset + item.fragment.length), item.fragment, 'offset 可逐字 slice 复核');
    assert.equal(frozenText.indexOf(item.fragment), item.offset, '片段只能唯一出现');
  }
  // 只保留第一拍已选中的周衡：不并进白露自己的动作/被看见。
  const onlyZhou = ok(beat.carryFor(frozenText, [zRef]), 'carryFor 只选周衡');
  assert.equal(JSON.stringify(onlyZhou).includes('BA_推窗'), false, '未保留 ref 的片段不跨人');
  assert.deepEqual(onlyZhou.map(item => item.kind).sort(), ['did', 'half_heard', 'heard', 'said', 'saw']);
  // 未选候选的 ref 不在 retainable：不可保留。
  failed(beat.carryFor(frozenText, [lRef]), 'blocked', '未选候选 ref 不可保留');

  // 输入/书位不变：openBeat 与两拍都不改 book/scene/entry。
  assert.equal(JSON.stringify(built.access.book), bookBefore, '不改 CurrentBook');
  assert.equal(JSON.stringify(built.access.scene), sceneBefore, '不改 BoundScene');
  assert.equal(JSON.stringify(built.access.scene.entry), entryBefore, '不改 entry 投影');
});

/* ================================================================== */
/* 7. openBeat（entry）：状态分开                                       */
/* ================================================================== */

test('openBeat（entry）：silent/failed/timeout/cancelled/unverified 分开，不重抽、不外传错误文本、只给候选发 ref', async () => {
  const cast = ['甲', '乙', '丙', '丁', '戊', '己'];
  const lives = cast.map((name, index) => entryLife(AS_OF, {
    history: [fact(`STATE_${index + 1}_${name}_历史`)],
    doing: [fact(`STATE_DOING_${index + 1}_${name}`)],
    unknowns: [`STATE_UNKNOWN_${index + 1}_${name}`],
  }));
  const reach = allReach(cast);
  const entry = projectionOf(cast.map((name, index) => ({ name, life: lives[index] })), reach);
  const responses = {
    [cast[0]]: (request) => reply(request, { outcome: 'speak', text: 'STATE_OK_LINE', privateNote: 'STATE_PRIVATE_SECRET' }),
    [cast[1]]: (request) => reply(request, { outcome: 'silent', text: '', privateNote: 'STATE_PRIVATE_SECRET' }),
    [cast[2]]: { status: 'failed', code: 'fake_failed', message: 'SECRET_FAIL_DETAIL' },
    [cast[3]]: { status: 'timeout', code: 'fake_timeout', message: 'SECRET_TIMEOUT_DETAIL' },
    [cast[4]]: { status: 'cancelled', code: 'fake_cancel', message: 'SECRET_CANCEL_DETAIL' },
    [cast[5]]: (request) => reply(request, { outcome: 'speak', text: 'STATE_TAMPERED' }, { finalMessage: 'TAMPERED_FINAL' }),
  };
  const built = makeAccess({ people: cast, reach, entry, responses });
  const opened = openBeat(built.access);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const beat = opened.value;

  const first = ok(await beat.first(), '状态首拍');
  assert.deepEqual(first.rows.map(row => [row.actor, row.state]), [
    [cast[0], 'candidate'],
    [cast[1], 'silent'],
    [cast[2], 'failed'],
    [cast[3], 'timeout'],
    [cast[4], 'cancelled'],
    [cast[5], 'unverified'],
  ], '失败/超时/取消/未核/沉默必须彼此分开，空响应不是 silent 之外的状态');
  assert.equal(built.calls.run.length, 6);
  assert.equal(built.state.issueCount, 1, '只有已核候选拿 ref；其它状态不占编号');

  const candidateRow = first.rows[0];
  assert.deepEqual(Object.keys(candidateRow).sort(), ['actor', 'outcome', 'ref', 'state', 'text']);
  for (const row of first.rows.slice(1)) {
    assert.deepEqual(Object.keys(row).sort(), ['actor', 'state'], `${row.actor} 非候选行不得带 outcome/ref/text`);
  }
  const visible = JSON.stringify(first);
  assertAbsent(visible, [
    'STATE_PRIVATE_SECRET', 'SECRET_FAIL_DETAIL', 'SECRET_TIMEOUT_DETAIL', 'SECRET_CANCEL_DETAIL',
    'STATE_TAMPERED', 'TAMPERED_FINAL', 'privateNote', 'evidence', 'finalMessage', 'candidateId', 'packet', 'prompt',
  ], '状态公开行');

  // 六个实际请求都带本人 entryLife，同一 asOf，互不串人。
  assert.equal(built.calls.run.length, 6);
  for (const call of built.calls.run) {
    const index = cast.indexOf(call.actor);
    assert.equal(call.prompt, actorPrompt(call.packet));
    assert.equal(call.packet.entryLife.asOf, AS_OF);
    assert.deepEqual(call.packet.entryLife, lives[index]);
    assert.equal(call.packet.situation.doing, `STATE_DOING_${index + 1}_${call.actor}`);
    assert.ok(call.prompt.includes(`STATE_${index + 1}_${call.actor}_历史`));
    assert.ok(call.prompt.includes(`STATE_UNKNOWN_${index + 1}_${call.actor}`));
    for (let other = 0; other < cast.length; other += 1) {
      if (other === index) continue;
      assert.equal(call.prompt.includes(`STATE_${other + 1}_${cast[other]}_历史`), false,
        `${call.actor} 不得看见 ${cast[other]} 的生活`);
    }
  }

  // 不重抽：同一场 first 只能一次。
  const again = await beat.first();
  failed(again, 'blocked', 'first 重入');
  assert.equal(built.calls.run.length, 6, '失败/超时/取消/未核/沉默后不自动重抽，也不因重入多派');
});

/* ================================================================== */
/* 8. openBeat（entry）：坏 entry invalid；scene.entry 漂移 stale        */
/* ================================================================== */

test('openBeat（entry）：坏 entry 一律 invalid；scene.entry 任一处漂移判 stale 且零新派发；旧无 entry 仍可用', async () => {
  const clean = castFixture();
  const reach = allReach(PEOPLE);
  const baseEntry = projectionOf(PEOPLE.map((name, index) => ({ name, life: clean[index] })), reach);

  const expectPrepareInvalid = (entry, label) => {
    const built = makeAccess({ reach, entry });
    const opened = openBeat(built.access);
    assert.equal(opened.ok, false, `${label} 应被 openBeat 判无效`);
    assert.equal(opened.code, 'invalid', label);
    return built;
  };
  expectPrepareInvalid(null, 'entry 为 null');
  expectPrepareInvalid({ ...structuredClone(baseEntry), asOf: '' }, 'asOf 为空');
  expectPrepareInvalid({ ...structuredClone(baseEntry), place: '' }, 'place 为空');
  expectPrepareInvalid({ ...structuredClone(baseEntry), people: [...baseEntry.people].reverse() }, 'people 顺序错');
  expectPrepareInvalid({ ...structuredClone(baseEntry), people: baseEntry.people.slice(0, 2) }, 'people 少人');
  const broken = (mutate) => {
    const e = structuredClone(baseEntry);
    mutate(e);
    return e;
  };
  expectPrepareInvalid(broken((e) => { e.people[0].name = '冒名者'; }), 'people 换名');
  expectPrepareInvalid(broken((e) => { e.people[0].life.asOf = '另一时点'; }), 'life.asOf 不同');
  expectPrepareInvalid(broken((e) => { e.people[0].life.history = '坏'; }), 'life.history 非数组');
  expectPrepareInvalid(broken((e) => { delete e.people[0].life.note; }), 'life 缺 note');
  expectPrepareInvalid(broken((e) => { delete e.reach; }), '缺 reach');
  expectPrepareInvalid(broken((e) => { e.reach = e.reach.slice(1); }), 'reach 少行');
  expectPrepareInvalid(broken((e) => { e.reach[0].sight = !e.reach[0].sight; }), 'reach sight 改');
  expectPrepareInvalid(broken((e) => { e.reach[0].hearing = 'none'; }), 'reach hearing 改');
  expectPrepareInvalid(broken((e) => { e.reach.push({ ...e.reach[0] }); }), 'reach 重复');
  expectPrepareInvalid(broken((e) => { e.reach.push(reachRow(ZHOU, ZHOU, true, 'clear')); }), 'reach 自指');
  expectPrepareInvalid(broken((e) => { e.reach[0].from = '不在场的人'; }), 'reach 未知人物');

  // 旧无 entry：照常 openBeat / first；packet 没有 entryLife，也不凭空造。
  const legacyAccess = makeAccess({ reach });
  const legacyOpened = openBeat(legacyAccess.access);
  assert.equal(legacyOpened.ok, true, JSON.stringify(legacyOpened));
  const legacyFirst = ok(await legacyOpened.value.first(), '旧无 entry 首拍');
  assert.deepEqual(legacyFirst.rows.map(row => row.actor), PEOPLE);
  assert.equal(legacyAccess.calls.run.length, 3);
  for (const call of legacyAccess.calls.run) {
    assert.equal(Object.hasOwn(call.packet, 'entryLife'), false, '旧路径不得出现 entryLife');
    assert.equal(Object.hasOwn(call.packet.situation, 'doing'), false);
    assert.deepEqual(call.packet.memories, []);
    assert.equal(Object.hasOwn(call.packet, 'priorScene'), false);
  }
  legacyOpened.value.close();

  // 首拍前改 entry 文字 → first stale，零调用。
  {
    const built = makeAccess({ reach, entry: structuredClone(baseEntry) });
    const opened = openBeat(built.access);
    assert.equal(opened.ok, true);
    built.access.scene.entry.people[0].life.history[0].text = 'FIRST_TAMPERED';
    const result = await opened.value.first();
    failed(result, 'stale', '首拍前 entry 漂移');
    assert.equal(built.calls.run.length, 0, 'entry 漂移后不得调用 runtime.run');
    assert.equal(built.calls.preflight.length, 0, 'entry 漂移后不得预检');
  }

  const openWithEntry = (responses = {}) => {
    const built = makeAccess({ reach, entry: structuredClone(baseEntry), responses });
    const opened = openBeat(built.access);
    assert.equal(opened.ok, true, JSON.stringify(opened));
    return { ...built, beat: opened.value };
  };

  const driftCases = [
    ['asOf', (entry) => { entry.asOf = '另一时点'; }],
    ['place', (entry) => { entry.place = '别处'; }],
    ['history 文字', (entry) => { entry.people[0].life.history[0].text = '改过的历史'; }],
    ['feelings basis', (entry) => { entry.people[0].life.feelings[0].basis = 'fixed'; }],
    ['doing 文字', (entry) => { entry.people[1].life.doing[0].text = '改过的手头事'; }],
    ['sayings belief', (entry) => { entry.people[0].life.sayings[0].belief = 'rejects'; }],
    ['obligations status', (entry) => { entry.people[0].life.obligations[0].status = 'done'; }],
    ['unknowns', (entry) => { entry.people[0].life.unknowns[0] = '改过的未知'; }],
    ['note', (entry) => { entry.people[0].life.note = '改过的说明'; }],
    ['reach sight', (entry) => { entry.reach[0].sight = !entry.reach[0].sight; }],
    ['reach hearing', (entry) => { entry.reach[0].hearing = entry.reach[0].hearing === 'clear' ? 'none' : 'clear'; }],
    ['整份替换 entry', (entry) => { entry.people[1].life.history[0].text += '_换'; }],
    ['多塞额外键', (entry) => { entry.authorNote = 'EXTRA'; }],
  ];
  for (const [label, mutate] of driftCases) {
    const setup = openWithEntry();
    const first = ok(await setup.beat.first(), `${label} 首拍`);
    assert.equal(setup.calls.run.length, 3);
    mutate(setup.access.scene.entry);
    const result = await setup.beat.next([], []);
    failed(result, 'stale', `首拍后 entry 漂移：${label}`);
    assert.equal(setup.calls.run.length, 3, `${label}：entry 漂移后不得派第二拍`);
  }
});

/* ================================================================== */
/* 9. A 的投影 → B 的派发：整链对照                                      */
/* ================================================================== */

test('validateEntryBrief→entrySceneProjection→dispatchBeat：A 的投影逐人进包、note 为 ENTRY_LIFE_NOTE、quote/reserved/locked 不进', async () => {
  const rawBrief = {
    at: AS_OF,
    place: PLACE,
    protagonist: ZHOU,
    locked: ['LOCKED_BRIEF_ONLY'],
    reserved: ['RESERVED_BRIEF_ONLY'],
    people: [
      {
        name: ZHOU,
        life: [
          { kind: 'history', text: 'Z_BRIEF_历史', basis: 'fixed', quote: 'QUOTE_BRIEF_ONLY' },
          { kind: 'feeling', text: 'Z_BRIEF_心情', basis: 'proposal' },
          { kind: 'plan', text: 'Z_BRIEF_打算', basis: 'unknown' },
          { kind: 'doing', text: 'Z_BRIEF_手头事', basis: 'fixed' },
          {
            kind: 'saying', text: 'Z_BRIEF_书外掌故', basis: 'proposal', heard: 'half', origin: 'real-world',
            sourceKnown: false, meaningKnown: false, belief: 'doubts',
          },
          {
            kind: 'obligation', text: 'Z_BRIEF_欠三文钱', basis: 'fixed', debtKind: 'debt', role: 'debtor',
            counterparty: BAI, status: 'open',
          },
          { kind: 'unknown', text: 'Z_BRIEF_不知敲钟人', basis: 'unknown' },
        ],
      },
      {
        name: BAI,
        life: [
          {
            kind: 'saying', text: 'B_BRIEF_听说河神', basis: 'rumor', heard: 'whole', origin: 'in-world',
            sourceKnown: false, meaningKnown: false,
          },
          { kind: 'doing', text: 'B_BRIEF_正收药包', basis: 'proposal' },
          {
            kind: 'obligation', text: 'B_BRIEF_答应看灯', basis: 'proposal', debtKind: 'promise',
            role: 'promisor', counterparty: ZHOU, status: 'claimed',
          },
        ],
      },
    ],
    reach: [
      { from: ZHOU, to: BAI, sight: true, hearing: 'partial' },
      { from: BAI, to: ZHOU, sight: false, hearing: 'none' },
    ],
  };
  const validated = validateEntryBrief(rawBrief);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  const view = validated.value;
  const projection = entrySceneProjection(view);
  assert.equal(projection.asOf, AS_OF);
  assert.equal(JSON.stringify(projection).includes('QUOTE_BRIEF_ONLY'), false, 'A 的投影本身不带 quote');
  assert.equal(JSON.stringify(projection).includes('RESERVED_BRIEF_ONLY'), false);
  assert.equal(JSON.stringify(projection).includes('LOCKED_BRIEF_ONLY'), false);

  const exchange = {
    edition: { ...EDITION },
    through: THROUGH,
    place: view.place,
    people: view.people.map(person => person.name),
    reach: view.reach.map(row => ({ ...row })),
    candidates: [],
    chosen: [],
    deliveries: [],
  };
  const runtime = makeRuntime({});
  const result = await dispatchBeat(
    exchange,
    emptyLives([ZHOU, BAI]),
    runtime.runtime,
    makePort().port,
    [],
    projection,
  );
  const rows = ok(result, 'A 投影进 dispatchBeat');
  assert.deepEqual(rows.map(row => [row.holder, row.state]), [[ZHOU, 'silent'], [BAI, 'silent']]);
  assert.equal(runtime.calls.run.length, 2);

  const byName = byActor(runtime.calls.run);
  for (let index = 0; index < view.people.length; index += 1) {
    const person = view.people[index];
    const call = byName.get(person.name);
    assert.ok(call, `缺少 ${person.name} 的请求`);
    assert.deepEqual(call.packet.entryLife, projection.people[index].life, `${person.name} 的 entryLife 与 A 投影逐字段一致`);
    assert.equal(call.packet.entryLife.note, ENTRY_LIFE_NOTE);
    assert.equal(call.packet.entryLife.asOf, view.at);
    assert.equal(call.packet.situation.location, view.place);
    assert.equal(call.packet.situation.doing, person.life.doing.map(item => item.text).join('；'));
    assert.equal(call.prompt, actorPrompt(call.packet));
    assert.deepEqual(call.packet.memories, [], 'entry 模式不从 view 的旧桶重复投');
    assert.equal(Object.hasOwn(call.packet.situation, 'atCut'), false);
    assert.deepEqual(call.packet.perceived, []);
  }
  // A 的 reach 原样决定 present：周衡→白露 可见（听得半清），白露→周衡 不可见不可听。
  assert.deepEqual(byName.get(ZHOU).packet.situation.present, [], '白露看不见周衡');
  assert.deepEqual(byName.get(BAI).packet.situation.present, [ZHOU], '周衡看得见白露');

  // 语义标记原样进了包：proposal/rumor/unknown/real-world 及半听不认源、欠付方向。
  const zLife = byName.get(ZHOU).packet.entryLife;
  assert.equal(zLife.history[0].basis, 'fixed');
  assert.equal(zLife.feelings[0].basis, 'proposal');
  assert.equal(zLife.plans[0].basis, 'unknown');
  assert.equal(zLife.sayings[0].origin, 'real-world');
  assert.equal(zLife.sayings[0].heard, 'half');
  assert.equal(zLife.sayings[0].sourceKnown, false);
  assert.equal(zLife.sayings[0].meaningKnown, false);
  assert.equal(zLife.sayings[0].belief, 'doubts');
  assert.equal(zLife.obligations[0].debtKind, 'debt');
  assert.equal(zLife.obligations[0].role, 'debtor');
  assert.equal(zLife.obligations[0].status, 'open');
  assert.deepEqual(zLife.unknowns, ['Z_BRIEF_不知敲钟人']);
  const bLife = byName.get(BAI).packet.entryLife;
  assert.equal(bLife.sayings[0].basis, 'rumor');
  assert.equal(bLife.sayings[0].origin, 'in-world');
  assert.equal(bLife.obligations[0].debtKind, 'promise');
  assert.equal(bLife.obligations[0].role, 'promisor');

  for (const call of runtime.calls.run) {
    const text = `${call.prompt}\n${JSON.stringify(call.packet)}`;
    assertAbsent(text, [
      'QUOTE_BRIEF_ONLY', 'RESERVED_BRIEF_ONLY', 'LOCKED_BRIEF_ONLY', 'QUOTE_LEAK',
    ], `${call.actor} 的整链请求`);
  }
});
