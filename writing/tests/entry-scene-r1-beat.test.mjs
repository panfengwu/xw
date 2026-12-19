/**
 * 全线 03｜R1 B 线返修专项：真正无前章 Book、respond changes（明确场面变化）、
 * 在途计数与 unknown doing 过滤。
 *
 * 全部为合成材料/编号替身；不联网、不调用真模型、不读真实资料。
 * 断言只看最终 prompt、实际请求记录与公开回执。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { dispatchBeat } from '../dist/application/series-beat.js';
import { openBeat } from '../dist/application/continuity-actors.js';
import { ENTRY_LIFE_NOTE } from '../dist/domain/entry-scene.js';

/* ------------------------------------------------------------------ */
/* 合成夹具                                                            */
/* ------------------------------------------------------------------ */

const EDITION = Object.freeze({
  workspace: 'WS-R1B', book: 'BOOK-R1B', line: 'LINE-R1B', version: 'VER-R1B', world: 'WORLD-R1B', anchors: 'ANCHORS-R1B',
});
const EDITION_ALT = Object.freeze({
  workspace: 'WS-R1B-ALT', book: 'BOOK-R1B-ALT', line: 'LINE-R1B-ALT', version: 'VER-R1B-ALT',
  world: 'WORLD-R1B-ALT', anchors: 'ANCHORS-R1B-ALT',
});
const THROUGH = 77;
const PLACE = '内柜';
const OUT = '门外';
const AS_OF = '第三日午后';
const NOTE = ENTRY_LIFE_NOTE;
const PEOPLE = ['甲', '乙', '丙'];
const [JIA, YI, BING] = PEOPLE;
const PROVIDER = 'fake-actor-r1b';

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
  return people.flatMap(from => people.filter(to => to !== from)
    .map(to => reachRow(from, to, sight, hearing)));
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

/** 本人入场前生活：七桶齐全，note 用 A 的 ENTRY_LIFE_NOTE。 */
function entryLife(over = {}) {
  return {
    asOf: AS_OF,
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

/** 旧路线 Life（entries 为空）：entry 模式仍要求每人一条合法 Life，但不从 entries 投知识/近况。 */
function lifeOf(holder, over = {}) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries: [], ...over };
}

function exchangeOf({
  people = PEOPLE, reach = allReach(people), edition = EDITION, candidates = [], chosen = [], deliveries = [],
} = {}) {
  return {
    edition: { ...edition },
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

function chapterOf(edition = EDITION) {
  return {
    edition: { ...edition }, order: 7, parent: null, title: '上一章', text: '前章旧话。另有一句。',
    revision: 'REV-7', draft: 'DRAFT-7', review: 'REVIEW-7', card: 'CARD-7',
  };
}

function currentBookOf(over = {}) {
  return { selected: { generation: 1, chapter: chapterOf() }, pin: null, carry: [], ...over };
}

function openingBook() {
  return { opening: 'entry-no-chapter', carry: [] };
}

/* ------------------------------------------------------------------ */
/* 运行端 / 访问数据替身                                                 */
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
 * 可控制回包的运行端替身：每个 actor 给数组时按调用顺序出队，给对象时每次同回包。
 * onRun(request, calls, state) 用于在真实 run 调用点翻转 verify（在途失效）。
 */
function makeRuntime(responses = {}, { onRun } = {}) {
  const calls = { preflight: [], run: [] };
  const queues = new Map();
  for (const [actor, value] of Object.entries(responses)) {
    queues.set(actor, Array.isArray(value) ? [...value] : value);
  }
  const runtime = {
    async preflight(input) {
      calls.preflight.push(input);
      return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' };
    },
    run(request) {
      calls.run.push(request);
      // 该确定性替身把一次 run 视为“宿主演员确已启动”；新事实语义下要有启动事件才算 confirmed。
      request.onHostStart?.('start-attempted');
      request.onHostStart?.('started');
      if (onRun !== undefined) onRun(request, calls);
      let value = queues.get(request.actor);
      if (Array.isArray(value)) value = value.shift();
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
    issue: () => `P-${++issued}`,
    signal: controller.signal,
    timeoutMs,
  };
  return { port, controller };
}

/**
 * 一次 openBeat 的完整 BeatAccess 替身。
 * book 缺省是真正无前章的 opening book；传 book 可测 CurrentBook 旧路；传 edition 可测 exchange.edition 取版。
 */
function makeAccess({
  people = PEOPLE,
  reach = allReach(people),
  entry,
  responses = {},
  book,
  edition = EDITION,
  timeoutMs = 1000,
  onRun,
} = {}) {
  const scene = {
    request: {
      atlas: { edition: { ...edition }, places: [PLACE], roads: [] },
      past: { edition: { ...edition }, through: THROUGH, initial: {}, rules: [], facts: [], notices: [] },
      cast: people.map(id => ({ id, born: 1, stays: [{ place: PLACE, start: 1, end: THROUGH + 50 }], details: [] })),
      author: { edition: { ...edition }, protagonist: people[0], locked: [], delegated: [], reserved: [] },
      exchange: exchangeOf({ people, reach, edition }),
    },
    lives: people.map(person => lifeOf(person, { edition: { ...edition } })),
    writer: { protagonist: people[0], locked: [], delegated: [], reserved: [], local: [], partial: false },
  };
  if (entry !== undefined) scene.entry = entry;
  const state = { alive: true, verifyCalls: 0, issueCount: 0 };
  const { runtime, calls } = makeRuntime(responses, {
    onRun: onRun === undefined ? undefined : (request, runCalls) => onRun(request, runCalls, state),
  });
  const controller = new AbortController();
  const bookValue = book !== undefined ? book : openingBook();
  const access = {
    book: bookValue,
    scene,
    runtime,
    issue: () => `R1B-${++state.issueCount}`,
    verify: async () => {
      state.verifyCalls += 1;
      return state.alive;
    },
    signal: controller.signal,
    timeoutMs,
  };
  return { access, runtime, calls, state, scene, book: bookValue, responses, controller };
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

function assertAbsent(text, markers, label) {
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `${label} 不得出现 ${marker}`);
  }
}

/** 每个实际请求的 prompt 必须正好是 actorPrompt(packet)，且 prompt 内材料包与 request.packet 一致。 */
function assertPromptMatches(calls) {
  for (const call of calls) {
    assert.equal(call.prompt, actorPrompt(call.packet));
    const marker = '仅使用下面的本角色材料：\n';
    const index = call.prompt.indexOf(marker);
    assert.ok(index >= 0);
    assert.deepEqual(JSON.parse(call.prompt.slice(index + marker.length)), call.packet);
  }
}

/* ================================================================== */
/* 1. R1-5 opening book：无 selected/chapter 两拍成功；坏/伪造仍 invalid  */
/* ================================================================== */

test('R1-5 opening book：{opening,carry:[]} 无 selected/chapter 也两拍成功；坏/伪造 book 与旧 CurrentBook 缺 selected 仍 invalid', async () => {
  const reach = allReach(PEOPLE);
  const entry = projectionOf(PEOPLE.map(name => ({
    name, life: entryLife({ doing: [fact(`${name}_在忙自己的事`)] }),
  })), reach);
  const action = '甲_抬手示意';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };

  const built = makeAccess({ reach, entry, responses });
  assert.deepEqual(Object.keys(built.access.book).sort(), ['carry', 'opening'], 'opening book 恰好两个键');
  assert.equal(built.access.book.opening, 'entry-no-chapter');
  assert.deepEqual(built.access.book.carry, []);
  for (const forbidden of ['selected', 'draft', 'review', 'card', 'order']) {
    assert.equal(JSON.stringify(built.access.book).includes(forbidden), false, `opening book 不得有 ${forbidden}`);
  }
  for (const forbidden of ['selected', 'chapter', 'draft', 'review', 'card']) {
    assert.equal(Object.hasOwn(built.access.book, forbidden), false, `opening book 不得有 ${forbidden} 键`);
  }
  const beat = ok(openBeat(built.access), 'opening openBeat');
  assert.equal(beat.dispatched(), 0);
  const first = ok(await beat.first(), 'opening 首拍');
  assert.equal(built.calls.run.length, 3);
  assert.deepEqual(first.rows.map(row => row.actor), PEOPLE);
  const jiaRef = refOf(first.rows, JIA);
  const second = ok(await beat.next([jiaRef], [
    { ref: jiaRef, to: YI, channel: 'saw', fragment: action, recognized: true },
  ]), 'opening 第二拍');
  assert.equal(built.calls.run.length, 6);
  assert.equal(beat.dispatched(), 6);
  assertPromptMatches(built.calls.run);
  const secondByActor = byActor(built.calls.run.slice(3));
  assert.deepEqual(secondByActor.get(YI).packet.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: JIA }]);
  assert.equal(secondByActor.get(JIA).packet.entryLife.asOf, AS_OF);
  assert.deepEqual(second.rows.map(row => [row.actor, row.state]), [[JIA, 'silent'], [YI, 'silent'], [BING, 'silent']]);
  assert.deepEqual(Object.keys(built.access.book).sort(), ['carry', 'opening'], '两拍都不改 book');
  beat.close();

  // 坏 / 伪造 book：一律 invalid，零调用；绝不把近似物猜成 opening。
  const validCurrent = currentBookOf();
  const badBooks = [
    ['空对象', {}],
    ['仅无 selected 的旧形状', { pin: null, carry: [] }],
    ['selected 为 null', { selected: null, pin: null, carry: [] }],
    ['缺 carry', { opening: 'entry-no-chapter' }],
    ['carry 非空', { opening: 'entry-no-chapter', carry: [{ holder: JIA, kind: 'said', fragment: '前话', offset: 0 }] }],
    ['carry 非数组', { opening: 'entry-no-chapter', carry: 'none' }],
    ['opening 标记不对', { opening: 'entry-open', carry: [] }],
    ['多出第三个键', { opening: 'entry-no-chapter', carry: [], extra: 'x' }],
    ['多 pin', { opening: 'entry-no-chapter', carry: [], pin: null }],
    ['opening+selected 混合', { opening: 'entry-no-chapter', carry: [], selected: validCurrent.selected }],
    ['selected+opening+pin 混合', { opening: 'entry-no-chapter', carry: [], pin: null, selected: validCurrent.selected }],
    ['CurrentBook 多 opening 键', { ...validCurrent, opening: 'entry-no-chapter' }],
  ];
  for (const [label, book] of badBooks) {
    const badBuilt = makeAccess({ reach, entry, book });
    failed(openBeat(badBuilt.access), 'invalid', `坏 book：${label}`);
    assert.equal(badBuilt.calls.run.length, 0, `${label}：不得派发`);
  }

  // 旧 CurrentBook 路径一字不放宽：合法者照旧可开；缺/坏 selected 仍 invalid。
  const currentBuilt = makeAccess({ reach, entry, book: validCurrent, responses });
  const currentBeat = ok(openBeat(currentBuilt.access), '合法 CurrentBook 仍可 openBeat');
  ok(await currentBeat.first(), 'CurrentBook 首拍');
  assert.equal(currentBuilt.calls.run.length, 3);
  currentBeat.close();
  for (const [label, book] of [
    ['缺 selected', { pin: null, carry: [] }],
    ['selected 坏 chapter（draft 非字符串）', { selected: { generation: 1, chapter: { ...chapterOf(), draft: 7 } }, pin: null, carry: [] }],
    ['selected 非对象', { selected: 'bad', pin: null, carry: [] }],
    ['pin 坏', { ...validCurrent, pin: { world: '', anchors: 'a' } }],
  ]) {
    const badBuilt = makeAccess({ reach, entry, book });
    failed(openBeat(badBuilt.access), 'invalid', `旧 CurrentBook：${label}`);
    assert.equal(badBuilt.calls.run.length, 0);
  }

  // opening：edition 从 exchange 取，四份 edition 仍须相同。
  const altEntry = projectionOf(PEOPLE.map(name => ({
    name, life: entryLife({ doing: [fact(`${name}_在忙自己的事`)] }),
  })), reach, { asOf: AS_OF });
  const altBuilt = makeAccess({ reach, entry: altEntry, edition: EDITION_ALT, responses });
  assert.equal(openBeat(altBuilt.access).ok, true, 'opening 的 edition 取自 exchange（四份同为 EDITION_ALT）');
  {
    const bad = makeAccess({ reach, entry });
    bad.access.scene.request.atlas.edition.world = 'OTHER_WORLD';
    failed(openBeat(bad.access), 'scope', 'opening 四份 edition 必须相同');
  }
  {
    const bad = makeAccess({ reach, entry });
    bad.access.scene.request.past.through = THROUGH + 1;
    failed(openBeat(bad.access), 'conflict', 'opening 仍要求 past.through === exchange.through');
  }
});

/* ================================================================== */
/* 2. R1-5 opening book 漂移（专属签名，liveMatches 仍能比）              */
/* ================================================================== */

test('R1-5 opening 漂移：book 被换/加键/塞 selected 或 CurrentBook 换 opening 都判 stale，零新派发', async () => {
  const reach = allReach(PEOPLE);
  const entry = projectionOf(PEOPLE.map(name => ({
    name, life: entryLife({ doing: [fact(`${name}_在忙`)] }),
  })), reach);
  const action = '甲_抬手示意';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const validCurrent = currentBookOf();
  const deliver = ref => [{ ref, to: YI, channel: 'saw', fragment: action, recognized: true }];

  const driftCases = [
    ['坏 opening（carry 非空）', () => ({ opening: 'entry-no-chapter', carry: [{ holder: JIA, kind: 'said', fragment: 'x', offset: 0 }] })],
    ['opening 加 selected', () => ({ opening: 'entry-no-chapter', carry: [], selected: validCurrent.selected })],
    ['opening 加额外键', () => ({ opening: 'entry-no-chapter', carry: [], extra: 1 })],
    ['opening 换成合法 CurrentBook', () => validCurrent],
  ];
  for (const [label, nextBook] of driftCases) {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), `openBeat ${label}`);
    const first = ok(await beat.first(), `${label} 首拍`);
    assert.equal(built.calls.run.length, 3);
    const ref = refOf(first.rows, JIA);
    built.access.book = nextBook();
    failed(await beat.next([ref], deliver(ref)), 'stale', `首拍后 book 漂移：${label}`);
    assert.equal(built.calls.run.length, 3, `${label}：漂移后不得派第二拍`);
  }

  // 首拍前 book 就换 → 零调用 stale。
  {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    built.access.book = validCurrent;
    failed(await beat.first(), 'stale', '首拍前 book 漂移');
    assert.equal(built.calls.run.length, 0);
  }

  // 反向：CurrentBook 路径两拍照旧；中途被换成 opening book → stale。
  {
    const built = makeAccess({ reach, entry, book: validCurrent, responses });
    const beat = ok(openBeat(built.access), 'CurrentBook openBeat');
    const first = ok(await beat.first(), 'CurrentBook 首拍');
    const ref = refOf(first.rows, JIA);
    assert.equal(built.calls.run.length, 3);
    built.access.book = openingBook();
    failed(await beat.next([ref], deliver(ref)), 'stale', 'CurrentBook 被换成 opening');
    assert.equal(built.calls.run.length, 3, '换 book 后不得派第二拍');
  }
});

/* ================================================================== */
/* 3. R1-3 changes 合法（M1）：位置、此刻、在场、注意、可听、reach 覆盖  */
/* ================================================================== */

/** M1 的 base reach：甲→乙 看见听清；甲→丙 看不见听不见；乙见甲、丙；丙只见乙。 */
function m1Reach() {
  return reachMatrix(PEOPLE, {
    [`${JIA}>${YI}`]: { sight: true, hearing: 'clear' },
    [`${JIA}>${BING}`]: { sight: false, hearing: 'none' },
    [`${YI}>${JIA}`]: { sight: true, hearing: 'clear' },
    [`${YI}>${BING}`]: { sight: true, hearing: 'none' },
    [`${BING}>${JIA}`]: { sight: false, hearing: 'none' },
    [`${BING}>${YI}`]: { sight: true, hearing: 'none' },
  });
}

function m1Entry(reach) {
  return projectionOf([
    {
      name: JIA,
      life: entryLife({
        history: [fact('甲_在柜上做了十年账')],
        doing: [fact('甲_在内柜里摊着账册算账')],
        unknowns: ['甲_不知道门外谁经过'],
      }),
    },
    {
      name: YI,
      life: entryLife({
        doing: [fact('乙_在擦柜台')],
        sayings: [saying('乙_只听过半句老话', { heard: 'half' })],
      }),
    },
    { name: BING, life: entryLife({ doing: [fact('丙_在等茶水')] }) },
  ], reach);
}

test('R1-3 changes 合法（M1）：出门者 location/doing/present/audible 按变化后；见证者保留 saw 但 present 不再列他；未注意者不补全', async () => {
  const reach = m1Reach();
  const entry = m1Entry(reach);
  const action = '甲_从内柜出去，把门从外面关上。';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ reach, entry, responses });
  const beat = ok(openBeat(built.access), 'M1 openBeat');
  const first = ok(await beat.first(), 'M1 首拍');
  assert.equal(built.calls.run.length, 3);
  const firstByActor = byActor(built.calls.run);
  assert.deepEqual(firstByActor.get(JIA).packet.situation.present, [YI], '首拍：甲只见乙');
  assert.deepEqual(firstByActor.get(YI).packet.situation.present, [JIA, BING], '首拍：乙见甲、丙');
  assert.deepEqual(firstByActor.get(BING).packet.situation.present, [YI], '首拍：丙只见乙');

  const jiaRef = refOf(first.rows, JIA);
  const second = ok(await beat.next([jiaRef], [
    { ref: jiaRef, to: YI, channel: 'saw', fragment: action, recognized: true },
  ], [{
    ref: jiaRef, actor: JIA, location: OUT, doing: '甲_此刻站在门外',
    noticedBy: [YI],
    reach: [
      // 变化后：甲在外、乙在内，看不见了（但刚才确实看见过）；甲的声音仍传得到乙（clear）与丙（partial）。
      { from: JIA, to: YI, sight: false, hearing: 'clear' },
      { from: JIA, to: BING, sight: false, hearing: 'partial' },
    ],
  }]), 'M1 第二拍');
  assert.equal(built.calls.run.length, 6);
  assert.equal(beat.dispatched(), 6);
  assertPromptMatches(built.calls.run.slice(3));
  const secondByActor = byActor(built.calls.run.slice(3));
  const jia = secondByActor.get(JIA).packet;
  const yi = secondByActor.get(YI).packet;
  const bing = secondByActor.get(BING).packet;

  // 甲：位置 + 此刻已变；入场当初原样留在 entryLife.doing；动作作为本人 ownOutward 回本人。
  assert.equal(jia.situation.location, OUT, '甲 location 已到门外');
  assert.equal(jia.situation.doing, '甲_此刻站在门外', '甲 situation.doing 是此刻在门外');
  assert.deepEqual(jia.entryLife.doing, [{ text: '甲_在内柜里摊着账册算账', basis: 'fixed' }], '入场当初仍留在 entryLife.doing');
  assert.deepEqual(jia.situation.present, [], '甲按新位置重算：门外没有别人');
  assert.deepEqual(jia.situation.noticedChanges, [{ actor: JIA, from: PLACE, to: OUT }]);
  assert.deepEqual(jia.situation.audible, [YI], '甲仍听得见乙（乙→甲 clear），听不见丙（丙→甲 none）');
  assert.deepEqual(jia.ownOutward.items, [{ kind: 'did', text: action }]);
  assert.deepEqual(jia.perceived, []);

  // 乙：saw 已核保留；变化后 sight=false 不否认第一拍确实看见。present 不再列甲。
  assert.equal(yi.situation.location, PLACE);
  assert.equal(yi.situation.doing, '乙_在擦柜台');
  assert.deepEqual(yi.situation.present, [BING], '乙注意到甲离开：present 移除甲，只余丙');
  assert.deepEqual(yi.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: JIA }], '乙保留已核 saw');
  assert.deepEqual(yi.situation.noticedChanges, [{ actor: JIA, from: PLACE, to: OUT }]);
  assert.deepEqual(yi.situation.audible, [JIA], '变化后 甲→乙 clear：门外仍听得见；丙→乙 none');
  assert.equal(Object.hasOwn(yi, 'ownOutward'), false);
  assert.equal(Object.hasOwn(yi.situation, 'doing') && yi.situation.doing.includes('账册'), false);

  // 丙：没收到 saw、未被列入 noticedBy → present 保持原值 [乙]，不补全；无 saw/perceived、无 noticedChanges。
  assert.equal(bing.situation.location, PLACE);
  assert.equal(bing.situation.doing, '丙_在等茶水');
  assert.deepEqual(bing.situation.present, [YI], '未注意者 present 保持首拍原值');
  assert.equal(Object.hasOwn(bing.situation, 'noticedChanges'), false, '未注意者不得出现 noticedChanges');
  assert.deepEqual(bing.perceived, []);
  assert.equal(Object.hasOwn(bing, 'ownOutward'), false);
  // R2：丙变化前后都看不见甲、未认出甲也无显式 noticedBy；物理派听 partial 不自动给甲姓名/存在。
  assert.deepEqual(bing.situation.audible, [], '未识别者不能被 partial 可闻范围自动补出姓名');
  assert.equal(JSON.stringify(bing.situation).includes(JIA), false, '丙的 situation 不得出现未识别的甲');
  const bingCall = secondByActor.get(BING);
  for (const marker of [action, '甲_此刻站在门外', '甲_从内柜出去', '把门从外面关上', OUT]) {
    assert.equal(JSON.stringify(bing).includes(marker), false, `丙材料不得含甲离开的 ${marker}`);
    assert.equal(bingCall.prompt.includes(marker), false, `丙 prompt 不得含甲离开的 ${marker}`);
  }

  // 公开回执不泄内部结构。
  for (const value of [first, second]) {
    assertAbsent(JSON.stringify(value), ['noticedChanges', 'aftermath', 'audible', 'packet', 'prompt', 'privateNote'], '公开回执');
  }
});

/* ================================================================== */
/* 4. R1-3 noticedBy 语义：省略=全部 saw 接收者；[]=无人；只列谁谁才更新 */
/* ================================================================== */

test('R1-3 noticedBy：省略=无人注意（只 actor 自知）；[]=无人注意；只列出的看全+认源 saw 接收者才更新（未列者 present 保持原值）', async () => {
  const reach = allReach(PEOPLE);
  const entry = projectionOf(PEOPLE.map(name => ({
    name, life: entryLife({ doing: [fact(`${name}_在忙`)] }),
  })), reach);
  const action = '甲_起身走到门外';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const saws = ref => [
    { ref, to: YI, channel: 'saw', fragment: action, recognized: true },
    { ref, to: BING, channel: 'saw', fragment: action, recognized: true },
  ];
  const run = async (changesOf) => {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, JIA);
    const second = await beat.next([ref], saws(ref), changesOf(ref));
    return { built, second };
  };
  const notice = { actor: JIA, from: PLACE, to: OUT };

  // R2：省略 noticedBy 不再自动通知全部 saw 接收者；乙、丙虽看全并认出甲，未声明注意也不能得知去向。
  {
    const { built, second } = await run(ref => [{ ref, actor: JIA, location: OUT }]);
    ok(second, '省略 noticedBy');
    const by = byActor(built.calls.run.slice(3));
    assert.deepEqual(by.get(YI).packet.situation.present, [JIA, BING], '乙未被通知：present 保持原值');
    assert.deepEqual(by.get(BING).packet.situation.present, [JIA, YI], '丙未被通知：present 保持原值');
    for (const watcher of [YI, BING]) {
      assert.equal(Object.hasOwn(by.get(watcher).packet.situation, 'noticedChanges'), false,
        '未声明注意到的人不得拿到 actor/from/to 整条');
      assert.equal(by.get(watcher).packet.perceived.length, 1, '两人都保留已核 saw');
    }
    assert.deepEqual(by.get(JIA).packet.situation.present, [], '变化 actor 按新位置重算：门外无人');
    assert.deepEqual(by.get(JIA).packet.situation.noticedChanges, [notice], 'actor 自己总记自己的变化');
    assert.equal(Object.hasOwn(by.get(JIA).packet.situation, 'doing'), false, 'doing 省略 + 位置改变 → 此刻没有 doing');
    assert.deepEqual(by.get(JIA).packet.entryLife.doing, [{ text: '甲_在忙', basis: 'fixed' }]);
    assert.deepEqual(by.get(YI).packet.situation.audible, [JIA, BING], '认识的人仍可按 hearing 保留');
    assert.deepEqual(by.get(BING).packet.situation.audible, [JIA, YI], '认识的人仍可按 hearing 保留');
  }

  // noticedBy=[] = 无人注意到：乙丙虽收到了 saw，也不得更新 present 或收到 noticedChanges。
  {
    const { built, second } = await run(ref => [{ ref, actor: JIA, location: OUT, noticedBy: [] }]);
    ok(second, 'noticedBy=[]');
    const by = byActor(built.calls.run.slice(3));
    assert.deepEqual(by.get(YI).packet.situation.present, [JIA, BING], '未注意：present 保持首拍原值，不补全/不更新');
    assert.deepEqual(by.get(BING).packet.situation.present, [JIA, YI]);
    for (const watcher of [YI, BING]) {
      assert.equal(Object.hasOwn(by.get(watcher).packet.situation, 'noticedChanges'), false, `${watcher} 无 noticedChanges`);
      assert.equal(by.get(watcher).packet.perceived.length, 1, 'saw 投递本身仍被核实');
    }
    assert.deepEqual(by.get(YI).packet.situation.audible, [JIA, BING], 'audible 按变化后 reach（未改 = 全清）');
    assert.deepEqual(by.get(BING).packet.situation.audible, [JIA, YI]);
    assert.deepEqual(by.get(JIA).packet.situation.present, [], '变化 actor 自己仍按新位置重算');
    assert.deepEqual(by.get(JIA).packet.situation.noticedChanges, [notice]);
  }

  // noticedBy 只列乙：丙也收到了 saw 但未被列为注意到 → 丙 present 保持原值；乙更新。
  {
    const { built, second } = await run(ref => [{ ref, actor: JIA, location: OUT, noticedBy: [YI] }]);
    ok(second, 'noticedBy=[乙]');
    const by = byActor(built.calls.run.slice(3));
    assert.deepEqual(by.get(YI).packet.situation.present, [BING]);
    assert.deepEqual(by.get(YI).packet.situation.noticedChanges, [notice]);
    assert.deepEqual(by.get(BING).packet.situation.present, [JIA, YI], '丙未被注意到 → 不更新');
    assert.equal(Object.hasOwn(by.get(BING).packet.situation, 'noticedChanges'), false);
  }
});

/* ================================================================== */
/* 5. R1-4 doing 语义：默认只 join 非 unknown；currentDoing 覆盖/清空     */
/* ================================================================== */

const DOING_FIXED = '甲_正在对账';
const DOING_UNKNOWN = '甲_尚未确定的取物动作19';
const DOING_PROPOSAL = '甲_想着过会儿收摊';

function doingEntry(reach, people = [JIA, YI]) {
  return projectionOf(people.map(name => ({
    name,
    life: entryLife({
      doing: name === JIA
        ? [fact(DOING_FIXED), fact(DOING_UNKNOWN, 'unknown'), fact(DOING_PROPOSAL, 'proposal')]
        : [fact(`${name}_在擦柜台`)],
      sayings: name === JIA ? [saying('甲_只听过半句老话', { heard: 'half' })] : [],
      unknowns: name === JIA ? ['甲_不知道谁在敲钟'] : [],
    }),
  })), reach);
}

test('R1-4 entry 默认 situation.doing 只 join 非 unknown（proposal 保留）；unknown 仍完整留在 entryLife.doing，sayings/unknowns 不删', async () => {
  const reach = allReach([JIA, YI]);
  const entry = doingEntry(reach);
  const responses = {
    [JIA]: [{ outcome: 'act', text: '甲_从内柜出去关门' }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const built = makeAccess({ people: [JIA, YI], reach, entry, responses });
  const beat = ok(openBeat(built.access), 'openBeat');
  const first = ok(await beat.first(), '首拍');
  assert.equal(built.calls.run.length, 2);
  const firstByActor = byActor(built.calls.run);
  const jia = firstByActor.get(JIA).packet;
  assert.equal(jia.situation.doing, `${DOING_FIXED}；${DOING_PROPOSAL}`, '默认只 join fixed/proposal，不含 unknown');
  assert.equal(jia.situation.doing.includes('尚未确定'), false, 'unknown doing 不得冒充此刻在做');
  assert.deepEqual(jia.entryLife.doing, [
    { text: DOING_FIXED, basis: 'fixed' },
    { text: DOING_UNKNOWN, basis: 'unknown' },
    { text: DOING_PROPOSAL, basis: 'proposal' },
  ], 'unknown doing 仍完整留在本人 entryLife.doing（带 basis）');
  assert.deepEqual(jia.entryLife.unknowns, ['甲_不知道谁在敲钟'], '未知条目不得删');
  assert.deepEqual(jia.entryLife.sayings, [{
    text: '甲_只听过半句老话', basis: 'rumor', heard: 'half', origin: 'in-world',
    sourceKnown: false, meaningKnown: false, belief: 'unknown',
  }], 'sayings 原样保留');
  const yi = firstByActor.get(YI).packet;
  assert.equal(yi.situation.doing, '乙_在擦柜台');
  assertAbsent(JSON.stringify(yi), [DOING_UNKNOWN, '甲_不知道谁在敲钟', '甲_只听过半句老话'], '乙不得见甲的私人生活');

  const ref = refOf(first.rows, JIA);
  ok(await beat.next([ref], [], [{ ref, actor: JIA, doing: null }]), 'doing=null 可派第二拍');
  const secondByActor = byActor(built.calls.run.slice(2));
  const secondJia = secondByActor.get(JIA).packet;
  assert.equal(Object.hasOwn(secondJia.situation, 'doing'), false, 'currentDoing=null → 清空 situation.doing');
  assert.deepEqual(secondJia.entryLife.doing, jia.entryLife.doing, 'entryLife.doing 仍原样（含 unknown）');
});

test('R1-3 currentDoing：显式 doing 优先；省略且位置未改沿用 entryLife 当前 doing；位置改变→null；空串按 null；entryLife 不丢', async () => {
  const reach = allReach([JIA, YI]);
  const entry = doingEntry(reach);
  const responses = {
    [JIA]: [{ outcome: 'act', text: '甲_从内柜出去关门' }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const run = async (changeOf) => {
    const built = makeAccess({ people: [JIA, YI], reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 2);
    const ref = refOf(first.rows, JIA);
    const second = await beat.next([ref], [], [changeOf(ref)]);
    return { built, ref, second };
  };
  const jiaAt = built => byActor(built.calls.run.slice(2)).get(JIA).packet;
  const yiAt = built => byActor(built.calls.run.slice(2)).get(YI).packet;

  // 显式 doing + 位置变化 → 显式优先。
  {
    const { built, second } = await run(ref => ({ ref, actor: JIA, location: OUT, doing: '甲_此刻在门外站着' }));
    ok(second, '显式 doing + 位置变化');
    const jia = jiaAt(built);
    assert.equal(jia.situation.location, OUT);
    assert.equal(jia.situation.doing, '甲_此刻在门外站着');
    assert.deepEqual(jia.entryLife.doing, [
      { text: DOING_FIXED, basis: 'fixed' },
      { text: DOING_UNKNOWN, basis: 'unknown' },
      { text: DOING_PROPOSAL, basis: 'proposal' },
    ], 'entryLife.doing 不因 currentDoing 被改写');
  }
  // 省略 doing + 位置改变 → null（此刻没有 doing），entryLife 仍在。
  {
    const { built, second } = await run(ref => ({ ref, actor: JIA, location: OUT }));
    ok(second, '省略 doing + 位置改变');
    const jia = jiaAt(built);
    assert.equal(jia.situation.location, OUT);
    assert.equal(Object.hasOwn(jia.situation, 'doing'), false, '位置改变且未给 doing → 此刻没有 doing');
    assert.equal(jia.entryLife.doing.length, 3);
  }
  // 显式 null → 清空；位置未改。
  {
    const { built, second } = await run(ref => ({ ref, actor: JIA, doing: null }));
    ok(second, 'doing=null');
    const jia = jiaAt(built);
    assert.equal(jia.situation.location, PLACE);
    assert.equal(Object.hasOwn(jia.situation, 'doing'), false, 'doing=null → 无 situation.doing');
    assert.equal(jia.entryLife.doing.length, 3);
  }
  // 空串 / 纯空白 → 同 null。
  for (const [label, value] of [['空串', ''], ['纯空白', '   ']]) {
    const { built, second } = await run(ref => ({ ref, actor: JIA, doing: value }));
    ok(second, `doing=${label}`);
    assert.equal(Object.hasOwn(jiaAt(built).situation, 'doing'), false, `doing=${label} → 无 situation.doing`);
    assert.equal(jiaAt(built).entryLife.doing.length, 3);
  }
  // 省略 doing + 位置未改 → 沿用 entryLife 当前 doing（非 unknown join）。
  for (const [label, change] of [
    ['仅给同位置', ref => ({ ref, actor: JIA, location: PLACE })],
    ['只要 noticedBy:[]', ref => ({ ref, actor: JIA, noticedBy: [] })],
  ]) {
    const { built, second } = await run(change);
    ok(second, `省略 doing：${label}`);
    const jia = jiaAt(built);
    assert.equal(jia.situation.location, PLACE);
    assert.equal(jia.situation.doing, `${DOING_FIXED}；${DOING_PROPOSAL}`, `${label}：沿用 entryLife 默认（不含 unknown）`);
    assert.equal(jia.situation.doing.includes('尚未确定'), false);
  }
  // 未变化者乙：永远默认沿用 entryLife 的当前 doing，不出现 currentDoing 痕迹。
  {
    const { built, second } = await run(ref => ({ ref, actor: JIA, location: OUT }));
    ok(second, '未变化者乙的第二拍');
    assert.equal(built.calls.run.length, 4, '第二拍两人都应有实际请求');
    const yi = yiAt(built);
    assert.equal(yi.situation.doing, '乙_在擦柜台');
    assert.equal(yi.situation.location, PLACE);
  }
});

/* ================================================================== */
/* 6. 无 changes：旧两参调用 / 空数组逐字段保持旧行为                    */
/* ================================================================== */

test('无 changes（两参旧调用与空数组）：不构造 aftermath；present 按原 reach；无 noticedChanges/audible；doing 默认非 unknown', async () => {
  const reach = allReach(PEOPLE);
  const entry = projectionOf(PEOPLE.map(name => ({
    name,
    life: name === JIA
      ? entryLife({ doing: [fact(DOING_FIXED), fact(DOING_UNKNOWN, 'unknown'), fact(DOING_PROPOSAL, 'proposal')] })
      : entryLife({ doing: [fact(`${name}_在忙`)] }),
  })), reach);
  const action = '甲_抬手';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };

  for (const emptyArray of [false, true]) {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    const ref = refOf(first.rows, JIA);
    const deliveries = [{ ref, to: YI, channel: 'saw', fragment: action, recognized: true }];
    const second = emptyArray
      ? await beat.next([ref], deliveries, [])
      : await beat.next([ref], deliveries);
    ok(second, emptyArray ? '空 changes 数组' : '两参旧调用');
    assert.equal(built.calls.run.length, 6);
    const by = byActor(built.calls.run.slice(3));
    const jia = by.get(JIA).packet;
    const yi = by.get(YI).packet;
    const bing = by.get(BING).packet;
    // 与旧 entry 规则一致：present 只按原 reach 的 sight 推导，不因没有变化而另造字段。
    assert.equal(jia.situation.location, PLACE);
    assert.deepEqual(jia.situation.present, [YI, BING]);
    assert.deepEqual(yi.situation.present, [JIA, BING]);
    assert.deepEqual(bing.situation.present, [JIA, YI]);
    assert.deepEqual(yi.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: JIA }]);
    for (const packet of [jia, yi, bing]) {
      assert.equal(Object.hasOwn(packet.situation, 'noticedChanges'), false, '无 changes 不得出现 noticedChanges');
      assert.equal(Object.hasOwn(packet.situation, 'audible'), false, '无 changes 不得出现 audible');
    }
    // R1-4 的默认 doing 过滤照旧生效：fixed/proposal 保留，unknown 不进 situation.doing。
    assert.equal(jia.situation.doing, `${DOING_FIXED}；${DOING_PROPOSAL}`);
    assert.equal(jia.entryLife.doing.length, 3);
    assert.equal(yi.situation.doing, '乙_在忙');
    assert.equal(bing.situation.doing, '丙_在忙');
  }
});

/* ================================================================== */
/* 7. changes 非法：不派第二拍、不能重抽                                */
/* ================================================================== */

test('R1-3 changes 非法：未选 ref、propose、actor 不符、noticedBy 无 saw/仅 heard、坏 reach/location/doing、额外键、同 actor 两条 → 不派第二拍且不能重抽', async () => {
  const reach = allReach(PEOPLE);
  const entry = projectionOf(PEOPLE.map(name => ({
    name, life: entryLife({ doing: [fact(`${name}_在忙`)] }),
  })), reach);
  const jiaAction = '甲_推门出去';
  const yiSpeech = '乙_开口说了一句';
  const yiAction = '乙_抬手示意';
  const responses = {
    [JIA]: [{ outcome: 'act', text: jiaAction }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'speak', text: yiSpeech, actionText: yiAction }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'propose', text: '丙_提议先不走' }, { outcome: 'silent', text: '' }],
  };
  const setup = async () => {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(built.calls.run.length, 3);
    return {
      built, beat, first,
      refs: { jia: refOf(first.rows, JIA), yi: refOf(first.rows, YI), bing: refOf(first.rows, BING) },
    };
  };
  const jiaSawToYi = ref => ({ ref, to: YI, channel: 'saw', fragment: jiaAction, recognized: true });
  const jiaSawBoth = ref => [
    { ref, to: YI, channel: 'saw', fragment: jiaAction, recognized: true },
    { ref, to: BING, channel: 'saw', fragment: jiaAction, recognized: true },
  ];

  const expectRejected = async (label, code, spec) => {
    const s = await setup();
    const selected = spec.selected(s.refs);
    const deliveries = spec.deliveries(s.refs);
    const changes = spec.changes(s.refs);
    const result = await s.beat.next(selected, deliveries, changes);
    failed(result, code, label);
    assert.equal(s.built.calls.run.length, 3, `${label}：不得派第二拍`);
    assert.equal(s.beat.dispatched(), 3, `${label}：只计首拍 3 次`);
    // 已尝试 → 不能重抽（即使换成合法参数）。
    const retry = await s.beat.next(
      [s.refs.jia],
      [jiaSawToYi(s.refs.jia)],
      [{ ref: s.refs.jia, actor: JIA, location: OUT }],
    );
    failed(retry, 'blocked', `${label}：非法 changes 后本场不能重抽`);
    assert.equal(s.built.calls.run.length, 3, `${label}：重抽也不得派发`);
  };

  const base = { selected: r => [r.jia], deliveries: r => [jiaSawToYi(r.jia)] };
  await expectRejected('changes 非数组', 'invalid', { ...base, changes: () => 'bad' });
  await expectRejected('changes 含非对象', 'invalid', { ...base, changes: () => [null] });
  await expectRejected('changes 超 8 条', 'invalid', {
    ...base,
    changes: r => Array.from({ length: 9 }, () => ({ ref: r.jia, actor: JIA, location: OUT })),
  });
  await expectRejected('未选 ref（乙是首拍候选但未选）', 'blocked', {
    ...base,
    changes: r => [{ ref: r.yi, actor: YI, location: OUT }],
  });
  await expectRejected('propose 候选不能声明变化', 'blocked', {
    selected: r => [r.bing], deliveries: () => [],
    changes: r => [{ ref: r.bing, actor: BING, location: OUT }],
  });
  await expectRejected('actor 与候选不符', 'blocked', {
    ...base,
    changes: r => [{ ref: r.jia, actor: YI, location: OUT }],
  });
  await expectRejected('noticedBy 不在 saw 接收者里', 'blocked', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, noticedBy: [BING] }],
  });
  await expectRejected('noticedBy 只是 heard 接收者（非 saw）', 'blocked', {
    selected: r => [r.yi],
    deliveries: r => [{ ref: r.yi, to: BING, channel: 'heard', fragment: yiSpeech, recognized: true }],
    changes: r => [{ ref: r.yi, actor: YI, location: OUT, noticedBy: [BING] }],
  });
  await expectRejected('noticedBy 含本人', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, noticedBy: [JIA] }],
  });
  await expectRejected('noticedBy 重复', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, noticedBy: [YI, YI] }],
  });
  await expectRejected('noticedBy 不在场', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, noticedBy: ['丁'] }],
  });
  await expectRejected('noticedBy 非数组', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, noticedBy: '乙' }],
  });
  await expectRejected('reach 自指行', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, reach: [{ from: JIA, to: JIA, sight: true, hearing: 'clear' }] }],
  });
  await expectRejected('reach 不在场的人', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, reach: [{ from: JIA, to: '丁', sight: true, hearing: 'clear' }] }],
  });
  await expectRejected('reach 重复方向', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, reach: [
      { from: JIA, to: YI, sight: true, hearing: 'clear' },
      { from: JIA, to: YI, sight: false, hearing: 'none' },
    ] }],
  });
  await expectRejected('reach hearing 非法', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, reach: [{ from: JIA, to: YI, sight: true, hearing: 'loud' }] }],
  });
  await expectRejected('reach 额外键', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, reach: [{ from: JIA, to: YI, sight: true, hearing: 'clear', basis: 'x' }] }],
  });
  await expectRejected('reach 非数组', 'invalid', {
    ...base,
    changes: r => [{ ref: r.jia, actor: JIA, location: OUT, reach: 'bad' }],
  });
  await expectRejected('location 空串', 'invalid', { ...base, changes: r => [{ ref: r.jia, actor: JIA, location: '' }] });
  await expectRejected('location 超 200', 'invalid', {
    ...base, changes: r => [{ ref: r.jia, actor: JIA, location: '门'.repeat(201) }],
  });
  await expectRejected('location 含控制字符', 'invalid', {
    ...base, changes: r => [{ ref: r.jia, actor: JIA, location: '门\u0000外' }],
  });
  await expectRejected('doing 非字符串/null', 'invalid', { ...base, changes: r => [{ ref: r.jia, actor: JIA, doing: 7 }] });
  await expectRejected('doing 超 4000', 'invalid', {
    ...base, changes: r => [{ ref: r.jia, actor: JIA, doing: '忙'.repeat(4001) }],
  });
  await expectRejected('change 额外键', 'invalid', {
    ...base, changes: r => [{ ref: r.jia, actor: JIA, location: OUT, basis: '作者说了算' }],
  });
  await expectRejected('ref 空串', 'invalid', { ...base, changes: r => [{ ref: '', actor: JIA }] });
  await expectRejected('ref 拼错（非候选）', 'blocked', { ...base, changes: r => [{ ref: 'NO-SUCH-REF', actor: JIA }] });
  await expectRejected('同一 actor 两条 change', 'conflict', {
    ...base,
    changes: r => [
      { ref: r.jia, actor: JIA, location: OUT },
      { ref: r.jia, actor: JIA, doing: null },
    ],
  });

  // 正向：带 actionText 的 speak 也能声明变化；省略 noticedBy 收到 saw 的乙被更新。
  {
    const s = await setup();
    const result = await s.beat.next([s.refs.yi], [
      { ref: s.refs.yi, to: BING, channel: 'saw', fragment: yiAction, recognized: true },
    ], [{
      ref: s.refs.yi, actor: YI, location: OUT, doing: '乙_站在门外', noticedBy: [BING],
    }]);
    ok(result, 'speak+actionText 可声明变化');
    assert.equal(s.built.calls.run.length, 6);
    const by = byActor(s.built.calls.run.slice(3));
    const yi = by.get(YI).packet;
    assert.equal(yi.situation.location, OUT);
    assert.equal(yi.situation.doing, '乙_站在门外');
    assert.deepEqual(yi.situation.present, [], '乙离开后按新位置重算：门外无人');
    assert.deepEqual(yi.situation.noticedChanges, [{ actor: YI, from: PLACE, to: OUT }]);
    assert.deepEqual(yi.ownOutward.items, [
      { kind: 'said', text: yiSpeech }, { kind: 'did', text: yiAction },
    ], 'speak+actionText 的本人外显：说与做都在');
    assert.deepEqual(by.get(BING).packet.situation.present, [JIA], '丙注意到乙离开：从 [甲,乙] 移除乙');
    assert.deepEqual(by.get(BING).packet.perceived, [{ channel: 'saw', fragment: yiAction, recognizedFrom: YI }]);
  }
});

/* ================================================================== */
/* 8. 第一拍 deliveries 仍按变化前 reach；reach 只覆盖列出方向           */
/* ================================================================== */

test('R1-3 reach：第一拍 deliveries 仍用 baseReach 校验（变化后 reach 不能否认已看见/新给未见者）；未列方向沿用且不自动失聪', async () => {
  const base = m1Reach();
  const entry = m1Entry(base);
  const action = '甲_从内柜出去，把门从外面关上。';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const play = async (changesOf, deliveriesOf, selectedOf) => {
    const built = makeAccess({ reach: base, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    const ref = refOf(first.rows, JIA);
    const result = await beat.next(selectedOf(ref), deliveriesOf(ref), changesOf(ref));
    return { built, beat, ref, result };
  };

  // (a) 变化后 甲→丙 sight 变 true 也不能把第一拍没看到的动作送给丙：delivery 按 baseReach 拒绝。
  {
    const { built, result } = await play(
      ref => [{ ref, actor: JIA, location: OUT, reach: [{ from: JIA, to: BING, sight: true, hearing: 'clear' }] }],
      ref => [{ ref, to: BING, channel: 'saw', fragment: action, recognized: true }],
      ref => [ref],
    );
    failed(result, 'blocked', '变化后 reach 不能追认第一拍未见者');
    assert.equal(built.calls.run.length, 3, '被拒后不得派第二拍');
  }

  // (b) 不声明 reach：不自动失聪，原方向沿用。乙仍听得见门外的甲（clear），present 仍按注意到移除甲。
  {
    const { built, result } = await play(
      ref => [{ ref, actor: JIA, location: OUT, noticedBy: [YI] }],
      ref => [{ ref, to: YI, channel: 'saw', fragment: action, recognized: true }],
      ref => [ref],
    );
    ok(result, '不声明 reach 的第二拍');
    const by = byActor(built.calls.run.slice(3));
    const yi = by.get(YI).packet;
    assert.deepEqual(yi.situation.audible, [JIA], '乙仍听得见门外的甲（甲→乙 clear 沿用，不自动失聪）');
    assert.deepEqual(yi.situation.present, [BING], 'present 因注意到甲离开而移除甲');
    assert.equal(Object.hasOwn(by.get(BING).packet.situation, 'noticedChanges'), false);
    assert.deepEqual(by.get(JIA).packet.situation.audible, [YI], '甲仍听得见乙（乙→甲 clear 沿用）');
  }

  // (c) 显式把 甲→乙 hearing 覆盖为 none：乙此刻听不见甲；其余方向仍沿用原值。
  {
    const { built, result } = await play(
      ref => [{
        ref, actor: JIA, location: OUT, noticedBy: [YI],
        reach: [{ from: JIA, to: YI, sight: false, hearing: 'none' }],
      }],
      ref => [{ ref, to: YI, channel: 'saw', fragment: action, recognized: true }],
      ref => [ref],
    );
    ok(result, '声明 hearing=none 的第二拍');
    const by = byActor(built.calls.run.slice(3));
    assert.deepEqual(by.get(YI).packet.situation.audible, [], '乙听不见甲：甲→乙 被声明为 none');
    assert.deepEqual(by.get(YI).packet.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: JIA }],
      '就算此刻听不见/看不见，第一拍已核的 saw 仍保留');
    assert.deepEqual(by.get(BING).packet.situation.audible, [], '未列方向沿用（甲→丙 hearing none；乙→丙 none）');
    assert.deepEqual(by.get(JIA).packet.situation.audible, [YI], '未列方向 乙→甲 clear 沿用');
  }

  // (d) reach 覆盖可新增原矩阵没有的方向：甲→丙 partial 不因物理可闻就冒名（丙未识别甲）；
  //     同一覆盖给丙新增已知乙的可听方向时，乙仍按 hearing 进 audible（保留门外仍可能听见）。
  {
    const { built, result } = await play(
      ref => [{
        ref, actor: JIA, location: OUT, noticedBy: [YI],
        reach: [
          { from: JIA, to: BING, sight: false, hearing: 'partial' },
          { from: YI, to: BING, sight: true, hearing: 'partial' },
        ],
      }],
      ref => [{ ref, to: YI, channel: 'saw', fragment: action, recognized: true }],
      ref => [ref],
    );
    ok(result, '新增方向覆盖');
    const by = byActor(built.calls.run.slice(3));
    assert.deepEqual(by.get(BING).packet.situation.audible, [YI],
      '甲未被丙识别，不因 partial 出现姓名；已知的乙仍可按 hearing 保留');
    assert.equal(by.get(BING).packet.situation.audible.includes(JIA), false, '未识别的甲不得冒名');
    assert.equal(Object.hasOwn(by.get(BING).packet.situation, 'noticedChanges'), false, '可听见不等于注意到');
    assert.deepEqual(by.get(BING).packet.perceived, [], '可听见不等于已听见/已收到转送');
    assert.deepEqual(by.get(BING).packet.situation.present, [YI], '未注意者 present 不补全');
  }
});

/* ================================================================== */
/* 9. R1-1 dispatched：累计真实 run；在途失效/取消仍如实计数              */
/* ================================================================== */

test('R1-1 dispatched：累计真实 run（preflight 不算、close 不清零）；verify 在途变 false 整批作废时如实等于实际 run 数', async () => {
  const reach = allReach(PEOPLE);
  const entry = projectionOf(PEOPLE.map(name => ({
    name, life: entryLife({ doing: [fact(`${name}_在忙`)] }),
  })), reach);
  const action = '甲_抬手';
  const responses = {
    [JIA]: [{ outcome: 'act', text: action }, { outcome: 'silent', text: '' }],
    [YI]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
    [BING]: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  };
  const saw = ref => [{ ref, to: YI, channel: 'saw', fragment: action, recognized: true }];

  // 成功两拍：0 → 3 → 6；preflight 不计；close 不清零；close 后不再派发。
  {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    assert.equal(beat.dispatched(), 0, '未派发为 0');
    const first = ok(await beat.first(), 'first');
    assert.equal(beat.dispatched(), 3, '首拍 3 人 = 3 次真实 run');
    assert.equal(built.calls.preflight.length, 3, 'preflight 也发生 3 次但不计入');
    const ref = refOf(first.rows, JIA);
    ok(await beat.next([ref], saw(ref)), 'next');
    assert.equal(beat.dispatched(), 6, '两拍 3 + 3 = 6');
    assert.equal(built.calls.run.length, 6);
    assert.equal(built.calls.preflight.length, 6);
    assert.equal(beat.dispatched(), built.calls.run.length, 'dispatched 恰为 run 次数，不是 preflight+run');
    beat.close();
    assert.equal(beat.dispatched(), 6, 'close 不清零');
    failed(await beat.first(), 'stale', 'close 后 first 不再派发');
    assert.equal(beat.dispatched(), 6);
    assert.equal(built.calls.run.length, 6);
  }

  // verify 一开始就 false：零 run，dispatched 0。
  {
    const built = makeAccess({ reach, entry, responses });
    built.state.alive = false;
    const beat = ok(openBeat(built.access), 'openBeat');
    failed(await beat.first(), 'stale', 'verify=false 首拍');
    assert.equal(built.calls.run.length, 0);
    assert.equal(beat.dispatched(), 0, '未真实调用不得虚报');
  }

  // 首拍在途 verify 变 false：整批作废（stale），已发次数如实计数（>0，等于实际 run 数）。
  {
    const built = makeAccess({
      reach, entry, responses,
      onRun: (_request, _calls, state) => { state.alive = false; },
    });
    const beat = ok(openBeat(built.access), 'openBeat');
    const result = await beat.first();
    failed(result, 'stale', '首拍在途 verify 失效');
    assert.ok(built.calls.run.length > 0, '在途失效前确实发出过调用');
    assert.equal(beat.dispatched(), built.calls.run.length, 'dispatched = 实际 run 次数（含作废）');
    assert.ok(beat.dispatched() > 0, '不得写成 0');
    beat.close();
    assert.equal(beat.dispatched(), built.calls.run.length, 'close 后仍保留');
  }

  // 第二拍在途 verify 变 false：首拍 3 次 + 第二拍已发都计入；结果 stale、无候选。
  {
    const built = makeAccess({
      reach, entry, responses,
      onRun: (_request, calls, state) => { if (calls.run.length > 3) state.alive = false; },
    });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(beat.dispatched(), 3);
    const ref = refOf(first.rows, JIA);
    failed(await beat.next([ref], saw(ref)), 'stale', '第二拍在途 verify 失效');
    assert.ok(built.calls.run.length > 3, '第二拍确实发出过调用');
    assert.equal(beat.dispatched(), built.calls.run.length, '累计 = 首拍 + 第二拍实际 run 数');
    beat.close();
    assert.equal(beat.dispatched(), built.calls.run.length);
  }

  // 取消（access signal abort）：不再发第二拍，累计保持首拍 3 次；取消本身不虚增不归零。
  {
    const built = makeAccess({ reach, entry, responses });
    const beat = ok(openBeat(built.access), 'openBeat');
    const first = ok(await beat.first(), '首拍');
    assert.equal(beat.dispatched(), 3);
    const ref = refOf(first.rows, JIA);
    built.controller.abort();
    const result = await beat.next([ref], saw(ref));
    assert.equal(result.ok, true, `取消应回 cancelled 行而非错误：${JSON.stringify(result)}`);
    assert.deepEqual(result.value.rows.map(row => row.state), ['cancelled', 'cancelled', 'cancelled']);
    assert.equal(built.calls.run.length, 3, '取消后不得再发第二拍');
    assert.equal(beat.dispatched(), 3, '取消不清零也不虚增');
  }
});

/* ================================================================== */
/* 10. dispatchBeat/buildRequests 的 aftermath 第 7 参与 baseReach 口径  */
/* ================================================================== */

test('dispatchBeat(..., entry, aftermath)：present/location/currentDoing/noticedChanges/audible 按 aftermath；deliveries 与 entry 投影按 baseReach；坏 aftermath 零调用 invalid', async () => {
  const people = [JIA, YI];
  const baseReach = allReach(people);
  const afterReach = reachMatrix(people, {
    [`${JIA}>${YI}`]: { sight: false, hearing: 'clear' },
    [`${YI}>${JIA}`]: { sight: true, hearing: 'none' },
  });
  const entry = projectionOf([
    { name: JIA, life: entryLife({ doing: [fact('甲_在内柜里摊着账册算账')] }) },
    { name: YI, life: entryLife({ doing: [fact('乙_在擦柜台')] }) },
  ], baseReach);
  const lives = [lifeOf(JIA), lifeOf(YI)];
  const action = '甲_推门出去';
  const exchange = {
    edition: { ...EDITION },
    through: THROUGH,
    place: PLACE,
    people,
    reach: afterReach.map(row => ({ ...row })),
    candidates: [{ candidateId: 'R1', actor: JIA, outcome: 'act', text: action }],
    chosen: ['R1'],
    deliveries: [{
      fromCandidateId: 'R1', toHolder: YI, fragment: action,
      basis: '本拍：甲→乙 saw', channel: 'saw', recognizedFrom: JIA,
    }],
  };
  const notice = { actor: JIA, from: PLACE, to: OUT };
  const aftermath = {
    locations: { [JIA]: OUT, [YI]: PLACE },
    present: { [JIA]: [], [YI]: [] },
    currentDoing: { [JIA]: '甲_在门外站着' },
    noticed: { [JIA]: [notice], [YI]: [notice] },
    audible: { [JIA]: [], [YI]: [JIA] },
    baseReach: baseReach.map(row => ({ ...row })),
    reach: afterReach.map(row => ({ ...row })),
  };
  const responses = { [JIA]: { outcome: 'silent', text: '' }, [YI]: { outcome: 'silent', text: '' } };

  {
    const { runtime, calls } = makeRuntime(responses);
    const rows = ok(await dispatchBeat(exchange, lives, runtime, makePort().port, [], entry, aftermath), 'aftermath 直接派发');
    assert.deepEqual(rows.map(row => [row.holder, row.state]), [[JIA, 'silent'], [YI, 'silent']]);
    assert.equal(calls.run.length, 2);
    const by = byActor(calls.run);
    const jia = by.get(JIA).packet;
    const yi = by.get(YI).packet;
    assert.equal(jia.situation.location, OUT);
    assert.deepEqual(jia.situation.present, []);
    assert.equal(jia.situation.doing, '甲_在门外站着');
    assert.deepEqual(jia.entryLife.doing, [{ text: '甲_在内柜里摊着账册算账', basis: 'fixed' }]);
    assert.deepEqual(jia.situation.noticedChanges, [notice]);
    assert.deepEqual(jia.situation.audible, []);
    assert.equal(yi.situation.location, PLACE);
    assert.deepEqual(yi.situation.present, []);
    assert.equal(yi.situation.doing, '乙_在擦柜台');
    assert.deepEqual(yi.perceived, [{ channel: 'saw', fragment: action, recognizedFrom: JIA }],
      'baseReach 甲→乙 sight=true：即使 exchange/afterReach sight=false，第一拍 saw 仍合法保留');
    assert.deepEqual(yi.situation.noticedChanges, [notice]);
    assert.deepEqual(yi.situation.audible, [JIA]);
  }

  const expectInvalidAftermath = async (label, bad) => {
    const { runtime, calls } = makeRuntime(responses);
    const result = await dispatchBeat(exchange, lives, runtime, makePort().port, [], entry, bad);
    failed(result, 'invalid', label);
    assert.equal(calls.run.length, 0, `${label}：不得调用 runtime.run`);
    assert.equal(calls.preflight.length, 0, `${label}：不得预检`);
  };
  await expectInvalidAftermath('aftermath=null', null);
  await expectInvalidAftermath('aftermath 空对象', {});
  await expectInvalidAftermath('present 缺人', { ...aftermath, present: { [JIA]: [] } });
  await expectInvalidAftermath('locations 含不在场的人', {
    ...aftermath, locations: { ...aftermath.locations, 丁: OUT },
  });
  await expectInvalidAftermath('locations 为空串', { ...aftermath, locations: { ...aftermath.locations, [JIA]: '' } });
  await expectInvalidAftermath('currentDoing 非字符串/null', { ...aftermath, currentDoing: { [JIA]: 7 } });
  await expectInvalidAftermath('noticed 多出键', {
    ...aftermath,
    noticed: { [JIA]: [{ ...notice, basis: 'x' }], [YI]: [notice] },
  });
  await expectInvalidAftermath('noticed 的 actor 不在场', {
    ...aftermath, noticed: { [JIA]: [{ actor: '丁', from: PLACE, to: OUT }], [YI]: [] },
  });
  await expectInvalidAftermath('audible 含本人', { ...aftermath, audible: { [JIA]: [JIA], [YI]: [] } });
  await expectInvalidAftermath('audible 缺人', { ...aftermath, audible: { [JIA]: [] } });
  await expectInvalidAftermath('baseReach 重复方向', { ...aftermath, baseReach: [...baseReach, baseReach[0]] });
  await expectInvalidAftermath('reach 自指', {
    ...aftermath, reach: [{ from: JIA, to: JIA, sight: true, hearing: 'clear' }],
  });
  await expectInvalidAftermath('aftermath 顶层多键', { ...aftermath, extra: true });

  // 无 entry 时给 aftermath 也 invalid。
  {
    const { runtime, calls } = makeRuntime(responses);
    failed(await dispatchBeat(exchange, lives, runtime, makePort().port, [], undefined, aftermath),
      'invalid', '无 entry 的旧路不收 aftermath');
    assert.equal(calls.run.length, 0);
  }

  // entry 投影仍按 baseReach 比：拿 afterReach 去配 entry 必须 invalid（不能因变化后 reach 判 entry 合法）。
  {
    const wrongEntry = projectionOf([
      { name: JIA, life: entryLife({ doing: [fact('甲_在内柜里摊着账册算账')] }) },
      { name: YI, life: entryLife({ doing: [fact('乙_在擦柜台')] }) },
    ], afterReach);
    const { runtime, calls } = makeRuntime(responses);
    failed(await dispatchBeat(exchange, lives, runtime, makePort().port, [], wrongEntry, aftermath),
      'invalid', 'entry.reach 与 baseReach 不一致');
    assert.equal(calls.run.length, 0);
  }

  // 反向：baseReach 里 甲→乙 sight=false，只有 afterReach 变 true —— 第一拍 saw 仍被 baseReach 拒。
  {
    const baseNone = reachMatrix(people, {});
    const afterAll = allReach(people);
    const entryNone = projectionOf([
      { name: JIA, life: entryLife({ doing: [fact('甲_在内侧忙')] }) },
      { name: YI, life: entryLife({ doing: [fact('乙_在擦柜台')] }) },
    ], baseNone);
    const exchangeAfter = { ...exchange, reach: afterAll.map(row => ({ ...row })) };
    const aftermathAfter = {
      locations: { [JIA]: OUT, [YI]: PLACE },
      present: { [JIA]: [], [YI]: [] },
      currentDoing: { [JIA]: null },
      noticed: { [JIA]: [notice], [YI]: [notice] },
      audible: { [JIA]: [YI], [YI]: [JIA] },
      baseReach: baseNone.map(row => ({ ...row })),
      reach: afterAll.map(row => ({ ...row })),
    };
    const { runtime, calls } = makeRuntime(responses);
    failed(await dispatchBeat(exchangeAfter, lives, runtime, makePort().port, [], entryNone, aftermathAfter),
      'blocked', '仅变化后可见的方向不能追认第一拍 saw');
    assert.equal(calls.run.length, 0);
  }
});
