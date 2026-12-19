/**
 * B1：独立人物应对与分人转送。
 * 全部为合成编号数据；运行端是注入的编号替身，不联网、不调用模型、不读样例文件。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { dispatchBeat, nextRequests } from '../dist/application/series-beat.js';

const EDITION = Object.freeze({
  workspace: 'WS-1', book: 'BOOK-1', line: 'LINE-1', version: 'VER-1', world: 'WORLD-1', anchors: 'ANCHOR-1',
});
const THROUGH = 100;
const PLACE = 'PLACE-Z';
const PROVIDER = 'fake-spawn';

function entry(id, kind, text, at = 10) {
  return { id, at, kind, text };
}
function lifeOf(holder, entries = [], over = {}) {
  return { edition: { ...EDITION }, through: THROUGH, holder, place: PLACE, entries, ...over };
}
function exchangeOf(over = {}) {
  return {
    edition: { ...EDITION }, through: THROUGH, place: PLACE, people: ['A', 'B', 'C'],
    reach: [], candidates: [], chosen: [], deliveries: [], ...over,
  };
}
function reach(from, to, sight, hearing) {
  return { from, to, sight, hearing };
}

function ok(result) {
  assert.equal(result?.ok, true, JSON.stringify(result));
  return result.value;
}
function failed(result, code) {
  assert.equal(result?.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  if (code !== undefined) assert.equal(result.code, code);
  return result;
}
function promptOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `缺少 ${actor} 的请求`);
  return row.prompt;
}
function packetOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row, `缺少 ${actor} 的请求`);
  return row.packet;
}
function json(value) {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// 编号运行端与编号端口替身
// ---------------------------------------------------------------------------

function goodEvidence(request, over = {}) {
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
  return { status: 'candidate', structured, evidence: goodEvidence(request, over) };
}

function runtimeOf({ preflight, run } = {}) {
  const calls = { preflight: [], run: [] };
  let active = 0;
  let maxActive = 0;
  const runtime = {
    preflight(input) {
      calls.preflight.push(input);
      if (preflight) return Promise.resolve(preflight(input, calls.preflight.length));
      return Promise.resolve({ ok: true, provider: PROVIDER, isolation: 'declared-fresh' });
    },
    run(request) {
      calls.run.push(request);
      active += 1;
      maxActive = Math.max(maxActive, active);
      const done = () => { active -= 1; };
      let result;
      try {
        result = run ? run(request, calls.run.length, calls) : reply(request, { outcome: 'silent', text: '' });
      } catch (error) {
        done();
        throw error;
      }
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        return Promise.resolve(result).finally(done);
      }
      done();
      return Promise.resolve(result);
    },
  };
  return { runtime, calls, stats: () => ({ active, maxActive }) };
}

function portOf({ verify, issue, timeoutMs = 500, ac } = {}) {
  const controller = ac ?? new AbortController();
  const calls = { verify: 0, issue: 0 };
  const port = {
    verify: async () => {
      calls.verify += 1;
      return verify ? await verify(calls.verify, controller) : true;
    },
    issue: () => {
      calls.issue += 1;
      return issue ? issue(calls.issue) : `K-${calls.issue}`;
    },
    signal: controller.signal,
    timeoutMs,
  };
  return { port, ac: controller, calls };
}

// ---------------------------------------------------------------------------
// nextRequests：独立请求与分人转送
// ---------------------------------------------------------------------------

test('nextRequests：三人三视角各自成包，lives 顺序无关，半听只给半句且不认源', () => {
  const scene = exchangeOf({
    people: ['P01', 'P02', 'P03'],
    reach: [reach('P01', 'P02', true, 'clear'), reach('P01', 'P03', false, 'partial')],
    candidates: [
      { candidateId: 'C1', actor: 'P01', outcome: 'speak', text: 'TURN01 END', privateNote: 'NEVER_SEND' },
      { candidateId: 'C2', actor: 'P02', outcome: 'act', text: 'NOT_SELECTED' },
    ],
    chosen: ['C1'],
    deliveries: [
      { fromCandidateId: 'C1', toHolder: 'P02', fragment: 'TURN01 END', basis: 'BACKSTAGE_ONLY', channel: 'heard', recognizedFrom: 'P01' },
      { fromCandidateId: 'C1', toHolder: 'P03', fragment: 'TURN01', basis: 'BACKSTAGE_ONLY', channel: 'half_heard' },
    ],
  });
  const lives = [
    lifeOf('P02', [entry('P02-F', 'feeling', 'OWN_P02')]),
    lifeOf('P03', [entry('P03-F', 'feeling', 'OWN_P03')]),
    lifeOf('P01', [entry('P01-F', 'feeling', 'OWN_P01'), entry('P01-T', 'told', 'PUBLIC_FRAGMENT')]),
  ];
  const rows = ok(nextRequests(scene, lives));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.actor), ['P01', 'P02', 'P03']);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ['actor', 'packet', 'prompt']);
    assert.equal(row.prompt, actorPrompt(row.packet));
    assert.equal(row.packet.actor, row.actor);
    assert.equal(row.packet.situation.location, PLACE);
    assert.ok(row.prompt.includes(`OWN_${row.actor}`));
    assert.doesNotMatch(row.prompt, /BACKSTAGE_ONLY|READER_ONLY|NEVER_SEND|NOT_SELECTED|NOT_YET|RESERVED_ONLY/);
    assert.equal(json(row.packet).includes('BACKSTAGE_ONLY'), false, 'basis 只作后台依据');
    assert.equal(json(row.packet).includes('sourceId'), false);
  }
  const p01 = promptOf(rows, 'P01');
  const p02 = promptOf(rows, 'P02');
  const p03 = promptOf(rows, 'P03');
  assert.ok(p01.includes('PUBLIC_FRAGMENT'));
  assert.ok(p02.includes('TURN01 END'));
  assert.ok(p03.includes('TURN01'));
  assert.doesNotMatch(p03, /TURN01 END|PUBLIC_FRAGMENT|OWN_P01|OWN_P02/);
  assert.deepEqual(packetOf(rows, 'P02').perceived, [{ channel: 'heard', fragment: 'TURN01 END', recognizedFrom: 'P01' }]);
  assert.deepEqual(packetOf(rows, 'P03').perceived, [{ channel: 'half_heard', fragment: 'TURN01' }]);
  assert.equal(Object.hasOwn(packetOf(rows, 'P03').perceived[0], 'recognizedFrom'), false);
  assert.deepEqual(packetOf(rows, 'P01').ownOutward.items, [{ kind: 'said', text: 'TURN01 END' }]);

  // lives 顺序无关；同输入重复调用结果一致。
  const reversed = ok(nextRequests(scene, [...lives].reverse()));
  assert.deepEqual(reversed, rows);
  assert.deepEqual(ok(nextRequests(scene, lives)), rows);

  // 半听不得把整句发出去。
  const bad = JSON.parse(JSON.stringify(scene));
  bad.deliveries[1].fragment = 'TURN01 END';
  failed(nextRequests(bad, lives));
});

test('Life 映射：witness/told/belief/private 入知识渠道；feeling/plan 只作最近三项早先近况，原 Life 不变', () => {
  const entries = [
    entry('E-W', 'witness', 'WITNESS_TEXT', 1),
    entry('E-T', 'told', 'TOLD_TEXT', 2),
    entry('E-B', 'belief', 'BELIEF_TEXT', 3),
    entry('E-P', 'private', 'PRIVATE_TEXT', 4),
    entry('E-F1', 'feeling', 'OLD_FEEL_1', 5),
    entry('E-G1', 'plan', 'OLD_PLAN_1', 6),
    entry('E-F2', 'feeling', 'RECENT_FEEL_2', 7),
    entry('E-G2', 'plan', 'RECENT_PLAN_2', 8),
    entry('E-F3', 'feeling', 'RECENT_FEEL_3', 9),
  ];
  const lifeA = lifeOf('A', entries);
  const snapshot = JSON.parse(JSON.stringify(lifeA));
  const scene = exchangeOf({ people: ['A', 'B', 'C'] });
  const rows = ok(nextRequests(scene, [lifeA, lifeOf('B'), lifeOf('C')]));
  const a = packetOf(rows, 'A');
  assert.deepEqual(a.memories.map(item => [item.text, item.channel]), [
    ['WITNESS_TEXT', 'witnessed'],
    ['TOLD_TEXT', 'told'],
    ['BELIEF_TEXT', 'guessed'],
    ['PRIVATE_TEXT', 'unknown'],
  ]);
  for (const memory of a.memories) {
    assert.equal(memory.belief, 'unknown');
    assert.equal(memory.memory, 'remembers');
  }
  assert.equal(a.situation.atCut?.items.length, 3);
  assert.ok(a.situation.atCut.items[0].includes('RECENT_FEEL_2'));
  assert.ok(a.situation.atCut.items[1].includes('RECENT_PLAN_2'));
  assert.ok(a.situation.atCut.items[2].includes('RECENT_FEEL_3'));
  assert.equal(json(a).includes('OLD_FEEL_1'), false);
  assert.equal(json(a).includes('OLD_PLAN_1'), false);
  assert.equal(a.memories.some(memory => memory.text.includes('RECENT_')), false, '早先近况不是知识条目');
  assert.match(a.situation.atCut.note, /上一处交接/);
  assert.equal(a.memories[0].text, 'WITNESS_TEXT');
  assert.deepEqual(lifeA, snapshot, '不得改写传入 Life');
  assert.equal(lifeA.entries.length, 9, '旧条目仍在原 Life 中');

  // 同文条目保留各自来源，不合并。
  const dupRows = ok(nextRequests(scene, [
    lifeOf('A', [entry('D1', 'told', 'SAME_TEXT', 1), entry('D2', 'belief', 'SAME_TEXT', 2)]),
    lifeOf('B'), lifeOf('C'),
  ]));
  assert.deepEqual(packetOf(dupRows, 'A').memories.map(item => [item.text, item.channel]), [
    ['SAME_TEXT', 'told'], ['SAME_TEXT', 'guessed'],
  ]);

  // 不足三项时不补足。
  const shortRows = ok(nextRequests(scene, [
    lifeOf('A', [entry('F1', 'feeling', 'ONE', 1), entry('G1', 'plan', 'TWO', 2)]),
    lifeOf('B'), lifeOf('C'),
  ]));
  assert.equal(packetOf(shortRows, 'A').situation.atCut.items.length, 2);

  // 超长近况仍能把原文放进 160 单元上限内（截断带省略号），不会整项消失。
  const longText = `LONG_${'x'.repeat(300)}`;
  const longRows = ok(nextRequests(scene, [lifeOf('A', [entry('L1', 'feeling', longText, 1)]), lifeOf('B'), lifeOf('C')]));
  const cut = packetOf(longRows, 'A').situation.atCut;
  assert.equal(cut.items.length, 1);
  assert.ok(cut.items[0].startsWith('LONG_'));
  assert.ok(cut.items[0].length <= 160);
});

test('present：只取 from→本人 sight 为真者，按 people 顺序，不含本人；缺行默认不可见', () => {
  const scene = exchangeOf({
    people: ['A', 'B', 'C', 'D'],
    reach: [
      reach('B', 'A', true, 'none'), reach('C', 'A', true, 'none'),
      reach('D', 'A', false, 'clear'), reach('B', 'C', true, 'clear'),
    ],
  });
  const people = ['A', 'B', 'C', 'D'];
  const rows = ok(nextRequests(scene, people.map(person => lifeOf(person))));
  assert.deepEqual(packetOf(rows, 'A').situation.present, ['B', 'C'], '按 people 顺序，且只取 sight=true');
  assert.deepEqual(packetOf(rows, 'B').situation.present, []);
  assert.deepEqual(packetOf(rows, 'C').situation.present, ['B']);
  assert.deepEqual(packetOf(rows, 'D').situation.present, []);
  assert.equal(packetOf(rows, 'A').situation.present.includes('D'), false, 'D→A 有 clear 但没 sight，不在 present');
  assert.equal(packetOf(rows, 'A').situation.present.includes('A'), false);
  for (const row of rows) {
    assert.deepEqual(row.packet.perceived, [], '在场不等于给了话');
    assert.equal(Object.hasOwn(row.packet.situation, 'doing'), false, 'doing 不设');
    for (const prior of ['priorHeard', 'priorSaid', 'priorScene', 'priorActions']) {
      assert.equal(Object.hasOwn(row.packet, prior), false, prior);
    }
  }
});

test('ownOutward：只收本人已选 speak/act；未选/propose/silent 不进；同刻动作拆开，未投也算', () => {
  const scene = exchangeOf({
    people: ['A', 'B'],
    reach: [reach('A', 'B', true, 'clear')],
    candidates: [
      { candidateId: 'c1', actor: 'A', outcome: 'speak', text: 'SAY_A', actionText: 'WAVE_A', privateNote: 'SECRET_NOTE' },
      { candidateId: 'c2', actor: 'A', outcome: 'act', text: 'ACT_A' },
      { candidateId: 'c3', actor: 'A', outcome: 'speak', text: 'UNCHOSEN_A' },
      { candidateId: 'c4', actor: 'A', outcome: 'propose', text: 'PROPOSE_A' },
      { candidateId: 'c5', actor: 'A', outcome: 'silent', text: '' },
      { candidateId: 'c6', actor: 'B', outcome: 'speak', text: 'SAY_B' },
      { candidateId: 'c7', actor: 'A', outcome: 'speak', text: 'SAY_A2', actionText: '' },
    ],
    chosen: ['c7', 'c2', 'c1', 'c4', 'c5', 'c6'],
    deliveries: [],
  });
  const rows = ok(nextRequests(scene, [lifeOf('A'), lifeOf('B')]));
  assert.deepEqual(packetOf(rows, 'A').ownOutward.items, [
    { kind: 'said', text: 'SAY_A2' },
    { kind: 'did', text: 'ACT_A' },
    { kind: 'said', text: 'SAY_A' },
    { kind: 'did', text: 'WAVE_A' },
  ]);
  assert.deepEqual(packetOf(rows, 'B').ownOutward.items, [{ kind: 'said', text: 'SAY_B' }]);
  for (const row of rows) {
    assert.equal(json(row.packet).includes('PROPOSE_A'), false);
    assert.equal(json(row.packet).includes('UNCHOSEN_A'), false);
    assert.equal(json(row.packet).includes('SECRET_NOTE'), false);
    assert.equal(row.prompt.includes('SECRET_NOTE'), false);
    assert.equal(row.prompt.includes('UNCHOSEN_A'), false);
  }
  assert.equal(promptOf(rows, 'A').includes('SAY_B'), false);
  assert.equal(promptOf(rows, 'B').includes('SAY_A'), false);

  // 首拍全空：没有任何 ownOutward / perceived。
  const first = ok(nextRequests(exchangeOf({ people: ['A', 'B'] }), [lifeOf('A'), lifeOf('B')]));
  for (const row of first) {
    assert.equal(Object.hasOwn(row.packet, 'ownOutward'), false);
    assert.deepEqual(row.packet.perceived, []);
  }
});

test('转送频道：heard 要 clear 且整句；half_heard 要 partial/clear 且真连续短片段；saw 只认对应动作', () => {
  function routeScene() {
    return exchangeOf({
      people: ['A', 'B', 'C'],
      reach: [reach('A', 'B', true, 'partial'), reach('A', 'C', false, 'clear')],
      candidates: [
        { candidateId: 'sp', actor: 'A', outcome: 'speak', text: 'FULL LINE', actionText: 'WAVE HAND' },
        { candidateId: 'plain', actor: 'A', outcome: 'speak', text: 'PLAIN WORDS' },
        { candidateId: 'act', actor: 'A', outcome: 'act', text: 'JUMP NOW' },
      ],
      chosen: ['sp', 'plain', 'act'],
      deliveries: [],
    });
  }
  const lives = [lifeOf('A'), lifeOf('B'), lifeOf('C')];
  function withDelivery(delivery) {
    const scene = routeScene();
    scene.deliveries = [delivery];
    return scene;
  }

  // 基准合法：clear 听全句；默认频道 act→saw、speak→heard。
  const heard = ok(nextRequests(withDelivery({
    fromCandidateId: 'plain', toHolder: 'C', fragment: 'PLAIN WORDS', basis: '听清整句',
  }), lives));
  assert.deepEqual(packetOf(heard, 'C').perceived, [{ channel: 'heard', fragment: 'PLAIN WORDS' }]);

  const defaults = routeScene();
  defaults.deliveries = [
    { fromCandidateId: 'act', toHolder: 'B', fragment: 'JUMP NOW', basis: '看见动作' },
    { fromCandidateId: 'plain', toHolder: 'C', fragment: 'PLAIN WORDS', basis: '听清整句' },
  ];
  const defRows = ok(nextRequests(defaults, lives));
  assert.equal(packetOf(defRows, 'B').perceived[0].channel, 'saw');
  assert.equal(packetOf(defRows, 'C').perceived[0].channel, 'heard');

  const bad = [
    ['heard 遇 partial', { fromCandidateId: 'plain', toHolder: 'B', fragment: 'PLAIN WORDS', basis: 'b', channel: 'heard' }],
    ['heard 非整句', { fromCandidateId: 'plain', toHolder: 'C', fragment: 'PLAIN', basis: 'b', channel: 'heard' }],
    ['heard 多一空格', { fromCandidateId: 'plain', toHolder: 'C', fragment: 'PLAIN WORDS ', basis: 'b', channel: 'heard' }],
    ['heard 用在 act', { fromCandidateId: 'act', toHolder: 'C', fragment: 'JUMP NOW', basis: 'b', channel: 'heard' }],
    ['half_heard 整句（partial）', { fromCandidateId: 'plain', toHolder: 'B', fragment: 'PLAIN WORDS', basis: 'b', channel: 'half_heard' }],
    ['half_heard 整句（clear 也不行）', { fromCandidateId: 'plain', toHolder: 'C', fragment: 'PLAIN WORDS', basis: 'b', channel: 'half_heard' }],
    ['half_heard 空', { fromCandidateId: 'plain', toHolder: 'B', fragment: '', basis: 'b', channel: 'half_heard' }],
    ['half_heard 空白', { fromCandidateId: 'plain', toHolder: 'B', fragment: '   ', basis: 'b', channel: 'half_heard' }],
    ['half_heard 不连续', { fromCandidateId: 'plain', toHolder: 'B', fragment: 'PLAINWORDS', basis: 'b', channel: 'half_heard' }],
    ['half_heard 重排', { fromCandidateId: 'plain', toHolder: 'B', fragment: 'WORDS PLAIN', basis: 'b', channel: 'half_heard' }],
    ['half_heard 多字', { fromCandidateId: 'plain', toHolder: 'B', fragment: 'PLAIN WORDS!', basis: 'b', channel: 'half_heard' }],
    ['half_heard 用在 act', { fromCandidateId: 'act', toHolder: 'B', fragment: 'JUMP', basis: 'b', channel: 'half_heard' }],
    ['half_heard 在 none/缺行', { fromCandidateId: 'plain', toHolder: 'A', fragment: 'PLAIN', basis: 'b', channel: 'half_heard' }],
    ['saw 无动作的 speak', { fromCandidateId: 'plain', toHolder: 'B', fragment: 'PLAIN WORDS', basis: 'b', channel: 'saw' }],
    ['saw 看不到', { fromCandidateId: 'act', toHolder: 'C', fragment: 'JUMP NOW', basis: 'b', channel: 'saw' }],
    ['saw 片段不是动作子串', { fromCandidateId: 'act', toHolder: 'B', fragment: 'JUMP UP', basis: 'b', channel: 'saw' }],
    ['复合候选缺显式频道', { fromCandidateId: 'sp', toHolder: 'B', fragment: 'FULL LINE', basis: 'b' }],
    ['复合 speak 的 saw 用了台词', { fromCandidateId: 'sp', toHolder: 'B', fragment: 'FULL LINE', basis: 'b', channel: 'saw' }],
    ['复合 speak 的 heard 用了动作', { fromCandidateId: 'sp', toHolder: 'C', fragment: 'WAVE HAND', basis: 'b', channel: 'heard' }],
  ];
  for (const [name, delivery] of bad) {
    const result = nextRequests(withDelivery(delivery), lives);
    assert.equal(result.ok, false, name);
    if (!result.ok) assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], name);
  }

  // 合法半句：partial 或 clear 下的非空真连续子串。
  const half = ok(nextRequests(withDelivery({
    fromCandidateId: 'plain', toHolder: 'B', fragment: 'PLAIN', basis: '只听半句', channel: 'half_heard',
  }), lives));
  assert.deepEqual(packetOf(half, 'B').perceived, [{ channel: 'half_heard', fragment: 'PLAIN' }]);
  const halfClear = ok(nextRequests(withDelivery({
    fromCandidateId: 'plain', toHolder: 'C', fragment: 'WORDS', basis: '只听半句', channel: 'half_heard',
  }), lives));
  assert.equal(halfClear.length, 3);

  // 复合候选：显式 heard 用台词、saw 用同刻动作；动作整段也可给。
  const compound = routeScene();
  compound.deliveries = [
    { fromCandidateId: 'sp', toHolder: 'C', fragment: 'FULL LINE', basis: '听清', channel: 'heard' },
    { fromCandidateId: 'sp', toHolder: 'B', fragment: 'WAVE', basis: '看见', channel: 'saw' },
  ];
  const compRows = ok(nextRequests(compound, lives));
  assert.deepEqual(packetOf(compRows, 'C').perceived, [{ channel: 'heard', fragment: 'FULL LINE' }]);
  assert.deepEqual(packetOf(compRows, 'B').perceived, [{ channel: 'saw', fragment: 'WAVE' }]);
  assert.equal(ok(nextRequests(withDelivery({
    fromCandidateId: 'act', toHolder: 'B', fragment: 'JUMP NOW', basis: '看见', channel: 'saw',
  }), lives)).length, 3);
});

test('recognizedFrom：只有显式且与实际来源匹配才带名；未显式不补名；半听/伪造/接收者本人拒绝', () => {
  function base() {
    return exchangeOf({
      people: ['A', 'B', 'C'],
      reach: [reach('A', 'B', true, 'clear'), reach('A', 'C', false, 'partial')],
      candidates: [
        { candidateId: 's1', actor: 'A', outcome: 'speak', text: 'SPEAK ONE', actionText: 'ACT ONE' },
        { candidateId: 'a1', actor: 'A', outcome: 'act', text: 'DO ONE' },
      ],
      chosen: ['s1', 'a1'],
      deliveries: [],
    });
  }
  function withDelivery(delivery) {
    const scene = base();
    scene.deliveries = [delivery];
    return scene;
  }
  const lives = [lifeOf('A'), lifeOf('B'), lifeOf('C')];

  // 未显式：heard/saw 都不补名。
  const heardNoName = ok(nextRequests(withDelivery({
    fromCandidateId: 's1', toHolder: 'B', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard',
  }), lives));
  assert.deepEqual(packetOf(heardNoName, 'B').perceived, [{ channel: 'heard', fragment: 'SPEAK ONE' }]);
  assert.equal(Object.hasOwn(packetOf(heardNoName, 'B').perceived[0], 'recognizedFrom'), false);
  const sawNoName = ok(nextRequests(withDelivery({
    fromCandidateId: 's1', toHolder: 'B', fragment: 'ACT ONE', basis: 'b', channel: 'saw',
  }), lives));
  assert.deepEqual(packetOf(sawNoName, 'B').perceived, [{ channel: 'saw', fragment: 'ACT ONE' }]);

  // 显式且匹配：真正带名。
  const heardNamed = ok(nextRequests(withDelivery({
    fromCandidateId: 's1', toHolder: 'B', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard', recognizedFrom: 'A',
  }), lives));
  assert.deepEqual(packetOf(heardNamed, 'B').perceived, [
    { channel: 'heard', fragment: 'SPEAK ONE', recognizedFrom: 'A' },
  ]);
  const sawNamed = ok(nextRequests(withDelivery({
    fromCandidateId: 's1', toHolder: 'B', fragment: 'ACT ONE', basis: 'b', channel: 'saw', recognizedFrom: 'A',
  }), lives));
  assert.deepEqual(packetOf(sawNamed, 'B').perceived, [
    { channel: 'saw', fragment: 'ACT ONE', recognizedFrom: 'A' },
  ]);
  const actNamed = ok(nextRequests(withDelivery({
    fromCandidateId: 'a1', toHolder: 'B', fragment: 'DO ONE', basis: 'b', channel: 'saw', recognizedFrom: 'A',
  }), lives));
  assert.deepEqual(packetOf(actNamed, 'B').perceived, [
    { channel: 'saw', fragment: 'DO ONE', recognizedFrom: 'A' },
  ]);

  // 半听匿名：片段合法也不许带名。
  assert.equal(nextRequests(withDelivery({
    fromCandidateId: 's1', toHolder: 'C', fragment: 'SPEAK', basis: 'b', channel: 'half_heard', recognizedFrom: 'A',
  }), lives).ok, false);
  const halfPlain = ok(nextRequests(withDelivery({
    fromCandidateId: 's1', toHolder: 'C', fragment: 'SPEAK', basis: 'b', channel: 'half_heard',
  }), lives));
  assert.deepEqual(packetOf(halfPlain, 'C').perceived, [{ channel: 'half_heard', fragment: 'SPEAK' }]);

  const bad = [
    ['伪造他人', { fromCandidateId: 's1', toHolder: 'B', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard', recognizedFrom: 'C' }],
    ['来源不是候选实际演员', { fromCandidateId: 'a1', toHolder: 'B', fragment: 'DO ONE', basis: 'b', channel: 'saw', recognizedFrom: 'B' }],
    ['投给本人且认源', { fromCandidateId: 's1', toHolder: 'A', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard', recognizedFrom: 'A' }],
    ['空名', { fromCandidateId: 's1', toHolder: 'B', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard', recognizedFrom: '' }],
    ['未去空格', { fromCandidateId: 's1', toHolder: 'B', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard', recognizedFrom: ' A' }],
    ['非字符串', { fromCandidateId: 's1', toHolder: 'B', fragment: 'SPEAK ONE', basis: 'b', channel: 'heard', recognizedFrom: 7 }],
    ['saw 认错人', { fromCandidateId: 's1', toHolder: 'B', fragment: 'ACT ONE', basis: 'b', channel: 'saw', recognizedFrom: 'C' }],
  ];
  for (const [name, delivery] of bad) {
    const result = nextRequests(withDelivery(delivery), lives);
    assert.equal(result.ok, false, name);
    if (!result.ok) assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], name);
  }
});

test('转送来源：只认已选 speak/act；silent/propose/未选/未知候选/错接收者/重复/越权渠道拒绝', () => {
  function base() {
    return exchangeOf({
      people: ['A', 'B', 'C'],
      reach: [reach('A', 'B', true, 'clear'), reach('A', 'C', false, 'partial')],
      candidates: [
        { candidateId: 's', actor: 'A', outcome: 'speak', text: 'LINE ONE', actionText: 'NOD' },
        { candidateId: 'p', actor: 'A', outcome: 'propose', text: 'PLAN ONE' },
        { candidateId: 'z', actor: 'A', outcome: 'silent', text: '' },
        { candidateId: 'u', actor: 'A', outcome: 'speak', text: 'HIDDEN LINE' },
        { candidateId: 'a', actor: 'A', outcome: 'act', text: 'DO THING' },
      ],
      chosen: ['s', 'p', 'z', 'a'],
      deliveries: [],
    });
  }
  const lives = [lifeOf('A'), lifeOf('B'), lifeOf('C')];
  function check(name, deliveries, expectOk = false) {
    const scene = base();
    scene.deliveries = deliveries;
    const result = nextRequests(scene, lives);
    assert.equal(result.ok, expectOk, `${name}: ${JSON.stringify(result)}`);
    if (!result.ok) assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], name);
    return result;
  }
  const good = { fromCandidateId: 's', toHolder: 'B', fragment: 'LINE ONE', basis: '听清', channel: 'heard' };
  check('基准合法', [good], true);
  check('propose 不可转送', [{ ...good, fromCandidateId: 'p' }]);
  check('silent 不可转送', [{ ...good, fromCandidateId: 'z', fragment: 'LINE' }]);
  check('未选候选不可转送', [{ ...good, fromCandidateId: 'u', fragment: 'HIDDEN LINE' }]);
  check('未知候选', [{ ...good, fromCandidateId: 'missing' }]);
  check('接收者不在场', [{ ...good, toHolder: 'D' }]);
  check('未知频道', [{ ...good, channel: 'whisper' }]);
  check('told 不允许', [{ ...good, channel: 'told' }]);
  check('inferred 不允许', [{ ...good, channel: 'inferred' }]);
  check('重复投递同路', [good, { ...good }]);
  check('复合 heard+half_heard 同路重复', [
    { fromCandidateId: 's', toHolder: 'B', fragment: 'LINE ONE', basis: 'b', channel: 'heard' },
    { fromCandidateId: 's', toHolder: 'B', fragment: 'LINE', basis: 'b', channel: 'half_heard' },
  ]);
  check('重复动作', [
    { fromCandidateId: 's', toHolder: 'B', fragment: 'NOD', basis: 'b', channel: 'saw' },
    { fromCandidateId: 's', toHolder: 'B', fragment: 'NOD', basis: 'b', channel: 'saw' },
  ]);
  check('fragment 空', [{ ...good, fragment: '' }]);
  check('fragment 空白', [{ ...good, fragment: '   ' }]);
  check('fragment 过长', [{ ...good, fragment: 'L'.repeat(601) }]);
  check('fragment 带控制字符', [{ ...good, fragment: 'LINE\u0007ONE' }]);
  check('basis 空', [{ ...good, basis: '' }]);
  check('basis 过长', [{ ...good, basis: 'B'.repeat(401) }]);
  check('basis 带控制字符', [{ ...good, basis: '听\u0007见' }]);
  check('fromCandidateId 非字符串', [{ ...good, fromCandidateId: 7 }]);
  check('未知字段', [{ ...good, extra: 'X' }]);

  // 复合候选：显式 heard 与 saw 可同时给同一人（路由不同）；感知顺序按 deliveries 输入。
  const both = base();
  both.deliveries = [
    { fromCandidateId: 's', toHolder: 'B', fragment: 'NOD', basis: '看见动作', channel: 'saw' },
    { fromCandidateId: 's', toHolder: 'B', fragment: 'LINE ONE', basis: '听清整句', channel: 'heard' },
  ];
  const rows = ok(nextRequests(both, lives));
  assert.deepEqual(packetOf(rows, 'B').perceived.map(item => item.channel), ['saw', 'heard']);
  for (const row of rows) {
    assert.equal(json(row.packet).includes('PLAN ONE'), false);
    assert.equal(json(row.packet).includes('HIDDEN LINE'), false);
  }
});

test('nextRequests 形状与范围：edition/through/place/people/reach/candidates/chosen 的坏输入一律拒绝', () => {
  const lives = () => [lifeOf('A'), lifeOf('B'), lifeOf('C')];
  function rejects(name, mutate, code) {
    const scene = exchangeOf();
    mutate(scene);
    const result = nextRequests(scene, lives());
    assert.equal(result.ok, false, `${name} 应被拒绝`);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], name);
    if (code !== undefined) assert.equal(result.code, code, name);
  }
  assert.equal(ok(nextRequests(exchangeOf(), lives())).length, 3, '空 candidates/chosen/deliveries 是合法首拍');
  assert.equal(nextRequests(null, lives()).ok, false);
  assert.equal(nextRequests([], lives()).ok, false);

  for (const [name, mutate] of [
    ['缺 workspace', scene => { delete scene.edition.workspace; }],
    ['edition 空串', scene => { scene.edition.book = ''; }],
    ['edition 首尾空白', scene => { scene.edition.line = 'L '; }],
    ['edition 非字符串', scene => { scene.edition.version = 2; }],
    ['edition 控制字符', scene => { scene.edition.anchors = 'A\u0007'; }],
  ]) rejects(name, mutate, 'invalid');
  rejects('through 负数', scene => { scene.through = -1; }, 'invalid');
  rejects('through 小数', scene => { scene.through = 1.5; }, 'invalid');
  rejects('through 非安全整数', scene => { scene.through = Number.MAX_SAFE_INTEGER + 1; }, 'invalid');
  rejects('through 字符串', scene => { scene.through = '100'; }, 'invalid');
  rejects('place 空', scene => { scene.place = ''; }, 'invalid');
  rejects('place 前后空白', scene => { scene.place = ' Z'; }, 'invalid');
  rejects('people 空', scene => { scene.people = []; }, 'invalid');
  rejects('people 重复', scene => { scene.people = ['A', 'A', 'B']; }, 'invalid');
  rejects('people 非字符串', scene => { scene.people = ['A', 2, 'B']; }, 'invalid');
  rejects('people 9 人', scene => {
    scene.people = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
  }, 'limit');

  rejects('reach 重方向', scene => {
    scene.reach = [reach('A', 'B', true, 'clear'), reach('A', 'B', false, 'none')];
  }, 'invalid');
  rejects('reach 自指', scene => { scene.reach = [reach('A', 'A', true, 'clear')]; }, 'invalid');
  rejects('reach 未知人', scene => { scene.reach = [reach('A', 'X', true, 'clear')]; }, 'scope');
  rejects('reach sight 非布尔', scene => {
    scene.reach = [{ from: 'A', to: 'B', sight: 'yes', hearing: 'clear' }];
  }, 'invalid');
  rejects('reach hearing 非法', scene => {
    scene.reach = [{ from: 'A', to: 'B', sight: true, hearing: 'loud' }];
  }, 'invalid');
  rejects('reach 缺字段', scene => {
    scene.reach = [{ from: 'A', to: 'B', sight: true }];
  }, 'invalid');
  rejects('reach 多字段', scene => {
    scene.reach = [{ from: 'A', to: 'B', sight: true, hearing: 'clear', extra: 1 }];
  }, 'invalid');
  rejects('reach 57 行', scene => {
    scene.people = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    scene.reach = Array.from({ length: 57 }, () => reach('A', 'B', true, 'clear'));
  }, 'limit');

  rejects('candidateId 重复', scene => {
    scene.candidates = [
      { candidateId: 'x', actor: 'A', outcome: 'speak', text: 'T' },
      { candidateId: 'x', actor: 'B', outcome: 'speak', text: 'U' },
    ];
  }, 'invalid');
  rejects('candidate actor 不在场', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'Z', outcome: 'speak', text: 'T' }];
  }, 'scope');
  rejects('outcome 非法', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'shout', text: 'T' }];
  }, 'invalid');
  rejects('speak 空文本', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: '' }];
  }, 'invalid');
  rejects('speak 文本纯空白', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: '  ' }];
  }, 'invalid');
  rejects('speak 文本超长', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: 't'.repeat(601) }];
  }, 'invalid');
  rejects('silent 带台词', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'silent', text: 'quiet' }];
  }, 'invalid');
  rejects('act 带 actionText', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'act', text: 'T', actionText: 'DO' }];
  }, 'invalid');
  rejects('actionText 非字符串', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: 'T', actionText: 2 }];
  }, 'invalid');
  rejects('privateNote 超长', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: 'T', privateNote: 'n'.repeat(401) }];
  }, 'invalid');
  rejects('privateNote 非字符串', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: 'T', privateNote: [] }];
  }, 'invalid');
  rejects('候选带未知字段', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: 'T', secret: 'S' }];
  }, 'invalid');
  rejects('chosen 重复', scene => {
    scene.candidates = [{ candidateId: 'x', actor: 'A', outcome: 'speak', text: 'T' }];
    scene.chosen = ['x', 'x'];
  }, 'invalid');
  rejects('chosen 未知 id', scene => { scene.chosen = ['nope']; }, 'invalid');
  rejects('chosen 非数组', scene => { scene.chosen = 'x'; }, 'invalid');
  rejects('candidates 非数组', scene => { scene.candidates = {}; }, 'invalid');
  rejects('deliveries 非数组', scene => { scene.deliveries = {}; }, 'invalid');
  rejects('reach 缺失', scene => { delete scene.reach; }, 'invalid');
  rejects('candidates 缺失', scene => { delete scene.candidates; }, 'invalid');
  rejects('deliveries 缺失', scene => { delete scene.deliveries; }, 'invalid');

  // 合法边界：8 人；silent 候选可被选（只是不可转送）。
  const eight = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  assert.equal(ok(nextRequests(exchangeOf({ people: eight }), eight.map(person => lifeOf(person)))).length, 8);
  const silentScene = exchangeOf({
    candidates: [{ candidateId: 'x', actor: 'A', outcome: 'silent', text: '' }],
    chosen: ['x'],
  });
  assert.equal(ok(nextRequests(silentScene, lives())).length, 3);
});

test('lives 范围：版/截止/地点/人/数量一一对应；顺序无关；未来条目拒绝；私有材料不串人', () => {
  const scene = exchangeOf({
    people: ['A', 'B', 'C'],
    reach: [reach('A', 'B', true, 'clear')],
    candidates: [{ candidateId: 'c', actor: 'A', outcome: 'speak', text: 'OPEN LINE' }],
    chosen: ['c'],
    deliveries: [{ fromCandidateId: 'c', toHolder: 'B', fragment: 'OPEN LINE', basis: 'b', channel: 'heard', recognizedFrom: 'A' }],
  });
  const a = lifeOf('A', [entry('a-private', 'private', 'A_PRIVATE')]);
  const b = lifeOf('B', [entry('b-feel', 'feeling', 'B_FEEL')]);
  const c = lifeOf('C');
  const rows = ok(nextRequests(scene, [c, a, b]));
  assert.deepEqual(rows.map(row => row.actor), ['A', 'B', 'C']);
  assert.ok(promptOf(rows, 'A').includes('A_PRIVATE'));
  assert.equal(promptOf(rows, 'B').includes('A_PRIVATE'), false);
  assert.equal(promptOf(rows, 'C').includes('A_PRIVATE'), false);
  assert.ok(promptOf(rows, 'B').includes('B_FEEL'));
  assert.equal(promptOf(rows, 'A').includes('B_FEEL'), false);
  assert.equal(promptOf(rows, 'C').includes('B_FEEL'), false);

  const snapshot = JSON.parse(JSON.stringify([c, a, b]));
  ok(nextRequests(scene, [c, a, b]));
  assert.deepEqual([c, a, b], snapshot, '传入 lives 不得被改写');

  function rejects(name, lives, code) {
    const result = nextRequests(scene, lives);
    assert.equal(result.ok, false, name);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], name);
    if (code !== undefined) assert.equal(result.code, code, name);
  }
  rejects('版 version 不同', [a, { ...b, edition: { ...EDITION, version: 'VER-2' } }, c], 'scope');
  rejects('版 world 不同', [a, { ...b, edition: { ...EDITION, world: 'WORLD-2' } }, c], 'scope');
  rejects('through 不同', [a, { ...b, through: THROUGH + 1 }, c], 'scope');
  rejects('place 不同', [a, { ...b, place: 'PLACE-OTHER' }, c], 'scope');
  rejects('place null', [a, { ...b, place: null }, c], 'scope');
  rejects('缺少一人', [a, b], 'scope');
  rejects('多一条别的 life', [a, b, c, lifeOf('D')], 'scope');
  rejects('重复同一人', [a, a, c], 'scope');
  rejects('life holder 不在 people', [a, b, lifeOf('D')], 'scope');
  rejects('lives 非数组', null, 'invalid');
  rejects('life 非对象', [a, b, 7], 'invalid');
  rejects('life edition 不完整', [a, { ...b, edition: { ...EDITION, book: undefined } }, c], 'invalid');
  rejects('entries 非数组', [a, { ...b, entries: {} }, c], 'invalid');
  rejects('entry kind 非法', [a, { ...b, entries: [{ id: 'x', at: 1, kind: 'dream', text: 'X' }] }, c], 'invalid');
  rejects('entry at 负数', [a, { ...b, entries: [{ id: 'x', at: -1, kind: 'feeling', text: 'X' }] }, c], 'invalid');
  rejects('entry 未来', [a, { ...b, entries: [{ id: 'x', at: THROUGH + 1, kind: 'plan', text: 'FUTURE_PLAN' }] }, c], 'scope');
  rejects('entry 空 text', [a, { ...b, entries: [{ id: 'x', at: 1, kind: 'feeling', text: ' ' }] }, c], 'invalid');
  rejects('entry text 超 2000', [a, {
    ...b, entries: [{ id: 'x', at: 1, kind: 'witness', text: 'w'.repeat(2001) }],
  }, c], 'invalid');
});

test('两拍：首拍全空；显式选择与转送后，下一拍只带各自那份（话与动作分开）', () => {
  const reachRows = [reach('A', 'B', true, 'clear'), reach('A', 'C', false, 'partial'), reach('B', 'A', true, 'none')];
  const first = exchangeOf({ people: ['A', 'B', 'C'], reach: reachRows });
  const lives = [
    lifeOf('A', [entry('a-f', 'feeling', 'A_MOOD')]),
    lifeOf('B', [entry('b-f', 'feeling', 'B_MOOD')]),
    lifeOf('C', [entry('c-f', 'feeling', 'C_MOOD')]),
  ];
  const before = ok(nextRequests(first, lives));
  for (const row of before) {
    assert.equal(Object.hasOwn(row.packet, 'ownOutward'), false);
    assert.deepEqual(row.packet.perceived, []);
  }
  const candidates = [
    { candidateId: 'n1', actor: 'A', outcome: 'speak', text: 'ASK_ONE', actionText: 'KNOCK', privateNote: 'A_HIDDEN_NOTE' },
    { candidateId: 'n2', actor: 'B', outcome: 'act', text: 'STEP_BACK' },
    { candidateId: 'n3', actor: 'C', outcome: 'speak', text: 'NEVER_CHOSEN' },
  ];
  const second = exchangeOf({
    people: ['A', 'B', 'C'], reach: reachRows, candidates, chosen: ['n1', 'n2'],
    deliveries: [
      { fromCandidateId: 'n1', toHolder: 'B', fragment: 'ASK_ONE', basis: 'BACKSTAGE', channel: 'heard', recognizedFrom: 'A' },
      { fromCandidateId: 'n1', toHolder: 'C', fragment: 'ASK', basis: 'BACKSTAGE', channel: 'half_heard' },
      { fromCandidateId: 'n2', toHolder: 'A', fragment: 'STEP_BACK', basis: 'BACKSTAGE', channel: 'saw', recognizedFrom: 'B' },
    ],
  });
  const rows = ok(nextRequests(second, lives));
  assert.deepEqual(packetOf(rows, 'A').ownOutward.items, [{ kind: 'said', text: 'ASK_ONE' }, { kind: 'did', text: 'KNOCK' }]);
  assert.deepEqual(packetOf(rows, 'B').ownOutward.items, [{ kind: 'did', text: 'STEP_BACK' }]);
  assert.equal(Object.hasOwn(packetOf(rows, 'C'), 'ownOutward'), false);
  assert.deepEqual(packetOf(rows, 'B').perceived, [{ channel: 'heard', fragment: 'ASK_ONE', recognizedFrom: 'A' }]);
  assert.deepEqual(packetOf(rows, 'C').perceived, [{ channel: 'half_heard', fragment: 'ASK' }]);
  assert.deepEqual(packetOf(rows, 'A').perceived, [{ channel: 'saw', fragment: 'STEP_BACK', recognizedFrom: 'B' }]);
  for (const row of rows) {
    assert.equal(row.prompt.includes('BACKSTAGE'), false, 'basis 不进提示');
    assert.equal(row.prompt.includes('NEVER_CHOSEN'), false, '未选候选不进提示');
    assert.equal(row.prompt.includes('A_HIDDEN_NOTE'), false, 'privateNote 不进提示');
    assert.equal(row.prompt.includes('candidateId'), false, '候选 id 不进提示');
    assert.equal(row.prompt.includes('sourceId'), false);
  }
  // 未选候选不能被转送。
  const bad = JSON.parse(JSON.stringify(second));
  bad.deliveries.push({ fromCandidateId: 'n3', toHolder: 'B', fragment: 'NEVER_CHOSEN', basis: 'b', channel: 'heard' });
  failed(nextRequests(bad, lives));
});

// ---------------------------------------------------------------------------
// dispatchBeat：隔离、限流、预检、核活、超时、取消与回包核对
// ---------------------------------------------------------------------------

test('dispatchBeat：同拍先造全部请求；先返回的候选不塞进同拍其他人；按 people 顺序回候选', async () => {
  const scene = exchangeOf({ people: ['A', 'B', 'C'] });
  const lives = [
    lifeOf('A', [entry('a', 'feeling', 'OWN_A')]),
    lifeOf('B', [entry('b', 'feeling', 'OWN_B')]),
    lifeOf('C', [entry('c', 'feeling', 'OWN_C')]),
  ];
  const expected = ok(nextRequests(scene, lives));
  const { runtime, calls } = runtimeOf({
    run(request) {
      if (request.actor === 'A') {
        return reply(request, { outcome: 'speak', text: 'A_SAME_BEAT', actionText: 'A_WAVE', privateNote: 'A_NOTE' });
      }
      if (request.actor === 'B') return reply(request, { outcome: 'silent', text: '' });
      return reply(request, { outcome: 'propose', text: 'C_PROPOSAL' });
    },
  });
  const { port, calls: portCalls } = portOf();
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  assert.deepEqual(rows.map(row => row.holder), ['A', 'B', 'C']);
  assert.deepEqual(rows.map(row => row.state), ['candidate', 'silent', 'candidate']);
  assert.equal(calls.preflight.length, 3);
  assert.equal(calls.run.length, 3);
  assert.deepEqual(calls.run.map(call => call.actor), ['A', 'B', 'C']);
  for (const call of calls.run) {
    assert.deepEqual(Object.keys(call).sort(), ['actor', 'packet', 'prompt', 'signal', 'timeoutMs']);
    const own = expected.find(item => item.actor === call.actor);
    assert.ok(own);
    assert.equal(call.prompt, actorPrompt(call.packet));
    assert.equal(call.prompt, own.prompt);
    assert.deepEqual(call.packet, JSON.parse(JSON.stringify(own.packet)));
    assert.equal(call.timeoutMs, port.timeoutMs);
    assert.ok(call.signal instanceof AbortSignal);
  }
  // 同拍其他人收到的仍是派发前造好的请求：不含 A 刚交回的候选文本。
  for (const call of calls.run.filter(item => item.actor !== 'A')) {
    assert.equal(call.prompt.includes('A_SAME_BEAT'), false);
    assert.equal(call.prompt.includes('A_WAVE'), false);
    assert.equal(call.prompt.includes('A_NOTE'), false);
  }
  assert.deepEqual(rows[0].candidate, {
    candidateId: 'K-1', actor: 'A', outcome: 'speak', text: 'A_SAME_BEAT', actionText: 'A_WAVE', privateNote: 'A_NOTE',
  });
  assert.deepEqual(Object.keys(rows[1]).sort(), ['holder', 'state']);
  assert.deepEqual(rows[2].candidate, { candidateId: 'K-2', actor: 'C', outcome: 'propose', text: 'C_PROPOSAL' });
  assert.equal(portCalls.issue, 2, 'silent 不签发候选 ID');
  assert.equal(portCalls.verify, 5, '初次 + 三人发前 + 发后');
});

test('dispatchBeat：在途上限 3，按 people 顺序排队，一次支持 3 人', async () => {
  const people = ['P1', 'P2', 'P3', 'P4', 'P5'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  const delays = { P1: 40, P2: 10, P3: 20, P4: 5, P5: 15 };
  const { runtime, calls, stats } = runtimeOf({
    run(request) {
      return new Promise(resolve => setTimeout(
        () => resolve(reply(request, { outcome: 'speak', text: `VOICE_${request.actor}` })),
        delays[request.actor],
      ));
    },
  });
  const { port, calls: portCalls } = portOf();
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  assert.deepEqual(rows.map(row => row.holder), people);
  assert.equal(stats().maxActive, 3, '在途不得超过 3');
  assert.equal(stats().active, 0);
  assert.deepEqual(calls.run.map(call => call.actor), people, '按 people 顺序发起');
  assert.equal(rows.every(row => row.state === 'candidate'), true);
  assert.equal(rows.every(row => row.candidate.actor === row.holder), true);
  assert.equal(new Set(rows.map(row => row.candidate.candidateId)).size, 5, '候选 ID 唯一');
  assert.equal(portCalls.issue, 5);
});

test('dispatchBeat：candidate/silent/failed/timeout/cancelled 分开记，结构化不合格算 failed，不外传错误文本', async () => {
  const people = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  const secret = 'TOP_SECRET_RUNTIME_TEXT';
  const { runtime } = runtimeOf({
    run(request) {
      switch (request.actor) {
        case 'A': return reply(request, { outcome: 'speak', text: 'GOOD LINE' });
        case 'B': return reply(request, { outcome: 'silent', text: '' });
        case 'C': return reply(request, { outcome: 'shout', text: 'BAD' });
        case 'D': return { status: 'timeout', code: secret, message: secret };
        case 'E': return { status: 'failed', code: secret, message: secret };
        case 'F': return { status: 'cancelled', code: secret, message: secret };
        default: return { status: 'weird', code: secret, message: secret };
      }
    },
  });
  const { port, calls: portCalls } = portOf();
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  assert.deepEqual(rows.map(row => row.holder), people);
  assert.deepEqual(
    rows.map(row => row.state),
    ['candidate', 'silent', 'failed', 'timeout', 'failed', 'cancelled', 'failed'],
  );
  assert.deepEqual(Object.keys(rows[0]).sort(), ['candidate', 'holder', 'state']);
  for (const row of rows.slice(1)) assert.deepEqual(Object.keys(row).sort(), ['holder', 'state']);
  assert.equal(rows[0].candidate.text, 'GOOD LINE');
  assert.equal(portCalls.issue, 1);
  const text = JSON.stringify(rows);
  assert.equal(text.includes(secret), false);
  assert.equal(text.includes('"message"'), false);
  assert.equal(text.includes('"code"'), false);
});

test('dispatchBeat：evidence 错人/未声明隔离/请求未核/最终消息不一致/provider 不一致 → unverified', async () => {
  const people = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  const { runtime } = runtimeOf({
    run(request) {
      const structured = { outcome: 'speak', text: `TEXT_${request.actor}` };
      switch (request.actor) {
        case 'A': return reply(request, structured, { actor: 'B' });
        case 'B': return reply(request, structured, { isolation: 'shared' });
        case 'C': return reply(request, structured, { requestVerified: false });
        case 'D': return reply(request, structured, { finalMessage: `${request.prompt} ` });
        case 'E': return reply(request, structured, { provider: 'other-provider' });
        case 'F': return { status: 'candidate', structured, evidence: null };
        default: return reply(request, structured);
      }
    },
  });
  const { port, calls } = portOf();
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  assert.deepEqual(
    rows.map(row => row.state),
    ['unverified', 'unverified', 'unverified', 'unverified', 'unverified', 'unverified', 'candidate'],
  );
  for (const row of rows.slice(0, 6)) assert.deepEqual(Object.keys(row).sort(), ['holder', 'state']);
  assert.equal(rows[6].candidate.text, 'TEXT_G');
  assert.equal(calls.issue, 1, '未核回包不签发候选 ID');
  assert.equal(JSON.stringify(rows).includes('shared'), false);
});

test('dispatchBeat：预检不通过/隔离声明不足/抛错的人不调用 run，其他人照常；错误文本不外传', async () => {
  const people = ['A', 'B', 'C', 'D'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  const { runtime, calls } = runtimeOf({
    preflight(input) {
      if (input.actor === 'A') return { ok: false, code: 'NO_PREFLIGHT', message: 'PREFLIGHT_SECRET' };
      if (input.actor === 'B') return { ok: true, provider: PROVIDER, isolation: 'shared' };
      if (input.actor === 'C') throw new Error('PREFLIGHT_THROW_SECRET');
      return { ok: true, provider: PROVIDER, isolation: 'declared-fresh' };
    },
    run(request) {
      return reply(request, { outcome: 'act', text: `DO_${request.actor}` });
    },
  });
  const { port } = portOf();
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  assert.deepEqual(rows.map(row => row.holder), people);
  assert.deepEqual(rows.map(row => row.state), ['unverified', 'unverified', 'failed', 'candidate']);
  assert.deepEqual(calls.preflight.map(call => call.actor), people);
  assert.deepEqual(calls.run.map(call => call.actor), ['D'], '预检不过的人绝不进入 runtime.run');
  assert.equal(rows[3].candidate.actor, 'D');
  const text = JSON.stringify(rows);
  for (const secret of ['PREFLIGHT_SECRET', 'PREFLIGHT_THROW_SECRET', 'NO_PREFLIGHT']) {
    assert.equal(text.includes(secret), false);
  }
  for (const call of calls.preflight) assert.ok(call.signal instanceof AbortSignal);
  assert.equal(Object.hasOwn(calls.preflight[0], 'packet'), false);
});

test('dispatchBeat：开始时 verify 为 false（或抛错）→ 整体 unavailable，不预检不调用', async () => {
  const verifiers = [
    async () => false,
    async () => { throw new Error('VERIFY_SECRET'); },
  ];
  for (const verify of verifiers) {
    const scene = exchangeOf({ people: ['A', 'B'] });
    const lives = [lifeOf('A'), lifeOf('B')];
    const { runtime, calls } = runtimeOf({
      run(request) { return reply(request, { outcome: 'silent', text: '' }); },
    });
    const { port, calls: portCalls } = portOf({ verify });
    const result = await dispatchBeat(scene, lives, runtime, port);
    failed(result, 'unavailable');
    assert.equal(calls.preflight.length, 0);
    assert.equal(calls.run.length, 0);
    assert.equal(portCalls.issue, 0);
    assert.equal(portCalls.verify, 1);
    assert.equal(JSON.stringify(result).includes('VERIFY_SECRET'), false);
  }
});

test('dispatchBeat：发前复核变 false → 不再发起后续调用并丢本批；第一次发前就变零则一次也不跑', async () => {
  {
    const people = ['A', 'B', 'C'];
    const scene = exchangeOf({ people });
    const lives = people.map(person => lifeOf(person));
    let alive = true;
    const { runtime, calls } = runtimeOf({
      run(request) {
        alive = false; // 运行端一发出，核活即失效
        return reply(request, { outcome: 'speak', text: `SAID_${request.actor}` });
      },
    });
    const { port, calls: portCalls } = portOf({ verify: async () => alive });
    const result = await dispatchBeat(scene, lives, runtime, port);
    failed(result, 'stale');
    assert.equal(Object.hasOwn(result, 'value'), false);
    assert.equal(calls.preflight.length, 3, '预检在调用前已全部做完');
    assert.deepEqual(calls.run.map(call => call.actor), ['A'], 'B/C 不得再发出');
    assert.equal(portCalls.verify, 4, '初次 + A 发前 + B/C 发前');
  }
  {
    let n = 0;
    const people = ['A', 'B'];
    const scene = exchangeOf({ people });
    const lives = people.map(person => lifeOf(person));
    const { runtime, calls } = runtimeOf({
      run(request) { return reply(request, { outcome: 'silent', text: '' }); },
    });
    const { port } = portOf({ verify: async () => { n += 1; return n === 1; } });
    const result = await dispatchBeat(scene, lives, runtime, port);
    failed(result, 'unavailable');
    assert.equal(calls.run.length, 0);
    assert.equal(calls.preflight.length, 2);
  }
});

test('dispatchBeat：发后复核变 false → 丢本批（不返回任何部分候选）；verify 抛错同样作废', async () => {
  const people = ['A', 'B'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  {
    let n = 0;
    const { runtime, calls } = runtimeOf({
      run(request) { return reply(request, { outcome: 'speak', text: `T_${request.actor}` }); },
    });
    const { port, calls: portCalls } = portOf({ verify: async () => { n += 1; return n <= 3; } });
    const result = await dispatchBeat(scene, lives, runtime, port);
    failed(result, 'stale');
    assert.equal(calls.run.length, 2, '两人都跑过');
    assert.equal(portCalls.verify, 4, '初次 + 两人发前 + 发后');
    assert.equal(Object.hasOwn(result, 'value'), false);
  }
  {
    let n = 0;
    const { runtime } = runtimeOf({
      run(request) { return reply(request, { outcome: 'silent', text: '' }); },
    });
    const { port } = portOf({
      verify: async () => {
        n += 1;
        if (n === 4) throw new Error('VERIFY_LATE_SECRET');
        return true;
      },
    });
    const result = await dispatchBeat(scene, lives, runtime, port);
    failed(result, 'stale');
    assert.equal(JSON.stringify(result).includes('VERIFY_LATE_SECRET'), false);
  }
});

test('dispatchBeat：取消 → 未完成者 cancelled、已完成保留、迟到结果不采用、取消后不再调用；开始即取消不调用', async () => {
  {
    const people = ['P1', 'P2', 'P3', 'P4', 'P5'];
    const scene = exchangeOf({ people });
    const lives = people.map(person => lifeOf(person));
    const ac = new AbortController();
    const late = 'LATE_AFTER_CANCEL';
    const { runtime, calls } = runtimeOf({
      run(request) {
        // P1 先完成（3ms）；P2/P3/P4 在途挂起，迟到后还要交候选；P5 只可能排队等位。
        if (request.actor === 'P1') {
          return new Promise(resolve => setTimeout(
            () => resolve(reply(request, { outcome: 'act', text: 'P1_DONE' })), 3,
          ));
        }
        if (request.actor === 'P5') return reply(request, { outcome: 'silent', text: '' });
        return new Promise(resolve => {
          setTimeout(() => resolve(reply(request, { outcome: 'speak', text: late })), 60);
        });
      },
    });
    const originalRun = runtime.run;
    runtime.run = function (request) {
      const pending = originalRun.call(runtime, request);
      // P1 完成并补位发出 P4 后取消：P2/P3/P4 在途，P5 尚在排队。
      if (request.actor === 'P4') setTimeout(() => ac.abort(), 10);
      return pending;
    };
    const { port } = portOf({ ac });
    const rows = ok(await dispatchBeat(scene, lives, runtime, port));
    assert.deepEqual(rows.map(row => row.holder), people);
    assert.deepEqual(
      rows.map(row => row.state),
      ['candidate', 'cancelled', 'cancelled', 'cancelled', 'cancelled'],
    );
    assert.equal(rows[0].candidate.text, 'P1_DONE');
    assert.deepEqual(calls.run.map(call => call.actor), ['P1', 'P2', 'P3', 'P4'], '取消后不再发起 P5 的调用');
    assert.equal(JSON.stringify(rows).includes(late), false, '迟到候选不采用');
    await new Promise(resolve => setTimeout(resolve, 90));
    assert.equal(calls.run.length, 4, '迟到回包落地后也不重抽、不续发');
    assert.equal(JSON.stringify(rows).includes(late), false);
  }
  {
    const ac = new AbortController();
    ac.abort();
    const scene = exchangeOf({ people: ['A', 'B'] });
    const lives = [lifeOf('A'), lifeOf('B')];
    const { runtime, calls } = runtimeOf();
    const { port, calls: portCalls } = portOf({ ac });
    const rows = ok(await dispatchBeat(scene, lives, runtime, port));
    assert.deepEqual(rows.map(row => row.state), ['cancelled', 'cancelled']);
    assert.equal(portCalls.verify, 0, '开始前已取消，核活也不调用');
    assert.equal(calls.preflight.length, 0);
    assert.equal(calls.run.length, 0);
  }
});

test('dispatchBeat：超时 → timeout，abort 该调用 signal，迟到候选不采用，不重抽', async () => {
  const people = ['A', 'B'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  const late = 'LATE_TIMED_OUT';
  let aSignal;
  const { runtime, calls } = runtimeOf({
    run(request) {
      if (request.actor === 'A') {
        aSignal = request.signal;
        return new Promise(resolve => setTimeout(
          () => resolve(reply(request, { outcome: 'speak', text: late })),
          80,
        ));
      }
      return reply(request, { outcome: 'speak', text: 'B_OK' });
    },
  });
  const { port } = portOf({ timeoutMs: 25 });
  const started = Date.now();
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  const elapsed = Date.now() - started;
  assert.deepEqual(rows.map(row => row.state), ['timeout', 'candidate']);
  assert.equal(rows[1].candidate.text, 'B_OK');
  assert.equal(aSignal.aborted, true, '超时必须 abort 该调用的 signal');
  assert.equal(calls.run.length, 2, '超时的 A 不重抽');
  assert.equal(JSON.stringify(rows).includes(late), false);
  assert.ok(elapsed < 2000);
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(calls.run.length, 2, '迟到回包落下后也不重抽');
  assert.equal(JSON.stringify(rows).includes(late), false);
});

test('dispatchBeat：运行端同步抛错/异步拒绝/issue 异常或重复 → 对应 failed；错误文本与代码不进返回', async () => {
  const people = ['A', 'B', 'C', 'D', 'E', 'F'];
  const scene = exchangeOf({ people });
  const lives = people.map(person => lifeOf(person));
  let issued = 0;
  const { runtime } = runtimeOf({
    run(request) {
      switch (request.actor) {
        case 'A': throw new Error('SYNC_SECRET');
        case 'B': return Promise.reject(new Error('ASYNC_SECRET'));
        case 'C': return reply(request, { outcome: 'speak', text: 'C_DUP_SECRET' });
        case 'D': return reply(request, { outcome: 'speak', text: 'D_OK' });
        case 'E': return reply(request, { outcome: 'speak', text: 'E_OK' });
        default: return reply(request, { outcome: 'silent', text: '' });
      }
    },
  });
  const { port } = portOf({
    issue() {
      issued += 1;
      if (issued === 1) throw new Error('ISSUE_SECRET');
      return 'DUP-SAME';
    },
  });
  const rows = ok(await dispatchBeat(scene, lives, runtime, port));
  assert.deepEqual(
    rows.map(row => row.state),
    ['failed', 'failed', 'failed', 'candidate', 'failed', 'silent'],
  );
  assert.equal(rows[3].candidate.candidateId, 'DUP-SAME');
  assert.equal(rows[3].candidate.text, 'D_OK');
  assert.equal(JSON.stringify(rows).includes('_SECRET'), false);
  assert.equal(JSON.stringify(rows).includes('"message"'), false);
  assert.equal(issued, 3, 'C 的 issue 抛错、D 签发成功、E 重复被拒、F silent 不签发');
});

test('dispatchBeat：timeoutMs 必须正安全整数且有上限；坏端口/坏运行端不调用任何东西', async () => {
  const scene = exchangeOf({ people: ['A'] });
  const lives = [lifeOf('A')];
  const badTimeouts = [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '50'];
  for (const timeoutMs of badTimeouts) {
    const { runtime, calls } = runtimeOf();
    let verifyCalls = 0;
    const ac = new AbortController();
    const port = {
      verify: async () => { verifyCalls += 1; return true; },
      issue: () => 'K',
      signal: ac.signal,
      timeoutMs,
    };
    const result = await dispatchBeat(scene, lives, runtime, port);
    failed(result, 'invalid');
    assert.equal(calls.preflight.length + calls.run.length + verifyCalls, 0, `timeoutMs=${String(timeoutMs)} 不应调用`);
  }
  {
    const { runtime, calls } = runtimeOf();
    let verifyCalls = 0;
    const ac = new AbortController();
    const port = {
      verify: async () => { verifyCalls += 1; return true; },
      issue: () => 'K',
      signal: ac.signal,
      timeoutMs: 600001,
    };
    failed(await dispatchBeat(scene, lives, runtime, port), 'limit');
    assert.equal(calls.preflight.length + calls.run.length + verifyCalls, 0);
  }
  for (const badRuntime of [null, {}, { preflight: async () => ({}) }]) {
    const { port, calls } = portOf();
    failed(await dispatchBeat(scene, lives, badRuntime, port), 'invalid');
    assert.equal(calls.verify, 0);
    assert.equal(calls.issue, 0);
  }
  const { port, calls } = portOf();
  failed(await dispatchBeat(scene, lives, runtimeOf().runtime, { ...port, signal: null }), 'invalid');
  assert.equal(calls.verify, 0);
});

test('dispatchBeat：复用 nextRequests 校验；无效交换/人生直接失败且不碰运行端和端口', async () => {
  const goodScene = exchangeOf({ people: ['A', 'B'] });
  const { runtime, calls } = runtimeOf();
  {
    const { port, calls: portCalls } = portOf();
    failed(await dispatchBeat({ ...goodScene, through: -1 }, [lifeOf('A'), lifeOf('B')], runtime, port), 'invalid');
    assert.equal(calls.preflight.length + calls.run.length + portCalls.verify + portCalls.issue, 0);
  }
  {
    const { port, calls: portCalls } = portOf();
    failed(await dispatchBeat(goodScene, [lifeOf('A')], runtime, port), 'scope');
    assert.equal(calls.preflight.length + calls.run.length + portCalls.verify, 0);
  }
  {
    const lives = [lifeOf('A'), lifeOf('B')];
    const scene = exchangeOf({
      people: ['A', 'B'],
      candidates: [{ candidateId: 'c', actor: 'A', outcome: 'speak', text: 'W' }],
      chosen: ['c'],
      deliveries: [{ fromCandidateId: 'c', toHolder: 'B', fragment: 'W', basis: 'b', channel: 'heard' }],
    });
    const { port, calls: portCalls } = portOf();
    failed(await dispatchBeat(scene, lives, runtime, port), 'blocked');
    assert.equal(calls.preflight.length + calls.run.length + portCalls.verify + portCalls.issue, 0);
  }
});

test('dispatchBeat：两拍闭环——候选经主笔显式选择与转送后才进入下一拍', async () => {
  const people = ['P1', 'P2', 'P3'];
  const reachRows = [reach('P1', 'P2', true, 'clear'), reach('P1', 'P3', false, 'partial')];
  const first = exchangeOf({ people, reach: reachRows });
  const lives = [
    lifeOf('P1', [entry('p1-f', 'feeling', 'P1_MOOD')]),
    lifeOf('P2', [entry('p2-f', 'feeling', 'P2_MOOD')]),
    lifeOf('P3', [entry('p3-f', 'feeling', 'P3_MOOD')]),
  ];
  const beatOne = runtimeOf({
    run(request) {
      if (request.actor === 'P1') {
        return reply(request, { outcome: 'speak', text: 'ASK_ONE', actionText: 'KNOCK', privateNote: 'P1_NOTE' });
      }
      if (request.actor === 'P2') return reply(request, { outcome: 'silent', text: '' });
      return reply(request, { outcome: 'propose', text: 'P3_IDEA' });
    },
  });
  const portOne = portOf();
  const rowsOne = ok(await dispatchBeat(first, lives, beatOne.runtime, portOne.port));
  assert.deepEqual(rowsOne.map(row => row.state), ['candidate', 'silent', 'candidate']);
  const chosenCandidate = rowsOne[0].candidate;
  assert.equal(chosenCandidate.candidateId, 'K-1');

  // 未被显式选择的 P3 提议不进入下一拍：只把 P1 的候选放进 candidates/chosen。
  const second = exchangeOf({
    people, reach: reachRows, candidates: [chosenCandidate], chosen: [chosenCandidate.candidateId],
    deliveries: [
      { fromCandidateId: chosenCandidate.candidateId, toHolder: 'P2', fragment: 'ASK_ONE', basis: 'BACKSTAGE', channel: 'heard', recognizedFrom: 'P1' },
      { fromCandidateId: chosenCandidate.candidateId, toHolder: 'P3', fragment: 'ASK', basis: 'BACKSTAGE', channel: 'half_heard' },
    ],
  });
  const requestsTwo = ok(nextRequests(second, lives));
  assert.ok(promptOf(requestsTwo, 'P2').includes('ASK_ONE'));
  assert.ok(promptOf(requestsTwo, 'P3').includes('ASK'));
  assert.equal(promptOf(requestsTwo, 'P3').includes('ASK_ONE'), false);
  assert.ok(promptOf(requestsTwo, 'P1').includes('ASK_ONE'));
  assert.ok(promptOf(requestsTwo, 'P1').includes('KNOCK'));
  for (const row of requestsTwo) {
    for (const gone of ['P1_NOTE', 'P3_IDEA', 'BACKSTAGE', 'candidateId']) {
      assert.equal(row.prompt.includes(gone), false, `${gone} 不进提示`);
    }
    assert.equal(json(row.packet).includes('P1_NOTE'), false);
  }
  assert.deepEqual(packetOf(requestsTwo, 'P2').perceived, [{ channel: 'heard', fragment: 'ASK_ONE', recognizedFrom: 'P1' }]);
  assert.deepEqual(packetOf(requestsTwo, 'P3').perceived, [{ channel: 'half_heard', fragment: 'ASK' }]);

  // 下一拍的运行端实际收到的就是各自那份最终消息；第二拍可以再给 P2 新候选。
  const beatTwo = runtimeOf({
    run(request) {
      assert.equal(request.prompt, promptOf(requestsTwo, request.actor));
      if (request.actor === 'P2') return reply(request, { outcome: 'speak', text: 'REPLY_TWO' });
      return reply(request, { outcome: 'silent', text: '' });
    },
  });
  const portTwo = portOf();
  const rowsTwo = ok(await dispatchBeat(second, lives, beatTwo.runtime, portTwo.port));
  assert.deepEqual(rowsTwo.map(row => row.state), ['silent', 'candidate', 'silent']);
  assert.equal(rowsTwo[1].candidate.text, 'REPLY_TWO');
  assert.equal(rowsTwo[1].candidate.actor, 'P2');
  // 第二拍仍未自动转送：其他人的请求不含 P2 的新话。
  for (const call of beatTwo.calls.run) {
    if (call.actor !== 'P2') assert.equal(call.prompt.includes('REPLY_TWO'), false);
  }
});
