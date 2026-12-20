/**
 * 全线 04B · D 线：已选稿的选择与后果（domain 级，直接调公开纯导出，不经过公开工具入口）。
 *
 * 覆盖验收 D1/D2/D3 的后果侧：
 *  - quote 必须在宿主当前 selected 原文逐字命中；未选稿、演员回包、读者解读不能被引用；
 *  - holder 身份（people ∪ {bookProtagonist}）、明示类别 status↔kind、revision=sha256(text)；
 *  - effective / plan / judgment 分流；judgment 不进 changes、plan 不算已做；
 *  - 同一后果在不同选版下结果翻转（甲版后果引用到乙版被拒）；
 *  - claims：同名同时点异值→conflict 不默选；同 key 较早时点→olderClaims；不同 key 各自取最新；
 *  - 输出 life 只带 entry-scene 认可字段，且可直接通过 validateEntryBrief 严格校验。
 *
 * 全部人名、地点、材料都是本文件自造的合成短句（药铺小样，与任务包合成输入/异题黑盒都无关）。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { deriveFull04bConsequences as deriveWithHash, validateFull04bClaimSet } from '../dist/application/full04b-d-consequences.js';
import { validateEntryBrief } from '../dist/domain/entry-scene.js';

/* -------------------------------------------------------------------------- */
/* 合成小样                                                                    */
/* -------------------------------------------------------------------------- */

const CH_A = [
  '第二章 留柜',
  '',
  '苏青把窗下两屉陈皮挪到里间，又把一包川贝放回柜上。柯掌柜拨着算盘说，明早再盘一次库。阿棠在后院听见这话，没作声。',
  '',
].join('\n');

const CH_B = [
  '第二章 留窗',
  '',
  '苏青把两屉陈皮留在窗下，自己去了码头。柯掌柜拨着算盘说，明早再盘一次库。',
  '',
].join('\n');

const MATERIAL = [
  '# 药铺旧录（离线合成，不是作品）',
  '',
  '柯掌柜去年腊月说过，里间的川贝只许苏青一个人取。',
  '',
  '阿棠的娘托人捎话，月底前想接她回去。',
  '',
].join('\n');

const Q_MOVE = '苏青把窗下两屉陈皮挪到里间';
const Q_BAY = '又把一包川贝放回柜上';
const Q_PAN = '明早再盘一次库';
const Q_HEAR = '阿棠在后院听见这话，没作声';
const Q_BAY_RULE = '里间的川贝只许苏青一个人取';
const Q_HOME = '月底前想接她回去';
const Q_MOVE_B = '苏青把两屉陈皮留在窗下';

const PEOPLE = ['苏青', '柯掌柜', '阿棠'];
const PROTAGONIST = '苏青';
const DAY = 12;

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const deriveFull04bConsequences = input => deriveWithHash(input, sha);

function snapshot(text, overrides = {}) {
  return {
    order: 2,
    title: text.split('\n')[0],
    text,
    revision: sha(text),
    generation: 4,
    ...overrides,
  };
}

/** 正例后果集：五次 effective（含 obligation）、一次 plan、三次 judgment（feeling/saying/unknown）。 */
function baseConsequences() {
  return [
    {
      id: 'c1', holder: '苏青', kind: 'history', status: 'effective',
      text: '苏青把窗下的两屉陈皮挪进了里间。', quote: Q_MOVE,
    },
    {
      id: 'c2', holder: '苏青', kind: 'doing', status: 'effective',
      text: '一包川贝已经放回柜上。', quote: Q_BAY,
    },
    {
      id: 'c3', holder: '柯掌柜', kind: 'plan', status: 'plan',
      text: '柯掌柜打算明早再盘一次库。', quote: Q_PAN,
    },
    {
      id: 'c4', holder: '阿棠', kind: 'feeling', status: 'judgment',
      text: '阿棠听见这话，没有作声。', quote: Q_HEAR,
    },
    {
      id: 'c5', holder: '苏青', kind: 'obligation', status: 'effective', source: 'material',
      text: '柯掌柜许过：里间的川贝只让苏青取。', quote: Q_BAY_RULE,
      debtKind: 'promise', role: 'promisee', counterparty: '柯掌柜', obligationStatus: 'open',
    },
    {
      id: 'c6', holder: '阿棠', kind: 'saying', status: 'judgment',
      text: '阿棠听见柯掌柜说，明早还要再盘一次库。', quote: Q_PAN,
      heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: false, belief: 'unknown',
    },
    {
      id: 'c7', holder: '柯掌柜', kind: 'unknown', status: 'judgment',
      text: '柯掌柜并不知道陈皮已经被挪进里间。', quote: '柯掌柜拨着算盘说',
    },
  ];
}

function deriveInput(overrides = {}) {
  return {
    selected: snapshot(CH_A),
    materialText: MATERIAL,
    consequences: baseConsequences(),
    claims: [],
    day: DAY,
    people: PEOPLE,
    bookProtagonist: PROTAGONIST,
    ...overrides,
  };
}

function withoutKey(object, key) {
  const copy = { ...object };
  delete copy[key];
  return copy;
}

/** 递归冻结：调用不得改入参，冻结后仍须正常返回。 */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const SAFE_CODES = new Set(['invalid', 'limit', 'conflict', 'scope', 'missing', 'stale', 'blocked', 'declined', 'unavailable']);

function expectRejected(result, code, forbidden = []) {
  assert.equal(result.ok, false, `应拒绝：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `错误码应为 ${code}：${JSON.stringify(result)}`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, '拒绝应有可公开的中文短说明');
  assert.ok(SAFE_CODES.has(result.code));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], '失败结果只回 ok/code/message');
  for (const token of forbidden) {
    assert.equal(result.message.includes(token), false, `错误 message 不得回显输入：${JSON.stringify(token)}`);
    assert.equal(JSON.stringify(result).includes(token), false, `失败结果不得回显输入：${JSON.stringify(token)}`);
  }
  return result;
}

/** entry-scene 允许出现在 life 条目里的字段（按 kind；不含 holder/at 这两个传输键）。 */
const LIFE_KEYS = {
  history: ['holder', 'at', 'kind', 'text', 'basis', 'quote'],
  feeling: ['holder', 'at', 'kind', 'text', 'basis', 'quote'],
  plan: ['holder', 'at', 'kind', 'text', 'basis', 'quote'],
  doing: ['holder', 'at', 'kind', 'text', 'basis', 'quote'],
  saying: ['holder', 'at', 'kind', 'text', 'basis', 'quote', 'heard', 'origin', 'sourceKnown', 'meaningKnown', 'belief'],
  obligation: ['holder', 'at', 'kind', 'text', 'basis', 'quote', 'debtKind', 'role', 'counterparty', 'status'],
  unknown: ['holder', 'at', 'kind', 'text', 'basis'],
};

/** B 线会做的：去掉 holder/at，分到各人的 life 台账。 */
function stripTransport(item) {
  const { holder, at, ...rest } = item;
  return rest;
}

/* -------------------------------------------------------------------------- */
/* D1 正例：分流 + life 形状                                                   */
/* -------------------------------------------------------------------------- */

test('D1 正例：effective/plan/judgment 分流；life 只含 entry-scene 合法字段，可直接过 validateEntryBrief', () => {
  const input = deriveInput();
  const before = JSON.stringify(input);
  const frozen = deepFreeze(input);
  const result = deriveFull04bConsequences(frozen);
  assert.equal(result.ok, true, JSON.stringify(result));
  const view = result.value;

  // 宿主已选快照回执：不含正文。
  assert.deepEqual(view.selected, {
    order: 2,
    title: '第二章 留柜',
    revision: sha(CH_A),
    generation: 4,
  });
  assert.equal('text' in view.selected, false, 'selected 回执不重复正文');

  // 分流：changes 只含 effective，plans 只含 plan，judgments 只含 judgment。
  assert.deepEqual(view.changes.map(item => item.id), ['c1', 'c2', 'c5']);
  assert.deepEqual(view.plans.map(item => item.id), ['c3']);
  assert.deepEqual(view.judgments.map(item => item.id), ['c4', 'c6', 'c7']);
  assert.deepEqual(view.changes.map(item => item.kind), ['history', 'doing', 'obligation']);
  assert.deepEqual(view.plans.map(item => item.text), ['柯掌柜打算明早再盘一次库。']);
  assert.deepEqual(view.judgments.map(item => item.text), [
    '阿棠听见这话，没有作声。',
    '阿棠听见柯掌柜说，明早还要再盘一次库。',
    '柯掌柜并不知道陈皮已经被挪进里间。',
  ]);
  assert.equal(view.changes.some(item => item.kind === 'plan' || item.kind === 'feeling'
    || item.kind === 'saying' || item.kind === 'unknown'), false, 'plan/judgment 不得混入 changes');
  assert.equal(view.changes.some(item => item.id === 'c3' || item.id === 'c4' || item.id === 'c6' || item.id === 'c7'), false);
  assert.equal(view.plans.some(item => item.id === 'c1' || item.id === 'c2' || item.id === 'c5'), false);
  assert.equal(view.judgments.some(item => item.id === 'c1' || item.id === 'c2' || item.id === 'c3' || item.id === 'c5'), false);

  // changes 项带 kind，plans/judgments 不带。
  for (const item of view.changes) assert.deepEqual(Object.keys(item).sort(), ['holder', 'id', 'kind', 'quote', 'text']);
  for (const item of [...view.plans, ...view.judgments]) {
    assert.deepEqual(Object.keys(item).sort(), ['holder', 'id', 'quote', 'text']);
  }

  // life 与输入逐条对应：at=day，只带 entry-scene 认可字段。
  assert.equal(view.life.length, 7);
  assert.deepEqual(view.life.map(item => item.holder), ['苏青', '苏青', '柯掌柜', '阿棠', '苏青', '阿棠', '柯掌柜']);
  assert.deepEqual(view.life.map(item => item.kind), ['history', 'doing', 'plan', 'feeling', 'obligation', 'saying', 'unknown']);
  for (const item of view.life) {
    assert.equal(item.at, DAY, 'life 条目的 at 必须等于输入 day');
    const allowed = LIFE_KEYS[item.kind];
    assert.ok(allowed !== undefined, `未知 kind：${item.kind}`);
    for (const key of Object.keys(item)) {
      assert.ok(allowed.includes(key), `life(${item.kind}) 出现 entry-scene 不认可的字段：${key}`);
    }
    assert.equal('id' in item, false, 'life 不带后果 id');
    assert.equal('status' in item && item.kind !== 'obligation', false, '非 obligation 的 life 不得带 status');
  }
  for (const item of view.life) {
    if (item.kind === 'unknown') {
      assert.equal(item.basis, 'unknown');
      assert.equal('quote' in item, false, 'entry-scene 的 unknown 不允许 quote');
    } else {
      assert.equal(item.basis, 'fixed');
      assert.equal(typeof item.quote, 'string');
      assert.ok(item.quote.length > 0);
    }
  }

  // obligation：life 的 status 是 entry-scene 的 obligation status（不是 effective/plan/judgment）。
  const obligation = view.life.find(item => item.kind === 'obligation');
  assert.deepEqual(obligation, {
    holder: '苏青', at: DAY, kind: 'obligation',
    text: '柯掌柜许过：里间的川贝只让苏青取。', basis: 'fixed', quote: Q_BAY_RULE,
    debtKind: 'promise', role: 'promisee', counterparty: '柯掌柜', status: 'open',
  });
  // saying：带全 heard/origin/sourceKnown/meaningKnown/belief；不带 consequence 的 status。
  const saying = view.life.find(item => item.kind === 'saying');
  assert.equal(saying.heard, 'whole');
  assert.equal(saying.origin, 'in-world');
  assert.equal(saying.sourceKnown, true);
  assert.equal(saying.meaningKnown, false);
  assert.equal(saying.belief, 'unknown');
  assert.equal('status' in saying, false);
  // unknown：basis unknown、无 quote。
  assert.deepEqual(view.life[6], {
    holder: '柯掌柜', at: DAY, kind: 'unknown',
    text: '柯掌柜并不知道陈皮已经被挪进里间。', basis: 'unknown',
  });

  // life 原样并入 B 线台账后，必须能通过 entry-scene 的严格校验（不用任何未声明字段）。
  const brief = {
    at: '第 12 日·上午',
    place: '药铺',
    protagonist: PROTAGONIST,
    locked: [],
    reserved: [],
    people: PEOPLE.map(name => ({
      name,
      life: view.life.filter(item => item.holder === name).map(stripTransport),
    })),
  };
  const validated = validateEntryBrief(brief, { allowAbsentProtagonist: true });
  assert.equal(validated.ok, true, validated.ok ? '' : `life 未通过 entry-scene 校验：${validated.code} / ${validated.message}`);
  const buckets = validated.value.people;
  assert.equal(buckets.find(p => p.name === '苏青').life.history.length, 1);
  assert.equal(buckets.find(p => p.name === '苏青').life.doing.length, 1);
  assert.equal(buckets.find(p => p.name === '苏青').life.obligations.length, 1);
  assert.equal(buckets.find(p => p.name === '柯掌柜').life.plans.length, 1);
  assert.equal(buckets.find(p => p.name === '柯掌柜').life.unknowns.length, 1);
  assert.equal(buckets.find(p => p.name === '阿棠').life.feelings.length, 1);
  assert.equal(buckets.find(p => p.name === '阿棠').life.sayings.length, 1);
  for (const person of buckets) {
    for (const item of [...person.life.history, ...person.life.feelings, ...person.life.plans, ...person.life.doing]) {
      assert.equal(item.basis, 'fixed');
    }
  }

  // 不改入参；返回值是新对象。
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(view.life, input.consequences);
  assert.notEqual(view.life[0], input.consequences[0]);
  assert.equal(view.claims.length, 0);
  assert.equal(view.olderClaims.length, 0);
});

/* -------------------------------------------------------------------------- */
/* D1 引文来源：未选稿 / 演员回包 / 读者解读不能成为历史                       */
/* -------------------------------------------------------------------------- */

test('D1 引文：quote 必须逐字命中当前 selected；未选稿、演员回包、读者解读被拒且不回显；换选版结果翻转', () => {
  const ok = deriveFull04bConsequences(deriveInput());
  assert.equal(ok.ok, true, JSON.stringify(ok));

  const rejectedQuotes = [
    { label: '未选候选二稿', quote: Q_MOVE_B, text: '苏青把陈皮留在了窗下。' },
    { label: '演员回包', quote: '苏青说明天就搬完', text: '苏青答应明天搬完。' },
    { label: '读者解读', quote: '苏青已经掌管药铺', text: '苏青已经掌管了药铺。' },
  ];
  for (const item of rejectedQuotes) {
    const result = deriveFull04bConsequences(deriveInput({
      consequences: [{
        id: 'bad', holder: '苏青', kind: 'history', status: 'effective',
        text: item.text, quote: item.quote,
      }],
    }));
    expectRejected(result, 'invalid', [item.quote, item.text, '苏青']);
  }

  // 同一后果：甲版引文在乙版上被拒 → 换选版结果翻转（D1/D2 对照）。
  const consequenceA = {
    id: 'a1', holder: '苏青', kind: 'history', status: 'effective',
    text: '苏青把陈皮挪进里间。', quote: Q_MOVE,
  };
  const consequenceB = {
    id: 'b1', holder: '苏青', kind: 'history', status: 'effective',
    text: '苏青把陈皮留在了窗下。', quote: Q_MOVE_B,
  };
  const onA = deriveFull04bConsequences(deriveInput({ selected: snapshot(CH_A), consequences: [consequenceA] }));
  assert.equal(onA.ok, true, JSON.stringify(onA));
  assert.equal(onA.value.changes[0].quote, Q_MOVE);
  expectRejected(deriveFull04bConsequences(deriveInput({ selected: snapshot(CH_A), consequences: [consequenceB] })), 'invalid', [Q_MOVE_B]);

  const onB = deriveFull04bConsequences(deriveInput({ selected: snapshot(CH_B), consequences: [consequenceB] }));
  assert.equal(onB.ok, true, JSON.stringify(onB));
  assert.equal(onB.value.changes[0].quote, Q_MOVE_B);
  assert.equal(onB.value.selected.revision, sha(CH_B));
  expectRejected(deriveFull04bConsequences(deriveInput({ selected: snapshot(CH_B), consequences: [consequenceA] })), 'invalid', [Q_MOVE]);

  // 改写可以成文（text 是概括），但不能冒领逐字证据（quote 不在原文）。
  const rewrite = deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'rw', holder: '苏青', kind: 'doing', status: 'effective',
      text: '她把陈皮挪走了，柜上只剩一包川贝。', quote: '她把陈皮挪走了',
    }],
  }));
  expectRejected(rewrite, 'invalid', ['她把陈皮挪走了', '她把陈皮挪走了，柜上只剩一包川贝。']);
});

test('D1 引文来源：source=material 只对 materialText 核；缺 materialText、张冠李戴均被拒', () => {
  const materialConsequence = {
    id: 'm1', holder: '苏青', kind: 'history', status: 'effective', source: 'material',
    text: '柯掌柜许过，里间川贝只让苏青取。', quote: Q_BAY_RULE,
  };
  const ok = deriveFull04bConsequences(deriveInput({ consequences: [materialConsequence] }));
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.value.changes[0].quote, Q_BAY_RULE);

  // 不给 materialText：material 来源无从核对 → 拒。
  const noMaterial = withoutKey(deriveInput({ consequences: [materialConsequence] }), 'materialText');
  expectRejected(deriveFull04bConsequences(noMaterial), 'invalid', [Q_BAY_RULE, '柯掌柜许过']);

  // material 原文里没有这句 → 拒（不回显 quote/text）。
  const notInMaterial = deriveFull04bConsequences(deriveInput({
    consequences: [{ ...materialConsequence, quote: Q_HOME.replace('月底前', '下月初'), text: '阿棠的娘要接她回去。' }],
  }));
  expectRejected(notInMaterial, 'invalid', ['下月初想接她回去', '阿棠的娘要接她回去。']);

  // quote 只出现在 selected 里，却标 source=material → 拒。
  const wrongSource = deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'm2', holder: '苏青', kind: 'history', status: 'effective', source: 'material', text: '苏青挪了陈皮。', quote: Q_MOVE }],
  }));
  expectRejected(wrongSource, 'invalid', [Q_MOVE]);

  // quote 只在 materialText 里，source 缺省（=selected）→ 拒，不会去 materialText 兜底。
  const defaultSelected = deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'm3', holder: '苏青', kind: 'history', status: 'effective', text: '柯掌柜许过川贝只给苏青。', quote: Q_BAY_RULE }],
  }));
  expectRejected(defaultSelected, 'invalid', [Q_BAY_RULE]);

  // materialText 是空串：等同没有可核对原文。
  const blankMaterial = deriveFull04bConsequences(deriveInput({
    materialText: '   ', consequences: [materialConsequence],
  }));
  expectRejected(blankMaterial, 'invalid', [Q_BAY_RULE]);
});

/* -------------------------------------------------------------------------- */
/* D2 快照与版本                                                               */
/* -------------------------------------------------------------------------- */

test('D2 selected 快照：revision=sha256(text)、精确 5 键、代次/章序；哈希不符 stale，格式错 invalid', () => {
  // revision 与 text 不符（另一个版本号的哈希）。
  const wrongRevision = deriveInput();
  wrongRevision.selected = { ...wrongRevision.selected, revision: sha(CH_B) };
  expectRejected(deriveFull04bConsequences(wrongRevision), 'stale');

  // 正文被改了一个字，revision 还是旧的 → stale（改稿后旧后果不能沿用）。
  const tampered = deriveInput();
  tampered.selected = { ...tampered.selected, text: `${CH_A}补一句。` };
  expectRejected(deriveFull04bConsequences(tampered), 'stale');

  // revision 不是 sha256:<64hex> → invalid。
  const malformed = deriveInput();
  malformed.selected = { ...malformed.selected, revision: 'sha256:xyz' };
  expectRejected(deriveFull04bConsequences(malformed), 'invalid');

  // 缺 generation → invalid（防止拿旧 start 回包冒充当代次）。
  const { generation: _dropGeneration, ...withoutGeneration } = deriveInput().selected;
  expectRejected(deriveFull04bConsequences(deriveInput({ selected: withoutGeneration })), 'invalid');

  // 多键（例如把 start 整个回包塞进来）→ invalid：selected 只收精确 5 键。
  const extraKeys = { ...deriveInput().selected, nextOrder: 3, chapterTitle: '第二章 留柜', material: null };
  expectRejected(deriveFull04bConsequences(deriveInput({ selected: extraKeys })), 'invalid');

  // 错型字段。
  for (const patch of [
    { order: -1 }, { order: 1.5 }, { order: '2' },
    { generation: -1 }, { generation: 2.5 }, { generation: '4' },
    { title: '   ' }, { text: '' },
  ]) {
    expectRejected(deriveFull04bConsequences(deriveInput({ selected: { ...deriveInput().selected, ...patch } })), 'invalid');
  }

  // 正确快照的不同代次/章序会被原样回报（不串版）。
  const genNine = deriveFull04bConsequences(deriveInput({ selected: snapshot(CH_A, { order: 5, generation: 9, title: '第五章 留柜' }) }));
  assert.equal(genNine.ok, true, JSON.stringify(genNine));
  assert.deepEqual(genNine.value.selected, { order: 5, title: '第五章 留柜', revision: sha(CH_A), generation: 9 });
  // 标题不影响哈希（revision 只对 text 计算）。
  assert.equal(genNine.value.selected.revision, sha(CH_A));
});

test('D2 无前章（selected=null）：不得引用已选稿；只允许 material 来源与 material 主张', () => {
  const first = deriveInput({ selected: null, consequences: [], claims: [] });
  const empty = deriveFull04bConsequences(first);
  assert.equal(empty.ok, true, JSON.stringify(empty));
  assert.equal(empty.value.selected, null);
  assert.deepEqual(empty.value.life, []);
  assert.deepEqual(empty.value.changes, []);
  assert.deepEqual(empty.value.claims, []);
  assert.deepEqual(empty.value.olderClaims, []);

  // source 缺省（=selected）的后果 → 拒。
  const fromSelected = deriveFull04bConsequences(deriveInput({
    selected: null, claims: [],
    consequences: [{ id: 's1', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE }],
  }));
  expectRejected(fromSelected, 'invalid', [Q_MOVE, '苏青']);

  // 显式 source=material 且 materialText 命中 → 允许，life at=day。
  const fromMaterial = deriveFull04bConsequences(deriveInput({
    selected: null, claims: [],
    consequences: [{
      id: 's2', holder: '苏青', kind: 'history', status: 'effective', source: 'material',
      text: '柯掌柜许过，里间川贝只让苏青取。', quote: Q_BAY_RULE,
    }],
  }));
  assert.equal(fromMaterial.ok, true, JSON.stringify(fromMaterial));
  assert.equal(fromMaterial.value.selected, null);
  assert.equal(fromMaterial.value.life.length, 1);
  assert.equal(fromMaterial.value.life[0].at, DAY);

  // 无已选章却声称 origin=selected 的主张 → 拒（即使没给 quote）。
  const selectedClaim = validateFull04bClaimSet([
    { key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'selected' },
  ]);
  assert.equal(selectedClaim.ok, true, '纯集合比较不核来源；derive 才核');
  expectRejected(deriveFull04bConsequences(deriveInput({
    selected: null, consequences: [], claims: [{ key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'selected' }],
  })), 'invalid');

  // material 来源的 claim 可以带 materialText 引文，正常进 claims。
  const materialClaim = deriveFull04bConsequences(deriveInput({
    selected: null, consequences: [],
    claims: [{ key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'material', quote: Q_BAY_RULE }],
  }));
  assert.equal(materialClaim.ok, true, JSON.stringify(materialClaim));
  assert.deepEqual(materialClaim.value.claims, [{ key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'material' }]);
});

/* -------------------------------------------------------------------------- */
/* D1 身份边界：holder ∈ people ∪ {bookProtagonist}                            */
/* -------------------------------------------------------------------------- */

test('D1 身份：holder 只认 people ∪ {bookProtagonist}；主角可不在场；外人 holder 被拒', () => {
  // 主角不在本场 people：新路径允许；holder=主角仍可用。
  const absent = deriveInput({
    people: ['柯掌柜', '阿棠'],
    consequences: [{
      id: 'p1', holder: '苏青', kind: 'history', status: 'effective',
      text: '苏青把陈皮挪进里间。', quote: Q_MOVE,
    }],
  });
  const absentResult = deriveFull04bConsequences(absent);
  assert.equal(absentResult.ok, true, JSON.stringify(absentResult));
  assert.equal(absentResult.value.changes[0].holder, '苏青');
  assert.equal(absentResult.value.life[0].holder, '苏青');

  // 不在 people 也不是主角 → scope。
  const outsider = deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'o1', holder: '王掌柜', kind: 'history', status: 'effective',
      text: '有人搬了陈皮。', quote: Q_MOVE,
    }],
  }));
  expectRejected(outsider, 'scope', ['王掌柜', Q_MOVE, '有人搬了陈皮。']);

  // 长得像主角但不是同一个名字也不行。
  const similarName = deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'o2', holder: '苏青青', kind: 'history', status: 'effective', text: '有人搬了陈皮。', quote: Q_MOVE }],
  }));
  expectRejected(similarName, 'scope', ['苏青青']);

  // holder 错型。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'o3', holder: 7, kind: 'history', status: 'effective', text: '有人搬了陈皮。', quote: Q_MOVE }],
  })), 'invalid');

  // people：空 / 重复 / 超限 / 名字不合规。
  expectRejected(deriveFull04bConsequences(deriveInput({ people: [], consequences: [] })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({ people: ['苏青', '苏青'], consequences: [] })), 'conflict');
  expectRejected(deriveFull04bConsequences(deriveInput({
    people: ['一', '二', '三', '四', '五', '六', '七', '八', '九'], consequences: [],
  })), 'limit');
  expectRejected(deriveFull04bConsequences(deriveInput({ people: [' 苏青'], consequences: [] })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({ bookProtagonist: '  ', consequences: [] })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({ people: '苏青', consequences: [] })), 'invalid');

  // 主角名与 people 之一同名是正常的（在场）；bookProtagonist 名保持原文。
  const inScene = deriveFull04bConsequences(deriveInput({ consequences: [], claims: [] }));
  assert.equal(inScene.ok, true);
});

/* -------------------------------------------------------------------------- */
/* D1 明示类别：status ↔ kind 矩阵                                             */
/* -------------------------------------------------------------------------- */

test('D1 明示类别：effective 只许 history/doing/obligation；plan 只许 plan；judgment 只许 feeling/saying/unknown', () => {
  const mismatches = [
    ['effective', 'feeling'],
    ['effective', 'plan'],
    ['effective', 'saying'],
    ['effective', 'unknown'],
    ['plan', 'history'],
    ['plan', 'doing'],
    ['plan', 'obligation'],
    ['plan', 'feeling'],
    ['plan', 'saying'],
    ['plan', 'unknown'],
    ['judgment', 'history'],
    ['judgment', 'doing'],
    ['judgment', 'obligation'],
    ['judgment', 'plan'],
  ];
  for (const [status, kind] of mismatches) {
    const consequence = {
      id: 'x1', holder: '苏青', kind, status,
      text: '这条明示类别不该被机器混过去。', quote: '柯掌柜拨着算盘说',
      // 给 saying/obligation 备齐载荷，确保被拒的原因是类别矩阵而不是缺字段。
      ...(kind === 'saying' ? { heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: false } : {}),
      ...(kind === 'obligation' ? { debtKind: 'promise', role: 'promisee', counterparty: '柯掌柜', obligationStatus: 'open' } : {}),
    };
    const result = deriveFull04bConsequences(deriveInput({ consequences: [consequence] }));
    const failed = expectRejected(result, 'invalid', ['这条明示类别不该被机器混过去。', '柯掌柜拨着算盘说']);
    assert.ok(failed.message.includes(status) || failed.message.includes(kind), failed.message);
  }

  // 典型负例：把 plan 标成 effective（打算当已做）→ 拒。
  const planAsEffective = deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'p', holder: '柯掌柜', kind: 'plan', status: 'effective',
      text: '柯掌柜明早要再盘一次库。', quote: Q_PAN,
    }],
  }));
  expectRejected(planAsEffective, 'invalid', ['柯掌柜明早要再盘一次库。', Q_PAN]);

  // 典型负例：把 judgment 当 effective（旁人判断当已发生）→ 拒。
  const feelingAsEffective = deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'j', holder: '阿棠', kind: 'feeling', status: 'effective',
      text: '阿棠听见这话没作声。', quote: Q_HEAR,
    }],
  }));
  expectRejected(feelingAsEffective, 'invalid');

  // 正例：三种合法组合各一（其余已有正例覆盖）——plan→plan、judgment→feeling、effective→doing。
  const positives = [
    { id: 'ok1', holder: '柯掌柜', kind: 'plan', status: 'plan', text: '明早再盘一次库。', quote: Q_PAN },
    { id: 'ok2', holder: '阿棠', kind: 'feeling', status: 'judgment', text: '阿棠没作声。', quote: Q_HEAR },
    { id: 'ok3', holder: '苏青', kind: 'doing', status: 'effective', text: '川贝放回了柜上。', quote: Q_BAY },
  ];
  const good = deriveFull04bConsequences(deriveInput({ consequences: positives }));
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.deepEqual(good.value.plans.map(i => i.id), ['ok1']);
  assert.deepEqual(good.value.judgments.map(i => i.id), ['ok2']);
  assert.deepEqual(good.value.changes.map(i => i.id), ['ok3']);
});

test('D1 saying/obligation 载荷：缺项或方向不对被拒；不代填语义；跨类字段被拒', () => {
  // saying 缺 heard 等 → invalid（不代填“听到多少/是否知源”）。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 's1', holder: '阿棠', kind: 'saying', status: 'judgment',
      text: '阿棠听见掌柜说盘库。', quote: Q_PAN,
      origin: 'in-world', sourceKnown: true, meaningKnown: false,
    }],
  })), 'invalid');

  // heard=half 却 sourceKnown=true（只听半句不能认源）→ invalid。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 's2', holder: '阿棠', kind: 'saying', status: 'judgment',
      text: '阿棠听见掌柜说盘库。', quote: Q_PAN,
      heard: 'half', origin: 'in-world', sourceKnown: true, meaningKnown: false,
    }],
  })), 'invalid');

  // heard=half + sourceKnown=false 合法；belief 可缺省（entry-scene 归一为 unknown）。
  const half = deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 's3', holder: '阿棠', kind: 'saying', status: 'judgment',
      text: '阿棠只听见半句盘库的话。', quote: Q_PAN,
      heard: 'half', origin: 'unknown', sourceKnown: false, meaningKnown: false,
    }],
  }));
  assert.equal(half.ok, true, JSON.stringify(half));
  assert.equal(half.value.life[0].heard, 'half');
  assert.equal('belief' in half.value.life[0], false);
  assert.equal('status' in half.value.life[0], false);

  // obligation 缺 debtKind 等 → invalid。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'o1', holder: '苏青', kind: 'obligation', status: 'effective',
      text: '柯掌柜许过川贝只给苏青。', quote: Q_BAY_RULE,
      role: 'promisee', counterparty: '柯掌柜', obligationStatus: 'open',
    }],
  })), 'invalid');

  // obligation 方向不一致：debt 却给 promisor → invalid。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'o2', holder: '苏青', kind: 'obligation', status: 'effective',
      text: '柯掌柜许过川贝只给苏青。', quote: Q_BAY_RULE,
      debtKind: 'debt', role: 'promisor', counterparty: '柯掌柜', obligationStatus: 'open',
    }],
  })), 'invalid');

  // obligationStatus 只能是 open/done/claimed。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'o3', holder: '苏青', kind: 'obligation', status: 'effective',
      text: '柯掌柜许过川贝只给苏青。', quote: Q_BAY_RULE,
      debtKind: 'promise', role: 'promisee', counterparty: '柯掌柜', obligationStatus: 'effective',
    }],
  })), 'invalid');

  // 跨类字段：history 带 heard → invalid；obligation 带 belief → invalid。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'x1', holder: '苏青', kind: 'history', status: 'effective',
      text: '苏青挪了陈皮。', quote: Q_MOVE, heard: 'whole',
    }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'x2', holder: '苏青', kind: 'obligation', status: 'effective',
      text: '柯掌柜许过川贝只给苏青。', quote: Q_BAY_RULE,
      debtKind: 'promise', role: 'promisee', counterparty: '柯掌柜', obligationStatus: 'open',
      belief: 'believes',
    }],
  })), 'invalid');

  // 未知附加键 → invalid（不会悄悄吞掉）。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{
      id: 'x3', holder: '苏青', kind: 'history', status: 'effective',
      text: '苏青挪了陈皮。', quote: Q_MOVE, statusKind: 'effective',
    }],
  })), 'invalid');
});

/* -------------------------------------------------------------------------- */
/* D1/D3 重复、id、上限与未知键                                                */
/* -------------------------------------------------------------------------- */

test('D1/D3 重复与上限：id 重复/同 holder+kind+text 重复→conflict；同句不同人各算各的；超限→limit', () => {
  // id 重复 → conflict。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [
      { id: 'dup', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE },
      { id: 'dup', holder: '阿棠', kind: 'feeling', status: 'judgment', text: '阿棠没作声。', quote: Q_HEAR },
    ],
  })), 'conflict', ['苏青挪了陈皮。', '阿棠没作声。']);

  // 同 holder+kind+text 重复 → conflict（同一句后果不能入账两次）。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [
      { id: 'd1', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE },
      { id: 'd2', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE },
    ],
  })), 'conflict', ['苏青挪了陈皮。']);

  // 同一句放在不同人身上：各自独立，不算重复（“同一句重复”按 holder 分）。
  const sameSentenceDifferentHolder = deriveFull04bConsequences(deriveInput({
    consequences: [
      { id: 'h1', holder: '苏青', kind: 'feeling', status: 'judgment', text: '众人都没作声。', quote: Q_HEAR },
      { id: 'h2', holder: '阿棠', kind: 'feeling', status: 'judgment', text: '众人都没作声。', quote: Q_HEAR },
    ],
  }));
  assert.equal(sameSentenceDifferentHolder.ok, true, JSON.stringify(sameSentenceDifferentHolder));
  assert.equal(sameSentenceDifferentHolder.value.life.length, 2);
  assert.deepEqual(sameSentenceDifferentHolder.value.judgments.map(i => i.holder), ['苏青', '阿棠']);

  // 同 holder 同 text 但 kind 不同：不触发重复（按 holder+kind+text 判）。
  const sameTextDifferentKind = deriveFull04bConsequences(deriveInput({
    consequences: [
      { id: 'k1', holder: '阿棠', kind: 'feeling', status: 'judgment', text: '阿棠没作声。', quote: Q_HEAR },
      { id: 'k2', holder: '阿棠', kind: 'unknown', status: 'judgment', text: '阿棠没作声。', quote: Q_HEAR },
    ],
  }));
  assert.equal(sameTextDifferentKind.ok, true, JSON.stringify(sameTextDifferentKind));

  // 单条上限：id ≤80；text/quote ≤4000。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'i'.repeat(81), holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE }],
  })), 'limit');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'long', holder: '苏青', kind: 'history', status: 'effective', text: '字'.repeat(4001), quote: Q_MOVE }],
  })), 'limit');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'longq', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: '字'.repeat(4001) }],
  })), 'limit');

  // 空字段/错型：text 空、quote 空、id 空、status 非法、source 非法、kind 非法。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'e1', holder: '苏青', kind: 'history', status: 'effective', text: '   ', quote: Q_MOVE }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'e2', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: ' ' }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: ' ', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'e3', holder: '苏青', kind: 'history', status: 'done', text: '苏青挪了陈皮。', quote: Q_MOVE }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'e4', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE, source: 'oral' }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'e5', holder: '苏青', kind: 'belief', status: 'judgment', text: '苏青以为……', quote: Q_MOVE }],
  })), 'invalid');
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [{ id: 'e6', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。' }],
  })), 'invalid', [Q_MOVE]);

  // 上限：consequences ≤ 64 条 → 第 65 条 limit（在逐条校验前就拒）。
  const tooMany = Array.from({ length: 65 }, (_, index) => ({
    id: `n${index}`, holder: '苏青', kind: 'history', status: 'effective',
    text: `第${index + 1}条后果。`, quote: '柯掌柜拨着算盘说',
  }));
  expectRejected(deriveFull04bConsequences(deriveInput({ consequences: tooMany })), 'limit');

  // consequences 不是数组 → invalid；缺失 → 当空。
  expectRejected(deriveFull04bConsequences(deriveInput({ consequences: 'none' })), 'invalid');
  const missingConsequences = deriveInput();
  delete missingConsequences.consequences;
  const noConsequences = deriveFull04bConsequences(missingConsequences);
  assert.equal(noConsequences.ok, true, JSON.stringify(noConsequences));
  assert.deepEqual(noConsequences.value.changes, []);

  // 顶层未知键 → invalid；非对象 → invalid。
  expectRejected(deriveFull04bConsequences({ ...deriveInput(), surprises: true }), 'invalid');
  expectRejected(deriveFull04bConsequences(null), 'invalid');
  expectRejected(deriveFull04bConsequences([]), 'invalid');
});

test('D1 输入 day 必填非负安全整数；life 的 at 一律等于 day', () => {
  for (const day of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, '12', null, undefined]) {
    const input = deriveInput({ day });
    expectRejected(deriveFull04bConsequences(input), 'invalid');
  }
  const dayZero = deriveFull04bConsequences(deriveInput({ day: 0, consequences: [{
    id: 'z1', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE,
  }] }));
  assert.equal(dayZero.ok, true, JSON.stringify(dayZero));
  assert.equal(dayZero.value.life[0].at, 0);

  const dayBig = deriveFull04bConsequences(deriveInput({ day: 108000, consequences: [] }));
  assert.equal(dayBig.ok, true);
});

/* -------------------------------------------------------------------------- */
/* D1/D3 claims：纯集合比较                                                    */
/* -------------------------------------------------------------------------- */

test('D1/D3 claims：同名同时点异值→conflict 不默选；同 key 较早 at→olderClaims；每 key 各自取最新', () => {
  const claims = [
    { key: '里间川贝谁可取', value: '只有苏青', at: '107999', origin: 'material' },
    { key: '里间川贝谁可取', value: '苏青与柯掌柜', at: '108000', origin: 'selected' },
    { key: '明早是否盘库', value: '要盘一次', at: '108000', origin: 'consequence' },
  ];
  const before = JSON.stringify(claims);
  const result = validateFull04bClaimSet(deepFreeze(claims));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.value.claims, [
    { key: '里间川贝谁可取', value: '苏青与柯掌柜', at: '108000', origin: 'selected' },
    { key: '明早是否盘库', value: '要盘一次', at: '108000', origin: 'consequence' },
  ]);
  assert.deepEqual(result.value.olderClaims, [
    { key: '里间川贝谁可取', value: '只有苏青', at: '107999', origin: 'material' },
  ]);
  assert.equal(JSON.stringify(claims), before, '不得改入参');
  assert.equal('quote' in result.value.claims[0], false, '公开视图不带 quote');

  // 不同 key 各自取最新：key A 只在较早时点，也在 claims（不当“旧资料”）。
  const perKey = validateFull04bClaimSet([
    { key: '甲事', value: '甲值', at: '100', origin: 'material' },
    { key: '乙事', value: '乙值', at: '200', origin: 'selected' },
    { key: '甲事', value: '甲新值', at: '150', origin: 'selected' },
  ]);
  assert.equal(perKey.ok, true, JSON.stringify(perKey));
  // 输出保持输入顺序（乙事原在 index 1，甲事新值原在 index 2）。
  assert.deepEqual(perKey.value.claims, [
    { key: '乙事', value: '乙值', at: '200', origin: 'selected' },
    { key: '甲事', value: '甲新值', at: '150', origin: 'selected' },
  ]);
  assert.deepEqual(perKey.value.olderClaims, [
    { key: '甲事', value: '甲值', at: '100', origin: 'material' },
  ]);

  // 同时点只有一个 → 放 claims。
  const single = validateFull04bClaimSet([{ key: '只此一条', value: '原样', at: '7', origin: 'material' }]);
  assert.equal(single.ok, true);
  assert.deepEqual(single.value.claims, [{ key: '只此一条', value: '原样', at: '7', origin: 'material' }]);
  assert.deepEqual(single.value.olderClaims, []);

  // 同 key 同时点（归一后）value 不同 → conflict，不默选；不回显 value。
  const conflict = validateFull04bClaimSet([
    { key: '里间川贝谁可取', value: '只有苏青', at: '108000', origin: 'material' },
    { key: '里间 川贝·谁可取', value: '谁都能取', at: '第108000日', origin: 'selected' },
  ]);
  const failed = expectRejected(conflict, 'conflict', ['只有苏青', '谁都能取']);
  assert.ok(failed.message.includes('第 1 条') && failed.message.includes('第 2 条'), failed.message);

  // 同 key 同时点同值 → 不冲突；完全相同的条目去重保留首条。
  const same = validateFull04bClaimSet([
    { key: '里间川贝谁可取', value: '只有苏青', at: '108000', origin: 'material' },
    { key: '里间川贝谁可取', value: '只有苏青', at: '108000', origin: 'material' },
  ]);
  assert.equal(same.ok, true, JSON.stringify(same));
  assert.equal(same.value.claims.length, 1);
  assert.equal(same.value.olderClaims.length, 0);

  // 同值时，同序数的不同写法（108000 / 第108000日）视为同一时点，都留在 claims（不替调用方选边）。
  const sameTimeSpellings = validateFull04bClaimSet([
    { key: '盘库日', value: '明早', at: '108000', origin: 'material' },
    { key: '盘库日', value: '明早', at: '第108000日', origin: 'selected' },
  ]);
  assert.equal(sameTimeSpellings.ok, true, JSON.stringify(sameTimeSpellings));
  assert.equal(sameTimeSpellings.value.claims.length, 2);
  assert.equal(sameTimeSpellings.value.olderClaims.length, 0);

  // 同 key 不同时点但同值：仍按较早/较新分流。
  const sameValueDifferentTime = validateFull04bClaimSet([
    { key: '盘库日', value: '明早', at: '3', origin: 'material' },
    { key: '盘库日', value: '明早', at: '第10日', origin: 'selected' },
  ]);
  assert.equal(sameValueDifferentTime.ok, true, JSON.stringify(sameValueDifferentTime));
  assert.deepEqual(sameValueDifferentTime.value.olderClaims.map(i => i.at), ['3']);
  assert.deepEqual(sameValueDifferentTime.value.claims.map(i => i.at), ['第10日']);

  // 中文日期也能排序：初三 < 初八。
  const chineseDates = validateFull04bClaimSet([
    { key: '盘库日', value: '初三盘', at: '初三', origin: 'material' },
    { key: '盘库日', value: '初八盘', at: '初八', origin: 'selected' },
  ]);
  assert.equal(chineseDates.ok, true, JSON.stringify(chineseDates));
  assert.deepEqual(chineseDates.value.olderClaims.map(i => i.value), ['初三盘']);
  assert.deepEqual(chineseDates.value.claims.map(i => i.value), ['初八盘']);

  // 无法判定先后的 at 且值不同 → conflict（不默选）；同值 → 视为同时点、不冲突。
  expectRejected(validateFull04bClaimSet([
    { key: '后事', value: '甲说', at: '开场前', origin: 'material' },
    { key: '后事', value: '乙说', at: '落笔后', origin: 'selected' },
  ]), 'conflict', ['甲说', '乙说']);
  const unknownButSame = validateFull04bClaimSet([
    { key: '后事', value: '同一说法', at: '开场前', origin: 'material' },
    { key: '后事', value: '同一说法', at: '落笔后', origin: 'selected' },
  ]);
  assert.equal(unknownButSame.ok, true, JSON.stringify(unknownButSame));
  assert.equal(unknownButSame.value.claims.length, 2);
});

test('D3 claims 纯函数：不核 quote；形状/上限/未知键安全拒绝；不改入参', () => {
  // 纯集合比较不核 quote：伪造引文在 validateFull04bClaimSet 里照样通过（derive 才按来源核）。
  const unverified = validateFull04bClaimSet([
    { key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'selected', quote: '原文里根本没有这句' },
  ]);
  assert.equal(unverified.ok, true, JSON.stringify(unverified));
  assert.deepEqual(unverified.value.claims, [{ key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'selected' }]);

  // undefined 视为空集合（derive 缺省）。
  assert.deepEqual(validateFull04bClaimSet(undefined), { ok: true, value: { claims: [], olderClaims: [] } });
  assert.deepEqual(validateFull04bClaimSet([]), { ok: true, value: { claims: [], olderClaims: [] } });

  // 坏形状。
  expectRejected(validateFull04bClaimSet(null), 'invalid');
  expectRejected(validateFull04bClaimSet('claims'), 'invalid');
  expectRejected(validateFull04bClaimSet([null]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: '1' }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: '1', origin: 'citation' }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: '1', origin: 'material', extra: 1 }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: '   ', value: 'b', at: '1', origin: 'material' }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: '……', value: 'b', at: '1', origin: 'material' }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: ' ', at: '1', origin: 'material' }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: ' ', origin: 'material' }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: '1', origin: 'material', quote: 42 }]), 'invalid');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: '1', origin: 'material', quote: ' ' }]), 'invalid');

  // 上限：claims ≤ 64 条。
  const tooMany = Array.from({ length: 65 }, (_, index) => ({
    key: `事${index}`, value: `值${index}`, at: String(index), origin: 'material',
  }));
  expectRejected(validateFull04bClaimSet(tooMany), 'limit');

  // key/at 长度上限。
  expectRejected(validateFull04bClaimSet([{ key: '字'.repeat(201), value: 'b', at: '1', origin: 'material' }]), 'limit');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: 'b', at: '字'.repeat(201), origin: 'material' }]), 'limit');
  expectRejected(validateFull04bClaimSet([{ key: 'a', value: '字'.repeat(2001), at: '1', origin: 'material' }]), 'limit');
});

/* -------------------------------------------------------------------------- */
/* D3 derive 里的 claims：按 origin 核 quote                                   */
/* -------------------------------------------------------------------------- */

test('D3 derive 中核 claims 的 quote 来源：selected / material / consequence；不外露 quote', () => {
  const materialClaim = {
    key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'material', quote: Q_BAY_RULE,
  };
  const okMaterial = deriveFull04bConsequences(deriveInput({ consequences: [], claims: [materialClaim] }));
  assert.equal(okMaterial.ok, true, JSON.stringify(okMaterial));
  assert.deepEqual(okMaterial.value.claims, [{ key: '里间川贝谁可取', value: '只有苏青', at: '12', origin: 'material' }]);
  assert.equal('quote' in okMaterial.value.claims[0], false);

  // material 来源但没给 materialText → invalid。
  const noMaterial = withoutKey(deriveInput({ consequences: [], claims: [materialClaim] }), 'materialText');
  expectRejected(deriveFull04bConsequences(noMaterial), 'invalid', [Q_BAY_RULE]);

  // material 来源 quote 不在 materialText（却在 selected）→ invalid。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [], claims: [{ ...materialClaim, quote: Q_MOVE }],
  })), 'invalid', [Q_MOVE]);

  // selected 来源 quote 在 selected → ok。
  const selectedClaim = { key: '盘库安排', value: '明早再盘一次', at: '12', origin: 'selected', quote: Q_PAN };
  const okSelected = deriveFull04bConsequences(deriveInput({ consequences: [], claims: [selectedClaim] }));
  assert.equal(okSelected.ok, true, JSON.stringify(okSelected));
  assert.deepEqual(okSelected.value.claims, [{ key: '盘库安排', value: '明早再盘一次', at: '12', origin: 'selected' }]);

  // selected 来源 quote 在未选版 CH_B 里 → invalid。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [], claims: [{ ...selectedClaim, quote: Q_MOVE_B }],
  })), 'invalid', [Q_MOVE_B]);

  // consequence 来源：quote 可在 selected，也可在 materialText；两处都没有 → invalid。
  for (const quote of [Q_MOVE, Q_BAY_RULE]) {
    const ok = deriveFull04bConsequences(deriveInput({
      consequences: [], claims: [{ key: '某说法', value: '某值', at: '12', origin: 'consequence', quote }],
    }));
    assert.equal(ok.ok, true, JSON.stringify(ok));
  }
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [], claims: [{ key: '某说法', value: '某值', at: '12', origin: 'consequence', quote: '两处都没有的一句' }],
  })), 'invalid', ['两处都没有的一句']);

  // 无 quote 的 claim 不核引文（quote 是可选的）。
  const noQuote = deriveFull04bConsequences(deriveInput({
    consequences: [], claims: [{ key: '口传', value: '听来的', at: '12', origin: 'material' }],
  }));
  assert.equal(noQuote.ok, true, JSON.stringify(noQuote));

  // claims 的冲突在 derive 里同样 conflict（不默选）。
  expectRejected(deriveFull04bConsequences(deriveInput({
    consequences: [],
    claims: [
      { key: '盘库安排', value: '明早再盘一次', at: '12', origin: 'material', quote: Q_PAN },
      { key: '盘库安排', value: '不用再盘了', at: '12', origin: 'selected', quote: Q_PAN },
    ],
  })), 'conflict', ['不用再盘了']);

  // 旧资料较早时点 vs 已选新结果：olderClaims 保留，claims 只放较新。
  const timeline = deriveFull04bConsequences(deriveInput({
    consequences: [],
    claims: [
      { key: '里间川贝谁可取', value: '只有苏青', at: '107999', origin: 'material', quote: Q_BAY_RULE },
      { key: '里间川贝谁可取', value: '苏青与柯掌柜', at: '108000', origin: 'selected', quote: Q_PAN },
    ],
  }));
  assert.equal(timeline.ok, true, JSON.stringify(timeline));
  assert.deepEqual(timeline.value.claims, [
    { key: '里间川贝谁可取', value: '苏青与柯掌柜', at: '108000', origin: 'selected' },
  ]);
  assert.deepEqual(timeline.value.olderClaims, [
    { key: '里间川贝谁可取', value: '只有苏青', at: '107999', origin: 'material' },
  ]);
});

/* -------------------------------------------------------------------------- */
/* 不改入参 / 恶意输入安全拒绝                                                 */
/* -------------------------------------------------------------------------- */

test('D3 安全：不改入参；getter 抛错不逃出公开入口；环状/超深输入不崩', () => {
  // 深冻结的正例输入正常通过（前面已测）；再确认输出与入参不共享可变引用。
  const input = deriveInput();
  const result = deriveFull04bConsequences(input);
  assert.equal(result.ok, true);
  result.value.changes[0].text = '被调用方改过';
  assert.equal(input.consequences[0].text, '苏青把窗下的两屉陈皮挪进了里间。', '改返回值不得影响入参');

  // getter 抛错：公开入口只回失败结果，不让异常逃出。
  const bomb = deriveInput();
  Object.defineProperty(bomb, 'day', { get() { throw new Error('boom'); }, enumerable: true });
  let caught;
  assert.doesNotThrow(() => { caught = deriveFull04bConsequences(bomb); });
  assert.equal(caught.ok, false);
  assert.equal(caught.code, 'unavailable');
  assert.equal(JSON.stringify(caught).includes('boom'), false);

  const bombConsequence = deriveInput({
    consequences: [{ id: 'g1', holder: '苏青', kind: 'history', status: 'effective', text: '苏青挪了陈皮。', quote: Q_MOVE }],
  });
  Object.defineProperty(bombConsequence.consequences[0], 'quote', { get() { throw new Error('boom'); }, enumerable: true });
  let caughtSecond;
  assert.doesNotThrow(() => { caughtSecond = deriveFull04bConsequences(bombConsequence); });
  assert.equal(caughtSecond.ok, false, '偷懒 getter 不得让入口崩掉，也不得绕过引文核对');
  assert.equal(caughtSecond.code, 'unavailable');

  // claims 的 getter 同样安全。
  const bombClaim = [{ key: 'a', value: 'b', at: '1', origin: 'material' }];
  Object.defineProperty(bombClaim[0], 'value', { get() { throw new Error('boom'); }, enumerable: true });
  let caughtThird;
  assert.doesNotThrow(() => { caughtThird = validateFull04bClaimSet(bombClaim); });
  assert.equal(caughtThird.ok, false);

  // 环状对象（未识别字段里指回自己）不会引起无限递归/崩。
  const circular = deriveInput();
  circular.self = circular;
  expectRejected(deriveFull04bConsequences(circular), 'invalid');
});
