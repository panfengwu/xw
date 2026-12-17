/**
 * 并行 05 · C 线（逐人投影）：动作按版留证的持久化形状、规范校验串与冷读投影。
 *
 * 黑盒测试：只从真实编译产物 `../dist/domain/trial-actions.js` 导入三个纯函数。
 * 全部使用自造的合成编号、姓名与动作片段；不读任务附件、真实作品、账号、路径或日志，
 * 不写盘、不联网、不调用模型。did/saw 只表示主笔在本版保留的引用，不表示动作完成、
 * 现实发生、人物感受或世界后果。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseTrialActions,
  projectTrialActions,
  trialActionsSha256Payload,
} from '../dist/domain/trial-actions.js';

// ---- 本测试自用的合成编号/姓名/动作（不来自真实作品或任务附件） ----
const DOER = '甲一';
const VIEWER_NAMED = '乙二';
const VIEWER_ANON = '丙三';
const OTHER_VIEWER = '丁四';
const OTHER_DOER = '戊五';
const ABSENT = '己六';

const ACT_POUR = 'A-21 提起铜壶，停在杯口上方';
const FRAG_HALF = 'A-21 提起铜壶';
const FRAG_MID = '停在杯口上方';
const ACT_SECOND = 'B-34 把灯芯拨亮，又移开灯罩';
const FRAG_SECOND = 'B-34 把灯芯拨亮';
const ACT_THIRD = 'C-45 把门帘掀起一角';
const FRAG_THIRD = 'C-45 把门帘';

function anonymousSeen(holder, fragment) {
  return { holder, fragment };
}

function namedSeen(holder, fragment, recognizedFrom) {
  return { holder, fragment, recognizedFrom };
}

function entry(actor, text, saw) {
  return { actor, text, saw };
}

function rawRecord(entries) {
  return { version: 1, entries };
}

function json(value) {
  return JSON.stringify(value);
}

function emptyProjection() {
  return { did: [], saw: [] };
}

function sparseArray(length) {
  const value = [];
  value.length = length;
  return value;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* C-01 具名/匿名：只展开本人片段，不补来源，不把动作全貌给旁观者     */
/* ------------------------------------------------------------------ */

test('C-01 具名与匿名：只展开本人片段，不补来源、不把动作全貌给旁观者', () => {
  const raw = rawRecord([
    entry(DOER, ACT_POUR, [
      namedSeen(VIEWER_NAMED, FRAG_HALF, DOER),
      anonymousSeen(VIEWER_ANON, FRAG_HALF),
    ]),
  ]);
  const before = json(raw);
  const parsed = parseTrialActions(raw);
  assert.ok(parsed, '完整具名/匿名记录应可还原');
  assert.deepEqual(parsed, {
    version: 1,
    entries: [{
      actor: DOER,
      text: ACT_POUR,
      saw: [
        { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: DOER },
        { holder: VIEWER_ANON, fragment: FRAG_HALF },
      ],
    }],
  }, '只还原固定字段，不新增身份类型、候选、时间或元数据');
  assert.deepEqual(Object.keys(parsed), ['version', 'entries'], '顶层键固定');
  assert.deepEqual(Object.keys(parsed.entries[0]), ['actor', 'text', 'saw'], '条目键固定');
  assert.deepEqual(Object.keys(parsed.entries[0].saw[0]), ['holder', 'fragment', 'recognizedFrom'], '具名所见带认源');
  assert.deepEqual(Object.keys(parsed.entries[0].saw[1]), ['holder', 'fragment'], '匿名所见的字段只有 holder/fragment');
  assert.equal(Object.hasOwn(parsed.entries[0].saw[1], 'recognizedFrom'), false, '匿名所见缺 recognizedFrom 键');
  assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  assert.equal(Object.getPrototypeOf(parsed.entries[0]), Object.prototype);
  assert.equal(json(raw), before, '解析不得改写输入');

  // 本人：拿回自己动作全文；本人动作不会被当作自己的所见。
  assert.deepEqual(projectTrialActions(parsed, DOER), { did: [{ text: ACT_POUR }], saw: [] });

  // 具名旁观者：只拿半段和认源；不拿动作全貌，不带 holder/actor。
  const named = projectTrialActions(parsed, VIEWER_NAMED);
  assert.deepEqual(named, { did: [], saw: [{ fragment: FRAG_HALF, recognizedFrom: DOER }] });
  assert.deepEqual(Object.keys(named), ['did', 'saw'], '投影顶层键固定为 did/saw');
  assert.deepEqual(Object.keys(named.saw[0]), ['fragment', 'recognizedFrom'], '所见键只有片段与认源');
  assert.equal(json(named).includes(ACT_POUR), false, '旁观者看不到动作全貌');
  assert.equal(json(named).includes('停在杯口上方'), false, '不补未见的后半段');
  assert.equal(json(named).includes('，'), false, '不补动作用来连接的其余原文');

  // 匿名旁观者：后台知道动作人是 DOER，也不能补 recognizedFrom。
  const anon = projectTrialActions(parsed, VIEWER_ANON);
  assert.deepEqual(anon, { did: [], saw: [{ fragment: FRAG_HALF }] });
  assert.equal(Object.hasOwn(anon.saw[0], 'recognizedFrom'), false, '匿名所见不得补认源字段');
  assert.equal(json(anon).includes('recognizedFrom'), false);
  assert.equal(json(anon).includes(DOER), false, '匿名所见不出现动作人姓名');
  assert.equal(json(anon).includes(ACT_POUR), false, '匿名所见不出现动作全貌');

  // 未参与的人：空表，不猜、不从别人身上借用。
  assert.deepEqual(projectTrialActions(parsed, ABSENT), emptyProjection());
  assert.deepEqual(projectTrialActions(parsed, OTHER_DOER), emptyProjection());
});

/* ------------------------------------------------------------------ */
/* C-02 半段：只保留实际看见的连续子串，不补前后半段                 */
/* ------------------------------------------------------------------ */

test('C-02 半段：只保留实际看见的连续子串，不补全前后半段，非连续片段整份拒绝', () => {
  const raw = rawRecord([
    entry(DOER, ACT_POUR, [
      namedSeen(VIEWER_NAMED, FRAG_HALF, DOER),
      anonymousSeen(VIEWER_ANON, FRAG_MID),
      namedSeen(OTHER_VIEWER, ACT_POUR, DOER),
    ]),
  ]);
  const parsed = parseTrialActions(raw);
  assert.ok(parsed, '前后半段与全段都是原动作的连续子串，应可还原');

  const named = projectTrialActions(parsed, VIEWER_NAMED);
  assert.deepEqual(named.saw, [{ fragment: FRAG_HALF, recognizedFrom: DOER }]);
  assert.equal(json(named).includes('停在杯口上方'), false, '只见前半段，不补后半段');

  const anon = projectTrialActions(parsed, VIEWER_ANON);
  assert.deepEqual(anon.saw, [{ fragment: FRAG_MID }]);
  assert.equal(Object.hasOwn(anon.saw[0], 'recognizedFrom'), false, '匿名半段不补来源');
  assert.equal(json(anon).includes(FRAG_HALF), false, '只见后半段，不补前半段');
  assert.equal(json(anon).includes(ACT_POUR), false, '半段不升级成全貌');
  assert.equal(json(anon).includes(DOER), false);

  assert.deepEqual(projectTrialActions(parsed, OTHER_VIEWER).saw,
    [{ fragment: ACT_POUR, recognizedFrom: DOER }], '实际看见全段时给全段');
  assert.deepEqual(projectTrialActions(parsed, DOER), { did: [{ text: ACT_POUR }], saw: [] },
    '动作人拿全文，但所见另算');

  const badFragments = [
    ['跨过中间', 'A-21 停在杯口上方'],
    ['顺序颠倒', '铜壶提起'],
    ['多出首空格', ` ${FRAG_HALF}`],
    ['多出尾空格', `${FRAG_HALF} `],
    ['改动内部空格', 'A-21  提起铜壶'],
    ['多出标点', `${ACT_POUR}。`],
    ['空串', ''],
    ['纯空白', '   '],
    ['换行', '\n'],
  ];
  for (const [label, fragment] of badFragments) {
    const bad = rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_ANON, fragment)])]);
    assert.equal(parseTrialActions(bad), undefined, `${label}：片段不是原动作连续子串或为空，整份拒绝`);
  }

  // 片段按原动作原样连续匹配：内部空格与首尾空白不 trim、不折叠。
  const spacedAction = '  A-21  -  提起铜壶  ';
  const spacedFragment = 'A-21  -  提起铜壶';
  const spaced = parseTrialActions(rawRecord([entry(DOER, spacedAction, [anonymousSeen(VIEWER_ANON, spacedFragment)])]));
  assert.ok(spaced, '片段是含内部空格的连续子串，应可还原');
  assert.deepEqual(projectTrialActions(spaced, VIEWER_ANON).saw, [{ fragment: spacedFragment }]);
  const trimmedAction = 'A-21  -  提起铜壶';
  assert.equal(parseTrialActions(rawRecord([entry(DOER, trimmedAction, [anonymousSeen(VIEWER_ANON, ` ${spacedFragment}`)])])),
    undefined, '片段带原动作没有的首空格，拒绝');
});

/* ------------------------------------------------------------------ */
/* C-03 同字同人两次：独立条目与重复发生不去重，不按同字合并         */
/* ------------------------------------------------------------------ */

test('C-03 同字同人两次：独立条目与重复发生不去重，不按同字或同人合并', () => {
  const raw = rawRecord([
    entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)]),
    entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)]),
    entry(OTHER_DOER, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)]),
    entry(DOER, ACT_POUR, []),
  ]);
  const parsed = parseTrialActions(raw);
  assert.ok(parsed, '同人同字的独立条目应全部保留');
  assert.equal(parsed.entries.length, 4, '独立条目一个不少');
  assert.deepEqual(parsed.entries[0], parsed.entries[1], '同人同字两次内容可以完全相同');
  assert.notStrictEqual(parsed.entries[0], parsed.entries[1], '相同内容是独立对象');
  assert.notStrictEqual(parsed.entries[0].saw, parsed.entries[1].saw);
  assert.notStrictEqual(parsed.entries[0].saw[0], parsed.entries[1].saw[0]);

  const doer = projectTrialActions(parsed, DOER);
  assert.deepEqual(doer, {
    did: [{ text: ACT_POUR }, { text: ACT_POUR }, { text: ACT_POUR }],
    saw: [],
  }, '同人同字三次（两项带所见、一项无所见）不合并；本人不收自己的动作');
  assert.equal(doer.did.length, 3);

  assert.deepEqual(projectTrialActions(parsed, OTHER_DOER), { did: [{ text: ACT_POUR }], saw: [] },
    '同字不同人是另一条独立动作，不并入前者');

  const viewer = projectTrialActions(parsed, VIEWER_NAMED);
  assert.deepEqual(viewer, {
    did: [],
    saw: [
      { fragment: FRAG_HALF, recognizedFrom: DOER },
      { fragment: FRAG_HALF, recognizedFrom: DOER },
      { fragment: FRAG_HALF },
    ],
  }, '同一人两次看见同字动作保留两次；另一位同字动作者的匿名所见不补名');
  assert.equal(viewer.saw.length, 3);
  assert.equal(Object.hasOwn(viewer.saw[2], 'recognizedFrom'), false, '第三项匿名所见不因同字补来源');
  assert.equal(json(viewer.saw[0]), json(viewer.saw[1]), '两次同字同人出现内容相同');
});

/* ------------------------------------------------------------------ */
/* C-04 角色交叉先做后看：did/saw 按角色分桶，互不串人               */
/* ------------------------------------------------------------------ */

test('C-04 角色交叉先做后看：did 与 saw 按角色分桶，互不串人，顺序按记录', () => {
  const raw = rawRecord([
    // 第 1 条：甲先做；乙是具名旁观者。
    entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)]),
    // 第 2 条：乙接着做；甲看见半段（匿名），丁看见全段（具名）。
    entry(VIEWER_NAMED, ACT_SECOND, [
      anonymousSeen(DOER, FRAG_SECOND),
      namedSeen(OTHER_VIEWER, ACT_SECOND, VIEWER_NAMED),
    ]),
    // 第 3 条：甲后来又做；乙再次作为具名旁观者。
    entry(DOER, ACT_THIRD, [namedSeen(VIEWER_NAMED, FRAG_THIRD, DOER)]),
  ]);
  const parsed = parseTrialActions(raw);
  assert.ok(parsed);

  const doer = projectTrialActions(parsed, DOER);
  assert.deepEqual(doer, {
    did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
    saw: [{ fragment: FRAG_SECOND }],
  }, '甲：先做和后做按记录顺序进 did；中间看见乙的动作只作匿名所见');
  assert.equal(Object.hasOwn(doer.saw[0], 'recognizedFrom'), false, '甲看见乙的动作是匿名，不从后台补来源');
  assert.equal(json(doer.saw).includes(ACT_SECOND), false, '所见只含实际看见的半段，不含动作全句');
  assert.equal(json(doer.did).includes(ACT_SECOND), false, '别人的动作不混进本人 did');

  const viewer = projectTrialActions(parsed, VIEWER_NAMED);
  assert.deepEqual(viewer, {
    did: [{ text: ACT_SECOND }],
    saw: [
      { fragment: FRAG_HALF, recognizedFrom: DOER },
      { fragment: FRAG_THIRD, recognizedFrom: DOER },
    ],
  }, '乙：did 只含自己做的动作；saw 只含看见甲的两段，不含自己的动作');
  assert.equal(viewer.saw.some(item => item.fragment === ACT_SECOND || item.fragment === FRAG_SECOND), false,
    '自己的动作不因做过就进入自己的所见');
  assert.equal(json(viewer.saw).includes(DOER), true, '乙看见甲的动作且认源为甲');
  assert.equal(json(viewer.did).includes(DOER), false, '本人 did 不带别人的姓名');

  const other = projectTrialActions(parsed, OTHER_VIEWER);
  assert.deepEqual(other, {
    did: [],
    saw: [{ fragment: ACT_SECOND, recognizedFrom: VIEWER_NAMED }],
  }, '丁：只看见乙的动作，不沾甲的动作');
  assert.equal(json(other).includes(ACT_POUR), false);
  assert.equal(json(other).includes(FRAG_HALF), false);
  assert.equal(json(other).includes(DOER), false, '丁未看见甲，不出现甲的名字');

  // 顺序按记录：甲的 did 保留第 1、3 条先后，不按故事时间重排；乙的 saw 按第 1、3 条先后。
  assert.deepEqual(doer.did.map(item => item.text), [ACT_POUR, ACT_THIRD]);
  assert.deepEqual(viewer.saw.map(item => item.fragment), [FRAG_HALF, FRAG_THIRD]);
});

/* ------------------------------------------------------------------ */
/* C-05 本人不得自收、重复 holder 与认源规则：整份拒绝               */
/* ------------------------------------------------------------------ */

test('C-05 本人不得自收与重复 holder：整份拒绝、不跳过坏行；认源/匿名规则严格', () => {
  const goodEntry = entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)]);
  const selfEntry = entry(VIEWER_ANON, ACT_SECOND, [anonymousSeen(VIEWER_ANON, FRAG_SECOND)]);
  const mixed = rawRecord([goodEntry, selfEntry]);
  assert.equal(parseTrialActions(mixed), undefined, '本人自收即使出现在次项也整份拒绝');
  assert.deepEqual(projectTrialActions(mixed, DOER), emptyProjection(), '不返回“首项有效”的半真半假人表');
  assert.deepEqual(projectTrialActions(mixed, VIEWER_NAMED), emptyProjection());
  assert.ok(parseTrialActions(rawRecord([goodEntry])), '同一首项单独存在时有效，说明拒绝来自坏次项');

  const badCases = [
    ['本人看见自己的动作（匿名）', entry(DOER, ACT_POUR, [anonymousSeen(DOER, FRAG_HALF)])],
    ['本人看见自己的动作（认源）', entry(DOER, ACT_POUR, [namedSeen(DOER, FRAG_HALF, DOER)])],
    ['带内部空格的精确姓名自收', entry('甲 一', ACT_POUR, [anonymousSeen('甲 一', FRAG_HALF)])],
    ['同动作同 holder 两次（不同片段）', entry(DOER, ACT_POUR, [
      anonymousSeen(VIEWER_NAMED, FRAG_HALF), anonymousSeen(VIEWER_NAMED, FRAG_MID),
    ])],
    ['同动作同 holder 两次（相同片段）', entry(DOER, ACT_POUR, [
      anonymousSeen(VIEWER_NAMED, FRAG_HALF), anonymousSeen(VIEWER_NAMED, FRAG_HALF),
    ])],
    ['同动作同 holder 匿名与具名各一次', entry(DOER, ACT_POUR, [
      anonymousSeen(VIEWER_NAMED, FRAG_HALF), namedSeen(VIEWER_NAMED, FRAG_HALF, DOER),
    ])],
    ['认源是另一位动作者', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: OTHER_DOER },
    ])],
    ['认源写成接收者本人', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: VIEWER_NAMED },
    ])],
    ['认源为空串', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: '' },
    ])],
    ['认源为空白', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: ' ' },
    ])],
    ['认源为 null', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: null },
    ])],
    ['认源为数字', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: 7 },
    ])],
    ['匿名却显式带 undefined 键', entry(DOER, ACT_POUR, [
      { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: undefined },
    ])],
  ];
  for (const [label, badEntry] of badCases) {
    const bad = rawRecord([badEntry]);
    assert.equal(parseTrialActions(bad), undefined, `${label}：整份拒绝`);
    assert.deepEqual(projectTrialActions(bad, DOER), emptyProjection(), `${label}：投影不落部分行`);
  }

  // 对照：合法匿名、合法具名、不同精确姓名都能通过（拒绝不是“一律拒绝”）。
  assert.ok(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)])])),
    '合法匿名所见可还原');
  assert.ok(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)])])),
    '认源严格等于动作人时可还原');
  assert.ok(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [
    anonymousSeen('甲一甲', FRAG_HALF), anonymousSeen('甲一乙', FRAG_MID),
  ])])), '不同精确姓名是不同 holder，不算重复');
  assert.deepEqual(projectTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)])]), VIEWER_NAMED),
    { did: [], saw: [{ fragment: FRAG_HALF }] }, '合法匿名所见投影不带来源');
});

/* ------------------------------------------------------------------ */
/* C-06 坏结构、空槽与额外字段：缺字段、错类型、额外元数据整份拒绝    */
/* ------------------------------------------------------------------ */

test('C-06 坏结构、空槽与额外字段：缺字段、错类型、额外元数据和坏读取都整份拒绝', () => {
  const validEntry = () => entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)]);
  const validEntries = () => [validEntry()];
  const good = rawRecord(validEntries());
  assert.ok(parseTrialActions(good), '完整基准记录先确认有效');
  assert.deepEqual(parseTrialActions(good), {
    version: 1,
    entries: [{ actor: DOER, text: ACT_POUR, saw: [{ holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: DOER }] }],
  });

  class FakeRecord {
    constructor() {
      this.version = 1;
      this.entries = validEntries();
    }
  }
  const nullPrototype = Object.assign(Object.create(null), { version: 1, entries: validEntries() });
  assert.ok(parseTrialActions(nullPrototype), 'null 原型的普通对象可按字段还原');
  assert.equal(Object.getPrototypeOf(parseTrialActions(nullPrototype)), Object.prototype, '还原为普通对象');

  const nonObjects = [
    ['undefined', undefined],
    ['null', null],
    ['数组', []],
    ['只含一项的数组', [good]],
    ['字符串', '{"version":1,"entries":[]}'],
    ['数字', 1],
    ['布尔', true],
    ['函数', () => rawRecord(validEntries())],
    ['Date', new Date(0)],
    ['Map', new Map([['version', 1], ['entries', validEntries()]])],
    ['类实例', new FakeRecord()],
  ];
  for (const [label, bad] of nonObjects) {
    assert.equal(parseTrialActions(bad), undefined, `非对象 ${label}：整份拒绝`);
    assert.deepEqual(projectTrialActions(bad, DOER), emptyProjection(), `非对象 ${label}：投影为空`);
  }

  // 顶层额外 __proto__ 自有键（JSON.parse 才能造出，不修改原型）。
  const goodJson = json(good);
  const withProtoOwn = JSON.parse(`${goodJson.slice(0, -1)},"__proto__":{"x":1}}`);
  assert.equal(Object.hasOwn(withProtoOwn, '__proto__'), true, '夹具确实含 __proto__ 自有键');

  const badTops = [
    ['缺 version', { entries: validEntries() }],
    ['缺 entries', { version: 1 }],
    ['version=2', { version: 2, entries: validEntries() }],
    ['version 为字符串 "1"', { version: '1', entries: validEntries() }],
    ['version 为 true', { version: true, entries: validEntries() }],
    ['version=1.5', { version: 1.5, entries: validEntries() }],
    ['version=null', { version: null, entries: validEntries() }],
    ['version 显式 undefined', { version: undefined, entries: validEntries() }],
    ['version 为对象', { version: { value: 1 }, entries: validEntries() }],
    ['entries=null', { version: 1, entries: null }],
    ['entries 为对象', { version: 1, entries: { 0: validEntry() } }],
    ['entries 为字符串', { version: 1, entries: 'x' }],
    ['entries 为空数组', { version: 1, entries: [] }],
    ['entries 稀疏空槽', { version: 1, entries: sparseArray(1) }],
    ['entries 含 null', { version: 1, entries: [null] }],
    ['entries 含 undefined', { version: 1, entries: [undefined] }],
    ['entries 含数组', { version: 1, entries: [[]] }],
    ['entries 含字符串', { version: 1, entries: ['x'] }],
    ['entries 含数字', { version: 1, entries: [7] }],
    ['顶层额外 versionId', { ...rawRecord(validEntries()), versionId: 'V-1' }],
    ['顶层额外 reviewId', { ...rawRecord(validEntries()), reviewId: 'R-1' }],
    ['顶层额外 createdAt', { ...rawRecord(validEntries()), createdAt: '2026-01-01T00:00:00.000Z' }],
    ['顶层额外 note', { ...rawRecord(validEntries()), note: '备注' }],
    ['顶层额外 __proto__ 自有键', withProtoOwn],
    ['顶层符号键', { ...rawRecord(validEntries()), [Symbol('extra')]: 1 }],
    ['顶层不可枚举额外键', (() => {
      const value = rawRecord(validEntries());
      Object.defineProperty(value, 'hidden', { value: 1, enumerable: false });
      return value;
    })()],
    ['entries 数组带额外属性', (() => {
      const entries = validEntries();
      entries.extra = 1;
      return { version: 1, entries };
    })()],
  ];
  for (const [label, bad] of badTops) {
    assert.equal(parseTrialActions(bad), undefined, `顶层 ${label}：整份拒绝`);
    assert.deepEqual(projectTrialActions(bad, DOER), emptyProjection(), `顶层 ${label}：投影不返回部分行`);
  }

  const badEntries = [
    ['entry=null', null],
    ['entry=数组', []],
    ['entry=字符串', 'x'],
    ['entry=数字', 7],
    ['entry 缺 actor', { text: ACT_POUR, saw: [] }],
    ['entry 缺 text', { actor: DOER, saw: [] }],
    ['entry 缺 saw', { actor: DOER, text: ACT_POUR }],
    ['entry 额外 candidateId', { ...validEntry(), candidateId: 'c-1' }],
    ['entry 额外 selectedIndex', { ...validEntry(), selectedIndex: 0 }],
    ['entry 额外 actionRef', { ...validEntry(), actionRef: `act-${'a'.repeat(32)}` }],
    ['entry 额外 sawRefs', { ...validEntry(), sawRefs: [] }],
    ['entry 额外 form', { ...validEntry(), form: 'act' }],
    ['entry 额外 origin', { ...validEntry(), origin: 'verified' }],
    ['entry 额外 createdAt', { ...validEntry(), createdAt: 'x' }],
    ['entry 额外 holder', { ...validEntry(), holder: DOER }],
    ['entry actor 非字符串', { actor: 7, text: ACT_POUR, saw: [] }],
    ['entry text 非字符串', { actor: DOER, text: 7, saw: [] }],
    ['entry actor 空串', { actor: '', text: ACT_POUR, saw: [] }],
    ['entry actor 纯空白', { actor: '   ', text: ACT_POUR, saw: [] }],
    ['entry actor 首空格', { actor: ` ${DOER}`, text: ACT_POUR, saw: [] }],
    ['entry actor 尾空格', { actor: `${DOER} `, text: ACT_POUR, saw: [] }],
    ['entry actor 首全角空格', { actor: `\u3000${DOER}`, text: ACT_POUR, saw: [] }],
    ['entry actor 含换行', { actor: '甲\n一', text: ACT_POUR, saw: [] }],
    ['entry actor 含制表符', { actor: '甲\t一', text: ACT_POUR, saw: [] }],
    ['entry actor 含 NUL', { actor: '甲\u0000一', text: ACT_POUR, saw: [] }],
    ['entry actor 含 U+2028', { actor: '甲\u2028一', text: ACT_POUR, saw: [] }],
    ['entry actor 含 U+2029', { actor: '甲\u2029一', text: ACT_POUR, saw: [] }],
    ['entry saw=null', { actor: DOER, text: ACT_POUR, saw: null }],
    ['entry saw 为对象', { actor: DOER, text: ACT_POUR, saw: { 0: anonymousSeen(VIEWER_NAMED, FRAG_HALF) } }],
    ['entry saw 为字符串', { actor: DOER, text: ACT_POUR, saw: 'x' }],
    ['entry saw 稀疏空槽', { actor: DOER, text: ACT_POUR, saw: sparseArray(1) }],
    ['entry saw 含 null', { actor: DOER, text: ACT_POUR, saw: [null] }],
    ['entry saw 含 undefined', { actor: DOER, text: ACT_POUR, saw: [undefined] }],
    ['entry saw 含数组', { actor: DOER, text: ACT_POUR, saw: [[]] }],
    ['entry saw 含字符串', { actor: DOER, text: ACT_POUR, saw: ['x'] }],
    ['entry saw 数组带额外属性', (() => {
      const saw = [anonymousSeen(VIEWER_NAMED, FRAG_HALF)];
      saw.extra = 1;
      return { actor: DOER, text: ACT_POUR, saw };
    })()],
  ];
  for (const [label, bad] of badEntries) {
    assert.equal(parseTrialActions(rawRecord([bad])), undefined, `条目 ${label}：整份拒绝`);
  }

  const badSeens = [
    ['seen=null', null],
    ['seen=数组', []],
    ['seen=字符串', 'x'],
    ['seen 缺 holder', { fragment: FRAG_HALF }],
    ['seen 缺 fragment', { holder: VIEWER_NAMED }],
    ['seen holder 非字符串', { holder: 7, fragment: FRAG_HALF }],
    ['seen fragment 非字符串', { holder: VIEWER_NAMED, fragment: 7 }],
    ['seen holder 空串', { holder: '', fragment: FRAG_HALF }],
    ['seen holder 纯空白', { holder: '   ', fragment: FRAG_HALF }],
    ['seen holder 首空格', { holder: ` ${VIEWER_NAMED}`, fragment: FRAG_HALF }],
    ['seen holder 尾空格', { holder: `${VIEWER_NAMED} `, fragment: FRAG_HALF }],
    ['seen holder 含换行', { holder: '乙\n二', fragment: FRAG_HALF }],
    ['seen holder 含 NUL', { holder: '乙\u0000二', fragment: FRAG_HALF }],
    ['seen holder 含 U+2028', { holder: '乙\u2028二', fragment: FRAG_HALF }],
    ['seen 额外 channel', { holder: VIEWER_NAMED, fragment: FRAG_HALF, channel: 'saw' }],
    ['seen 额外 viewIndex', { holder: VIEWER_NAMED, fragment: FRAG_HALF, viewIndex: 0 }],
    ['seen 额外 sourceId', { holder: VIEWER_NAMED, fragment: FRAG_HALF, sourceId: 'c-1' }],
    ['seen 额外 receipt', { holder: VIEWER_NAMED, fragment: FRAG_HALF, receipt: 'verified' }],
    ['seen 额外 actor', { holder: VIEWER_NAMED, fragment: FRAG_HALF, actor: DOER }],
    ['seen 额外 sawRef', { holder: VIEWER_NAMED, fragment: FRAG_HALF, sawRef: `saw-${'b'.repeat(32)}` }],
    ['seen 符号键', { holder: VIEWER_NAMED, fragment: FRAG_HALF, [Symbol('extra')]: 1 }],
    ['seen 不可枚举额外键', (() => {
      const value = { holder: VIEWER_NAMED, fragment: FRAG_HALF };
      Object.defineProperty(value, 'hidden', { value: 1, enumerable: false });
      return value;
    })()],
  ];
  for (const [label, bad] of badSeens) {
    assert.equal(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [bad])])), undefined, `所见 ${label}：整份拒绝`);
  }

  // 异常读取（坏 getter / 代理）不抛到上层，按整份坏结构处理。
  const hostile = [
    ['顶层 version getter 抛错', { get version() { throw new Error('boom'); }, entries: validEntries() }],
    ['顶层 entries getter 抛错', { version: 1, get entries() { throw new Error('boom'); } }],
    ['条目 actor getter 抛错', { version: 1, entries: [{ get actor() { throw new Error('boom'); }, text: ACT_POUR, saw: [] }] }],
    ['条目 saw getter 抛错', { version: 1, entries: [{ actor: DOER, text: ACT_POUR, get saw() { throw new Error('boom'); } }] }],
    ['所见 holder getter 抛错', { version: 1, entries: [{ actor: DOER, text: ACT_POUR, saw: [{ get holder() { throw new Error('boom'); }, fragment: FRAG_HALF }] }] }],
    ['entries 代理 get 抛错', { version: 1, entries: new Proxy(validEntries(), { get() { throw new Error('boom'); } }) }],
    ['顶层代理 ownKeys 抛错', new Proxy(rawRecord(validEntries()), { ownKeys() { throw new Error('boom'); } })],
  ];
  for (const [label, bad] of hostile) {
    let parsedResult;
    assert.doesNotThrow(() => { parsedResult = parseTrialActions(bad); }, `${label}：解析不抛异常`);
    assert.equal(parsedResult, undefined, `${label}：按坏结构整份拒绝`);
    let projected;
    assert.doesNotThrow(() => { projected = projectTrialActions(bad, DOER); }, `${label}：投影不抛异常`);
    assert.deepEqual(projected, emptyProjection(), `${label}：投影为空且不返回部分行`);
  }
});

/* ------------------------------------------------------------------ */
/* C-07 超限与边界：1..8 项、合计 0..8 所见、80/600 个 JS 单元        */
/* ------------------------------------------------------------------ */

test('C-07 超限与边界：1..8 项、合计 0..8 所见、姓名 80、动作与片段 600 个 JS 单元', () => {
  const longName80 = '名'.repeat(80);
  const longName81 = '名'.repeat(81);
  assert.equal(longName80.length, 80);
  assert.equal(longName81.length, 81);

  // 姓名长度按 JS 单元计：80 可、81 拒；含代理对也按 2 个单元计。
  assert.ok(parseTrialActions(rawRecord([entry(longName80, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)])])),
    'actor 80 单元可');
  assert.equal(parseTrialActions(rawRecord([entry(longName81, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)])])),
    undefined, 'actor 81 单元拒');
  assert.ok(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(longName80, FRAG_HALF)])])),
    'holder 80 单元可');
  assert.equal(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(longName81, FRAG_HALF)])])),
    undefined, 'holder 81 单元拒');

  const emojiName80 = '甲'.repeat(78) + '😀'; // 78 + 2 = 80 单元
  const emojiName81 = '甲'.repeat(79) + '😀'; // 79 + 2 = 81 单元
  assert.equal(emojiName80.length, 80);
  assert.equal(emojiName81.length, 81);
  assert.ok(parseTrialActions(rawRecord([entry(emojiName80, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)])])),
    '含代理对的 actor 80 单元可');
  assert.equal(parseTrialActions(rawRecord([entry(emojiName81, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)])])),
    undefined, '含代理对的 actor 81 单元拒');
  assert.ok(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(emojiName80, FRAG_HALF)])])),
    '含代理对的 holder 80 单元可');
  assert.equal(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(emojiName81, FRAG_HALF)])])),
    undefined, '含代理对的 holder 81 单元拒');

  const innerSpaceName = `${'名'.repeat(40)} ${'名'.repeat(39)}`;
  assert.equal(innerSpaceName.length, 80);
  assert.ok(parseTrialActions(rawRecord([entry(innerSpaceName, ACT_POUR, [])])),
    '内部空格不折叠，80 单元姓名可');

  // 动作与片段最长 600 个 JS 单元；600 可、601 拒。
  const action600 = '动'.repeat(600);
  const action601 = '动'.repeat(601);
  const frag600 = '动'.repeat(600);
  const frag601 = '动'.repeat(601);
  assert.equal(action600.length, 600);
  assert.equal(action601.length, 601);
  assert.ok(parseTrialActions(rawRecord([entry(DOER, action600, [anonymousSeen(VIEWER_NAMED, frag600)])])),
    '动作与片段 600 单元可（片段等于全文）');
  assert.equal(parseTrialActions(rawRecord([entry(DOER, action601, [anonymousSeen(VIEWER_NAMED, frag600)])])),
    undefined, '动作 601 单元拒（片段 600 仍是其连续子串）');
  assert.equal(parseTrialActions(rawRecord([entry(DOER, action600, [anonymousSeen(VIEWER_NAMED, frag601)])])),
    undefined, '片段 601 单元拒');
  const emojiAction600 = `${'动'.repeat(598)}😀`; // 598 + 2 = 600 单元
  const emojiAction601 = `${'动'.repeat(599)}😀`; // 599 + 2 = 601 单元
  assert.equal(emojiAction600.length, 600);
  assert.equal(emojiAction601.length, 601);
  assert.ok(parseTrialActions(rawRecord([entry(DOER, emojiAction600, [anonymousSeen(VIEWER_NAMED, emojiAction600)])])),
    '含代理对的动作 600 单元可');
  assert.equal(parseTrialActions(rawRecord([entry(DOER, emojiAction601, [anonymousSeen(VIEWER_NAMED, '动'.repeat(599))])])),
    undefined, '含代理对的动作 601 单元拒（片段 599 合法）');

  // 动作或片段为空/纯空白/非字符串：拒绝。
  for (const [label, value] of [['空串', ''], ['纯空白', '   '], ['换行', '\n'], ['制表', '\t']]) {
    assert.equal(parseTrialActions(rawRecord([entry(DOER, value, [])])), undefined, `动作${label}拒`);
    assert.equal(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_NAMED, value)])])),
      undefined, `片段${label}拒`);
  }
  for (const bad of [null, 7, true, {}, []]) {
    assert.equal(parseTrialActions(rawRecord([entry(DOER, bad, [])])), undefined, '动作非字符串拒');
    assert.equal(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_NAMED, bad)])])),
      undefined, '片段非字符串拒');
  }

  // entries 1..8 项。
  const oneEntry = parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [])]));
  assert.ok(oneEntry, '1 项、0 所见可');
  assert.deepEqual(projectTrialActions(oneEntry, DOER), { did: [{ text: ACT_POUR }], saw: [] },
    '只有本人动作、无所见是合法记录');
  const eightEntries = rawRecord(Array.from({ length: 8 }, (_, index) => entry(`演-${index + 1}`, `动作-${index + 1}`, [])));
  assert.ok(parseTrialActions(eightEntries), '8 项、0 所见可');
  const nineEntries = rawRecord(Array.from({ length: 9 }, (_, index) => entry(`演-${index + 1}`, `动作-${index + 1}`, [])));
  assert.equal(parseTrialActions(nineEntries), undefined, '9 项拒');
  assert.equal(parseTrialActions(rawRecord([])), undefined, '0 项拒');

  // 合计 0..8 个所见；单动作至多 8 个，跨条目合计至多 8 个。
  const holders8 = Array.from({ length: 8 }, (_, index) => `观-${index + 1}`);
  const eightSaw = parseTrialActions(rawRecord([entry(DOER, ACT_POUR, holders8.map(holder => anonymousSeen(holder, FRAG_HALF))) ]));
  assert.ok(eightSaw, '单个动作 8 个不同 holder 可');
  assert.deepEqual(projectTrialActions(eightSaw, '观-8').saw, [{ fragment: FRAG_HALF }],
    '第 8 个旁观者拿到自己的半段，不补来源');
  assert.equal(parseTrialActions(rawRecord([entry(DOER, ACT_POUR, [...holders8, '观-9'].map(holder => anonymousSeen(holder, FRAG_HALF)))])),
    undefined, '单个动作 9 个所见拒');
  const spread8 = rawRecord([
    entry(DOER, ACT_POUR, ['观-1', '观-2', '观-3', '观-4'].map(holder => anonymousSeen(holder, FRAG_HALF))),
    entry(OTHER_DOER, ACT_THIRD, ['观-5', '观-6', '观-7', '观-8'].map(holder => anonymousSeen(holder, FRAG_THIRD))),
  ]);
  assert.ok(parseTrialActions(spread8), '跨条目合计 8 个所见可');
  const spread9 = rawRecord([
    entry(DOER, ACT_POUR, ['观-1', '观-2', '观-3', '观-4'].map(holder => anonymousSeen(holder, FRAG_HALF))),
    entry(OTHER_DOER, ACT_THIRD, ['观-5', '观-6', '观-7', '观-8', '观-9'].map(holder => anonymousSeen(holder, FRAG_THIRD))),
  ]);
  assert.equal(parseTrialActions(spread9), undefined, '跨条目合计 9 个所见拒');
  const eightByOne = rawRecord(Array.from({ length: 8 }, (_, index) => entry(
    `演-${index + 1}`,
    `动作-${index + 1}`,
    [anonymousSeen(`观-${index + 1}`, `动作-${index + 1}`)],
  )));
  assert.ok(parseTrialActions(eightByOne), '8 项各 1 所见、合计 8 可');
});

/* ------------------------------------------------------------------ */
/* C-08 版本变而内容相同：校验串按固定公式含版本号，无时钟或卡号      */
/* ------------------------------------------------------------------ */

test('C-08 版本变而内容相同：校验串按固定公式含版本号，匿名以 null、顺序原样、无时钟或卡号', () => {
  const raw = rawRecord([
    entry(DOER, ACT_POUR, [
      namedSeen(VIEWER_NAMED, FRAG_HALF, DOER),
      anonymousSeen(VIEWER_ANON, FRAG_MID),
    ]),
    entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
  ]);
  const record = parseTrialActions(raw);
  assert.ok(record);
  const recordBefore = json(record);
  const V1 = '版本-001';
  const V2 = '版本-002';

  const entriesPart = [
    [DOER, ACT_POUR, [
      [VIEWER_NAMED, FRAG_HALF, DOER],
      [VIEWER_ANON, FRAG_MID, null],
    ]],
    [OTHER_DOER, ACT_SECOND, [
      [DOER, FRAG_SECOND, null],
    ]],
  ];
  const expected1 = JSON.stringify(['stage-trial-actions-v1', V1, entriesPart]);
  const expected2 = JSON.stringify(['stage-trial-actions-v1', V2, entriesPart]);

  assert.equal(trialActionsSha256Payload(V1, record), expected1, '与契约固定公式逐字一致');
  assert.equal(trialActionsSha256Payload(V1, record), expected1, '同输入重复调用稳定，不读时钟');
  assert.equal(trialActionsSha256Payload(V2, record), expected2, '版本变而内容相同 → 校验串不同');
  assert.notEqual(expected1, expected2);
  assert.equal(JSON.parse(expected1)[1], V1, '版本号位于固定槽位');
  assert.equal(JSON.parse(expected2)[1], V2);
  assert.deepEqual(JSON.parse(expected1)[2], JSON.parse(expected2)[2], '除版本号外内容一致');
  assert.equal(json(record), recordBefore, '构造校验串不改写记录');

  // 同版本但内容变化（顺序、匿名、片段、动作全文）也不共用同一校验串。
  const variants = [
    ['交换两条目顺序', rawRecord([
      entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
      entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER), anonymousSeen(VIEWER_ANON, FRAG_MID)]),
    ])],
    ['交换同动作所见顺序', rawRecord([
      entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_ANON, FRAG_MID), namedSeen(VIEWER_NAMED, FRAG_HALF, DOER)]),
      entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
    ])],
    ['匿名改成具名', rawRecord([
      entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER), namedSeen(VIEWER_ANON, FRAG_MID, DOER)]),
      entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
    ])],
    ['改片段', rawRecord([
      entry(DOER, ACT_POUR, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER), anonymousSeen(VIEWER_ANON, ACT_POUR)]),
      entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
    ])],
    ['改动作全文', rawRecord([
      entry(DOER, `${ACT_POUR}。`, [namedSeen(VIEWER_NAMED, FRAG_HALF, DOER), anonymousSeen(VIEWER_ANON, FRAG_MID)]),
      entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
    ])],
  ];
  for (const [label, variantRaw] of variants) {
    const variant = parseTrialActions(variantRaw);
    assert.ok(variant, label);
    assert.notEqual(trialActionsSha256Payload(V1, variant), expected1, `${label}：同版本不同内容校验串不同`);
  }

  // 版本号作为 JSON 字符串进入固定槽位，不靠拼串，特殊字符照常转义。
  const quotedVersion = '版"本\\1\n';
  const quotedExpected = JSON.stringify(['stage-trial-actions-v1', quotedVersion, entriesPart]);
  assert.equal(trialActionsSha256Payload(quotedVersion, record), quotedExpected, '版本号按 JSON 字符串转义');
  assert.equal(JSON.parse(trialActionsSha256Payload(quotedVersion, record))[1], quotedVersion);
  assert.equal(json(record), recordBefore, '多次构造校验串后记录仍原样');
});

/* ------------------------------------------------------------------ */
/* C-09 键次序不变义：对象键序不同不影响解析、投影与校验串            */
/* ------------------------------------------------------------------ */

test('C-09 键次序不变义：对象键序不同不影响解析、投影与校验串', () => {
  const buildA = () => ({
    version: 1,
    entries: [
      {
        actor: DOER,
        text: ACT_POUR,
        saw: [
          { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: DOER },
          { holder: VIEWER_ANON, fragment: FRAG_MID },
        ],
      },
      {
        actor: OTHER_DOER,
        text: ACT_SECOND,
        saw: [
          { holder: DOER, fragment: FRAG_SECOND },
          { holder: OTHER_VIEWER, fragment: ACT_SECOND, recognizedFrom: OTHER_DOER },
        ],
      },
    ],
  });
  const buildB = () => ({
    entries: [
      {
        saw: [
          { recognizedFrom: DOER, fragment: FRAG_HALF, holder: VIEWER_NAMED },
          { fragment: FRAG_MID, holder: VIEWER_ANON },
        ],
        text: ACT_POUR,
        actor: DOER,
      },
      {
        saw: [
          { fragment: FRAG_SECOND, holder: DOER },
          { holder: OTHER_VIEWER, recognizedFrom: OTHER_DOER, fragment: ACT_SECOND },
        ],
        actor: OTHER_DOER,
        text: ACT_SECOND,
      },
    ],
    version: 1,
  });

  const a = parseTrialActions(buildA());
  const b = parseTrialActions(buildB());
  assert.ok(a, '正序键对象可还原');
  assert.ok(b, '乱序键对象可还原');
  assert.deepEqual(a, b, '键次序不同得到同一语义记录');
  assert.equal(json(a), json(b), '输出键序已规范化，序列化一致');
  assert.deepEqual(Object.keys(a), ['version', 'entries']);
  assert.deepEqual(Object.keys(a.entries[0]), ['actor', 'text', 'saw']);
  assert.deepEqual(Object.keys(a.entries[0].saw[0]), ['holder', 'fragment', 'recognizedFrom']);
  assert.deepEqual(Object.keys(a.entries[0].saw[1]), ['holder', 'fragment']);

  const payloadA = trialActionsSha256Payload('版本-009', a);
  const payloadB = trialActionsSha256Payload('版本-009', b);
  assert.equal(payloadA, payloadB, '键序不进入校验串');
  assert.equal(payloadA, JSON.stringify(['stage-trial-actions-v1', '版本-009', [
    [DOER, ACT_POUR, [
      [VIEWER_NAMED, FRAG_HALF, DOER],
      [VIEWER_ANON, FRAG_MID, null],
    ]],
    [OTHER_DOER, ACT_SECOND, [
      [DOER, FRAG_SECOND, null],
      [OTHER_VIEWER, ACT_SECOND, OTHER_DOER],
    ]],
  ]]));

  const expectedProjections = {
    [DOER]: { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_SECOND }] },
    [VIEWER_NAMED]: { did: [], saw: [{ fragment: FRAG_HALF, recognizedFrom: DOER }] },
    [VIEWER_ANON]: { did: [], saw: [{ fragment: FRAG_MID }] },
    [OTHER_DOER]: { did: [{ text: ACT_SECOND }], saw: [] },
    [OTHER_VIEWER]: { did: [], saw: [{ fragment: ACT_SECOND, recognizedFrom: OTHER_DOER }] },
    [ABSENT]: { did: [], saw: [] },
  };
  for (const [actor, expected] of Object.entries(expectedProjections)) {
    assert.deepEqual(projectTrialActions(a, actor), expected, `${actor}：键序不同不影响投影`);
    assert.deepEqual(projectTrialActions(b, actor), expected, `${actor}：乱序输入投影一致`);
  }
  const anonymous = projectTrialActions(a, VIEWER_ANON);
  assert.equal(Object.hasOwn(anonymous.saw[0], 'recognizedFrom'), false, '匿名所见键序规范化后仍缺字段');
});

/* ------------------------------------------------------------------ */
/* C-10 冻结及交叉读取互不污染：深复制、输出互不共享、无缓存          */
/* ------------------------------------------------------------------ */

test('C-10 冻结及交叉读取互不污染：深复制、输出互不共享、无缓存', () => {
  const raw = rawRecord([
    entry(DOER, ACT_POUR, [
      namedSeen(VIEWER_NAMED, FRAG_HALF, DOER),
      anonymousSeen(VIEWER_ANON, FRAG_HALF),
    ]),
    entry(OTHER_DOER, ACT_SECOND, [anonymousSeen(DOER, FRAG_SECOND)]),
  ]);
  const expected = {
    version: 1,
    entries: [
      {
        actor: DOER,
        text: ACT_POUR,
        saw: [
          { holder: VIEWER_NAMED, fragment: FRAG_HALF, recognizedFrom: DOER },
          { holder: VIEWER_ANON, fragment: FRAG_HALF },
        ],
      },
      {
        actor: OTHER_DOER,
        text: ACT_SECOND,
        saw: [{ holder: DOER, fragment: FRAG_SECOND }],
      },
    ],
  };
  const rawBefore = json(raw);
  const frozenRaw = deepFreeze(raw);
  assert.equal(Object.isFrozen(frozenRaw), true);
  assert.equal(Object.isFrozen(frozenRaw.entries[0].saw[0]), true);

  const first = parseTrialActions(frozenRaw);
  const second = parseTrialActions(frozenRaw);
  assert.ok(first && second, '深度冻结的输入仍可解析');
  assert.deepEqual(first, expected);
  assert.deepEqual(second, expected);
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first.entries, second.entries);
  assert.notStrictEqual(first.entries[0], second.entries[0]);
  assert.notStrictEqual(first.entries[0].saw, second.entries[0].saw);
  assert.notStrictEqual(first.entries[0].saw[0], second.entries[0].saw[0]);
  assert.notStrictEqual(first.entries[0].saw[0], frozenRaw.entries[0].saw[0], '输出不与输入共享所见对象');
  assert.notStrictEqual(first.entries[0].saw, frozenRaw.entries[0].saw, '输出不与输入共享所见数组');
  assert.equal(Object.isFrozen(first.entries), false, '返回的是可独立修改的新副本');
  assert.equal(json(frozenRaw), rawBefore, '冻结输入未被改写');

  // 改一次解析结果：不影响冻结输入、不影响第二次解析，也不影响新的解析。
  first.entries[0].actor = '被改动的人';
  first.entries[0].text = '被改动的动作';
  first.entries[0].saw[0].holder = '被改动的旁观者';
  first.entries[0].saw[0].fragment = '被改动的片段';
  first.entries[0].saw[0].recognizedFrom = '被改动的来源';
  first.entries[0].saw.push({ holder: '新来的', fragment: '新片段' });
  first.entries.push({ actor: '新来的', text: '新动作', saw: [] });
  assert.equal(json(frozenRaw), rawBefore, '改动返回副本不回写冻结输入');
  assert.deepEqual(second, expected, '两次解析结果互不共享');
  assert.deepEqual(parseTrialActions(frozenRaw), expected, '再次解析仍是原记录');

  // 冻结的已解析记录：投影与校验串可读、不改写；输出之间互不共享。
  const record = parseTrialActions(raw);
  assert.ok(record);
  const frozenRecord = deepFreeze(record);
  const recordBefore = json(frozenRecord);
  const doer = projectTrialActions(frozenRecord, DOER);
  const viewerNamed = projectTrialActions(frozenRecord, VIEWER_NAMED);
  const viewerAnon = projectTrialActions(frozenRecord, VIEWER_ANON);
  assert.deepEqual(doer, { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_SECOND }] },
    '甲：自己动作全文，另见乙的半段（匿名）');
  assert.deepEqual(viewerNamed, { did: [], saw: [{ fragment: FRAG_HALF, recognizedFrom: DOER }] });
  assert.deepEqual(viewerAnon, { did: [], saw: [{ fragment: FRAG_HALF }] });
  assert.equal(json(frozenRecord), recordBefore, '投影不改写冻结记录');

  const again = projectTrialActions(frozenRecord, DOER);
  assert.deepEqual(again, doer);
  assert.notStrictEqual(again, doer);
  assert.notStrictEqual(again.did, doer.did);
  assert.notStrictEqual(again.did[0], doer.did[0]);
  assert.notStrictEqual(again.saw, doer.saw);
  assert.notStrictEqual(again.saw[0], doer.saw[0]);

  doer.did[0].text = '篡改';
  doer.did.push({ text: '追加' });
  doer.saw[0].fragment = '篡改';
  doer.saw.push({ fragment: '追加' });
  assert.deepEqual(again, { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_SECOND }] },
    '交叉读取不复用缓存对象');
  assert.deepEqual(projectTrialActions(frozenRecord, DOER), { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_SECOND }] },
    '改动上一次投影结果不影响下一次调用');
  assert.deepEqual(projectTrialActions(frozenRecord, VIEWER_NAMED),
    { did: [], saw: [{ fragment: FRAG_HALF, recognizedFrom: DOER }] }, '另一人的投影不串味');
  assert.deepEqual(projectTrialActions(frozenRecord, VIEWER_ANON), { did: [], saw: [{ fragment: FRAG_HALF }] });
  assert.equal(json(frozenRecord), recordBefore, '改动投影结果不回写冻结记录');

  // 校验串对冻结记录只读、稳定；换一份记录交替读取也不互相污染。
  const payload1 = trialActionsSha256Payload('版本-010', frozenRecord);
  const payload2 = trialActionsSha256Payload('版本-010', frozenRecord);
  assert.equal(payload1, payload2);
  assert.equal(json(frozenRecord), recordBefore, '构造校验串不改写冻结记录');
  const otherRecord = parseTrialActions(rawRecord([entry(VIEWER_NAMED, ACT_THIRD, [anonymousSeen(DOER, FRAG_THIRD)])]));
  assert.ok(otherRecord);
  const otherBefore = json(otherRecord);
  assert.deepEqual(projectTrialActions(otherRecord, VIEWER_NAMED), { did: [{ text: ACT_THIRD }], saw: [] });
  assert.deepEqual(projectTrialActions(frozenRecord, DOER), { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_SECOND }] },
    '交替读取另一份记录不污染原记录');
  assert.equal(json(otherRecord), otherBefore);
});

/* ------------------------------------------------------------------ */
/* C-11 精确姓名与未知人：不 trim、不忽略大小写、不按前缀或同字猜     */
/* ------------------------------------------------------------------ */

test('C-11 精确姓名与未知人：只按本人精确名展开，不 trim、不忽略大小写、不按前缀或同字猜', () => {
  const raw = rawRecord([
    entry(DOER, ACT_POUR, [anonymousSeen(VIEWER_NAMED, FRAG_HALF)]),
    entry(`${DOER}长`, ACT_THIRD, [anonymousSeen(VIEWER_NAMED, FRAG_THIRD)]),
    entry(`${VIEWER_NAMED}长`, ACT_SECOND, [namedSeen(DOER, FRAG_SECOND, `${VIEWER_NAMED}长`)]),
  ]);
  const parsed = parseTrialActions(raw);
  assert.ok(parsed, '名称互为前缀的合成人物可以共存');

  // 名字互为前缀、同字不同人：各自只拿自己的 did / saw。
  assert.deepEqual(projectTrialActions(parsed, DOER), {
    did: [{ text: ACT_POUR }],
    saw: [{ fragment: FRAG_SECOND, recognizedFrom: `${VIEWER_NAMED}长` }],
  }, '甲一只拿自己的一个动作和看见乙二长的具名半段；不拿甲一长的动作，也不把来源写成乙二');
  assert.deepEqual(projectTrialActions(parsed, `${DOER}长`), {
    did: [{ text: ACT_THIRD }],
    saw: [],
  }, '甲一长只拿自己的动作，不因前缀相同沾甲一的');
  assert.deepEqual(projectTrialActions(parsed, VIEWER_NAMED), {
    did: [],
    saw: [{ fragment: FRAG_HALF }, { fragment: FRAG_THIRD }],
  }, '乙二只拿看见甲一/甲一长的匿名片段；不拿乙二长做的动作及所见');
  assert.deepEqual(projectTrialActions(parsed, `${VIEWER_NAMED}长`), {
    did: [{ text: ACT_SECOND }],
    saw: [],
  }, '乙二长只拿自己做的动作；不算乙二');

  // 未知人、带空白、大小写不同、前缀/子串/整段动作文字：都不猜。
  for (const actor of [ABSENT, '甲', '乙', '甲一甲', '甲一长二', `${DOER} `, ` ${DOER}`, `${DOER}\n`, '甲一甲一', 'JIAYI']) {
    assert.deepEqual(projectTrialActions(parsed, actor), emptyProjection(), `${JSON.stringify(actor)} 不得模糊匹配`);
  }

  // 大小写精确：Alpha 与 alpha 是不同精确姓名。
  const ascii = parseTrialActions(rawRecord([entry('Alpha', ACT_POUR, [anonymousSeen('alpha', FRAG_HALF)])]));
  assert.ok(ascii);
  assert.deepEqual(projectTrialActions(ascii, 'Alpha'), { did: [{ text: ACT_POUR }], saw: [] });
  assert.deepEqual(projectTrialActions(ascii, 'alpha'), { did: [], saw: [{ fragment: FRAG_HALF }] });
  for (const actor of ['ALPHA', 'Alphaa', 'Alph', 'Alpha ', ' Alpha']) {
    assert.deepEqual(projectTrialActions(ascii, actor), emptyProjection(), `${JSON.stringify(actor)} 不得模糊匹配`);
  }

  // 运行时传入非字符串或空串：返回空投影，不抛异常、不 trim 后猜测。
  for (const actor of [undefined, null, 42, 0, true, false, '', '   ', {}, [], Symbol('甲一')]) {
    let result;
    assert.doesNotThrow(() => { result = projectTrialActions(parsed, actor); });
    assert.deepEqual(result, emptyProjection(), '非法 actor 得空投影');
  }
});
