/**
 * 入口试演领域层（entry-scene）单测。
 * 只导入编译产物 ../dist/domain/entry-scene.js；材料全部为本文件自造，不读写作品文件、不调模型。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ENTRY_BASES,
  ENTRY_BELIEFS,
  ENTRY_HEARING,
  ENTRY_LIFE_KINDS,
  ENTRY_LIFE_NOTE,
  ENTRY_LIMITS,
  ENTRY_OBLIGATION_KINDS,
  ENTRY_OBLIGATION_ROLES,
  ENTRY_OBLIGATION_STATUSES,
  ENTRY_SAYING_HEARDS,
  ENTRY_SAYING_ORIGINS,
  canonicalEntryBrief,
  entryBasisCounts,
  entryQuoteProblem,
  entrySceneProjection,
  validateEntryBrief,
} from '../dist/domain/entry-scene.js';

const SAFE_CODES = ['invalid', 'limit', 'conflict', 'scope'];

/** 合成原文：本文件自造，供引文核对；不含真实作品或私人材料。 */
const SOURCE = [
  '腊月初三，渡口的秤换了新砣。',
  '沈砚在码头做过三年账房，最怕听见秤砣响。',
  '他想把旧账本送到茶棚，于是正坐在茶棚角落里翻旧账本。',
  '柜上还压着一张旧当票，没人来赎。',
  '他欠柳娘三日的茶钱，说好开春还。',
  '柳娘守着一间茶棚，今天一早就把炉火生旺了。',
  '阿禾听说书人念过一句：“秤平不欺人”。',
].join('\n');

/* -------------------------------------------------------------------------- */
/* 合成夹具与断言工具                                                          */
/* -------------------------------------------------------------------------- */

/** 三人合成 brief：覆盖七类 life、四种 basis、saying 的 whole/half 与 obligation 的两种方向。 */
function baseBrief() {
  return {
    at: '腊月初三申时',
    place: '青石埠渡口茶棚',
    protagonist: '沈砚',
    locked: ['沈砚不知道新秤是谁换的'],
    reserved: ['换秤人的身份留到下一章'],
    people: [
      {
        name: '沈砚',
        life: [
          { kind: 'history', text: '在码头做过三年账房', basis: 'fixed', quote: '沈砚在码头做过三年账房' },
          { kind: 'history', text: '记得柜上还压着旧当票', basis: 'fixed', quote: '柜上还压着一张旧当票' },
          { kind: 'feeling', text: '近来一听秤砣响就心慌', basis: 'proposal' },
          { kind: 'plan', text: '打算把旧账本送去茶棚', basis: 'fixed', quote: '想把旧账本送到茶棚' },
          { kind: 'doing', text: '手边摊着一本旧账', basis: 'fixed', quote: '正坐在茶棚角落里翻旧账本' },
          {
            kind: 'obligation', text: '手头还欠着茶钱', basis: 'fixed', quote: '欠柳娘三日的茶钱',
            debtKind: 'debt', role: 'debtor', counterparty: '柳娘', status: 'open',
          },
          { kind: 'unknown', text: '不知道新秤是谁送来的', basis: 'unknown' },
        ],
      },
      {
        name: '柳娘',
        life: [
          { kind: 'history', text: '守了这间茶棚十二年', basis: 'fixed', quote: '柳娘守着一间茶棚' },
          { kind: 'feeling', text: '今天心里发紧', basis: 'proposal' },
          { kind: 'doing', text: '正把炉火拨旺', basis: 'proposal' },
          {
            kind: 'saying', text: '听人说新秤称得偏轻', basis: 'rumor',
            heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false,
          },
          {
            kind: 'obligation', text: '曾答应开春前不催沈砚的茶钱', basis: 'proposal',
            debtKind: 'promise', role: 'promisor', counterparty: '沈砚', status: 'claimed',
          },
          { kind: 'unknown', text: '不知道新砣是谁送来的', basis: 'unknown' },
        ],
      },
      {
        name: '阿禾',
        life: [
          { kind: 'history', text: '去年才来茶棚帮工', basis: 'proposal' },
          { kind: 'feeling', text: '说不清自己怕不怕那杆新秤', basis: 'unknown' },
          {
            kind: 'saying', text: '听人念过一句老话', basis: 'fixed', quote: '秤平不欺人',
            heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'believes',
          },
          {
            kind: 'saying', text: '听说书里讲过“一诺千金”', basis: 'proposal', heard: 'half',
            origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'doubts',
          },
          {
            kind: 'saying', text: '赶车的说外乡客会来收旧秤', basis: 'rumor',
            heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: false,
          },
        ],
      },
    ],
  };
}

function minimal(overrides = {}) {
  return {
    at: '申时',
    place: '茶棚',
    protagonist: '甲',
    locked: [],
    reserved: [],
    people: [{ name: '甲', life: [] }],
    ...overrides,
  };
}

/** 单人「甲」的 brief，life 直接给数组；可覆盖其他顶层字段。 */
function oneLife(life, overrides = {}) {
  return minimal({ people: [{ name: '甲', life }], ...overrides });
}

function peopleNames(count) {
  return Array.from({ length: count }, (_, index) => `人${index + 1}`);
}

function manyPeopleBrief(count) {
  return minimal({
    protagonist: '人1',
    people: peopleNames(count).map(name => ({ name, life: [] })),
  });
}

function expectOk(raw) {
  const result = validateEntryBrief(raw);
  assert.equal(result.ok, true, result.ok ? '' : `意外失败：${result.code} / ${result.message}`);
  return result.value;
}

function expectFail(raw, code, forbidden = []) {
  let result;
  assert.doesNotThrow(() => { result = validateEntryBrief(raw); });
  assert.equal(result.ok, false);
  assert.equal(result.code, code);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
  assert.ok(SAFE_CODES.includes(result.code));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok']);
  for (const token of forbidden) {
    assert.equal(result.message.includes(token), false, `错误消息泄露了输入：${token}`);
    assert.equal(JSON.stringify(result).includes(token), false, `失败结果泄露了输入：${token}`);
  }
  return result;
}

function lifeOf(view, name) {
  const person = view.people.find(item => item.name === name);
  assert.ok(person, `找不到合成人物：${name}`);
  return person.life;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** 递归倒转对象键序（数组元素也处理），用来证明 canonical 不依赖输入键序。 */
function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).reverse().map(([key, child]) => [key, reverseKeys(child)]),
    );
  }
  return value;
}

/* -------------------------------------------------------------------------- */
/* 1. 归一化与默认值                                                           */
/* -------------------------------------------------------------------------- */

test('合法 brief：七类 life 分桶、默认 belief、默认 reach 与原文保留', () => {
  const raw = baseBrief();
  const snapshot = structuredClone(raw);
  const view = expectOk(raw);

  assert.equal(view.at, '腊月初三申时');
  assert.equal(view.place, '青石埠渡口茶棚');
  assert.equal(view.protagonist, '沈砚');
  assert.deepEqual(view.locked, ['沈砚不知道新秤是谁换的']);
  assert.deepEqual(view.reserved, ['换秤人的身份留到下一章']);
  assert.deepEqual(view.people.map(person => person.name), ['沈砚', '柳娘', '阿禾']);
  assert.deepEqual(raw, snapshot, '校验不得改写传入对象');

  const shen = lifeOf(view, '沈砚');
  assert.deepEqual(shen.history.map(item => item.text), ['在码头做过三年账房', '记得柜上还压着旧当票']);
  assert.equal(shen.history[0].basis, 'fixed');
  assert.equal(shen.history[0].quote, '沈砚在码头做过三年账房');
  assert.equal(shen.history[1].quote, '柜上还压着一张旧当票');
  assert.deepEqual(shen.feelings, [{ text: '近来一听秤砣响就心慌', basis: 'proposal' }]);
  assert.equal(Object.hasOwn(shen.feelings[0], 'quote'), false);
  assert.deepEqual(shen.plans.map(item => item.text), ['打算把旧账本送去茶棚']);
  assert.notEqual(shen.plans[0].quote, shen.plans[0].text, 'quote 是依据原文，不要求等于 text');
  assert.deepEqual(shen.doing.map(item => item.text), ['手边摊着一本旧账']);
  assert.deepEqual(shen.sayings, []);
  assert.deepEqual(shen.obligations, [{
    text: '手头还欠着茶钱', basis: 'fixed', quote: '欠柳娘三日的茶钱',
    debtKind: 'debt', role: 'debtor', counterparty: '柳娘', status: 'open',
  }]);
  assert.deepEqual(shen.unknowns, [{ text: '不知道新秤是谁送来的', basis: 'unknown' }]);

  const liu = lifeOf(view, '柳娘');
  assert.equal(liu.history.length, 1);
  assert.equal(liu.history[0].quote, '柳娘守着一间茶棚');
  assert.equal(liu.feelings[0].basis, 'proposal');
  assert.equal(liu.doing[0].basis, 'proposal');
  assert.equal(liu.sayings.length, 1);
  assert.deepEqual(liu.sayings[0], {
    text: '听人说新秤称得偏轻', basis: 'rumor', heard: 'whole', origin: 'unknown',
    sourceKnown: false, meaningKnown: false, belief: 'unknown',
  });
  assert.equal(Object.hasOwn(liu.sayings[0], 'quote'), false);
  assert.equal(liu.obligations[0].debtKind, 'promise');
  assert.equal(liu.obligations[0].role, 'promisor');
  assert.equal(liu.obligations[0].counterparty, '沈砚');
  assert.equal(liu.obligations[0].status, 'claimed');
  assert.equal(liu.unknowns[0].text, '不知道新砣是谁送来的');

  const he = lifeOf(view, '阿禾');
  assert.equal(he.history[0].basis, 'proposal');
  assert.equal(he.feelings[0].basis, 'unknown');
  assert.equal(he.sayings.length, 3);
  assert.equal(he.sayings[0].belief, 'believes');
  assert.equal(he.sayings[0].origin, 'in-world');
  assert.equal(he.sayings[0].quote, '秤平不欺人');
  assert.equal(he.sayings[1].heard, 'half');
  assert.equal(he.sayings[1].origin, 'real-world');
  assert.equal(he.sayings[1].sourceKnown, false);
  assert.equal(he.sayings[1].meaningKnown, false);
  assert.equal(he.sayings[1].belief, 'doubts');
  assert.equal(he.sayings[2].sourceKnown, true);
  assert.equal(he.sayings[2].belief, 'unknown', '缺省 belief 归一为 unknown');

  // 缺省 reach：3 人 → 6 个有序对，全见全清，顺序按 people 外层/内层。
  assert.deepEqual(view.reach, [
    { from: '沈砚', to: '柳娘', sight: true, hearing: 'clear' },
    { from: '沈砚', to: '阿禾', sight: true, hearing: 'clear' },
    { from: '柳娘', to: '沈砚', sight: true, hearing: 'clear' },
    { from: '柳娘', to: '阿禾', sight: true, hearing: 'clear' },
    { from: '阿禾', to: '沈砚', sight: true, hearing: 'clear' },
    { from: '阿禾', to: '柳娘', sight: true, hearing: 'clear' },
  ]);

  assert.deepEqual(entryBasisCounts(view), { fixed: 7, proposal: 6, rumor: 2, unknown: 3 });
  assert.deepEqual(entryBasisCounts(expectOk(minimal())), { fixed: 0, proposal: 0, rumor: 0, unknown: 0 });
  assert.deepEqual(
    Object.keys(view).sort(),
    ['at', 'locked', 'people', 'place', 'protagonist', 'reach', 'reserved'],
  );
  assert.deepEqual(raw, snapshot);
});

test('reach：缺省与空数组默认全见全清；给定行只覆盖指定方向；矩阵顺序固定', () => {
  const noReach = expectOk(baseBrief());
  const emptyReach = expectOk({ ...baseBrief(), reach: [] });
  assert.deepEqual(emptyReach, noReach);
  assert.deepEqual(emptyReach.reach, noReach.reach);

  const overrides = [
    { from: '沈砚', to: '柳娘', sight: false, hearing: 'none' },
    { from: '柳娘', to: '阿禾', sight: true, hearing: 'partial' },
    { from: '阿禾', to: '沈砚', sight: false, hearing: 'clear' },
  ];
  const view = expectOk({ ...baseBrief(), reach: overrides });
  assert.equal(view.reach.length, 6);
  const row = (from, to) => view.reach.find(item => item.from === from && item.to === to);
  assert.deepEqual(row('沈砚', '柳娘'), { from: '沈砚', to: '柳娘', sight: false, hearing: 'none' });
  assert.deepEqual(row('柳娘', '阿禾'), { from: '柳娘', to: '阿禾', sight: true, hearing: 'partial' });
  assert.deepEqual(row('阿禾', '沈砚'), { from: '阿禾', to: '沈砚', sight: false, hearing: 'clear' });
  // 没被覆盖的方向仍是默认全见全清
  assert.deepEqual(row('沈砚', '阿禾'), { from: '沈砚', to: '阿禾', sight: true, hearing: 'clear' });
  assert.deepEqual(row('柳娘', '沈砚'), { from: '柳娘', to: '沈砚', sight: true, hearing: 'clear' });
  assert.deepEqual(row('阿禾', '柳娘'), { from: '阿禾', to: '柳娘', sight: true, hearing: 'clear' });

  // 输入行的顺序不影响归一矩阵与 canonical
  const shuffled = expectOk({ ...baseBrief(), reach: [overrides[2], overrides[0], overrides[1]] });
  assert.deepEqual(shuffled, view);
  assert.equal(canonicalEntryBrief(shuffled), canonicalEntryBrief(view));

  // 显式写回默认行与没写等价
  const explicitDefault = expectOk({
    ...baseBrief(),
    reach: [{ from: '沈砚', to: '柳娘', sight: true, hearing: 'clear' }],
  });
  assert.deepEqual(explicitDefault, noReach);

  // 单人场：没有有序对
  assert.deepEqual(expectOk(minimal()).reach, []);
  assert.deepEqual(expectOk({ ...minimal(), reach: [] }).reach, []);

  // 8 人：默认 56 行，恰好覆盖全部有序对
  const eight = expectOk(manyPeopleBrief(ENTRY_LIMITS.people));
  assert.equal(eight.reach.length, 56);
  assert.equal(eight.reach.every(item => item.sight === true && item.hearing === 'clear'), true);
  assert.equal(new Set(eight.reach.map(item => `${item.from}→${item.to}`)).size, 56);
});

test('reach 反例：自指、非本场人、坏字段、重复行与越界行数都是安全失败', () => {
  const withReach = row => ({ ...baseBrief(), reach: [row] });
  expectFail(withReach({ from: '沈砚', to: '沈砚', sight: true, hearing: 'clear' }), 'invalid');
  expectFail(withReach({ from: '沈砚', to: '路人', sight: true, hearing: 'clear' }), 'scope');
  expectFail(withReach({ from: '路人', to: '沈砚', sight: true, hearing: 'clear' }), 'scope');
  expectFail(withReach({ from: '沈砚', to: '柳娘', sight: 'yes', hearing: 'clear' }), 'invalid');
  expectFail(withReach({ from: '沈砚', to: '柳娘', sight: true, hearing: 'loud' }), 'invalid');
  expectFail(withReach({ from: '沈砚', to: '柳娘', sight: true }), 'invalid');
  expectFail(withReach({ from: '沈砚', to: '柳娘', hearing: 'clear' }), 'invalid');
  expectFail(withReach({ from: 1, to: '柳娘', sight: true, hearing: 'clear' }), 'invalid');
  expectFail(withReach(null), 'invalid');
  assert.equal(validateEntryBrief({ ...baseBrief(), reach: null }).ok, false);
  assert.equal(validateEntryBrief({ ...baseBrief(), reach: 'all' }).ok, false);
  expectFail({
    ...baseBrief(),
    reach: [
      { from: '沈砚', to: '柳娘', sight: false, hearing: 'none' },
      { from: '沈砚', to: '柳娘', sight: true, hearing: 'clear' },
    ],
  }, 'conflict');

  // 8 人时最多 56 个有序对；57 行直接越界
  const eight = manyPeopleBrief(ENTRY_LIMITS.people);
  const one = { from: '人1', to: '人2', sight: true, hearing: 'clear' };
  expectFail(
    { ...eight, reach: Array.from({ length: ENTRY_LIMITS.reachRows + 1 }, () => ({ ...one })) },
    'limit',
  );

  // reach 行的额外键被忽略（白名单），不进入归一视图
  const extra = expectOk(withReach({
    from: '沈砚', to: '柳娘', sight: false, hearing: 'none', note: '不应外带',
  }));
  assert.deepEqual(
    extra.reach.find(item => item.from === '沈砚' && item.to === '柳娘'),
    { from: '沈砚', to: '柳娘', sight: false, hearing: 'none' },
  );
});

/* -------------------------------------------------------------------------- */
/* 2. 分类 / basis / 各 kind 的字段规则                                        */
/* -------------------------------------------------------------------------- */

test('life 分类与 basis：事实四类不许 rumor；saying/obligation 可用四种 basis；unknown 只能 basis=unknown', () => {
  const buckets = { history: 'history', feeling: 'feelings', plan: 'plans', doing: 'doing' };
  for (const kind of ['history', 'feeling', 'plan', 'doing']) {
    for (const basis of ['fixed', 'proposal', 'unknown']) {
      const view = expectOk(oneLife([{ kind, text: `${kind}-${basis} 的合成材料`, basis }]));
      const bucket = buckets[kind];
      assert.equal(view.people[0].life[bucket].length, 1);
      assert.equal(view.people[0].life[bucket][0].basis, basis);
      assert.equal(Object.hasOwn(view.people[0].life[bucket][0], 'quote'), false);
    }
    expectFail(oneLife([{ kind, text: '传闻不能直接算本人生活', basis: 'rumor' }]), 'invalid');
  }

  const sayingBase = {
    kind: 'saying', text: '听过的一句说法', heard: 'whole', origin: 'in-world',
    sourceKnown: false, meaningKnown: false,
  };
  for (const basis of ENTRY_BASES) {
    const view = expectOk(oneLife([{ ...sayingBase, basis }]));
    assert.equal(view.people[0].life.sayings[0].basis, basis);
  }

  const debtBase = {
    kind: 'obligation', text: '欠着对门的一笔钱', debtKind: 'debt', role: 'debtor',
    counterparty: '对门', status: 'open',
  };
  for (const basis of ENTRY_BASES) {
    const view = expectOk(oneLife([{ ...debtBase, basis }]));
    assert.equal(view.people[0].life.obligations[0].basis, basis);
  }

  expectFail(oneLife([{ kind: 'unknown', text: '不知道的事', basis: 'fixed' }]), 'invalid');
  expectFail(oneLife([{ kind: 'unknown', text: '不知道的事', basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ kind: 'unknown', text: '不知道的事', basis: 'rumor' }]), 'invalid');
  const unknown = expectOk(oneLife([{ kind: 'unknown', text: '不知道的事', basis: 'unknown' }]));
  assert.deepEqual(unknown.people[0].life.unknowns, [{ text: '不知道的事', basis: 'unknown' }]);

  // 未知 kind / 缺 kind / 坏 basis 枚举
  expectFail(oneLife([{ kind: 'memory', text: '坏分类', basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ text: '缺分类', basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ kind: 'history', text: '坏依据', basis: 'tradition' }]), 'invalid');
  expectFail(oneLife([{ kind: 'saying', text: '坏依据', basis: 'hearsay', heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false }]), 'invalid');
});

test('saying：必填字段、半听不认源、belief 缺省与枚举、real-world 留在说法里', () => {
  const good = {
    kind: 'saying', text: '听人说过一句旧话', basis: 'rumor',
    heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false,
  };
  for (const field of ['heard', 'origin', 'sourceKnown', 'meaningKnown']) {
    const item = { ...good };
    delete item[field];
    expectFail(oneLife([item]), 'invalid');
  }
  expectFail(oneLife([{ ...good, heard: 'some' }]), 'invalid');
  expectFail(oneLife([{ ...good, origin: 'elsewhere' }]), 'invalid');
  expectFail(oneLife([{ ...good, sourceKnown: 'false' }]), 'invalid');
  expectFail(oneLife([{ ...good, meaningKnown: 0 }]), 'invalid');

  for (const belief of ENTRY_BELIEFS) {
    assert.equal(expectOk(oneLife([{ ...good, belief }])).people[0].life.sayings[0].belief, belief);
  }
  assert.equal(expectOk(oneLife([good])).people[0].life.sayings[0].belief, 'unknown');
  expectFail(oneLife([{ ...good, belief: 'hopes' }]), 'invalid');

  // 半听：sourceKnown 只能 false；whole 可以认源；half 的 meaningKnown 不强制
  expectFail(oneLife([{ ...good, heard: 'half', sourceKnown: true }]), 'invalid');
  assert.equal(
    expectOk(oneLife([{ ...good, heard: 'half', sourceKnown: false }])).people[0].life.sayings[0].heard,
    'half',
  );
  assert.equal(
    expectOk(oneLife([{ ...good, heard: 'whole', sourceKnown: true }])).people[0].life.sayings[0].sourceKnown,
    true,
  );
  assert.equal(
    expectOk(oneLife([{ ...good, heard: 'half', sourceKnown: false, meaningKnown: true }])).people[0].life.sayings[0].meaningKnown,
    true,
  );

  // real-world 只是听过的书外掌故：留在 sayings，不混入 history/本人经历。
  const real = expectOk(oneLife([
    { kind: 'history', text: '只记得自己家的事', basis: 'proposal' },
    {
      ...good, text: '听来的一段书外掌故', origin: 'real-world', heard: 'half',
      sourceKnown: false, meaningKnown: false, belief: 'doubts',
    },
  ]));
  assert.equal(real.people[0].life.history.length, 1);
  assert.equal(real.people[0].life.history[0].text, '只记得自己家的事');
  assert.equal(real.people[0].life.sayings.length, 1);
  assert.deepEqual(real.people[0].life.sayings[0], {
    text: '听来的一段书外掌故', basis: 'rumor', heard: 'half', origin: 'real-world',
    sourceKnown: false, meaningKnown: false, belief: 'doubts',
  });
  assert.equal(real.people[0].life.history.some(item => item.text.includes('掌故')), false);
  // 投影里 real-world 也仍标在 saying 上，不会被改写成本世界历史
  const realProjection = entrySceneProjection(real).people[0].life;
  assert.equal(realProjection.history.length, 1);
  assert.equal(realProjection.sayings[0].origin, 'real-world');
  assert.equal(realProjection.sayings[0].sourceKnown, false);
  assert.equal(realProjection.sayings[0].meaningKnown, false);

  // 跨类载荷字段直接拒绝
  expectFail(oneLife([{ kind: 'history', text: '甲', basis: 'proposal', heard: 'whole' }]), 'invalid');
  expectFail(oneLife([{ kind: 'feeling', text: '甲', basis: 'proposal', origin: 'in-world' }]), 'invalid');
  expectFail(oneLife([{ kind: 'plan', text: '甲', basis: 'proposal', belief: 'believes' }]), 'invalid');
  expectFail(oneLife([{ kind: 'doing', text: '甲', basis: 'proposal', status: 'open' }]), 'invalid');
  expectFail(oneLife([{ ...good, debtKind: 'debt' }]), 'invalid');
  expectFail(oneLife([{ ...good, role: 'debtor' }]), 'invalid');
  expectFail(oneLife([{ ...good, counterparty: '甲' }]), 'invalid');
  expectFail(oneLife([{ ...good, status: 'open' }]), 'invalid');
});

test('obligation：debt/promise 与角色成对，方向、对手方与状态原样保留', () => {
  const pairs = [
    ['debt', 'debtor'], ['debt', 'creditor'], ['promise', 'promisor'], ['promise', 'promisee'],
  ];
  for (const [debtKind, role] of pairs) {
    const item = {
      kind: 'obligation', text: '方向测试', basis: 'proposal',
      debtKind, role, counterparty: '对门', status: 'open',
    };
    const { kind: _kind, ...expected } = item;
    const view = expectOk(oneLife([item]));
    assert.deepEqual(view.people[0].life.obligations[0], expected);
  }
  for (const [debtKind, role] of [
    ['debt', 'promisor'], ['debt', 'promisee'], ['promise', 'debtor'], ['promise', 'creditor'],
  ]) {
    expectFail(oneLife([{
      kind: 'obligation', text: '方向写反', basis: 'proposal',
      debtKind, role, counterparty: '对门', status: 'open',
    }]), 'invalid');
  }

  const base = {
    kind: 'obligation', text: '一笔欠付', basis: 'proposal',
    debtKind: 'debt', role: 'debtor', counterparty: '对门', status: 'open',
  };
  for (const field of ['debtKind', 'role', 'counterparty', 'status']) {
    const item = { ...base };
    delete item[field];
    expectFail(oneLife([item]), 'invalid');
  }
  expectFail(oneLife([{ ...base, counterparty: '' }]), 'invalid');
  expectFail(oneLife([{ ...base, counterparty: '   ' }]), 'invalid');
  expectFail(oneLife([{ ...base, counterparty: '对门\n掌柜' }]), 'invalid');
  expectFail(oneLife([{ ...base, debtKind: 'loan' }]), 'invalid');
  expectFail(oneLife([{ ...base, role: 'owner' }]), 'invalid');
  expectFail(oneLife([{ ...base, status: 'closed' }]), 'invalid');
  for (const status of ENTRY_OBLIGATION_STATUSES) {
    assert.equal(expectOk(oneLife([{ ...base, status }])).people[0].life.obligations[0].status, status);
  }
  expectFail(oneLife([{ ...base, counterparty: '对'.repeat(ENTRY_LIMITS.name + 1) }]), 'limit');
  assert.equal(
    expectOk(oneLife([{ ...base, counterparty: '对'.repeat(ENTRY_LIMITS.name) }])).people[0].life.obligations[0].counterparty.length,
    ENTRY_LIMITS.name,
  );

  // 近似两份只差方向：投影保留各自方向，canonical 不同，绝不倒置关系。
  const debtor = expectOk(oneLife([base]));
  const creditor = expectOk(oneLife([{ ...base, role: 'creditor' }]));
  const projection = name => entrySceneProjection(name).people[0].life.obligations[0];
  assert.equal(projection(debtor).role, 'debtor');
  assert.equal(projection(creditor).role, 'creditor');
  assert.equal(projection(debtor).debtKind, 'debt');
  assert.equal(projection(debtor).counterparty, '对门');
  assert.equal(projection(debtor).status, 'open');
  assert.notEqual(canonicalEntryBrief(debtor), canonicalEntryBrief(creditor));
  // 借贷改承诺必须同时改角色
  expectFail(oneLife([{ ...base, debtKind: 'promise' }]), 'invalid');
  assert.equal(
    expectOk(oneLife([{ ...base, debtKind: 'promise', role: 'promisor' }])).people[0].life.obligations[0].role,
    'promisor',
  );
});

test('unknown 与 quote：unknown 只含 kind/text/basis；quote 只许 fixed/proposal/rumor，且非空有界', () => {
  const unknown = { kind: 'unknown', text: '不知道的事', basis: 'unknown' };
  for (const extra of [
    { quote: '某句引文' }, { heard: 'whole' }, { belief: 'believes' }, { debtKind: 'debt' },
    { role: 'debtor' }, { counterparty: '对门' }, { status: 'open' }, { origin: 'in-world' },
    { sourceKnown: false }, { meaningKnown: false },
  ]) {
    expectFail(oneLife([{ ...unknown, ...extra }]), 'invalid');
  }
  expectFail(oneLife([{ kind: 'unknown', text: '不知道的事' }]), 'invalid');

  for (const basis of ['fixed', 'proposal']) {
    const view = expectOk(oneLife([{
      kind: 'history', text: '本人经历', basis, quote: '腊月初三，渡口的秤换了新砣。',
    }]));
    assert.equal(view.people[0].life.history[0].quote, '腊月初三，渡口的秤换了新砣。');
  }
  // 事实现实类不许 rumor，但 saying / obligation 的 rumor 条目可以带 quote
  const rumorQuote = expectOk(oneLife([
    {
      kind: 'saying', text: '一句传闻', basis: 'rumor', quote: '腊月初三，渡口的秤换了新砣。',
      heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false,
    },
    {
      kind: 'obligation', text: '传闻里的一笔欠付', basis: 'rumor', quote: '腊月初三，渡口的秤换了新砣。',
      debtKind: 'debt', role: 'creditor', counterparty: '乙', status: 'claimed',
    },
  ]));
  assert.equal(rumorQuote.people[0].life.sayings[0].quote, '腊月初三，渡口的秤换了新砣。');
  assert.equal(rumorQuote.people[0].life.obligations[0].quote, '腊月初三，渡口的秤换了新砣。');
  // basis=unknown 不接受 quote
  expectFail(oneLife([{ kind: 'history', text: '不确定的事', basis: 'unknown', quote: '某句引文' }]), 'invalid');
  expectFail(oneLife([{
    kind: 'saying', text: '不确定的说法', basis: 'unknown', quote: '某句引文',
    heard: 'whole', origin: 'unknown', sourceKnown: false, meaningKnown: false,
  }]), 'invalid');
  expectFail(oneLife([{
    kind: 'obligation', text: '不确定的欠付', basis: 'unknown', quote: '某句引文',
    debtKind: 'debt', role: 'debtor', counterparty: '对门', status: 'open',
  }]), 'invalid');

  // quote 必须是字符串且 trim 后非空
  for (const bad of ['', '   ', 42, null, { text: '某句' }, ['某句']]) {
    expectFail(oneLife([{ kind: 'history', text: '本人经历', basis: 'fixed', quote: bad }]), 'invalid');
  }
  assert.equal(
    expectOk(oneLife([{ kind: 'history', text: '本人经历', basis: 'fixed', quote: '文'.repeat(ENTRY_LIMITS.quote) }]))
      .people[0].life.history[0].quote.length,
    ENTRY_LIMITS.quote,
  );
  expectFail(
    oneLife([{ kind: 'history', text: '本人经历', basis: 'fixed', quote: '文'.repeat(ENTRY_LIMITS.quote + 1) }]),
    'limit',
  );

  // unknown 的未知额外键不进视图（owner/sourcePath/privateNote 都不认识）
  const withExtras = expectOk(oneLife([{
    ...unknown, owner: '某作者', sourcePath: '某路径.md', privateNote: '不外传',
  }]));
  assert.deepEqual(withExtras.people[0].life.unknowns[0], { text: '不知道的事', basis: 'unknown' });
  assert.deepEqual(Object.keys(withExtras.people[0].life.unknowns[0]).sort(), ['basis', 'text']);
});

/* -------------------------------------------------------------------------- */
/* 3. 上限、结构与安全失败                                                     */
/* -------------------------------------------------------------------------- */

test('上限边界：8 人、每人 64 条、text/quote 4000、at/place 200、locked/reserved 有界', () => {
  assert.deepEqual(
    {
      at: ENTRY_LIMITS.at,
      place: ENTRY_LIMITS.place,
      name: ENTRY_LIMITS.name,
      text: ENTRY_LIMITS.text,
      quote: ENTRY_LIMITS.quote,
      restrictionItem: ENTRY_LIMITS.restrictionItem,
      restrictionItems: ENTRY_LIMITS.restrictionItems,
      people: ENTRY_LIMITS.people,
      lifePerPerson: ENTRY_LIMITS.lifePerPerson,
      reachRows: ENTRY_LIMITS.reachRows,
    },
    {
      at: 200, place: 200, name: 80, text: 4000, quote: 4000,
      restrictionItem: 200, restrictionItems: 64, people: 8, lifePerPerson: 64, reachRows: 56,
    },
  );

  const makeLife = count => Array.from({ length: count }, (_, index) => ({
    kind: 'unknown', text: `未知 ${index + 1}`, basis: 'unknown',
  }));
  assert.equal(
    expectOk(oneLife(makeLife(ENTRY_LIMITS.lifePerPerson))).people[0].life.unknowns.length,
    ENTRY_LIMITS.lifePerPerson,
  );
  expectFail(oneLife(makeLife(ENTRY_LIMITS.lifePerPerson + 1)), 'limit');

  expectFail(minimal({ people: [{ name: '甲' }] }), 'invalid');
  expectFail(oneLife('不是数组'), 'invalid');
  expectFail(oneLife([null]), 'invalid');
  expectFail(oneLife([42]), 'invalid');
  expectFail(oneLife(['文本']), 'invalid');
  expectFail(oneLife([[{ kind: 'unknown', text: '包在数组里', basis: 'unknown' }]]), 'invalid');
  expectFail(oneLife([{ kind: 'history', basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ kind: 'history', text: '   ', basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ kind: 'history', text: '\n\t', basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ kind: 'history', text: 7, basis: 'proposal' }]), 'invalid');
  expectFail(oneLife([{ text: '没有 kind', basis: 'proposal' }]), 'invalid');

  // text 不 trim 原值，只按 trim 判非空
  assert.equal(
    expectOk(oneLife([{ kind: 'history', text: '  前后留白  ', basis: 'proposal' }])).people[0].life.history[0].text,
    '  前后留白  ',
  );
  assert.equal(
    expectOk(oneLife([{ kind: 'history', text: '文'.repeat(ENTRY_LIMITS.text), basis: 'proposal' }]))
      .people[0].life.history[0].text.length,
    ENTRY_LIMITS.text,
  );
  expectFail(
    oneLife([{ kind: 'history', text: '文'.repeat(ENTRY_LIMITS.text + 1), basis: 'proposal' }]),
    'limit',
  );

  // at / place
  assert.equal(expectOk(minimal({ at: '时'.repeat(ENTRY_LIMITS.at) })).at.length, ENTRY_LIMITS.at);
  expectFail(minimal({ at: '时'.repeat(ENTRY_LIMITS.at + 1) }), 'limit');
  assert.equal(expectOk(minimal({ place: '地'.repeat(ENTRY_LIMITS.place) })).place.length, ENTRY_LIMITS.place);
  expectFail(minimal({ place: '地'.repeat(ENTRY_LIMITS.place + 1) }), 'limit');
  for (const bad of ['', '   ', 1, null]) {
    expectFail(minimal({ at: bad }), 'invalid');
    expectFail(minimal({ place: bad }), 'invalid');
  }
  // 与派发层同一口径：at/place 不接受不可见控制字符与行分隔符，但允许普通换行/制表
  for (const bad of ['申\u0000时', '申\u0008时', '申\u2028时', '申\u2029时']) {
    expectFail(minimal({ at: bad }), 'invalid');
    expectFail(minimal({ place: bad }), 'invalid');
  }
  assert.equal(expectOk(minimal({ at: '申时\n点名', place: '茶棚\t里' })).at, '申时\n点名');
  expectFail({ ...minimal(), at: undefined }, 'invalid');
  expectFail({ ...minimal(), place: undefined }, 'invalid');

  // locked / reserved
  assert.deepEqual(expectOk(minimal({ locked: ['一', '二'], reserved: ['三'] })).locked, ['一', '二']);
  assert.deepEqual(expectOk(minimal({ locked: ['一', '二'], reserved: ['三'] })).reserved, ['三']);
  expectFail(minimal({ locked: '一' }), 'invalid');
  expectFail(minimal({ reserved: '一' }), 'invalid');
  expectFail(minimal({ locked: [1] }), 'invalid');
  expectFail(minimal({ locked: [''] }), 'invalid');
  expectFail(minimal({ locked: ['  '] }), 'invalid');
  expectFail(minimal({ locked: ['甲', '甲'] }), 'conflict');
  expectFail(minimal({ reserved: ['乙', '乙'] }), 'conflict');
  expectFail(minimal({ locked: ['共同'], reserved: ['共同'] }), 'conflict');
  expectFail(minimal({ locked: ['锁'.repeat(ENTRY_LIMITS.restrictionItem + 1)] }), 'limit');
  assert.equal(
    expectOk(minimal({ locked: ['锁'.repeat(ENTRY_LIMITS.restrictionItem)] })).locked[0].length,
    ENTRY_LIMITS.restrictionItem,
  );
  expectFail(
    minimal({ locked: Array.from({ length: ENTRY_LIMITS.restrictionItems + 1 }, (_, i) => `锁${i}`) }),
    'limit',
  );
  expectFail(
    minimal({ reserved: Array.from({ length: ENTRY_LIMITS.restrictionItems + 1 }, (_, i) => `留${i}`) }),
    'limit',
  );
  expectFail(minimal({ locked: undefined }), 'invalid');
  expectFail(minimal({ reserved: undefined }), 'invalid');
  assert.deepEqual(expectOk(minimal({ locked: ['  两边留白  '] })).locked, ['  两边留白  ']);
});

test('people 与姓名：1..8 人、唯一姓名、无控制字符、protagonist 必须在场', () => {
  assert.equal(validateEntryBrief(minimal({ people: [] })).code, 'invalid');
  assert.equal(validateEntryBrief(manyPeopleBrief(ENTRY_LIMITS.people + 1)).code, 'limit');
  assert.equal(expectOk(manyPeopleBrief(ENTRY_LIMITS.people)).people.length, ENTRY_LIMITS.people);

  expectFail(minimal({
    people: [{ name: '甲', life: [] }, { name: '甲', life: [] }],
    protagonist: '甲',
  }), 'conflict');
  expectFail(minimal({ protagonist: '乙' }), 'scope');
  expectFail(minimal({ protagonist: '' }), 'invalid');
  expectFail(minimal({ protagonist: '   ' }), 'invalid');
  expectFail({ ...minimal(), protagonist: undefined }, 'invalid');

  for (const bad of [
    '', '   ', ' 甲', '甲 ', '甲\n乙', '甲\t乙', '甲\u0000', '甲\u007f', '甲\u0085',
    '甲\u2028乙', '甲\u2029', 42, null, ['甲'],
  ]) {
    expectFail(minimal({
      people: [{ name: bad, life: [] }],
      protagonist: typeof bad === 'string' ? bad : '甲',
    }), 'invalid');
  }
  const eighty = '名'.repeat(ENTRY_LIMITS.name);
  assert.equal(
    expectOk(minimal({ people: [{ name: eighty, life: [] }], protagonist: eighty })).people[0].name,
    eighty,
  );
  const eightyOne = '名'.repeat(ENTRY_LIMITS.name + 1);
  assert.equal(
    validateEntryBrief(minimal({ people: [{ name: eightyOne, life: [] }], protagonist: eightyOne })).code,
    'limit',
  );
  expectFail(minimal({ people: [{ name: '甲', life: [] }, null], protagonist: '甲' }), 'invalid');
  expectFail(minimal({ people: '甲乙', protagonist: '甲' }), 'invalid');
  expectFail(minimal({ people: undefined }), 'invalid');
  assert.equal(expectOk(minimal()).people[0].life.history.length, 0);
  assert.deepEqual(
    Object.keys(expectOk(minimal()).people[0].life).sort(),
    ['doing', 'feelings', 'history', 'obligations', 'plans', 'sayings', 'unknowns'],
  );
});

test('额外键：认识的跨类字段拒绝；不认识的键忽略且不进视图/canonical/投影', () => {
  const raw = baseBrief();
  raw.owner = '作者甲';
  raw.cutoff = '第一章之前';
  raw.sourcePath = '资料/绝密路径.md';
  raw.privateNote = '作者点评不外传';
  raw.ownerMarker = 'TOP_EXTRA_8d2';
  raw.people[0].owner = '人物所有者';
  raw.people[0].privateNote = '人物私注';
  raw.people[0].life[0].owner = '条目所有者';
  raw.people[0].life[0].sourcePath = '条目路径';
  raw.people[0].life[0].privateNote = '条目私注';
  raw.people[0].life[0].extra = { nested: '额外数据' };
  raw.people[0].life.find(item => item.kind === 'unknown').extra = 'unknown 额外键';

  const clean = expectOk(baseBrief());
  const view = expectOk(raw);
  assert.deepEqual(view, clean);
  assert.equal(canonicalEntryBrief(view), canonicalEntryBrief(clean));
  for (const key of ['owner', 'cutoff', 'sourcePath', 'privateNote', 'ownerMarker', 'extra']) {
    assert.equal(Object.hasOwn(view, key), false);
    assert.equal(Object.hasOwn(view.people[0], key), false);
    assert.equal(Object.hasOwn(view.people[0].life.history[0], key), false);
  }
  const serialized = JSON.stringify(entrySceneProjection(view));
  for (const marker of [
    '作者甲', '第一章之前', '资料/绝密路径.md', '作者点评不外传', 'TOP_EXTRA_8d2',
    '人物所有者', '人物私注', '条目所有者', '条目路径', '条目私注', '额外数据', 'unknown 额外键',
  ]) {
    assert.equal(serialized.includes(marker), false, `投影泄露额外键内容：${marker}`);
  }

  // 认识的跨类字段反而会被拒绝（与不认识的额外键不同）
  expectFail(oneLife([{
    kind: 'obligation', text: '欠付', basis: 'proposal', debtKind: 'debt', role: 'debtor',
    counterparty: '对门', status: 'open', heard: 'whole',
  }]), 'invalid');
  expectFail(oneLife([{ kind: 'history', text: '经历', basis: 'proposal', heard: 'whole' }]), 'invalid');
  expectFail(oneLife([{ kind: 'unknown', text: '未知', basis: 'unknown', role: 'debtor' }]), 'invalid');
});

test('安全失败：不抛、code 只四类、message 不含原文/姓名/路径', () => {
  for (const raw of [undefined, null, 0, 1n, true, '文本', [], () => {}, Symbol('标记')]) {
    const result = validateEntryBrief(raw);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid');
    assert.equal(typeof result.message, 'string');
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok']);
  }

  const SECRET = '绝密原文SENTINEL_9f3a';
  const SECRET_PATH = 'C:/私密目录/绝密文件.md';

  // 合法位置藏了敏感串，但错误在别处触发：message 不得回显合法字段
  expectFail({ ...baseBrief(), at: SECRET_PATH, people: [] }, 'invalid', [SECRET_PATH, SECRET]);
  expectFail({ ...baseBrief(), place: SECRET_PATH, locked: ['重复', '重复'] }, 'conflict', [SECRET_PATH]);

  // 重复姓名、坏枚举、缺字段、越界等所有消息都不能含输入值
  expectFail(minimal({
    people: [{ name: SECRET, life: [] }, { name: SECRET, life: [] }],
    protagonist: SECRET,
  }), 'conflict', [SECRET]);
  expectFail(oneLife([{
    kind: 'saying', text: SECRET, basis: 'fixed', quote: SECRET, heard: 'some',
    origin: 'unknown', sourceKnown: false, meaningKnown: false,
  }]), 'invalid', [SECRET]);
  expectFail(minimal({ protagonist: SECRET }), 'scope', [SECRET]);
  expectFail({ ...baseBrief(), reach: [{ from: SECRET_PATH, to: '柳娘', sight: true, hearing: 'clear' }] }, 'scope', [SECRET_PATH]);
  expectFail(oneLife([{ kind: SECRET, text: '分类值藏密', basis: 'proposal' }]), 'invalid', [SECRET]);
  expectFail(oneLife([{ kind: 'history', text: '坏依据值藏密', basis: SECRET }]), 'invalid', [SECRET]);
  expectFail(oneLife([{
    kind: 'history', text: SECRET.repeat(Math.ceil((ENTRY_LIMITS.text + 1) / SECRET.length)), basis: 'proposal',
  }]), 'limit', [SECRET]);
  expectFail(minimal({ locked: [SECRET, SECRET] }), 'conflict', [SECRET]);
  expectFail(minimal({ at: SECRET_PATH, place: SECRET_PATH, locked: '坏' }), 'invalid', [SECRET_PATH]);

  // 异常路径：getter 抛错只转换成静态 invalid，不泄露异常消息
  const hostileError = {};
  Object.defineProperty(hostileError, 'at', {
    enumerable: true,
    get() { throw new Error(`异常消息里带 ${SECRET_PATH}`); },
  });
  expectFail(hostileError, 'invalid', [SECRET_PATH, SECRET]);

  const hostileThrow = {};
  Object.defineProperty(hostileThrow, 'people', {
    enumerable: true,
    get() { throw SECRET; },
  });
  expectFail(hostileThrow, 'invalid', [SECRET]);

  // 异常路径：嵌套 getter 抛错
  const hostileNested = baseBrief();
  Object.defineProperty(hostileNested.people[0].life[0], 'text', {
    enumerable: true,
    get() { throw new Error(SECRET); },
  });
  expectFail(hostileNested, 'invalid', [SECRET]);

  // 所有失败码都在允许的四种内
  const codeCases = [
    [oneLife([{ kind: 'history', text: '坏', basis: 'rumor' }]), 'invalid'],
    [minimal({ at: '时'.repeat(ENTRY_LIMITS.at + 1) }), 'limit'],
    [minimal({ locked: ['重复', '重复'] }), 'conflict'],
    [minimal({ protagonist: '外人' }), 'scope'],
  ];
  for (const [raw, code] of codeCases) {
    const result = expectFail(raw, code);
    assert.ok(SAFE_CODES.includes(result.code));
  }
});

/* -------------------------------------------------------------------------- */
/* 4. canonical 与引文                                                         */
/* -------------------------------------------------------------------------- */

test('canonicalEntryBrief：稳定 JSON、可回读为归一视图、对输入键序与额外键不敏感', () => {
  const view = expectOk(baseBrief());
  const canonical = canonicalEntryBrief(view);
  assert.equal(typeof canonical, 'string');
  assert.deepEqual(JSON.parse(canonical), view);
  assert.equal(canonical, JSON.stringify(JSON.parse(canonical)));
  assert.equal(canonicalEntryBrief(view), canonical);
  assert.equal(canonicalEntryBrief(JSON.parse(JSON.stringify(view))), canonical);

  // 输入对象键序不同 → 归一视图相同 → canonical 相同
  const reordered = expectOk(reverseKeys(baseBrief()));
  assert.deepEqual(reordered, view);
  assert.equal(canonicalEntryBrief(reordered), canonical);

  // 额外键不影响 canonical
  const extra = baseBrief();
  extra.owner = '某个 owner';
  extra.sourcePath = '某个路径.md';
  extra.people[0].life[0].owner = '条目 owner';
  extra.people[0].life[0].hidden = '额外隐藏字段';
  assert.equal(canonicalEntryBrief(expectOk(extra)), canonical);

  // 直接在归一视图上挂额外键也不影响，且不会进 canonical
  const dirty = structuredClone(view);
  dirty.owner = 'DIRTY_OWNER';
  dirty.people[0].privateNote = 'DIRTY_NOTE';
  dirty.people[0].life.history[0].hidden = 'DIRTY_HIDDEN';
  dirty.reach[0].secret = 'DIRTY_REACH';
  assert.equal(canonicalEntryBrief(dirty), canonical);
  assert.equal(canonical.includes('DIRTY'), false);

  // 默认 reach、[]、显式写回默认行 → 同一份 canonical
  assert.equal(canonicalEntryBrief(expectOk({ ...baseBrief(), reach: [] })), canonical);
  assert.equal(canonicalEntryBrief(expectOk({
    ...baseBrief(),
    reach: [{ from: '沈砚', to: '柳娘', sight: true, hearing: 'clear' }],
  })), canonical);
});

test('canonicalEntryBrief：任一实质字段变化都会改变哈希输入', () => {
  const base = canonicalEntryBrief(expectOk(baseBrief()));
  const changes = [
    ['at', raw => { raw.at = '腊月初三酉时'; }],
    ['place', raw => { raw.place = '青石埠码头'; }],
    ['protagonist', raw => { raw.protagonist = '柳娘'; }],
    ['locked 新增', raw => { raw.locked.push('新的保留线'); }],
    ['locked 内容', raw => { raw.locked = ['甲锁', '乙锁']; }],
    ['reserved', raw => { raw.reserved.push('新的保留'); }],
    ['people 顺序', raw => { [raw.people[0], raw.people[1]] = [raw.people[1], raw.people[0]]; }],
    ['name', raw => { raw.people[2].name = '阿禾改'; }],
    ['history text', raw => { raw.people[0].life[0].text = '在码头做过四年账房'; }],
    ['history basis', raw => { raw.people[0].life[0].basis = 'proposal'; }],
    ['history quote', raw => { raw.people[0].life[0].quote = '沈砚在码头做过三年账房，最怕听见秤砣响。'; }],
    ['history 去掉 quote', raw => { delete raw.people[0].life[0].quote; }],
    ['feeling basis', raw => { raw.people[0].life[2].basis = 'unknown'; }],
    ['saying belief', raw => { raw.people[2].life[2].belief = 'rejects'; }],
    ['saying heard', raw => { raw.people[2].life[2].heard = 'half'; }],
    ['saying origin', raw => { raw.people[2].life[2].origin = 'real-world'; }],
    ['saying meaningKnown', raw => { raw.people[2].life[2].meaningKnown = true; }],
    ['saying sourceKnown', raw => { raw.people[2].life[4].sourceKnown = false; }],
    ['saying text', raw => { raw.people[2].life[2].text = '听人念过另一句老话'; }],
    ['obligation role', raw => { raw.people[0].life[5].role = 'creditor'; }],
    ['obligation debtKind+role', raw => {
      raw.people[0].life[5].debtKind = 'promise';
      raw.people[0].life[5].role = 'promisor';
    }],
    ['obligation counterparty', raw => { raw.people[0].life[5].counterparty = '阿禾'; }],
    ['obligation status', raw => { raw.people[0].life[5].status = 'done'; }],
    ['obligation text', raw => { raw.people[0].life[5].text = '手头还欠着两文钱'; }],
    ['unknown text', raw => { raw.people[0].life[6].text = '不知道新秤是谁买来的'; }],
    ['删除一条', raw => { raw.people[2].life.pop(); }],
    ['新增一条', raw => { raw.people[0].life.push({ kind: 'feeling', text: '又添了一层不安', basis: 'proposal' }); }],
    ['reach sight', raw => { raw.reach = [{ from: '沈砚', to: '柳娘', sight: false, hearing: 'clear' }]; }],
    ['reach hearing', raw => { raw.reach = [{ from: '沈砚', to: '柳娘', sight: true, hearing: 'partial' }]; }],
  ];
  for (const [label, mutate] of changes) {
    const raw = baseBrief();
    mutate(raw);
    const result = validateEntryBrief(raw);
    assert.equal(result.ok, true, `${label}：${result.ok ? '' : result.message}`);
    assert.notEqual(canonicalEntryBrief(result.value), base, `canonical 未反映变化：${label}`);
  }
});

const QUOTE_SOURCE = [
  '第一行：腊月初三换新秤。',
  '第二行：旧账本还在茶棚。',
  '第三行：秤平不欺人。',
].join('\n');

function quoteBrief(life, overrides = {}) {
  return minimal({ people: [{ name: '甲', life }], ...overrides });
}

test('entryQuoteProblem：fixed 必带逐字 quote；带 quote 的其他 basis 也要能核回原文；按 LF 归一', () => {
  const view = expectOk(quoteBrief([
    { kind: 'history', text: '换秤的日子', basis: 'fixed', quote: '腊月初三换新秤' },
    { kind: 'feeling', text: '有点不安', basis: 'proposal' },
    { kind: 'plan', text: '想去看看新秤', basis: 'proposal', quote: '旧账本还在茶棚' },
    { kind: 'doing', text: '把账本摊开', basis: 'fixed', quote: '秤平不欺人' },
    {
      kind: 'saying', text: '一句老话', basis: 'rumor', quote: '秤平不欺人',
      heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false,
    },
    {
      kind: 'obligation', text: '欠着一笔', basis: 'fixed', quote: '旧账本还在茶棚',
      debtKind: 'debt', role: 'debtor', counterparty: '乙', status: 'open',
    },
    { kind: 'unknown', text: '不知道是谁', basis: 'unknown' },
  ]));
  assert.equal(entryQuoteProblem(view, QUOTE_SOURCE), undefined);
  assert.equal(entryQuoteProblem(view, QUOTE_SOURCE.replace(/\n/g, '\r\n')), undefined, 'source CRLF 归一后应可匹配 LF quote');
  assert.equal(entryQuoteProblem(view, QUOTE_SOURCE.replace(/\n/g, '\r')), undefined, 'source CR 也归一为 LF');

  // quote 自身是 CRLF、source 是 LF：同样按 LF 归一后匹配
  const crlfQuote = expectOk(quoteBrief([
    {
      kind: 'history', text: '两行原文', basis: 'fixed',
      quote: '第一行：腊月初三换新秤。\r\n第二行：旧账本还在茶棚。',
    },
  ]));
  assert.equal(entryQuoteProblem(crlfQuote, QUOTE_SOURCE), undefined);

  // text 不必出现在原文；核对的是 quote，不是 text
  const paraphrase = expectOk(quoteBrief([
    { kind: 'history', text: '完全改写过的说法', basis: 'fixed', quote: '腊月初三换新秤' },
  ]));
  assert.equal(entryQuoteProblem(paraphrase, QUOTE_SOURCE), undefined);
});

test('entryQuoteProblem：缺 quote、引文不在原文、只有空白差异都拒绝；proposal/rumor 无 quote 不核', () => {
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '只有说法', basis: 'fixed' }])), QUOTE_SOURCE),
    'missing_quote',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'saying', text: '一句老话', basis: 'fixed', heard: 'whole', origin: 'in-world',
      sourceKnown: false, meaningKnown: false,
    }])), QUOTE_SOURCE),
    'missing_quote',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'obligation', text: '一笔欠付', basis: 'fixed', debtKind: 'debt', role: 'debtor',
      counterparty: '乙', status: 'open',
    }])), QUOTE_SOURCE),
    'missing_quote',
  );

  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '换秤', basis: 'fixed', quote: '腊月初三换了新秤' }])), QUOTE_SOURCE),
    'quote_not_found',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'saying', text: '一句老话', basis: 'fixed', quote: '秤平不欺人。',
      heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false,
    }])), QUOTE_SOURCE),
    undefined,
  );

  // 只差空白/标点 → 不匹配（不 trim、不模糊）
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '换秤', basis: 'fixed', quote: '  腊月初三换新秤  ' }])), QUOTE_SOURCE),
    'quote_not_found',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '换秤', basis: 'fixed', quote: '腊月初三换新秤。 ' }])), QUOTE_SOURCE),
    'quote_not_found',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'history', text: '两行', basis: 'fixed',
      quote: '第一行：腊月初三换新秤。\n第二行：旧账本还在茶棚。',
    }])), QUOTE_SOURCE),
    undefined,
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'history', text: '两行', basis: 'fixed',
      quote: '第一行：腊月初三换新秤。\n 第二行：旧账本还在茶棚。',
    }])), QUOTE_SOURCE),
    'quote_not_found',
  );

  // proposal / rumor 本可不带 quote；带了就必须找到
  assert.equal(entryQuoteProblem(expectOk(quoteBrief([{ kind: 'feeling', text: '不安', basis: 'proposal' }])), QUOTE_SOURCE), undefined);
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'feeling', text: '不安', basis: 'proposal', quote: '腊月初三换新秤' }])), QUOTE_SOURCE),
    undefined,
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'feeling', text: '不安', basis: 'proposal', quote: '原文里没有这句' }])), QUOTE_SOURCE),
    'quote_not_found',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'saying', text: '老话', basis: 'rumor', quote: '原文里没有这句',
      heard: 'half', origin: 'unknown', sourceKnown: false, meaningKnown: false,
    }])), QUOTE_SOURCE),
    'quote_not_found',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{
      kind: 'obligation', text: '欠付', basis: 'rumor', debtKind: 'debt', role: 'creditor',
      counterparty: '乙', status: 'claimed',
    }])), QUOTE_SOURCE),
    undefined,
  );
  // basis=unknown 的条目（非 unknown kind）没有 quote 时无需核对
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '存疑', basis: 'unknown' }])), QUOTE_SOURCE),
    undefined,
  );

  // 空原文 / 不相干原文
  assert.equal(entryQuoteProblem(expectOk(quoteBrief([{ kind: 'feeling', text: '不安', basis: 'proposal' }])), ''), undefined);
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '存疑', basis: 'fixed', quote: '腊月初三换新秤' }])), ''),
    'quote_not_found',
  );
  assert.equal(
    entryQuoteProblem(expectOk(quoteBrief([{ kind: 'history', text: '存疑', basis: 'fixed', quote: '腊月初三换新秤' }])), '完全不相干的原文'),
    'quote_not_found',
  );

  // 「带 quote 的条目」即使 basis 不是 fixed（手工拼出的视图）也要核
  const crafted = expectOk(quoteBrief([{ kind: 'history', text: '存疑', basis: 'unknown' }]));
  crafted.people[0].life.history[0].quote = '原文里没有这句';
  assert.equal(entryQuoteProblem(crafted, QUOTE_SOURCE), 'quote_not_found');

  // 按 people 顺序 → 类别顺序报第一个问题
  const orderA = expectOk(minimal({
    people: [
      { name: '甲', life: [{ kind: 'feeling', text: '感觉', basis: 'proposal', quote: '找不到的引文' }] },
      { name: '乙', life: [{ kind: 'history', text: '经历', basis: 'fixed' }] },
    ],
  }));
  assert.equal(entryQuoteProblem(orderA, QUOTE_SOURCE), 'quote_not_found');
  const orderB = expectOk(minimal({
    people: [
      { name: '甲', life: [{ kind: 'history', text: '经历', basis: 'fixed' }] },
      { name: '乙', life: [{ kind: 'feeling', text: '感觉', basis: 'proposal', quote: '找不到的引文' }] },
    ],
  }));
  assert.equal(entryQuoteProblem(orderB, QUOTE_SOURCE), 'missing_quote');
});

/* -------------------------------------------------------------------------- */
/* 5. 按人白名单投影                                                           */
/* -------------------------------------------------------------------------- */

test('entrySceneProjection：只按人白名单复制，不带 quote/owner/来源/locked/reserved/额外键', () => {
  const raw = baseBrief();
  raw.owner = '作者OWNER_9c1';
  raw.cutoff = '第一章之前CUTOFF_9c1';
  raw.sourcePath = '资料/来源路径SOURCE_9c1.md';
  raw.sourceRevision = 'sha256:SOURCE9c1';
  raw.privateNote = '作者点评PRIVATE_9c1';
  raw.people[0].privateNote = '人物私注PERSON_9c1';
  for (const person of raw.people) {
    for (const item of person.life) {
      item.owner = '条目来源OWNER_9c1';
      item.sourcePath = '条目路径SOURCE_9c1.md';
      item.privateNote = '条目私注PRIVATE_9c1';
      item.extra = '额外键EXTRA_9c1';
    }
  }
  raw.reach = [{
    from: '沈砚', to: '柳娘', sight: false, hearing: 'partial', reason: '额外键REACH_9c1',
  }];

  const view = expectOk(raw);
  assert.deepEqual(view.reach.find(item => item.from === '沈砚' && item.to === '柳娘'), {
    from: '沈砚', to: '柳娘', sight: false, hearing: 'partial',
  });
  const projection = entrySceneProjection(view);

  assert.deepEqual(Object.keys(projection).sort(), ['asOf', 'people', 'place', 'reach']);
  assert.equal(projection.asOf, view.at);
  assert.equal(projection.place, view.place);
  assert.equal(projection.people.length, 3);
  assert.deepEqual(projection.people.map(person => person.name), ['沈砚', '柳娘', '阿禾']);
  for (const person of projection.people) {
    assert.deepEqual(Object.keys(person).sort(), ['life', 'name']);
    assert.deepEqual(
      Object.keys(person.life).sort(),
      ['asOf', 'doing', 'feelings', 'history', 'note', 'obligations', 'plans', 'sayings', 'unknowns'],
    );
    assert.equal(person.life.asOf, '腊月初三申时');
    assert.equal(person.life.note, ENTRY_LIFE_NOTE);
  }
  assert.equal(projection.people[0].life.note, projection.people[1].life.note);
  assert.equal(projection.people[0].life.note, projection.people[2].life.note);

  const shen = projection.people[0].life;
  assert.deepEqual(shen.history, [
    { text: '在码头做过三年账房', basis: 'fixed' },
    { text: '记得柜上还压着旧当票', basis: 'fixed' },
  ]);
  assert.deepEqual(shen.feelings, [{ text: '近来一听秤砣响就心慌', basis: 'proposal' }]);
  assert.deepEqual(shen.plans, [{ text: '打算把旧账本送去茶棚', basis: 'fixed' }]);
  assert.deepEqual(shen.doing, [{ text: '手边摊着一本旧账', basis: 'fixed' }]);
  assert.deepEqual(shen.sayings, []);
  assert.deepEqual(shen.obligations, [{
    text: '手头还欠着茶钱', basis: 'fixed', debtKind: 'debt', role: 'debtor',
    counterparty: '柳娘', status: 'open',
  }]);
  assert.deepEqual(shen.unknowns, ['不知道新秤是谁送来的']);

  const liu = projection.people[1].life;
  assert.deepEqual(liu.history, [{ text: '守了这间茶棚十二年', basis: 'fixed' }]);
  assert.deepEqual(liu.feelings, [{ text: '今天心里发紧', basis: 'proposal' }]);
  assert.deepEqual(liu.doing, [{ text: '正把炉火拨旺', basis: 'proposal' }]);
  assert.deepEqual(liu.sayings, [{
    text: '听人说新秤称得偏轻', basis: 'rumor', heard: 'whole', origin: 'unknown',
    sourceKnown: false, meaningKnown: false, belief: 'unknown',
  }]);
  assert.deepEqual(liu.obligations, [{
    text: '曾答应开春前不催沈砚的茶钱', basis: 'proposal', debtKind: 'promise',
    role: 'promisor', counterparty: '沈砚', status: 'claimed',
  }]);
  assert.deepEqual(liu.unknowns, ['不知道新砣是谁送来的']);

  const he = projection.people[2].life;
  assert.deepEqual(he.history, [{ text: '去年才来茶棚帮工', basis: 'proposal' }]);
  assert.deepEqual(he.feelings, [{ text: '说不清自己怕不怕那杆新秤', basis: 'unknown' }]);
  assert.deepEqual(he.doing, []);
  assert.deepEqual(he.sayings, [
    {
      text: '听人念过一句老话', basis: 'fixed', heard: 'whole', origin: 'in-world',
      sourceKnown: false, meaningKnown: false, belief: 'believes',
    },
    {
      text: '听说书里讲过“一诺千金”', basis: 'proposal', heard: 'half', origin: 'real-world',
      sourceKnown: false, meaningKnown: false, belief: 'doubts',
    },
    {
      text: '赶车的说外乡客会来收旧秤', basis: 'rumor', heard: 'whole', origin: 'in-world',
      sourceKnown: true, meaningKnown: false, belief: 'unknown',
    },
  ]);
  assert.deepEqual(he.obligations, []);
  assert.deepEqual(he.unknowns, []);

  // 每个投影条目的键集合都是白名单
  for (const person of projection.people) {
    for (const bucket of ['history', 'feelings', 'plans', 'doing']) {
      for (const item of person.life[bucket]) {
        assert.deepEqual(Object.keys(item).sort(), ['basis', 'text'], `${bucket} 条目键集合`);
      }
    }
    for (const item of person.life.sayings) {
      assert.deepEqual(
        Object.keys(item).sort(),
        ['basis', 'belief', 'heard', 'meaningKnown', 'origin', 'sourceKnown', 'text'],
        'saying 条目键集合',
      );
    }
    for (const item of person.life.obligations) {
      assert.deepEqual(
        Object.keys(item).sort(),
        ['basis', 'counterparty', 'debtKind', 'role', 'status', 'text'],
        'obligation 条目键集合',
      );
    }
    for (const unknown of person.life.unknowns) assert.equal(typeof unknown, 'string');
  }

  // 深度扫描：任何层级都不出现禁用键
  const forbiddenKeys = new Set([
    'quote', 'owner', 'cutoff', 'sourcePath', 'sourceRevision', 'privateNote', 'locked', 'reserved',
    'protagonist', 'extra', 'reason', 'source', 'hidden',
  ]);
  const seenKeys = new Set();
  const walkKeys = value => {
    if (Array.isArray(value)) {
      for (const child of value) walkKeys(child);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        seenKeys.add(key);
        walkKeys(child);
      }
    }
  };
  walkKeys(projection);
  for (const key of forbiddenKeys) assert.equal(seenKeys.has(key), false, `投影出现禁用键：${key}`);
  assert.equal(seenKeys.has('note'), true, '投影应保留统一说明 note');

  // 引文、保留事项、owner/cutoff/来源路径与额外标记都不出现
  const serialized = JSON.stringify(projection);
  for (const secret of [
    '沈砚在码头做过三年账房', '柜上还压着一张旧当票', '想把旧账本送到茶棚',
    '正坐在茶棚角落里翻旧账本', '欠柳娘三日的茶钱', '柳娘守着一间茶棚', '秤平不欺人',
    '沈砚不知道新秤是谁换的', '换秤人的身份留到下一章',
    'OWNER_9c1', 'CUTOFF_9c1', 'SOURCE_9c1', 'PRIVATE_9c1', 'PERSON_9c1', 'EXTRA_9c1', 'REACH_9c1',
  ]) {
    assert.equal(serialized.includes(secret), false, `投影泄露：${secret}`);
  }

  // 逐人隔离：每人的 life 只含本人材料，不串别人的私事
  const shenJson = JSON.stringify(projection.people[0].life);
  for (const other of [
    '今天心里发紧', '守了这间茶棚十二年', '曾答应开春前不催沈砚的茶钱', '听人说新秤称得偏轻',
    '去年才来茶棚帮工', '听人念过一句老话', '赶车的说外乡客会来收旧秤', '说不清自己怕不怕那杆新秤',
  ]) {
    assert.equal(shenJson.includes(other), false, `沈砚的投影混入他人材料：${other}`);
  }
  const liuJson = JSON.stringify(projection.people[1].life);
  for (const other of [
    '在码头做过三年账房', '记得柜上还压着旧当票', '手头还欠着茶钱', '不知道新秤是谁送来的',
    '去年才来茶棚帮工', '听人念过一句老话', '赶车的说外乡客会来收旧秤', '说不清自己怕不怕那杆新秤',
  ]) {
    assert.equal(liuJson.includes(other), false, `柳娘的投影混入他人材料：${other}`);
  }
  const heJson = JSON.stringify(projection.people[2].life);
  for (const other of [
    '在码头做过三年账房', '今天心里发紧', '守了这间茶棚十二年', '曾答应开春前不催沈砚的茶钱',
    '听人说新秤称得偏轻', '不知道新秤是谁送来的',
  ]) {
    assert.equal(heJson.includes(other), false, `阿禾的投影混入他人材料：${other}`);
  }

  // reach 原样复制（含覆盖），且行对象键集合白名单
  assert.deepEqual(projection.reach, view.reach);
  assert.deepEqual(
    projection.reach.find(item => item.from === '沈砚' && item.to === '柳娘'),
    { from: '沈砚', to: '柳娘', sight: false, hearing: 'partial' },
  );
  for (const item of projection.reach) {
    assert.deepEqual(Object.keys(item).sort(), ['from', 'hearing', 'sight', 'to']);
  }

  // 视图上的直接额外键（绕过校验手工挂上）也不会被投影带出
  const dirty = structuredClone(view);
  dirty.sourcePath = 'DIRTY_VIEW_SOURCE';
  dirty.owner = 'DIRTY_VIEW_OWNER';
  dirty.people[0].life.history[0].privateNote = 'DIRTY_VIEW_NOTE';
  dirty.people[0].life.history[0].quote = 'DIRTY_VIEW_QUOTE';
  dirty.reach[0].owner = 'DIRTY_VIEW_REACH';
  const dirtyProjection = entrySceneProjection(dirty);
  assert.equal(JSON.stringify(dirtyProjection).includes('DIRTY_VIEW'), false);
  assert.equal(JSON.stringify(dirtyProjection).includes('DIRTY'), false);
});

test('entrySceneProjection：投影是新副本，改投影不改原视图；空 life 仍给全套空数组', () => {
  const view = expectOk(baseBrief());
  const before = canonicalEntryBrief(view);
  const beforeProjection = JSON.stringify(entrySceneProjection(view));
  const projection = entrySceneProjection(view);

  projection.people[0].name = '改名';
  projection.people[0].life.history[0].text = '改过';
  projection.people[0].life.history.push({ text: '额外推入', basis: 'fixed' });
  projection.people[0].life.unknowns.push('额外未知');
  projection.people[0].life.sayings.push({
    text: '推入', basis: 'rumor', heard: 'whole', origin: 'unknown',
    sourceKnown: false, meaningKnown: false, belief: 'unknown',
  });
  projection.reach[0].sight = !projection.reach[0].sight;
  projection.reach.push({ from: '柳娘', to: '沈砚', sight: false, hearing: 'none' });

  assert.equal(canonicalEntryBrief(view), before, '改投影不得改原视图');
  assert.equal(JSON.stringify(entrySceneProjection(view)), beforeProjection);
  assert.equal(view.people[0].name, '沈砚');
  assert.equal(view.people[0].life.history[0].text, '在码头做过三年账房');
  assert.equal(view.reach.length, 6);

  const bare = expectOk(minimal({ at: '申时', place: '茶棚' }));
  assert.deepEqual(entrySceneProjection(bare), {
    asOf: '申时',
    place: '茶棚',
    people: [{
      name: '甲',
      life: {
        asOf: '申时', history: [], feelings: [], plans: [], doing: [],
        sayings: [], obligations: [], unknowns: [], note: ENTRY_LIFE_NOTE,
      },
    }],
    reach: [],
  });
  assert.equal(JSON.stringify(entrySceneProjection(bare)).includes('"quote"'), false);
});

test('ENTRY_LIFE_NOTE：明文区分经历/心情打算/手头事/说法/方向/依据强弱/现场见闻', () => {
  assert.equal(typeof ENTRY_LIFE_NOTE, 'string');
  assert.ok(ENTRY_LIFE_NOTE.length > 100);
  assert.equal(ENTRY_LIFE_NOTE.includes('\n'), false, 'note 为单段说明，便于直接嵌入演员材料');
  const required = [
    'history 是你本人的经历',
    'feelings、plans 是你先前的情绪和打算',
    '不等于已经做成',
    'doing 是你入场时手头正在做的事',
    '不等于必须继续',
    'sayings 只是你听过的说法或典故',
    '读过原书', '知道出处', '懂得隐意',
    'origin=real-world 是书外掌故，不是本世界已发生的历史',
    'obligations 的 debtKind', 'role', 'counterparty', 'status',
    '不得说反或换人',
    'basis=fixed 仅指材料已定',
    'proposal 是经作者本场确认的提议、不是既有史实',
    'rumor 未经核实',
    'unknown 不得自行补全',
    'perceived 才是本拍之前现场实际听见、看见的片段',
    '未列出的不要当作你经历过或听说过',
  ];
  for (const piece of required) assert.ok(ENTRY_LIFE_NOTE.includes(piece), `说明缺少：${piece}`);
  assert.ok(ENTRY_LIFE_NOTE.indexOf('history') < ENTRY_LIFE_NOTE.indexOf('sayings'));
});

/* -------------------------------------------------------------------------- */
/* 6. 枚举、原值保留与纯领域约束                                               */
/* -------------------------------------------------------------------------- */

test('导出枚举与 SPEC 一致；归一化返回新对象、不改原输入、不共享数组', () => {
  assert.deepEqual([...ENTRY_BASES], ['fixed', 'proposal', 'rumor', 'unknown']);
  assert.deepEqual([...ENTRY_SAYING_HEARDS], ['whole', 'half']);
  assert.deepEqual([...ENTRY_SAYING_ORIGINS], ['in-world', 'real-world', 'unknown']);
  assert.deepEqual([...ENTRY_BELIEFS], ['believes', 'doubts', 'rejects', 'unknown']);
  assert.deepEqual([...ENTRY_OBLIGATION_KINDS], ['debt', 'promise']);
  assert.deepEqual([...ENTRY_OBLIGATION_ROLES], ['debtor', 'creditor', 'promisor', 'promisee']);
  assert.deepEqual([...ENTRY_OBLIGATION_STATUSES], ['open', 'done', 'claimed']);
  assert.deepEqual([...ENTRY_HEARING], ['none', 'partial', 'clear']);
  assert.deepEqual([...ENTRY_LIFE_KINDS], ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown']);

  const raw = deepFreeze(baseBrief());
  const copy = structuredClone(raw);
  const first = expectOk(raw);
  const second = expectOk(raw);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.people, second.people);
  assert.notEqual(first.people[0].life.history, second.people[0].life.history);
  assert.notEqual(first.people[0].life.history[0], second.people[0].life.history[0]);
  assert.notEqual(first.reach, second.reach);
  assert.notEqual(first.locked, second.locked);
  assert.deepEqual(raw, copy);

  // 改视图不会改到其它次调用或原输入
  first.people[0].life.history[0].text = '被改过的视图';
  first.reach[0].sight = false;
  first.locked.push('新增锁');
  assert.deepEqual(raw, copy);
  assert.equal(second.people[0].life.history[0].text, '在码头做过三年账房');
  assert.equal(second.reach[0].sight, true);

  // 原值保留：at/place/text/quote/counterparty 不 trim
  const spaced = expectOk(oneLife([
    { kind: 'history', text: '  前后留白  ', basis: 'proposal' },
  ], { at: '  申时  ', place: '  茶棚  ' }));
  assert.equal(spaced.at, '  申时  ');
  assert.equal(spaced.place, '  茶棚  ');
  assert.equal(spaced.people[0].life.history[0].text, '  前后留白  ');

  // 同一份 raw 两次校验结果深相等、canonical 相同
  assert.equal(canonicalEntryBrief(first), canonicalEntryBrief(first));
  assert.deepEqual(expectOk(baseBrief()), expectOk(baseBrief()));
});

test('纯领域：entry-scene.ts 不 import node builtins 或宿主/适配层模块', () => {
  const source = readFileSync(new URL('../src/domain/entry-scene.ts', import.meta.url), 'utf8');
  assert.equal(/^\s*import\b/m.test(source), false, '领域模块不应有 import 语句');
  assert.equal(/from\s+['"](?:node:|@|\.\.\/)/.test(source), false, '不得依赖 node/宿主/适配层');
  assert.equal(/\brequire\s*\(/.test(source), false, '不得用 require');
});
