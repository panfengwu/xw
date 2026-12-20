/**
 * 全线 04B A 线：构思更新的边界、规模与恶意输入（正反例）。
 *
 * 覆盖：允许键/普通对象约束、getter 与原型污染不触发、各处上限到限/越限、
 * 分类数组形状、文本归一与判重、错型字段、单行主角名、上一版状态被篡改、
 * reserved 包含判定门槛、拒绝不回显敏感正文。
 * 全部合成短句见 tests/support/full04b-a-fixture.mjs（自造材料，不取自任何真实作品或样本答案）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FULL04B_CONCEPTION_LIMITS as LIMITS,
  applyFull04bConception,
  full04bConceptionMissing,
} from '../dist/application/full04b-a-conception.js';
import {
  S,
  assertNoLeak,
  fail,
  ok,
} from './support/full04b-a-fixture.mjs';

test('A-限01 update 必须是普通对象：未知键/符号键/类实例/原型对象/污染载荷皆 invalid，且不回显', () => {
  for (const bad of [undefined, null, [], 'x', 42, true, () => {}]) {
    fail(applyFull04bConception(null, bad), 'invalid');
  }

  const unknown = fail(
    applyFull04bConception(null, { unknownKey: 'SECRET-TOKEN-9f3a', premise: '可公开的前提' }),
    'invalid',
  );
  assertNoLeak(unknown, ['SECRET-TOKEN-9f3a', '可公开的前提', 'unknownKey']);

  const secretKey = 'SECRET-KEY-7b21';
  const secretValue = '秘密正文-不应回显';
  const unknown2 = fail(applyFull04bConception(null, { [secretKey]: secretValue }), 'invalid');
  assertNoLeak(unknown2, [secretKey, secretValue]);

  // 符号键
  const withSymbol = { intent: 'discuss' };
  withSymbol[Symbol('note')] = 1;
  fail(applyFull04bConception(null, withSymbol), 'invalid');

  // 类实例 / 自定义原型
  class Draft {
    constructor() {
      this.intent = 'discuss';
    }
  }
  fail(applyFull04bConception(null, new Draft()), 'invalid');
  fail(applyFull04bConception(null, Object.create({ intent: 'discuss' })), 'invalid');

  // __proto__ 载荷：JSON.parse 产生自有键 __proto__，既非允许键，也不污染全局原型
  const polluted = JSON.parse('{"__proto__":{"fixed":["被塞进去的"]},"intent":"discuss"}');
  fail(applyFull04bConception(null, polluted), 'invalid');
  assert.equal(Object.prototype.fixed, undefined);
  assert.equal(({}).fixed, undefined);

  // constructor / prototype 等键同样只是未知键
  fail(applyFull04bConception(null, { constructor: { prototype: { fixed: ['x'] } } }), 'invalid');
  fail(applyFull04bConception(null, { prototype: { fixed: ['x'] } }), 'invalid');

  // null 原型的普通对象可以用；冻结的普通对象可读
  const nullProto = Object.create(null);
  nullProto.intent = 'prose';
  const fromNullProto = ok(applyFull04bConception(null, nullProto));
  assert.equal(fromNullProto.intent, 'prose');
  assert.equal(fromNullProto.revision, 1);
  const fromFrozen = ok(applyFull04bConception(null, Object.freeze({ intent: 'discuss' })));
  assert.equal(fromFrozen.intent, 'discuss');
});

test('A-限02 取值器不触发：顶层/嵌套 getter、数组下标 getter 皆 invalid，访问计数为 0', () => {
  let touched = 0;

  const top = { intent: 'discuss' };
  Object.defineProperty(top, 'fixed', {
    enumerable: true,
    get() {
      touched += 1;
      return [S.fixedA];
    },
  });
  fail(applyFull04bConception(null, top), 'invalid');
  assert.equal(touched, 0);

  const nestedDirection = { direction: {} };
  Object.defineProperty(nestedDirection.direction, 'text', {
    enumerable: true,
    get() {
      touched += 1;
      return S.directionText;
    },
  });
  fail(applyFull04bConception(null, nestedDirection), 'invalid');
  assert.equal(touched, 0);

  const nestedProtagonist = { protagonist: { name: S.protagonist } };
  Object.defineProperty(nestedProtagonist.protagonist, 'basis', {
    enumerable: true,
    get() {
      touched += 1;
      return 'author';
    },
  });
  fail(applyFull04bConception(null, nestedProtagonist), 'invalid');
  assert.equal(touched, 0);

  const arrayGetter = ['占位'];
  Object.defineProperty(arrayGetter, '0', {
    enumerable: true,
    configurable: true,
    get() {
      touched += 1;
      return '被读到的';
    },
  });
  fail(applyFull04bConception(null, { fixed: arrayGetter }), 'invalid');
  assert.equal(touched, 0);

  // 继承来的 getter 也不触发（先因原型不是普通对象被拒）
  let inheritedTouched = 0;
  const proto = {
    get intent() {
      inheritedTouched += 1;
      return 'discuss';
    },
  };
  fail(applyFull04bConception(null, Object.create(proto)), 'invalid');
  assert.equal(inheritedTouched, 0);

  // 会抛异常的 Proxy 也只得到 invalid，不把异常或异常文本抛给调用方
  const throwing = new Proxy({}, {
    ownKeys() {
      throw new Error('秘密栈-不可外泄');
    },
  });
  let result;
  assert.doesNotThrow(() => {
    result = applyFull04bConception(null, throwing);
  });
  fail(result, 'invalid');
  assertNoLeak(result, ['秘密栈-不可外泄']);
});

test('A-限03 上限：各处到限可收、越 1 即 limit；长度按码点计，超大数组先按条数拒', () => {
  assert.deepEqual({ ...LIMITS }, {
    premise: 4000,
    directionText: 2000,
    directionAside: 400,
    focus: 200,
    categoryItems: 64,
    categoryItem: 400,
    protagonistName: 80,
  });

  // premise
  ok(applyFull04bConception(null, { premise: '甲'.repeat(LIMITS.premise) }));
  fail(applyFull04bConception(null, { premise: '甲'.repeat(LIMITS.premise + 1) }), 'limit');
  // 按码点计：4000 个“𠮷”（UTF-16 长 8000）仍在上限内，4001 个越限
  ok(applyFull04bConception(null, { premise: '𠮷'.repeat(LIMITS.premise) }));
  fail(applyFull04bConception(null, { premise: '𠮷'.repeat(LIMITS.premise + 1) }), 'limit');

  // direction.text / whyNow / uncertain
  ok(applyFull04bConception(null, { direction: { text: '乙'.repeat(LIMITS.directionText) } }));
  fail(applyFull04bConception(null, { direction: { text: '乙'.repeat(LIMITS.directionText + 1) } }), 'limit');
  ok(applyFull04bConception(null, { direction: { text: '短句', whyNow: '丙'.repeat(LIMITS.directionAside) } }));
  fail(
    applyFull04bConception(null, { direction: { text: '短句', whyNow: '丙'.repeat(LIMITS.directionAside + 1) } }),
    'limit',
  );
  ok(applyFull04bConception(null, { direction: { text: '短句', uncertain: '丁'.repeat(LIMITS.directionAside) } }));
  fail(
    applyFull04bConception(null, { direction: { text: '短句', uncertain: '丁'.repeat(LIMITS.directionAside + 1) } }),
    'limit',
  );

  // focus
  ok(applyFull04bConception(null, { focus: '戊'.repeat(LIMITS.focus) }));
  fail(applyFull04bConception(null, { focus: '戊'.repeat(LIMITS.focus + 1) }), 'limit');

  // protagonist.name
  ok(applyFull04bConception(null, {
    protagonist: { name: '己'.repeat(LIMITS.protagonistName), basis: 'delegated' },
  }));
  fail(applyFull04bConception(null, {
    protagonist: { name: '己'.repeat(LIMITS.protagonistName + 1), basis: 'delegated' },
  }), 'limit');

  // 分类条目长度
  ok(applyFull04bConception(null, { fixed: ['庚'.repeat(LIMITS.categoryItem)] }));
  fail(applyFull04bConception(null, { fixed: ['庚'.repeat(LIMITS.categoryItem + 1)] }), 'limit');

  // 分类条数 64 可收 / 65 越限
  const sixtyFour = Array.from({ length: LIMITS.categoryItems }, (_v, i) => `第${i + 1}条`);
  const full = ok(applyFull04bConception(null, { delegated: sixtyFour }));
  assert.equal(full.delegated.length, 64);
  fail(applyFull04bConception(null, { delegated: [...sixtyFour, '第65条'] }), 'limit');

  // 超大/稀疏数组先按条数上限拒绝（不逐项遍历）
  const huge = [];
  huge.length = 1_000_000;
  fail(applyFull04bConception(null, { fixed: huge }), 'limit');
  fail(applyFull04bConception(null, { fixed: new Array(LIMITS.categoryItems + 1) }), 'limit');
});

test('A-限04 分类数组形状：非数组、稀疏、额外属性、非字符串项、空项/纯标点项 → invalid', () => {
  fail(applyFull04bConception(null, { fixed: '一句' }), 'invalid');
  fail(applyFull04bConception(null, { fixed: null }), 'invalid');
  fail(applyFull04bConception(null, { fixed: [1] }), 'invalid');
  fail(applyFull04bConception(null, { fixed: [''] }), 'invalid');
  fail(applyFull04bConception(null, { fixed: ['   '] }), 'invalid');
  fail(applyFull04bConception(null, { fixed: ['……'] }), 'invalid');
  fail(applyFull04bConception(null, { fixed: ['。，！？'] }), 'invalid');

  // 稀疏数组（空位）
  fail(applyFull04bConception(null, { fixed: [, '有洞'] }), 'invalid');
  const sparse = [];
  sparse[2] = '有洞';
  fail(applyFull04bConception(null, { fixed: sparse }), 'invalid');

  // 数组上另挂属性 / 符号键
  const extra = ['正常一条'];
  extra.extra = '额外属性';
  fail(applyFull04bConception(null, { fixed: extra }), 'invalid');
  const withSymbol = ['正常一条'];
  withSymbol[Symbol('x')] = '符号';
  fail(applyFull04bConception(null, { fixed: withSymbol }), 'invalid');

  // 冻结数组照常可读
  const frozen = ok(applyFull04bConception(null, { fixed: Object.freeze(['正常一条']) }));
  assert.deepEqual(frozen.fixed, ['正常一条']);
});

test('A-限05 文本归一与判重：条目显式 trim / CRLF→LF，标点空白大小写全半角不参与比较', () => {
  const s = ok(applyFull04bConception(null, {
    premise: '  窑上的人都嘴硬。  ',
    fixed: ['  知微是陶家长女。  ', '乙句\r\n第二行'],
    focus: '  从开窑那刻切入  ',
    direction: { text: '  先写开窑  ', whyNow: '', uncertain: '   ' },
    protagonist: { name: '  陶知微  ', basis: 'delegated' },
  }));
  assert.equal(s.premise, '窑上的人都嘴硬。');
  assert.deepEqual(s.fixed, ['知微是陶家长女。', '乙句\n第二行']);
  assert.equal(s.focus, '从开窑那刻切入');
  assert.deepEqual(s.direction, { text: '先写开窑', origin: 'writer' });
  assert.equal('whyNow' in s.direction, false);
  assert.equal('uncertain' in s.direction, false);
  assert.equal(s.protagonist, '陶知微');
  assert.equal(s.protagonistBasis, 'delegated');

  // 同类重复（标点 / 空白 / 大小写 / 全半角差异）→ conflict
  fail(applyFull04bConception(null, { fixed: ['甲句。', '甲句'] }), 'conflict');
  fail(applyFull04bConception(null, { delegated: ['A B', 'ab'] }), 'conflict');
  fail(applyFull04bConception(null, { tentative: ['ＭＭ', 'mm'] }), 'conflict');

  // 跨类重复 → conflict
  fail(applyFull04bConception(null, { fixed: ['一缸布，先别动。'], delegated: ['一缸布先别动'] }), 'conflict');
  fail(applyFull04bConception(null, { unrevealed: ['Ｋｅｙ：旧案'], reserved: ['key 旧案'] }), 'conflict');

  // 只是句式相近、并不相同，不误判
  const distinct = ok(applyFull04bConception(null, { fixed: ['先晾白的。'], delegated: ['先晾蓝的。'] }));
  assert.equal(distinct.fixed.length, 1);
  assert.equal(distinct.delegated.length, 1);

  // 空白 premise / focus 视同清空（null），不是错误
  const blank = ok(applyFull04bConception(null, { premise: '   \n  ', focus: '   ' }));
  assert.equal(blank.premise, null);
  assert.equal(blank.focus, null);
});

test('A-限06 字段错型一律 invalid；顶层 undefined 视同未提供；null 的 authorChanged 不授权', () => {
  fail(applyFull04bConception(null, { intent: 'plot' }), 'invalid');
  fail(applyFull04bConception(null, { intent: 1 }), 'invalid');
  fail(applyFull04bConception(null, { premise: 3 }), 'invalid');
  fail(applyFull04bConception(null, { direction: '先写开窑' }), 'invalid');
  fail(applyFull04bConception(null, { direction: {} }), 'invalid');
  fail(applyFull04bConception(null, { direction: { text: '   ' } }), 'invalid');
  fail(applyFull04bConception(null, { direction: { text: '先写开窑', origin: 'reader' } }), 'invalid');
  fail(applyFull04bConception(null, { direction: { text: '先写开窑', whyNow: 5 } }), 'invalid');
  fail(applyFull04bConception(null, { direction: { text: '先写开窑', extra: 'x' } }), 'invalid');
  fail(applyFull04bConception(null, { focus: 5 }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: S.protagonist }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: S.protagonist } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: S.protagonist, basis: 'writer' } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: S.protagonist, basis: 'author', extra: 1 } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: 5, basis: 'author' } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: '', basis: 'author' } }), 'invalid');
  fail(applyFull04bConception(null, { authorChanged: 'yes' }), 'invalid');
  fail(applyFull04bConception(null, { authorChanged: 1 }), 'invalid');
  fail(applyFull04bConception(null, { fixed: ['正常'], delegated: '乙' }), 'invalid');

  // 顶层值为 undefined 视同未提供（可选参数常这样透传）
  const undefinedFields = ok(applyFull04bConception(null, {
    intent: undefined,
    premise: undefined,
    fixed: undefined,
    direction: undefined,
    focus: undefined,
    protagonist: undefined,
    authorChanged: undefined,
  }));
  assert.equal(undefinedFields.intent, 'discuss');
  assert.deepEqual(undefinedFields.fixed, []);
  assert.equal(undefinedFields.direction, null);

  // 显式 null 的 authorChanged 视同未给：不能借它清空作者已定主角
  const named = ok(applyFull04bConception(null, { protagonist: { name: S.protagonist, basis: 'author' } }));
  fail(applyFull04bConception(named, { protagonist: null, authorChanged: null }), 'conflict');
});

test('A-限07 protagonist.name 单行：内部换行/制表/控制字符 invalid，首尾普通空白可 trim', () => {
  fail(applyFull04bConception(null, { protagonist: { name: '陶\n知微', basis: 'author' } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: '陶\r知微', basis: 'author' } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: '陶\t知微', basis: 'author' } }), 'invalid');
  fail(applyFull04bConception(null, { protagonist: { name: '陶\u0000知微', basis: 'author' } }), 'invalid');

  const okName = ok(applyFull04bConception(null, { protagonist: { name: ' 陶知微 ', basis: 'author' } }));
  assert.equal(okName.protagonist, '陶知微');

  // 作者已定后的换名保护按 trim 后精确比较，不靠去标点猜“同名”
  fail(applyFull04bConception(okName, { protagonist: { name: '陶知微。', basis: 'delegated' } }), 'conflict');
});

test('A-限08 上一版状态被篡改则 invalid/conflict；另挂的标注字段被忽略', () => {
  const s = ok(applyFull04bConception(null, {
    intent: 'discuss',
    premise: S.premise,
    protagonist: { name: S.protagonist, basis: 'author' },
    fixed: [S.fixedA, S.fixedB],
    delegated: [S.delegatedA],
    reserved: [S.reservedA],
    unrevealed: [S.unrevealedA],
    tentative: [S.tentativeA],
  }));

  fail(applyFull04bConception('不是状态', {}), 'invalid');
  fail(applyFull04bConception([], {}), 'invalid');
  fail(applyFull04bConception({ ...s, revision: -1 }, {}), 'invalid');
  fail(applyFull04bConception({ ...s, revision: 1.5 }, {}), 'invalid');
  fail(applyFull04bConception({ ...s, revision: '2' }, {}), 'invalid');
  fail(applyFull04bConception({ ...s, intent: 'plot' }, {}), 'invalid');
  fail(applyFull04bConception({ ...s, protagonist: null, protagonistBasis: 'author' }, {}), 'invalid');
  fail(applyFull04bConception({ ...s, protagonist: '阿棠', protagonistBasis: null }, {}), 'invalid');
  fail(applyFull04bConception({ ...s, fixed: [...s.fixed, ...s.reserved] }, {}), 'conflict');
  fail(applyFull04bConception({ ...s, tentative: [S.reservedA] }, {}), 'conflict');
  fail(applyFull04bConception({ ...s, revision: Number.MAX_SAFE_INTEGER }, {}), 'limit');

  // 调用方在状态旁挂了标注（missing 等）时，只认契约字段并产出纯新状态
  const annotated = { ...s, missing: ['protagonist'], note: 'lead annotation' };
  const next = ok(applyFull04bConception(annotated, { focus: S.focusB }));
  assert.equal(next.revision, s.revision + 1);
  assert.equal('missing' in next, false);
  assert.equal('note' in next, false);
  assert.deepEqual(next.fixed, s.fixed);
  assert.equal(next.focus, S.focusB);
});

test('A-限09 reserved 包含判定的门槛：整段被包含且 ≥4 码点才拒，短巧合不误杀；相等不受门槛限制', () => {
  const s = ok(applyFull04bConception(null, { reserved: [S.reservedA], intent: 'discuss' }));

  // “开窑”确实连续出现在“离开窑上”里，但只有 2 码点：作为暂想不误杀
  const two = ok(applyFull04bConception(s, { tentative: ['开窑'] }));
  assert.deepEqual(two.tentative, ['开窑']);
  // “开窑上”3 码点、被保留项包含：仍未到门槛
  const three = ok(applyFull04bConception(s, { tentative: ['开窑上'] }));
  assert.deepEqual(three.tentative, ['开窑上']);
  // “离开窑上”4 码点、被保留项包含 → 抢答，拒
  fail(applyFull04bConception(s, { tentative: ['离开窑上'] }), 'conflict');

  // 相等不受 4 码点门槛限制：很短的保留项被整句照抄也 conflict
  const shortReserved = ok(applyFull04bConception(null, { reserved: ['去留未定？'] }));
  fail(applyFull04bConception(shortReserved, { tentative: ['去，留未定'] }), 'conflict');
  const twoChar = ok(applyFull04bConception(null, { reserved: ['去留'] }));
  fail(applyFull04bConception(twoChar, { tentative: ['去留'] }), 'conflict');
  // 短保留项出现在更长的话里且不整段相等：不误杀
  const longer = ok(applyFull04bConception(twoChar, { tentative: ['她心里还在想去留之外的事'] }));
  assert.deepEqual(longer.tentative, ['她心里还在想去留之外的事']);
});

test('A-限10 拒绝不回显敏感正文：超限/冲突/错型/未知键的 message 只给字段、序号与上限', () => {
  const secret = '绝密配方-丁未年-第玖缸';

  const over = fail(applyFull04bConception(null, { premise: secret.repeat(500) }), 'limit');
  assertNoLeak(over, [secret, '绝密配方', '丁未年']);
  const overItem = fail(applyFull04bConception(null, { fixed: [secret.repeat(40)] }), 'limit');
  assertNoLeak(overItem, [secret, '绝密配方']);
  const conflict = fail(applyFull04bConception(null, { fixed: [secret], reserved: [`${secret}。`] }), 'conflict');
  assertNoLeak(conflict, [secret, '绝密配方']);
  const typeErr = fail(applyFull04bConception(null, { direction: { text: secret, whyNow: 7 } }), 'invalid');
  assertNoLeak(typeErr, [secret, '绝密配方']);
  const badKey = fail(applyFull04bConception(null, { [secret]: secret }), 'invalid');
  assertNoLeak(badKey, [secret, '绝密配方']);
});

test('A-限11 missing 提醒只读 intent 与 protagonist：discuss 不要求人，prose/scene 缺主角只报 protagonist', () => {
  assert.deepEqual(full04bConceptionMissing({ intent: 'discuss', protagonist: null }), []);
  assert.deepEqual(full04bConceptionMissing({ intent: 'prose', protagonist: null }), ['protagonist']);
  assert.deepEqual(full04bConceptionMissing({ intent: 'scene', protagonist: null }), ['protagonist']);
  assert.deepEqual(full04bConceptionMissing({ intent: 'prose', protagonist: '   ' }), ['protagonist']);
  assert.deepEqual(full04bConceptionMissing({ intent: 'prose', protagonist: S.protagonist }), []);
  assert.deepEqual(full04bConceptionMissing({ intent: 'scene', protagonist: S.protagonist }), []);
  assert.deepEqual(full04bConceptionMissing({ intent: 'discuss', protagonist: S.protagonist }), []);
});
