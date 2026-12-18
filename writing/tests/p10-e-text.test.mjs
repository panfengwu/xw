/**
 * 并行 10｜E 主笔交稿与交付文本身份：checkWriterText 的独立行为测试。
 *
 * 全部使用合成编号与短串：不读取真实作品、会话、附件或凭据，不写盘、不联网、
 * 不调用真实模型。期望摘要与 UTF-8 字节数由测试独立计算，不从被测实现反推。
 *
 * 覆盖：成功与严格形状、同文异轮/异会话、改一字、尾换行、CRLF、BOM、组合音标、
 * 非 BMP、孤立代理、停止与失败、空白稿、冗余字段与访问器、状态/编号/摘要校验、
 * 输入形状、长度上限、纯函数边界、无跨次缓存与结果不共享。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as textModule from '../scripts/trial-audit-text.mjs';
import { checkWriterText } from '../scripts/trial-audit-text.mjs';

/* ------------------------------------------------------------------ */
/* 合成编号、独立期望与严格形状断言                                    */
/* ------------------------------------------------------------------ */

const SESSION = 'S10';
const TURN = 'T10';
const OTHER_SESSION = 'S11';
const OTHER_TURN = 'T11';

/** 合成正文：5 个 JS 单元（甲、1、换行、乙、2），9 个 UTF-8 字节。 */
const BODY = '甲1\n乙2';
const encoder = new TextEncoder();

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const utf8Length = text => encoder.encode(text).length;

/** 默认 completed 输入；可按用例替换摘要或回执正文。 */
function completedInput(text, { digest = sha(text), receiptText = text } = {}) {
  return {
    sessionId: SESSION,
    turnId: TURN,
    textSha256: digest,
    receipt: { sessionId: SESSION, turnId: TURN, status: 'completed', text: receiptText },
    text,
  };
}

/** 可按端口覆盖的通用输入；receipt 浅合并，便于构造身份/状态/冗余字段用例。 */
function makeInput(patch = {}, receiptPatch = {}) {
  return {
    sessionId: SESSION,
    turnId: TURN,
    textSha256: sha(BODY),
    receipt: {
      sessionId: SESSION,
      turnId: TURN,
      status: 'completed',
      text: BODY,
      ...receiptPatch,
    },
    text: BODY,
    ...patch,
  };
}

const SUCCESS_KEYS = ['bytes', 'ok', 'units'];
const FAILURE_KEYS = ['code', 'ok'];

function assertSuccess(result, units, totalBytes, label = '') {
  assert.notEqual(result, null, `${label}：成功结果不能为 null`);
  assert.equal(typeof result, 'object', `${label}：成功结果须为对象`);
  assert.deepEqual(Object.keys(result).sort(), SUCCESS_KEYS, `${label}：成功只能有 ok/units/bytes`);
  assert.equal(result.ok, true, `${label}：ok 须为 true`);
  assert.equal(result.units, units, `${label}：units 应为 ${units}`);
  assert.equal(result.bytes, totalBytes, `${label}：bytes 应为 ${totalBytes}`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：成功结果须为普通 JSON 数据`);
}

function assertFailure(result, code, label = '') {
  assert.notEqual(result, null, `${label}：失败结果不能为 null`);
  assert.equal(typeof result, 'object', `${label}：失败结果须为对象`);
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, `${label}：失败只能有 ok/code 两键`);
  assert.equal(result.ok, false, `${label}：ok 须为 false`);
  assert.equal(result.code, code, `${label}：失败码应为 ${code}`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：失败结果须为普通 JSON 数据`);
}

/** 结果不得回显正文、编号或摘要。 */
function assertNoLeak(result, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of [BODY, SESSION, TURN, sha(BODY), 'sha256:', '甲', '乙', '\n']) {
    assert.equal(serialized.includes(token), false, `${label}：结果不得回显 ${JSON.stringify(token)}`);
  }
}

/* ------------------------------------------------------------------ */
/* E01 成功路径与严格形状                                              */
/* ------------------------------------------------------------------ */

test('E01 成功路径：同会话同轮次同文同摘要，严格三键、空原型可用、冻结输入不被修改', () => {
  assert.deepEqual(Object.keys(textModule).sort(), ['checkWriterText'], '运行时只导出 checkWriterText');

  const input = makeInput();
  const snapshot = JSON.parse(JSON.stringify(input));
  const frozen = Object.freeze({ ...input, receipt: Object.freeze({ ...input.receipt }) });
  const result = checkWriterText(frozen);
  assertSuccess(result, BODY.length, utf8Length(BODY));
  assert.equal(BODY.length, 5, '合成正文应为 5 个 JS 单元');
  assert.equal(utf8Length(BODY), 9, '合成正文应为 9 个 UTF-8 字节');
  assert.equal(Object.getPrototypeOf(result), Object.prototype, '成功结果是普通对象');
  assert.deepEqual(JSON.parse(JSON.stringify(input)), snapshot, '调用后输入不得被修改');
  assertNoLeak(result);

  // 空原型对象按共用契约同样可用。
  const nullRoot = Object.assign(Object.create(null), {
    sessionId: SESSION,
    turnId: TURN,
    textSha256: sha(BODY),
    receipt: Object.assign(Object.create(null), {
      sessionId: SESSION,
      turnId: TURN,
      status: 'completed',
      text: BODY,
    }),
    text: BODY,
  });
  const nullResult = checkWriterText(nullRoot);
  assertSuccess(nullResult, 5, 9, '空原型对象');
  assert.notEqual(nullResult, result, '每次成功返回新的普通对象');
  assert.notEqual(Object.getPrototypeOf(nullRoot), Object.prototype, '确认用例确实使用空原型');
});

/* ------------------------------------------------------------------ */
/* E02 身份先于文本、状态与摘要                                        */
/* ------------------------------------------------------------------ */

test('E02 身份先于文本：错会话或错轮次，即使同文同摘要也 scope；身份先于版本与 incomplete', () => {
  assertFailure(checkWriterText(makeInput({}, { turnId: OTHER_TURN })), 'scope', '错轮次同文');
  assertFailure(checkWriterText(makeInput({}, { sessionId: OTHER_SESSION })), 'scope', '错会话同文');
  assertFailure(checkWriterText(makeInput({}, { sessionId: OTHER_SESSION, turnId: OTHER_TURN })), 'scope', '两项都错');
  assertNoLeak(checkWriterText(makeInput({}, { sessionId: OTHER_SESSION })), '错会话');

  // 身份正确时，改摘要才是 version；身份错误时仍优先 scope。
  assertFailure(
    checkWriterText(makeInput({ textSha256: sha('别的稿') }, { turnId: OTHER_TURN })),
    'scope',
    '错轮次且摘要不符',
  );
  assertFailure(
    checkWriterText(makeInput({ textSha256: sha('别的稿') }, { sessionId: OTHER_SESSION })),
    'scope',
    '错会话且摘要不符',
  );

  // stopped 也先核身份：身份正确是 incomplete，错会话仍 scope。
  const stopped = makeInput({ text: '', textSha256: sha('') }, { status: 'stopped', text: '' });
  assertFailure(checkWriterText(stopped), 'incomplete', '同身份 stopped 空串');
  assertFailure(
    checkWriterText({ ...stopped, receipt: { ...stopped.receipt, sessionId: OTHER_SESSION } }),
    'scope',
    '错会话 stopped',
  );
});

/* ------------------------------------------------------------------ */
/* E03 改一个字与回执不一致                                            */
/* ------------------------------------------------------------------ */

test('E03 改一个字与回执不一致：两端同改、单端改动、摘要指向别稿都 version；按新稿封存可成功', () => {
  const changed = '甲1\n乙3';
  const sealed = sha(BODY);

  // 两端都改成新字，但事前封存的仍是原稿摘要。
  assertFailure(
    checkWriterText(completedInput(changed, { digest: sealed })),
    'version',
    '两端同改但摘要仍指向封存原稿',
  );
  // 验收正文没改，回执改了一字。
  assertFailure(
    checkWriterText(completedInput(BODY, { digest: sealed, receiptText: changed })),
    'version',
    '仅回执改一字',
  );
  // 回执没改，验收正文改了一字。
  assertFailure(
    checkWriterText(completedInput(changed, { digest: sealed, receiptText: BODY })),
    'version',
    '仅验收正文改一字',
  );
  // 逐字一致，但摘要指向别稿。
  assertFailure(
    checkWriterText(completedInput(BODY, { digest: sha(changed) })),
    'version',
    '逐字相同但摘要指向别稿',
  );

  // 同一新稿若在事前单独封存了它自己的摘要，则同文可核：版本只相对封存期望判断。
  const resealed = checkWriterText(completedInput(changed));
  assertSuccess(resealed, changed.length, utf8Length(changed), '新稿单独封存');
  assertNoLeak(resealed, '新稿成功');
});

/* ------------------------------------------------------------------ */
/* E04 尾换行                                                          */
/* ------------------------------------------------------------------ */

test('E04 尾换行不裁边：多/少尾换行都 version；自带尾换行的封存稿按原样成功', () => {
  const withNewline = `${BODY}\n`;
  assert.equal(withNewline.length, BODY.length + 1);

  // 封存原稿无尾换行，交付两端都多一个尾换行。
  assertFailure(
    checkWriterText(completedInput(withNewline, { digest: sha(BODY) })),
    'version',
    '多一个尾换行',
  );
  // 封存原稿有尾换行，交付两端都少一个。
  assertFailure(
    checkWriterText(completedInput(BODY, { digest: sha(withNewline) })),
    'version',
    '少一个尾换行',
  );
  // 封存时本就带尾换行：原样成功，units/bytes 计入换行。
  assertSuccess(
    checkWriterText(completedInput(withNewline)),
    withNewline.length,
    utf8Length(withNewline),
    '封存稿自带尾换行',
  );
  // 尾空格同样不是可裁边装饰。
  const trailingSpace = `${BODY} `;
  assertFailure(
    checkWriterText(completedInput(trailingSpace, { digest: sha(BODY) })),
    'version',
    '多一个尾空格',
  );
});

/* ------------------------------------------------------------------ */
/* E05 CRLF                                                            */
/* ------------------------------------------------------------------ */

test('E05 CRLF 原样核对：LF 与 CRLF 互不替代，CRLF 成功时 units/bytes 计入 \\r', () => {
  const crlf = '甲1\r\n乙2';
  const mixed = '甲1\r\n乙2\n';
  const lfWithNewline = '甲1\n乙2\n';
  assert.equal(crlf.length, BODY.length + 1, 'CRLF 比 LF 多一个 JS 单元');
  assert.equal(utf8Length(crlf), utf8Length(BODY) + 1, 'CRLF 比 LF 多一个 UTF-8 字节');

  assertFailure(checkWriterText(completedInput(crlf, { digest: sha(BODY) })), 'version', 'LF 封存、CRLF 交付');
  assertFailure(checkWriterText(completedInput(BODY, { digest: sha(crlf) })), 'version', 'CRLF 封存、LF 交付');
  assertFailure(
    checkWriterText(completedInput(mixed, { digest: sha(lfWithNewline) })),
    'version',
    '混合换行不归一为 LF',
  );
  assertSuccess(
    checkWriterText(completedInput(crlf)),
    crlf.length,
    utf8Length(crlf),
    'CRLF 封存稿原样成功',
  );
});

/* ------------------------------------------------------------------ */
/* E06 BOM                                                             */
/* ------------------------------------------------------------------ */

test('E06 BOM 不剥除：有无 BOM 互不替代；BOM 计入 units 与 UTF-8 字节', () => {
  const bom = `\uFEFF${BODY}`;
  assert.equal(bom.length, BODY.length + 1, 'BOM 占一个 JS 单元');
  assert.equal(utf8Length(bom), utf8Length(BODY) + 3, 'BOM 的 UTF-8 编码为 3 字节');

  assertFailure(checkWriterText(completedInput(bom, { digest: sha(BODY) })), 'version', '封存无 BOM、交付带 BOM');
  assertFailure(checkWriterText(completedInput(BODY, { digest: sha(bom) })), 'version', '封存带 BOM、交付无 BOM');
  assertSuccess(checkWriterText(completedInput(bom)), bom.length, utf8Length(bom), 'BOM 封存稿原样成功');
});

/* ------------------------------------------------------------------ */
/* E07 组合音标                                                        */
/* ------------------------------------------------------------------ */

test('E07 组合音标不做 Unicode 归一：预组合与分解逐字不同；分解稿按自身长度与字节成功', () => {
  const precomposed = '\u00E9'; // é：1 个 JS 单元、2 个 UTF-8 字节
  const decomposed = 'e\u0301'; // e + 组合尖音：2 个 JS 单元、3 个 UTF-8 字节
  assert.equal(precomposed.length, 1);
  assert.equal(decomposed.length, 2);
  assert.equal(utf8Length(precomposed), 2);
  assert.equal(utf8Length(decomposed), 3);

  // 封存预组合，交付分解：不按 NFC/NFD 视为同文。
  assertFailure(
    checkWriterText(completedInput(decomposed, { digest: sha(precomposed) })),
    'version',
    '预组合封存、分解交付',
  );
  assertFailure(
    checkWriterText(completedInput(precomposed, { digest: sha(decomposed) })),
    'version',
    '分解封存、预组合交付',
  );
  // 验收稿与回执端口不同：即使验收稿与封存摘要相符也 version。
  assertFailure(
    checkWriterText(completedInput(precomposed, { digest: sha(precomposed), receiptText: decomposed })),
    'version',
    '回执为分解而验收为预组合',
  );

  // 两端都分解且事前按分解原文封存：成功，units/bytes 必须是分解后的 2/3，不能归一到 1/2。
  assertSuccess(checkWriterText(completedInput(decomposed)), 2, 3, '分解稿原样成功');
  // 两端都预组合且事前按预组合封存：成功。
  assertSuccess(checkWriterText(completedInput(precomposed)), 1, 2, '预组合稿原样成功');
});

/* ------------------------------------------------------------------ */
/* E08 非 BMP                                                          */
/* ------------------------------------------------------------------ */

test('E08 非 BMP：units 按 JS 单元、bytes 按 UTF-8；字节数相同的不同字符仍 version', () => {
  const smiling = '\u{1F600}甲'; // 😀甲：3 个 JS 单元、4+3=7 个 UTF-8 字节
  const grinning = '\u{1F601}甲'; // 😁甲：同为 3 单元/7 字节，逐字不同
  const astral = '\u{20000}'; // 非 BMP 汉字：2 个 JS 单元、4 个 UTF-8 字节

  assert.equal(smiling.length, 3);
  assert.equal(utf8Length(smiling), 7);
  assert.equal(grinning.length, smiling.length, '两串单元数相同');
  assert.equal(utf8Length(grinning), utf8Length(smiling), '两串字节数相同');
  assert.notEqual(smiling, grinning);

  assertSuccess(checkWriterText(completedInput(smiling)), 3, 7, '非 BMP 成功');
  // 不能只比长度或字节数：摘要与逐字比较都要区分不同字符。
  assertFailure(checkWriterText(completedInput(grinning, { digest: sha(smiling) })), 'version', '同长同字节不同字');
  assertSuccess(checkWriterText(completedInput(astral)), 2, 4, '非 BMP 单字');
});

/* ------------------------------------------------------------------ */
/* E09 孤立代理                                                        */
/* ------------------------------------------------------------------ */

test('E09 孤立代理项 invalid：任一端口含孤立高/低代理都拒绝；合法代理对仍可成功', () => {
  const loneSurrogates = [
    '\uD83D', // 孤立高代理
    '\uDE00', // 孤立低代理
    '甲\uD83D', // 尾随孤立高代理
    '\uDE00甲', // 前置孤立低代理
    '\uD83D\uD83D', // 两个高代理
    '\uDE00\uD83D', // 顺序颠倒的代理对
    '\uD83D甲\uDE00', // 高、正文、低分离
  ];
  for (const bad of loneSurrogates) {
    assertFailure(checkWriterText(completedInput(bad)), 'invalid', `两端含孤立代理 ${JSON.stringify(bad)}`);
  }

  // 摘要字段格式正确，也不能让含孤立代理的正文进入比对。
  assertFailure(
    checkWriterText(completedInput('甲1', { digest: sha(BODY), receiptText: '甲1\uD83D' })),
    'invalid',
    '仅回执含孤立高代理',
  );
  assertFailure(
    checkWriterText(completedInput('甲1\uDE00', { digest: sha('甲1\uDE00'), receiptText: '甲1' })),
    'invalid',
    '仅验收稿含孤立低代理',
  );

  // 合法代理对（非 BMP）仍按 2 个单元、4 个字节核对。
  assertSuccess(checkWriterText(completedInput('\u{1F600}')), 2, 4, '合法代理对');
});

/* ------------------------------------------------------------------ */
/* E10 停止与失败                                                      */
/* ------------------------------------------------------------------ */

test('E10 停止与失败一律 incomplete：成段文字、停止说明、空串都不当成稿；状态先于版本', () => {
  const explanation = '本轮停止：未完成。';

  // stopped 带成段正文，且两端同文同摘要。
  assertFailure(
    checkWriterText(makeInput({}, { status: 'stopped', text: BODY })),
    'incomplete',
    'stopped 成段正文',
  );
  // failed 带停止说明，且两端同文同摘要。
  assertFailure(
    checkWriterText(makeInput({ text: explanation, textSha256: sha(explanation) }, { status: 'failed', text: explanation })),
    'incomplete',
    'failed 停止说明',
  );
  // stopped/failed 两端均为空串：合法字符串，仍是 incomplete。
  const empty = makeInput({ text: '', textSha256: sha('') }, { status: 'stopped', text: '' });
  assertFailure(checkWriterText(empty), 'incomplete', 'stopped 空串');
  assertFailure(
    checkWriterText(makeInput({ text: '', textSha256: sha('') }, { status: 'failed', text: '' })),
    'incomplete',
    'failed 空串',
  );
  // stopped 两端不同文、摘要也不符：状态在版本之前，仍 incomplete。
  assertFailure(
    checkWriterText(makeInput({ text: '甲1', textSha256: sha('别的稿') }, { status: 'stopped', text: '乙2' })),
    'incomplete',
    'stopped 不同文且摘要不符',
  );
  // stopped 两端只有空白：合法字符串，状态先于空白判定，仍 incomplete。
  assertFailure(
    checkWriterText(makeInput({ text: ' \n', textSha256: sha(' \n') }, { status: 'stopped', text: ' \n' })),
    'incomplete',
    'stopped 空白正文',
  );
  // 一端为空、一端有成段文字也仍是 incomplete。
  assertFailure(
    checkWriterText(makeInput({ text: '', textSha256: sha('') }, { status: 'stopped', text: BODY })),
    'incomplete',
    'stopped 回执有正文、验收为空',
  );
});

/* ------------------------------------------------------------------ */
/* E11 空白稿                                                          */
/* ------------------------------------------------------------------ */

test('E11 空白稿 invalid：completed 两端都必须含非空白字符；空白不裁成有效稿', () => {
  const blanks = ['', ' ', '\n', '\t\r\n', '\u3000', '\uFEFF', ' \n\t\u3000\uFEFF'];
  for (const blank of blanks) {
    assertFailure(checkWriterText(completedInput(blank)), 'invalid', `两端空白稿 ${JSON.stringify(blank)}`);
  }
  // 即使空白稿的摘要是空串的真实摘要，也不能成功。
  assertFailure(checkWriterText(completedInput('', { digest: sha(''), receiptText: '' })), 'invalid', '空稿摘要正确');
  // 仅一端空白：回执为空、验收为空白，或反过来。
  assertFailure(checkWriterText(completedInput(BODY, { receiptText: '' })), 'invalid', '仅回执空串');
  assertFailure(checkWriterText(completedInput(BODY, { receiptText: ' \n' })), 'invalid', '仅回执空白');
  assertFailure(checkWriterText(completedInput('', { digest: sha(''), receiptText: BODY })), 'invalid', '仅验收空串');
  assertFailure(checkWriterText(completedInput(' \t', { digest: sha(' \t'), receiptText: BODY })), 'invalid', '仅验收空白');

  // 非空白稿首尾带空白仍有效；摘要必须按原样含空白，不能按裁边后文本。
  const padded = ' 甲1\n乙2 \n';
  assertSuccess(checkWriterText(completedInput(padded)), padded.length, utf8Length(padded), '首尾空白不裁边');
  assertFailure(
    checkWriterText(completedInput(padded, { digest: sha(padded.trim()) })),
    'version',
    '摘要不得按裁边后文本',
  );
});

/* ------------------------------------------------------------------ */
/* E12 冗余字段、访问器与原型                                          */
/* ------------------------------------------------------------------ */

test('E12 冗余字段与访问器 invalid：多版本、说明、路径等未声明键一律拒绝，且不调用访问器', () => {
  const base = makeInput();
  const extraRoots = [
    ['root.versions 多版本列表', { ...base, versions: [{ text: BODY }] }],
    ['root.note 说明', { ...base, note: '尾注' }],
    ['root.path 路径', { ...base, path: 'C:/synthetic/only' }],
    ['root.digest 摘要副本', { ...base, digest: sha(BODY) }],
    ['root.receipts 多回执', { ...base, receipts: [base.receipt] }],
    ['root.actor 人物', { ...base, actor: 'P10' }],
    ['root.extra undefined', { ...base, extra: undefined }],
  ];
  for (const [label, input] of extraRoots) assertFailure(checkWriterText(input), 'invalid', label);

  const extraReceipts = [
    ['receipt.versions 多版本列表', { versions: [{ text: BODY }] }],
    ['receipt.note 说明', { note: '尾注' }],
    ['receipt.path 路径', { path: 'C:/synthetic/only' }],
    ['receipt.timestamp 时间', { timestamp: '2026-01-01T00:00:00Z' }],
    ['receipt.digest 摘要副本', { digest: sha(BODY) }],
    ['receipt.extra undefined', { extra: undefined }],
  ];
  for (const [label, extra] of extraReceipts) {
    const input = makeInput();
    input.receipt = { ...input.receipt, ...extra };
    assertFailure(checkWriterText(input), 'invalid', label);
  }

  // 多版本回执本身是数组：不接受。
  assertFailure(
    checkWriterText({ ...makeInput(), receipt: [{ ...base.receipt }, { ...base.receipt }] }),
    'invalid',
    'receipt 为多版本数组',
  );

  // symbol 额外键。
  const symbolRoot = makeInput();
  symbolRoot[Symbol('extra')] = 'x';
  assertFailure(checkWriterText(symbolRoot), 'invalid', 'symbol 额外键');

  // 不可枚举额外键。
  const hiddenExtra = makeInput();
  Object.defineProperty(hiddenExtra, 'note', { value: '尾注', enumerable: false });
  assertFailure(checkWriterText(hiddenExtra), 'invalid', '不可枚举额外键');

  // 额外访问器：拒绝且不得调用。
  let extraGetterCalls = 0;
  const accessorExtra = makeInput();
  Object.defineProperty(accessorExtra, 'note', {
    get() {
      extraGetterCalls += 1;
      return '尾注';
    },
    enumerable: true,
  });
  assertFailure(checkWriterText(accessorExtra), 'invalid', '额外字段访问器');
  assert.equal(extraGetterCalls, 0, '不得调用额外字段访问器');

  // 必填字段是访问器：拒绝且不得调用。
  let textGetterCalls = 0;
  const accessorText = makeInput();
  Object.defineProperty(accessorText, 'text', {
    get() {
      textGetterCalls += 1;
      return BODY;
    },
    enumerable: true,
    configurable: true,
  });
  assertFailure(checkWriterText(accessorText), 'invalid', '必填字段访问器');
  assert.equal(textGetterCalls, 0, '不得调用必填字段访问器');

  // 必填字段不可枚举：不属于普通 JSON 数据，拒绝。
  const hiddenText = makeInput();
  Object.defineProperty(hiddenText, 'text', { value: BODY, enumerable: false, configurable: true });
  assertFailure(checkWriterText(hiddenText), 'invalid', '必填字段不可枚举');

  // 类实例、仅继承字段、自定义原型上的额外字段：都不是普通对象/空原型对象。
  class RootLike {
    constructor() {
      Object.assign(this, makeInput());
    }
  }
  assertFailure(checkWriterText(new RootLike()), 'invalid', '类实例');
  assertFailure(checkWriterText(Object.create(makeInput())), 'invalid', '仅继承字段');
  const customProto = Object.create(null);
  customProto.note = '尾注';
  const inheritedExtra = Object.assign(Object.create(customProto), makeInput());
  assertFailure(checkWriterText(inheritedExtra), 'invalid', '自定义原型与继承额外字段');
});

/* ------------------------------------------------------------------ */
/* E13 状态、编号与摘要字段校验                                        */
/* ------------------------------------------------------------------ */

test('E13 字段值校验：状态枚举、编号、摘要格式与字符串类型不合法一律 invalid', () => {
  // 状态只认 completed|stopped|failed 三个精确小写串。
  const badStatuses = [
    'running',
    'Completed',
    'completed ',
    ' completed',
    'done',
    '',
    null,
    undefined,
    1,
    true,
    ['completed'],
    new String('completed'),
  ];
  for (const status of badStatuses) {
    const input = makeInput();
    input.receipt.status = status;
    assertFailure(checkWriterText(input), 'invalid', `status=${String(status)}`);
  }

  // 编号：非空、无首尾空白、无控制符或 U+2028/U+2029、最长 200 JS 单元。
  const badIds = [
    '',
    ' S10',
    'S10 ',
    '\tS10',
    'S10\n',
    'S10\u0000',
    'S10\u007F',
    'S10\u0085',
    'S10\u2028',
    'S10\u2029',
    'S\u202810',
    1,
    null,
    undefined,
    ['S10'],
    new String('S10'),
    'S'.repeat(201),
  ];
  for (const bad of badIds) {
    assertFailure(checkWriterText(makeInput({ sessionId: bad })), 'invalid', `root.sessionId=${JSON.stringify(bad)}`);
    assertFailure(checkWriterText(makeInput({ turnId: bad })), 'invalid', `root.turnId=${JSON.stringify(bad)}`);
    const receiptBad = makeInput();
    receiptBad.receipt.sessionId = bad;
    assertFailure(checkWriterText(receiptBad), 'invalid', `receipt.sessionId=${JSON.stringify(bad)}`);
    const receiptTurnBad = makeInput();
    receiptTurnBad.receipt.turnId = bad;
    assertFailure(checkWriterText(receiptTurnBad), 'invalid', `receipt.turnId=${JSON.stringify(bad)}`);
  }
  // 200 单元编号与内部空格合法；201 单元已在上方拒绝。
  const longId = 'S'.repeat(200);
  assertSuccess(
    checkWriterText(makeInput({ sessionId: longId }, { sessionId: longId })),
    BODY.length,
    utf8Length(BODY),
    '200 单元编号',
  );
  const spacedId = 'S 10';
  assertSuccess(
    checkWriterText(makeInput({ sessionId: spacedId }, { sessionId: spacedId })),
    BODY.length,
    utf8Length(BODY),
    '内部空格编号',
  );

  // 摘要：sha256: 加 64 个小写十六进制；格式不符 invalid，合法格式但值不符是 version（见 E03）。
  const goodDigest = sha(BODY);
  const hex = goodDigest.slice('sha256:'.length);
  const badDigests = [
    hex,
    `sha256:${hex.toUpperCase()}`,
    `SHA256:${hex}`,
    `sha256:${'0'.repeat(63)}`,
    `sha256:${'0'.repeat(65)}`,
    `sha256:${'g'.repeat(64)}`,
    `sha256: ${hex}`,
    `${goodDigest}\n`,
    `${goodDigest} `,
    `sha256:${hex.slice(0, -1)}`,
    1,
    null,
    undefined,
    ['sha256'],
    new String(goodDigest),
  ];
  for (const bad of badDigests) {
    assertFailure(checkWriterText(makeInput({ textSha256: bad })), 'invalid', `textSha256=${String(bad)}`);
  }

  // 正文与回执 text 必须是字符串；String 对象、数组、Buffer/类型化数组等一律拒绝。
  const badTexts = [new String(BODY), [BODY], null, undefined, 1, true, new Uint8Array(1)];
  for (const bad of badTexts) {
    assertFailure(checkWriterText(makeInput({ text: bad })), 'invalid', `text=${String(bad)}`);
    assertFailure(checkWriterText(makeInput({}, { text: bad })), 'invalid', `receipt.text=${String(bad)}`);
  }
});

/* ------------------------------------------------------------------ */
/* E14 输入形状                                                        */
/* ------------------------------------------------------------------ */

test('E14 输入形状：非普通对象、缺字段、receipt 非对象一律 invalid，不抛原生异常；键序无关', () => {
  const badRoots = [
    undefined,
    null,
    [],
    'x',
    1,
    true,
    10n,
    Symbol('x'),
    new Date(0),
    new Map(),
    /x/,
    () => {},
    new String(JSON.stringify(makeInput())),
  ];
  for (const bad of badRoots) assertFailure(checkWriterText(bad), 'invalid', `root ${typeof bad}`);

  for (const key of ['sessionId', 'turnId', 'textSha256', 'receipt', 'text']) {
    const input = makeInput();
    delete input[key];
    assertFailure(checkWriterText(input), 'invalid', `缺 root.${key}`);
  }
  for (const key of ['sessionId', 'turnId', 'status', 'text']) {
    const input = makeInput();
    delete input.receipt[key];
    assertFailure(checkWriterText(input), 'invalid', `缺 receipt.${key}`);
  }

  const badReceipts = [undefined, null, 'receipt', 1, true, [], [{ ...makeInput().receipt }], new Date(0)];
  for (const badReceipt of badReceipts) {
    const input = makeInput();
    input.receipt = badReceipt;
    assertFailure(checkWriterText(input), 'invalid', `receipt ${typeof badReceipt}`);
  }

  // 键序不影响精确白名单；普通对象键按不同顺序建立仍成功。
  const shuffled = {
    text: BODY,
    receipt: { text: BODY, status: 'completed', turnId: TURN, sessionId: SESSION },
    textSha256: sha(BODY),
    turnId: TURN,
    sessionId: SESSION,
  };
  assertSuccess(checkWriterText(shuffled), BODY.length, utf8Length(BODY), '键序无关');
});

/* ------------------------------------------------------------------ */
/* E15 长度上限                                                        */
/* ------------------------------------------------------------------ */

test('E15 长度上限：正文 1,000,000 JS 单元可核，1,000,001 invalid；非 BMP 按单元计', () => {
  const maxAscii = 'a'.repeat(1_000_000);
  assertSuccess(checkWriterText(completedInput(maxAscii)), 1_000_000, 1_000_000, 'ASCII 上限');

  const overAscii = 'a'.repeat(1_000_001);
  assertFailure(checkWriterText(completedInput(overAscii)), 'invalid', 'ASCII 超 1 单元');

  // 50 万个非 BMP 字符 = 1,000,000 个 JS 单元 = 2,000,000 个 UTF-8 字节。
  const maxEmoji = '\u{1F600}'.repeat(500_000);
  assert.equal(maxEmoji.length, 1_000_000);
  assertSuccess(checkWriterText(completedInput(maxEmoji)), 1_000_000, 2_000_000, '非 BMP 上限');

  const overEmoji = '\u{1F600}'.repeat(500_001);
  assert.equal(overEmoji.length, 1_000_002);
  assertFailure(checkWriterText(completedInput(overEmoji)), 'invalid', '非 BMP 超限');

  // 只有回执 text 超限同样 invalid。
  const short = '甲';
  assertFailure(
    checkWriterText(completedInput(short, { receiptText: overAscii })),
    'invalid',
    '回执超限',
  );
});

/* ------------------------------------------------------------------ */
/* E16 纯函数边界                                                      */
/* ------------------------------------------------------------------ */

test('E16 纯函数边界：唯一导出、仅允许的 Node 内建、同步返回、无输出/环境/追踪依赖', async () => {
  assert.deepEqual(Object.keys(textModule).sort(), ['checkWriterText'], '模块只导出 checkWriterText');

  const source = await readFile(new URL('../scripts/trial-audit-text.mjs', import.meta.url), 'utf8');
  const exportsFound = source.match(/^\s*export\s+/gmu) ?? [];
  assert.equal(exportsFound.length, 1, '源码只允许一处 export');
  assert.match(source, /export function checkWriterText\(/u, '唯一导出须是 checkWriterText');

  const modules = [...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu)].map(match => match[1]).sort();
  assert.deepEqual(modules, ['node:buffer', 'node:crypto'], '只允许 Node 内建 node:buffer 与 node:crypto');

  const forbidden = [
    'console.',
    'process.',
    'fetch(',
    'XMLHttpRequest',
    'setTimeout',
    'setInterval',
    'Math.random',
    'Date.now',
    'require(',
    'import(',
    'node:fs',
    'node:child_process',
    'node:http',
    'node:https',
    'node:net',
  ];
  for (const token of forbidden) {
    assert.equal(source.includes(token), false, `脚本不得包含 ${token}`);
  }

  // 同步返回普通结果，不是 Promise/thenable。
  const result = checkWriterText(makeInput());
  assertSuccess(result, BODY.length, utf8Length(BODY), '同步返回');
  assert.equal(result instanceof Promise, false, '不得返回 Promise');
  assert.equal(typeof result.then, 'undefined', '不得返回 thenable');
});

/* ------------------------------------------------------------------ */
/* E17 无跨次缓存、无输入修改、无环境改动                              */
/* ------------------------------------------------------------------ */

test('E17 无跨次缓存与结果不共享：失败不污染后续成功，换稿立即可见，输入与环境不被改动', () => {
  const envBefore = { ...process.env };
  const firstInput = makeInput();
  const snapshot = JSON.parse(JSON.stringify(firstInput));

  const first = checkWriterText(firstInput);
  assertSuccess(first, BODY.length, utf8Length(BODY), '第一次成功');
  // 中间插入失败，验证没有跨次缓存或失败污染。
  assertFailure(checkWriterText(makeInput({}, { turnId: OTHER_TURN })), 'scope', '中间失败');
  const second = checkWriterText(makeInput());
  assertSuccess(second, BODY.length, utf8Length(BODY), '失败后的成功');
  assert.notEqual(first, second, '不得复用同一结果对象');

  // 调用方改动旧结果，不影响后续结果。
  first.units = 999;
  first.bytes = 999;
  first.ok = false;
  const third = checkWriterText(makeInput());
  assertSuccess(third, BODY.length, utf8Length(BODY), '改动旧结果不影响后续');

  // 同一编号换正文与摘要：立即按新输入核对，不沿用旧结论。
  const other = '丙3\n丁4';
  const changed = checkWriterText(completedInput(other));
  assertSuccess(changed, other.length, utf8Length(other), '换稿后重新核对');

  // 失败结果同样每次新建。
  const missing = checkWriterText(makeInput({}, { sessionId: OTHER_SESSION }));
  const missingAgain = checkWriterText(makeInput({}, { sessionId: OTHER_SESSION }));
  assertFailure(missing, 'scope', '失败一');
  assertFailure(missingAgain, 'scope', '失败二');
  assert.notEqual(missing, missingAgain, '失败结果也每次新建');

  assert.deepEqual(JSON.parse(JSON.stringify(firstInput)), snapshot, '调用后输入不得改变');
  assert.deepEqual({ ...process.env }, envBefore, '调用不得改动环境');
});
