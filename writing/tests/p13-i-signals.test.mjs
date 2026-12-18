/**
 * 并行 13｜I 曾有的打算与感受 locateReturnSignals。
 *
 * 只用自造合成编号：索引先 JSON.stringify/JSON.parse，再经真实 parseProjectIndex
 * 解析；运行时只从 ../dist/domain/return-signals.js 调真实导出。不读编号示例附件，
 * 不读源码文本，不伪造回包。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { parseProjectIndex } from '../dist/domain/project.js';
import { locateReturnSignals } from '../dist/domain/return-signals.js';

const revOf = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

function chapter(id, branchId, order, text) {
  return {
    id,
    branchId,
    order,
    title: `第${order}章-${id}`,
    file: `book/${branchId}/${id}.md`,
    revisionId: revOf(text),
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00Z',
  };
}

function branch(id) {
  return { id, title: `支线-${id}`, dir: `book/${id}` };
}

function rawProject(chapters, branches = [branch('M')]) {
  return {
    version: 4,
    projectId: 'P13I',
    title: '合成项目',
    branches,
    chapters,
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
}

/** JSON 往返（模拟从 project.json 读到）后再走真实 parseProjectIndex。 */
function parseFixture(raw) {
  const roundTripped = JSON.parse(JSON.stringify(raw));
  const parsed = parseProjectIndex(roundTripped);
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.errors.join('；'));
  return parsed.index;
}

function mainFixture() {
  const chapters = [
    chapter('H1', 'M', 1, '第一章：甲把信收好。'),
    chapter('H2', 'M', 2, '第二章：甲望着窗外。'),
    chapter('H3', 'M', 3, '第三章：甲回到房间。'),
  ];
  return { index: parseFixture(rawProject(chapters)) };
}

function dualFixture() {
  const chapters = [
    chapter('H1', 'M', 1, '主线第一章：甲出门。'),
    chapter('H2', 'M', 2, '主线第二章：甲回来。'),
    chapter('S1', 'S', 1, '支线第一章：甲出门。'),
    chapter('S2', 'S', 2, '支线第二章：甲回来。'),
  ];
  return { index: parseFixture(rawProject(chapters, [branch('M'), branch('S')])) };
}

function chapterOf(index, chapterId) {
  const found = index.chapters.find(item => item !== null && typeof item === 'object' && item.id === chapterId);
  assert.ok(found, `夹具缺章 ${chapterId}`);
  return found;
}

function revAt(index, chapterId) {
  return chapterOf(index, chapterId).revisionId;
}

/** 构造一条合法形态的线索；个别测试用 overrides 替换字段。 */
function sig(index, chapterId, quote, overrides = {}) {
  return {
    kind: 'intention',
    actor: '甲',
    branchId: 'M',
    basis: { chapterId, revisionId: revAt(index, chapterId), quote },
    ...overrides,
  };
}

function req(index, throughOrder, signals, overrides = {}) {
  return { index, branchId: 'M', throughOrder, actor: '甲', signals, ...overrides };
}

function assertFailure(result, code) {
  assert.deepEqual(result, { ok: false, code });
  assert.deepEqual(Object.keys(result), ['ok', 'code']);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

test('I01 两类逆序按输入顺序返回，order 取正式章序而非数组下标', () => {
  const chapters = [
    chapter('H2', 'M', 2, '第二章合成正文。'),
    chapter('H5', 'M', 5, '第五章合成正文。'),
  ];
  const index = parseFixture(rawProject(chapters));
  const feelingQuote = '她当时心里发紧。';
  const intentionQuote = '她打算把信留下。';
  const feeling = sig(index, 'H2', feelingQuote, { kind: 'feeling' });
  const intention = sig(index, 'H5', intentionQuote);
  const input = req(index, 5, [feeling, intention]);
  const snapshot = JSON.stringify(input);
  const result = locateReturnSignals(input);
  assert.deepEqual(result, {
    ok: true,
    signals: [
      { kind: 'feeling', order: 2, quote: feelingQuote },
      { kind: 'intention', order: 5, quote: intentionQuote },
    ],
  });
  assert.deepEqual(Object.keys(result), ['ok', 'signals']);
  for (const hit of result.signals) assert.deepEqual(Object.keys(hit), ['kind', 'order', 'quote']);
  assert.equal(JSON.stringify(input), snapshot);
  // 反向给出两类，返回顺序随之反向，不被类别排序或章序重排。
  const reversed = locateReturnSignals(req(index, 5, [intention, feeling]));
  assert.deepEqual(reversed, {
    ok: true,
    signals: [
      { kind: 'intention', order: 5, quote: intentionQuote },
      { kind: 'feeling', order: 2, quote: feelingQuote },
    ],
  });
});

test('I02 同一章同一句可同时被打算与感受指向，既不合并也不相互替代', () => {
  const { index } = mainFixture();
  const quote = '她把伞放回原处，没有再说一句话。';
  const first = sig(index, 'H2', quote);
  const second = sig(index, 'H2', quote, { kind: 'feeling' });
  const result = locateReturnSignals(req(index, 3, [first, second]));
  assert.deepEqual(result, {
    ok: true,
    signals: [
      { kind: 'intention', order: 2, quote },
      { kind: 'feeling', order: 2, quote },
    ],
  });
  assert.equal(result.signals.length, 2);
});

test('I03 无主语原句不推断主语或含义，只认显式 actor/kind 与章依据', () => {
  const { index } = mainFixture();
  const subjectlessIntention = '打算明早天不亮就离开。';
  const planMarkedFeeling = '她想把钥匙还回去。';
  const result = locateReturnSignals(req(index, 3, [
    sig(index, 'H1', subjectlessIntention, { kind: 'intention' }),
    sig(index, 'H2', planMarkedFeeling, { kind: 'feeling' }),
  ]));
  assert.deepEqual(result, {
    ok: true,
    signals: [
      { kind: 'intention', order: 1, quote: subjectlessIntention },
      { kind: 'feeling', order: 2, quote: planMarkedFeeling },
    ],
  });
  // 省略 actor 不会从原句或请求推断；结构缺键 invalid。
  const missingActor = sig(index, 'H1', '她明天就走。');
  delete missingActor.actor;
  assertFailure(locateReturnSignals(req(index, 3, [missingActor])), 'invalid');
  // 原句里的第三人称不能替 actor 字段作证：显式 actor 不同仍是 scope。
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H1', '甲明天就走。', { actor: '乙' }),
  ])), 'scope');
});

test('I04 signal.actor 与请求 actor 不符是 scope，且不返回已通过的前项', () => {
  const { index } = mainFixture();
  const good = sig(index, 'H1', '甲的原句。');
  const otherActor = sig(index, 'H2', '乙标出的原句。', { kind: 'feeling', actor: '乙' });
  assertFailure(locateReturnSignals(req(index, 3, [good, otherActor])), 'scope');
  assertFailure(locateReturnSignals(req(index, 3, [otherActor])), 'scope');
  // 人名精确比较；带首尾空白的 actor 是格式错 invalid，不是 scope。
  assertFailure(locateReturnSignals(req(index, 3, [sig(index, 'H1', '原句。', { actor: '甲 ' })])), 'invalid');
  assertFailure(locateReturnSignals(req(index, 3, [good], { actor: '甲 ' })), 'invalid');
});

test('I05 signal.branchId 与请求支线不符是 scope，即使依据章本身在本支线有效', () => {
  const { index } = dualFixture();
  // basis 指本支线合法章，只有 signal.branchId 不符。
  assertFailure(locateReturnSignals(req(index, 2, [
    sig(index, 'H1', '主线原句。', { branchId: 'S' }),
  ])), 'scope');
  // basis 也指另一支线（本会 stale），仍因 signal 自报支线不符判 scope。
  assertFailure(locateReturnSignals(req(index, 2, [
    sig(index, 'S1', '支线原句。', { branchId: 'S' }),
  ])), 'scope');
});

test('I06 旧修订或他章修订 stale，revisionId 格式非法 invalid', () => {
  const { index } = mainFixture();
  const oldRevision = revOf('旧版的合成正文，不是当前修订。');
  const wrongChapterRevision = revAt(index, 'H1');
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H2', '旧修订原句。', {
      basis: { chapterId: 'H2', revisionId: oldRevision, quote: '旧修订原句。' },
    }),
  ])), 'stale');
  // 第一项有效、第二项拿同支线他章修订 → 整份 stale，无部分成功。
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H1', '有效原句。'),
    sig(index, 'H2', '拿错修订的原句。', {
      kind: 'feeling',
      basis: { chapterId: 'H2', revisionId: wrongChapterRevision, quote: '拿错修订的原句。' },
    }),
  ])), 'stale');
  for (const bad of [
    'sha256:' + 'A'.repeat(64),
    'sha256:' + 'a'.repeat(63),
    'sha256:' + 'a'.repeat(65),
    'a'.repeat(64),
    'sha256:',
    '',
    null,
    42,
    undefined,
  ]) {
    const basis = { chapterId: 'H1', revisionId: bad, quote: '修订格式非法。' };
    assertFailure(locateReturnSignals(req(index, 3, [sig(index, 'H1', 'x', { basis })])), 'invalid');
  }
});

test('I07 章序越过截止是 scope；截止章之后的依据不因修订正确而放行', () => {
  const { index } = mainFixture();
  const after = sig(index, 'H3', '截止后的原句。');
  assertFailure(locateReturnSignals(req(index, 2, [after])), 'scope');
  assertFailure(locateReturnSignals(req(index, 2, [
    sig(index, 'H1', '截止前原句。'),
    sig(index, 'H3', '截止后的原句。', { kind: 'feeling' }),
  ])), 'scope');
  // 同一依据在截止 3 下放行，证明上面的 scope 来自截止而不是依据本身。
  assert.deepEqual(locateReturnSignals(req(index, 3, [after])), {
    ok: true,
    signals: [{ kind: 'intention', order: 3, quote: '截止后的原句。' }],
  });
});

test('I08 请求支线不在 index.branches（大小写不同也无别名）是 scope', () => {
  const { index } = mainFixture();
  assertFailure(locateReturnSignals(req(index, 3, [sig(index, 'H1', '原句。')], { branchId: 'S' })), 'scope');
  assertFailure(locateReturnSignals(req(index, 3, [sig(index, 'H1', '原句。', { branchId: 'S' })], { branchId: 'S' })), 'scope');
  assertFailure(locateReturnSignals(req(index, 3, [sig(index, 'H1', '原句。')], { branchId: 'm' })), 'scope');
});

test('I09 支线存在但没有该 order 的截止章是 scope；异支同序不能充当截止章', () => {
  const dual = dualFixture();
  // M 有 order 1、2；请求截止 3 没有。
  assertFailure(locateReturnSignals(req(dual.index, 3, [sig(dual.index, 'H1', '原句。')])), 'scope');

  const chapters = [
    chapter('M1', 'M', 1, '主线一。'),
    chapter('M2', 'M', 2, '主线二。'),
    chapter('S1', 'S', 1, '支线一。'),
  ];
  const index = parseFixture(rawProject(chapters, [branch('M'), branch('S')]));
  const sSignal = sig(index, 'S1', '支线原句。', { branchId: 'S' });
  // S 存在，但 S 没有 order=2；M 的 M2 虽为 order=2 也不能充当 S 的截止章。
  assertFailure(locateReturnSignals(req(index, 2, [sSignal], { branchId: 'S' })), 'scope');
  // 同请求的截止 1 存在，放行作为对照；章序按 S1 取 1。
  assert.deepEqual(locateReturnSignals(req(index, 1, [sSignal], { branchId: 'S' })), {
    ok: true,
    signals: [{ kind: 'intention', order: 1, quote: '支线原句。' }],
  });
});

test('I10 basis.chapterId 在正式章表中找不到是 stale', () => {
  const { index } = mainFixture();
  const missingBasis = { chapterId: 'HX', revisionId: revAt(index, 'H1'), quote: '不存在的章。' };
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H1', 'x', { basis: missingBasis }),
  ])), 'stale');
  // 第一项有效，第二项指向缺章 → 整份 stale，无部分结果。
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H1', '项一原句。'),
    sig(index, 'H2', 'x', {
      kind: 'feeling',
      basis: { chapterId: 'H404', revisionId: revAt(index, 'H2'), quote: '缺章原句。' },
    }),
  ])), 'stale');
});

test('I11 basis 章存在但实际属于另一支线是 stale，不按同名或编号前缀补回本支线', () => {
  const { index } = dualFixture();
  // S1 属于 S，请求 M 截止 2；S1 的 order=1 未越过截止，但章实际错支 → stale。
  assertFailure(locateReturnSignals(req(index, 2, [sig(index, 'S1', '支线原句。')])), 'stale');
  // 若 signal 自报 branchId=S 而请求 M，则是 scope，不是 stale。
  assertFailure(locateReturnSignals(req(index, 2, [
    sig(index, 'S1', '支线原句。', { branchId: 'S' }),
  ])), 'scope');
});

test('I12 重名异支：同名 actor 的线索只在请求支线按该支线章序定位', () => {
  const chapters = [
    chapter('H1', 'M', 1, '主线第一章。'),
    chapter('H2', 'M', 2, '主线第二章。'),
    chapter('S1', 'S', 1, '支线第一章。'),
    chapter('S2', 'S', 2, '支线第二章。'),
    chapter('S3', 'S', 3, '支线第三章。'),
  ];
  const index = parseFixture(rawProject(chapters, [branch('M'), branch('S')]));
  const shared = '同一句合成原字。';
  const result = locateReturnSignals(req(index, 3, [
    sig(index, 'S2', shared, { kind: 'feeling', branchId: 'S' }),
    sig(index, 'S3', shared, { branchId: 'S' }),
  ], { branchId: 'S', actor: '甲' }));
  assert.deepEqual(result, {
    ok: true,
    signals: [
      { kind: 'feeling', order: 2, quote: shared },
      { kind: 'intention', order: 3, quote: shared },
    ],
  });
  // 请求 S 但拿 M 的章 H2（同名甲在 M 也有章）→ 错支 stale。
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H2', shared, { branchId: 'S' }),
  ], { branchId: 'S', actor: '甲' })), 'stale');
  // 请求 S 但 signal.branchId 报 M → scope，不会因同名 actor 改支线。
  assertFailure(locateReturnSignals(req(index, 3, [
    sig(index, 'H2', shared, { branchId: 'M' }),
  ], { branchId: 'S', actor: '甲' })), 'scope');
});

test('I13 请求对象必须是普通/空原型对象，键集精确且都是可枚举数据键', () => {
  const { index } = mainFixture();
  const validSignals = [sig(index, 'H1', '有效原句。')];
  const valid = req(index, 3, validSignals);

  for (const primitive of [
    null, undefined, 0, 1, NaN, 'x', true, false, Symbol('x'), 10n, () => {},
    [], new Date(), new Map(), new Set(),
  ]) {
    assertFailure(locateReturnSignals(primitive), 'invalid');
  }
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'signals']) {
    const copy = { ...valid };
    delete copy[key];
    assertFailure(locateReturnSignals(copy), 'invalid');
  }
  // 额外键，包括值为 undefined 的额外键与其它线的业务键。
  assertFailure(locateReturnSignals({ ...valid, extra: 1 }), 'invalid');
  assertFailure(locateReturnSignals({ ...valid, extra: undefined }), 'invalid');
  assertFailure(locateReturnSignals({ ...valid, knowledgeId: 'K1' }), 'invalid');
  assertFailure(locateReturnSignals({ ...valid, projectId: 'P13I' }), 'invalid');
  // 符号键。
  assertFailure(locateReturnSignals({ ...valid, [Symbol('hidden')]: 1 }), 'invalid');
  // 隐藏键：额外不可枚举键，或把必需键改成不可枚举。
  const withHidden = { ...valid };
  Object.defineProperty(withHidden, 'hidden', { value: 1, enumerable: false });
  assertFailure(locateReturnSignals(withHidden), 'invalid');
  const hiddenActor = { ...valid };
  Object.defineProperty(hiddenActor, 'actor', { value: '甲', enumerable: false, configurable: true, writable: true });
  assertFailure(locateReturnSignals(hiddenActor), 'invalid');
  // 显式 undefined（必需键存在但值为 undefined）。
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'signals']) {
    assertFailure(locateReturnSignals({ ...valid, [key]: undefined }), 'invalid');
  }
  // 非普通原型。
  const inherited = Object.assign(Object.create({ inherited: true }), valid);
  assertFailure(locateReturnSignals(inherited), 'invalid');
  class RequestLike {
    constructor() { Object.assign(this, valid); }
  }
  assertFailure(locateReturnSignals(new RequestLike()), 'invalid');
  // 空原型对象是允许的对照。
  const nullProto = Object.create(null);
  for (const key of ['index', 'branchId', 'throughOrder', 'actor', 'signals']) nullProto[key] = valid[key];
  assert.deepEqual(locateReturnSignals(nullProto), {
    ok: true,
    signals: [{ kind: 'intention', order: 1, quote: '有效原句。' }],
  });
});

test('I14 访问器一律 invalid，请求、信号项、依据与信号数组的 getter 一次也不调用', () => {
  let calls = 0;
  const { index } = mainFixture();
  const baseSignal = sig(index, 'H1', '访问器原句。');

  // 根 actor getter（返回值本来合法）。
  const rootActor = {
    index,
    branchId: 'M',
    throughOrder: 3,
    signals: [baseSignal],
    get actor() { calls += 1; return '甲'; },
  };
  assertFailure(locateReturnSignals(rootActor), 'invalid');
  assert.equal(calls, 0);

  // 根 signals getter（返回值本来合法）。
  const rootSignals = {
    index,
    branchId: 'M',
    throughOrder: 3,
    actor: '甲',
    get signals() { calls += 1; return [baseSignal]; },
  };
  assertFailure(locateReturnSignals(rootSignals), 'invalid');
  assert.equal(calls, 0);

  // 信号项的 kind / actor getter。
  const viaSignal = (key, value) => {
    const item = { ...baseSignal };
    Object.defineProperty(item, key, {
      enumerable: true,
      configurable: true,
      get() { calls += 1; return value; },
    });
    return { index, branchId: 'M', throughOrder: 3, actor: '甲', signals: [item] };
  };
  assertFailure(locateReturnSignals(viaSignal('kind', 'intention')), 'invalid');
  assertFailure(locateReturnSignals(viaSignal('actor', '甲')), 'invalid');
  assert.equal(calls, 0);

  // 依据 quote getter。
  const basisWithGetter = { chapterId: 'H1', revisionId: revAt(index, 'H1') };
  Object.defineProperty(basisWithGetter, 'quote', {
    enumerable: true,
    configurable: true,
    get() { calls += 1; return '依据原句。'; },
  });
  const basisSignal = { ...baseSignal, basis: basisWithGetter };
  assertFailure(locateReturnSignals({
    index, branchId: 'M', throughOrder: 3, actor: '甲', signals: [basisSignal],
  }), 'invalid');
  assert.equal(calls, 0);

  // 信号数组第 0 项是访问器（另一种非数据项）。
  const getterArray = [];
  Object.defineProperty(getterArray, '0', {
    enumerable: true,
    configurable: true,
    get() { calls += 1; return baseSignal; },
  });
  getterArray.length = 1;
  assertFailure(locateReturnSignals({
    index, branchId: 'M', throughOrder: 3, actor: '甲', signals: getterArray,
  }), 'invalid');
  assert.equal(calls, 0);

  // 额外键上的抛错 getter 也不应被调用。
  const extraGetter = { index, branchId: 'M', throughOrder: 3, actor: '甲', signals: [baseSignal] };
  Object.defineProperty(extraGetter, 'trap', {
    enumerable: true,
    configurable: true,
    get() { calls += 1; throw new Error('getter 不应被调用'); },
  });
  assertFailure(locateReturnSignals(extraGetter), 'invalid');
  assert.equal(calls, 0);

  // 根 index getter 同样不调用。
  const indexGetter = {
    branchId: 'M',
    throughOrder: 3,
    actor: '甲',
    signals: [baseSignal],
    get index() { calls += 1; return index; },
  };
  assertFailure(locateReturnSignals(indexGetter), 'invalid');
  assert.equal(calls, 0);
});

test('I15 signals 数组必须稠密、恰 1–2 个数据项，拒绝空洞、附键、符号键与非枚举项', () => {
  const { index } = mainFixture();
  const a = sig(index, 'H1', '第一条原句。');
  const b = sig(index, 'H2', '第二条原句。', { kind: 'feeling' });
  const wrap = signals => ({ index, branchId: 'M', throughOrder: 3, actor: '甲', signals });

  assertFailure(locateReturnSignals(wrap([])), 'invalid');
  assertFailure(locateReturnSignals(wrap([a, b, sig(index, 'H3', '第三条原句。')])), 'invalid');
  for (const notArray of [undefined, null, 'x', {}, { 0: a, length: 1 }, new Set([a]), a]) {
    assertFailure(locateReturnSignals(wrap(notArray)), 'invalid');
  }
  // 尾部空洞、首部空洞、delete 造成的洞。
  const tailHole = [a];
  tailHole.length = 2;
  assertFailure(locateReturnSignals(wrap(tailHole)), 'invalid');
  const headHole = [, a];
  assertFailure(locateReturnSignals(wrap(headHole)), 'invalid');
  const deleted = [a, b];
  delete deleted[1];
  assertFailure(locateReturnSignals(wrap(deleted)), 'invalid');
  // 字符串附键、不可枚举附键、符号附键。
  const attached = [a, b];
  attached.extra = 1;
  assertFailure(locateReturnSignals(wrap(attached)), 'invalid');
  const hidden = [a, b];
  Object.defineProperty(hidden, 'hidden', { value: 1, enumerable: false });
  assertFailure(locateReturnSignals(wrap(hidden)), 'invalid');
  const symbol = [a, b];
  symbol[Symbol('extra')] = 1;
  assertFailure(locateReturnSignals(wrap(symbol)), 'invalid');
  // 非枚举元素。
  const nonEnumElement = [a];
  Object.defineProperty(nonEnumElement, '0', { value: a, enumerable: false });
  assertFailure(locateReturnSignals(wrap(nonEnumElement)), 'invalid');
});

test('I16 信号项与依据键集精确，未知/重复类别与字段错型均 invalid', () => {
  const { index } = mainFixture();
  const good = sig(index, 'H1', '有效原句。');
  const reqWith = signals => ({ index, branchId: 'M', throughOrder: 3, actor: '甲', signals });

  // 信号项：多键、少键、符号键、隐藏键、显式 undefined、非对象。
  assertFailure(locateReturnSignals(reqWith([{ ...good, extra: 1 }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ kind: 'intention', actor: '甲', branchId: 'M' }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, [Symbol('s')]: 1 }])), 'invalid');
  const hiddenSignal = { ...good };
  Object.defineProperty(hiddenSignal, 'hidden', { value: 1, enumerable: false });
  assertFailure(locateReturnSignals(reqWith([hiddenSignal])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, actor: undefined }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([null])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([[good]])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: null }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: [] }])), 'invalid');

  // 依据：多键、少键、符号键、隐藏键、显式 undefined。
  const basis = good.basis;
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: { ...basis, extra: 1 } }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{
    ...good,
    basis: { chapterId: basis.chapterId, revisionId: basis.revisionId },
  }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: { ...basis, [Symbol('s')]: 1 } }])), 'invalid');
  const hiddenBasis = { ...basis };
  Object.defineProperty(hiddenBasis, 'hidden', { value: 1, enumerable: false });
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: hiddenBasis }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: { ...basis, quote: undefined } }])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([{ ...good, basis: { ...basis, revisionId: undefined } }])), 'invalid');

  // 类别非法或重复。
  for (const kind of ['', 'Intention', 'FEELING', 'plan', 'feeling ', 'intention\n', undefined, null, 1]) {
    assertFailure(locateReturnSignals(reqWith([{ ...good, kind }])), 'invalid');
  }
  assertFailure(locateReturnSignals(reqWith([
    sig(index, 'H1', '第一处打算。'),
    sig(index, 'H2', '第二处打算。'),
  ])), 'invalid');
  assertFailure(locateReturnSignals(reqWith([
    sig(index, 'H1', '第一处感受。', { kind: 'feeling' }),
    sig(index, 'H2', '第二处感受。', { kind: 'feeling' }),
  ])), 'invalid');
  // 两类各一、顺序不限是合法对照。
  assert.deepEqual(locateReturnSignals(reqWith([
    sig(index, 'H2', '一处感受。', { kind: 'feeling' }),
    sig(index, 'H1', '一处打算。'),
  ])), {
    ok: true,
    signals: [
      { kind: 'feeling', order: 2, quote: '一处感受。' },
      { kind: 'intention', order: 1, quote: '一处打算。' },
    ],
  });
});

test('I17 深冻结输入可用、输入不被修改、结果不共享可变对象', () => {
  const { index } = mainFixture();
  const signals = [
    sig(index, 'H2', '冻结的感受。', { kind: 'feeling' }),
    sig(index, 'H3', '冻结的打算。'),
  ];
  const input = { index, branchId: 'M', throughOrder: 3, actor: '甲', signals };
  const snapshot = JSON.parse(JSON.stringify(input));
  deepFreeze(input);

  const first = locateReturnSignals(input);
  const second = locateReturnSignals(input);
  assert.deepEqual(first, {
    ok: true,
    signals: [
      { kind: 'feeling', order: 2, quote: '冻结的感受。' },
      { kind: 'intention', order: 3, quote: '冻结的打算。' },
    ],
  });
  assert.notEqual(first, second);
  assert.notEqual(first.signals, second.signals);
  assert.notEqual(first.signals[0], second.signals[0]);

  // 修改第一次返回的副本，不影响第二次结果、第三次调用与输入。
  first.signals[0].quote = '被改写的返回副本';
  first.signals.push({ kind: 'intention', order: 99, quote: '多出来的' });
  first.signals.reverse();
  const third = locateReturnSignals(input);
  assert.deepEqual(second, third);
  assert.deepEqual(third.signals.map(hit => [hit.kind, hit.quote]), [
    ['feeling', '冻结的感受。'],
    ['intention', '冻结的打算。'],
  ]);
  assert.equal(JSON.stringify(input), JSON.stringify(snapshot));
  // 失败结果也是每次新建，不共享可变对象。
  assert.notEqual(locateReturnSignals(null), locateReturnSignals(null));
});

test('I18 quote 按原始 UTF-16 单元计 1–600，601 与超限即 invalid（含代理对与 CRLF）', () => {
  const { index } = mainFixture();
  const revision = revAt(index, 'H1');
  const call = quote => locateReturnSignals(req(index, 3, [{
    kind: 'intention',
    actor: '甲',
    branchId: 'M',
    basis: { chapterId: 'H1', revisionId: revision, quote },
  }]));
  const okQuote = quote => {
    const result = call(quote);
    assert.equal(result.ok, true, `应接受 ${quote.length} 单元的 quote`);
    assert.deepEqual(result, {
      ok: true,
      signals: [{ kind: 'intention', order: 1, quote: quote.replace(/\r\n?/gu, '\n') }],
    });
  };
  okQuote('念'); // 1 单元
  okQuote('a'.repeat(600)); // 600 单元
  okQuote('😀'.repeat(300)); // 300 个代理对 = 600 单元
  okQuote('甲' + '\r\n' + '乙'.repeat(597)); // 原始 1+2+597=600 单元，规范化后 599
  for (const bad of [
    '',
    'a'.repeat(601),
    '😀'.repeat(300) + '念', // 601 单元
    '😀'.repeat(301), // 602 单元
    '甲' + '\r\n' + '乙'.repeat(598), // 原始 601 单元
  ]) {
    assertFailure(call(bad), 'invalid');
  }
});

test('I19 只把 CRLF/CR 各规范为一个 LF，tab、内部空白与其余字符原样保留', () => {
  const { index } = mainFixture();
  const revision = revAt(index, 'H2');
  const raw = '“甲”……\r\n乙——丙\r丁\r\r\n戊\t己  \u3000庚😀';
  const normalized = '“甲”……\n乙——丙\n丁\n\n戊\t己  \u3000庚😀';
  const result = locateReturnSignals(req(index, 3, [{
    kind: 'feeling',
    actor: '甲',
    branchId: 'M',
    basis: { chapterId: 'H2', revisionId: revision, quote: raw },
  }]));
  assert.equal(raw.includes('\r'), true);
  assert.deepEqual(result, {
    ok: true,
    signals: [{ kind: 'feeling', order: 2, quote: normalized }],
  });
  assert.notEqual(normalized, raw);
  // tab、LF、CR、CRLF 在句内分别合法；CR/CRLF 归一为单个 LF。
  for (const [quote, expected] of [
    ['甲\t乙', '甲\t乙'],
    ['甲\n乙', '甲\n乙'],
    ['甲\r乙', '甲\n乙'],
    ['甲\r\n乙', '甲\n乙'],
  ]) {
    const one = locateReturnSignals(req(index, 3, [{
      kind: 'intention',
      actor: '甲',
      branchId: 'M',
      basis: { chapterId: 'H2', revisionId: revision, quote },
    }]));
    assert.deepEqual(one, { ok: true, signals: [{ kind: 'intention', order: 2, quote: expected }] });
  }
});

test('I20 quote 拒绝 LF/tab 之外的 Cc、U+2028/U+2029 与孤立代理项', () => {
  const { index } = mainFixture();
  const revision = revAt(index, 'H1');
  const call = quote => locateReturnSignals(req(index, 3, [{
    kind: 'intention',
    actor: '甲',
    branchId: 'M',
    basis: { chapterId: 'H1', revisionId: revision, quote },
  }]));
  const rejected = [
    '甲\u0000乙', '甲\u0001乙', '甲\u0008乙', '甲\u000B乙', '甲\u000C乙',
    '甲\u000E乙', '甲\u001F乙', '甲\u007F乙', '甲\u0080乙', '甲\u0085乙', '甲\u009F乙',
    '甲\u2028乙', '甲\u2029乙',
    '\uD83D甲', '甲\uDE00', '甲\uD83D乙', '甲\uD800\uD800乙', '甲\uDC00\uD800乙',
    '\uD800', '\uDC00',
  ];
  for (const quote of rejected) assertFailure(call(quote), 'invalid');
  // 合法对照：一对完整代理项（emoji）是普通字符；U+000D 已被规范化而非控制符。
  assert.deepEqual(call('甲😀乙'), {
    ok: true,
    signals: [{ kind: 'intention', order: 1, quote: '甲😀乙' }],
  });
  assert.deepEqual(call('甲\r乙'), {
    ok: true,
    signals: [{ kind: 'intention', order: 1, quote: '甲\n乙' }],
  });
});

test('I21 标识/人名须 ≤200 单元、无边缘空白/控制符/孤立代理项，throughOrder 须正安全整数', () => {
  const { index } = mainFixture();
  const baseSignal = sig(index, 'H1', '标识边界原句。');
  const input = overrides => ({
    index, branchId: 'M', throughOrder: 3, actor: '甲', signals: [baseSignal], ...overrides,
  });

  // 200 单元整是合法上界（201 在下面的负例里为 invalid）。
  const longActor = '甲'.repeat(200);
  const longSignal = sig(index, 'H1', '长人名原句。', { actor: longActor });
  assert.deepEqual(locateReturnSignals(input({ actor: longActor, signals: [longSignal] })), {
    ok: true,
    signals: [{ kind: 'intention', order: 1, quote: '长人名原句。' }],
  });

  const badLabels = [
    '', ' 甲', '甲 ', '\t甲', '甲\n', '\u3000甲', '甲\u00A0', '甲'.repeat(201),
    '甲\u0000乙', '甲\u001F乙', '甲\u007F乙', '甲\u009F乙', '甲\u2028乙', '甲\u2029乙',
    '甲\uD83D乙', '甲\uDE00乙', '\uD800', '\uDC00', '甲\n乙', '甲\t乙',
  ];
  for (const bad of badLabels) {
    assertFailure(locateReturnSignals(input({ actor: bad })), 'invalid');
    assertFailure(locateReturnSignals(input({ branchId: bad })), 'invalid');
    assertFailure(locateReturnSignals(input({ signals: [sig(index, 'H1', '原句。', { actor: bad })] })), 'invalid');
    assertFailure(locateReturnSignals(input({ signals: [sig(index, 'H1', '原句。', { branchId: bad })] })), 'invalid');
    const basis = { chapterId: bad, revisionId: revAt(index, 'H1'), quote: '原句。' };
    assertFailure(locateReturnSignals(input({ signals: [sig(index, 'H1', '原句。', { basis })] })), 'invalid');
  }

  for (const badOrder of [
    0, -1, 1.5, NaN, Infinity, -Infinity, '2', null, true, 2n,
    9007199254740992, Number.MAX_SAFE_INTEGER + 1, new Number(2), undefined,
  ]) {
    assertFailure(locateReturnSignals(input({ throughOrder: badOrder })), 'invalid');
  }
  // 正安全整数但不存在该截止章：是 scope 而不是 invalid。
  assertFailure(locateReturnSignals(input({ throughOrder: Number.MAX_SAFE_INTEGER })), 'scope');
});

test('I22 index 缺失或 branches/chapters 非数组是 invalid；无关杂项与额外键容错跳过', () => {
  const index = mainFixture().index;
  const signals = [sig(index, 'H1', '索引原句。')];
  const input = indexValue => ({ index: indexValue, branchId: 'M', throughOrder: 3, actor: '甲', signals });
  for (const bad of [
    undefined, null, 1, 'index', [], {}, { branches: [] }, { chapters: [] },
    { branches: {}, chapters: [] }, { branches: [], chapters: {} },
    { branches: null, chapters: null }, { branches: 'M', chapters: [] },
  ]) {
    assertFailure(locateReturnSignals(input(bad)), 'invalid');
  }

  // 真的解析出索引后，只追加无关坏项、额外键与数组附键；数组字段不按业务键封闭。
  const raw = JSON.parse(JSON.stringify(rawProject([
    chapter('H1', 'M', 1, '第一章：容错。'),
    chapter('H2', 'M', 2, '第二章：容错。'),
    chapter('H3', 'M', 3, '第三章：容错。'),
  ])));
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.errors.join('；'));
  const tolerated = parsed.index;
  tolerated.extra = { note: '无关' };
  tolerated.branches.unshift(null, 7, { id: 42 }, { id: 'X' });
  tolerated.branches.push({ id: 'Y', title: '无章支线', dir: 'book/Y', extra: true });
  tolerated.chapters.unshift(null, 'junk', { id: 'J1', branchId: 'M' }, { id: 'Z1', branchId: 'Y', order: '3' });
  tolerated.chapters.push(
    { id: 'J2', branchId: 'M', order: 3.5, revisionId: 1 },
    { id: 'J3', branchId: 'M', order: 1, revisionId: 'sha256:bad' },
  );
  tolerated.chapters.extra = 'attached';
  const toleratedSignal = {
    kind: 'feeling',
    actor: '甲',
    branchId: 'M',
    basis: { chapterId: 'H2', revisionId: revAt(parsed.index, 'H2'), quote: '容错原句。' },
  };
  assert.deepEqual(locateReturnSignals({
    index: tolerated, branchId: 'M', throughOrder: 3, actor: '甲', signals: [toleratedSignal],
  }), {
    ok: true,
    signals: [{ kind: 'feeling', order: 2, quote: '容错原句。' }],
  });

  // index 本体也不要求是封闭的普通对象：空原型、带额外键的数据对象仍容错可读。
  const looseIndex = Object.assign(Object.create(null), {
    branches: index.branches,
    chapters: index.chapters,
  });
  looseIndex.unrelated = true;
  assert.deepEqual(locateReturnSignals({
    index: looseIndex, branchId: 'M', throughOrder: 3, actor: '甲',
    signals: [sig(index, 'H1', '松索引原句。')],
  }), {
    ok: true,
    signals: [{ kind: 'intention', order: 1, quote: '松索引原句。' }],
  });
});
