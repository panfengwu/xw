/**
 * P｜精确试改一处（并行 12）的行为测试。
 *
 * 只导入真实编译产物 ../dist/domain/revision-edit.js（并对照 ../dist/domain/preview-location.js），
 * 不读任务附件、磁盘、网络或任何真实作品；全部输入都是在测试里拼出的合成短串（长度边界用重复字符）。
 * 覆盖：精确形状/不触发 getter、普通与空原型、UTF-16、相邻重叠、跨行换行、空串删除、相同替换、
 * 字面美元符、组合字符不归一、长度上限（旧章/拟稿/quote/replacement）、失败统一两键且无回显。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as editModule from '../dist/domain/revision-edit.js';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';

const { proposeSingleEdit } = editModule;
const OK_KEYS = ['editLine', 'ok', 'proposedText'];
const FAIL_KEYS = ['code', 'ok'];
const FAILURE_CODES = ['invalid', 'limit', 'missing', 'multiple'];

/** 断言成功结果精确三键、同步返回、行号为正安全整数，并与预期拟稿/起点行完全一致。 */
function ok(input, proposedText, editLine) {
  const result = proposeSingleEdit(input);
  assert.equal(typeof result, 'object');
  assert.equal(result === null, false);
  assert.equal(result instanceof Promise, false, 'proposeSingleEdit 必须是同步函数，不得返回 Promise');
  assert.equal('then' in result, false, '成功结果不得带 then');
  assert.deepEqual(Object.keys(result).sort(), OK_KEYS);
  assert.equal(result.ok, true);
  assert.equal(typeof result.proposedText, 'string');
  assert.equal(Number.isSafeInteger(result.editLine) && result.editLine >= 1, true);
  assert.deepEqual(result, { ok: true, proposedText, editLine });
  return result;
}

/** 断言失败统一两键、同步返回、码在 P 的合法集合内，并与预期码完全一致。 */
function bad(input, code) {
  const result = proposeSingleEdit(input);
  assert.equal(typeof result, 'object');
  assert.equal(result === null, false);
  assert.equal(result instanceof Promise, false, '失败也必须同步返回普通对象');
  assert.equal('then' in result, false, '失败结果不得带 then');
  assert.deepEqual(Object.keys(result).sort(), FAIL_KEYS);
  assert.equal(FAILURE_CODES.includes(result.code), true, `失败码不在约定集合内：${result.code}`);
  assert.deepEqual(result, { ok: false, code });
  return result;
}

/** 记录输入对象自身的键、原型与数据描述符，用于核对函数没有改写输入。 */
function snapshot(input) {
  return {
    proto: Object.getPrototypeOf(input),
    names: Object.getOwnPropertyNames(input),
    symbols: Object.getOwnPropertySymbols(input),
    descriptors: Object.getOwnPropertyNames(input).map(name => [name, Object.getOwnPropertyDescriptor(input, name)]),
  };
}

function assertUntouched(input, before) {
  assert.equal(Object.getPrototypeOf(input), before.proto, '原型不得被改写');
  assert.deepEqual(Object.getOwnPropertyNames(input), before.names, '自有键不得增删或重排');
  assert.deepEqual(Object.getOwnPropertySymbols(input), before.symbols, 'symbol 键不得变化');
  for (const [name, descriptor] of before.descriptors) {
    const now = Object.getOwnPropertyDescriptor(input, name);
    assert.equal(now.enumerable, descriptor.enumerable, `${name} 的 enumerable 不得变化`);
    assert.equal(now.writable, descriptor.writable, `${name} 的 writable 不得变化`);
    assert.equal(now.configurable, descriptor.configurable, `${name} 的 configurable 不得变化`);
    assert.equal(Object.is(now.value, descriptor.value), true, `${name} 的值不得变化`);
    assert.equal('get' in now, false, `${name} 不得被改成访问器`);
  }
}

/* ------------------------------------------------------------------ */
/* P01 唯一导出、同步、编号示例、结果新建、不改输入                      */
/* ------------------------------------------------------------------ */

test('P01 唯一导出与编号示例：成功精确三键、同步、不改冻结输入、每次返回新对象', () => {
  assert.deepEqual(Object.keys(editModule).sort(), ['proposeSingleEdit'], '模块只能有唯一运行时导出');
  assert.equal(typeof proposeSingleEdit, 'function');
  assert.equal(proposeSingleEdit.length, 1, '只接收一个 input 参数');

  const input = Object.freeze({ text: 'AA\nBB\nCC\n', quote: 'BB', replacement: 'X\nCC' });
  const before = snapshot(input);
  const first = ok(input, 'AA\nX\nCC\nCC\n', 2);
  assert.equal(Object.isFrozen(input), true);
  assertUntouched(input, before);

  // 同一输入重复调用各自新建结果，不共享可变对象。
  const second = ok(input, 'AA\nX\nCC\nCC\n', 2);
  assert.notEqual(second, first, '每次成功都应返回新对象');
  first.proposedText = '被改写';
  first.editLine = 999;
  first.ok = false;
  assert.deepEqual(ok(input, 'AA\nX\nCC\nCC\n', 2), { ok: true, proposedText: 'AA\nX\nCC\nCC\n', editLine: 2 });
  assert.equal(input.text, 'AA\nBB\nCC\n', '旧文来源不得被改写');
  assert.equal(input.quote, 'BB');
  assert.equal(input.replacement, 'X\nCC');
});

/* ------------------------------------------------------------------ */
/* P02 UTF-16：偏移按单元、行号按 LF，editLine 是替换前起点             */
/* ------------------------------------------------------------------ */

test('P02 UTF-16：表情占两个单元，editLine 按替换前起点行计而非偏移', () => {
  // 表情在命中之前：命中起点是 UTF-16 偏移 2、第 1 行；结果仍按下标切片。
  ok({ text: '😀甲\r\n乙\r\n甲', quote: '甲\r\n乙', replacement: '丙\r\n丁' }, '😀丙\n丁\n甲', 1);
  assert.deepEqual(locatePreviewBasis('😀甲\n乙\n甲', '甲\n乙'), {
    match: 'unique',
    points: [{ offset: 2, line: 1 }],
    more: false,
  });

  // 表情与 CRLF 之后：偏移 3、第 2 行。
  ok({ text: '😀\r\n甲\n乙', quote: '甲\n乙', replacement: 'X' }, '😀\nX', 2);
  assert.deepEqual(locatePreviewBasis('😀\n甲\n乙', '甲\n乙'), {
    match: 'unique',
    points: [{ offset: 3, line: 2 }],
    more: false,
  });

  // 同一行内的表情不改变行号；表情本身也能作为 quote 的正确代理对。
  ok({ text: '😀甲', quote: '甲', replacement: '乙' }, '😀乙', 1);
  ok({ text: '😀\r\n甲', quote: '甲', replacement: '乙' }, '😀\n乙', 2);
  ok({ text: '前😀后', quote: '😀', replacement: '😀😀' }, '前😀😀后', 1);
});

/* ------------------------------------------------------------------ */
/* P03 相邻重叠：必须计入重叠起点，不能悄悄挑第一处                       */
/* ------------------------------------------------------------------ */

test('P03 相邻与重叠：按 locatePreviewBasis 计重叠起点，多处一律 multiple 且不挑第一处', () => {
  const cases = [
    ['AAA', 'AA', [0, 1], false],
    ['AAAA', 'AAA', [0, 1], false],
    ['ABABA', 'ABA', [0, 2], false],
    ['ABAB', 'AB', [0, 2], false],
    ['甲甲甲', '甲甲', [0, 1], false],
    ['AAAAAA', 'AA', [0, 1, 2], true],
  ];
  for (const [text, quote, offsets, more] of cases) {
    const spot = locatePreviewBasis(text, quote);
    assert.equal(spot.match, 'multiple', `${text} / ${quote} 应是多处`);
    assert.deepEqual(spot.points.map(point => point.offset), offsets, '旧定位器必须计入重叠起点');
    assert.equal(spot.more, more);
    const result = bad({ text, quote, replacement: '！' }, 'multiple');
    assert.equal('proposedText' in result, false, 'multiple 不得回传拟稿');
    assert.equal('editLine' in result, false, 'multiple 不得猜行号');
  }

  // 不重叠的相邻多处同样不得选第一处。
  bad({ text: '甲甲甲甲', quote: '甲甲', replacement: '乙' }, 'multiple');
  bad({ text: 'ABCABC', quote: 'ABC', replacement: 'X' }, 'multiple');

  // 仅一处时仍可成功（'AB' 只在偏移 1 出现）。
  ok({ text: 'AAB', quote: 'AB', replacement: 'X' }, 'AX', 1);
});

/* ------------------------------------------------------------------ */
/* P04 仅一处：首/中/末行，行号取替换前起点                             */
/* ------------------------------------------------------------------ */

test('P04 仅一处：首行、中段、末行按替换前起点报行号，不多换也不少换', () => {
  ok({ text: '甲\n乙\n丙', quote: '乙', replacement: '丁' }, '甲\n丁\n丙', 2);
  ok({ text: '首\n中\n尾', quote: '首', replacement: '开\n始' }, '开\n始\n中\n尾', 1);
  ok({ text: '首\n中\n尾', quote: '尾', replacement: '结' }, '首\n中\n结', 3);
  ok({ text: '甲乙\n乙甲\n甲', quote: '乙甲', replacement: 'X' }, '甲乙\nX\n甲', 2);
  // 整章恰好等于原句时，唯一命中、替换成功（结果非空白）。
  ok({ text: 'AAAA', quote: 'AAAA', replacement: 'X' }, 'X', 1);
  ok({ text: '前后', quote: '前后', replacement: '前' }, '前', 1);
  // 多行命中只替换这一处，起点行号按替换前计。
  ok({ text: '首\n甲\n乙\n尾\n甲', quote: '甲\n乙', replacement: '合' }, '首\n合\n尾\n甲', 2);
});

/* ------------------------------------------------------------------ */
/* P05 跨行与换行规范：LF/CRLF/单 CR 统一为 LF，tab 与尾换行保留          */
/* ------------------------------------------------------------------ */

test('P05 跨行与换行规范：三者 CRLF/单 CR 都变 LF，不裁边、不吞 tab 与原有尾换行', () => {
  ok({ text: '一\r\n二\r三\n四', quote: '二\r\n三', replacement: 'X\r\nY\rZ' }, '一\nX\nY\nZ\n四', 2);
  ok({ text: '一\r\n二\r三\n四', quote: '二\n三', replacement: '合' }, '一\n合\n四', 2);
  ok({ text: '一\r\n二\r三\n四', quote: '二\r三', replacement: '合' }, '一\n合\n四', 2);
  // 命中前含 tab、结尾原有换行保留；不额外补结尾换行。
  ok({ text: 'P\t甲\r\n乙\r\n', quote: '甲\r\n乙', replacement: '丙' }, 'P\t丙\n', 1);
  // replacement 自带结尾换行时照字面加入，原有结尾换行仍在：不合并、不裁掉。
  ok({ text: '甲\n乙\n', quote: '乙', replacement: '丙\n' }, '甲\n丙\n\n', 2);
  // 引文内部 tab 允许且按字面匹配。
  ok({ text: '甲\t乙', quote: '甲\t乙', replacement: '丙' }, '丙', 1);

  // 对照旧定位器：跨行命中的起点 offset=2、line=2。
  assert.deepEqual(locatePreviewBasis('一\n二\n三\n四', '二\n三'), {
    match: 'unique',
    points: [{ offset: 2, line: 2 }],
    more: false,
  });
  // quote 的首尾空白（含换行）不允许，不能借旧定位器的 trim 放过。
  bad({ text: '甲\n乙', quote: '甲\r', replacement: '丙' }, 'invalid');
  bad({ text: '甲\n乙', quote: '\r\n甲', replacement: '丙' }, 'invalid');
});

/* ------------------------------------------------------------------ */
/* P06 空串删除：允许删一处；删空/仅剩空白 invalid，其他空白保留          */
/* ------------------------------------------------------------------ */

test('P06 空串删除：replacement 空串合法；整章删空或只余空白 invalid；其他空白照留', () => {
  ok({ text: '首\n乙\n尾', quote: '乙', replacement: '' }, '首\n\n尾', 2);
  ok({ text: '甲\r\n乙\r\n丙', quote: '乙', replacement: '' }, '甲\n\n丙', 2);
  ok({ text: '甲 乙 丙', quote: '乙 丙', replacement: '' }, '甲 ', 1);
  ok({ text: '甲\t乙', quote: '乙', replacement: '' }, '甲\t', 1);
  ok({ text: '甲\n乙\n', quote: '甲', replacement: '' }, '\n乙\n', 1);

  bad({ text: '甲乙', quote: '甲乙', replacement: '' }, 'invalid');
  bad({ text: '甲\n乙', quote: '甲\n乙', replacement: '' }, 'invalid');
  bad({ text: '甲\n乙\n', quote: '甲\n乙', replacement: '' }, 'invalid');
  bad({ text: '  甲  ', quote: '甲', replacement: '' }, 'invalid');
  bad({ text: '甲\n\n乙', quote: '甲\n\n乙', replacement: '' }, 'invalid');

  // 删除空串不得借“匹配两处”只删一处。
  bad({ text: '甲\n乙\n甲', quote: '甲', replacement: '' }, 'multiple');
});

/* ------------------------------------------------------------------ */
/* P07 相同替换：原字等于替换文字也允许；CRLF 旧文按 LF 输出              */
/* ------------------------------------------------------------------ */

test('P07 原字等于替换文：允许成功、不重新扫描新多处；旧文 CRLF 统一为 LF', () => {
  ok({ text: '甲\n乙\n', quote: '乙', replacement: '乙' }, '甲\n乙\n', 2);
  ok({ text: '甲\r\n乙\r\n', quote: '乙', replacement: '乙' }, '甲\n乙\n', 2);
  ok({ text: '甲甲乙', quote: '甲甲', replacement: '甲甲' }, '甲甲乙', 1);
  ok({ text: '甲\r\n乙', quote: '甲\n乙', replacement: '甲\r\n乙' }, '甲\n乙', 1);
  ok({ text: '甲\n乙\n甲', quote: '乙', replacement: '乙' }, '甲\n乙\n甲', 2);
  // 原句在原稿里本就不唯一时，即使替换文等于原字也必须 multiple。
  bad({ text: '甲甲', quote: '甲', replacement: '甲' }, 'multiple');
});

/* ------------------------------------------------------------------ */
/* P08 字面美元符：不得把 $&、$1 等当替换指令                            */
/* ------------------------------------------------------------------ */

test("P08 字面美元符：$&、$1、$$、$`、$'、$<name>、$0 都只作普通字符", () => {
  const literal = "$& $1 $$ $` $' $<name> $0";
  ok({ text: '甲\n乙\n丙', quote: '乙', replacement: literal }, '甲\n' + literal + '\n丙', 2);
  ok({ text: '甲\n乙\n丙', quote: '乙', replacement: '$&' }, '甲\n$&\n丙', 2);
  ok({ text: '甲$&乙', quote: '$&', replacement: '$1' }, '甲$1乙', 1);
  ok({ text: '甲$1乙', quote: '$1', replacement: '$$' }, '甲$$乙', 1);
  ok({ text: '甲\n乙', quote: '乙', replacement: "$`$'" }, "甲\n$`$'", 2);
});

/* ------------------------------------------------------------------ */
/* P09 普通/空原型/冻结对象、键序无关、不改输入、不共享可变结果            */
/* ------------------------------------------------------------------ */

test('P09 普通/空原型/冻结输入均可只读；键序无关、输入描述符不变、结果不共享', () => {
  const ordinary = { replacement: '丁', quote: '乙', text: '甲\n乙' };
  const before = snapshot(ordinary);
  const first = ok(ordinary, '甲\n丁', 2);
  assertUntouched(ordinary, before);
  const second = ok(ordinary, '甲\n丁', 2);
  assert.notEqual(second, first);
  first.proposedText = '被改写';
  first.editLine = 999;
  assert.deepEqual(ok(ordinary, '甲\n丁', 2), { ok: true, proposedText: '甲\n丁', editLine: 2 });
  assertUntouched(ordinary, before);

  const bare = Object.create(null);
  bare.text = '前甲后';
  bare.quote = '甲';
  bare.replacement = '乙';
  assert.equal(Object.getPrototypeOf(bare), null);
  const bareBefore = snapshot(bare);
  ok(bare, '前乙后', 1);
  assertUntouched(bare, bareBefore);

  const frozen = Object.freeze({ text: '甲\n乙', quote: '乙', replacement: '丙\n丁' });
  ok(frozen, '甲\n丙\n丁', 2);
  assert.equal(Object.isFrozen(frozen), true);
  assert.deepEqual(frozen, { text: '甲\n乙', quote: '乙', replacement: '丙\n丁' });
});

/* ------------------------------------------------------------------ */
/* P10 精确形状：非普通对象、缺键/多键、symbol、显式 undefined、非枚举     */
/* ------------------------------------------------------------------ */

test('P10 精确形状：只收普通或空原型对象上的可枚举自有数据三键；其余一律 invalid', () => {
  const exotic = [
    null,
    undefined,
    0,
    1,
    true,
    false,
    '',
    '甲',
    Symbol('甲'),
    1n,
    () => {},
    [],
    ['甲', '甲', '乙'],
    new Date(0),
    new Map(),
    /甲/u,
    new (class {
      constructor() {
        this.text = '甲';
        this.quote = '甲';
        this.replacement = '乙';
      }
    })(),
  ];
  for (const value of exotic) bad(value, 'invalid');

  bad({}, 'invalid');
  bad({ text: '甲', quote: '甲' }, 'invalid');
  bad({ quote: '甲', replacement: '乙' }, 'invalid');
  bad({ text: '甲', replacement: '乙' }, 'invalid');
  bad({ text: '甲', quote: '甲', replacement: '乙', extra: 1 }, 'invalid');
  bad({ text: '甲', quote: '甲', replacement: '乙', __proto__: { hidden: 1 } }, 'invalid');

  // 显式 undefined、错误类型、装箱字符串都不是字符串数据字段。
  bad({ text: '甲', quote: '甲', replacement: undefined }, 'invalid');
  bad({ text: undefined, quote: '甲', replacement: '乙' }, 'invalid');
  bad({ text: '甲', quote: '甲', replacement: null }, 'invalid');
  bad({ text: 1, quote: '甲', replacement: '乙' }, 'invalid');
  bad({ text: '甲', quote: null, replacement: '乙' }, 'invalid');
  bad({ text: '甲', quote: '甲', replacement: ['乙'] }, 'invalid');
  bad({ text: new String('甲'), quote: '甲', replacement: '乙' }, 'invalid');

  // 任何 symbol 键（含可枚举者）都拒绝。
  const withSymbol = { text: '甲', quote: '甲', replacement: '乙' };
  withSymbol[Symbol('额外键')] = 1;
  bad(withSymbol, 'invalid');

  // 非枚举的允许字段、非枚举的多余键都拒绝。
  const hidden = { text: '甲', quote: '甲', replacement: '乙' };
  Object.defineProperty(hidden, 'text', { value: '甲', enumerable: false });
  bad(hidden, 'invalid');
  const hiddenExtra = { text: '甲', quote: '甲', replacement: '乙' };
  Object.defineProperty(hiddenExtra, 'extra', { value: 1, enumerable: false });
  bad(hiddenExtra, 'invalid');

  // 继承来的字段不算自有数据字段；自定义原型不是普通对象。
  const inherited = Object.create({ text: '甲' });
  inherited.quote = '甲';
  inherited.replacement = '乙';
  bad(inherited, 'invalid');

  // 数组带命名键仍是数组。
  const arrayWithKeys = ['甲', '甲', '乙'];
  arrayWithKeys.text = '甲';
  arrayWithKeys.quote = '甲';
  arrayWithKeys.replacement = '乙';
  bad(arrayWithKeys, 'invalid');
});

/* ------------------------------------------------------------------ */
/* P11 访问器 / 抛错 getter / 抛错代理：不触发 getter、不泄漏异常或消息    */
/* ------------------------------------------------------------------ */

test('P11 访问器不触发：getter 零调用，抛错 getter 与抛错代理只转成 invalid 且不泄漏消息', () => {
  for (const key of ['text', 'quote', 'replacement']) {
    let calls = 0;
    const input = { text: '甲\n乙', quote: '甲', replacement: '乙' };
    Object.defineProperty(input, key, {
      enumerable: true,
      configurable: true,
      get() {
        calls += 1;
        return key === 'text' ? '甲\n乙' : key === 'quote' ? '甲' : '乙';
      },
    });
    const result = bad(input, 'invalid');
    assert.equal(calls, 0, `${key} 的 getter 不得被调用`);
    assert.equal(JSON.stringify(result).includes('getter'), false);
  }

  // 三个键都是会抛错的 getter：一个都不能被调用，异常和消息都不能漏出。
  let throws = 0;
  const evil = {};
  for (const key of ['text', 'quote', 'replacement']) {
    Object.defineProperty(evil, key, {
      enumerable: true,
      get() {
        throws += 1;
        throw new Error('秘密-getter');
      },
    });
  }
  const fromEvil = bad(evil, 'invalid');
  assert.equal(throws, 0);
  assert.equal(JSON.stringify(fromEvil).includes('秘密-getter'), false);

  // 反射陷阱抛错只转 invalid，不把异常对象、消息或堆栈交给调用方。
  const proxy = new Proxy(
    { text: '甲', quote: '甲', replacement: '乙' },
    { ownKeys() { throw new Error('秘密-ownKeys'); } },
  );
  const fromProxy = bad(proxy, 'invalid');
  assert.equal(JSON.stringify(fromProxy).includes('秘密-ownKeys'), false);

  // symbol 键上的会抛错 getter 也不能被触发。
  let symbolCalls = 0;
  const withSymbolGetter = { text: '甲', quote: '甲', replacement: '乙' };
  Object.defineProperty(withSymbolGetter, Symbol('秘密键'), {
    enumerable: true,
    get() {
      symbolCalls += 1;
      throw new Error('秘密-symbol');
    },
  });
  bad(withSymbolGetter, 'invalid');
  assert.equal(symbolCalls, 0);

  const protoThrow = new Proxy(
    { text: '甲', quote: '甲', replacement: '乙' },
    { getPrototypeOf() { throw new Error('秘密-proto'); } },
  );
  const fromProto = bad(protoThrow, 'invalid');
  assert.equal(JSON.stringify(fromProto).includes('秘密-proto'), false);
});

/* ------------------------------------------------------------------ */
/* P12 quote 口径：空/空白/首尾空白/原始长度 600、UTF-16                  */
/* ------------------------------------------------------------------ */

test('P12 quote 口径：空、纯空白、首尾空白均 invalid；原始长度与 UTF-16 单元 600 是硬边界', () => {
  for (const quote of [
    '', ' ', '  ', '\t', '\n', '\r', '\r\n', '\u3000', '\u00a0', '\ufeff',
    ' 甲', '甲 ', '\t甲', '甲\t', '\n甲', '甲\n', '\r甲', '甲\r',
    '\u3000甲', '甲\u3000', '\u00a0甲', '甲\u00a0', '\ufeff甲', '甲\ufeff',
  ]) {
    bad({ text: '甲', quote, replacement: '乙' }, 'invalid');
  }

  // 600 个 ASCII 单元允许，601 拒绝。
  const ascii600 = 'a'.repeat(600);
  ok({ text: '甲' + ascii600 + '乙', quote: ascii600, replacement: 'Z' }, '甲Z乙', 1);
  bad({ text: '甲' + ascii600 + '乙', quote: ascii600 + 'a', replacement: 'Z' }, 'invalid');

  // UTF-16：300 个表情 = 600 单元允许；301 个 = 602 单元拒绝；600 单元 + 1 字符 = 601 拒绝。
  const emoji600 = '😀'.repeat(300);
  assert.equal(emoji600.length, 600);
  ok({ text: '前' + emoji600 + '后', quote: emoji600, replacement: '后' }, '前后后', 1);
  bad({ text: '前' + emoji600 + '后', quote: emoji600 + '甲', replacement: '后' }, 'invalid');
  const emoji301 = '😀'.repeat(301);
  assert.equal(emoji301.length, 602);
  bad({ text: '前' + emoji301 + '后', quote: emoji301, replacement: '后' }, 'invalid');

  // 原始长度先于定位：601 个原始单元即使 LF 规范后更短也 invalid；不在正文中也仍 invalid。
  const crlfQuote = '甲\r\n'.repeat(200) + '乙';
  assert.equal(crlfQuote.length, 601);
  bad({ text: '甲\n'.repeat(200) + '乙', quote: crlfQuote, replacement: '丙' }, 'invalid');
  bad({ text: '甲', quote: 'b'.repeat(601), replacement: '乙' }, 'invalid');

  // 内部普通空白不裁不并：一致才命中；多一个空格不能近似，是 missing。
  bad({ text: '甲 乙', quote: '甲  乙', replacement: '丙' }, 'missing');
  ok({ text: '甲 乙', quote: '甲 乙', replacement: '丙' }, '丙', 1);
  ok({ text: '甲\u00a0乙', quote: '甲\u00a0乙', replacement: '丙' }, '丙', 1);
});

/* ------------------------------------------------------------------ */
/* P13 replacement 口径：空串/纯空白、不裁边、原始长度 2000、UTF-16        */
/* ------------------------------------------------------------------ */

test('P13 replacement 口径：空与纯空白允许且不裁边；原始长度 2000 按 UTF-16，2001 invalid', () => {
  ok({ text: '甲\n乙', quote: '甲', replacement: '  ' }, '  \n乙', 1);
  ok({ text: '甲\n乙', quote: '甲', replacement: '\t' }, '\t\n乙', 1);
  ok({ text: '甲\n乙', quote: '甲', replacement: '\r\n' }, '\n\n乙', 1);
  ok({ text: '甲\n乙', quote: '甲', replacement: '\n' }, '\n\n乙', 1);

  const r2000 = 'r'.repeat(2000);
  ok({ text: 'X甲Y', quote: '甲', replacement: r2000 }, 'X' + r2000 + 'Y', 1);
  bad({ text: 'X甲Y', quote: '甲', replacement: r2000 + 'r' }, 'invalid');

  const emoji2000 = '😀'.repeat(1000);
  assert.equal(emoji2000.length, 2000);
  ok({ text: '甲\n乙', quote: '甲', replacement: emoji2000 }, emoji2000 + '\n乙', 1);
  bad({ text: '甲\n乙', quote: '甲', replacement: emoji2000 + '甲' }, 'invalid');

  // 原始长度超限先于定位：quote 不在正文中也必须是 invalid，不是 missing。
  bad({ text: '甲', quote: '乙', replacement: r2000 + 'r' }, 'invalid');
  // 原始 2001 单元即使含 CRLF、LF 规范后更短，也仍按原始长度 invalid。
  const crlfReplacement = 'x\r\n'.repeat(667);
  assert.equal(crlfReplacement.length, 2001);
  bad({ text: '甲', quote: '甲', replacement: crlfReplacement }, 'invalid');
});

/* ------------------------------------------------------------------ */
/* P14 禁用字符与孤立代理项：quote/replacement；旧正文只按 P 规则          */
/* ------------------------------------------------------------------ */

test('P14 禁用字符与孤立代理项：quote/replacement 拒其余 Cc、U+2028/U+2029；旧章不套用此限制', () => {
  const forbidden = ['\u0000', '\u0001', '\u0008', '\u000b', '\u000c', '\u001f', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029'];
  for (const ch of forbidden) {
    bad({ text: '甲' + ch + '乙', quote: '甲' + ch + '乙', replacement: '丙' }, 'invalid');
    bad({ text: '甲' + ch + '乙', quote: '乙', replacement: '丙' + ch + '丁' }, 'invalid');
  }

  for (const lone of ['\ud800', '\udbff', '\udc00', '\udfff']) {
    bad({ text: '甲' + lone + '乙', quote: '甲' + lone + '乙', replacement: '丙' }, 'invalid');
    bad({ text: '甲' + lone + '乙', quote: '乙', replacement: '丙' + lone + '丁' }, 'invalid');
  }

  // 成对代理项（表情）在两端都合法。
  ok({ text: '甲😀乙', quote: '甲😀乙', replacement: '丙😀丁' }, '丙😀丁', 1);
  ok({ text: '甲', quote: '甲', replacement: '😀' }, '😀', 1);

  // 旧正文只按 P 的规定：非空白、无孤立代理项、LF 规范后超限才算；其余 Cc/U+2028/U+2029 可原样保留。
  ok({ text: '甲\u0000乙\u2028丙', quote: '乙', replacement: '丁' }, '甲\u0000丁\u2028丙', 1);
  ok({ text: '\u000b甲\t乙', quote: '甲', replacement: '丙' }, '\u000b丙\t乙', 1);
});

/* ------------------------------------------------------------------ */
/* P15 旧章基本口径：空/纯空白、孤立代理、组合字符与空白不归一            */
/* ------------------------------------------------------------------ */

test('P15 旧章基本口径：空或纯空白 invalid；组合字符、其他空白保留且不做 Unicode 归一', () => {
  for (const text of ['', ' ', '   \n\t\r\u3000\u00a0\ufeff']) {
    bad({ text, quote: '甲', replacement: '乙' }, 'invalid');
  }
  for (const lone of ['\ud800', '\udbff', '\udc00', '\udfff']) {
    bad({ text: '甲' + lone + '乙', quote: '甲', replacement: '丙' }, 'invalid');
    bad({ text: '甲' + lone + '乙', quote: '乙', replacement: '丙' }, 'invalid');
  }

  // 首尾空格、tab、组合附加符都原样保留；不 NFC/NFD、不裁边。
  ok({ text: '  e\u0301甲  \n尾\t', quote: '甲', replacement: 'e\u0301' }, '  e\u0301e\u0301  \n尾\t', 1);
  // 不补句号、不添结尾换行；原有空行保留。
  ok({ text: 'Cafe\u0301 甲。\n\n', quote: '甲。', replacement: '乙' }, 'Cafe\u0301 乙\n\n', 1);
  ok({ text: '甲\n乙', quote: '乙', replacement: '丙' }, '甲\n丙', 2);

  // 分解式与预组合式不同：不做 Unicode 归一，也不会近似命中。
  bad({ text: 'e\u0301', quote: '\u00e9', replacement: 'x' }, 'missing');
  ok({ text: 'e\u0301', quote: 'e\u0301', replacement: '\u00e9' }, '\u00e9', 1);
});

/* ------------------------------------------------------------------ */
/* P16 长度上限：旧章与拟稿都按 LF 规范后的 1,000,000 单元               */
/* ------------------------------------------------------------------ */

test('P16 长度上限：LF 规范后 1,000,000 允许、1,000,001 limit；拟稿超限亦 limit；raw 超长但规范后合规允许', () => {
  // 原始 1,500,000 单元，LF 规范后恰为 1,000,000 单元：允许。
  const crlfText = '甲\r\n'.repeat(499_999) + '乙\r\n';
  assert.equal(crlfText.length, 1_500_000);
  assert.equal(('甲\n'.repeat(499_999) + '乙\n').length, 1_000_000);
  ok({ text: crlfText, quote: '乙', replacement: '丙' }, '甲\n'.repeat(499_999) + '丙\n', 500_000);
  // 同一篇旧章，拟稿 1,000,001 单元：limit。
  bad({ text: crlfText, quote: '乙', replacement: '丙丁' }, 'limit');

  // 旧章 LF 规范后 1,000,001 单元：limit（即使原句本是唯一的也会先报 limit）。
  bad({ text: '甲'.repeat(1_000_000) + '乙', quote: '乙', replacement: '丙' }, 'limit');

  // 旧章恰为 1,000,000 单元：拟稿更短、恰等长（1,000,000）都允许，长 1 单元即 limit。
  const exact = '甲'.repeat(999_998) + '乙丙';
  assert.equal(exact.length, 1_000_000);
  ok({ text: exact, quote: '乙丙', replacement: '丁' }, '甲'.repeat(999_998) + '丁', 1);
  ok({ text: exact, quote: '乙丙', replacement: '丁戊' }, '甲'.repeat(999_998) + '丁戊', 1);
  bad({ text: exact, quote: '乙丙', replacement: '丁戊己' }, 'limit');
});

/* ------------------------------------------------------------------ */
/* P17 失败统一两键、无回显；失败不改输入                                */
/* ------------------------------------------------------------------ */

test('P17 失败统一两键且无回显：invalid/missing/multiple/limit 都不带正文、原句、替换、原因或堆栈', () => {
  const markers = ['秘密TEXT', '秘密QUOTE', '秘密REPL', '秘密NOTE'];
  const cases = [
    [{ text: '秘密TEXT甲', quote: ' 秘密QUOTE ', replacement: '秘密REPL' }, 'invalid'],
    [{ text: '秘密TEXT甲', quote: '秘密QUOTE', replacement: '秘密REPL' }, 'missing'],
    [{ text: '秘密TEXT甲秘密TEXT甲', quote: '秘密TEXT甲', replacement: '秘密REPL' }, 'multiple'],
    [{ text: '甲'.repeat(1_000_000) + '乙', quote: '乙', replacement: '秘密REPL' }, 'limit'],
  ];
  for (const [input, code] of cases) {
    const result = bad(input, code);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
    const serialized = JSON.stringify(result);
    assert.equal(serialized, `{"ok":false,"code":"${code}"}`, '失败结果只能有 ok 与 code 两键');
    for (const marker of markers) {
      assert.equal(serialized.includes(marker), false, `失败结果不得回显 ${marker}`);
    }
    for (const key of ['proposedText', 'editLine', 'message', 'reason', 'stack', 'text', 'quote', 'replacement', 'path', 'error']) {
      assert.equal(key in result, false, `失败结果不得带 ${key}`);
    }
  }

  // 失败也不得改写输入。
  const input = { text: '秘密TEXT甲', quote: '秘密QUOTE', replacement: '秘密REPL' };
  const before = snapshot(input);
  bad(input, 'missing');
  assertUntouched(input, before);
  assert.deepEqual(input, { text: '秘密TEXT甲', quote: '秘密QUOTE', replacement: '秘密REPL' });
});

test('P18 已撤销的对象也只返回 invalid，不抛原生异常', () => {
  const entry = Proxy.revocable({ text: 'Q', quote: 'Q', replacement: 'x' }, {});
  entry.revoke();
  assert.deepEqual(proposeSingleEdit(entry.proxy), { ok: false, code: 'invalid' });
});
