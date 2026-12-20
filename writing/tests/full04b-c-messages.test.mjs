// 全线 04B C2：发送/路耗/通行窗/抵达/确收、stays 行止、未来不泄漏、只进收件人片段。
// 合成材料：临河城→石桥镇 2 日岭道、同益号初九收麻（自造，非任务包样本）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFull04bWorld } from '../dist/application/full04b-c-world.js';
import {
  bad, clone, letterInput, letterWorld, ok, snapshot,
} from './support/full04b-c-fixtures.mjs';

test('C2 原路：108000 发出、路耗 2 日、通行窗自 108000 → 最早 108002 抵达；108001 未到', () => {
  const at = ok(buildFull04bWorld(letterInput(108002)));
  assert.equal(at.through, 108002);
  assert.equal(at.notices.length, 1);
  assert.deepEqual(at.notices[0], {
    id: 'N-LETTER',
    fact: 'F-LETTER',
    holder: '阿棠',
    to: '石桥镇',
    depart: 108000,
    arrival: 108002,
    received: 108002,
    fragment: '同益号改到初九收麻',
  });
  assert.deepEqual(at.receivedBy, {
    阿棠: [{ id: 'N-LETTER', fact: 'F-LETTER', fragment: '同益号改到初九收麻', received: 108002 }],
  });
  assert.deepEqual(Object.keys(at.receivedBy), ['阿棠']);
  assert.deepEqual(at.allFacts.map((fact) => [fact.id, fact.at, fact.place]), [
    ['F-LETTER', 108000, '临河城'],
  ]);

  // 108001：路由截止内到不了 → arrival=null；108002 的确收还没发生 → received=null；无 receivedBy。
  const early = ok(buildFull04bWorld(letterInput(108001)));
  assert.equal(early.notices.length, 1);
  assert.equal(early.notices[0].arrival, null);
  assert.equal(early.notices[0].received, null);
  assert.deepEqual(early.receivedBy, {});
  assert.equal(early.allFacts.length, 1);
  assert.ok(!snapshot(early).includes('108002'), '108001 的输出不得出现未来抵达/收件日 108002');

  // 发出当日：arrival/received 都还不能有。
  const departDay = ok(buildFull04bWorld(letterInput(108000)));
  assert.equal(departDay.notices[0].depart, 108000);
  assert.equal(departDay.notices[0].arrival, null);
  assert.equal(departDay.notices[0].received, null);
  assert.deepEqual(departDay.receivedBy, {});

  // 107999：消息尚未发出、事实尚未发生 → 整条都不出现。
  const before = ok(buildFull04bWorld(letterInput(107999)));
  assert.deepEqual(before.notices, []);
  assert.deepEqual(before.allFacts, []);
  assert.deepEqual(before.localFacts, []);
  assert.deepEqual(before.receivedBy, {});
  const beforeJson = snapshot(before);
  for (const marker of ['N-LETTER', 'F-LETTER', '同益号', '108000', '108002']) {
    assert.ok(!beforeJson.includes(marker), `未发生前不得泄漏 ${marker}`);
  }
});

test('C2 到≠收：抵达 108002 但未签收 → received=null，已到未收不进 receivedBy', () => {
  const world = letterWorld();
  world.notices[0].received = null;
  const view = ok(buildFull04bWorld(letterInput(108002, world)));
  assert.equal(view.notices[0].arrival, 108002);
  assert.equal(view.notices[0].received, null);
  assert.deepEqual(view.receivedBy, {});
  assert.ok(!snapshot(view.receivedBy).includes('同益号'), '未收时不得把片段放进 receivedBy');
  // 行止在石桥镇且覆盖 108002 也不改变“到而未收”。
  assert.deepEqual(view.notices.map((notice) => notice.holder), ['阿棠']);
});

test('C2 确收只进收件人：receivedBy 按 holder 分组、只放原文片段，不补全整句、不串人', () => {
  const world = letterWorld();
  world.facts.push({
    id: 'F-PRICE', at: 108000, place: '临河城',
    text: '同益号另说：麻价按四十捆结算，余数挂账。', readerAt: null,
  });
  world.notices = [
    {
      id: 'N-AT', fact: 'F-LETTER', holder: '阿棠', to: '石桥镇',
      depart: 108000, received: 108002, fragment: '同益号改到初九收麻',
    },
    {
      id: 'N-WU', fact: 'F-LETTER', holder: '老邬', to: '石桥镇',
      depart: 108000, received: 108002, fragment: '只要四十捆',
    },
    {
      id: 'N-OTHER', fact: 'F-PRICE', holder: '老邬', to: '石桥镇',
      depart: 108000, received: 108003, fragment: '麻价按四十捆结算',
    },
  ];
  world.stays = [
    { person: '阿棠', place: '石桥镇', start: 107990, end: 108010 },
    { person: '老邬', place: '石桥镇', start: 107990, end: 108010 },
  ];
  const view = ok(buildFull04bWorld(letterInput(108003, world)));
  assert.deepEqual(Object.keys(view.receivedBy).sort(), ['阿棠', '老邬'].sort());
  assert.deepEqual(view.receivedBy['阿棠'], [
    { id: 'N-AT', fact: 'F-LETTER', fragment: '同益号改到初九收麻', received: 108002 },
  ]);
  assert.deepEqual(view.receivedBy['老邬'], [
    { id: 'N-WU', fact: 'F-LETTER', fragment: '只要四十捆', received: 108002 },
    { id: 'N-OTHER', fact: 'F-PRICE', fragment: '麻价按四十捆结算', received: 108003 },
  ]);

  // 阿棠只拿到自己那一段：不含老邬的片段，也不补全原文后半句“只要四十捆”。
  const atJson = snapshot(view.receivedBy['阿棠']);
  assert.ok(!atJson.includes('只要四十捆'));
  assert.ok(!atJson.includes('四十捆'));
  assert.ok(!atJson.includes('余数挂账'));
  assert.equal(view.receivedBy['阿棠'][0].fragment, '同益号改到初九收麻');
  assert.notEqual(view.receivedBy['阿棠'][0].fragment, world.facts[0].text);
  assert.equal(Object.hasOwn(view.receivedBy, '阿涧'), false);

  // 全篇 notices 供审阅，确收分组仍只有这两位收件人。
  assert.equal(view.notices.length, 3);
  assert.deepEqual(view.notices.map((notice) => notice.received), [108002, 108002, 108003]);
});

test('C2 通行窗与改路：open 改 108001 → 最早 108003；close 过早不到；多段路真实走 findRoute', () => {
  // 放行改到 108001：108000 发出也得等 108001 才上路，2 日后 108003 到。
  const lateOpen = letterWorld();
  lateOpen.roads = [{
    id: 'R-RIDGE', from: '临河城', to: '石桥镇', days: 2, open: 108001, close: 108010,
  }];
  const atTwo = ok(buildFull04bWorld(letterInput(108002, { ...lateOpen, notices: [{ ...lateOpen.notices[0], received: null }] })));
  assert.equal(atTwo.notices[0].arrival, null);
  assert.equal(atTwo.notices[0].received, null);
  const atThreeWorld = clone(lateOpen);
  atThreeWorld.notices[0].received = null;
  const atThree = ok(buildFull04bWorld(letterInput(108003, atThreeWorld)));
  assert.equal(atThree.notices[0].arrival, 108003);
  assert.equal(atThree.notices[0].received, null);
  assert.deepEqual(atThree.receivedBy, {});
  // 确收日仍写 108002，路却最早 108003 到 → 矛盾。
  bad(buildFull04bWorld(letterInput(108002, clone(lateOpen))), 'conflict');
  bad(buildFull04bWorld(letterInput(108003, clone(lateOpen))), 'conflict');

  // 通行窗太短：close 108001 容不下 2 日路 → 即便截止 108008 也到不了。
  const shortWindow = letterWorld();
  shortWindow.roads[0].close = 108001;
  shortWindow.notices[0].received = null;
  const unreached = ok(buildFull04bWorld(letterInput(108008, shortWindow)));
  assert.equal(unreached.notices[0].arrival, null);
  assert.equal(unreached.notices[0].received, null);
  const shortClaim = clone(shortWindow);
  shortClaim.notices[0].received = 108002;
  bad(buildFull04bWorld(letterInput(108008, shortClaim)), 'conflict');

  // 多段路：临河城→青坳 1 日 + 青坳→石桥镇 1 日 = 108002（真实 findRoute 换乘）。
  const hop = letterWorld();
  hop.roads = [
    { id: 'R-1', from: '临河城', to: '青坳', days: 1, open: 108000, close: 108010 },
    { id: 'R-2', from: '青坳', to: '石桥镇', days: 1, open: 108000, close: 108010 },
  ];
  hop.notices[0].received = null;
  const hopOne = ok(buildFull04bWorld(letterInput(108001, clone(hop))));
  assert.equal(hopOne.notices[0].arrival, null);
  const hopTwo = ok(buildFull04bWorld(letterInput(108002, clone(hop))));
  assert.equal(hopTwo.notices[0].arrival, 108002);
  assert.equal(hopTwo.notices[0].received, null);
});

test('C2 行止校验：人在别处/无行止/未覆盖确收日 → conflict；覆盖首末日与不给 stays 的对照', () => {
  // 人在别处（临河城）却称在石桥镇确收。
  const elsewhere = clone(letterWorld());
  elsewhere.stays = [{ person: '阿棠', place: '临河城', start: 107990, end: 108010 }];
  bad(buildFull04bWorld(letterInput(108002, elsewhere)), 'conflict');

  // 给了 stays 但没有阿棠的行止 → 无行止不能证明亲收。
  const someoneElse = clone(letterWorld());
  someoneElse.stays = [{ person: '老邬', place: '石桥镇', start: 107990, end: 108010 }];
  bad(buildFull04bWorld(letterInput(108002, someoneElse)), 'conflict');

  // stays 给了但是空数组 → 任何确收都无覆盖。
  const emptyStays = clone(letterWorld());
  emptyStays.stays = [];
  bad(buildFull04bWorld(letterInput(108002, emptyStays)), 'conflict');

  // 行止只覆盖到 108001，未覆盖确收日 108002。
  const tooShort = clone(letterWorld());
  tooShort.stays = [{ person: '阿棠', place: '石桥镇', start: 107990, end: 108001 }];
  bad(buildFull04bWorld(letterInput(108002, tooShort)), 'conflict');

  // 行止起止恰好都在确收日（含首末日）。
  const exact = clone(letterWorld());
  exact.stays = [{ person: '阿棠', place: '石桥镇', start: 108002, end: 108002 }];
  const exactView = ok(buildFull04bWorld(letterInput(108002, exact)));
  assert.equal(exactView.receivedBy['阿棠'][0].received, 108002);

  // 不给 stays：只按 history 的抵达与确收，不额外要求行止。
  const noStays = clone(letterWorld());
  delete noStays.stays;
  const noStayView = ok(buildFull04bWorld(letterInput(108002, noStays)));
  assert.deepEqual(noStayView.receivedBy['阿棠'][0], {
    id: 'N-LETTER', fact: 'F-LETTER', fragment: '同益号改到初九收麻', received: 108002,
  });

  // 到而未收（received=null）时不核行止：即便阿棠行止在临河城也合法。
  const unreceivedElsewhere = clone(letterWorld());
  unreceivedElsewhere.notices[0].received = null;
  unreceivedElsewhere.stays = [{ person: '阿棠', place: '临河城', start: 107990, end: 108010 }];
  const unreceivedView = ok(buildFull04bWorld(letterInput(108002, unreceivedElsewhere)));
  assert.equal(unreceivedView.notices[0].arrival, 108002);
  assert.equal(unreceivedView.notices[0].received, null);
  assert.deepEqual(unreceivedView.receivedBy, {});

  // 行止自相矛盾：同一人同日两地 → conflict（即便没收到信）。
  const overlap = clone(letterWorld());
  overlap.notices[0].received = null;
  overlap.stays = [
    { person: '阿棠', place: '临河城', start: 107990, end: 108005 },
    { person: '阿棠', place: '石桥镇', start: 108000, end: 108010 },
  ];
  bad(buildFull04bWorld(letterInput(108000, overlap)), 'conflict');
  // start > end。
  const reversed = clone(letterWorld());
  reversed.stays = [{ person: '阿棠', place: '石桥镇', start: 108010, end: 108000 }];
  bad(buildFull04bWorld(letterInput(108000, reversed)), 'conflict');
  // 行止地点不在 world.places。
  const unknownPlace = clone(letterWorld());
  unknownPlace.stays = [{ person: '阿棠', place: '无名渡', start: 107990, end: 108010 }];
  bad(buildFull04bWorld(letterInput(108002, unknownPlace)), 'invalid');
});

test('C2 消息矛盾：片段、时序、无路、事实、编号与通行窗的拒绝', () => {
  // 片段不是原文的连续子串。
  const badFragment = clone(letterWorld());
  badFragment.notices[0].fragment = '同益号照旧收麻';
  bad(buildFull04bWorld(letterInput(108002, badFragment)), 'conflict');

  // 确收早于发送。
  const beforeDepart = clone(letterWorld());
  beforeDepart.notices[0].received = 107999;
  bad(buildFull04bWorld(letterInput(108002, beforeDepart)), 'conflict');

  // 截止内收件却无路可达。
  const noRoad = clone(letterWorld());
  noRoad.roads = [];
  bad(buildFull04bWorld(letterInput(108002, noRoad)), 'conflict');
  const noRoadUnreceived = clone(letterWorld());
  noRoadUnreceived.roads = [];
  noRoadUnreceived.notices[0].received = null;
  const noRoadView = ok(buildFull04bWorld(letterInput(108002, noRoadUnreceived)));
  assert.equal(noRoadView.notices[0].arrival, null);
  assert.equal(noRoadView.notices[0].received, null);
  assert.deepEqual(noRoadView.receivedBy, {});

  // 事实发生在发送之后。
  const factLater = clone(letterWorld());
  factLater.facts[0].at = 108001;
  bad(buildFull04bWorld(letterInput(108002, factLater)), 'conflict');

  // 重复消息编号。
  const duplicate = clone(letterWorld());
  duplicate.notices.push({ ...duplicate.notices[0] });
  bad(buildFull04bWorld(letterInput(108002, duplicate)), 'conflict');

  // to 不在 world.places。
  const badPlace = clone(letterWorld());
  badPlace.notices[0].to = '无名渡';
  bad(buildFull04bWorld(letterInput(108002, badPlace)), 'invalid');

  // 路窗倒置 / days=0 / 路端点未知。
  const inverted = clone(letterWorld());
  inverted.roads[0].open = 108020;
  bad(buildFull04bWorld(letterInput(108002, inverted)), 'invalid');
  const zeroDays = clone(letterWorld());
  zeroDays.roads[0].days = 0;
  bad(buildFull04bWorld(letterInput(108002, zeroDays)), 'invalid');
  const unknownRoadPlace = clone(letterWorld());
  unknownRoadPlace.roads[0].to = '无名渡';
  bad(buildFull04bWorld(letterInput(108002, unknownRoadPlace)), 'invalid');

  // 错型 received。
  const badReceived = clone(letterWorld());
  badReceived.notices[0].received = '108002';
  bad(buildFull04bWorld(letterInput(108002, badReceived)), 'invalid');
});

test('C2 未来不外泄：未发送的消息/未来事实不出现；截止后确收归 null；未来收件日不进输出', () => {
  const future = clone(letterWorld());
  future.facts.push({
    id: 'F-FUTURE', at: 108003, place: '临河城',
    text: '北仓的盐包月底封存，外人不得进。', readerAt: null,
  });
  future.notices.push(
    {
      id: 'N-FUTURE', fact: 'F-FUTURE', holder: '老邬', to: '石桥镇',
      depart: 108003, received: 108005, fragment: '盐包月底封存',
    },
    {
      id: 'N-LATE', fact: 'F-LETTER', holder: '老邬', to: '石桥镇',
      depart: 108000, received: 108009, fragment: '只要四十捆',
    },
  );
  future.stays.push({ person: '老邬', place: '石桥镇', start: 107990, end: 108020 });

  const view = ok(buildFull04bWorld(letterInput(108002, future)));
  assert.deepEqual(view.notices.map((notice) => notice.id), ['N-LETTER', 'N-LATE']);
  const late = view.notices.find((notice) => notice.id === 'N-LATE');
  assert.equal(late.arrival, 108002);
  assert.equal(late.received, null, '108009 才确收：截止 108002 不得当已收');

  // 未发送的 N-FUTURE、未来事实 F-FUTURE、未来收件日 108009 都不在输出里。
  const json = snapshot(view);
  for (const marker of ['N-FUTURE', 'F-FUTURE', '盐包月底封存', '北仓', '108003', '108004', '108009', '108005']) {
    assert.ok(!json.includes(marker), `截止 108002 的输出不应含 ${marker}`);
  }
  assert.deepEqual(view.allFacts.map((fact) => fact.id), ['F-LETTER']);
  assert.deepEqual(Object.keys(view.receivedBy), ['阿棠']);
  assert.equal(view.receivedBy['阿棠'].length, 1);
  assert.equal(view.receivedBy['阿棠'][0].fragment, '同益号改到初九收麻');
  // 老邬那一段没有进他的任何可见片段。
  assert.equal(Object.hasOwn(view.receivedBy, '老邬'), false);
  assert.ok(!snapshot(view.receivedBy).includes('只要四十捆'));

  // 截到 108009：两封晚信才成为“已到已收”（先证是晚收，不是强造）。
  const later = ok(buildFull04bWorld(letterInput(108009, clone(future))));
  const lateLater = later.notices.find((notice) => notice.id === 'N-LATE');
  assert.equal(lateLater.arrival, 108002);
  assert.equal(lateLater.received, 108009);
  assert.equal(later.notices.find((notice) => notice.id === 'N-FUTURE').received, 108005);
  assert.ok(later.receivedBy['老邬'].some((row) => (
    row.id === 'N-LATE' && row.received === 108009 && row.fragment === '只要四十捆'
  )));
  assert.ok(later.receivedBy['老邬'].some((row) => (
    row.id === 'N-FUTURE' && row.received === 108005 && row.fragment === '盐包月底封存'
  )));
  assert.equal(Object.hasOwn(later.receivedBy, '阿涧'), false);
});

test('C2 收件人不必在本场 people：场外/缺席者仍只按本人确收进 receivedBy', () => {
  const world = clone(letterWorld());
  const view = ok(buildFull04bWorld(letterInput(108002, world, { people: ['老邬', '阿涧'] })));
  // 阿棠不在本场名册，但她是收件人且已在石桥镇行止内确收 → 只进她的片段。
  assert.deepEqual(Object.keys(view.receivedBy), ['阿棠']);
  assert.equal(view.notices[0].holder, '阿棠');
  assert.deepEqual(view.positions, null);
});
