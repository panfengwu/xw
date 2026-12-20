/**
 * 全线 04B B 线（本人生活侧）行为测试：B1 愿望/猜疑的持有人归属、B2 主角缺席与离场再入。
 *
 * 只测 B 模块（buildFull04bCast / summarizeFull04bThread）以及它交给既有 entry-scene 校验的接缝：
 *  “主角缺席时零派发”与“旧 writing_entry_scene.propose 仍拒主角不在场”由主控公开入口测试负责。
 * 全部人名、短句、日期都来自本文件与 support/full04b-b-fixture.mjs 的自造合成材料，
 * 不是真实作品，也不取自任务包里的合成输入（防止把样本答案硬编码进实现/测试）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFull04bCast, summarizeFull04bThread } from '../dist/application/full04b-b-life.js';
import { entrySceneProjection, validateEntryBrief } from '../dist/domain/entry-scene.js';
import {
  LINES,
  NAMES,
  allLifeTexts,
  deepFreeze,
  entry,
  lifeOf,
  lifeTextsOf,
  saying,
  threadTexts,
} from './support/full04b-b-fixture.mjs';

/** 按主控的用法，把本场 people（已经去掉 holder/at）拼成入场入口的 brief 再校验。 */
function briefOf(plan) {
  return {
    at: '本场时点·合成',
    place: '钟铺',
    protagonist: plan.bookProtagonist,
    locked: [],
    reserved: [],
    people: plan.people.map(person => ({ name: person.name, life: [...person.life] })),
  };
}

/* -------------------------------------------------------------------------- */
/* B1：愿望/猜疑按持有人归并，不按字面同一句归并；选入/不选/换持有人             */
/* -------------------------------------------------------------------------- */

test('B1 愿入选：私愿只到本人；同句在两人名下各自独立、不按字面归并', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const life = [
    entry(hero, 2, 'history', LINES.heroHistory, { quote: LINES.heroHistory }),
    entry(hero, 3, 'plan', LINES.heroWish),
    entry(aunt, 2, 'history', LINES.auntErrand),
    entry(aunt, 3, 'feeling', LINES.auntSuspicion),
    entry(aunt, 3, 'plan', LINES.sharedLiteral),
    entry(hero, 3, 'plan', LINES.sharedLiteral),
  ];
  const result = buildFull04bCast({ bookProtagonist: hero, people: [hero, aunt], life, throughDay: 5 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const plan = result.value;

  assert.equal(plan.bookProtagonist, hero);
  assert.equal(plan.protagonistInScene, true);
  assert.deepEqual(plan.inScene, [hero, aunt]);
  assert.deepEqual(plan.people.map(person => person.name), [hero, aunt]);
  assert.deepEqual(Object.keys(plan).sort(), [
    'bookProtagonist', 'inScene', 'people', 'protagonistInScene', 'threads', 'withheld',
  ]);

  const heroLife = lifeOf(plan, hero);
  const auntLife = lifeOf(plan, aunt);
  // 同一持有人内保持输入顺序；每条已去掉 holder/at，其余字段原样保留
  assert.deepEqual(heroLife.map(item => item.text), [LINES.heroHistory, LINES.heroWish, LINES.sharedLiteral]);
  assert.deepEqual(auntLife.map(item => item.text), [LINES.auntErrand, LINES.auntSuspicion, LINES.sharedLiteral]);
  for (const item of [...heroLife, ...auntLife]) {
    assert.equal(Object.hasOwn(item, 'holder'), false, 'life 元素必须去掉 holder');
    assert.equal(Object.hasOwn(item, 'at'), false, 'life 元素必须去掉 at');
  }
  assert.deepEqual(heroLife[0], {
    kind: 'history', text: LINES.heroHistory, basis: 'fixed', quote: LINES.heroHistory,
  });
  assert.deepEqual(heroLife[1], { kind: 'plan', text: LINES.heroWish, basis: 'fixed' });

  // 愿望只到本人：柏婶的生活里没有青禾的私愿与旧经历；柏婶的猜测也不进青禾的经历
  assert.equal(lifeTextsOf(plan, aunt).includes(LINES.heroWish), false, '私愿不得给旁人');
  assert.equal(lifeTextsOf(plan, aunt).includes(LINES.heroHistory), false, '本人的旧经历不得给旁人');
  assert.equal(lifeTextsOf(plan, hero).includes(LINES.auntSuspicion), false, '旁人猜测不得成为本人经历');
  assert.equal(lifeTextsOf(plan, hero).includes(LINES.auntErrand), false, '旁人的事不得成为本人经历');

  // 同一句字面相同：两人各自一条（共 2 条），不是归并成一条，也没有共用对象
  assert.equal(allLifeTexts(plan).filter(text => text === LINES.sharedLiteral).length, 2);
  assert.equal(heroLife.length, 3, '按字面归并会把青禾这一条吞掉');
  assert.equal(auntLife.length, 3, '按字面归并会把柏婶这一条吞掉');
  assert.notEqual(heroLife[2], auntLife[2]);
  assert.deepEqual(heroLife[2], { kind: 'plan', text: LINES.sharedLiteral, basis: 'fixed' });

  // threads：按 at 升序、同 at 保输入顺序；只带 at/kind/text/basis（不带 quote 等载荷）
  assert.deepEqual(Object.keys(plan.threads), [hero, aunt]);
  assert.deepEqual(plan.threads[hero], [
    { at: 2, kind: 'history', text: LINES.heroHistory, basis: 'fixed' },
    { at: 3, kind: 'plan', text: LINES.heroWish, basis: 'fixed' },
    { at: 3, kind: 'plan', text: LINES.sharedLiteral, basis: 'fixed' },
  ]);
  assert.deepEqual(plan.threads[aunt], [
    { at: 2, kind: 'history', text: LINES.auntErrand, basis: 'fixed' },
    { at: 3, kind: 'feeling', text: LINES.auntSuspicion, basis: 'fixed' },
    { at: 3, kind: 'plan', text: LINES.sharedLiteral, basis: 'fixed' },
  ]);
  assert.equal(JSON.stringify(plan.threads).includes('quote'), false, 'threads 不带 quote 载荷');
  assert.deepEqual(plan.withheld, []);

  assert.deepEqual(summarizeFull04bThread(plan, hero), [
    { at: 2, kind: 'history', text: LINES.heroHistory },
    { at: 3, kind: 'plan', text: LINES.heroWish },
    { at: 3, kind: 'plan', text: LINES.sharedLiteral },
  ]);

  // 交给既有入场入口：本场 people 的 life 能直接被 validateEntryBrief 吃下，且逐人投影互不串
  const checked = validateEntryBrief(briefOf(plan));
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual(checked.value.people.map(person => person.name), [hero, aunt]);
  const heroView = checked.value.people.find(person => person.name === hero);
  const auntView = checked.value.people.find(person => person.name === aunt);
  assert.deepEqual(heroView.life.plans.map(item => item.text), [LINES.heroWish, LINES.sharedLiteral]);
  assert.deepEqual(heroView.life.history.map(item => item.text), [LINES.heroHistory]);
  assert.equal(heroView.life.history[0].quote, LINES.heroHistory);
  assert.deepEqual(auntView.life.feelings.map(item => item.text), [LINES.auntSuspicion]);
  assert.equal(heroView.life.feelings.length, 0);

  const projection = entrySceneProjection(checked.value);
  const projectedHero = projection.people.find(person => person.name === hero);
  const projectedAunt = projection.people.find(person => person.name === aunt);
  const heroJson = JSON.stringify(projectedHero);
  const auntJson = JSON.stringify(projectedAunt);
  assert.equal(heroJson.includes(LINES.heroWish), true);
  assert.equal(auntJson.includes(LINES.heroWish), false, '私愿不得随旁人投影出去');
  assert.equal(heroJson.includes(LINES.auntSuspicion), false, '旁人猜测不得进本人演员包');
  assert.equal(auntJson.includes(LINES.auntSuspicion), true);
  assert.equal(heroJson.includes(LINES.auntErrand), false);
  assert.equal(auntJson.includes(LINES.heroHistory), false);
});

test('B1 未选不强塞：不写愿望就一条也没有；不补动机、不要求每场重复旧愿', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;

  // 只给柏婶自己的事；不替青禾补一条“愿望/动机”
  const withoutWish = buildFull04bCast({
    bookProtagonist: hero,
    people: [hero, aunt],
    throughDay: 6,
    life: [
      entry(aunt, 4, 'history', LINES.auntErrand),
      entry(aunt, 5, 'plan', LINES.auntPlan),
    ],
  });
  assert.equal(withoutWish.ok, true, JSON.stringify(withoutWish));
  const plan = withoutWish.value;
  assert.deepEqual(lifeOf(plan, hero), [], '未选的愿望不得被补写');
  assert.deepEqual(lifeOf(plan, aunt).map(item => item.text), [LINES.auntErrand, LINES.auntPlan]);
  assert.equal(allLifeTexts(plan).length, 2, '输出条目数必须等于输入选入的条目数');
  assert.equal(JSON.stringify(plan).includes(LINES.heroWish), false);
  assert.deepEqual(Object.keys(plan.threads), [aunt], '没有记录的人不建 thread');
  assert.deepEqual(summarizeFull04bThread(plan, hero), []);

  // 完全空 life 仍合法：没有条目就没有条目，不凭“主角”身份自动生成任何东西
  const empty = buildFull04bCast({ bookProtagonist: hero, people: [hero, aunt], life: [], throughDay: 6 });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.value.people, [
    { name: hero, life: [] },
    { name: aunt, life: [] },
  ]);
  assert.deepEqual(empty.value.threads, {});
  assert.deepEqual(empty.value.withheld, []);
  assert.equal(JSON.stringify(empty.value).includes(LINES.heroWish), false);

  // 下一场不重复旧愿也合法：只带当日手头事
  const noRepeat = buildFull04bCast({
    bookProtagonist: hero,
    people: [hero, aunt],
    throughDay: 9,
    life: [entry(hero, 9, 'doing', LINES.heroDoing, { basis: 'proposal' })],
  });
  assert.equal(noRepeat.ok, true, JSON.stringify(noRepeat));
  assert.deepEqual(lifeOf(noRepeat.value, hero).map(item => item.kind), ['doing']);
  assert.equal(lifeTextsOf(noRepeat.value, hero).includes(LINES.heroWish), false);
  assert.deepEqual(summarizeFull04bThread(noRepeat.value, hero), [
    { at: 9, kind: 'doing', text: LINES.heroDoing },
  ]);
});

test('B1 换持有人：同一句话写在谁名下就只属于谁，旧持有人不再保留', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const underHero = buildFull04bCast({
    bookProtagonist: hero,
    people: [hero, aunt],
    throughDay: 5,
    life: [entry(hero, 3, 'plan', LINES.heroWish)],
  });
  const underAunt = buildFull04bCast({
    bookProtagonist: hero,
    people: [hero, aunt],
    throughDay: 5,
    life: [entry(aunt, 3, 'plan', LINES.heroWish)],
  });
  assert.equal(underHero.ok, true);
  assert.equal(underAunt.ok, true);

  assert.deepEqual(lifeTextsOf(underHero.value, hero), [LINES.heroWish]);
  assert.deepEqual(lifeTextsOf(underHero.value, aunt), []);
  assert.deepEqual(lifeTextsOf(underAunt.value, hero), [], '换了持有人，旧持有人不再有任何条目');
  assert.deepEqual(lifeTextsOf(underAunt.value, aunt), [LINES.heroWish]);

  assert.deepEqual(threadTexts(underHero.value, hero), [LINES.heroWish]);
  assert.deepEqual(threadTexts(underHero.value, aunt), []);
  assert.deepEqual(threadTexts(underAunt.value, hero), []);
  assert.deepEqual(threadTexts(underAunt.value, aunt), [LINES.heroWish]);

  // 换持有人不是“复制成两条”：两种情况下都只有一条
  assert.equal(allLifeTexts(underHero.value).length, 1);
  assert.equal(allLifeTexts(underAunt.value).length, 1);
  assert.deepEqual(Object.keys(underAunt.value.threads), [aunt]);
});

test('B1 猜疑只跟持有人：柏婶的猜测不是青禾的经历，也不抹掉柏婶自己的事', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const result = buildFull04bCast({
    bookProtagonist: hero,
    people: [hero, aunt],
    throughDay: 7,
    life: [
      entry(aunt, 4, 'feeling', LINES.auntSuspicion),
      entry(aunt, 4, 'plan', LINES.auntPlan),
      entry(hero, 2, 'history', LINES.heroHistory),
    ],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const plan = result.value;

  assert.equal(JSON.stringify(plan).includes(LINES.auntSuspicion), true, '猜测仍留在柏婶自己的材料里');
  assert.equal(JSON.stringify(lifeOf(plan, hero)).includes(LINES.auntSuspicion), false);
  assert.deepEqual(summarizeFull04bThread(plan, hero).map(row => row.text), [LINES.heroHistory]);
  // 柏婶猜青禾，不等于柏婶没有自己的日子：她的猜测与打算都在她自己名下
  assert.deepEqual(summarizeFull04bThread(plan, aunt).map(row => row.text), [LINES.auntSuspicion, LINES.auntPlan]);
  assert.deepEqual(lifeTextsOf(plan, aunt), [LINES.auntSuspicion, LINES.auntPlan]);
  assert.equal(allLifeTexts(plan).filter(text => text === LINES.auntSuspicion).length, 1);
  assert.equal(lifeTextsOf(plan, hero).includes(LINES.auntPlan), false);
});

/* -------------------------------------------------------------------------- */
/* B2：主角缺席、零外泄、时点过滤、新人物/旧人再入                               */
/* -------------------------------------------------------------------------- */

test('B2 主角缺席：主角只在 threads，绝不进任何在场人的 life；缺席没有本场 packet', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const uncle = NAMES.uncle;
  const life = [
    entry(hero, 2, 'history', LINES.heroHistory),
    entry(hero, 7, 'plan', LINES.heroWish),
    entry(hero, 11, 'plan', LINES.heroFuture),
    entry(aunt, 3, 'history', LINES.auntErrand),
    entry(aunt, 6, 'feeling', LINES.auntSuspicion),
    entry(aunt, 9, 'plan', LINES.auntPlan),
    entry(uncle, 4, 'history', LINES.uncleHistory),
    entry(uncle, 8, 'plan', LINES.uncleErrand),
  ];
  const result = buildFull04bCast({ bookProtagonist: hero, people: [aunt, uncle], life, throughDay: 8 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const plan = result.value;

  assert.equal(plan.bookProtagonist, hero, '书的主角始终是青禾，不因本场取景换成别人');
  assert.equal(plan.protagonistInScene, false);
  assert.deepEqual(plan.inScene, [aunt, uncle], '出场名单只有柏婶与骆伯');
  assert.deepEqual(plan.people.map(person => person.name), [aunt, uncle]);
  assert.equal(plan.people.some(person => person.name === hero), false, '缺席主角不得被塞进本场名单');
  assert.equal(plan.inScene.includes(hero), false);

  // 主角 thread 只到截止时点，按 at 升序；未来那条只在 withheld 计数里
  assert.deepEqual(plan.threads[hero], [
    { at: 2, kind: 'history', text: LINES.heroHistory, basis: 'fixed' },
    { at: 7, kind: 'plan', text: LINES.heroWish, basis: 'fixed' },
  ]);
  assert.deepEqual(plan.withheld, [{ holder: aunt, count: 1 }, { holder: hero, count: 1 }]);

  // 零外泄：任何在场人的 life / 主笔可见的 plan 都不出现主角线索与未来内容
  const inSceneJson = JSON.stringify(plan.people);
  for (const text of [LINES.heroHistory, LINES.heroWish, LINES.heroFuture]) {
    assert.equal(inSceneJson.includes(text), false, `主角线索不得进入任何在场人的 life：${text}`);
  }
  assert.equal(JSON.stringify(plan).includes(LINES.heroFuture), false, 'withheld 条目的内容不得出现在 plan 里');
  assert.equal(JSON.stringify(plan.withheld).includes(LINES.heroFuture), false);
  assert.deepEqual(lifeTextsOf(plan, aunt), [LINES.auntErrand, LINES.auntSuspicion]);
  assert.deepEqual(lifeTextsOf(plan, uncle), [LINES.uncleHistory, LINES.uncleErrand]);

  // 缺席主角没有本场 packet：新路径把主角与场内名单分开传，投影 people 只有在场两人
  const checked = validateEntryBrief(briefOf(plan), { allowAbsentProtagonist: true });
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.equal(checked.value.protagonist, hero);
  assert.deepEqual(checked.value.people.map(person => person.name), [aunt, uncle]);
  const projection = entrySceneProjection(checked.value);
  assert.deepEqual(projection.people.map(person => person.name), [aunt, uncle]);
  const projectionJson = JSON.stringify(projection);
  assert.equal(projectionJson.includes(LINES.heroHistory), false);
  assert.equal(projectionJson.includes(LINES.heroWish), false);
  assert.equal(projectionJson.includes(LINES.heroFuture), false);

  // 主笔视角的中性 thread 仍能拿到主角线索（同样不含未来条目）
  assert.deepEqual(summarizeFull04bThread(plan, hero).map(row => row.text), [LINES.heroHistory, LINES.heroWish]);
  assert.deepEqual(plan.threads[hero].map(row => row.at), [2, 7]);
});

test('B2 时点过滤：at<=throughDay 才进本场；未来只计数不带内容；people 顺序保持输入', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const life = [
    entry(hero, 0, 'history', LINES.heroHistory),
    entry(hero, 5, 'plan', LINES.heroWish),
    entry(hero, 6, 'plan', LINES.heroFuture),
    entry(aunt, 1, 'history', LINES.auntErrand),
    entry(aunt, 5, 'doing', LINES.sharedLiteral),
    entry(aunt, 6, 'plan', LINES.auntPlan),
  ];
  // 故意把柏婶排在青禾前面，验证 people/inScene 顺序同输入，而不是按主角优先重排
  const result = buildFull04bCast({ bookProtagonist: hero, people: [aunt, hero], life, throughDay: 5 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const plan = result.value;

  assert.equal(plan.protagonistInScene, true, '主角在名单里但可以不在第一位');
  assert.deepEqual(plan.inScene, [aunt, hero]);
  assert.deepEqual(plan.people.map(person => person.name), [aunt, hero]);
  assert.deepEqual(Object.keys(plan.threads), [aunt, hero]);
  // 第 0 日与恰好等于截止日的第 5 日都计入；第 6 日（截止次日）被挡住
  assert.deepEqual(lifeTextsOf(plan, hero), [LINES.heroHistory, LINES.heroWish]);
  assert.deepEqual(lifeTextsOf(plan, aunt), [LINES.auntErrand, LINES.sharedLiteral]);
  assert.deepEqual(plan.withheld, [{ holder: aunt, count: 1 }, { holder: hero, count: 1 }]);
  assert.equal(JSON.stringify(plan.threads).includes(LINES.heroFuture), false);
  assert.equal(JSON.stringify(plan.threads).includes(LINES.auntPlan), false);
  // withheld 只有 holder/count 两个键，没有内容字段
  assert.equal(plan.withheld.every(row => Object.keys(row).sort().join(',') === 'count,holder'), true);
  assert.equal(JSON.stringify(plan.withheld).includes(LINES.heroFuture), false);

  // 把截止推到第 6 日：上一场被挡的条目此刻才出现，withheld 清零；第 7 日仍看不到
  const next = buildFull04bCast({ bookProtagonist: hero, people: [aunt, hero], life, throughDay: 6 });
  assert.equal(next.ok, true);
  assert.deepEqual(lifeTextsOf(next.value, hero), [LINES.heroHistory, LINES.heroWish, LINES.heroFuture]);
  assert.deepEqual(lifeTextsOf(next.value, aunt), [LINES.auntErrand, LINES.sharedLiteral, LINES.auntPlan]);
  assert.deepEqual(next.value.withheld, []);
});

test('B2 新人物只补到当前时点：初登场可带更早旧事，未来的仍被挡住', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const qiao = NAMES.newcomer;

  // 第一场（第 4 日）：阿荞还没出现；不传她的条目，也不在 people 里
  const before = buildFull04bCast({
    bookProtagonist: hero,
    people: [aunt],
    throughDay: 4,
    life: [entry(aunt, 3, 'history', LINES.auntErrand)],
  });
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.equal(JSON.stringify(before.value).includes(qiao), false, '尚未登场的人不得被预置进本场');
  assert.equal(JSON.stringify(before.value).includes(LINES.qiaoBackstory), false);
  assert.deepEqual(Object.keys(before.value.threads), [aunt]);

  // 第二场（第 10 日）：阿荞第一次出现，带她更早的旧事、当日事，以及两条未来事
  const firstAppear = buildFull04bCast({
    bookProtagonist: hero,
    people: [aunt, qiao],
    throughDay: 10,
    life: [
      entry(qiao, 2, 'history', LINES.qiaoBackstory),
      entry(qiao, 10, 'doing', LINES.qiaoNow),
      entry(qiao, 11, 'plan', LINES.qiaoFuture),
      entry(qiao, 15, 'plan', LINES.qiaoFuture2),
      entry(aunt, 8, 'history', LINES.auntErrand),
    ],
  });
  assert.equal(firstAppear.ok, true, JSON.stringify(firstAppear));
  const plan = firstAppear.value;
  assert.deepEqual(lifeOf(plan, qiao).map(item => item.text), [LINES.qiaoBackstory, LINES.qiaoNow],
    '初登场只补到当前时点：更早的旧事可回溯，未来的只计数');
  assert.deepEqual(lifeTextsOf(plan, aunt), [LINES.auntErrand]);
  assert.deepEqual(plan.withheld, [{ holder: qiao, count: 2 }]);
  assert.equal(JSON.stringify(plan).includes(LINES.qiaoFuture), false);
  assert.equal(JSON.stringify(plan).includes(LINES.qiaoFuture2), false);
  // 本场没有青禾的记录：不编造主角 thread，也不拿旧场的条目凑
  assert.deepEqual(Object.keys(plan.threads), [aunt, qiao]);
  assert.equal(Object.hasOwn(plan.threads, hero), false);
  assert.deepEqual(summarizeFull04bThread(plan, hero), []);
});

test('B2 旧人离场再入只补到当前时点：离场期间的事可补，之后的仍挡在 withheld', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const uncle = NAMES.uncle;
  const fullLife = [
    entry(uncle, 1, 'history', LINES.uncleHistory),
    entry(uncle, 4, 'plan', LINES.uncleErrand),
    entry(uncle, 6, 'doing', LINES.uncleAway),
    entry(uncle, 9, 'doing', LINES.uncleReturn),
    entry(uncle, 12, 'plan', LINES.uncleFuture),
    entry(aunt, 2, 'history', LINES.auntErrand),
  ];

  // 第一场（第 5 日）：骆伯在场，只看到第 1、4 日；第 6/9/12 日三条只计数
  const first = buildFull04bCast({ bookProtagonist: hero, people: [aunt, uncle], throughDay: 5, life: fullLife });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(lifeTextsOf(first.value, uncle), [LINES.uncleHistory, LINES.uncleErrand]);
  assert.deepEqual(first.value.withheld, [{ holder: uncle, count: 3 }]);
  assert.equal(JSON.stringify(first.value.threads).includes(LINES.uncleAway), false);
  assert.equal(JSON.stringify(first.value.threads).includes(LINES.uncleReturn), false);
  assert.equal(JSON.stringify(first.value.threads).includes(LINES.uncleFuture), false);

  // 第二场（第 8 日）：骆伯离场，不在 people 也不在材料里；本场只有柏婶自己的记录
  const away = buildFull04bCast({
    bookProtagonist: hero,
    people: [aunt],
    throughDay: 8,
    life: [entry(aunt, 2, 'history', LINES.auntErrand)],
  });
  assert.equal(away.ok, true);
  assert.deepEqual(away.value.people.map(person => person.name), [aunt]);
  assert.equal(JSON.stringify(away.value).includes('骆伯'), false, '离场的人不留在本场名单或线索里');
  assert.deepEqual(away.value.withheld, []);

  // 第三场（第 10 日）：骆伯再次出场；离场期间（第 6 日）与回来后（第 9 日）的只补到当前时点
  const reentry = buildFull04bCast({ bookProtagonist: hero, people: [aunt, uncle], throughDay: 10, life: fullLife });
  assert.equal(reentry.ok, true, JSON.stringify(reentry));
  const plan = reentry.value;
  assert.deepEqual(lifeTextsOf(plan, uncle), [
    LINES.uncleHistory, LINES.uncleErrand, LINES.uncleAway, LINES.uncleReturn,
  ]);
  assert.deepEqual(plan.threads[uncle].map(row => row.at), [1, 4, 6, 9]);
  assert.deepEqual(summarizeFull04bThread(plan, uncle).map(row => row.text), [
    LINES.uncleHistory, LINES.uncleErrand, LINES.uncleAway, LINES.uncleReturn,
  ]);
  assert.deepEqual(plan.withheld, [{ holder: uncle, count: 1 }], '第 12 日那条仍被挡住，只计数量');
  assert.equal(JSON.stringify(plan).includes(LINES.uncleFuture), false, '再入场也不得补后来的事');

  // 第四场（第 12 日）：到了第 12 日才看到第 12 日那条，withheld 清零
  const later = buildFull04bCast({ bookProtagonist: hero, people: [aunt, uncle], throughDay: 12, life: fullLife });
  assert.equal(later.ok, true);
  assert.deepEqual(plan.threads[uncle].some(row => row.at === 12), false);
  assert.deepEqual(later.value.threads[uncle].map(row => row.at), [1, 4, 6, 9, 12]);
  assert.deepEqual(later.value.withheld, []);
});

/* -------------------------------------------------------------------------- */
/* 中性线索：只列有据条目，不评成长/不贴标签/不下结论                            */
/* -------------------------------------------------------------------------- */

test('中性线索：summarize 只按时间列有据条目，不评成长、不贴标签、不给结论', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  // 故意乱序：7、2、7、0；同 at 的两条保留输入先后
  const life = [
    entry(hero, 7, 'feeling', LINES.heroFeeling),
    entry(hero, 2, 'history', LINES.heroHistory),
    entry(aunt, 2, 'doing', LINES.auntErrand),
    entry(hero, 7, 'plan', LINES.heroPlan2),
    entry(hero, 0, 'history', LINES.heroEarly),
  ];
  const result = buildFull04bCast({ bookProtagonist: hero, people: [hero, aunt], life, throughDay: 9 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const plan = result.value;

  // threads 按 at 升序稳定；life 内仍保持输入顺序
  assert.deepEqual(plan.threads[hero].map(row => row.at), [0, 2, 7, 7]);
  assert.deepEqual(threadTexts(plan, hero), [
    LINES.heroEarly, LINES.heroHistory, LINES.heroFeeling, LINES.heroPlan2,
  ]);
  assert.deepEqual(lifeTextsOf(plan, hero), [
    LINES.heroFeeling, LINES.heroHistory, LINES.heroPlan2, LINES.heroEarly,
  ]);

  const summary = summarizeFull04bThread(plan, hero);
  assert.deepEqual(summary, [
    { at: 0, kind: 'history', text: LINES.heroEarly },
    { at: 2, kind: 'history', text: LINES.heroHistory },
    { at: 7, kind: 'feeling', text: LINES.heroFeeling },
    { at: 7, kind: 'plan', text: LINES.heroPlan2 },
  ]);
  // 每行只有 at/kind/text；没有 growth/label/score/verdict/conclusion 等评价字段或文案
  for (const row of summary) assert.deepEqual(Object.keys(row).sort(), ['at', 'kind', 'text']);
  assert.equal(Array.isArray(summary), true);
  assert.equal(/growth|label|score|verdict|conclusion|changed/i.test(JSON.stringify(summary)), false);
  // 不追加“变化/没变”之类的结论条目：条数、文本与输入选入的完全一致
  assert.equal(summary.length, 4);
  assert.deepEqual(summary.map(row => row.text).sort(), [
    LINES.heroEarly, LINES.heroFeeling, LINES.heroHistory, LINES.heroPlan2,
  ].sort());

  // 返回新数组/新对象：改返回值不影响 plan
  assert.notEqual(summary, plan.threads[hero]);
  assert.notEqual(summary[0], plan.threads[hero][0]);
  summary.push({ at: 99, kind: 'plan', text: '不该写回 plan' });
  assert.equal(plan.threads[hero].length, 4);

  // 未知持有人回空；另一人的线索互不混入
  assert.deepEqual(summarizeFull04bThread(plan, NAMES.visitor), []);
  assert.deepEqual(summarizeFull04bThread(plan, aunt), [
    { at: 2, kind: 'doing', text: LINES.auntErrand },
  ]);
});

/* -------------------------------------------------------------------------- */
/* 纯新对象、透传、与 entry-scene 的接缝                                        */
/* -------------------------------------------------------------------------- */

test('纯新对象与透传：深冻结输入可通过、不回写；saying/obligation 载荷原样交 validateEntryBrief', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const uncle = NAMES.uncle;
  const sayingItem = saying(aunt, 3, LINES.auntRumor, { belief: 'doubts', extraNote: '合成附加字段' });
  const obligationItem = {
    holder: aunt,
    at: 4,
    kind: 'obligation',
    text: '柏婶答应替骆伯照看后屋的炉火。',
    basis: 'fixed',
    debtKind: 'promise',
    role: 'promisor',
    counterparty: uncle,
    status: 'open',
  };
  const input = {
    bookProtagonist: hero,
    people: [hero, aunt],
    throughDay: 8,
    life: [
      entry(hero, 2, 'history', LINES.heroHistory, { quote: '旧工具·合成引文' }),
      sayingItem,
      obligationItem,
      entry(hero, 1, 'plan', LINES.heroWish),
    ],
  };
  deepFreeze(input);
  const result = buildFull04bCast(input);
  assert.equal(result.ok, true, JSON.stringify(result));
  const plan = result.value;

  // 输出与入参不共享引用；冻结的入参未被写回（否则严格模式早已抛错）
  assert.notEqual(plan.people, input.people);
  assert.notEqual(plan.inScene, input.people);
  assert.notEqual(plan.people[0], input.people[0]);
  assert.notEqual(plan.people[0].life, input.life);
  assert.notEqual(plan.people[0].life[0], input.life[0]);
  assert.notEqual(plan.threads[hero], input.life);
  assert.notEqual(plan.threads[hero][0], input.life[0]);

  // 去掉 holder/at，其余字段原样（quote、saying 载荷、obligation 载荷、未知附加字段）
  assert.deepEqual(lifeOf(plan, hero), [
    { kind: 'history', text: LINES.heroHistory, basis: 'fixed', quote: '旧工具·合成引文' },
    { kind: 'plan', text: LINES.heroWish, basis: 'fixed' },
  ]);
  const { holder: _sayingHolder, at: _sayingAt, ...sayingPayload } = sayingItem;
  const { holder: _obligationHolder, at: _obligationAt, ...obligationPayload } = obligationItem;
  assert.deepEqual(lifeOf(plan, aunt), [sayingPayload, obligationPayload]);

  // threads 只保留 at/kind/text/basis：不带 quote、saying/obligation 载荷，也不带附加字段
  assert.deepEqual(plan.threads[aunt], [
    { at: 3, kind: 'saying', text: LINES.auntRumor, basis: 'rumor' },
    { at: 4, kind: 'obligation', text: obligationItem.text, basis: 'fixed' },
  ]);
  assert.equal(JSON.stringify(plan.threads).includes('合成附加字段'), false);
  assert.equal(JSON.stringify(plan.threads).includes('旧工具·合成引文'), false);

  // threads 按 at 排：青禾的 plan 在第 1 日，history 在第 2 日（life 内仍保持输入顺序）
  assert.deepEqual(plan.threads[hero].map(row => row.at), [1, 2]);
  assert.deepEqual(summarizeFull04bThread(plan, hero), [
    { at: 1, kind: 'plan', text: LINES.heroWish },
    { at: 2, kind: 'history', text: LINES.heroHistory },
  ]);

  // 交给既有入场入口：完整载荷校验通过；投影时 quote 与未知附加字段都不进演员包
  const checked = validateEntryBrief(briefOf(plan));
  assert.equal(checked.ok, true, JSON.stringify(checked));
  const heroView = checked.value.people.find(person => person.name === hero);
  const auntView = checked.value.people.find(person => person.name === aunt);
  assert.equal(heroView.life.history[0].quote, '旧工具·合成引文');
  assert.equal(auntView.life.sayings.length, 1);
  assert.equal(auntView.life.sayings[0].belief, 'doubts');
  assert.equal(auntView.life.obligations.length, 1);
  assert.equal(auntView.life.obligations[0].counterparty, uncle);
  assert.equal(auntView.life.obligations[0].role, 'promisor');
  const projectionJson = JSON.stringify(entrySceneProjection(checked.value));
  assert.equal(projectionJson.includes('旧工具·合成引文'), false, 'quote 不进演员包');
  assert.equal(projectionJson.includes('合成附加字段'), false, '未知附加字段不进演员包');
  assert.equal(projectionJson.includes(LINES.auntRumor), true, '本人的说法仍到本人');

  // 未冻结副本：改输出不得回写入参；改入参不得改已生成的输出
  const mutableInput = JSON.parse(JSON.stringify(input));
  const fromMutable = buildFull04bCast(mutableInput);
  assert.equal(fromMutable.ok, true);
  const snapshot = JSON.stringify(mutableInput);
  fromMutable.value.people[0].life.push({ kind: 'plan', text: '后补的', basis: 'fixed' });
  fromMutable.value.people[0].life[0].text = '改过输出';
  fromMutable.value.inScene.push('后来加的人');
  fromMutable.value.withheld.push({ holder: hero, count: 9 });
  assert.equal(JSON.stringify(mutableInput), snapshot, '改输出不得回写输入');

  const again = buildFull04bCast(mutableInput);
  assert.equal(again.ok, true);
  mutableInput.life[0].text = '输入后来改了';
  mutableInput.people.push(NAMES.visitor);
  assert.equal(again.value.people[0].life[0].text, LINES.heroHistory, '改输入不得改已生成的输出');
  assert.deepEqual(again.value.inScene, [hero, aunt]);
});
