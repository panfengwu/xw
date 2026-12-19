// D2 历史：全部夹具在本文件内合成，不读取任务附件或样例；路线一律注入确定性替身。
import test from 'node:test';
import assert from 'node:assert/strict';
import { evolveHistory } from '../dist/domain/series-history.js';

const ED = Object.freeze({
  workspace: 'W1', book: 'BK1', line: 'L1', version: 'V1', world: 'WLD1', anchors: 'A1',
});

function ed(patch = {}) {
  return { ...ED, ...patch };
}

function makeAtlas(patch = {}) {
  return {
    edition: ed(),
    places: ['X', 'Y', 'Z'],
    roads: [
      { id: 'RX', from: 'X', to: 'Y', days: 2, open: 0, close: 200000 },
      { id: 'RY', from: 'Y', to: 'Z', days: 1, open: 0, close: 200000 },
      { id: 'RXY', from: 'X', to: 'Z', days: 8, open: 0, close: 200000 },
    ],
    ...patch,
  };
}

function makePast(patch = {}) {
  return {
    edition: ed(), through: 100, initial: {}, rules: [], facts: [], notices: [],
    ...patch,
  };
}

function ok(result) {
  assert.equal(result?.ok, true, JSON.stringify(result));
  return result.value;
}

function bad(result, code) {
  assert.equal(result?.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  if (code !== undefined) assert.equal(result.code, code);
  return result.code;
}

/** 注入路线替身：记录每次调用的实参；默认按 from === to 当日到、否则 depart + days。 */
function spy(compute) {
  const calls = [];
  const route = (atlasArg, query) => {
    calls.push({ atlas: atlasArg, query });
    return compute(query, calls.length);
  };
  return { calls, route };
}

function arrive(day) {
  return {
    ok: true,
    value: { arrival: day, legs: day === null ? [] : [{ road: 'SYN', leave: 0, arrive: day }] },
  };
}

function travel(days) {
  return spy((query) => {
    if (query.from === query.to) return arrive(query.depart);
    const raw = query.depart + days;
    return arrive(raw <= query.through ? raw : null);
  });
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

// ---- 300 年合成数据：每年 360 日，共 300 次；第 298/299/300 次年首条件成立。 ----
function yearRules() {
  return [
    {
      id: 'YEAR', first: 360, last: 108000, every: 360, key: 'cycles', delta: 1,
      place: 'Z', text: 'YEAR_PASSED',
    },
    {
      id: 'OPEN', first: 360, last: 108000, every: 360, key: 'openings', delta: 1,
      place: 'Z', text: 'OPENING_GAINED', when: { key: 'cycles', min: 297 },
    },
  ];
}

function yearFacts() {
  return [
    { id: 'E1', at: 107996, place: 'X', text: 'OLD_EVENT_TEXT TAIL', readerAt: null },
    { id: 'E2', at: 107999, place: 'Z', text: 'ONLY_READER_TEXT', readerAt: 108000 },
    { id: 'E3', at: 108001, place: 'Z', text: 'LATER_TEXT', readerAt: null },
  ];
}

function yearNotices() {
  return [
    { id: 'N1', fact: 'E1', holder: 'P1', to: 'Z', depart: 107996, received: 108000, fragment: 'EVENT_TEXT' },
  ];
}

function yearInput(through) {
  return makePast({
    through, initial: { cycles: 0, openings: 0 }, rules: yearRules(), facts: yearFacts(), notices: yearNotices(),
  });
}

test('300 年日初条件：300 次触发、3 次开启、305 条事实；规则与显式事实重排结果不变', () => {
  const t = travel(3);
  const value = ok(evolveHistory(makeAtlas(), yearInput(108000), t.route));

  assert.deepEqual(value.balances, { cycles: 300, openings: 3 });
  assert.equal(value.facts.length, 305);
  assert.equal(value.facts.filter((f) => f.id.startsWith('YEAR@')).length, 300);
  assert.deepEqual(
    value.facts.filter((f) => f.id.startsWith('OPEN@')).map((f) => f.id),
    ['OPEN@107280', 'OPEN@107640', 'OPEN@108000'],
  );
  assert.ok(value.facts.some((f) => f.id === 'YEAR@360' && f.at === 360));
  assert.ok(value.facts.some((f) => f.id === 'YEAR@108000' && f.at === 108000));
  // 事实严格按 (at, id) 升序，同日按 UTF-16 比较 id。
  for (let i = 1; i < value.facts.length; i += 1) {
    const prev = value.facts[i - 1];
    const cur = value.facts[i];
    assert.ok(prev.at < cur.at || (prev.at === cur.at && prev.id < cur.id), `${prev.id} -> ${cur.id}`);
  }
  assert.equal(value.notices.length, 1);
  assert.equal(value.notices[0].arrival, 107999);
  assert.equal(value.notices[0].received, 108000);
  assert.deepEqual(t.calls[0].query, { edition: ed(), from: 'X', to: 'Z', depart: 107996, through: 108000 });

  const reordered = ok(evolveHistory(makeAtlas(), makePast({
    through: 108000,
    initial: { cycles: 0, openings: 0 },
    rules: yearRules().reverse(),
    facts: yearFacts().reverse(),
    notices: yearNotices(),
  }), travel(3).route));
  assert.deepEqual(reordered, value);
});

test('截止 107999：晚收与未来披露归零、未发生事实不输出、route 只按当前截止查询', () => {
  const t = travel(3);
  const prior = ok(evolveHistory(makeAtlas(), yearInput(107999), t.route));

  assert.equal(prior.notices.length, 1);
  assert.equal(prior.notices[0].arrival, 107999);
  assert.equal(prior.notices[0].received, null);
  const e2 = prior.facts.find((f) => f.id === 'E2');
  assert.ok(e2 !== undefined);
  assert.equal(e2.readerAt, null);
  assert.ok(!prior.facts.some((f) => f.id === 'E3' || f.id === 'YEAR@108000' || f.id === 'OPEN@108000'));
  assert.ok(!JSON.stringify(prior).includes('108000'), '未来披露/晚收日期不得出现在输出');
  assert.deepEqual(t.calls[0].query, { edition: ed(), from: 'X', to: 'Z', depart: 107996, through: 107999 });

  const now = ok(evolveHistory(makeAtlas(), yearInput(108000), travel(3).route));
  assert.equal(now.notices[0].arrival, 107999);
  assert.equal(now.notices[0].received, 108000);
  assert.equal(now.facts.find((f) => f.id === 'E2').readerAt, 108000);
});

test('隔次依赖：条件看日初余额，之前触发的变化只在其后生效', () => {
  const rules = [
    { id: 'TICK', first: 1, last: 9, every: 2, key: 'x', delta: 1, place: 'X', text: 'TICK' },
    {
      id: 'ECHO', first: 1, last: 9, every: 2, key: 'y', delta: 1, place: 'X', text: 'ECHO',
      when: { key: 'x', min: 2 },
    },
  ];
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 10, initial: { x: 0, y: 0 }, rules,
  }), travel(1).route));

  assert.deepEqual(value.balances, { x: 5, y: 3 });
  assert.deepEqual(value.facts.filter((f) => f.id.startsWith('ECHO@')).map((f) => f.at), [5, 7, 9]);
  assert.equal(value.facts.filter((f) => f.id.startsWith('TICK@')).length, 5);
  assert.equal(value.facts.length, 8);
});

test('改初值影响远期：同一批规则仅因初值不同而在更早的日子开启分支', () => {
  const rules = [
    { id: 'TICK', first: 1, last: 9, every: 2, key: 'x', delta: 1, place: 'X', text: 'TICK' },
    {
      id: 'ECHO', first: 1, last: 9, every: 2, key: 'y', delta: 1, place: 'X', text: 'ECHO',
      when: { key: 'x', min: 2 },
    },
  ];
  const low = ok(evolveHistory(makeAtlas(), makePast({
    through: 10, initial: { x: 0, y: 0 }, rules,
  }), travel(1).route));
  const high = ok(evolveHistory(makeAtlas(), makePast({
    through: 10, initial: { x: 2, y: 0 }, rules,
  }), travel(1).route));

  assert.deepEqual(low.balances, { x: 5, y: 3 });
  assert.deepEqual(high.balances, { x: 7, y: 5 });
  assert.deepEqual(low.facts.filter((f) => f.id.startsWith('ECHO@')).map((f) => f.at), [5, 7, 9]);
  assert.deepEqual(high.facts.filter((f) => f.id.startsWith('ECHO@')).map((f) => f.at), [1, 3, 5, 7, 9]);
  assert.equal(low.facts.length, 8);
  assert.equal(high.facts.length, 10);
});

test('同日快照：所有 when 用同一份日初余额；当日正负 delta 合计为日末，可得到负余额', () => {
  const rules = [
    { id: 'P', first: 5, last: 5, every: 1, key: 'x', delta: 10, place: 'X', text: 'PLUS' },
    {
      id: 'Q', first: 5, last: 5, every: 1, key: 'y', delta: 1, place: 'X', text: 'SHOULD_NOT_FIRE',
      when: { key: 'x', min: 10 },
    },
    { id: 'M', first: 5, last: 5, every: 1, key: 'x', delta: -20, place: 'X', text: 'MINUS' },
  ];
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 5, initial: { x: 5, y: 0 }, rules,
  }), travel(1).route));

  // 日初 x=5，不够 Q 的 min=10；P 与 M 同日合计 +10-20，日末 x = 5-10 = -5。
  assert.deepEqual(value.balances, { x: -5, y: 0 });
  assert.deepEqual(value.facts.map((f) => f.id), ['M@5', 'P@5']);
});

test('条件落空：when 从未成立则无事实、无余额变化；当日其他变化不能临时满足它', () => {
  const rules = [
    { id: 'ADD', first: 1, last: 3, every: 1, key: 'x', delta: 1, place: 'X', text: 'ADD' },
    {
      id: 'NEED', first: 1, last: 3, every: 1, key: 'y', delta: 1, place: 'X', text: 'NEED',
      when: { key: 'x', min: 10 },
    },
    { id: 'DROP', first: 2, last: 2, every: 1, key: 'x', delta: -3, place: 'X', text: 'DROP' },
  ];
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 3, initial: { x: 0, y: 0 }, rules,
  }), travel(1).route));

  assert.deepEqual(value.balances, { x: 0, y: 0 });
  // 第 2 日：ADD@2 与 DROP@2 同日，按 id 的 UTF-16 顺序 ADD 在前；第 3 日的 ADD@3 在其后。
  assert.deepEqual(value.facts.map((f) => f.id), ['ADD@1', 'ADD@2', 'DROP@2', 'ADD@3']);
  assert.ok(!value.facts.some((f) => f.id.startsWith('NEED@')));
});

test('停在任意历史日重跑：同一初值的早期结果等于全量结果在截止内的事实前缀', () => {
  const rules = [
    { id: 'TICK', first: 1, last: 20, every: 2, key: 'x', delta: 1, place: 'X', text: 'TICK' },
    {
      id: 'NOTE', first: 2, last: 20, every: 4, key: 'y', delta: 1, place: 'X', text: 'NOTE',
      when: { key: 'x', min: 2 },
    },
  ];
  const facts = [
    { id: 'EA', at: 0, place: 'X', text: 'EARLY', readerAt: null },
    { id: 'EB', at: 4, place: 'X', text: 'MIDDLE', readerAt: null },
    { id: 'EC', at: 12, place: 'X', text: 'LATE', readerAt: null },
  ];
  const build = (through) => makePast({
    through, initial: { x: 0, y: 0 }, rules, facts,
  });
  const full = ok(evolveHistory(makeAtlas(), build(10), travel(1).route));
  const early = ok(evolveHistory(makeAtlas(), build(5), travel(1).route));
  const zero = ok(evolveHistory(makeAtlas(), build(0), travel(1).route));

  assert.deepEqual(full.balances, { x: 5, y: 2 });
  assert.deepEqual(early.balances, { x: 3, y: 0 });
  assert.deepEqual(zero.balances, { x: 0, y: 0 });
  assert.equal(full.facts.length, 9);
  assert.equal(early.facts.length, 5);
  assert.deepEqual(zero.facts.map((f) => f.id), ['EA']);
  assert.deepEqual(early.facts, full.facts.filter((f) => f.at <= 5));
  assert.deepEqual(full.facts.map((f) => f.id), [
    'EA', 'TICK@1', 'TICK@3', 'EB', 'TICK@5', 'NOTE@6', 'TICK@7', 'TICK@9', 'NOTE@10',
  ]);
});

test('累计 500+ 事实不截断：500 次逐日触发 + 3 条显式事实 = 503 条，含首尾触发日', () => {
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 500,
    initial: { n: 0 },
    rules: [{ id: 'DAY', first: 0, last: 499, every: 1, key: 'n', delta: 1, place: 'X', text: 'DAY_EVENT' }],
    facts: [
      { id: 'EX1', at: 0, place: 'X', text: 'EXPLICIT_ONE', readerAt: null },
      { id: 'EX2', at: 499, place: 'X', text: 'EXPLICIT_TWO', readerAt: null },
      { id: 'EX3', at: 500, place: 'X', text: 'EXPLICIT_THREE', readerAt: null },
    ],
  }), travel(1).route));

  assert.equal(value.balances.n, 500);
  assert.equal(value.facts.length, 503);
  assert.equal(value.facts.filter((f) => f.id.startsWith('DAY@')).length, 500);
  assert.ok(value.facts.some((f) => f.id === 'DAY@0'));
  assert.ok(value.facts.some((f) => f.id === 'DAY@499'));
  assert.ok(!value.facts.some((f) => f.id === 'DAY@500'), '不得越过 last/through 触发');
  assert.ok(value.facts.some((f) => f.id === 'EX3'));
  for (let i = 1; i < value.facts.length; i += 1) {
    const prev = value.facts[i - 1];
    const cur = value.facts[i];
    assert.ok(prev.at < cur.at || (prev.at === cur.at && prev.id < cur.id));
  }
});

test('因果倒置：消息早于事实、披露早于发生、引用未来或不存在事实均拒绝且不查路线', () => {
  const fact = { id: 'F', at: 10, place: 'X', text: 'EVENT_TEXT', readerAt: null };
  const notice = (patch = {}) => ({
    id: 'M', fact: 'F', holder: 'H', to: 'Z', depart: 10, received: null, fragment: 'EVENT', ...patch,
  });

  // 发送早于事实发生。
  {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), makePast({
      through: 20, initial: { x: 0 }, facts: [fact], notices: [notice({ depart: 9 })],
    }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
  // 披露早于发生。
  bad(evolveHistory(makeAtlas(), makePast({
    through: 20, initial: { x: 0 }, facts: [{ ...fact, readerAt: 9 }],
  }), travel(1).route), 'conflict');
  // 已发消息引用尚未发生（at > through）的事实。
  {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), makePast({
      through: 20, initial: { x: 0 }, facts: [{ ...fact, at: 30 }], notices: [notice({ depart: 5 })],
    }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
  // 已发消息引用根本不在输入中的事实。
  {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), makePast({
      through: 20, initial: { x: 0 }, notices: [notice({ fact: 'GHOST', depart: 5 })],
    }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
  // 对照：同一事实、发送等于发生日则合法并只查一次路线。
  {
    const t = travel(1);
    const value = ok(evolveHistory(makeAtlas(), makePast({
      through: 20, initial: { x: 0 }, facts: [fact], notices: [notice()],
    }), t.route));
    assert.equal(t.calls.length, 1);
    assert.equal(value.notices[0].arrival, 11);
  }
});

test('消息片段必须是所引事实的连续原文子串（含规则产出事实与同事实多收件人）', () => {
  const fact = { id: 'F', at: 10, place: 'Y', text: 'ALPHA BETA GAMMA', readerAt: null };
  const notice = (patch = {}) => ({
    id: 'M', fact: 'F', holder: 'H', to: 'Z', depart: 10, received: null, fragment: 'BETA GAMMA', ...patch,
  });
  // 合法连续子串。
  ok(evolveHistory(makeAtlas(), makePast({
    through: 20, initial: { x: 0 }, facts: [fact], notices: [notice()],
  }), travel(1).route));
  // 非连续、大小写不同、加字、空片段都拒绝，且失败前不查路线。
  for (const fragment of ['GAMMA ALPHA', 'beta gamma', 'BETA  GAMMA', 'ALPHA BETA GAMMA!']) {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), makePast({
      through: 20, initial: { x: 0 }, facts: [fact], notices: [notice({ fragment })],
    }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
  for (const fragment of ['', '   ']) {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), makePast({
      through: 20, initial: { x: 0 }, facts: [fact], notices: [notice({ fragment })],
    }), t.route), 'invalid');
    assert.equal(t.calls.length, 0);
  }
});

test('失效时间：未发送不输出不查路线；晚收归一为 null；有到达也不替本人签收', () => {
  const fact = { id: 'F', at: 10, place: 'X', text: 'WINDOW_EVENT', readerAt: null };
  const notice = (id, depart, received) => ({
    id, fact: 'F', holder: `H_${id}`, to: 'Z', depart, received, fragment: 'WINDOW',
  });
  const build = (through) => makePast({
    through,
    initial: { x: 0 },
    facts: [fact],
    notices: [notice('M1', 10, null), notice('M2', 10, 14), notice('M3', 15, 20)],
  });

  const at12 = travel(3);
  const v12 = ok(evolveHistory(makeAtlas(), build(12), at12.route));
  assert.deepEqual(v12.notices.map((n) => n.id), ['M1', 'M2']);
  assert.deepEqual(v12.notices.map((n) => n.arrival), [null, null]);
  assert.deepEqual(v12.notices.map((n) => n.received), [null, null]);
  assert.equal(at12.calls.length, 2, '未发送的 M3 不得查询路线');
  assert.ok(at12.calls.every((c) => c.query.through === 12));

  const at14 = travel(3);
  const v14 = ok(evolveHistory(makeAtlas(), build(14), at14.route));
  assert.deepEqual(v14.notices.map((n) => n.id), ['M1', 'M2']);
  assert.deepEqual(v14.notices.map((n) => n.arrival), [13, 13]);
  assert.deepEqual(v14.notices.map((n) => n.received), [null, 14]);
  assert.equal(at14.calls.length, 2);

  const at19 = travel(3);
  const v19 = ok(evolveHistory(makeAtlas(), build(19), at19.route));
  assert.deepEqual(v19.notices.map((n) => n.id), ['M1', 'M2', 'M3']);
  assert.equal(v19.notices[2].arrival, 18);
  assert.equal(v19.notices[2].received, null, 'received=20 晚于截止 19，不得预告');
  assert.equal(at19.calls.length, 3);

  const at20 = travel(3);
  const v20 = ok(evolveHistory(makeAtlas(), build(20), at20.route));
  assert.equal(v20.notices[2].arrival, 18);
  assert.equal(v20.notices[2].received, 20);
});

test('窗口关闭：路线不可达时 arrival=null；若同时声称截止内收到则 conflict', () => {
  const fact = { id: 'F', at: 10, place: 'X', text: 'CLOSED_EVENT', readerAt: null };
  // 第 15 日起该路才可用。
  const route = spy((query) => arrive(query.depart >= 15 ? query.depart + 1 : null));
  const build = (notices) => makePast({
    through: 20, initial: { x: 0 }, facts: [fact], notices,
  });
  const notice = (id, depart, received) => ({
    id, fact: 'F', holder: 'H', to: 'Z', depart, received, fragment: 'CLOSED',
  });

  const t = travel(1);
  const mixed = ok(evolveHistory(makeAtlas(), build([
    notice('LATE', 16, 17), notice('EARLY', 10, null),
  ]), route.route));
  assert.deepEqual(mixed.notices.map((n) => [n.id, n.arrival, n.received]), [
    ['LATE', 17, 17], ['EARLY', null, null],
  ]);
  assert.equal(route.calls.length, 2);

  const claim = spy((query) => arrive(query.depart >= 15 ? query.depart + 1 : null));
  bad(evolveHistory(makeAtlas(), build([notice('CLAIM', 10, 12)]), claim.route), 'conflict');
  assert.equal(claim.calls.length, 1, '先问路线，确认无到达后再拒绝确收');

  // 截止内声称确收却早于发送：在查路线前就拒绝。
  const early = travel(1);
  bad(evolveHistory(makeAtlas(), build([notice('TOO_EARLY', 10, 9)]), early.route), 'conflict');
  assert.equal(early.calls.length, 0);
});

test('重复身份：规则/显式事实/消息 ID 重复，或规则产出 ID 撞显式事实（同日、异日、未来）均 conflict', () => {
  const ruleR = () => ({
    id: 'R', first: 1, last: 1, every: 1, key: 'x', delta: 1, place: 'X', text: 'RULE_EVENT',
  });
  const factF = () => ({ id: 'F1', at: 2, place: 'X', text: 'EXPLICIT_EVENT', readerAt: null });
  const noticeN = () => ({
    id: 'N', fact: 'F1', holder: 'H', to: 'Z', depart: 2, received: null, fragment: 'EXPLICIT',
  });
  const build = (patch = {}) => makePast({
    through: 10, initial: { x: 0 }, rules: [ruleR()], facts: [factF()], notices: [noticeN()], ...patch,
  });

  // 两条规则同 id。
  {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), build({ rules: [ruleR(), ruleR()] }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
  // 两条显式事实同 id（均已发生）。
  bad(evolveHistory(makeAtlas(), build({ facts: [factF(), { ...factF(), at: 3 }] }), travel(1).route), 'conflict');
  // 两条显式事实同 id（其中一条在截止后）也拒绝：身份全局重复。
  bad(evolveHistory(makeAtlas(), build({ facts: [factF(), { ...factF(), at: 30 }] }), travel(1).route), 'conflict');
  // 规则产出 R@1 与异日的显式事实同 id。
  {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), build({
      facts: [factF(), { id: 'R@1', at: 5, place: 'X', text: 'OTHER_DAY', readerAt: null }],
    }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
  // 规则产出 R@1 与截止后才发生的显式事实同 id 也拒绝。
  bad(evolveHistory(makeAtlas(), build({
    facts: [factF(), { id: 'R@1', at: 30, place: 'X', text: 'FUTURE_ID', readerAt: null }],
  }), travel(1).route), 'conflict');
  // 两条消息同 id。
  {
    const t = travel(1);
    bad(evolveHistory(makeAtlas(), build({ notices: [noticeN(), noticeN()] }), t.route), 'conflict');
    assert.equal(t.calls.length, 0);
  }
});

test('收件人与抵达分开：arrival 可早于 received；received 为 null 不因到达而变成已收', () => {
  const build = (received, to = 'Z') => makePast({
    through: 20,
    initial: { x: 0 },
    facts: [{ id: 'F', at: 10, place: 'X', text: 'LETTER_BODY', readerAt: null }],
    notices: [{ id: 'M', fact: 'F', holder: 'H', to, depart: 10, received, fragment: 'LETTER' }],
  });

  // 送到当地（arrival=12）但本人未签收。
  const noReceipt = ok(evolveHistory(makeAtlas(), build(null), travel(2).route));
  assert.equal(noReceipt.notices[0].arrival, 12);
  assert.equal(noReceipt.notices[0].received, null);
  // 抵达当日签收：received == arrival 可以。
  const sameDay = ok(evolveHistory(makeAtlas(), build(12), travel(2).route));
  assert.equal(sameDay.notices[0].arrival, 12);
  assert.equal(sameDay.notices[0].received, 12);
  // 早于抵达签收：拒绝。
  bad(evolveHistory(makeAtlas(), build(11), travel(2).route), 'conflict');
  // 早于发送签收：拒绝。
  bad(evolveHistory(makeAtlas(), build(9), travel(2).route), 'conflict');
  // 同地当日到：也不替本人签收；received=depart 时才成立。
  const localUnread = ok(evolveHistory(makeAtlas(), build(null, 'X'), travel(2).route));
  assert.equal(localUnread.notices[0].arrival, 10);
  assert.equal(localUnread.notices[0].received, null);
  const localRead = ok(evolveHistory(makeAtlas(), build(10, 'X'), travel(2).route));
  assert.equal(localRead.notices[0].arrival, 10);
  assert.equal(localRead.notices[0].received, 10);
  bad(evolveHistory(makeAtlas(), build(9, 'X'), travel(2).route), 'conflict');
});

test('消息断路：route 成功返回 arrival=null 时只有 received=null 才成立；声称收到则 conflict', () => {
  const build = (received) => makePast({
    through: 20,
    initial: { x: 0 },
    facts: [{ id: 'F', at: 10, place: 'X', text: 'BROKEN_EVENT', readerAt: null }],
    notices: [{ id: 'M', fact: 'F', holder: 'H', to: 'Z', depart: 10, received, fragment: 'BROKEN' }],
  });
  const noLink = spy(() => arrive(null));
  const value = ok(evolveHistory(makeAtlas(), build(null), noLink.route));
  assert.equal(value.notices[0].arrival, null);
  assert.equal(value.notices[0].received, null);
  assert.equal(noLink.calls.length, 1);

  const claim = spy(() => arrive(null));
  bad(evolveHistory(makeAtlas(), build(12), claim.route), 'conflict');
  assert.equal(claim.calls.length, 1);
});

test('未来不泄露：未来事实/规则不输出；未来 readerAt 归一 null；未发消息不查路线', () => {
  const t = travel(2);
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 20,
    initial: { x: 0 },
    rules: [{ id: 'FUT', first: 30, last: 30, every: 1, key: 'x', delta: 1, place: 'X', text: 'FUTURE_RULE' }],
    facts: [
      { id: 'PAST', at: 5, place: 'X', text: 'PAST_EVENT', readerAt: null },
      { id: 'SOON', at: 15, place: 'X', text: 'SOON_EVENT', readerAt: 18 },
      { id: 'LATE', at: 18, place: 'X', text: 'LATE_EVENT', readerAt: 30 },
      { id: 'FUTURE', at: 25, place: 'X', text: 'FUTURE_EVENT', readerAt: null },
    ],
    notices: [
      { id: 'N_PAST', fact: 'PAST', holder: 'H', to: 'Z', depart: 5, received: null, fragment: 'PAST' },
      { id: 'N_SOON', fact: 'SOON', holder: 'H', to: 'Z', depart: 15, received: 25, fragment: 'SOON' },
      { id: 'N_FUTURE', fact: 'FUTURE', holder: 'H', to: 'Z', depart: 25, received: null, fragment: 'FUTURE' },
      { id: 'N_UNSENT', fact: 'PAST', holder: 'H', to: 'Z', depart: 21, received: null, fragment: 'PAST' },
      { id: 'N_UNSENT_FUTURE', fact: 'FUTURE', holder: 'H', to: 'Z', depart: 26, received: null, fragment: 'FUTURE' },
    ],
  }), t.route));

  assert.equal(value.balances.x, 0);
  assert.deepEqual(value.facts.map((f) => f.id), ['PAST', 'SOON', 'LATE']);
  assert.equal(value.facts.find((f) => f.id === 'PAST').readerAt, null);
  assert.equal(value.facts.find((f) => f.id === 'SOON').readerAt, 18);
  assert.equal(value.facts.find((f) => f.id === 'LATE').readerAt, null, '截止后披露日期归一为 null');
  assert.ok(!value.facts.some((f) => f.id === 'FUTURE' || f.id.startsWith('FUT@')));
  // 只有已发且事实已发生的两条消息进入输出并查询路线。
  assert.deepEqual(value.notices.map((n) => n.id), ['N_PAST', 'N_SOON']);
  assert.equal(value.notices[0].arrival, 7);
  assert.equal(value.notices[0].received, null);
  assert.equal(value.notices[1].arrival, 17);
  assert.equal(value.notices[1].received, null, 'received=25 晚于截止 20，不得预告');
  assert.equal(t.calls.length, 2);
  assert.deepEqual(t.calls.map((c) => c.query.depart), [5, 15]);
  assert.ok(t.calls.every((c) => c.query.through === 20));
  const json = JSON.stringify(value);
  assert.ok(!json.includes('25'), '未来事实日/未来确收日不得出现');
  assert.ok(!json.includes('30'), '未来披露日/未来规则日不得出现');
});

test('版线隔离：六项任一不同即 scope；坏 edition 为 invalid；输出 edition 是值相等的新副本', () => {
  const fields = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];
  for (const field of fields) {
    // input 侧改动。
    bad(evolveHistory(makeAtlas(), makePast({
      through: 5, edition: ed({ [field]: `OTHER_${field}` }),
    }), travel(1).route), 'scope');
    // atlas 侧改动。
    const atlas = makeAtlas();
    atlas.edition = ed({ [field]: `OTHER_${field}` });
    bad(evolveHistory(atlas, makePast({ through: 5 }), travel(1).route), 'scope');
  }

  // edition 形状坏（不改字面值）一律 invalid。
  for (const mutate of [
    (e) => { delete e.anchors; },
    (e) => { e.book = ' '; },
    (e) => { e.line = ''; },
    (e) => { e.version = 3; },
    (e) => { e.extra = 'x'; },
    (e) => { e.world = ' W '; },
  ]) {
    const input = makePast({ through: 5 });
    mutate(input.edition);
    bad(evolveHistory(makeAtlas(), input, travel(1).route), 'invalid');
  }
  const badAtlas = makeAtlas();
  badAtlas.edition = { ...badAtlas.edition, book: '' };
  bad(evolveHistory(badAtlas, makePast({ through: 5 }), travel(1).route), 'invalid');

  const atlas = makeAtlas();
  const input = makePast({ through: 5 });
  const value = ok(evolveHistory(atlas, input, travel(1).route));
  assert.deepEqual(value.edition, ed());
  assert.notEqual(value.edition, atlas.edition);
  assert.notEqual(value.edition, input.edition);
  value.edition.book = 'MUTATED';
  assert.equal(atlas.edition.book, ED.book);
  assert.equal(input.edition.book, ED.book);
});

test('非正常端口：抛错/坏形状为 unavailable 且不泄露异常文本；合法失败码原样传播；非函数路由 invalid', () => {
  const input = makePast({
    through: 10,
    facts: [{ id: 'F', at: 5, place: 'X', text: 'PORT_EVENT', readerAt: null }],
    notices: [{ id: 'M', fact: 'F', holder: 'H', to: 'Z', depart: 5, received: null, fragment: 'PORT' }],
  });

  const thrown = evolveHistory(makeAtlas(), input, () => { throw new Error('SECRET_ROUTE_MESSAGE'); });
  bad(thrown, 'unavailable');
  assert.ok(!JSON.stringify(thrown).includes('SECRET'));

  for (const code of ['invalid', 'scope', 'stale', 'conflict', 'missing', 'blocked', 'declined', 'unavailable', 'limit']) {
    const result = evolveHistory(makeAtlas(), input, () => ({ ok: false, code }));
    assert.deepEqual(result, { ok: false, code });
  }

  const malformed = [
    () => null,
    () => 42,
    () => undefined,
    () => ({ ok: true }),
    () => ({ ok: true, value: null }),
    () => ({ ok: true, value: {} }),
    () => ({ ok: true, value: { arrival: '5', legs: [] } }),
    () => ({ ok: true, value: { arrival: 1.5, legs: [] } }),
    () => ({ ok: true, value: { arrival: -1, legs: [] } }),
    () => ({ ok: true, value: { arrival: 4, legs: [] } }), // 早于 depart=5
    () => ({ ok: false }),
    () => ({ ok: false, code: 'teapot' }),
    () => ({ ok: false, code: 7 }),
    () => ({ ok: 'yes', value: { arrival: 7, legs: [] } }),
    () => ({ get ok() { throw new Error('SECRET_GETTER'); } }),
    () => ({ ok: true, get value() { throw new Error('SECRET_GETTER'); } }),
  ];
  for (const route of malformed) {
    const result = evolveHistory(makeAtlas(), input, route);
    bad(result, 'unavailable');
    assert.ok(!JSON.stringify(result).includes('SECRET'));
  }

  for (const notFunction of [null, undefined, {}, 'route', 7]) {
    bad(evolveHistory(makeAtlas(), input, notFunction), 'invalid');
  }
});

test('输入冻结不变、route 每次收到全新副本、输出不与输入共享可改引用', () => {
  const atlas = makeAtlas();
  const input = makePast({
    through: 20,
    initial: { x: 0 },
    rules: [{ id: 'R', first: 1, last: 3, every: 1, key: 'x', delta: 1, place: 'X', text: 'RULE_TEXT' }],
    facts: [
      { id: 'F1', at: 5, place: 'X', text: 'BODY_ONE', readerAt: null },
      { id: 'F2', at: 6, place: 'Y', text: 'BODY_TWO', readerAt: null },
    ],
    notices: [
      { id: 'M1', fact: 'F1', holder: 'H1', to: 'Z', depart: 5, received: null, fragment: 'BODY' },
      { id: 'M2', fact: 'F2', holder: 'H2', to: 'X', depart: 6, received: null, fragment: 'BODY' },
    ],
  });
  const atlasBefore = structuredClone(atlas);
  const inputBefore = structuredClone(input);
  deepFreeze(atlas);
  deepFreeze(input);

  const seen = [];
  const route = (routeAtlas, query) => {
    seen.push({ routeAtlas, query });
    // 恶意路线：改写它收到的一切，并保留这些引用。
    routeAtlas.edition.book = 'ROUTE_BOOK';
    routeAtlas.places.push('EVIL_PLACE');
    routeAtlas.roads[0].days = 99;
    routeAtlas.roads.push({ id: 'EVIL_ROAD', from: 'X', to: 'Z', days: 1, open: 0, close: 1000 });
    query.edition.version = 'ROUTE_VERSION';
    query.from = 'EVIL_PLACE';
    query.to = 'EVIL_PLACE';
    query.depart = 999;
    query.through = 0;
    return { ok: true, value: { arrival: 7, legs: [] } };
  };

  const value = ok(evolveHistory(atlas, input, route));

  // 路线每次拿到的是全新对象，不指向输入或彼此。
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0].routeAtlas, atlas);
  assert.notEqual(seen[0].routeAtlas, seen[1].routeAtlas);
  assert.notEqual(seen[0].routeAtlas.edition, atlas.edition);
  assert.notEqual(seen[0].routeAtlas.places, atlas.places);
  assert.notEqual(seen[0].routeAtlas.roads, atlas.roads);
  assert.notEqual(seen[0].routeAtlas.roads[0], atlas.roads[0]);
  assert.notEqual(seen[0].query, seen[1].query);
  assert.notEqual(seen[0].query.edition, atlas.edition);
  assert.equal(seen[0].query.depart, 999, '看到的确实是路线改过的副本');

  // 输入（已冻结）丝毫未变；路线改写没有污染输出或后续消息参数。
  assert.deepEqual(atlas, atlasBefore);
  assert.deepEqual(input, inputBefore);
  assert.deepEqual(value.edition, ed());
  assert.equal(value.edition.book, ED.book);
  assert.equal(value.edition.version, ED.version);
  assert.equal(value.balances.x, 3);
  assert.equal(value.notices.length, 2);
  assert.deepEqual(value.notices.map((n) => [n.id, n.to, n.depart, n.arrival, n.received]), [
    ['M1', 'Z', 5, 7, null], ['M2', 'X', 6, 7, null],
  ]);
  assert.equal(value.facts.length, 5);

  // 输出全部是新对象/新数组。
  assert.notEqual(value.edition, atlas.edition);
  assert.notEqual(value.edition, input.edition);
  assert.notEqual(value.balances, input.initial);
  assert.notEqual(value.facts, input.facts);
  assert.notEqual(value.notices, input.notices);
  const outF1 = value.facts.find((f) => f.id === 'F1');
  assert.ok(outF1 !== undefined);
  assert.notEqual(outF1, input.facts[0]);
  assert.notEqual(value.notices[0], input.notices[0]);

  // 改输出不回头影响输入。
  value.edition.book = 'MUTATED';
  value.balances.x = 123;
  outF1.text = 'MUTATED';
  value.notices[0].to = 'MUTATED';
  assert.deepEqual(atlas, atlasBefore);
  assert.deepEqual(input, inputBefore);
});

test('坏形状与非法引用：规则/初值/事实/消息的缺项、乱型、越界与坏地点一律拒绝', () => {
  const validInput = () => makePast({
    through: 10,
    initial: { x: 0 },
    rules: [{ id: 'R', first: 1, last: 1, every: 1, key: 'x', delta: 1, place: 'X', text: 'RULE_TXT' }],
    facts: [{ id: 'F', at: 2, place: 'X', text: 'FACT_TXT', readerAt: null }],
    notices: [{ id: 'N', fact: 'F', holder: 'H', to: 'Z', depart: 2, received: null, fragment: 'FACT' }],
  });
  ok(evolveHistory(makeAtlas(), validInput(), travel(1).route));

  const cases = [
    ['rule every 0', (i) => { i.rules[0].every = 0; }],
    ['rule every 1.5', (i) => { i.rules[0].every = 1.5; }],
    ['rule first negative', (i) => { i.rules[0].first = -1; }],
    ['rule first > last', (i) => { i.rules[0].first = 5; i.rules[0].last = 4; }],
    ['rule last non-integer', (i) => { i.rules[0].last = 1.5; }],
    ['rule delta fractional', (i) => { i.rules[0].delta = 1.5; }],
    ['rule delta unsafe', (i) => { i.rules[0].delta = 2 ** 53; }],
    ['rule key not in initial', (i) => { i.rules[0].key = 'missing'; }],
    ['rule when key not in initial', (i) => { i.rules[0].when = { key: 'missing', min: 0 }; }],
    ['rule when min fractional', (i) => { i.rules[0].when = { key: 'x', min: 1.5 }; }],
    ['rule when min unsafe', (i) => { i.rules[0].when = { key: 'x', min: 2 ** 53 }; }],
    ['rule when not object', (i) => { i.rules[0].when = 5; }],
    ['rule when extra key', (i) => { i.rules[0].when = { key: 'x', min: 0, extra: 1 }; }],
    ['rule when missing min', (i) => { i.rules[0].when = { key: 'x' }; }],
    ['rule place unknown', (i) => { i.rules[0].place = 'NOWHERE'; }],
    ['rule text empty', (i) => { i.rules[0].text = ''; }],
    ['rule text blank', (i) => { i.rules[0].text = '   '; }],
    ['rule id empty', (i) => { i.rules[0].id = ''; }],
    ['rule id untrimmed', (i) => { i.rules[0].id = 'R '; }],
    ['rule extra key', (i) => { i.rules[0].extra = 1; }],
    ['rule missing every', (i) => { delete i.rules[0].every; }],
    ['rule accessor field', (i) => { Object.defineProperty(i.rules[0], 'id', { enumerable: true, get: () => 'R' }); }],
    ['rules not array', (i) => { i.rules = {}; }],
    ['initial null', (i) => { i.initial = null; }],
    ['initial array', (i) => { i.initial = []; }],
    ['initial fractional', (i) => { i.initial.x = 0.5; }],
    ['initial string', (i) => { i.initial.x = '0'; }],
    ['initial unsafe', (i) => { i.initial.x = 2 ** 53; }],
    ['through negative', (i) => { i.through = -1; }],
    ['through fractional', (i) => { i.through = 0.5; }],
    ['through string', (i) => { i.through = '10'; }],
    ['through unsafe', (i) => { i.through = 2 ** 53; }],
    ['through missing', (i) => { delete i.through; }],
    ['input extra key', (i) => { i.extra = 1; }],
    ['facts not array', (i) => { i.facts = 'none'; }],
    ['fact at negative', (i) => { i.facts[0].at = -1; }],
    ['fact at fractional', (i) => { i.facts[0].at = 1.5; }],
    ['fact place unknown', (i) => { i.facts[0].place = 'NOWHERE'; }],
    ['fact text empty', (i) => { i.facts[0].text = ''; }],
    ['fact id empty', (i) => { i.facts[0].id = ''; }],
    ['fact readerAt wrong type', (i) => { i.facts[0].readerAt = 'tomorrow'; }],
    ['fact readerAt negative', (i) => { i.facts[0].readerAt = -1; }],
    ['fact readerAt fractional', (i) => { i.facts[0].readerAt = 2.5; }],
    ['fact readerAt missing', (i) => { delete i.facts[0].readerAt; }],
    ['fact extra key', (i) => { i.facts[0].extra = 1; }],
    ['notices not array', (i) => { i.notices = {}; }],
    ['notice to unknown place', (i) => { i.notices[0].to = 'NOWHERE'; }],
    ['notice depart negative', (i) => { i.notices[0].depart = -1; }],
    ['notice depart fractional', (i) => { i.notices[0].depart = 1.5; }],
    ['notice received negative', (i) => { i.notices[0].received = -1; }],
    ['notice received fractional', (i) => { i.notices[0].received = 1.5; }],
    ['notice fragment empty', (i) => { i.notices[0].fragment = ''; }],
    ['notice fragment blank', (i) => { i.notices[0].fragment = '   '; }],
    ['notice fragment wrong type', (i) => { i.notices[0].fragment = 5; }],
    ['notice fact id empty', (i) => { i.notices[0].fact = ''; }],
    ['notice holder empty', (i) => { i.notices[0].holder = ''; }],
    ['notice id empty', (i) => { i.notices[0].id = ''; }],
    ['notice extra key', (i) => { i.notices[0].extra = 1; }],
    ['notice missing received', (i) => { delete i.notices[0].received; }],
  ];
  for (const [label, mutate] of cases) {
    const input = validInput();
    mutate(input);
    const result = evolveHistory(makeAtlas(), input, travel(1).route);
    assert.equal(result?.ok, false, `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.code, 'invalid', label);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], label);
  }

  // 更外层的乱型。
  bad(evolveHistory(makeAtlas(), null, travel(1).route), 'invalid');
  bad(evolveHistory(makeAtlas(), undefined, travel(1).route), 'invalid');
  bad(evolveHistory(null, validInput(), travel(1).route), 'invalid');
  bad(evolveHistory(undefined, validInput(), travel(1).route), 'invalid');
});

test('负数 delta 与条件回落：余额可降为负，when 在之后的触发日会由真变假', () => {
  const rules = [
    { id: 'DROP', first: 1, last: 5, every: 1, key: 'a', delta: -2, place: 'X', text: 'DROP' },
    {
      id: 'NEED', first: 1, last: 5, every: 1, key: 'b', delta: 1, place: 'X', text: 'NEED',
      when: { key: 'a', min: 4 },
    },
  ];
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 5, initial: { a: 5, b: 0 }, rules,
  }), travel(1).route));

  assert.deepEqual(value.balances, { a: -5, b: 1 });
  assert.deepEqual(value.facts.filter((f) => f.id.startsWith('DROP@')).map((f) => f.id), [
    'DROP@1', 'DROP@2', 'DROP@3', 'DROP@4', 'DROP@5',
  ]);
  // 第 1 日日初 a=5 成立；第 2 日日初 a=3 不再成立。
  assert.deepEqual(value.facts.filter((f) => f.id.startsWith('NEED@')).map((f) => f.id), ['NEED@1']);
  assert.equal(value.facts.length, 6);
});

test('安全整数边界：日末溢出拒绝；同日正负 delta 精确合计；极大日号仍按触发日推进', () => {
  const maxSafe = Number.MAX_SAFE_INTEGER;
  const minSafe = Number.MIN_SAFE_INTEGER;
  const single = (initial, delta) => makePast({
    through: 1,
    initial,
    rules: [{ id: 'R', first: 1, last: 1, every: 1, key: 'a', delta, place: 'X', text: 'R' }],
  });
  // 上溢/下溢。
  bad(evolveHistory(makeAtlas(), single({ a: maxSafe }, 1), travel(1).route), 'conflict');
  bad(evolveHistory(makeAtlas(), single({ a: minSafe }, -1), travel(1).route), 'conflict');
  bad(evolveHistory(makeAtlas(), single({ a: maxSafe }, maxSafe), travel(1).route), 'conflict');
  bad(evolveHistory(makeAtlas(), single({ a: minSafe }, -maxSafe), travel(1).route), 'conflict');

  // 同日合计：若按规则输入顺序逐个落账会先溢出，但日末精确合计落在安全范围内。
  const rules = [
    { id: 'PLUS', first: 1, last: 1, every: 1, key: 'a', delta: 5, place: 'X', text: 'PLUS' },
    { id: 'MINUS', first: 1, last: 1, every: 1, key: 'a', delta: -5, place: 'X', text: 'MINUS' },
  ];
  for (const start of [maxSafe - 1, minSafe + 1]) {
    const value = ok(evolveHistory(makeAtlas(), makePast({
      through: 1, initial: { a: start }, rules,
    }), travel(1).route));
    assert.equal(value.balances.a, start);
    assert.equal(value.facts.length, 2);
  }

  // 日号接近 MAX_SAFE_INTEGER：不按日空跑、不溢出。
  const edge = ok(evolveHistory(makeAtlas(), makePast({
    through: maxSafe,
    initial: { x: 0 },
    rules: [{ id: 'EDGE', first: maxSafe - 1, last: maxSafe, every: 1, key: 'x', delta: 1, place: 'X', text: 'EDGE_DAY' }],
  }), travel(1).route));
  assert.equal(edge.balances.x, 2);
  assert.deepEqual(edge.facts.map((f) => [f.id, f.at]), [
    [`EDGE@${maxSafe - 1}`, maxSafe - 1], [`EDGE@${maxSafe}`, maxSafe],
  ]);
});

test('超限返回 limit：规则数、触发数、事实总数、显式事实数、消息数各有明确上限', () => {
  // 规则数 > 1000（均未触发）。
  const manyRules = Array.from({ length: 1001 }, (_, i) => ({
    id: `R${i}`, first: 1, last: 1, every: 1, key: 'x', delta: 1, place: 'X', text: 'T',
  }));
  bad(evolveHistory(makeAtlas(), makePast({
    through: 0, initial: { x: 0 }, rules: manyRules,
  }), travel(1).route), 'limit');

  // 触发数 > 10000：按算术级数在展开前拒绝，不逐日枚举。
  bad(evolveHistory(makeAtlas(), makePast({
    through: 10000,
    initial: { x: 0 },
    rules: [{ id: 'SPAM', first: 0, last: 10000, every: 1, key: 'x', delta: 1, place: 'X', text: 'SPAM' }],
  }), travel(1).route), 'limit');
  bad(evolveHistory(makeAtlas(), makePast({
    through: Number.MAX_SAFE_INTEGER,
    initial: { x: 0 },
    rules: [{ id: 'HUGE', first: 0, last: Number.MAX_SAFE_INTEGER, every: 1, key: 'x', delta: 0, place: 'X', text: 'HUGE' }],
  }), travel(1).route), 'limit');

  // 恰好 10000 次触发可以完成；再加 1 条显式事实即超过输出事实上限 10000。
  const boundaryRules = [{ id: 'MAX', first: 0, last: 9999, every: 1, key: 'x', delta: 1, place: 'X', text: 'MAXED' }];
  const boundary = ok(evolveHistory(makeAtlas(), makePast({
    through: 9999, initial: { x: 0 }, rules: boundaryRules,
  }), travel(1).route));
  assert.equal(boundary.facts.length, 10000);
  assert.equal(boundary.balances.x, 10000);
  bad(evolveHistory(makeAtlas(), makePast({
    through: 9999,
    initial: { x: 0 },
    rules: boundaryRules,
    facts: [{ id: 'EXTRA', at: 0, place: 'X', text: 'EXTRA_FACT', readerAt: null }],
  }), travel(1).route), 'limit');

  // 显式事实数组 > 10000。
  const manyFacts = Array.from({ length: 10001 }, (_, i) => ({
    id: `E${i}`, at: 0, place: 'X', text: 'T', readerAt: null,
  }));
  bad(evolveHistory(makeAtlas(), makePast({
    through: 10, facts: manyFacts,
  }), travel(1).route), 'limit');

  // 消息数 > 5000：限流发生在任何路线调用之前。
  const manyNotices = Array.from({ length: 5001 }, (_, i) => ({
    id: `N${i}`, fact: 'F', holder: 'H', to: 'Z', depart: 1, received: null, fragment: 'BODY',
  }));
  const t = travel(1);
  bad(evolveHistory(makeAtlas(), makePast({
    through: 10,
    initial: { x: 0 },
    facts: [{ id: 'F', at: 1, place: 'X', text: 'NOTICE_BODY', readerAt: null }],
    notices: manyNotices,
  }), t.route), 'limit');
  assert.equal(t.calls.length, 0);
});

test('规则产出事实可被消息引用：片段取自规则原文、from 取规则地点、同事实分送不同人', () => {
  const t = travel(2);
  const value = ok(evolveHistory(makeAtlas(), makePast({
    through: 20,
    initial: { x: 0 },
    rules: [{
      id: 'R', first: 10, last: 10, every: 1, key: 'x', delta: 1,
      place: 'Y', text: 'HELLO THE WORLD',
    }],
    notices: [
      { id: 'N1', fact: 'R@10', holder: 'P1', to: 'Z', depart: 10, received: 12, fragment: 'THE WORLD' },
      { id: 'N2', fact: 'R@10', holder: 'P2', to: 'X', depart: 10, received: null, fragment: 'HELLO' },
    ],
  }), t.route));

  assert.equal(value.balances.x, 1);
  assert.deepEqual(value.facts.map((f) => [f.id, f.at, f.place, f.text, f.readerAt]), [
    ['R@10', 10, 'Y', 'HELLO THE WORLD', null],
  ]);
  assert.deepEqual(value.notices.map((n) => [n.id, n.fact, n.holder, n.to, n.arrival, n.received]), [
    ['N1', 'R@10', 'P1', 'Z', 12, 12],
    ['N2', 'R@10', 'P2', 'X', 12, null],
  ]);
  assert.equal(t.calls.length, 2);
  assert.deepEqual(t.calls[0].query, { edition: ed(), from: 'Y', to: 'Z', depart: 10, through: 20 });
  assert.deepEqual(t.calls[1].query, { edition: ed(), from: 'Y', to: 'X', depart: 10, through: 20 });
});

test('余额保留全部初始键：未用键、零、负数与 __proto__ 自有键互不干扰', () => {
  const initial = JSON.parse('{"__proto__":1,"untouched":7,"zero":0,"neg":-3}');
  const input = makePast({
    through: 2,
    initial,
    rules: [{ id: 'BUMP', first: 1, last: 1, every: 1, key: 'untouched', delta: 1, place: 'X', text: 'BUMP' }],
  });
  const value = ok(evolveHistory(makeAtlas(), input, travel(1).route));

  assert.equal(Object.getPrototypeOf(value.balances), Object.prototype);
  assert.ok(Object.hasOwn(value.balances, '__proto__'));
  assert.equal(Object.getOwnPropertyDescriptor(value.balances, '__proto__').value, 1);
  assert.equal(value.balances.untouched, 8);
  assert.equal(value.balances.zero, 0);
  assert.equal(value.balances.neg, -3);
  assert.deepEqual(Object.keys(value.balances), ['__proto__', 'untouched', 'zero', 'neg']);
  assert.notEqual(value.balances, initial);
  assert.deepEqual(value.facts.map((f) => f.id), ['BUMP@1']);
});
