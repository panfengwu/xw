/**
 * 全线 04B B 线：buildFull04bCast 的输入形状、范围、上限、恶意输入与 summarize 防御测试。
 *
 * 只测纯应用模块本身；公开入口（主控）另行验证“主角缺席零派发 / 旧工具仍拒”等集成行为。
 * 全部材料自造（见 support/full04b-b-fixture.mjs），不代表真实作品，也不抄任务包样本答案。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFull04bCast, summarizeFull04bThread } from '../dist/application/full04b-b-life.js';
import { LINES, NAMES, entry, saying } from './support/full04b-b-fixture.mjs';

function base(overrides = {}) {
  return {
    bookProtagonist: NAMES.hero,
    people: [NAMES.hero, NAMES.aunt],
    throughDay: 5,
    life: [],
    ...overrides,
  };
}

function expectFail(result, code, label) {
  assert.equal(result.ok, false, `${label}：应失败，实际 ${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label}：失败码应为 ${code}，实际 ${String(result.code)}`);
  assert.equal(typeof result.message, 'string', `${label}：失败应带中文短句`);
  assert.ok(result.message.length > 0, `${label}：失败短句不能为空`);
  assert.ok(result.message.length <= 300, `${label}：失败短句不应冗长回显`);
  return result;
}

/* -------------------------------------------------------------------------- */
/* 顶层、名单、主角名、截止日与 life 数组的安全形状                             */
/* -------------------------------------------------------------------------- */

test('名单/主角/截止日/输入形状：错型、越界、重复与未知 holder 都拒绝；边界内的合法值通过', () => {
  const invalidCases = [
    ['null 输入', null, 'invalid'],
    ['数组输入', [], 'invalid'],
    ['字符串输入', '名单', 'invalid'],
    ['缺 bookProtagonist', base({ bookProtagonist: undefined }), 'invalid'],
    ['空白主角名', base({ bookProtagonist: '   ' }), 'invalid'],
    ['主角名带首尾空白', base({ bookProtagonist: `${NAMES.hero} ` }), 'invalid'],
    ['主角名带换行', base({ bookProtagonist: '阮青\n禾' }), 'invalid'],
    ['主角名 81 字', base({ bookProtagonist: '甲'.repeat(81) }), 'limit'],
    ['people 不是数组', base({ people: NAMES.hero }), 'invalid'],
    ['people 为空', base({ people: [] }), 'invalid'],
    ['people 超过 8 位', base({ people: Array.from({ length: 9 }, (_, i) => `候补${i + 1}`) }), 'limit'],
    ['people 重复', base({ people: [NAMES.hero, NAMES.hero] }), 'conflict'],
    ['people 含非字符串', base({ people: [NAMES.hero, 5] }), 'invalid'],
    ['people 姓名超长', base({ people: ['甲'.repeat(81)] }), 'limit'],
    ['people 姓名有首尾空白', base({ people: [`${NAMES.hero} `] }), 'invalid'],
    ['throughDay 缺失', base({ throughDay: undefined }), 'invalid'],
    ['throughDay 负数', base({ throughDay: -1 }), 'invalid'],
    ['throughDay 小数', base({ throughDay: 1.5 }), 'invalid'],
    ['throughDay 字符串', base({ throughDay: '5' }), 'invalid'],
    ['throughDay NaN', base({ throughDay: Number.NaN }), 'invalid'],
    ['throughDay 非安全整数', base({ throughDay: Number.MAX_SAFE_INTEGER + 1 }), 'invalid'],
    ['life 不是数组', base({ life: '没有' }), 'invalid'],
    ['life 缺失', (() => { const missing = base(); delete missing.life; return missing; })(), 'invalid'],
  ];
  for (const [label, input, code] of invalidCases) {
    expectFail(buildFull04bCast(input), code, label);
  }

  // 边界内合法：8 位在场人（主角缺席）、第 0 日、恰好 80 字的姓名
  const eight = Array.from({ length: 8 }, (_, i) => `候补${i + 1}`);
  const eightPlan = buildFull04bCast({
    bookProtagonist: NAMES.hero,
    people: eight,
    throughDay: 0,
    life: [entry(eight[0], 0, 'history', '合成：恰在截止日的旧事。')],
  });
  assert.equal(eightPlan.ok, true, JSON.stringify(eightPlan));
  assert.equal(eightPlan.value.protagonistInScene, false);
  assert.deepEqual(eightPlan.value.inScene, eight);
  assert.equal(eightPlan.value.people.length, 8);
  assert.deepEqual(eightPlan.value.people[0].life.map(item => item.text), ['合成：恰在截止日的旧事。']);

  const longName = '甲'.repeat(80);
  const longPlan = buildFull04bCast({ bookProtagonist: longName, people: [longName], throughDay: 0, life: [] });
  assert.equal(longPlan.ok, true, JSON.stringify(longPlan));
  assert.equal(longPlan.value.protagonistInScene, true);
  assert.equal(longPlan.value.bookProtagonist.length, 80);

  // 顶层未知键忽略，不进入输出
  const withExtra = buildFull04bCast({ ...base(), extra: { 人: '不该用' }, action: 'prepare' });
  assert.equal(withExtra.ok, true);
  assert.equal(JSON.stringify(withExtra.value).includes('不该用'), false);
  assert.deepEqual(Object.keys(withExtra.value).sort(), [
    'bookProtagonist', 'inScene', 'people', 'protagonistInScene', 'threads', 'withheld',
  ]);
});

/* -------------------------------------------------------------------------- */
/* life 条目的基本形状与 kind 载荷严格校验                                      */
/* -------------------------------------------------------------------------- */

test('life 条目形状：holder/at/kind/text/basis/quote 与 kind 载荷的坏形状都拒绝', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const one = item => base({ life: [item] });

  const badSaying = {
    holder: hero, at: 1, kind: 'saying', text: '合成：缺 heard。', basis: 'fixed',
    origin: 'in-world', sourceKnown: false, meaningKnown: false,
  };
  const debtAsPromisor = {
    holder: hero, at: 1, kind: 'obligation', text: '合成：债务写成承诺方。', basis: 'fixed',
    debtKind: 'debt', role: 'promisor', counterparty: aunt, status: 'open',
  };
  const obligationNoCounterparty = {
    holder: hero, at: 1, kind: 'obligation', text: '合成：缺对手方。', basis: 'fixed',
    debtKind: 'promise', role: 'promisor', status: 'open',
  };

  const cases = [
    ['条目不是对象', one('合成短句'), 'invalid'],
    ['holder 缺失', one({ at: 1, kind: 'history', text: '合成：缺 holder。', basis: 'fixed' }), 'invalid'],
    ['holder 非字符串', one({ holder: 7, at: 1, kind: 'history', text: '合成：holder 数字。', basis: 'fixed' }), 'invalid'],
    ['holder 不在名单也不是主角', one(entry(NAMES.visitor, 1, 'history', '合成：石六自己的事。')), 'scope'],
    ['at 缺失', one({ holder: hero, kind: 'history', text: '合成：缺 at。', basis: 'fixed' }), 'invalid'],
    ['at 为负', one(entry(hero, -1, 'history', '合成：负日。')), 'invalid'],
    ['at 为小数', one(entry(hero, 1.5, 'history', '合成：半日。')), 'invalid'],
    ['at 为字符串', one(entry(hero, '1', 'history', '合成：字符日。')), 'invalid'],
    ['at 为 NaN', one(entry(hero, Number.NaN, 'history', '合成：非数日。')), 'invalid'],
    ['kind 未知', one(entry(hero, 1, 'dream', '合成：没这种类。')), 'invalid'],
    ['text 缺失', one({ holder: hero, at: 1, kind: 'history', basis: 'fixed' }), 'invalid'],
    ['text 空白', one(entry(hero, 1, 'history', '   ')), 'invalid'],
    ['text 非字符串', one(entry(hero, 1, 'history', 5)), 'invalid'],
    ['text 超过 4000', one(entry(hero, 1, 'history', '字'.repeat(4001))), 'limit'],
    ['basis 未知值', one({ ...entry(hero, 1, 'history', '合成：坏 basis。'), basis: 'heard' }), 'invalid'],
    ['history 带 rumor', one(entry(hero, 1, 'history', '合成：传闻不能当经历。', { basis: 'rumor' })), 'invalid'],
    ['unknown 的 basis 不是 unknown', one(entry(hero, 1, 'unknown', '合成：未知类。', { basis: 'fixed' })), 'invalid'],
    ['basis=unknown 却带 quote', one(entry(hero, 1, 'history', '合成：未知带引文。', { basis: 'unknown', quote: '合成' })), 'invalid'],
    ['quote 空白', one(entry(hero, 1, 'history', '合成：空引文。', { quote: '   ' })), 'invalid'],
    ['quote 非字符串', one(entry(hero, 1, 'history', '合成：数字引文。', { quote: 5 })), 'invalid'],
    ['quote 超过 4000', one(entry(hero, 1, 'history', '合成：长引文。', { quote: '字'.repeat(4001) })), 'limit'],
    ['saying 缺 heard', one(badSaying), 'invalid'],
    ['saying 半听却声称知源', one(saying(hero, 1, '合成：半听。', { sourceKnown: true })), 'invalid'],
    ['saying 带 quote 且 basis=unknown', one(saying(hero, 1, '合成：未知说法。', { basis: 'unknown', quote: '合成引文' })), 'invalid'],
    ['obligation 债务写成承诺方', one(debtAsPromisor), 'invalid'],
    ['obligation 缺 counterparty', one(obligationNoCounterparty), 'invalid'],
    ['history 夹带 heard', one(entry(hero, 1, 'history', '合成：跨类夹带。', { heard: 'whole' })), 'invalid'],
    ['unknown kind 带 quote', one(entry(hero, 1, 'unknown', '合成：未知不能带引文。', { quote: '合成' })), 'invalid'],
  ];
  for (const [label, input, code] of cases) {
    expectFail(buildFull04bCast(input), code, label);
  }

  // 对照：合法的 unknown 条目（basis=unknown，无 quote）与合法的 saying / obligation 能过
  const goodUnknown = buildFull04bCast(base({
    life: [{ holder: hero, at: 1, kind: 'unknown', text: '合成：说不清的一件旧事。', basis: 'unknown' }],
  }));
  assert.equal(goodUnknown.ok, true, JSON.stringify(goodUnknown));
  assert.deepEqual(goodUnknown.value.people[0].life, [
    { kind: 'unknown', text: '合成：说不清的一件旧事。', basis: 'unknown' },
  ]);
  const goodKinds = buildFull04bCast(base({
    life: [
      saying(hero, 1, '合成：半听来的街谈。'),
      {
        holder: hero, at: 2, kind: 'obligation', text: '合成：答应替人带一封信。', basis: 'proposal',
        debtKind: 'promise', role: 'promisor', counterparty: aunt, status: 'claimed',
      },
    ],
  }));
  assert.equal(goodKinds.ok, true, JSON.stringify(goodKinds));

  // 截止日之后的条目仍先做基本形状/范围预检：坏条目不能借“被挡住”混进来
  for (const [label, input, code] of [
    ['未来条目 kind 非法也拒', base({ throughDay: 2, life: [entry(hero, 9, 'dream', '合成：未来的坏种类。')] }), 'invalid'],
    ['未来条目 at 非法也拒', base({ throughDay: 2, life: [entry(hero, -3, 'history', '合成：坏日。')] }), 'invalid'],
    ['未来条目 holder 越界也拒', base({ throughDay: 2, life: [entry(NAMES.visitor, 9, 'history', '合成：未来越界。')] }), 'scope'],
    ['未来条目 holder 错型也拒', base({ throughDay: 2, life: [{ holder: 5, at: 9, kind: 'history', text: '合成。', basis: 'fixed' }] }), 'invalid'],
  ]) {
    expectFail(buildFull04bCast(input), code, label);
  }
});

test('拒绝不回显：message 不包含正文、持有人姓名或异常文本', () => {
  const secret = 'SENSITIVE-秘密短句-合成';
  const scopeFail = expectFail(
    buildFull04bCast(base({ life: [entry('秘密人名', 1, 'history', secret)] })), 'scope', '未知持有人',
  );
  assert.equal(scopeFail.message.includes('秘密人名'), false, '不得回显持有人姓名');
  assert.equal(scopeFail.message.includes(secret), false, '不得回显正文');

  const basisFail = expectFail(
    buildFull04bCast(base({ life: [entry(NAMES.hero, 1, 'history', secret, { basis: 'heard' })] })), 'invalid', '坏 basis',
  );
  assert.equal(basisFail.message.includes(secret), false);

  const limitFail = expectFail(
    buildFull04bCast(base({ life: [entry(NAMES.hero, 1, 'history', `${secret}${'字'.repeat(4100)}`)] })), 'limit', '超长正文',
  );
  assert.equal(limitFail.message.includes(secret), false);

  const badSayingText = 'SENSITIVE-缺 heard 的说法-合成';
  const sayingFail = expectFail(buildFull04bCast(base({
    life: [{
      holder: NAMES.hero, at: 1, kind: 'saying', text: badSayingText, basis: 'fixed',
      origin: 'in-world', sourceKnown: false, meaningKnown: false,
    }],
  })), 'invalid', 'saying 缺 heard');
  assert.equal(sayingFail.message.includes(badSayingText), false, 'entry-scene 严格校验的短句同样不回显正文');

  const nameFail = expectFail(buildFull04bCast(base({ people: ['', '秘密人名'] })), 'invalid', '空姓名');
  assert.equal(nameFail.message.includes('秘密人名'), false);
});

/* -------------------------------------------------------------------------- */
/* 上限                                                                        */
/* -------------------------------------------------------------------------- */

test('上限：每人可见 64 条、整份 life 2048 条；未来条目不占 64 名额，withheld 不带内容', () => {
  const hero = NAMES.hero;
  const aunt = NAMES.aunt;
  const entries = n => Array.from({ length: n }, (_, i) => entry(hero, i, 'history', `合成第 ${i + 1} 条旧事。`));

  const atLimit = buildFull04bCast(base({ people: [hero, aunt], throughDay: 100, life: entries(64) }));
  assert.equal(atLimit.ok, true, JSON.stringify(atLimit));
  assert.equal(atLimit.value.people[0].life.length, 64);
  assert.equal(atLimit.value.threads[hero].length, 64);

  expectFail(buildFull04bCast(base({ people: [hero, aunt], throughDay: 100, life: entries(65) })), 'limit', '每人 65 条可见');

  // 64 条可见 + 5 条未来：可见仍 64，未来只计 withheld，不占 64 名额
  const keptPlusFuture = [
    ...entries(64),
    ...Array.from({ length: 5 }, (_, i) => entry(hero, 101 + i, 'plan', `合成第 ${i + 1} 条未来事。`)),
  ];
  const mixed = buildFull04bCast(base({ people: [hero, aunt], throughDay: 100, life: keptPlusFuture }));
  assert.equal(mixed.ok, true, JSON.stringify(mixed));
  assert.deepEqual(mixed.value.withheld, [{ holder: hero, count: 5 }]);
  assert.equal(mixed.value.people[0].life.length, 64);
  assert.equal(JSON.stringify(mixed.value).includes('未来事'), false, 'withheld 只计数，不带内容');

  // 整份 life 超过 2048 条：在逐条校验之前直接 limit（数组再大也不逐个校验）
  const huge = Array.from({ length: 2049 }, () => ({ holder: hero, at: 1, kind: 'history', text: '合', basis: 'fixed' }));
  expectFail(buildFull04bCast(base({ life: huge })), 'limit', '整份 life 2049 条');
});

/* -------------------------------------------------------------------------- */
/* 恶意输入与原型安全                                                          */
/* -------------------------------------------------------------------------- */

test('恶意输入：会抛的 getter 只回安全失败；__proto__/constructor/hasOwnProperty 当人名也不污染原型', () => {
  const trap = {
    bookProtagonist: NAMES.hero,
    people: [NAMES.hero],
    throughDay: 3,
    get life() { throw new Error('BOOM-SECRET-LIFE'); },
  };
  const trapped = expectFail(buildFull04bCast(trap), 'invalid', 'life getter 抛错');
  assert.equal(trapped.message.includes('BOOM-SECRET'), false);

  const badItem = { holder: NAMES.hero, at: 1, kind: 'history', basis: 'fixed' };
  Object.defineProperty(badItem, 'text', { enumerable: true, get() { throw new Error('BOOM-SECRET-TEXT'); } });
  const trappedText = expectFail(buildFull04bCast(base({ life: [badItem] })), 'invalid', 'text getter 抛错');
  assert.equal(trappedText.message.includes('BOOM-SECRET'), false);

  const names = ['__proto__', 'constructor', 'hasOwnProperty', NAMES.aunt];
  const protoResult = buildFull04bCast({
    bookProtagonist: '__proto__',
    people: names,
    throughDay: 5,
    life: [
      entry('__proto__', 2, 'history', '合成：原型名下的旧事。'),
      entry('constructor', 1, 'plan', '合成：构造器名下的打算。'),
      entry('hasOwnProperty', 3, 'doing', '合成：同名方法名下手头的事。'),
      entry(NAMES.aunt, 4, 'history', LINES.auntErrand),
    ],
  });
  assert.equal(protoResult.ok, true, JSON.stringify(protoResult));
  const plan = protoResult.value;

  assert.equal(plan.protagonistInScene, true);
  assert.deepEqual(plan.people.map(person => person.name), names);
  assert.deepEqual(Object.keys(plan.threads), names);
  assert.equal(Object.hasOwn(plan.threads, '__proto__'), true, '__proto__ 必须是自身的线索键，而不是原型');
  assert.equal(Object.getPrototypeOf(plan.threads), Object.prototype, 'threads 仍是普通对象，不被污染');
  assert.equal(({}).polluted, undefined);
  assert.equal(Array.isArray(plan.threads.__proto__), true);
  assert.deepEqual(plan.threads.__proto__.map(row => row.text), ['合成：原型名下的旧事。']);
  assert.deepEqual(plan.threads.constructor.map(row => row.text), ['合成：构造器名下的打算。']);
  assert.equal(plan.threads.hasOwnProperty.length, 1);
  assert.equal(JSON.stringify(plan.threads).includes('"__proto__"'), true, '自身的 __proto__ 键可被 JSON 序列化');

  // summarize 只认自身键：不把没记录的内置属性名当线索
  assert.deepEqual(summarizeFull04bThread(plan, '__proto__').map(row => row.text), ['合成：原型名下的旧事。']);
  assert.deepEqual(summarizeFull04bThread(plan, 'constructor')[0].text, '合成：构造器名下的打算。');
  assert.deepEqual(summarizeFull04bThread(plan, 'toString'), []);
  assert.deepEqual(summarizeFull04bThread(plan, 'valueOf'), []);
  assert.deepEqual(summarizeFull04bThread(plan, 'hasOwnProperty'), [
    { at: 3, kind: 'doing', text: '合成：同名方法名下手头的事。' },
  ]);
});

/* -------------------------------------------------------------------------- */
/* summarize 的防御与不改入参                                                  */
/* -------------------------------------------------------------------------- */

test('summarize 防御：坏 state、继承键、坏行都回空或跳过；排序稳定且不改入参', () => {
  assert.deepEqual(summarizeFull04bThread(null, '甲'), []);
  assert.deepEqual(summarizeFull04bThread(undefined, '甲'), []);
  assert.deepEqual(summarizeFull04bThread({}, '甲'), []);
  assert.deepEqual(summarizeFull04bThread({ threads: 'x' }, '甲'), []);
  assert.deepEqual(summarizeFull04bThread({ threads: { 甲: 'not-array' } }, '甲'), []);
  assert.deepEqual(summarizeFull04bThread({ threads: { 甲: [{ at: 1, kind: 'history', text: '好' }] } }, ''), []);

  // 继承来的 '继承' 不是自身线程；未记录的内置属性名不回线索
  const inherited = Object.create({ 继承: [{ at: 1, kind: 'history', text: '不该出现' }] });
  inherited.甲 = [
    { at: 3, kind: 'history', text: '后' },
    null,
    { at: 1, kind: 'history', text: '先' },
    { at: 2, kind: 'history' },
    { at: 'x', kind: 'history', text: '坏 at' },
    { at: 4, kind: 'plan', text: 5 },
  ];
  const source = { threads: inherited };
  const before = JSON.stringify(source);
  const rows = summarizeFull04bThread(source, '甲');
  assert.deepEqual(rows, [
    { at: 1, kind: 'history', text: '先' },
    { at: 3, kind: 'history', text: '后' },
  ]);
  assert.equal(JSON.stringify(source), before, 'summarize 不改入参');
  assert.deepEqual(summarizeFull04bThread(source, '继承'), []);
  assert.deepEqual(summarizeFull04bThread(source, 'toString'), []);
  assert.deepEqual(summarizeFull04bThread(source, 'constructor'), []);
  assert.deepEqual(summarizeFull04bThread(source, ''), []);
});
