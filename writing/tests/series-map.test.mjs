/**
 * D1 地图通行与时令的独立测试。
 *
 * 只导入本线编译后的 ../dist/domain/series-map.js；全部为自造编号与数据，不读
 * 任务目录、样例文件、其它线或旧源码来推导预期。
 * 覆盖：同地无腿、有向路、窗口首尾、起点与中转等候、半路换季、through 含当天、
 * 等待后同日少腿、同腿数的 UTF-16 路序列、同节点多个有效标签、不可达、坏外形与
 * 坏范围、异版、溢出边界、规模与上限、重排、只改一条路、输入只读与输出隔离、环。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as mapModule from '../dist/domain/series-map.js';
import { findRoute } from '../dist/domain/series-map.js';

const EDITION = Object.freeze({
  workspace: 'WORK',
  book: 'BOOK',
  line: 'MAIN',
  version: 'VER',
  world: 'WORLD',
  anchors: 'ANCHOR',
});
const EDITION_FIELDS = ['workspace', 'book', 'line', 'version', 'world', 'anchors'];

function road(id, from, to, days, open = 0, close = 1000) {
  return { id, from, to, days, open, close };
}

function atlas(places, roads, edition = EDITION) {
  return { edition, places, roads };
}

function journey(overrides = {}) {
  return { edition: EDITION, from: 'S', to: 'T', depart: 0, through: 1000, ...overrides };
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/** 成功时顶层只能有 ok/value 两键。 */
function takeOk(result) {
  assert.ok(result !== null && typeof result === 'object' && result.ok === true, `应成功：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'value'], '成功结果只含 ok/value');
  return result.value;
}

/** 失败时只能有 ok/code 两键，且 code 精确。 */
function expectFailure(result, code) {
  assert.deepEqual(result, { ok: false, code });
}

function expectUnreachable(result) {
  assert.deepEqual(result, { ok: true, value: { arrival: null, legs: [] } });
}

/**
 * 校验成功路线：只含 arrival/legs；每腿只含 road/leave/arrive；腿数、路序列、
 * 正耗日、逐腿衔接、末腿抵达日都须相符。
 */
function expectRoute(result, arrival, roadIds) {
  const value = takeOk(result);
  assert.deepEqual(Object.keys(value).sort(), ['arrival', 'legs'], '路线只含 arrival/legs');
  assert.equal(value.arrival, arrival, '抵达日不符');
  assert.ok(Array.isArray(value.legs), 'legs 应为数组');
  assert.deepEqual(value.legs.map((leg) => leg.road), roadIds, '所选路序列不符');
  for (const leg of value.legs) {
    assert.deepEqual(Object.keys(leg).sort(), ['arrive', 'leave', 'road'], '每腿只含 road/leave/arrive');
    assert.equal(Number.isSafeInteger(leg.leave), true, 'leave 应为安全整数');
    assert.equal(Number.isSafeInteger(leg.arrive), true, 'arrive 应为安全整数');
    assert.ok(leg.leave >= 0 && leg.leave < leg.arrive, '耗日须为正、出发日非负');
  }
  for (let index = 1; index < value.legs.length; index += 1) {
    assert.ok(
      value.legs[index].leave >= value.legs[index - 1].arrive,
      '下一腿不得早于上一腿抵达（中转点可等候）',
    );
  }
  if (value.legs.length > 0) {
    assert.equal(value.legs[value.legs.length - 1].arrive, arrival, '末腿抵达日必须等于 arrival');
  }
  assert.equal(value.legs.length, roadIds.length, '腿数应与路序列长度一致');
  return value;
}

test('有向路：顺向可走、未给反向不自动返回、显式反向路可用', () => {
  const graph = atlas(['A', 'B', 'C'], [
    road('r1', 'A', 'B', 2, 0, 10),
    road('r2', 'B', 'C', 3, 0, 10),
    road('r4', 'B', 'A', 4, 0, 10),
  ]);
  const value = expectRoute(
    findRoute(graph, { edition: EDITION, from: 'A', to: 'C', depart: 1, through: 10 }),
    6,
    ['r1', 'r2'],
  );
  assert.deepEqual(value.legs, [
    { road: 'r1', leave: 1, arrive: 3 },
    { road: 'r2', leave: 3, arrive: 6 },
  ]);
  // C 无出路，A→C 的反向路径并不存在；B→A 只有显式 r4 时才可走。
  expectUnreachable(findRoute(graph, { edition: EDITION, from: 'C', to: 'A', depart: 0, through: 100 }));
  expectRoute(
    findRoute(graph, { edition: EDITION, from: 'B', to: 'A', depart: 2, through: 10 }),
    6,
    ['r4'],
  );
});

test('首尾同地：当日到、无腿；depart > through 则不可达', () => {
  const graph = atlas(['A', 'B'], [
    road('loop', 'A', 'A', 1, 0, 100),
    road('ab', 'A', 'B', 1, 0, 100),
  ]);
  const ask = (from, to, depart, through) =>
    findRoute(graph, { edition: EDITION, from, to, depart, through });

  // 即使有自环路，同地也不走腿：抵达日就是出发日；through 含当天。
  expectRoute(ask('A', 'A', 7, 7), 7, []);
  expectRoute(ask('A', 'A', 0, 0), 0, []);
  expectRoute(ask('A', 'A', 7, 100), 7, []);
  expectRoute(ask('B', 'B', 5, 5), 5, []);
  // depart 晚于 through：同地也不可达，但仍是成功值。
  expectUnreachable(ask('A', 'A', 8, 7));
  expectUnreachable(ask('A', 'A', 5, 4));
});

test('窗口：open 前可等候，恰在 open 出发、恰在 close 抵达；两侧越界不可用', () => {
  const make = (open, close) => atlas(['A', 'B'], [road('r', 'A', 'B', 3, open, close)]);
  const ask = (graph, depart, through) =>
    findRoute(graph, { edition: EDITION, from: 'A', to: 'B', depart, through });
  const expected = [{ road: 'r', leave: 5, arrive: 8 }];
  const exact = make(5, 8);

  // depart=0/4 都先等到 open=5；depart=5 恰在 open 出发；arrive=8 恰在 close。
  assert.deepEqual(expectRoute(ask(exact, 0, 8), 8, ['r']).legs, expected);
  assert.deepEqual(expectRoute(ask(exact, 4, 8), 8, ['r']).legs, expected);
  assert.deepEqual(expectRoute(ask(exact, 5, 8), 8, ['r']).legs, expected);
  // depart=6：leave=6，arrive=9 > close=8（只差一天也不可用）。
  expectUnreachable(ask(exact, 6, 100));
  // 最早抵达 8，晚于 through=7。
  expectUnreachable(ask(exact, 0, 7));
  // close 提前一天：leave=5，arrive=8 > 7。
  expectUnreachable(ask(make(5, 7), 0, 100));
  // open 推迟一天：leave=6，arrive=9 > 8。
  expectUnreachable(ask(make(6, 8), 0, 100));
  // open == close 形状合法，但容不下正耗日：是成功不可达，不是 invalid。
  expectUnreachable(ask(make(5, 5), 0, 100));
});

test('中转可等候；窗口关闭后不能靠分段或途中换季绕过', () => {
  const build = (firstClose) => atlas(['A', 'B', 'C'], [
    road('r1', 'A', 'B', 2, 0, firstClose),
    road('r2', 'B', 'C', 2, 10, 20),
    // 出发时窗口开着（0..5），但 6 日行程抵达 6 日已越过 close=5，整段不可用。
    road('direct', 'A', 'C', 6, 0, 5),
  ]);
  const ask = (graph, depart, through = 20) =>
    findRoute(graph, { edition: EDITION, from: 'A', to: 'C', depart, through });

  assert.deepEqual(expectRoute(ask(build(4), 0, 20), 12, ['r1', 'r2']).legs, [
    { road: 'r1', leave: 0, arrive: 2 },
    { road: 'r2', leave: 10, arrive: 12 },
  ]);
  // depart=3：r1 需 leave=3、arrive=5，但它在第 4 日关闭；r2 只能到 B 再等，
  // direct 也要到第 9 日才到而窗口第 5 日已关；不能半路换季 → 不可达。
  expectUnreachable(ask(build(4), 3, 20));
  expectUnreachable(ask(build(4), 3, 100));
  // 只把 r1 的关闭日从 4 改到 5：同一出发日重新可达，r2 仍在 B 等到第 10 日。
  assert.deepEqual(expectRoute(ask(build(5), 3, 20), 12, ['r1', 'r2']).legs, [
    { road: 'r1', leave: 3, arrive: 5 },
    { road: 'r2', leave: 10, arrive: 12 },
  ]);
  expectUnreachable(ask(build(5), 3, 11));
});

test('through 含当天：抵达恰为 through 可，晚一日不可；depart > through 是不可达成功', () => {
  const graph = atlas(['A', 'B', 'C'], [
    road('AB', 'A', 'B', 2, 0, 100),
    road('BC', 'B', 'C', 3, 0, 100),
    road('AC', 'A', 'C', 10, 0, 100),
  ]);
  const ask = (from, to, depart, through) =>
    findRoute(graph, { edition: EDITION, from, to, depart, through });

  assert.deepEqual(expectRoute(ask('A', 'C', 0, 5), 5, ['AB', 'BC']).legs, [
    { road: 'AB', leave: 0, arrive: 2 },
    { road: 'BC', leave: 2, arrive: 5 },
  ]);
  expectUnreachable(ask('A', 'C', 0, 4));
  assert.deepEqual(expectRoute(ask('A', 'B', 0, 2), 2, ['AB']).legs, [
    { road: 'AB', leave: 0, arrive: 2 },
  ]);
  expectUnreachable(ask('A', 'B', 0, 1));
  expectUnreachable(ask('A', 'C', 10, 5));
  expectUnreachable(ask('A', 'C', 6, 5));
  expectUnreachable(ask('A', 'C', 0, 0));
});

test('等待后同日抵达：早到但多腿的标签不能挤掉晚到少腿的路线', () => {
  const graph = atlas(['S', 'X', 'Y', 'B', 'T'], [
    road('SX', 'S', 'X', 1, 0, 100),
    road('XY', 'X', 'Y', 1, 0, 100),
    road('YB', 'Y', 'B', 1, 0, 100),
    road('SB', 'S', 'B', 4, 0, 100),
    road('BT', 'B', 'T', 1, 10, 20),
  ]);
  const ask = (through) =>
    findRoute(graph, { edition: EDITION, from: 'S', to: 'T', depart: 0, through });

  // SX→XY→YB 第 3 日到 B（3 腿）；SB 第 4 日到 B（1 腿）。两者都等到第 10 日
  // 走 BT，第 11 日到 T：同日优先腿数少，取 2 腿的 SB→BT，而非早到多腿的 4 腿路。
  assert.deepEqual(expectRoute(ask(11), 11, ['SB', 'BT']).legs, [
    { road: 'SB', leave: 0, arrive: 4 },
    { road: 'BT', leave: 10, arrive: 11 },
  ]);
  expectUnreachable(ask(10));
});

test('同日同腿数按完整路 ID 序列逐个作 UTF-16 比较（非 localeCompare、非拼接字符串）', () => {
  const direct = (ids) => atlas(['S', 'T'], ids.map((id) => road(id, 'S', 'T', 5, 0, 100)));
  const ask = (graph) =>
    findRoute(graph, { edition: EDITION, from: 'S', to: 'T', depart: 0, through: 5 });

  // UTF-16 码元：'Z'(90) < 'a'(97)；'1'(49) < '2'(50)，所以 '10' < '2'。
  assert.deepEqual(expectRoute(ask(direct(['a', 'Z'])), 5, ['Z']).legs, [
    { road: 'Z', leave: 0, arrive: 5 },
  ]);
  assert.deepEqual(expectRoute(ask(direct(['2', '10'])), 5, ['10']).legs, [
    { road: '10', leave: 0, arrive: 5 },
  ]);

  // ['A','Z'] 与 ['AA','B'] 同日同腿数：逐个比较时 'A' 是 'AA' 的前缀，故 ['A','Z'] 胜。
  // 若先拼成一个字符串（'AZ' 对 'AAB'，第二字符 'Z' > 'A'）会错误地选 ['AA','B']。
  const split = atlas(['S', 'M', 'N', 'T'], [
    road('AA', 'S', 'N', 1, 0, 100),
    road('B', 'N', 'T', 1, 0, 100),
    road('A', 'S', 'M', 1, 0, 100),
    road('Z', 'M', 'T', 1, 0, 100),
  ]);
  assert.deepEqual(
    expectRoute(
      findRoute(split, { edition: EDITION, from: 'S', to: 'T', depart: 0, through: 2 }),
      2,
      ['A', 'Z'],
    ).legs,
    [
      { road: 'A', leave: 0, arrive: 1 },
      { road: 'Z', leave: 1, arrive: 2 },
    ],
  );
});

test('同日先比腿数：1 腿的 Z 胜过 2 腿且以更小 ID 开头的 A1→A2', () => {
  const graph = atlas(['S', 'M', 'T'], [
    road('A1', 'S', 'M', 1, 0, 100),
    road('A2', 'M', 'T', 2, 0, 100),
    road('Z', 'S', 'T', 3, 0, 100),
  ]);
  assert.deepEqual(
    expectRoute(
      findRoute(graph, { edition: EDITION, from: 'S', to: 'T', depart: 0, through: 3 }),
      3,
      ['Z'],
    ).legs,
    [{ road: 'Z', leave: 0, arrive: 3 }],
  );
});

test('同一节点多个有效标签：同腿数下晚到但路序列更小的路线可胜出', () => {
  const graph = atlas(['S', 'P', 'Q', 'B', 'T'], [
    road('B1', 'S', 'P', 1, 0, 100),
    road('Z1', 'P', 'B', 1, 0, 100),
    road('A1', 'S', 'Q', 1, 0, 100),
    road('A2', 'Q', 'B', 2, 0, 100),
    road('T1', 'B', 'T', 1, 5, 100),
  ]);
  // B1→Z1 第 2 日到 B，A1→A2 第 3 日到 B（均 2 腿）；两者都等至第 5 日走 T1，
  // 第 6 日到 T。若每节点只留最早到的一条会留下 B1→Z1；但 ['A1','A2','T1']
  // 的完整路序列更小，必须让后到但同腿数、序列更小的标签参与裁决。
  assert.deepEqual(
    expectRoute(
      findRoute(graph, { edition: EDITION, from: 'S', to: 'T', depart: 0, through: 6 }),
      6,
      ['A1', 'A2', 'T1'],
    ).legs,
    [
      { road: 'A1', leave: 0, arrive: 1 },
      { road: 'A2', leave: 1, arrive: 3 },
      { road: 'T1', leave: 5, arrive: 6 },
    ],
  );
});

test('连不上是成功且 {arrival:null, legs:[]}：无路、仅反路、窗口错过、through 太早', () => {
  const graph = atlas(['A', 'B', 'C'], [
    road('AB', 'A', 'B', 1, 0, 3),
    road('BC', 'B', 'C', 1, 5, 6),
  ]);
  const ask = (from, to, depart, through) =>
    findRoute(graph, { edition: EDITION, from, to, depart, through });

  assert.deepEqual(expectRoute(ask('A', 'C', 0, 100), 6, ['AB', 'BC']).legs, [
    { road: 'AB', leave: 0, arrive: 1 },
    { road: 'BC', leave: 5, arrive: 6 },
  ]);
  // depart=3 时 AB 需 leave=3、arrive=4，已晚于 close=3。
  expectUnreachable(ask('A', 'C', 3, 100));
  // 无自动反向：C→A 无路；B→A 反向未给。
  expectUnreachable(ask('C', 'A', 0, 100));
  expectUnreachable(ask('B', 'A', 0, 100));
  // 最早抵达 6，晚于 through=5。
  expectUnreachable(ask('A', 'C', 0, 5));
  // 完全没有路：仍是成功不可达。
  expectUnreachable(
    findRoute(atlas(['A', 'B'], []), { edition: EDITION, from: 'A', to: 'B', depart: 0, through: 100 }),
  );
});

test('坏形状与坏范围一律 invalid，失败只含 {ok:false, code}', () => {
  const validQuery = () => ({ edition: { ...EDITION }, from: 'A', to: 'B', depart: 0, through: 10 });
  const validAtlas = () => ({
    edition: { ...EDITION },
    places: ['A', 'B'],
    roads: [road('r', 'A', 'B', 1, 0, 10)],
  });

  // 非记录、数组、原始值：atlas 与 query 两侧都拒绝，不抛异常。
  for (const bad of [null, undefined, [], 'atlas', 7, true]) {
    expectFailure(findRoute(bad, validQuery()), 'invalid');
    expectFailure(findRoute(validAtlas(), bad), 'invalid');
  }

  // atlas 字段坏、places 坏、edition 六项缺失/类型坏/空串/首尾空白。
  const atlasCases = [];
  atlasCases.push((a) => { delete a.places; });
  atlasCases.push((a) => { a.places = null; });
  atlasCases.push((a) => { a.places = {}; });
  atlasCases.push((a) => { a.places = 'A'; });
  atlasCases.push((a) => { a.places = []; });
  atlasCases.push((a) => { a.places = ['A', 'A']; });
  atlasCases.push((a) => { a.places = ['A', 1]; });
  atlasCases.push((a) => { a.places = ['A', null]; });
  atlasCases.push((a) => { a.places = ['A', '']; });
  atlasCases.push((a) => { delete a.roads; });
  atlasCases.push((a) => { a.roads = null; });
  atlasCases.push((a) => { a.roads = {}; });
  atlasCases.push((a) => { a.roads = ['r']; });
  atlasCases.push((a) => { delete a.edition; });
  atlasCases.push((a) => { a.edition = null; });
  atlasCases.push((a) => { a.edition = []; });
  for (const field of EDITION_FIELDS) {
    atlasCases.push((a) => { a.edition[field] = ''; });
    atlasCases.push((a) => { a.edition[field] = ' x'; });
    atlasCases.push((a) => { a.edition[field] = 'x '; });
    atlasCases.push((a) => { a.edition[field] = '   '; });
    atlasCases.push((a) => { a.edition[field] = 7; });
    atlasCases.push((a) => { delete a.edition[field]; });
  }
  for (const mutate of atlasCases) {
    const graph = validAtlas();
    mutate(graph);
    expectFailure(findRoute(graph, validQuery()), 'invalid');
  }

  // 路记录本身坏、端点坏、耗日/窗口坏、范围反了。
  for (const bad of [null, 7, 'r', [], {}]) {
    const graph = validAtlas();
    graph.roads = [bad];
    expectFailure(findRoute(graph, validQuery()), 'invalid');
  }
  const roadBad = [];
  roadBad.push((r) => { delete r.id; });
  roadBad.push((r) => { r.id = 7; });
  roadBad.push((r) => { r.id = ''; });
  roadBad.push((r) => { delete r.from; });
  roadBad.push((r) => { r.from = 7; });
  roadBad.push((r) => { r.from = 'Z'; });
  roadBad.push((r) => { delete r.to; });
  roadBad.push((r) => { r.to = 7; });
  roadBad.push((r) => { r.to = ''; });
  roadBad.push((r) => { r.to = 'Z'; });
  roadBad.push((r) => { delete r.days; });
  for (const days of [0, -1, 1.5, Number.NaN, Infinity, -Infinity, '1', Number.MAX_SAFE_INTEGER + 1]) {
    roadBad.push((r) => { r.days = days; });
  }
  for (const open of [-1, 1.5, Number.NaN, Infinity, '0', Number.MAX_SAFE_INTEGER + 1]) {
    roadBad.push((r) => { r.open = open; });
  }
  for (const close of [-1, 1.5, Number.NaN, Infinity, '10', Number.MAX_SAFE_INTEGER + 1]) {
    roadBad.push((r) => { r.close = close; });
  }
  roadBad.push((r) => { delete r.open; });
  roadBad.push((r) => { delete r.close; });
  roadBad.push((r) => { r.open = 6; r.close = 5; });
  for (const mutate of roadBad) {
    const graph = validAtlas();
    mutate(graph.roads[0]);
    expectFailure(findRoute(graph, validQuery()), 'invalid');
  }
  // 路编号必须唯一（即使另一条路的其它字段都合法）。
  const duplicate = validAtlas();
  duplicate.roads.push(road('r', 'B', 'A', 1, 0, 10));
  expectFailure(findRoute(duplicate, validQuery()), 'invalid');
  // places 必须唯一（即使查询只用到另一个有效地点）。
  const dupPlaces = validAtlas();
  dupPlaces.places = ['A', 'B', 'B'];
  expectFailure(findRoute(dupPlaces, validQuery()), 'invalid');

  // query：端点缺失/不存在/类型坏，depart/through 负、分数、非有限、非安全整数、字符串。
  const queryBad = [];
  queryBad.push((q) => { delete q.from; });
  queryBad.push((q) => { q.from = 7; });
  queryBad.push((q) => { q.from = ''; });
  queryBad.push((q) => { q.from = 'Z'; });
  queryBad.push((q) => { delete q.to; });
  queryBad.push((q) => { q.to = null; });
  queryBad.push((q) => { q.to = ''; });
  queryBad.push((q) => { q.to = 'Z'; });
  queryBad.push((q) => { delete q.depart; });
  for (const depart of [-1, 1.5, Number.NaN, Infinity, '0', Number.MAX_SAFE_INTEGER + 1]) {
    queryBad.push((q) => { q.depart = depart; });
  }
  queryBad.push((q) => { delete q.through; });
  for (const through of [-1, 1.5, Number.NaN, Infinity, '10', Number.MAX_SAFE_INTEGER + 1]) {
    queryBad.push((q) => { q.through = through; });
  }
  queryBad.push((q) => { delete q.edition; });
  queryBad.push((q) => { q.edition = null; });
  queryBad.push((q) => { q.edition = {}; });
  for (const mutate of queryBad) {
    const q = validQuery();
    mutate(q);
    expectFailure(findRoute(validAtlas(), q), 'invalid');
  }
});

test('版线：六项逐一精确一致；任一项不同为 scope；空串/首尾空白为 invalid', () => {
  const graph = () => ({
    edition: { ...EDITION },
    places: ['A', 'B'],
    roads: [road('r', 'A', 'B', 1, 0, 10)],
  });
  const ask = (edition) => ({ edition, from: 'A', to: 'B', depart: 0, through: 10 });

  // 六项逐一改动（图侧改、查询侧改），都必须 scope，且不带额外字段。
  for (const field of EDITION_FIELDS) {
    const other = { ...EDITION, [field]: `${EDITION[field]}X` };
    expectFailure(findRoute(graph(), ask(other)), 'scope');
    expectFailure(findRoute({ ...graph(), edition: other }, ask({ ...EDITION })), 'scope');
  }
  expectFailure(findRoute(graph(), ask({ ...EDITION, book: EDITION.book.toLowerCase() })), 'scope');

  // 六项值相同，但对象的键序与身份不同：必须按字段精确比较，成功。
  const reordered = {
    anchors: EDITION.anchors,
    world: EDITION.world,
    version: EDITION.version,
    line: EDITION.line,
    book: EDITION.book,
    workspace: EDITION.workspace,
  };
  assert.deepEqual(expectRoute(findRoute(graph(), ask(reordered)), 1, ['r']).legs, [
    { road: 'r', leave: 0, arrive: 1 },
  ]);

  // 空串、仅空白、首尾空白是坏形状 invalid（不是 scope）；两侧都检验。
  for (const bad of ['', ' WORK', 'WORK ', '   ']) {
    expectFailure(findRoute(graph(), ask({ ...EDITION, workspace: bad })), 'invalid');
    expectFailure(
      findRoute({ ...graph(), edition: { ...EDITION, workspace: bad } }, ask({ ...EDITION })),
      'invalid',
    );
  }
});

test('安全整数边界与溢出：越界相加不得变形成可用路，也不得返回不安全日', () => {
  const ask = (graph, from, to, depart, through) =>
    findRoute(graph, { edition: EDITION, from, to, depart, through });

  // 恰好用满 MAX_SAFE_INTEGER 的行程合法。
  const full = atlas(['A', 'B'], [
    road('huge', 'A', 'B', Number.MAX_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER),
  ]);
  assert.deepEqual(
    expectRoute(ask(full, 'A', 'B', 0, Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER, ['huge']).legs,
    [{ road: 'huge', leave: 0, arrive: Number.MAX_SAFE_INTEGER }],
  );
  expectUnreachable(ask(full, 'A', 'B', 0, Number.MAX_SAFE_INTEGER - 1));

  // leave + days 会超过 MAX_SAFE_INTEGER：整条路不可用，不能把溢出后的数当抵达日。
  const over = atlas(['A', 'B'], [
    road('over', 'A', 'B', 10, Number.MAX_SAFE_INTEGER - 5, Number.MAX_SAFE_INTEGER),
  ]);
  expectUnreachable(ask(over, 'A', 'B', 0, Number.MAX_SAFE_INTEGER));

  // open == close == MAX_SAFE_INTEGER 且 days=1：没有容纳一天的空间。
  const noRoom = atlas(['A', 'B'], [
    road('noRoom', 'A', 'B', 1, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
  ]);
  expectUnreachable(ask(noRoom, 'A', 'B', 0, Number.MAX_SAFE_INTEGER));

  // 从第 0 日等到接近 MAX_SAFE_INTEGER 才发车：只能按窗口算式，不得按日循环。
  const waitLong = atlas(['A', 'B'], [
    road('fit', 'A', 'B', 1, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER),
  ]);
  assert.deepEqual(
    expectRoute(ask(waitLong, 'A', 'B', 0, Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER, ['fit']).legs,
    [{ road: 'fit', leave: Number.MAX_SAFE_INTEGER - 1, arrive: Number.MAX_SAFE_INTEGER }],
  );

  // 两段各自安全，但第二段在到达后没有足够窗口：不可达，不溢出成更早的假时刻。
  const twoLeg = atlas(['A', 'B', 'C'], [
    road('first', 'A', 'B', Number.MAX_SAFE_INTEGER - 2, 0, Number.MAX_SAFE_INTEGER),
    road('second', 'B', 'C', 5, 0, Number.MAX_SAFE_INTEGER),
  ]);
  expectUnreachable(ask(twoLeg, 'A', 'C', 0, Number.MAX_SAFE_INTEGER));

  // 非安全整数/越界一律 invalid。
  expectFailure(ask(full, 'A', 'B', 0, Number.MAX_SAFE_INTEGER + 1), 'invalid');
  expectFailure(ask(full, 'A', 'B', Number.MAX_SAFE_INTEGER + 1, Number.MAX_SAFE_INTEGER), 'invalid');
  expectFailure(
    ask(
      atlas(['A', 'B'], [road('bad', 'A', 'B', Number.MAX_SAFE_INTEGER + 1, 0, Number.MAX_SAFE_INTEGER)]),
      'A', 'B', 0, 10,
    ),
    'invalid',
  );
  expectFailure(
    ask(atlas(['A', 'B'], [road('bad', 'A', 'B', 1, 0, Number.MAX_SAFE_INTEGER + 1)]), 'A', 'B', 0, 10),
    'invalid',
  );
});

test('规模：支持 100 地点 200 有向路；上限内可用，超出 places/roads 明确返回 limit', () => {
  const ladder = (placeCount, roadCount) => {
    const places = Array.from({ length: placeCount }, (_, index) => `P${index}`);
    const roads = [];
    for (let index = 0; index < placeCount - 1; index += 1) {
      roads.push(
        road(`C${String(index).padStart(4, '0')}`, places[index], places[index + 1], 1, 0, placeCount + 5),
      );
    }
    let extra = 0;
    while (roads.length < roadCount) {
      // 回边：从终点回起点，耗日很大；对最早抵达无帮助，但形成环且占满路数。
      roads.push(road(`Z${String(extra).padStart(4, '0')}`, places[placeCount - 1], places[0], 500, 0, 1000000));
      extra += 1;
    }
    return { places, roads };
  };
  const climb = (placeCount, roadCount) => {
    const graph = ladder(placeCount, roadCount);
    assert.equal(graph.places.length, placeCount);
    assert.equal(graph.roads.length, roadCount);
    return findRoute(
      atlas(graph.places, graph.roads),
      {
        edition: EDITION,
        from: 'P0',
        to: `P${placeCount - 1}`,
        depart: 0,
        through: placeCount - 1,
      },
    );
  };
  const chainIds = (count) =>
    Array.from({ length: count - 1 }, (_, index) => `C${String(index).padStart(4, '0')}`);

  // 达到下限：100 地点、200 条有向路（99 条链 + 101 条回边）。
  const small = expectRoute(climb(100, 200), 99, chainIds(100));
  assert.equal(small.legs.length, 99);
  assert.deepEqual(small.legs[0], { road: 'C0000', leave: 0, arrive: 1 });
  assert.deepEqual(small.legs[98], { road: 'C0098', leave: 98, arrive: 99 });

  // 上限本身可用：512 地点、2048 条有向路（511 条链 + 1537 条回边）。
  const capped = expectRoute(climb(512, 2048), 511, chainIds(512));
  assert.equal(capped.legs.length, 511);

  // 超上限：地点 513 或路 2049 → limit（不是 invalid，也不是死循环）。
  expectFailure(
    findRoute(
      atlas(Array.from({ length: 513 }, (_, index) => `P${index}`), []),
      { edition: EDITION, from: 'P0', to: 'P1', depart: 0, through: 1 },
    ),
    'limit',
  );
  const overRoads = ladder(100, 2049);
  expectFailure(
    findRoute(
      atlas(overRoads.places, overRoads.roads),
      { edition: EDITION, from: 'P0', to: 'P99', depart: 0, through: 99 },
    ),
    'limit',
  );
});

test('重排不变：roads 与 places 的录入顺序不影响所选路、日期或腿数', () => {
  const places = ['S', 'P', 'Q', 'B', 'T'];
  const roads = [
    road('B1', 'S', 'P', 1, 0, 100),
    road('Z1', 'P', 'B', 1, 0, 100),
    road('A1', 'S', 'Q', 1, 0, 100),
    road('A2', 'Q', 'B', 2, 0, 100),
    road('T1', 'B', 'T', 1, 5, 100),
    road('D1', 'B', 'T', 1, 8, 100), // 更晚开出，且 ID 更大，不应被选
  ];
  // 每次都用新的对象，并全部深冻结：实现若原地排序/写入输入会立刻抛错。
  const run = (placeOrder, roadItems) => findRoute(
    deepFreeze(atlas(placeOrder, roadItems)),
    deepFreeze({ edition: { ...EDITION }, from: 'S', to: 'T', depart: 0, through: 6 }),
  );
  const baseline = run([...places], roads.map((item) => ({ ...item })));
  expectRoute(baseline, 6, ['A1', 'A2', 'T1']);

  const roadOrders = [
    roads.map((_, index) => roads.length - 1 - index),
    [2, 3, 0, 1, 4, 5],
    [5, 4, 3, 2, 1, 0],
    [3, 0, 5, 2, 4, 1],
  ];
  for (const order of roadOrders) {
    assert.deepEqual(run([...places], order.map((index) => ({ ...roads[index] }))), baseline);
  }
  for (const order of [['T', 'B', 'Q', 'S', 'P'], ['Q', 'S', 'T', 'P', 'B']]) {
    assert.deepEqual(run(order, roads.map((item) => ({ ...item }))), baseline);
  }
});

test('只改一条路：窗口关闭使同一查询从可达变不可达，恢复边界日再可达', () => {
  const build = (r1Close, r2Close = 120000) => atlas(['X', 'Y', 'Z'], [
    road('R1', 'X', 'Y', 2, 0, r1Close),
    road('R2', 'Y', 'Z', 1, 0, r2Close),
    road('R3', 'X', 'Z', 8, 0, 120000),
  ]);
  const ask = (graph) =>
    findRoute(graph, { edition: { ...EDITION }, from: 'X', to: 'Z', depart: 107996, through: 108000 });

  const open = expectRoute(ask(build(120000)), 107999, ['R1', 'R2']);
  assert.deepEqual(open.legs, [
    { road: 'R1', leave: 107996, arrive: 107998 },
    { road: 'R2', leave: 107998, arrive: 107999 },
  ]);

  // 只把 R1 的 close 提前到 107997：leave=107996 / arrive=107998 越过关闭日，R1 不可用。
  // R3 需 8 日、抵达 108004 晚于 through=108000，兜不住 → 同一查询从可达变不可达。
  expectUnreachable(ask(build(107997)));
  // 只把 R1 的 close 改到 107998（正好容纳 arrive=107998）：同查询重新可达。
  expectRoute(ask(build(107998)), 107999, ['R1', 'R2']);
  // 关闭 R2 也同样让这条路径断掉且无可替代。
  expectUnreachable(ask(build(120000, 107998)));
});

test('输入只读、输出隔离：不修改传入对象，输出为新的数组/对象且无额外字段', () => {
  const rawAtlas = atlas(['S', 'P', 'Q', 'B', 'T'], [
    road('B1', 'S', 'P', 1, 0, 100),
    road('Z1', 'P', 'B', 1, 0, 100),
    road('A1', 'S', 'Q', 1, 0, 100),
    road('A2', 'Q', 'B', 2, 0, 100),
    road('T1', 'B', 'T', 1, 5, 100),
  ]);
  const rawQuery = { edition: { ...EDITION }, from: 'S', to: 'T', depart: 0, through: 6 };
  const beforeAtlas = JSON.stringify(rawAtlas);
  const beforeQuery = JSON.stringify(rawQuery);
  deepFreeze(rawAtlas);
  deepFreeze(rawQuery);

  const first = takeOk(findRoute(rawAtlas, rawQuery));
  const second = takeOk(findRoute(rawAtlas, rawQuery));
  assert.deepEqual(first, {
    arrival: 6,
    legs: [
      { road: 'A1', leave: 0, arrive: 1 },
      { road: 'A2', leave: 1, arrive: 3 },
      { road: 'T1', leave: 5, arrive: 6 },
    ],
  });
  assert.deepEqual(second, first);
  // 每次调用都给出新的对象/数组，不复用内部或输入引用。
  assert.notEqual(first, second);
  assert.notEqual(first.legs, second.legs);
  assert.notEqual(first.legs[0], second.legs[0]);
  assert.equal(Array.isArray(first.legs), true);
  for (const leg of first.legs) {
    assert.equal(Object.getPrototypeOf(leg), Object.prototype);
    assert.equal(rawAtlas.roads.includes(leg), false);
  }

  // 改写输出不会反噬冻结的输入，也不影响下一次调用。
  first.legs.push({ road: 'FAKE', leave: 0, arrive: 1 });
  first.legs[0].road = 'CHANGED';
  first.arrival = -1;
  assert.deepEqual(takeOk(findRoute(rawAtlas, rawQuery)), second);
  assert.equal(JSON.stringify(rawAtlas), beforeAtlas);
  assert.equal(JSON.stringify(rawQuery), beforeQuery);
});

test('环与自环：正整数耗日的环不会改善抵达，也不会造成无界搜索', () => {
  const graph = atlas(['A', 'B', 'C'], [
    road('go', 'A', 'B', 1, 0, 100),
    road('back', 'B', 'A', 1, 0, 100),
    road('slow', 'B', 'C', 3, 0, 100),
    road('fast', 'B', 'C', 1, 0, 100),
    road('loop', 'B', 'B', 1, 0, 100),
    road('aloop', 'A', 'A', 1, 0, 100),
  ]);
  const ask = (to, through) =>
    findRoute(graph, { edition: EDITION, from: 'A', to: to, depart: 0, through });

  // 绕 A→B→A 或 A→A→B 只会更晚、更多腿；选择简单路 go→fast。
  assert.deepEqual(expectRoute(ask('C', 100), 2, ['go', 'fast']).legs, [
    { road: 'go', leave: 0, arrive: 1 },
    { road: 'fast', leave: 1, arrive: 2 },
  ]);
  expectUnreachable(ask('C', 1));
  // 同地仍是无腿当日到（自环不成腿）。
  expectRoute(ask('A', 0), 0, []);
  assert.deepEqual(expectRoute(ask('B', 1), 1, ['go']).legs, [
    { road: 'go', leave: 0, arrive: 1 },
  ]);
});

test('模块只导出 findRoute，且为函数', () => {
  assert.deepEqual(Object.keys(mapModule), ['findRoute']);
  assert.equal(typeof mapModule.findRoute, 'function');
  assert.equal(mapModule.findRoute, findRoute);
});
