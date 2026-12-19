/**
 * F02 C｜人物接戏：两拍独立应对、合法转送与可核继承。
 * 全部为合成编号数据；运行端是注入的确定性替身，不联网、不调用真模型/真演员、
 * 不读真实资料。断言只看最终 prompt 与实际请求记录，不看生产实现反推。
 */

import assert from 'node:assert/strict';
import { setImmediate as waitImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { openBeat } from '../dist/application/continuity-actors.js';

const EDITION = Object.freeze({
  workspace: 'WS-C', book: 'BOOK-C', line: 'LINE-C', version: 'VER-C', world: 'WORLD-C', anchors: 'ANCHORS-C',
});
const THROUGH = 108000;
const PLACE = 'Z';
const PROVIDER = 'fake-actor-runtime';
const ALL = ['P01', 'P02', 'P03'];

/* ------------------------------------------------------------------ */
/* 合成夹具与替身                                                       */
/* ------------------------------------------------------------------ */

function entry(id, kind, text, at = 107900) {
  return { id, at, kind, text };
}

function lifeOf(holder, entries = [], over = {}) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries, ...over };
}

function reachRow(from, to, sight, hearing) {
  return { from, to, sight, hearing };
}

function chapterOf(over = {}) {
  return {
    edition: { ...EDITION }, order: 1, parent: null, title: '第一章', text: '上一章正文。',
    revision: 'REV-1', draft: 'DRAFT-1', review: 'REVIEW-1', card: 'CARD-1', ...over,
  };
}

function bookOf(over = {}) {
  return { selected: { generation: 1, chapter: chapterOf() }, pin: null, carry: [], ...over };
}

function makeScene({ people = ALL, reach = [], lives } = {}) {
  return {
    request: {
      atlas: { edition: { ...EDITION }, places: [PLACE], roads: [] },
      past: { edition: { ...EDITION }, through: THROUGH, initial: {}, rules: [], facts: [], notices: [] },
      cast: people.map((id) => ({
        id, born: 99000, stays: [{ place: PLACE, start: 99000, end: 109000 }], details: [],
      })),
      author: { edition: { ...EDITION }, protagonist: people[0], locked: [], delegated: [], reserved: [] },
      exchange: {
        edition: { ...EDITION }, through: THROUGH, place: PLACE, people: [...people],
        reach: reach.map((row) => ({ ...row })), candidates: [], chosen: [], deliveries: [],
      },
    },
    lives: lives ?? people.map((person) => lifeOf(person, [entry(`${person}-FEEL`, 'feeling', `OWN_${person}`)])),
    writer: { protagonist: people[0], locked: [], delegated: [], reserved: [], local: [], partial: false },
  };
}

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
 * 编号运行端替身：记录 preflight/run 的实际参数、在途并发峰值。
 * responses 的值可为：候选结构（自动包证据）、完整运行端结果、返回二者的函数或 Promise。
 */
function makeRuntime(responses = {}) {
  const calls = { preflight: [], run: [] };
  let active = 0;
  let maxActive = 0;
  const runtime = {
    async preflight(input) {
      calls.preflight.push(input);
      return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' };
    },
    run(request) {
      calls.run.push(request);
      active += 1;
      maxActive = Math.max(maxActive, active);
      const done = () => { active -= 1; };
      let produced;
      try {
        const value = Object.hasOwn(responses, request.actor) ? responses[request.actor] : undefined;
        if (typeof value === 'function') {
          produced = value(request, calls.run.length);
        } else if (value === undefined) {
          produced = reply(request, { outcome: 'silent', text: '' });
        } else if (value !== null && typeof value === 'object' && typeof value.then === 'function') {
          produced = value;
        } else if (value !== null && typeof value === 'object' && 'status' in value) {
          produced = value;
        } else {
          produced = reply(request, value);
        }
      } catch (error) {
        done();
        throw error;
      }
      if (produced !== null && typeof produced === 'object' && typeof produced.then === 'function') {
        return Promise.resolve(produced).then(
          (settled) => { done(); return settled; },
          (error) => { done(); throw error; },
        );
      }
      done();
      return Promise.resolve(produced);
    },
  };
  return { runtime, calls, stats: () => ({ active, maxActive }) };
}

function buildAccess(options = {}) {
  const people = options.people ?? ALL;
  const reach = options.reach ?? [];
  const lives = options.lives ?? people.map((person) => lifeOf(person, [entry(`${person}-FEEL`, 'feeling', `OWN_${person}`)]));
  const scene = options.scene ?? makeScene({ people, reach, lives });
  const book = options.book ?? bookOf();
  const controller = options.controller ?? new AbortController();
  const slot = options.slot ?? makeRuntime(options.responses ?? {});
  const state = { alive: options.alive ?? true, verifyCalls: 0, issueCount: 0 };
  const access = {
    book,
    scene,
    runtime: slot.runtime,
    issue: () => `REF-${++state.issueCount}`,
    verify: async () => {
      state.verifyCalls += 1;
      if (options.verify) return options.verify(state, access);
      return state.alive;
    },
    signal: controller.signal,
    timeoutMs: options.timeoutMs ?? 1000,
  };
  return { access, controller, slot, state, people, reach, lives, book, scene };
}

async function start(options = {}) {
  const built = buildAccess(options);
  const opened = openBeat(built.access);
  assert.equal(opened.ok, true, `openBeat 应成功：${JSON.stringify(opened)}`);
  return { ...built, beat: opened.value };
}

async function firstOf(setup) {
  const result = await setup.beat.first();
  assert.equal(result.ok, true, `first 应成功：${JSON.stringify(result)}`);
  return result.value;
}

function refOf(rows, actor) {
  const row = rows.find((item) => item.actor === actor);
  assert.ok(row, `缺少 ${actor} 的行`);
  assert.equal(row.state, 'candidate', `${actor} 应为真实候选`);
  assert.equal(typeof row.ref, 'string');
  return row.ref;
}

function runMap(requests) {
  const map = new Map();
  for (const request of requests) {
    assert.equal(map.has(request.actor), false, `同一拍同一人只应有一个请求：${request.actor}`);
    map.set(request.actor, request);
  }
  return map;
}

function assertWhitelistedCarry(carry) {
  const keys = ['fragment', 'holder', 'kind', 'offset'];
  if (carry.recognizedFrom !== undefined) keys.push('recognizedFrom');
  assert.deepEqual(Object.keys(carry).sort(), keys.sort());
  assert.equal(['said', 'did', 'heard', 'half_heard', 'saw'].includes(carry.kind), true);
  assert.equal(Number.isSafeInteger(carry.offset) && carry.offset >= 0, true);
}

/** 五类 carry 共用的两拍：P01 说+动作、P02 动作；P02 听清/看见，P03 半听，P01 看见 P02。 */
async function fiveKindSetup() {
  const reach = [
    reachRow('P01', 'P02', true, 'clear'),
    reachRow('P01', 'P03', false, 'partial'),
    reachRow('P02', 'P01', true, 'clear'),
  ];
  const responses = {
    P01: (request) => reply(request, { outcome: 'speak', text: 'ALPHA BETA', actionText: 'LIFTS HAND', privateNote: 'HIDDEN_P01' }),
    P02: (request) => reply(request, { outcome: 'act', text: 'STEPS OUT', privateNote: 'HIDDEN_P02' }),
    P03: (request) => reply(request, { outcome: 'speak', text: 'GAMMA' }),
  };
  const setup = await start({ reach, responses });
  const first = await firstOf(setup);
  const r1 = refOf(first.rows, 'P01');
  const r2 = refOf(first.rows, 'P02');
  const r3 = refOf(first.rows, 'P03');
  const second = await setup.beat.next([r1, r2], [
    { ref: r1, to: 'P02', channel: 'heard', fragment: 'ALPHA BETA', recognized: true },
    { ref: r1, to: 'P03', channel: 'half_heard', fragment: 'ALPHA' },
    { ref: r1, to: 'P02', channel: 'saw', fragment: 'LIFTS HAND', recognized: true },
    { ref: r2, to: 'P01', channel: 'saw', fragment: 'STEPS OUT', recognized: true },
  ]);
  assert.equal(second.ok, true, JSON.stringify(second));
  return { setup, first, second: second.value, r1, r2, r3 };
}

const FIVE_KIND_TEXT = '第一章续：P01 说 ALPHA BETA，同时 LIFTS HAND；P02 STEPS OUT。完。';

/* ------------------------------------------------------------------ */
/* 1. 首拍：同拍独立、公开字段、私念不泄露                               */
/* ------------------------------------------------------------------ */

test('首拍同拍独立：逐人只收本人有据生活，公开行无 privateNote/packet/prompt/内部依据', async () => {
  const lives = [
    lifeOf('P01', [
      entry('P01-F', 'feeling', 'OWN_P01_FEEL'),
      entry('P01-G', 'plan', 'OWN_P01_PLAN'),
      entry('P01-X', 'private', 'OWN_P01_HIDDEN'),
    ]),
    lifeOf('P02', [
      entry('P02-T', 'told', 'OWN_P02_TOLD'),
      entry('P02-B', 'belief', 'OWN_P02_BELIEF'),
    ]),
    lifeOf('P03', [
      entry('P03-W', 'witness', 'OWN_P03_WITNESS'),
      entry('P03-F', 'feeling', 'OWN_P03_FEEL'),
    ]),
  ];
  const responses = {
    P01: (request) => reply(request, {
      outcome: 'speak', text: 'FIRST_P01_LINE', actionText: 'FIRST_P01_ACT', privateNote: 'SECRET_NOTE_P01',
    }),
    P02: (request) => reply(request, { outcome: 'silent', text: '', privateNote: 'SECRET_NOTE_P02' }),
    P03: { status: 'failed', code: 'fake_failed', message: 'SECRET_ERROR_P03' },
  };
  const setup = await start({ lives, responses });
  const rehearsal = await firstOf(setup);
  assert.equal(rehearsal.retainable.length, 0, '首拍不产 retainable');
  assert.deepEqual(rehearsal.rows.map((row) => row.actor), ALL);
  assert.deepEqual(rehearsal.rows.map((row) => row.state), ['candidate', 'silent', 'failed']);

  const p01 = rehearsal.rows[0];
  assert.deepEqual(Object.keys(p01).sort(), ['actionText', 'actor', 'outcome', 'ref', 'state', 'text']);
  assert.equal(p01.actor, 'P01');
  assert.equal(p01.outcome, 'speak');
  assert.equal(p01.text, 'FIRST_P01_LINE');
  assert.equal(p01.actionText, 'FIRST_P01_ACT');
  assert.equal(typeof p01.ref, 'string');
  assert.deepEqual(rehearsal.rows[1], { actor: 'P02', state: 'silent' });
  assert.deepEqual(rehearsal.rows[2], { actor: 'P03', state: 'failed' });

  const visible = JSON.stringify(rehearsal);
  for (const marker of [
    'SECRET_NOTE_P01', 'SECRET_NOTE_P02', 'SECRET_ERROR_P03', 'privateNote', 'evidence',
    'finalMessage', 'packet', 'prompt', 'basis', 'sourceId', 'candidateId',
  ]) {
    assert.equal(visible.includes(marker), false, `公开结果不得含 ${marker}`);
  }

  const run = setup.slot.calls.run;
  assert.equal(run.length, 3);
  assert.deepEqual(run.map((request) => request.actor), ALL);
  const byActor = runMap(run);
  for (const request of run) {
    assert.equal(request.prompt, actorPrompt(request.packet), '实际请求必须正好是 actorPrompt(packet)');
    assert.equal(JSON.stringify(request.packet).includes('SECRET_NOTE'), false);
  }
  assert.ok(byActor.get('P01').prompt.includes('OWN_P01_FEEL'));
  assert.ok(byActor.get('P01').prompt.includes('OWN_P01_PLAN'));
  assert.ok(byActor.get('P01').prompt.includes('OWN_P01_HIDDEN'));
  assert.ok(byActor.get('P02').prompt.includes('OWN_P02_TOLD'));
  assert.ok(byActor.get('P02').prompt.includes('OWN_P02_BELIEF'));
  assert.ok(byActor.get('P03').prompt.includes('OWN_P03_WITNESS'));
  assert.ok(byActor.get('P03').prompt.includes('OWN_P03_FEEL'));

  for (const [actor, request] of byActor) {
    for (const other of ALL) {
      if (other === actor) continue;
      assert.equal(request.prompt.includes(`OWN_${other}_`), false, `${actor} 不得看见 ${other} 的本人生活`);
    }
  }
  assert.equal(byActor.get('P02').prompt.includes('FIRST_P01_LINE'), false, '同拍未选外显不在别人手里');
  assert.equal(byActor.get('P03').prompt.includes('FIRST_P01_ACT'), false);
  for (const request of run) {
    assert.deepEqual(request.packet.perceived, [], '首拍没有转送感知');
    assert.equal(Object.hasOwn(request.packet, 'ownOutward'), false, '首拍没有已选外显');
  }
  // 每人的记忆只来自本人 life；feeling/plan 只进 atCut。
  assert.deepEqual(byActor.get('P01').packet.memories.map((item) => item.text), ['OWN_P01_HIDDEN']);
  assert.deepEqual(byActor.get('P02').packet.memories.map((item) => item.text), ['OWN_P02_TOLD', 'OWN_P02_BELIEF']);
  assert.deepEqual(byActor.get('P03').packet.memories.map((item) => item.text), ['OWN_P03_WITNESS']);
  assert.deepEqual(byActor.get('P01').packet.situation.atCut.items, ['早先心情：OWN_P01_FEEL', '早先打算：OWN_P01_PLAN']);
});

/* ------------------------------------------------------------------ */
/* 2. 第二拍：分人转送、半听、实收请求可见                               */
/* ------------------------------------------------------------------ */

test('第二拍分人：选中 P01 才转送；P02 听清认源、P03 只收半听；实际请求逐人可见，未选与私念不外泄', async () => {
  const reach = [reachRow('P01', 'P02', true, 'clear'), reachRow('P01', 'P03', false, 'partial')];
  const responses = {
    P01: (request) => reply(request, {
      outcome: 'speak', text: 'TURN01 END', actionText: 'HAND UP', privateNote: 'FIRST_SECRET_P01',
    }),
    P02: (request) => reply(request, { outcome: 'speak', text: 'P02_UNSELECTED_LINE' }),
    P03: (request) => reply(request, { outcome: 'silent', text: '' }),
  };
  const setup = await start({ reach, responses });
  const first = await firstOf(setup);
  const firstRef = refOf(first.rows, 'P01');
  const unselectedRef = refOf(first.rows, 'P02');
  assert.equal(setup.slot.calls.run.length, 3);
  for (const request of setup.slot.calls.run) {
    assert.deepEqual(request.packet.perceived, [], '首拍没有转送感知');
  }

  // 第二拍：实际接收者 P02 返回候选；其余沉默。
  delete responses.P01;
  responses.P02 = (request) => reply(request, { outcome: 'speak', text: 'P02_SECOND_REPLY' });
  const second = await setup.beat.next([firstRef], [
    { ref: firstRef, to: 'P02', channel: 'heard', fragment: 'TURN01 END', recognized: true },
    { ref: firstRef, to: 'P03', channel: 'half_heard', fragment: 'TURN01' },
  ]);
  assert.equal(second.ok, true, JSON.stringify(second));
  const value = second.value;
  assert.deepEqual(setup.slot.calls.run.map((request) => request.actor), [...ALL, ...ALL]);
  const secondRun = runMap(setup.slot.calls.run.slice(3));
  const p01Packet = secondRun.get('P01').packet;
  const p02Packet = secondRun.get('P02').packet;
  const p03Packet = secondRun.get('P03').packet;
  assert.deepEqual(p02Packet.perceived, [{ channel: 'heard', fragment: 'TURN01 END', recognizedFrom: 'P01' }]);
  assert.deepEqual(p03Packet.perceived, [{ channel: 'half_heard', fragment: 'TURN01' }]);
  assert.equal(Object.hasOwn(p03Packet.perceived[0], 'recognizedFrom'), false, '半听不得补来源');
  assert.deepEqual(p01Packet.perceived, []);
  assert.deepEqual(p01Packet.ownOutward.items, [
    { kind: 'said', text: 'TURN01 END' }, { kind: 'did', text: 'HAND UP' },
  ]);
  assert.equal(Object.hasOwn(p02Packet, 'ownOutward'), false);
  assert.equal(Object.hasOwn(p03Packet, 'ownOutward'), false);

  for (const request of setup.slot.calls.run.slice(3)) {
    assert.equal(request.prompt, actorPrompt(request.packet));
    assert.equal(request.prompt.includes('FIRST_SECRET_P01'), false);
    assert.equal(request.prompt.includes('P02_UNSELECTED_LINE'), false, '未选候选不进任何人的第二拍请求');
  }
  assert.ok(secondRun.get('P02').prompt.includes('TURN01 END'));
  assert.ok(secondRun.get('P03').prompt.includes('TURN01'));
  assert.equal(secondRun.get('P03').prompt.includes('TURN01 END'), false, '半听不得看到整句');
  assert.equal(secondRun.get('P03').prompt.includes('"recognizedFrom"'), false, '匿名半句不得有来源字段');
  assert.ok(secondRun.get('P01').prompt.includes('TURN01 END'), '本人已选外显只回本人');
  assert.ok(secondRun.get('P02').prompt.includes('OWN_P02'));
  assert.equal(secondRun.get('P02').prompt.includes('OWN_P01'), false);
  assert.equal(secondRun.get('P03').prompt.includes('OWN_P02'), false);

  assert.deepEqual(value.rows.map((row) => [row.actor, row.state]), [
    ['P01', 'silent'], ['P02', 'candidate'], ['P03', 'silent'],
  ]);
  assert.deepEqual(value.retainable, [firstRef], 'retainable 仅第一拍已选 speak/act refs');
  assert.equal(value.retainable.includes(unselectedRef), false);
  const secondRef = value.rows[1].ref;
  assert.equal(typeof secondRef, 'string');
  assert.ok(secondRef !== firstRef);
  assert.equal(value.retainable.includes(secondRef), false, '第二拍 ref 不在 retainable');
});

/* ------------------------------------------------------------------ */
/* 3. 半听与认源：坏 Forward 全拒、零派发                               */
/* ------------------------------------------------------------------ */

test('半听与认源：整句冒充半听、半听补认源、非连续片段、清听发半句、无动作的 saw 全拒且零派发', async () => {
  const reach = [reachRow('P01', 'P02', true, 'clear'), reachRow('P01', 'P03', false, 'partial')];
  const make = async () => {
    const setup = await start({ reach, responses: { P01: (request) => reply(request, { outcome: 'speak', text: 'ABCDEF' }) } });
    const first = await firstOf(setup);
    return { setup, ref: refOf(first.rows, 'P01') };
  };
  const bad = [
    [{ to: 'P02', channel: 'half_heard', fragment: 'ABCDEF' }, 'invalid'],
    [{ to: 'P03', channel: 'half_heard', fragment: 'BCD', recognized: true }, 'blocked'],
    [{ to: 'P02', channel: 'heard', fragment: 'BCD' }, 'invalid'],
    [{ to: 'P03', channel: 'heard', fragment: 'ABCDEF' }, 'blocked'],
    [{ to: 'P02', channel: 'saw', fragment: 'ABCDEF' }, 'blocked'],
    [{ to: 'P03', channel: 'half_heard', fragment: 'ACD' }, 'invalid'],
    [{ to: 'P03', channel: 'half_heard', fragment: ' ' }, 'invalid'],
  ];
  for (const [forward, code] of bad) {
    const { setup, ref } = await make();
    const result = await setup.beat.next([ref], [{ ...forward, ref }]);
    assert.equal(result.ok, false, `应拒绝：${JSON.stringify(forward)}`);
    assert.equal(result.code, code, JSON.stringify(forward));
    assert.equal(setup.slot.calls.run.length, 3, '被拒的 Forward 不得发起第二拍');
  }

  // 合法半听：只给真连续片段，匿名，不补来源；P02 不收到。
  const { setup, ref } = await make();
  const result = await setup.beat.next([ref], [{ ref, to: 'P03', channel: 'half_heard', fragment: 'BCD' }]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const second = runMap(setup.slot.calls.run.slice(3));
  assert.deepEqual(second.get('P03').packet.perceived, [{ channel: 'half_heard', fragment: 'BCD' }]);
  assert.deepEqual(second.get('P02').packet.perceived, []);
  assert.ok(second.get('P03').prompt.includes('BCD'));
  assert.equal(second.get('P03').prompt.includes('ABCDEF'), false);
  assert.equal(second.get('P03').prompt.includes('"recognizedFrom"'), false);
});

/* ------------------------------------------------------------------ */
/* 4. 错人/未选/额外键/重复路由                                          */
/* ------------------------------------------------------------------ */

test('错人/未选/额外键：不可达、自我、未选 ref、未知 ref、basis 注入、重复路由都拒绝且零新派发', async () => {
  const reach = [
    reachRow('P01', 'P02', true, 'clear'),
    reachRow('P01', 'P03', false, 'partial'),
    reachRow('P02', 'P01', true, 'clear'),
  ];
  const responses = {
    P01: (request) => reply(request, { outcome: 'speak', text: 'P01_LINE', actionText: 'P01_ACT' }),
    P02: (request) => reply(request, { outcome: 'speak', text: 'P02_LINE' }),
    P03: (request) => reply(request, { outcome: 'act', text: 'P03_ACT' }),
  };
  const make = async () => {
    const setup = await start({ reach, responses });
    const first = await firstOf(setup);
    return { setup, r1: refOf(first.rows, 'P01'), r2: refOf(first.rows, 'P02'), r3: refOf(first.rows, 'P03') };
  };
  const cases = [
    { label: '收件人不在场', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P99', channel: 'heard', fragment: 'P01_LINE' }]], code: 'scope' },
    { label: '自我转送', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P01', channel: 'heard', fragment: 'P01_LINE' }]], code: 'blocked' },
    { label: '方向听不清', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P03', channel: 'heard', fragment: 'P01_LINE' }]], code: 'blocked' },
    { label: '方向看不见', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P03', channel: 'saw', fragment: 'P01_ACT' }]], code: 'blocked' },
    { label: '未选 ref 转送', build: (r) => [[r.r1], [{ ref: r.r2, to: 'P01', channel: 'heard', fragment: 'P02_LINE' }]], code: 'blocked' },
    { label: '未知 ref 转送', build: (r) => [[r.r1], [{ ref: 'NOREF', to: 'P02', channel: 'heard', fragment: 'P01_LINE' }]], code: 'blocked' },
    { label: '调用方编造 basis', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P02', channel: 'heard', fragment: 'P01_LINE', basis: 'CALLER_BASIS' }]], code: 'invalid' },
    { label: 'recognized 非布尔', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P02', channel: 'heard', fragment: 'P01_LINE', recognized: 'yes' }]], code: 'invalid' },
    { label: '重复 selected', build: (r) => [[r.r1, r.r1], []], code: 'invalid' },
    { label: '重复路由 heard', build: (r) => [[r.r1], [
      { ref: r.r1, to: 'P02', channel: 'heard', fragment: 'P01_LINE' },
      { ref: r.r1, to: 'P02', channel: 'heard', fragment: 'P01_LINE' },
    ]], code: 'invalid' },
    { label: '同一接收者两条 speech 路由', build: (r) => [[r.r1], [
      { ref: r.r1, to: 'P02', channel: 'heard', fragment: 'P01_LINE' },
      { ref: r.r1, to: 'P02', channel: 'half_heard', fragment: 'P01' },
    ]], code: 'invalid' },
    { label: 'selected 未知 ref', build: (r) => [['NOREF'], []], code: 'blocked' },
    { label: '空片段', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P02', channel: 'heard', fragment: '' }]], code: 'invalid' },
    { label: '缺 fragment', build: (r) => [[r.r1], [{ ref: r.r1, to: 'P02', channel: 'heard' }]], code: 'invalid' },
    { label: 'selected 非数组', build: (r) => ['bad', []], code: 'invalid' },
    { label: 'deliveries 非数组', build: (r) => [[r.r1], 'bad'], code: 'invalid' },
  ];
  for (const item of cases) {
    const { setup, ...refs } = await make();
    const args = item.build(refs);
    const result = await setup.beat.next(args[0], args[1]);
    assert.equal(result.ok, false, `${item.label} 应拒绝`);
    assert.equal(result.code, item.code, `${item.label}`);
    assert.equal(setup.slot.calls.run.length, 3, `${item.label} 被拒后不得派发第二拍`);
  }

  // 一次失败的 next 也消耗唯一一次第二拍：随后带合法参数再来仍 blocked。
  const { setup, r1 } = await make();
  const badFirst = await setup.beat.next([r1], [{ ref: r1, to: 'P03', channel: 'heard', fragment: 'P01_LINE' }]);
  assert.equal(badFirst.ok, false);
  const retry = await setup.beat.next([r1], []);
  assert.equal(retry.ok, false);
  assert.equal(retry.code, 'blocked');
  assert.equal(setup.slot.calls.run.length, 3);
});

/* ------------------------------------------------------------------ */
/* 5. recognized 与 saw 的合法路径                                       */
/* ------------------------------------------------------------------ */

test('recognized 与 saw：显式认源才带名字，匿名 heard 不补来源；saw 只收动作文本', async () => {
  const reach = [
    reachRow('P01', 'P02', true, 'clear'),
    reachRow('P01', 'P03', false, 'clear'),
  ];
  const responses = {
    P01: (request) => reply(request, { outcome: 'speak', text: 'SAY IT', actionText: 'WAVE' }),
  };
  const setup = await start({ reach, responses });
  const first = await firstOf(setup);
  const ref = refOf(first.rows, 'P01');
  const second = await setup.beat.next([ref], [
    { ref, to: 'P02', channel: 'heard', fragment: 'SAY IT', recognized: true },
    { ref, to: 'P02', channel: 'saw', fragment: 'WAVE', recognized: true },
    { ref, to: 'P03', channel: 'heard', fragment: 'SAY IT' },
  ]);
  assert.equal(second.ok, true, JSON.stringify(second));
  const run = runMap(setup.slot.calls.run.slice(3));
  assert.deepEqual(run.get('P02').packet.perceived, [
    { channel: 'heard', fragment: 'SAY IT', recognizedFrom: 'P01' },
    { channel: 'saw', fragment: 'WAVE', recognizedFrom: 'P01' },
  ]);
  assert.deepEqual(run.get('P03').packet.perceived, [{ channel: 'heard', fragment: 'SAY IT' }]);
  assert.equal(Object.hasOwn(run.get('P03').packet.perceived[0], 'recognizedFrom'), false);
  assert.ok(run.get('P02').prompt.includes('"recognizedFrom": "P01"'));
  assert.equal(run.get('P03').prompt.includes('"recognizedFrom"'), false);
  assert.ok(run.get('P02').prompt.includes('WAVE'));
  // saw 只认动作，不带台词；P03 只有 heard，听不到动作。
  assert.equal(run.get('P03').prompt.includes('WAVE'), false);
  assert.equal(run.get('P02').packet.perceived.some((item) => item.fragment === 'SAY IT WAVE'), false);
});

/* ------------------------------------------------------------------ */
/* 6. 状态区分：失败/超时/取消/未核/沉默                                 */
/* ------------------------------------------------------------------ */

test('失败/超时/取消/未核/沉默分开：无 ref、不重抽、不泄露错误详情，未核无编号不可选', async () => {
  const people = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06'];
  const responses = {
    P01: (request) => reply(request, { outcome: 'speak', text: 'GOOD_LINE', privateNote: 'STATE_SECRET' }),
    P02: (request) => reply(request, { outcome: 'speak', text: 'SHOULD_NOT_LEAK' }, { finalMessage: 'TAMPERED' }),
    P03: { status: 'failed', code: 'fake_failed', message: 'SECRET_FAIL_DETAIL' },
    P04: { status: 'timeout', code: 'fake_timeout', message: 'SECRET_TIMEOUT_DETAIL' },
    P05: (request) => reply(request, { outcome: 'silent', text: '', privateNote: 'STATE_SECRET' }),
    P06: { status: 'cancelled', code: 'fake_cancel', message: 'SECRET_CANCEL_DETAIL' },
  };
  const setup = await start({ people, responses });
  const rehearsal = await firstOf(setup);
  assert.deepEqual(rehearsal.rows.map((row) => row.state), [
    'candidate', 'unverified', 'failed', 'timeout', 'silent', 'cancelled',
  ]);
  assert.equal(setup.slot.calls.run.length, 6);
  assert.equal(setup.state.issueCount, 1, '只有已核候选拿编号；未核/失败等不占编号');
  assert.deepEqual(Object.keys(rehearsal.rows[0]).sort(), ['actor', 'outcome', 'ref', 'state', 'text']);
  assert.equal(rehearsal.rows[0].actor, 'P01');
  assert.equal(rehearsal.rows[0].outcome, 'speak');
  assert.equal(rehearsal.rows[0].text, 'GOOD_LINE');
  for (const row of rehearsal.rows.slice(1)) {
    assert.deepEqual(Object.keys(row).sort(), ['actor', 'state']);
    assert.equal(Object.hasOwn(row, 'ref'), false, `${row.actor} 非候选行不得有 ref`);
    assert.equal(Object.hasOwn(row, 'text'), false);
  }
  const visible = JSON.stringify(rehearsal);
  for (const marker of [
    'STATE_SECRET', 'SECRET_FAIL_DETAIL', 'SECRET_TIMEOUT_DETAIL', 'SECRET_CANCEL_DETAIL',
    'TAMPERED', 'evidence', 'finalMessage', 'candidateId',
  ]) {
    assert.equal(visible.includes(marker), false, `状态结果不得泄露 ${marker}`);
  }
  const before = setup.slot.calls.run.length;
  const guess = await setup.beat.next(['REF-2'], []);
  assert.equal(guess.ok, false);
  assert.equal(guess.code, 'blocked', '未核/失败行没有 ref，任何自造编号都不可选');
  assert.equal(setup.slot.calls.run.length, before);
  await waitImmediate();
  assert.equal(setup.slot.calls.run.length, before, '失败不会自动重抽');
});

test('真实超时：guard 到点记 timeout，迟到回包不作候选、不重抽', async () => {
  const setup = await start({
    people: ['P01', 'P02'],
    timeoutMs: 25,
    responses: {
      P01: () => new Promise(() => {}),
    },
  });
  const started = Date.now();
  const result = await setup.beat.first();
  const elapsed = Date.now() - started;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.value.rows, [{ actor: 'P01', state: 'timeout' }, { actor: 'P02', state: 'silent' }]);
  assert.equal(setup.slot.calls.run.length, 2);
  assert.ok(elapsed >= 15, `应等到超时：${elapsed}ms`);
  assert.ok(elapsed < 3000, `不应挂起：${elapsed}ms`);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(setup.slot.calls.run.length, 2, '超时后不自动重抽');
  assert.deepEqual((await setup.beat.first()).code, 'blocked');
});

/* ------------------------------------------------------------------ */
/* 7. 取消信号 / close 在途                                             */
/* ------------------------------------------------------------------ */

test('取消信号：在途只 abort 不重派，未开始者记 cancelled；已取消后 next 返回 cancelled 行', async () => {
  const controller = new AbortController();
  const setup = await start({
    controller,
    responses: {
      P01: () => { controller.abort(); return new Promise(() => {}); },
    },
  });
  const result = await setup.beat.first();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.value.rows, [
    { actor: 'P01', state: 'cancelled' },
    { actor: 'P02', state: 'cancelled' },
    { actor: 'P03', state: 'cancelled' },
  ]);
  assert.equal(setup.slot.calls.run.length, 1, '取消后不再向未开始者派发');
  assert.equal(setup.slot.calls.run[0].actor, 'P01');
  assert.equal(setup.slot.calls.run[0].signal.aborted, true, '在途调用应收到已取消的信号');
  assert.equal(result.value.retainable.length, 0);
  assert.equal((await setup.beat.first()).code, 'blocked');

  // 打开前已取消：一个请求也不发，返回全是 cancelled 行（不是 failed/unverified）。
  const preAborted = new AbortController();
  preAborted.abort();
  const setup2 = await start({ controller: preAborted });
  const res2 = await setup2.beat.first();
  assert.equal(res2.ok, true, JSON.stringify(res2));
  assert.deepEqual(res2.value.rows, ALL.map((actor) => ({ actor, state: 'cancelled' })));
  assert.equal(setup2.slot.calls.run.length, 0, '信号已取消时一个请求也不发');
});

test('close 在途：整批撤销返回 stale，不交迟到候选；取消后 carryFor 也拒用', async () => {
  const holder = {};
  const setup = await start({
    responses: {
      P01: () => { holder.beat.close(); return new Promise(() => {}); },
    },
  });
  holder.beat = setup.beat;
  const result = await setup.beat.first();
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale');
  assert.equal(setup.slot.calls.run.length, 1);
  assert.equal((await setup.beat.first()).code, 'stale', 'closed 会话任何重入都拒用');
});

/* ------------------------------------------------------------------ */
/* 8. 第二拍未核实收与 retainable                                       */
/* ------------------------------------------------------------------ */

test('第二拍未核实收：只有已核 candidate/silent 接收者算实收，failed/unverified 不写 heard carry', async () => {
  const reach = [
    reachRow('P01', 'P02', true, 'clear'),
    reachRow('P01', 'P03', true, 'clear'),
    reachRow('P01', 'P04', true, 'clear'),
  ];
  const responses = {
    P01: (request) => reply(request, { outcome: 'speak', text: 'KEEP ME' }),
  };
  const setup = await start({ people: ['P01', 'P02', 'P03', 'P04'], reach, responses });
  const first = await firstOf(setup);
  const ref = refOf(first.rows, 'P01');
  // 第二拍：P02 已核候选；P03 失败；P04 回包证据对不上（未核）。
  delete responses.P01;
  responses.P02 = (request) => reply(request, { outcome: 'speak', text: 'SECOND_OK' });
  responses.P03 = { status: 'failed', code: 'fake_failed', message: 'FAIL' };
  responses.P04 = (request) => reply(request, { outcome: 'speak', text: 'TAMPERED' }, { finalMessage: 'WRONG' });
  const second = await setup.beat.next([ref], [
    { ref, to: 'P02', channel: 'heard', fragment: 'KEEP ME', recognized: true },
    { ref, to: 'P03', channel: 'heard', fragment: 'KEEP ME', recognized: true },
    { ref, to: 'P04', channel: 'heard', fragment: 'KEEP ME' },
  ]);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(setup.slot.calls.run.length, 8, '四人两拍各一次真实请求');
  assert.deepEqual(second.value.rows.map((row) => [row.actor, row.state]), [
    ['P01', 'silent'], ['P02', 'candidate'], ['P03', 'failed'], ['P04', 'unverified'],
  ]);
  assert.deepEqual(second.value.retainable, [ref]);
  const secondRef = second.value.rows[1].ref;
  assert.equal(second.value.retainable.includes(secondRef), false);

  const text = '前文。他说：“KEEP ME”。后文。';
  const carried = setup.beat.carryFor(text, [ref]);
  assert.equal(carried.ok, true, JSON.stringify(carried));
  const tuples = carried.value.map((carry) => [carry.holder, carry.kind, carry.recognizedFrom ?? '-']);
  assert.deepEqual(tuples.sort(), [['P01', 'said', '-'], ['P02', 'heard', 'P01']]);
  const offset = text.indexOf('KEEP ME');
  for (const carry of carried.value) {
    assertWhitelistedCarry(carry);
    assert.equal(carry.offset, offset);
    assert.equal(text.slice(carry.offset, carry.offset + carry.fragment.length), 'KEEP ME');
  }
  // 真正发过请求的 P03/P04 的 prompt 里确有片段，但结果未核/失败，不能算实收。
  const secondRun = runMap(setup.slot.calls.run.slice(4));
  assert.ok(secondRun.get('P03').prompt.includes('KEEP ME'));
  assert.ok(secondRun.get('P04').prompt.includes('KEEP ME'));
  assert.equal(secondRun.get('P04').prompt.includes('TAMPERED'), false, '未核候选不得回传给主笔');
  assert.equal(carried.value.some((carry) => carry.holder === 'P03' || carry.holder === 'P04'), false);
  assert.equal(setup.beat.carryFor(text, [secondRef]).code, 'blocked', '第二拍 ref 不可保留');
});

/* ------------------------------------------------------------------ */
/* 9. 最多两拍与重复                                                    */
/* ------------------------------------------------------------------ */

test('最多两拍与重复：first/next 重入被拒，重复 selected、重复路由被拒，失败后不重试', async () => {
  const reach = [reachRow('P01', 'P02', true, 'clear'), reachRow('P01', 'P03', true, 'clear')];
  const responses = { P01: (request) => reply(request, { outcome: 'speak', text: 'ONCE_ONLY' }) };
  const setup = await start({ reach, responses });
  const before = await setup.beat.next([], []);
  assert.equal(before.ok, false);
  assert.equal(before.code, 'blocked', '未 first 不能 next');
  assert.equal(setup.slot.calls.run.length, 0);

  const both = await Promise.all([setup.beat.first(), setup.beat.first()]);
  assert.equal(both.filter((item) => item.ok).length, 1, '同拍并发只起一拍');
  assert.equal(both.filter((item) => item.ok === false)[0].code, 'blocked');
  assert.equal(setup.slot.calls.run.length, 3, '同一在途请求不重复派');
  const firstValue = both.find((item) => item.ok).value;
  const ref = refOf(firstValue.rows, 'P01');

  const once = await setup.beat.next([ref], [{ ref, to: 'P02', channel: 'heard', fragment: 'ONCE_ONLY' }]);
  assert.equal(once.ok, true, JSON.stringify(once));
  assert.equal(setup.slot.calls.run.length, 6);
  const repeat = await setup.beat.next([], []);
  assert.equal(repeat.ok, false);
  assert.equal(repeat.code, 'blocked');
  assert.equal(setup.slot.calls.run.length, 6, 'next 最多一次，不重复派');
  assert.equal((await setup.beat.first()).code, 'blocked');

  // 重复 selected / 重复路由在派发前被拒，且失败后同一场不能重试。
  const setupDup = await start({ reach, responses });
  const firstDup = await firstOf(setupDup);
  const dupRef = refOf(firstDup.rows, 'P01');
  const dupSel = await setupDup.beat.next([dupRef, dupRef], []);
  assert.equal(dupSel.ok, false);
  assert.equal(dupSel.code, 'invalid');
  assert.equal(setupDup.slot.calls.run.length, 3);
  const retry = await setupDup.beat.next([dupRef], []);
  assert.equal(retry.ok, false);
  assert.equal(retry.code, 'blocked', '失败也不允许同一场重试');
  assert.equal(setupDup.slot.calls.run.length, 3);

  const setupRoute = await start({ reach, responses });
  const firstRoute = await firstOf(setupRoute);
  const routeRef = refOf(firstRoute.rows, 'P01');
  const dupRoute = await setupRoute.beat.next([routeRef], [
    { ref: routeRef, to: 'P02', channel: 'heard', fragment: 'ONCE_ONLY' },
    { ref: routeRef, to: 'P02', channel: 'heard', fragment: 'ONCE_ONLY' },
  ]);
  assert.equal(dupRoute.ok, false);
  assert.equal(dupRoute.code, 'invalid');
  assert.equal(setupRoute.slot.calls.run.length, 3);
});

/* ------------------------------------------------------------------ */
/* 10. verify / 切版 / close                                            */
/* ------------------------------------------------------------------ */

test('撤回、切版与 verify：verify=false、verify 抛错、close、选定版/截止漂移、送达后变假都拒用', async () => {
  // verify false at start
  const s1 = await start({ alive: false });
  const r1 = await s1.beat.first();
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'stale');
  assert.equal(s1.slot.calls.run.length, 0);

  // verify throws
  const s2 = await start({ verify: () => { throw new Error('boom'); } });
  const r2 = await s2.beat.first();
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'unavailable');
  assert.equal(s2.slot.calls.run.length, 0);

  // close before first
  const s3 = await start({});
  s3.beat.close();
  const r3 = await s3.beat.first();
  assert.equal(r3.ok, false);
  assert.equal(r3.code, 'stale');
  assert.equal(s3.slot.calls.run.length, 0);

  const reach = [reachRow('P01', 'P02', true, 'clear')];
  const responses = { P01: (request) => reply(request, { outcome: 'speak', text: 'SWITCH_LINE' }) };

  // first -> verify false -> next stale 零派发；close 后 carryFor stale
  const s4 = await start({ reach, responses });
  const f4 = await firstOf(s4);
  const ref4 = refOf(f4.rows, 'P01');
  s4.state.alive = false;
  const n4 = await s4.beat.next([ref4], []);
  assert.equal(n4.ok, false);
  assert.equal(n4.code, 'stale');
  assert.equal(s4.slot.calls.run.length, 3);
  s4.state.alive = true;
  s4.beat.close();
  const c4 = s4.beat.carryFor('SWITCH_LINE', [ref4]);
  assert.equal(c4.ok, false);
  assert.equal(c4.code, 'stale');

  // 书位选定版换了
  const s5 = await start({ reach, responses });
  const f5 = await firstOf(s5);
  const ref5 = refOf(f5.rows, 'P01');
  const chapter5 = s5.access.book.selected.chapter;
  s5.access.book = {
    ...s5.access.book,
    selected: { generation: 2, chapter: { ...chapter5, text: '另一版正文' } },
  };
  const n5 = await s5.beat.next([ref5], []);
  assert.equal(n5.ok, false);
  assert.equal(n5.code, 'stale');
  assert.equal(s5.slot.calls.run.length, 3);

  // 截止时间/场景材料变了
  const s6 = await start({ reach, responses });
  const f6 = await firstOf(s6);
  const ref6 = refOf(f6.rows, 'P01');
  s6.access.scene.request.exchange.through = THROUGH + 1;
  const n6 = await s6.beat.next([ref6], []);
  assert.equal(n6.ok, false);
  assert.equal(n6.code, 'stale');
  assert.equal(s6.slot.calls.run.length, 3);

  // 送达后 verify 变假：整批 stale，不交任何候选
  let s7;
  s7 = await start({
    reach,
    responses: {
      P01: (request) => { s7.state.alive = false; return reply(request, { outcome: 'speak', text: 'LATE' }); },
    },
  });
  const r7 = await s7.beat.first();
  assert.equal(r7.ok, false);
  assert.equal(r7.code, 'stale');
  assert.ok(s7.slot.calls.run.length >= 1);
});

/* ------------------------------------------------------------------ */
/* 11. carryFor 五类逐人                                                */
/* ------------------------------------------------------------------ */

test('carryFor 五类逐人：said/did/heard/half_heard/saw 分开，逐片段唯一定位，offset 可 JS slice 复核', async () => {
  const { setup, second, r1, r2, r3 } = await fiveKindSetup();
  assert.deepEqual(second.retainable, [r1, r2]);
  const text = FIVE_KIND_TEXT;
  const result = setup.beat.carryFor(text, [r1, r2]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const carries = result.value;
  assert.equal(carries.length, 7);
  for (const carry of carries) {
    assertWhitelistedCarry(carry);
    assert.equal(text.slice(carry.offset, carry.offset + carry.fragment.length), carry.fragment, 'JS slice 必须逐字等于片段');
    assert.equal(text.indexOf(carry.fragment), carry.offset, 'fragment 只能唯一出现');
  }
  const key = (carry) => [carry.holder, carry.kind, carry.fragment, carry.recognizedFrom ?? '-'].join('|');
  assert.deepEqual(carries.map(key).sort(), [
    'P01|said|ALPHA BETA|-',
    'P01|did|LIFTS HAND|-',
    'P02|heard|ALPHA BETA|P01',
    'P03|half_heard|ALPHA|-',
    'P02|saw|LIFTS HAND|P01',
    'P02|did|STEPS OUT|-',
    'P01|saw|STEPS OUT|P02',
  ].sort());
  for (const carry of carries) {
    assert.equal(carry.fragment.includes('HIDDEN'), false);
    assert.equal(carry.fragment.includes('GAMMA'), false);
  }
  assert.equal(carries.some((carry) => carry.kind === 'half_heard' && carry.recognizedFrom !== undefined), false);
  assert.equal(carries.some((carry) => carry.kind === 'heard' && carry.recognizedFrom === undefined), false);

  // 只保留 R1：不把 R2 的独立事件（P02 动作/被看见）并进来。
  const onlyR1 = setup.beat.carryFor(text, [r1]);
  assert.equal(onlyR1.ok, true, JSON.stringify(onlyR1));
  assert.deepEqual(onlyR1.value.map(key).sort(), [
    'P01|said|ALPHA BETA|-', 'P01|did|LIFTS HAND|-', 'P02|heard|ALPHA BETA|P01',
    'P03|half_heard|ALPHA|-', 'P02|saw|LIFTS HAND|P01',
  ].sort());
  assert.equal(JSON.stringify(onlyR1.value).includes('STEPS OUT'), false, '未保留 ref 的片段不跨人');

  // 只有 R2。
  const onlyR2 = setup.beat.carryFor(text, [r2]);
  assert.equal(onlyR2.ok, true, JSON.stringify(onlyR2));
  assert.deepEqual(onlyR2.value.map(key).sort(), ['P02|did|STEPS OUT|-', 'P01|saw|STEPS OUT|P02'].sort());

  // 同参再调结果一致（不消耗、不记忆）；未选 P03 的 ref 不在 retainable。
  assert.deepEqual(setup.beat.carryFor(text, [r1, r2]), result);
  assert.deepEqual(setup.beat.carryFor(text, []), { ok: true, value: [] });
  const r3Result = setup.beat.carryFor(text, [r3]);
  assert.equal(r3Result.ok, false);
  assert.equal(r3Result.code, 'blocked');
});

/* ------------------------------------------------------------------ */
/* 12. carryFor：无片段、多处、同字补选                                  */
/* ------------------------------------------------------------------ */

test('无片段/多处/同字补选：0 次 missing、多次 conflict，不自动取首处，也不从同字补选', async () => {
  const { setup, r1 } = await fiveKindSetup();
  const text = FIVE_KIND_TEXT;

  const twice = setup.beat.carryFor(`${text} ALPHA BETA`, [r1]);
  assert.equal(twice.ok, false);
  assert.equal(twice.code, 'conflict', '说句出现两处不得取首处');

  const twiceHalf = setup.beat.carryFor(`${text} 旁白又写 ALPHA。`, [r1]);
  assert.equal(twiceHalf.ok, false);
  assert.equal(twiceHalf.code, 'conflict', '半听片段出现两处不得取首处');

  const missing = setup.beat.carryFor('只有 ALPHA 一词，无整句。', [r1]);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'missing');

  const noAction = setup.beat.carryFor('他说 ALPHA BETA。', [r1]);
  assert.equal(noAction.ok, false);
  assert.equal(noAction.code, 'missing', 'saw 的连续动作不在稿中，不能只取同字 HAND');

  const split = setup.beat.carryFor('ALPHA  BETA LIFTS HAND STEPS OUT', [r1]);
  assert.equal(split.ok, false, '空白不同不能当同字');
  assert.equal(split.code, 'missing');

  const empty = setup.beat.carryFor('', [r1]);
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'missing');

  const emptyRefs = setup.beat.carryFor('', []);
  assert.equal(emptyRefs.ok, true);
  assert.deepEqual(emptyRefs.value, []);

  // 只保留 R1 时，即使 P02 的动作文字也在稿中，也不会替 P02 生成 did。
  const onlyR1 = setup.beat.carryFor(text, [r1]);
  assert.equal(onlyR1.ok, true);
  assert.equal(onlyR1.value.some((carry) => carry.holder === 'P02' && carry.kind === 'did'), false);
});

/* ------------------------------------------------------------------ */
/* 13. retainable / refs 边界                                           */
/* ------------------------------------------------------------------ */

test('retainable 与 refs：仅第一拍已选 speak/act；空保留返回空；未知/第二拍/重复 ref 拒绝', async () => {
  const reach = [reachRow('P01', 'P02', true, 'clear')];
  const responses = {
    P01: (request) => reply(request, { outcome: 'speak', text: 'RETAIN_ONE' }),
    P02: (request) => reply(request, { outcome: 'propose', text: 'PROPOSE_ONLY' }),
    P03: (request) => reply(request, { outcome: 'silent', text: '' }),
  };
  const setup = await start({ reach, responses });
  const first = await firstOf(setup);
  const r1 = refOf(first.rows, 'P01');
  const r2 = refOf(first.rows, 'P02');
  // 未 next 前：空保留为空，非空被拒。
  assert.deepEqual(setup.beat.carryFor('x', []), { ok: true, value: [] });
  const beforeRef = setup.beat.carryFor('RETAIN_ONE', [r1]);
  assert.equal(beforeRef.ok, false);
  assert.equal(beforeRef.code, 'blocked');

  responses.P03 = (request) => reply(request, { outcome: 'speak', text: 'SECOND_BEAT_LINE' });
  const second = await setup.beat.next([r1, r2], []);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second.value.retainable, [r1], 'propose 不在 retainable');
  assert.equal(second.value.retainable.includes(r2), false);
  const secondRef = refOf(second.value.rows, 'P03');
  assert.equal(second.value.retainable.includes(secondRef), false, '第二拍 ref 不入 retainable');

  const text = 'RETAIN_ONE。PROPOSE_ONLY。SECOND_BEAT_LINE。';
  const okCarry = setup.beat.carryFor(text, [r1]);
  assert.equal(okCarry.ok, true, JSON.stringify(okCarry));
  assert.deepEqual(okCarry.value.map((carry) => [carry.holder, carry.kind, carry.fragment]), [
    ['P01', 'said', 'RETAIN_ONE'],
  ]);

  const cases = [
    [[r2], 'blocked'],
    [[secondRef], 'blocked'],
    [['REF-NOPE'], 'blocked'],
    [[r1, r1], 'invalid'],
    [[123], 'invalid'],
  ];
  for (const [refs, code] of cases) {
    const result = setup.beat.carryFor(text, refs);
    assert.equal(result.ok, false, JSON.stringify(refs));
    assert.equal(result.code, code);
  }
  const notArray = setup.beat.carryFor(text, 'not-array');
  assert.equal(notArray.ok, false);
  assert.equal(notArray.code, 'invalid');
  const notText = setup.beat.carryFor(123, [r1]);
  assert.equal(notText.ok, false);
  assert.equal(notText.code, 'invalid');
});

/* ------------------------------------------------------------------ */
/* 14. 输入不可变 / 会话形状 / 不编造后果                                */
/* ------------------------------------------------------------------ */

test('输入与书位不变量：不改 book/scene/lives，会话只暴露四个方法，不编造同意或后果字段', async () => {
  const reach = [reachRow('P01', 'P02', true, 'clear')];
  const responses = { P01: (request) => reply(request, { outcome: 'speak', text: '成交' }) };
  const built = buildAccess({ reach, responses });
  const bookBefore = JSON.stringify(built.access.book);
  const sceneBefore = JSON.stringify(built.access.scene);
  const opened = openBeat(built.access);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(Object.keys(opened.value).sort(), ['carryFor', 'close', 'first', 'next']);
  assert.equal(Object.isFrozen(opened.value), true, '会话对象冻结，不暴露内部状态');

  const first = await opened.value.first();
  assert.equal(first.ok, true, JSON.stringify(first));
  const ref = refOf(first.value.rows, 'P01');
  delete responses.P01;
  const second = await opened.value.next([ref], [{ ref, to: 'P02', channel: 'heard', fragment: '成交' }]);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(JSON.stringify(built.access.book), bookBefore, '不改 CurrentBook（无书写/选版）');
  assert.equal(JSON.stringify(built.access.scene), sceneBefore, '不改 BoundScene 与 lives');

  const carried = opened.value.carryFor('他低声说：“成交”。', [ref]);
  assert.equal(carried.ok, true, JSON.stringify(carried));
  for (const carry of carried.value) assertWhitelistedCarry(carry);
  assert.deepEqual(carried.value.map((carry) => [carry.holder, carry.kind]), [
    ['P01', 'said'], ['P02', 'heard'],
  ], '单方说成交只留说话与听见，不编造同意/收货/世界后果');
  assert.equal(carried.value.some((carry) => carry.recognizedFrom !== undefined), false, '匿名 heard 不补来源');

  // 第二拍 P02 是已核沉默；沉默不是同意，只是实收。
  assert.deepEqual(second.value.rows.map((row) => [row.actor, row.state]), [
    ['P01', 'silent'], ['P02', 'silent'], ['P03', 'silent'],
  ]);
  const secondJson = JSON.stringify(second.value);
  for (const marker of ['accepted', 'agreed', 'consent', 'consequence', 'settled', 'privateNote', 'prompt', 'packet']) {
    assert.equal(secondJson.includes(marker), false, `结果不得含 ${marker}`);
  }
  assert.equal(JSON.stringify(built.access.book), bookBefore, 'carryFor 也不写书位');
  const sessionKeys = JSON.stringify(Object.keys(opened.value));
  assert.equal(/book|scene|candidate|packet|prompt|privateNote/.test(sessionKeys), false);
});

/* ------------------------------------------------------------------ */
/* 15. openBeat 前置校验                                                */
/* ------------------------------------------------------------------ */

test('openBeat 前置校验：坏接入/版线/截止/预填场景/坏 carry 锚/坏 reach/空人 都拒绝', () => {
  const good = buildAccess({});
  assert.equal(openBeat(good.access).ok, true);
  assert.equal(openBeat(null).ok, false);
  assert.equal(openBeat({}).ok, false);
  assert.equal(openBeat({ ...good.access, runtime: {} }).ok, false);
  assert.equal(openBeat({ ...good.access, timeoutMs: 0 }).ok, false);
  assert.equal(openBeat({ ...good.access, timeoutMs: 600001 }).code, 'limit');
  assert.equal(openBeat({ ...good.access, signal: undefined }).ok, false);

  const wrongEdition = { ...EDITION, version: 'OTHER' };
  const b1 = buildAccess({});
  b1.access.scene.request.exchange.edition = wrongEdition;
  assert.equal(openBeat(b1.access).code, 'scope');

  const b2 = buildAccess({});
  b2.access.scene.request.past.through = THROUGH + 1;
  assert.equal(openBeat(b2.access).code, 'conflict');

  const b3 = buildAccess({});
  b3.access.scene.lives[0].through = THROUGH - 1;
  assert.equal(openBeat(b3.access).code, 'scope');

  const b4 = buildAccess({});
  b4.access.scene.request.exchange.candidates = [{ candidateId: 'OLD', actor: 'P01', outcome: 'speak', text: 'OLD' }];
  assert.equal(openBeat(b4.access).code, 'blocked');

  const b5 = buildAccess({});
  b5.access.book.carry = [{ holder: 'P01', kind: 'said', fragment: 'NOT_IN_TEXT', offset: 0 }];
  assert.equal(openBeat(b5.access).code, 'scope');

  const b6 = buildAccess({});
  b6.access.book.carry = [{ holder: 'P01', kind: 'said', fragment: '上一章', offset: 0 }];
  const goodCarry = openBeat(b6.access);
  assert.equal(goodCarry.ok, true, JSON.stringify(goodCarry));

  const b7 = buildAccess({ reach: [{ from: 'P01', to: 'P99', sight: true, hearing: 'clear' }] });
  assert.equal(openBeat(b7.access).code, 'scope');

  const b8 = buildAccess({ reach: [reachRow('P01', 'P02', true, 'clear'), reachRow('P01', 'P02', true, 'clear')] });
  assert.equal(openBeat(b8.access).code, 'invalid');

  const b9 = buildAccess({ people: [] });
  assert.equal(openBeat(b9.access).ok, false);
});

/* ------------------------------------------------------------------ */
/* 16. 并发有界                                                         */
/* ------------------------------------------------------------------ */

test('并发有界：5 人同拍仍最多 3 个在途，逐人请求独立且按 people 顺序回行', async () => {
  const people = ['P01', 'P02', 'P03', 'P04', 'P05'];
  const responses = Object.fromEntries(people.map((person) => [person, (request) => new Promise((resolve) => {
    setTimeout(() => resolve(reply(request, { outcome: 'speak', text: `${person}_LINE` })), 8);
  })]));
  const setup = await start({ people, responses });
  const result = await setup.beat.first();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(setup.slot.stats().maxActive, 3, '在途并发上限沿用既有 3');
  assert.equal(setup.slot.stats().active, 0, '全部请求都已收尾');
  assert.equal(setup.slot.calls.run.length, 5);
  assert.deepEqual(setup.slot.calls.run.map((request) => request.actor), people);
  assert.deepEqual(result.value.rows.map((row) => row.actor), people);
  assert.deepEqual(result.value.rows.map((row) => row.state), people.map(() => 'candidate'));
  const refs = result.value.rows.map((row) => row.ref);
  assert.equal(new Set(refs).size, 5, '每人的 ref 各不相同');
  for (const request of setup.slot.calls.run) {
    assert.equal(request.prompt, actorPrompt(request.packet));
    const own = people.filter((person) => request.prompt.includes(`OWN_${person}`));
    assert.deepEqual(own, [request.actor], `${request.actor} 只应收到自己的生活`);
  }
});
