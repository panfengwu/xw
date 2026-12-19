// C1 人物补史与离场经历：只用自造编号数据与注入的确定性 route，不读任务附件。
import test from 'node:test';
import assert from 'node:assert/strict';
import { recallLife } from '../dist/domain/series-life.js';

const EDITION = { workspace: 'W', book: 'BOOK', line: 'LINE', version: 'V1', world: 'WORLD', anchors: 'ANCHOR' };
const PLACES = ['A', 'B', 'C', 'D'];

function atlas(over = {}) {
  return { edition: { ...EDITION }, places: [...PLACES], roads: [], ...over };
}

function past(over = {}) {
  return { edition: { ...EDITION }, through: 100, balances: {}, facts: [], notices: [], ...over };
}

function person(over = {}) {
  return { id: 'P', born: 0, stays: [{ place: 'A', start: 0, end: 100 }], details: [], ...over };
}

function entry(id, at, kind, text) {
  return { id, at, kind, text };
}

function take(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'value']);
  return result.value;
}

function reject(result, code) {
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  assert.deepEqual(result, { ok: false, code });
}

function freeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) freeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

// 注入的确定性 route 替身：记录每次收到的 atlas 与 query；默认次日到达。
function routeFrom(fn) {
  const calls = [];
  const route = (givenAtlas, query) => {
    calls.push({ atlas: givenAtlas, query });
    return fn ? fn(query, givenAtlas) : { ok: true, value: { arrival: query.depart + 1, legs: [] } };
  };
  return { route, calls };
}

// 一份混合了同地重叠、重逢、旧感受、计划、目击、实收、半句、非本人与未来细节的合成小史。
function rich() {
  return {
    atlas: atlas(),
    past: past({
      through: 50,
      facts: [
        { id: 'f1', at: 5, place: 'A', text: 'FIRST EVENT', readerAt: null },
        { id: 'f2', at: 22, place: 'B', text: 'SECOND EVENT', readerAt: 24 },
        { id: 'f3', at: 45, place: 'A', text: 'THIRD EVENT', readerAt: null },
      ],
      notices: [
        { id: 'n1', fact: 'f2', holder: 'P', to: 'B', depart: 22, arrival: 23, received: 25, fragment: 'SECOND' },
        { id: 'n2', fact: 'f1', holder: 'Q', to: 'A', depart: 5, arrival: 5, received: 6, fragment: 'FIRST' },
        { id: 'n3', fact: 'f3', holder: 'P', to: 'A', depart: 45, arrival: 45, received: 46, fragment: 'THIRD' },
        { id: 'n4', fact: 'f3', holder: 'P', to: 'A', depart: 45, arrival: 45, received: null, fragment: 'THIRD' },
      ],
    }),
    person: person({
      born: 0,
      stays: [
        { place: 'A', start: 0, end: 10 },
        { place: 'A', start: 5, end: 8 },
        { place: 'B', start: 20, end: 30 },
        { place: 'A', start: 40, end: 50 },
      ],
      details: [
        { id: 'd0', at: 0, kind: 'feeling', text: 'BEGIN' },
        { id: 'd1', at: 5, kind: 'witness', text: 'FIRST', fact: 'f1' },
        { id: 'd2', at: 25, kind: 'plan', text: 'PLAN' },
        { id: 'd3', at: 45, kind: 'witness', text: 'THIRD EVENT', fact: 'f3' },
        { id: 'd4', at: 60, kind: 'belief', text: 'LATER' },
      ],
    }),
  };
}

const RICH_ENTRIES = [
  entry('d0', 0, 'feeling', 'BEGIN'),
  entry('d1', 5, 'witness', 'FIRST'),
  entry('d2', 25, 'plan', 'PLAN'),
  entry('n1', 25, 'told', 'SECOND'),
  entry('d3', 45, 'witness', 'THIRD EVENT'),
  entry('n3', 46, 'told', 'THIRD'),
];

function richRoute() {
  return routeFrom((query) => ({ ok: true, value: { arrival: query.depart + 2, legs: [] } }));
}

test('出生边界：尚未出生为 missing；生日含当日；有出生而无驻留无细节仍是空生活', () => {
  const route = routeFrom().route;
  reject(
    recallLife(atlas(), past({ through: 99 }), person({ born: 100, stays: [{ place: 'A', start: 100, end: 120 }] }), route),
    'missing',
  );
  const life = take(recallLife(
    atlas(), past({ through: 100 }),
    person({ born: 100, stays: [{ place: 'A', start: 100, end: 120 }], details: [{ id: 'born', at: 100, kind: 'belief', text: 'I AM HERE' }] }),
    route,
  ));
  assert.equal(life.place, 'A');
  assert.deepEqual(life.entries, [entry('born', 100, 'belief', 'I AM HERE')]);

  const bare = take(recallLife(atlas(), past({ through: 50 }), person({ born: 0, stays: [], details: [] }), route));
  assert.equal(bare.place, null);
  assert.deepEqual(bare.entries, []);

  for (const born of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '5']) {
    reject(recallLife(atlas(), past({ through: 200 }), person({ born, stays: [] }), route), 'invalid');
  }
});

test('证据或驻留早于出生 → conflict（含跨生日驻留）', () => {
  const route = routeFrom().route;
  reject(
    recallLife(
      atlas(), past({ through: 200 }),
      person({ born: 10, stays: [{ place: 'A', start: 10, end: 100 }], details: [{ id: 'old', at: 9, kind: 'feeling', text: 'BEFORE' }] }),
      route,
    ),
    'conflict',
  );
  reject(
    recallLife(atlas(), past({ through: 200 }), person({ born: 10, stays: [{ place: 'A', start: 9, end: 20 }] }), route),
    'conflict',
  );
  reject(
    recallLife(atlas(), past({ through: 200 }), person({ born: 10, stays: [{ place: 'A', start: 0, end: 5 }] }), route),
    'conflict',
  );
  reject(
    recallLife(
      atlas(),
      past({ through: 200, facts: [{ id: 'f', at: 8, place: 'A', text: 'OLD NEWS', readerAt: null }] }),
      person({ born: 10, details: [{ id: 'w', at: 8, kind: 'witness', text: 'OLD', fact: 'f' }] }),
      route,
    ),
    'conflict',
  );
});

test('驻留含首末日；空档与最后一段结束后 place=null，离场期间与离场后的有据细节仍保留', () => {
  const route = routeFrom().route;
  const p = person({
    stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 20, end: 30 }],
    details: [
      { id: 'early', at: 5, kind: 'feeling', text: 'A DAYS' },
      { id: 'gap', at: 15, kind: 'belief', text: 'BETWEEN' },
      { id: 'late', at: 25, kind: 'private', text: 'B DAYS' },
    ],
  });
  const at10 = take(recallLife(atlas(), past({ through: 10 }), p, route));
  assert.equal(at10.place, 'A');
  assert.deepEqual(at10.entries.map((item) => item.id), ['early']);

  const gap = take(recallLife(atlas(), past({ through: 15 }), p, route));
  assert.equal(gap.place, null);
  assert.deepEqual(gap.entries.map((item) => item.id), ['early', 'gap']);

  const at30 = take(recallLife(atlas(), past({ through: 30 }), p, route));
  assert.equal(at30.place, 'B');
  assert.deepEqual(at30.entries.map((item) => item.id), ['early', 'gap', 'late']);

  const gone = take(recallLife(atlas(), past({ through: 35 }), p, route));
  assert.equal(gone.place, null);
  assert.deepEqual(gone.entries.map((item) => item.id), ['early', 'gap', 'late']);
  assert.equal(gone.through, 35);
  assert.equal(gone.holder, 'P');
});

test('同一日不能同时在两地；同地重叠合并后按覆盖终点离开；未来重叠也拒绝', () => {
  const route = routeFrom().route;
  reject(
    recallLife(atlas(), past({ through: 20 }), person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 10, end: 20 }] }), route),
    'conflict',
  );
  reject(
    recallLife(
      atlas(), past({ through: 5 }),
      person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'C', start: 25, end: 26 }, { place: 'B', start: 20, end: 30 }] }),
      route,
    ),
    'conflict',
  );
  const r = routeFrom();
  const life = take(recallLife(
    atlas(), past({ through: 30 }),
    person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'A', start: 5, end: 8 }, { place: 'B', start: 20, end: 30 }] }),
    r.route,
  ));
  assert.equal(life.place, 'B');
  assert.deepEqual(
    r.calls.map((call) => ({ from: call.query.from, to: call.query.to, depart: call.query.depart, through: call.query.through })),
    [{ from: 'A', to: 'B', depart: 10, through: 20 }],
  );
});

test('相邻驻地变更由 route 确认：最早前段 end 当日离开，下一段 start 当日须已可抵达', () => {
  const a = atlas();
  const p = person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 12, end: 20 }] });
  const onTime = routeFrom(() => ({ ok: true, value: { arrival: 12, legs: [] } }));
  assert.equal(take(recallLife(a, past({ through: 12 }), p, onTime.route)).place, 'B');
  assert.equal(onTime.calls.length, 1);
  assert.deepEqual(Object.keys(onTime.calls[0].query).sort(), ['depart', 'edition', 'from', 'through', 'to']);
  assert.deepEqual(onTime.calls[0].query, { edition: { ...EDITION }, from: 'A', to: 'B', depart: 10, through: 12 });

  reject(recallLife(a, past({ through: 12 }), p, routeFrom(() => ({ ok: true, value: { arrival: 13, legs: [] } })).route), 'conflict');
  reject(recallLife(a, past({ through: 12 }), p, routeFrom(() => ({ ok: true, value: { arrival: null, legs: [] } })).route), 'conflict');
  reject(recallLife(a, past({ through: 12 }), p, routeFrom(() => ({ ok: true, value: { arrival: 9, legs: [] } })).route), 'conflict');

  // 有同伴：仍以 depart=前段 end、through=下一段 start 查询，不因空档放宽。
  const gap = routeFrom((query) => ({ ok: true, value: { arrival: query.depart + 3, legs: [] } }));
  const withGap = person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 15, end: 20 }] });
  assert.equal(take(recallLife(a, past({ through: 20 }), withGap, gap.route)).place, 'B');
  assert.equal(gap.calls[0].query.depart, 10);
  assert.equal(gap.calls[0].query.through, 15);

  // 同地相邻无需 route：任何人一调用就抛错的函数也不应被触发。
  const boom = () => { throw new Error('SAME PLACE MUST NOT ROUTE'); };
  const stayed = take(recallLife(
    a, past({ through: 20 }),
    person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'A', start: 11, end: 20 }] }),
    boom,
  ));
  assert.equal(stayed.place, 'A');
});

test('只为今日已到下一段的相邻变更调用 route；未来不可达不阻断今日', () => {
  const p = person({
    stays: [
      { place: 'A', start: 0, end: 10 }, { place: 'A', start: 11, end: 20 },
      { place: 'B', start: 30, end: 40 }, { place: 'C', start: 50, end: 60 },
    ],
  });
  const r = routeFrom((query) => query.to === 'C'
    ? { ok: true, value: { arrival: null, legs: [] } }
    : { ok: true, value: { arrival: query.depart + 2, legs: [] } });

  const early = take(recallLife(atlas(), past({ through: 20 }), p, r.route));
  assert.equal(early.place, 'A');
  assert.equal(r.calls.length, 0);

  const middle = take(recallLife(atlas(), past({ through: 40 }), p, r.route));
  assert.equal(middle.place, 'B');
  assert.deepEqual(
    r.calls.map((call) => [call.query.from, call.query.to, call.query.depart, call.query.through]),
    [['A', 'B', 20, 30]],
  );

  reject(recallLife(atlas(), past({ through: 60 }), p, r.route), 'conflict');
  assert.deepEqual(
    r.calls.map((call) => [call.query.from, call.query.to, call.query.depart, call.query.through]),
    [['A', 'B', 20, 30], ['A', 'B', 20, 30], ['B', 'C', 40, 50]],
  );

  // 单段驻留没有任何变更，即使 route 会抛错也不调用。
  const quiet = take(recallLife(
    atlas(), past({ through: 60 }),
    person({ stays: [{ place: 'A', start: 0, end: 60 }] }),
    () => { throw new Error('NO TRANSITION'); },
  ));
  assert.equal(quiet.place, 'A');
});

test('未知驻地 → scope；未来驻留的未知地点也校验', () => {
  reject(recallLife(atlas(), past({ through: 50 }), person({ stays: [{ place: 'X', start: 0, end: 50 }] }), routeFrom().route), 'scope');
  reject(
    recallLife(atlas(), past({ through: 5 }), person({ stays: [{ place: 'A', start: 0, end: 4 }, { place: 'X', start: 10, end: 20 }] }), routeFrom().route),
    'scope',
  );
  reject(recallLife(atlas({ places: ['A'] }), past({ through: 50 }), person({ stays: [{ place: 'B', start: 0, end: 50 }] }), routeFrom().route), 'scope');
});

test('未来驻留与未来细节不参与今日：不查路线、不输出、不评估未来 witness', () => {
  const route = () => { throw new Error('FUTURE MUST NOT ROUTE'); };
  const facts = [{ id: 'f1', at: 30, place: 'B', text: 'FUTURE FACT', readerAt: null }];
  const p = person({
    stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 30, end: 40 }],
    details: [
      { id: 'here', at: 5, kind: 'feeling', text: 'NOW' },
      { id: 'later-plan', at: 35, kind: 'plan', text: 'LATER' },
      { id: 'later-witness', at: 35, kind: 'witness', text: 'FUTURE', fact: 'f1' },
      { id: 'later-ghost', at: 36, kind: 'witness', text: 'GHOST', fact: 'missing-fact' },
      { id: 'later-mismatch', at: 37, kind: 'witness', text: 'NOT THERE', fact: 'f1' },
    ],
  });
  const life = take(recallLife(atlas(), past({ through: 10, facts }), p, route));
  assert.equal(life.place, 'A');
  assert.equal(life.through, 10);
  assert.deepEqual(life.entries, [entry('here', 5, 'feeling', 'NOW')]);
});

test('非本人、读者已读、未收件都不生成 told；本人到期实收才追加', () => {
  const facts = [
    { id: 'f1', at: 5, place: 'A', text: 'HELLO WORLD', readerAt: 6 },
    { id: 'f2', at: 6, place: 'A', text: 'SECOND SIGN', readerAt: 7 },
  ];
  const notices = [
    { id: 'n-other', fact: 'f1', holder: 'Q', to: 'A', depart: 5, received: 8, arrival: 6, fragment: 'HELLO' },
    { id: 'n-later', fact: 'f2', holder: 'P', to: 'A', depart: 6, received: 9, arrival: 7, fragment: 'SECOND' },
  ];
  const p = person({ details: [{ id: 'own', at: 4, kind: 'private', text: 'MINE' }] });

  const early = take(recallLife(atlas(), past({ through: 8, facts, notices }), p, routeFrom().route));
  assert.deepEqual(early.entries, [entry('own', 4, 'private', 'MINE')]);

  const later = take(recallLife(atlas(), past({ through: 10, facts, notices }), p, routeFrom().route));
  assert.deepEqual(later.entries, [entry('own', 4, 'private', 'MINE'), entry('n-later', 9, 'told', 'SECOND')]);
});

test('无收件：received=null 的已达消息不追加，即使已过到达日与截止日', () => {
  const facts = [{ id: 'f1', at: 5, place: 'A', text: 'HELLO WORLD', readerAt: null }];
  const notices = [{ id: 'n1', fact: 'f1', holder: 'P', to: 'A', depart: 5, received: null, arrival: 6, fragment: 'HELLO' }];
  const p = person({ details: [{ id: 'own', at: 1, kind: 'feeling', text: 'MINE' }] });
  for (const through of [5, 6, 50]) {
    const life = take(recallLife(atlas(), past({ through, facts, notices }), p, routeFrom().route));
    assert.deepEqual(life.entries, [entry('own', 1, 'feeling', 'MINE')]);
  }
  const neverArrived = [{ ...notices[0], arrival: null }];
  const never = take(recallLife(atlas(), past({ through: 50, facts, notices: neverArrived }), p, routeFrom().route));
  assert.deepEqual(never.entries, [entry('own', 1, 'feeling', 'MINE')]);
});

test('确定收件只追加 notice.fragment，不补全事实全文；截止前一日仍未收', () => {
  const facts = [{ id: 'f1', at: 5, place: 'A', text: 'HELLO WORLD', readerAt: null }];
  const notices = [{ id: 'n1', fact: 'f1', holder: 'P', to: 'A', depart: 5, received: 7, arrival: 6, fragment: 'HELLO' }];
  const p = person({ details: [{ id: 'own', at: 1, kind: 'feeling', text: 'MINE' }] });

  const before = take(recallLife(atlas(), past({ through: 6, facts, notices }), p, routeFrom().route));
  assert.deepEqual(before.entries, [entry('own', 1, 'feeling', 'MINE')]);

  const at = take(recallLife(atlas(), past({ through: 7, facts, notices }), p, routeFrom().route));
  assert.deepEqual(at.entries, [entry('own', 1, 'feeling', 'MINE'), entry('n1', 7, 'told', 'HELLO')]);
  assert.equal(at.entries[1].kind, 'told');
  assert.equal(at.entries[1].at, 7);
  assert.ok(!JSON.stringify(at.entries).includes('WORLD'));
});

test('witness 输出本人目击原文片段：当日当地、fact 原文连续子串', () => {
  const facts = [
    { id: 'f1', at: 10, place: 'B', text: 'RED DOOR OPENED', readerAt: null },
    { id: 'f2', at: 12, place: 'B', text: 'GREEN LIGHT', readerAt: null },
  ];
  const p = person({
    stays: [{ place: 'A', start: 0, end: 9 }, { place: 'B', start: 10, end: 20 }],
    details: [
      { id: 'w-frag', at: 10, kind: 'witness', text: 'DOOR', fact: 'f1' },
      { id: 'own', at: 11, kind: 'belief', text: 'I SAW IT' },
      { id: 'w-full', at: 12, kind: 'witness', text: 'GREEN LIGHT', fact: 'f2' },
    ],
  });
  const life = take(recallLife(atlas(), past({ through: 20, facts }), p, routeFrom().route));
  assert.equal(life.place, 'B');
  assert.deepEqual(life.entries, [
    entry('w-frag', 10, 'witness', 'DOOR'),
    entry('own', 11, 'belief', 'I SAW IT'),
    entry('w-full', 12, 'witness', 'GREEN LIGHT'),
  ]);
  assert.ok(!JSON.stringify(life.entries).includes('RED DOOR'));
});

test('witness 不实一律拒绝：错地、错日、非连续原文、无据、空档、未出生', () => {
  const facts = [
    { id: 'f1', at: 10, place: 'B', text: 'RED DOOR OPENED', readerAt: null },
    { id: 'f2', at: 12, place: 'B', text: 'GREEN LIGHT', readerAt: null },
    { id: 'f3', at: 10, place: 'A', text: 'WINDOW BROKEN', readerAt: null },
  ];
  const p = person({ stays: [{ place: 'A', start: 0, end: 9 }, { place: 'B', start: 10, end: 20 }] });
  const run = (detail, over = {}) => recallLife(
    atlas(),
    past({ through: 20, facts, ...over.past }),
    person({ ...p, ...over.person, details: [detail] }),
    routeFrom().route,
  );

  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'RED', fact: 'f2' }), 'conflict'); // fact 发生在 12 日
  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'WINDOW', fact: 'f3' }), 'conflict'); // 本人 10 日在 B，事实在 A
  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'RED OPENED', fact: 'f1' }), 'conflict'); // 非连续片段
  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'RED DOOR CLOSED', fact: 'f1' }), 'conflict'); // 非原文
  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'RED', fact: 'nope' }), 'missing'); // 无此事实
  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'RED', fact: '' }), 'invalid'); // fact 引用为空
  reject(run({ id: 'w', at: 10, kind: 'witness', text: 'RED DOOR OPENED' }), 'invalid'); // 无 fact 字段

  // 本人当日在空档（虽已出生且 fact 就在空档那日 A 地）。
  reject(
    recallLife(
      atlas(), past({ through: 20, facts: [{ id: 'fg', at: 10, place: 'A', text: 'GAP EVENT', readerAt: null }] }),
      person({ stays: [{ place: 'A', start: 0, end: 9 }, { place: 'B', start: 11, end: 20 }], details: [{ id: 'w', at: 10, kind: 'witness', text: 'GAP', fact: 'fg' }] }),
      routeFrom().route,
    ),
    'conflict',
  );

  // 目击日早于出生。
  reject(
    recallLife(
      atlas(), past({ through: 20, facts: [{ id: 'fb', at: 10, place: 'A', text: 'BIRTH DAY', readerAt: null }] }),
      person({ born: 11, stays: [{ place: 'A', start: 11, end: 20 }], details: [{ id: 'w', at: 10, kind: 'witness', text: 'BIRTH', fact: 'fb' }] }),
      routeFrom().route,
    ),
    'conflict',
  );
});

test('非 witness 带 fact 字段冒充亲历 → invalid；kind/text/id/at/fact 形状严格', () => {
  const route = routeFrom().route;
  const facts = [{ id: 'f1', at: 5, place: 'A', text: 'TEXT', readerAt: null }];
  for (const kind of ['feeling', 'plan', 'belief', 'private']) {
    reject(
      recallLife(atlas(), past({ through: 20, facts }), person({ details: [{ id: 'd', at: 5, kind, text: 'TEXT', fact: 'f1' }] }), route),
      'invalid',
    );
  }
  reject(
    recallLife(atlas(), past({ through: 20, facts }), person({ details: [{ id: 'd', at: 5, kind: 'feeling', text: 'TEXT', fact: undefined }] }), route),
    'invalid',
  );
  reject(
    recallLife(atlas(), past({ through: 20 }), person({ details: [{ id: 'd', at: 5, kind: 'rumor', text: 'TEXT' }] }), route),
    'invalid',
  );
  reject(recallLife(atlas(), past({ through: 20 }), person({ details: [{ id: 'd', at: 5, kind: 'feeling', text: '' }] }), route), 'invalid');
  reject(recallLife(atlas(), past({ through: 20 }), person({ details: [{ id: 'd', at: 5, kind: 'feeling', text: 7 }] }), route), 'invalid');
  reject(recallLife(atlas(), past({ through: 20 }), person({ details: [{ id: 'd', kind: 'feeling', text: 'TEXT' }] }), route), 'invalid'); // 缺 at
  reject(recallLife(atlas(), past({ through: 20 }), person({ details: [{ id: '', at: 5, kind: 'feeling', text: 'TEXT' }] }), route), 'invalid');
  reject(recallLife(atlas(), past({ through: 20 }), person({ details: [{ id: ' d', at: 5, kind: 'feeling', text: 'TEXT' }] }), route), 'invalid');
  for (const at of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '5']) {
    reject(recallLife(atlas(), past({ through: 200 }), person({ details: [{ id: 'd', at, kind: 'feeling', text: 'TEXT' }] }), route), 'invalid');
  }
});

test('六项版线逐一精确匹配：任一字段不同 → scope；空白/缺项 → invalid；输出为新六元组', () => {
  const route = routeFrom().route;
  for (const field of ['workspace', 'book', 'line', 'version', 'world', 'anchors']) {
    const edited = { ...EDITION, [field]: 'DIFFERENT' };
    reject(recallLife(atlas(), past({ edition: edited }), person(), route), 'scope');
    reject(recallLife(atlas({ edition: edited }), past(), person(), route), 'scope');
  }
  reject(recallLife(atlas({ edition: { ...EDITION, world: ' ' } }), past(), person(), route), 'invalid');
  reject(recallLife(atlas({ edition: { ...EDITION, world: 'WORLD ' } }), past(), person(), route), 'invalid');
  reject(recallLife(atlas(), past({ edition: { ...EDITION, book: '' } }), person(), route), 'invalid');
  reject(recallLife(atlas(), past({ edition: { ...EDITION, anchors: 'ANCHOR ' } }), person(), route), 'invalid');

  const life = take(recallLife(atlas(), past(), person(), route));
  assert.deepEqual(life.edition, EDITION);
  assert.equal(life.through, 100);
  assert.equal(life.holder, 'P');
  assert.deepEqual(Object.keys(life).sort(), ['edition', 'entries', 'holder', 'place', 'through']);
});

test('重逢：再次回到旧地仍可到达，place 与各段经历连续', () => {
  const p = person({
    stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 11, end: 20 }, { place: 'A', start: 21, end: 30 }],
    details: [
      { id: 'a1', at: 5, kind: 'feeling', text: 'HOME' },
      { id: 'b1', at: 15, kind: 'feeling', text: 'AWAY' },
      { id: 'a2', at: 25, kind: 'belief', text: 'BACK HOME' },
    ],
  });
  const route = routeFrom();
  const life = take(recallLife(atlas(), past({ through: 30 }), p, route.route));
  assert.equal(life.place, 'A');
  assert.deepEqual(life.entries, [
    entry('a1', 5, 'feeling', 'HOME'),
    entry('b1', 15, 'feeling', 'AWAY'),
    entry('a2', 25, 'belief', 'BACK HOME'),
  ]);
  assert.deepEqual(
    route.calls.map((call) => ({ from: call.query.from, to: call.query.to, depart: call.query.depart, through: call.query.through })),
    [
      { from: 'A', to: 'B', depart: 10, through: 11 },
      { from: 'B', to: 'A', depart: 20, through: 21 },
    ],
  );
});

test('说法变化与并存：旧感受、旧计划、后来的信念/计划/私念都在，不被删改或按文本合并', () => {
  const details = [
    { id: 'f-old', at: 5, kind: 'feeling', text: 'I TRUST THIS' },
    { id: 'p-old', at: 10, kind: 'plan', text: 'I WILL GO' },
    { id: 'b-new', at: 20, kind: 'belief', text: 'I SHOULD STAY' },
    { id: 'p-new', at: 30, kind: 'plan', text: 'I WILL GO' },
    { id: 'priv', at: 40, kind: 'private', text: 'UNSAID DOUBT' },
  ];
  const life = take(recallLife(atlas(), past({ through: 50 }), person({ stays: [{ place: 'A', start: 0, end: 50 }], details }), routeFrom().route));
  assert.deepEqual(life.entries, [
    entry('f-old', 5, 'feeling', 'I TRUST THIS'),
    entry('p-old', 10, 'plan', 'I WILL GO'),
    entry('b-new', 20, 'belief', 'I SHOULD STAY'),
    entry('p-new', 30, 'plan', 'I WILL GO'),
    entry('priv', 40, 'private', 'UNSAID DOUBT'),
  ]);
  // 后来的新说法没有证明旧意愿已实现，也不得改写旧计划；旧计划条目原样保留。
  assert.ok(life.entries.some((item) => item.id === 'p-old' && item.text === 'I WILL GO'));
});

test('同文两次：不同 id 的同文细节与同文来源各自保留，不按文本合并', () => {
  const facts = [
    { id: 'f1', at: 3, place: 'A', text: 'xSAMEy', readerAt: null },
    { id: 'f2', at: 4, place: 'A', text: 'SAME!!', readerAt: null },
  ];
  const notices = [
    { id: 'n1', fact: 'f1', holder: 'P', to: 'A', depart: 3, arrival: 5, received: 8, fragment: 'SAME' },
    { id: 'n2', fact: 'f2', holder: 'P', to: 'A', depart: 4, arrival: 6, received: 9, fragment: 'SAME' },
  ];
  const details = [
    { id: 'd1', at: 10, kind: 'feeling', text: 'SAME' },
    { id: 'd2', at: 11, kind: 'plan', text: 'SAME' },
  ];
  const life = take(recallLife(atlas(), past({ through: 20, facts, notices }), person({ details }), routeFrom().route));
  assert.deepEqual(life.entries, [
    entry('n1', 8, 'told', 'SAME'),
    entry('n2', 9, 'told', 'SAME'),
    entry('d1', 10, 'feeling', 'SAME'),
    entry('d2', 11, 'plan', 'SAME'),
  ]);
  assert.equal(life.entries.length, 4);
});

test('entries 按 (at,id) 升序：id 用 UTF-16 单元比较，told 与细节同刻交错仍稳定', () => {
  const facts = [{ id: 'f1', at: 10, place: 'A', text: 'ALPHA BETA', readerAt: null }];
  const notices = [{ id: 'N', fact: 'f1', holder: 'P', to: 'A', depart: 10, arrival: 10, received: 10, fragment: 'ALPHA' }];
  const details = [
    { id: 'ä', at: 10, kind: 'feeling', text: 'umlaut' },
    { id: 'a', at: 10, kind: 'plan', text: 'lower' },
    { id: 'Z', at: 10, kind: 'belief', text: 'upper Z' },
    { id: 'A', at: 10, kind: 'private', text: 'upper A' },
    { id: 'B', at: 10, kind: 'feeling', text: 'upper B' },
    { id: 'later', at: 11, kind: 'feeling', text: 'later' },
  ];
  const life = take(recallLife(atlas(), past({ through: 20, facts, notices }), person({ details }), routeFrom().route));
  assert.deepEqual(life.entries.map((item) => item.id), ['A', 'B', 'N', 'Z', 'a', 'ä', 'later']);
  assert.equal(life.entries.find((item) => item.id === 'N').kind, 'told');
});

test('told 逐笔重核：事件→发出→到达→实收→当地，任一矛盾整份拒绝；未收/他人不追加', () => {
  const base = () => ({
    facts: [{ id: 'f1', at: 10, place: 'A', text: 'ALPHA BETA GAMMA', readerAt: null }],
    notices: [{ id: 'n1', fact: 'f1', holder: 'P', to: 'A', depart: 10, arrival: 11, received: 12, fragment: 'BETA' }],
  });
  const run = (change = () => {}, over = {}) => {
    const { facts, notices } = base();
    const p = person({ stays: [{ place: 'A', start: 0, end: 20 }], details: [], ...over.person });
    change({ facts, notices, person: p });
    return recallLife(atlas(), past({ through: over.through ?? 15, facts, notices }), p, routeFrom().route);
  };

  assert.deepEqual(take(run()).entries, [entry('n1', 12, 'told', 'BETA')]);

  reject(run(({ facts }) => { facts[0].at = 11; }), 'conflict'); // 事实晚于发出
  reject(run(({ notices }) => { notices[0].depart = 9; }), 'conflict'); // 早于事实发出
  reject(run(({ notices }) => { notices[0].arrival = 13; }), 'conflict'); // 到达晚于实收
  reject(run(({ notices }) => { notices[0].depart = 12; }), 'conflict'); // 发出晚于到达
  reject(run(({ notices }) => { notices[0].arrival = null; }), 'conflict'); // 无到达
  reject(run(({ notices }) => { notices[0].fragment = 'ALPHA GAMMA'; }), 'conflict'); // 非连续原文
  reject(run(({ notices }) => { notices[0].fragment = 'BETA!'; }), 'conflict'); // 非原文
  reject(run(({ notices }) => { notices[0].to = 'B'; }), 'conflict'); // 实收当日本人不在到达地
  reject(run(({ notices }) => { notices[0].fact = 'gone'; }), 'conflict'); // 通知背后无此事实

  // 未来才收、尚未收：不追加，也不拿未来收件（或它的矛盾）参与今日判断。
  assert.deepEqual(take(run(({ notices }) => { notices[0].received = 16; })).entries, []);
  assert.deepEqual(take(run(({ notices }) => { notices[0].received = null; })).entries, []);
  // 他人收到：绝不追加。
  assert.deepEqual(take(run(({ notices }) => { notices[0].holder = 'Q'; })).entries, []);

  // 实收/到达边界：到达=发出=10，实收 13 合法；到达 12 实收 13 合法。
  assert.deepEqual(take(run(({ notices }) => { notices[0].arrival = 10; })).entries, [entry('n1', 12, 'told', 'BETA')]);
  assert.deepEqual(take(run(({ notices }) => { notices[0].received = 13; notices[0].arrival = 12; })).entries, [entry('n1', 13, 'told', 'BETA')]);

  // 本人已离场或在空档：即使到达地正确也不追加，且是矛盾。
  reject(run(() => {}, { person: { stays: [{ place: 'A', start: 0, end: 11 }, { place: 'B', start: 12, end: 20 }] } }), 'conflict');
  reject(run(() => {}, { person: { stays: [{ place: 'A', start: 0, end: 10 }] } }), 'conflict');
  // 实收时尚未出生。
  reject(run(() => {}, { person: { born: 13, stays: [{ place: 'A', start: 13, end: 20 }] } }), 'conflict');
});

test('同号冲突：重复事实、重复细节、重复通知、细节与通知同号、重复地点', () => {
  const route = routeFrom().route;
  const facts = [{ id: 'f1', at: 1, place: 'A', text: 'ONE', readerAt: null }];
  reject(
    recallLife(atlas(), past({ through: 50 }), person({ details: [{ id: 'dup', at: 1, kind: 'feeling', text: 'a' }, { id: 'dup', at: 2, kind: 'belief', text: 'b' }] }), route),
    'conflict',
  );
  reject(
    recallLife(atlas(), past({ through: 5 }), person({ details: [{ id: 'dup', at: 1, kind: 'feeling', text: 'a' }, { id: 'dup', at: 60, kind: 'belief', text: 'b' }] }), route),
    'conflict',
  );
  reject(
    recallLife(
      atlas(), past({ through: 50, facts: [{ id: 'f1', at: 1, place: 'A', text: 'ONE', readerAt: null }, { id: 'f1', at: 2, place: 'A', text: 'TWO', readerAt: null }] }),
      person(), route,
    ),
    'conflict',
  );
  const notice = { fact: 'f1', holder: 'P', to: 'A', depart: 1, arrival: 1, received: 2, fragment: 'ONE' };
  reject(
    recallLife(atlas(), past({ through: 50, facts, notices: [{ id: 'same', ...notice }, { id: 'same', ...notice }] }), person(), route),
    'conflict',
  );
  // 细节与通知同号：即使该通知属于别人且尚未收到，也不能共用编号。
  reject(
    recallLife(
      atlas(), past({ through: 10, facts, notices: [{ id: 'X', ...notice, holder: 'Q', received: null }] }),
      person({ details: [{ id: 'X', at: 1, kind: 'feeling', text: 'mine' }] }), route,
    ),
    'conflict',
  );
  reject(recallLife(atlas({ places: ['A', 'A', 'B'] }), past({ through: 5 }), person(), route), 'conflict');
});

test('route 调用次数：只为 next.start<=through 的相邻变更调用，查询字段合法', () => {
  const p = person({
    stays: [
      { place: 'A', start: 0, end: 10 }, { place: 'B', start: 20, end: 30 },
      { place: 'C', start: 40, end: 50 }, { place: 'B', start: 60, end: 70 },
    ],
  });
  const r = routeFrom((query) => ({ ok: true, value: { arrival: query.depart + 1, legs: [] } }));

  const at35 = take(recallLife(atlas(), past({ through: 35 }), p, r.route));
  assert.equal(at35.place, null);
  assert.equal(r.calls.length, 1);

  const at45 = take(recallLife(atlas(), past({ through: 45 }), p, r.route));
  assert.equal(at45.place, 'C');
  assert.equal(r.calls.length, 3);

  const at65 = take(recallLife(atlas(), past({ through: 65 }), p, r.route));
  assert.equal(at65.place, 'B');
  assert.equal(r.calls.length, 6);

  assert.deepEqual(
    r.calls.map((call) => [call.query.from, call.query.to, call.query.depart, call.query.through]),
    [
      ['A', 'B', 10, 20],
      ['A', 'B', 10, 20], ['B', 'C', 30, 40],
      ['A', 'B', 10, 20], ['B', 'C', 30, 40], ['C', 'B', 50, 60],
    ],
  );
  for (const call of r.calls) {
    assert.deepEqual(Object.keys(call.query).sort(), ['depart', 'edition', 'from', 'through', 'to']);
    assert.deepEqual(call.query.edition, EDITION);
    assert.ok(Number.isSafeInteger(call.query.depart) && call.query.depart >= 0);
    assert.ok(Number.isSafeInteger(call.query.through) && call.query.through > call.query.depart);
    assert.deepEqual(Object.keys(call.atlas).sort(), ['edition', 'places', 'roads']);
    assert.notEqual(call.query.edition, call.atlas.edition);
  }
});

test('route 失败传播对应 code；抛错、返回乱型、非函数与不合法到达都收敛，不崩', () => {
  const a = atlas();
  const pa = past({ through: 20 });
  const p = person({ stays: [{ place: 'A', start: 0, end: 10 }, { place: 'B', start: 11, end: 20 }] });

  reject(recallLife(a, pa, p, () => { throw new Error('boom'); }), 'unavailable');
  reject(recallLife(a, pa, p, () => ({ ok: false, code: 'conflict' })), 'conflict');
  reject(recallLife(a, pa, p, () => ({ ok: false, code: 'stale' })), 'stale');
  reject(recallLife(a, pa, p, () => ({ ok: false, code: 'missing' })), 'missing');
  reject(recallLife(a, pa, p, () => ({ ok: false, code: 'unavailable' })), 'unavailable');
  reject(recallLife(a, pa, p, () => ({ ok: false, code: 'made-up' })), 'unavailable');
  reject(recallLife(a, pa, p, () => ({ ok: false })), 'unavailable');

  const malformed = [
    null, undefined, 7, 'route', {}, { ok: true }, { ok: true, value: null }, { ok: true, value: {} },
    { ok: true, value: { arrival: '11' } }, { ok: true, value: { arrival: -1 } },
    { ok: true, value: { arrival: 1.5 } }, { ok: true, value: { arrival: Number.POSITIVE_INFINITY } },
    { ok: true, value: { arrival: Number.MAX_SAFE_INTEGER + 1 } },
    Promise.resolve({ ok: true, value: { arrival: 11, legs: [] } }),
  ];
  for (const bad of malformed) {
    reject(recallLife(a, pa, p, () => bad), 'unavailable');
  }
  reject(recallLife(a, pa, p, null), 'unavailable');
  reject(recallLife(a, pa, p, undefined), 'unavailable');
  reject(recallLife(a, pa, p, 42), 'unavailable');

  reject(recallLife(a, pa, p, () => ({ ok: true, value: { arrival: 12, legs: [] } })), 'conflict'); // 晚于下一段首日
  reject(recallLife(a, pa, p, () => ({ ok: true, value: { arrival: 9, legs: [] } })), 'conflict'); // 早于离开日
  reject(recallLife(a, pa, p, () => ({ ok: true, value: { arrival: null, legs: [] } })), 'conflict');

  const good = take(recallLife(a, pa, p, () => ({ ok: true, value: { arrival: 11, legs: [] } })));
  assert.equal(good.place, 'B');
});

test('有界：数量与文本超限返回 limit；边界内文本与 300 年容量仍可用', () => {
  const route = routeFrom().route;
  const huge = 'x'.repeat(5000);
  reject(recallLife(atlas(), past({ through: 10 }), person({ details: [{ id: 'd', at: 1, kind: 'feeling', text: huge }] }), route), 'limit');
  reject(recallLife(atlas(), past({ through: 10, facts: [{ id: 'f', at: 1, place: 'A', text: huge, readerAt: null }] }), person(), route), 'limit');
  reject(
    recallLife(
      atlas(), past({ through: 10, facts: [{ id: 'f', at: 1, place: 'A', text: 'OK', readerAt: null }], notices: [{ id: 'n', fact: 'f', holder: 'P', to: 'A', depart: 1, arrival: 1, received: 2, fragment: huge }] }),
      person(), route,
    ),
    'limit',
  );
  reject(recallLife(atlas(), past({ through: 10 }), person({ id: huge }), route), 'limit');
  reject(recallLife(atlas({ edition: { ...EDITION, workspace: huge } }), past({ through: 10 }), person(), route), 'limit');

  const manyDetails = Array.from({ length: 2001 }, (_, index) => ({ id: `d${index}`, at: index, kind: 'feeling', text: 't' }));
  reject(recallLife(atlas(), past({ through: 5000 }), person({ stays: [{ place: 'A', start: 0, end: 5000 }], details: manyDetails }), route), 'limit');
  const manyStays = Array.from({ length: 2001 }, (_, index) => ({ place: 'A', start: index, end: index }));
  reject(recallLife(atlas(), past({ through: 5000 }), person({ stays: manyStays }), route), 'limit');
  const manyFacts = Array.from({ length: 2001 }, (_, index) => ({ id: `f${index}`, at: 1, place: 'A', text: 't', readerAt: null }));
  reject(recallLife(atlas(), past({ through: 10, facts: manyFacts }), person(), route), 'limit');
  reject(recallLife(atlas(), past({ through: 10, notices: Array.from({ length: 2001 }, () => null) }), person(), route), 'limit');
  reject(recallLife(atlas({ places: Array.from({ length: 1001 }, (_, index) => `P${index}`) }), past({ through: 10 }), person(), route), 'limit');
  reject(
    recallLife(atlas({ roads: Array.from({ length: 2001 }, (_, index) => ({ id: `R${index}`, from: 'A', to: 'B', days: 1, open: 0, close: 10 })) }), past({ through: 10 }), person(), route),
    'limit',
  );
  reject(
    recallLife(atlas(), past({ through: 10, balances: Object.fromEntries(Array.from({ length: 1001 }, (_, index) => [`k${index}`, 0])) }), person(), route),
    'limit',
  );

  // 恰好达到文本上限仍可读。
  const edge = take(recallLife(atlas(), past({ through: 10 }), person({ details: [{ id: 'edge', at: 1, kind: 'feeling', text: 'y'.repeat(4000) }] }), route));
  assert.equal(edge.entries[0].text.length, 4000);
});

test('容量：支持 300 年例、500 件事、100 个地点与 200 条有向路', () => {
  const places = ['A', ...Array.from({ length: 99 }, (_, index) => `P${index}`)];
  const roads = Array.from({ length: 200 }, (_, index) => ({ id: `R${index}`, from: 'A', to: `P${index % 99}`, days: 1, open: 0, close: 108000 }));
  const facts = Array.from({ length: 500 }, (_, index) => ({
    id: `f${String(index).padStart(3, '0')}`, at: index * 216, place: 'A', text: `EVENT ${index}`, readerAt: null,
  }));
  const details = Array.from({ length: 300 }, (_, index) => ({
    id: `d${String(index).padStart(3, '0')}`, at: index * 360, kind: index % 2 === 0 ? 'feeling' : 'plan', text: `NOTE ${index}`,
  }));
  const p = person({ stays: [{ place: 'A', start: 0, end: 108000 }], details });
  const life = take(recallLife(
    atlas({ places, roads }), past({ through: 108000, facts }), p,
    () => { throw new Error('SINGLE STAY MUST NOT ROUTE'); },
  ));
  assert.equal(life.through, 108000);
  assert.equal(life.place, 'A');
  assert.equal(life.entries.length, 300);
  assert.equal(life.entries[0].at, 0);
  assert.equal(life.entries[299].at, 107640);
});

test('改顺序：驻留、细节、事实、通知与地点重排给同一 Life 与同一路线查询', () => {
  const a = rich();
  const b = rich();
  const ra = richRoute();
  const rb = richRoute();
  const lifeA = take(recallLife(a.atlas, a.past, a.person, ra.route));
  b.atlas.places.reverse();
  b.atlas.roads.reverse();
  b.past.facts.reverse();
  b.past.notices.reverse();
  b.person.stays.reverse();
  b.person.details.reverse();
  const lifeB = take(recallLife(b.atlas, b.past, b.person, rb.route));

  assert.deepEqual(lifeA, lifeB);
  assert.equal(lifeA.place, 'A');
  assert.deepEqual(lifeA.entries, RICH_ENTRIES);
  assert.deepEqual(
    ra.calls.map((call) => [call.query.from, call.query.to, call.query.depart, call.query.through]),
    [['A', 'B', 10, 20], ['B', 'A', 30, 40]],
  );
  assert.deepEqual(rb.calls.map((call) => call.query), ra.calls.map((call) => call.query));
});

test('输入不变：深冻结可读，输出是新副本且不引用输入；端口改动其入参不污染输入', () => {
  const src = rich();
  const snapshot = structuredClone({ atlas: src.atlas, past: src.past, person: src.person });
  freeze(src.atlas);
  freeze(src.past);
  freeze(src.person);
  const r = richRoute();
  const life = take(recallLife(src.atlas, src.past, src.person, r.route));
  assert.deepEqual(life.entries, RICH_ENTRIES);
  assert.deepEqual({ atlas: src.atlas, past: src.past, person: src.person }, snapshot);
  assert.notEqual(life.edition, src.atlas.edition);
  assert.notEqual(life.edition, src.past.edition);
  assert.notEqual(life.entries, src.person.details);
  assert.notEqual(life.entries[0], src.person.details[0]);
  assert.notEqual(r.calls[0].atlas, src.atlas);
  assert.notEqual(r.calls[0].query.edition, src.atlas.edition);

  life.edition.version = 'MUTATED';
  life.entries.push({ id: 'extra', at: 1, kind: 'told', text: 'X' });
  assert.deepEqual({ atlas: src.atlas, past: src.past, person: src.person }, snapshot);
  assert.equal(src.atlas.edition.version, 'V1');

  // 未冻结的输入也不能被端口通过 atlas 入参改写。
  const raw = rich();
  const rawSnapshot = structuredClone(raw);
  const evilRoute = (givenAtlas, query) => {
    givenAtlas.places.push('EVIL');
    givenAtlas.edition.version = 'EVIL';
    givenAtlas.roads.push({ id: 'EVIL', from: 'A', to: 'B', days: 1, open: 0, close: 1 });
    return { ok: true, value: { arrival: query.depart + 2, legs: [] } };
  };
  take(recallLife(raw.atlas, raw.past, raw.person, evilRoute));
  assert.deepEqual(raw, rawSnapshot);
});

test('缺项、乱型、非安全整数与越界形状 → invalid（不抛异常）', () => {
  const goodAtlas = atlas();
  const goodPast = past();
  const goodPerson = person();
  const route = routeFrom().route;

  const badAtlases = [
    null, undefined, 7, 'atlas', [],
    { ...goodAtlas, edition: null },
    { edition: goodAtlas.edition, roads: [] },
    { ...goodAtlas, edition: { ...EDITION, world: '' } },
    { ...goodAtlas, edition: { ...EDITION, world: ' W' } },
    { ...goodAtlas, places: null },
    { ...goodAtlas, places: 'A' },
    { ...goodAtlas, places: ['A', ''] },
    { ...goodAtlas, places: ['A', 5] },
    { ...goodAtlas, roads: null },
    { ...goodAtlas, roads: 'none' },
    { ...goodAtlas, roads: [null] },
    { ...goodAtlas, roads: [{ id: 'r', from: 'A', to: 'B', days: 1, open: 0 }] },
    { ...goodAtlas, roads: [{ id: 'r', from: 'A', to: 'B', days: -1, open: 0, close: 10 }] },
  ];
  for (const bad of badAtlases) reject(recallLife(bad, goodPast, goodPerson, route), 'invalid');

  const badPasts = [
    null, undefined, 5, [],
    { ...goodPast, edition: null },
    { ...goodPast, through: -1 },
    { ...goodPast, through: 1.5 },
    { ...goodPast, through: '100' },
    { ...goodPast, through: Number.NaN },
    { ...goodPast, through: Number.POSITIVE_INFINITY },
    { ...goodPast, through: Number.MAX_SAFE_INTEGER + 1 },
    { ...goodPast, balances: null },
    { ...goodPast, balances: [] },
    { ...goodPast, balances: { k: '1' } },
    { ...goodPast, balances: { '': 1 } },
    { ...goodPast, balances: { k: 1.5 } },
    { ...goodPast, facts: null },
    { ...goodPast, facts: [null] },
    { ...goodPast, facts: [{ id: 'f', at: -1, place: 'A', text: 't', readerAt: null }] },
    { ...goodPast, facts: [{ id: 'f', at: 1, place: '', text: 't', readerAt: null }] },
    { ...goodPast, facts: [{ id: 'f', at: 1, place: 'A', text: '', readerAt: null }] },
    { ...goodPast, facts: [{ id: 'f', at: 1, place: 'A', text: 't', readerAt: 1.5 }] },
    { ...goodPast, facts: [{ id: 'f', at: 1, place: 'A', text: 't' }] },
    { ...goodPast, notices: null },
    { ...goodPast, notices: [null] },
    { ...goodPast, notices: [{ id: 'n', fact: 'f', holder: 'P', to: 'A', depart: 1, received: 2, fragment: 'x' }] },
    { ...goodPast, notices: [{ id: 'n', fact: 'f', holder: 'P', to: 'A', depart: 1, arrival: 1, received: '2', fragment: 'x' }] },
    { ...goodPast, notices: [{ id: 'n', fact: 'f', holder: 'P', to: 'A', depart: 1, arrival: 1, received: 2, fragment: '' }] },
  ];
  for (const bad of badPasts) reject(recallLife(goodAtlas, bad, goodPerson, route), 'invalid');

  const badPeople = [
    null, undefined, 3, [],
    { ...goodPerson, id: '' },
    { ...goodPerson, id: ' P' },
    { ...goodPerson, born: -1 },
    { ...goodPerson, born: 1.5 },
    { ...goodPerson, born: Number.NaN },
    { ...goodPerson, born: '0' },
    { ...goodPerson, stays: null },
    { ...goodPerson, stays: [null] },
    { ...goodPerson, stays: [{ place: 'A', start: -1, end: 2 }] },
    { ...goodPerson, stays: [{ place: 'A', start: 0, end: 1.5 }] },
    { ...goodPerson, stays: [{ place: 'A', start: 0 }] },
    { ...goodPerson, details: null },
    { ...goodPerson, details: [null] },
    { ...goodPerson, details: [{ id: 'd', at: -1, kind: 'feeling', text: 't' }] },
    { ...goodPerson, details: [{ id: 'd', at: 1.5, kind: 'feeling', text: 't' }] },
    { ...goodPerson, details: [{ id: 'd', at: Number.MAX_SAFE_INTEGER + 1, kind: 'feeling', text: 't' }] },
    { ...goodPerson, details: [{ id: 'd', at: 1, kind: 'feeling' }] },
    { ...goodPerson, details: [{ id: 'w', at: 1, kind: 'witness', text: 't' }] },
    { ...goodPerson, details: [{ id: 'w', at: 1, kind: 'witness', text: 't', fact: 7 }] },
    { ...goodPerson, details: [{ id: 'd', at: 1, kind: 'feeling', text: 't', fact: 'f' }] },
  ];
  for (const bad of badPeople) reject(recallLife(goodAtlas, goodPast, bad, route), 'invalid');
});
