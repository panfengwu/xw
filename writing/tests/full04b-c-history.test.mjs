// 全线 04B C1：三百年稀疏规则、时点边界、上限与输入形状。
// 材料自造（临河城/石桥镇/阿棠……与任务包样本不同名不同值）；只 import C 线公开模块。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFull04bWorld } from '../dist/application/full04b-c-world.js';
import {
  bad, clone, deepFreeze, ok, snapshot, sparseInput, sparseWorld,
} from './support/full04b-c-fixtures.mjs';

function rulesWith(patch = {}) {
  return [{
    id: 'PACT',
    first: 10800,
    last: 108000,
    every: 10800,
    key: 'pact',
    delta: 1,
    place: '石桥镇',
    text: '南岸的晒场重新议定用场规矩。',
    ...patch,
  }];
}

test('C1 跨三百年稀疏规则：截止 107999 得 9 次、108000 得 10 次；初值 0，最后一条不提前出现', () => {
  const beforeInput = sparseInput(107999);
  const beforeSnapshot = snapshot(beforeInput);
  const before = ok(buildFull04bWorld(deepFreeze(clone(beforeInput))));
  assert.equal(snapshot(beforeInput), beforeSnapshot, '不得改入参');

  assert.equal(before.through, 107999);
  assert.deepEqual(before.balances, { pact: 9 });
  assert.equal(before.allFacts.length, 9);
  assert.equal(before.localFacts.length, 9);
  assert.deepEqual(before.allFacts.map((fact) => fact.at), [
    10800, 21600, 32400, 43200, 54000, 64800, 75600, 86400, 97200,
  ]);
  assert.deepEqual(before.allFacts.map((fact) => fact.id), [
    'PACT@10800', 'PACT@21600', 'PACT@32400', 'PACT@43200', 'PACT@54000',
    'PACT@64800', 'PACT@75600', 'PACT@86400', 'PACT@97200',
  ]);
  assert.ok(before.allFacts.every((fact) => fact.place === '石桥镇' && fact.text === '南岸的晒场重新议定用场规矩。'));
  assert.ok(before.allFacts.every((fact) => fact.at <= 107999));
  assert.ok(!snapshot(before).includes('PACT@108000'));
  assert.ok(!snapshot(before).includes('108000'));
  assert.deepEqual(before.notices, []);
  assert.deepEqual(before.receivedBy, {});
  assert.equal(before.reach, null);
  assert.equal(before.positions, null);

  const at = ok(buildFull04bWorld(sparseInput(108000)));
  assert.equal(at.through, 108000);
  assert.deepEqual(at.balances, { pact: 10 });
  assert.equal(at.allFacts.length, 10);
  assert.equal(at.localFacts.length, 10);
  assert.deepEqual(at.allFacts.slice(0, 9), before.allFacts, '多出的一天不得改写旧事实');
  assert.deepEqual(at.allFacts[9], {
    id: 'PACT@108000', at: 108000, place: '石桥镇', text: '南岸的晒场重新议定用场规矩。',
  });
  assert.deepEqual(at.localFacts, at.allFacts);
  assert.deepEqual(at.balances, { pact: 10 });

  // localFacts 只按本场 place 筛；allFacts 保留他地事实供审计；place 不要求在 world.places 里。
  const elsewhere = ok(buildFull04bWorld(sparseInput(108000, {}, { place: '临河城' })));
  assert.equal(elsewhere.allFacts.length, 10);
  assert.deepEqual(elsewhere.localFacts, []);
  const unlistedPlace = ok(buildFull04bWorld(sparseInput(108000, {}, { place: '渡口' })));
  assert.equal(unlistedPlace.allFacts.length, 10);
  assert.deepEqual(unlistedPlace.localFacts, []);
});

test('C1 无资料仍合法：无 world 时为空事实/空消息/空余额，不猜编年史', () => {
  const bare = ok(buildFull04bWorld({ through: 5, place: '任何地方', people: ['甲'] }));
  assert.deepEqual(bare, {
    through: 5,
    localFacts: [],
    allFacts: [],
    balances: {},
    notices: [],
    receivedBy: {},
    reach: null,
    positions: null,
  });
  const emptyWorld = ok(buildFull04bWorld({
    through: 1, place: '石桥镇', people: ['甲'], world: { places: [], roads: [] },
  }));
  assert.deepEqual(emptyWorld.allFacts, []);
  assert.deepEqual(emptyWorld.balances, {});
});

test('C1 不是写死：改初值、增量、间隔、末次或地点任一项，结果随输入改变', () => {
  // 初值 5 → 9 次 / 10 次之上加 5。
  const init5Before = ok(buildFull04bWorld(sparseInput(107999, { initial: { pact: 5 } })));
  assert.deepEqual(init5Before.balances, { pact: 14 });
  assert.equal(init5Before.allFacts.length, 9);
  const init5At = ok(buildFull04bWorld(sparseInput(108000, { initial: { pact: 5 } })));
  assert.deepEqual(init5At.balances, { pact: 15 });
  assert.equal(init5At.allFacts.length, 10);

  // 增量 2 → 18 / 20。
  const doubledBefore = ok(buildFull04bWorld(sparseInput(107999, { rules: rulesWith({ delta: 2 }) })));
  assert.deepEqual(doubledBefore.balances, { pact: 18 });
  const doubledAt = ok(buildFull04bWorld(sparseInput(108000, { rules: rulesWith({ delta: 2 }) })));
  assert.deepEqual(doubledAt.balances, { pact: 20 });
  assert.equal(doubledAt.allFacts.length, 10);

  // 间隔 21600 → 触发日 10800, 32400, 54000, 75600, 97200，共 5 次。
  const wider = ok(buildFull04bWorld(sparseInput(108000, { rules: rulesWith({ every: 21600 }) })));
  assert.deepEqual(wider.balances, { pact: 5 });
  assert.deepEqual(wider.allFacts.map((fact) => fact.at), [10800, 32400, 54000, 75600, 97200]);

  // 末次 97200 → 108000 也是 9 次。
  const capped = ok(buildFull04bWorld(sparseInput(108000, { rules: rulesWith({ last: 97200 }) })));
  assert.deepEqual(capped.balances, { pact: 9 });
  assert.equal(capped.allFacts.length, 9);

  // 规则地点改到临河城 → 本场 localFacts 为空，allFacts 仍是 10 条。
  const moved = ok(buildFull04bWorld(sparseInput(108000, { rules: rulesWith({ place: '临河城' }) })));
  assert.equal(moved.allFacts.length, 10);
  assert.deepEqual(moved.localFacts, []);
  assert.ok(moved.allFacts.every((fact) => fact.place === '临河城'));

  // 换名换值（柳湾/北岸、甲/乙、seasons、RULE）同样按规则算出 10 次。
  const renamed = ok(buildFull04bWorld({
    through: 108000,
    place: '柳湾',
    people: ['甲', '乙'],
    world: {
      places: ['柳湾', '北岸'],
      roads: [],
      initial: { seasons: 0 },
      rules: [{
        id: 'RULE', first: 10800, last: 108000, every: 10800,
        key: 'seasons', delta: 1, place: '柳湾', text: '换季。',
      }],
      facts: [],
      notices: [],
    },
  }));
  assert.deepEqual(renamed.balances, { seasons: 10 });
  assert.equal(renamed.localFacts.length, 10);
  assert.equal(renamed.localFacts[9].id, 'RULE@108000');
});

test('C1 真实走 evolveHistory：when 按日初余额判断，同日增量不预支；事实按 (at,id) 排序', () => {
  const rules = [
    ...rulesWith(),
    {
      id: 'BONUS', first: 108000, last: 108000, every: 1,
      key: 'pact', delta: 1, place: '石桥镇', text: '满九次后的加记。',
      when: { key: 'pact', min: 9 },
    },
  ];
  const before = ok(buildFull04bWorld(sparseInput(107999, { rules })));
  assert.deepEqual(before.balances, { pact: 9 });
  assert.equal(before.allFacts.length, 9);

  const at = ok(buildFull04bWorld(sparseInput(108000, { rules })));
  assert.deepEqual(at.balances, { pact: 11 });
  assert.equal(at.allFacts.length, 11);
  assert.deepEqual(at.allFacts.filter((fact) => fact.at === 108000).map((fact) => fact.id), [
    'BONUS@108000', 'PACT@108000',
  ]);

  // 门槛 10 在日初只有 9 → 同日的 PACT 增量不得预支 → BONUS 不触发。
  const strictRules = [
    ...rulesWith(),
    {
      id: 'BONUS', first: 108000, last: 108000, every: 1,
      key: 'pact', delta: 1, place: '石桥镇', text: '满九次后的加记。',
      when: { key: 'pact', min: 10 },
    },
  ];
  const strict = ok(buildFull04bWorld(sparseInput(108000, { rules: strictRules })));
  assert.deepEqual(strict.balances, { pact: 10 });
  assert.equal(strict.allFacts.length, 10);
});

test('C1 不按日穷举：截止推到极大日号时稀疏规则仍按触发点即时算完', () => {
  const far = 2_000_000_000;
  const farRules = [{
    id: 'FAR', first: far, last: far, every: 1, key: 'pact', delta: 1,
    place: '石桥镇', text: '最后一日的约定。',
  }];
  const started = performance.now();
  const farView = ok(buildFull04bWorld(sparseInput(far, { rules: farRules })));
  const elapsed = performance.now() - started;
  assert.deepEqual(farView.balances, { pact: 1 });
  assert.equal(farView.allFacts.length, 1);
  assert.equal(farView.allFacts[0].id, `FAR@${far}`);
  assert.equal(farView.allFacts[0].at, far);
  assert.ok(elapsed < 3000, `极大截止应即时完成（实测 ${elapsed.toFixed(1)}ms）`);

  // last=108000 的规则即便 through 极大，也只算 10 次（last 封顶），不会逐日空跑。
  const cappedStarted = performance.now();
  const capped = ok(buildFull04bWorld(sparseInput(far)));
  const cappedElapsed = performance.now() - cappedStarted;
  assert.deepEqual(capped.balances, { pact: 10 });
  assert.equal(capped.allFacts.length, 10);
  assert.equal(capped.allFacts[9].at, 108000);
  assert.ok(cappedElapsed < 3000, `last 封顶应即时完成（实测 ${cappedElapsed.toFixed(1)}ms）`);
});

test('C1 上限与边界：规则/地点/路/事实/消息/行止/触发数超限返回 limit，到限不误拒', () => {
  // 规则 1001 条 → limit。
  const manyRules = Array.from({ length: 1001 }, (_, index) => ({
    id: `R${index}`, first: 1, last: 1, every: 1, key: 'pact', delta: 0, place: '石桥镇', text: 'T',
  }));
  bad(buildFull04bWorld(sparseInput(0, { rules: manyRules })), 'limit');

  // 规则恰好 1000 条（同日触发）→ 成功，1000 条事实。
  const maxRules = Array.from({ length: 1000 }, (_, index) => ({
    id: `R${index}`, first: 0, last: 0, every: 1, key: 'pact', delta: 1, place: '石桥镇', text: 'T',
  }));
  const maxRuleView = ok(buildFull04bWorld(sparseInput(0, { rules: maxRules })));
  assert.equal(maxRuleView.allFacts.length, 1000);
  assert.deepEqual(maxRuleView.balances, { pact: 1000 });

  // 地点 1025 个 → limit。
  const tooManyPlaces = Array.from({ length: 1025 }, (_, index) => `地点${index}`);
  bad(buildFull04bWorld({
    through: 0, place: '地点0', people: ['甲'],
    world: { places: tooManyPlaces, roads: [] },
  }), 'limit');

  // 路 4097 条 → limit。
  const tooManyRoads = Array.from({ length: 4097 }, (_, index) => ({
    id: `R${index}`, from: '临河城', to: '石桥镇', days: 1, open: 0, close: 100,
  }));
  bad(buildFull04bWorld(sparseInput(0, {
    places: ['临河城', '石桥镇'], roads: tooManyRoads,
  })), 'limit');

  // 事实 10001 条 → limit。
  const tooManyFacts = Array.from({ length: 10001 }, (_, index) => ({
    id: `F${index}`, at: 0, place: '石桥镇', text: 'T', readerAt: null,
  }));
  bad(buildFull04bWorld(sparseInput(0, { facts: tooManyFacts, rules: [] })), 'limit');

  // 消息 5001 条 → limit（在路线查询前）。
  const tooManyNotices = Array.from({ length: 5001 }, (_, index) => ({
    id: `N${index}`, fact: 'F0', holder: '阿棠', to: '石桥镇',
    depart: 0, received: null, fragment: 'T',
  }));
  bad(buildFull04bWorld(sparseInput(0, {
    roads: [{ id: 'R', from: '临河城', to: '石桥镇', days: 1, open: 0, close: 100 }],
    facts: [{ id: 'F0', at: 0, place: '临河城', text: 'T!', readerAt: null }],
    notices: tooManyNotices,
  })), 'limit');

  // 行止 2001 段 → limit。
  const tooManyStays = Array.from({ length: 2001 }, () => ({
    person: '阿棠', place: '石桥镇', start: 0, end: 0,
  }));
  bad(buildFull04bWorld(sparseInput(0, { stays: tooManyStays })), 'limit');

  // 触发数 10001 → limit（evolveHistory 按算术级数在展开前拒绝）。
  bad(buildFull04bWorld(sparseInput(10000, {
    rules: [{
      id: 'SPAM', first: 0, last: 10000, every: 1, key: 'pact', delta: 0,
      place: '石桥镇', text: 'T',
    }],
  })), 'limit');

  // 人数 9 → limit；恰好 8 人可。
  const nine = Array.from({ length: 9 }, (_, index) => `人${index}`);
  bad(buildFull04bWorld({ through: 0, place: '石桥镇', people: nine }), 'limit');
  const eight = ok(buildFull04bWorld({ through: 0, place: '石桥镇', people: nine.slice(0, 8) }));
  assert.equal(eight.through, 0);
});

test('C1 输入形状：顶层/world/数组元素未知键与错型无效；quote 被剥掉且不进输出；bookProtagonist 兼容', () => {
  bad(buildFull04bWorld(null), 'invalid');
  bad(buildFull04bWorld([]), 'invalid');
  bad(buildFull04bWorld('x'), 'invalid');
  bad(buildFull04bWorld({}), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲'], extra: 1 }), 'invalid');
  bad(buildFull04bWorld({ through: -1, place: '石桥镇', people: ['甲'] }), 'invalid');
  bad(buildFull04bWorld({ through: 1.5, place: '石桥镇', people: ['甲'] }), 'invalid');
  bad(buildFull04bWorld({ through: Number.MAX_SAFE_INTEGER + 1, place: '石桥镇', people: ['甲'] }), 'invalid');
  bad(buildFull04bWorld({ through: '1', place: '石桥镇', people: ['甲'] }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '   ', people: ['甲'] }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: 'x'.repeat(201), people: ['甲'] }), 'limit');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: [] }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲', '甲'] }), 'conflict');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲 '] }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲'], world: 'x' }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲'], world: { places: [], roads: [], bogus: true } }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲'], world: { places: ['石桥镇'] } }), 'invalid');
  bad(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['甲'], space: 'x' }), 'invalid');

  // world 数组元素未知键 → invalid。
  const roadExtra = sparseWorld({ roads: [{ id: 'R', from: '临河城', to: '石桥镇', days: 1, open: 0, close: 10, note: 'x' }] });
  bad(buildFull04bWorld(sparseInput(0, roadExtra)), 'invalid');
  const ruleExtra = sparseWorld();
  ruleExtra.rules[0].note = 'x';
  bad(buildFull04bWorld(sparseInput(0, ruleExtra)), 'invalid');
  const factExtra = sparseWorld({ facts: [{ id: 'F', at: 0, place: '石桥镇', text: 'X', readerAt: null, note: 1 }] });
  bad(buildFull04bWorld(sparseInput(0, factExtra)), 'invalid');
  const noticeExtra = sparseWorld({ notices: [{ id: 'N', fact: 'F', holder: '阿棠', to: '石桥镇', depart: 0, received: null, fragment: 'X', note: true }] });
  bad(buildFull04bWorld(sparseInput(0, noticeExtra)), 'invalid');
  const stayExtra = sparseWorld({ stays: [{ person: '阿棠', place: '石桥镇', start: 0, end: 1, note: 'x' }] });
  bad(buildFull04bWorld(sparseInput(0, stayExtra)), 'invalid');

  // 带 quote 的各项：剥掉后正常演化；quote 标记不出现在任何输出。
  const quotedWorld = {
    places: ['临河城', '石桥镇'],
    roads: [{
      id: 'R-RIDGE', from: '临河城', to: '石桥镇', days: 2, open: 108000, close: 108010, quote: 'Q-ROAD',
    }],
    initial: { pact: 0 },
    rules: [{
      id: 'PACT', first: 107900, last: 107900, every: 1, key: 'pact', delta: 1,
      place: '石桥镇', text: '南岸的晒场重新议定用场规矩。', quote: 'Q-RULE',
    }],
    facts: [{
      id: 'F-LETTER', at: 108000, place: '临河城',
      text: '临河城的同益号改到初九收麻，只要四十捆。', readerAt: null, quote: 'Q-FACT',
    }],
    notices: [{
      id: 'N-LETTER', fact: 'F-LETTER', holder: '阿棠', to: '石桥镇', depart: 108000,
      received: 108002, fragment: '同益号改到初九收麻', quote: 'Q-NOTICE',
    }],
    stays: [{
      person: '阿棠', place: '石桥镇', start: 107990, end: 108005, quote: 'Q-STAY',
    }],
    quote: 'Q-WORLD',
  };
  const quotedView = ok(buildFull04bWorld(deepFreeze({
    through: 108002,
    place: '石桥镇',
    people: ['阿棠', '老邬'],
    world: quotedWorld,
  })));
  const quotedJson = snapshot(quotedView);
  for (const marker of ['Q-ROAD', 'Q-RULE', 'Q-FACT', 'Q-NOTICE', 'Q-STAY', 'Q-WORLD']) {
    assert.ok(!quotedJson.includes(marker), `输出不应含主控核源标记 ${marker}`);
  }
  assert.equal(quotedView.allFacts.length, 2);
  assert.deepEqual(quotedView.allFacts.map((fact) => fact.id).sort(), ['F-LETTER', 'PACT@107900']);
  assert.equal(quotedView.notices[0].arrival, 108002);
  assert.equal(quotedView.receivedBy['阿棠'][0].fragment, '同益号改到初九收麻');

  // quote 错型 → invalid；quote 过长 → limit。
  bad(buildFull04bWorld(sparseInput(0, { quote: 5 })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { quote: 'x'.repeat(4001) })), 'limit');
  const badRuleQuote = sparseWorld();
  badRuleQuote.rules[0].quote = 5;
  bad(buildFull04bWorld(sparseInput(0, badRuleQuote)), 'invalid');

  // 主控新调用形状里的 bookProtagonist（本场外的书中主角）：C 接收但不据此增减事实。
  const withLead = ok(buildFull04bWorld({ ...sparseInput(108000), bookProtagonist: '阿棠' }));
  assert.equal(withLead.allFacts.length, 10);
  const nullLead = ok(buildFull04bWorld({ ...sparseInput(108000), bookProtagonist: null }));
  assert.equal(nullLead.allFacts.length, 10);
  bad(buildFull04bWorld({ ...sparseInput(108000), bookProtagonist: 7 }), 'invalid');
});

test('C1 world 数值形状：规则/路/事实/消息的非法取值被拒，合法边界通过', () => {
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ first: 10, last: 5 }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ every: 0 }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ key: 'missing' }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ delta: 1.5 }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ text: '   ' }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ place: '不存在' }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { initial: { pact: 1.5 } })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ when: { key: 'pact', min: 1.5 } }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: rulesWith({ when: { key: 'pact', min: 0, extra: 1 } }) })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { roads: [{ id: 'R', from: '临河城', to: '石桥镇', days: 0, open: 0, close: 10 }] })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { roads: [{ id: 'R', from: '临河城', to: '石桥镇', days: 1, open: 20, close: 10 }] })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { roads: [{ id: 'R', from: '临河城', to: '石桥镇', days: 1, open: 0, close: 10 }, { id: 'R', from: '石桥镇', to: '临河城', days: 1, open: 0, close: 10 }] })), 'conflict');
  bad(buildFull04bWorld(sparseInput(0, { facts: [{ id: 'F', at: 5, place: '石桥镇', text: 'X', readerAt: 1 }] })), 'conflict');
  bad(buildFull04bWorld(sparseInput(0, { facts: [{ id: 'F', at: 0, place: '石桥镇', text: 'X', readerAt: -1 }] })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { facts: [{ id: 'F', at: 0, place: '石桥镇', text: '  ', readerAt: null }] })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { facts: [{ id: 'F', at: 0, place: '不存在', text: 'X', readerAt: null }] })), 'invalid');
  bad(buildFull04bWorld(sparseInput(0, { rules: [], facts: [{ id: 'F', at: 0, place: '石桥镇', text: 'X' }] })), 'invalid');
  // 显式事实 id 与规则生成事实 id 撞号 → conflict（由 evolveHistory 判定）。
  bad(buildFull04bWorld(sparseInput(1, {
    rules: rulesWith({ first: 1, last: 1, every: 1 }),
    facts: [{ id: 'PACT@1', at: 1, place: '石桥镇', text: 'X', readerAt: null }],
  })), 'conflict');
  // 合法边界：readerAt 恰好等于 at、when 恰好满足、first 恰好等于 last。
  const edge = ok(buildFull04bWorld(sparseInput(1, {
    rules: rulesWith({ first: 1, last: 1, every: 1, when: { key: 'pact', min: 0 } }),
    facts: [{ id: 'F', at: 1, place: '石桥镇', text: 'X', readerAt: 1 }],
  })));
  assert.deepEqual(edge.balances, { pact: 1 });
  assert.deepEqual(edge.allFacts.map((fact) => fact.id), ['F', 'PACT@1']);
});
