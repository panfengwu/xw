/**
 * C｜人物经历：auditPersonalBasis 的独立单测（并行 07）。
 *
 * 直接从分线自测编译的私有副本 ../dist/domain/personal-basis.js 调真实导出。
 * 全部为离线、自造的合成编号（P1/P2/H1/Q1…）与合成短正文；不读任务附件、源码、日志或真实作品，
 * 不访问网络、模型、演员或正式工程，不写任何文件。
 *
 * 覆盖口径（对齐 C-人物经历.md 与共用契约.md）：
 * - 只做只读核对：仅 holder 精确等于 actor 的行进入结果，按原输入下标；无此人返回空 rows。
 * - author/private 或 memory 非 remembers -> held 且不检索；缺 fragment 或 fragment 不是
 *   basis.quote.trim() 内逐字连续子串 -> held；之后只按 basis.chapterId 查该章：
 *   无章 unavailable、同章换版 stale、完整 quote 非唯一 missing/multiple、唯一 located。
 * - 仅 located 给唯一 {offset,line}，其余 point 为 null；located 不代表获准投人。
 * - 成功只有 {ok:true,rows:[{index,state,point}]}，失败只有 {ok:false,code}；严格白名单、无回显。
 * - 不改输入、不缓存、不返回共享引用、不抛异常；数组稠密、限量、版本门禁与结构检查。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as personalBasis from '../dist/domain/personal-basis.js';
import { auditPersonalBasis } from '../dist/domain/personal-basis.js';

/* ------------------------------------------------------------------ */
/* 合成夹具与独立期望                                                   */
/* ------------------------------------------------------------------ */

const V1 = 'V-P07-C-01';
const LONG_V = `V-P07-C-${'0123456789abcdef'.repeat(20)}`;
const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;

// H1：P1推门。Q1亮起。\nP2收灯。
//     Q1亮起。 在 offset 5、第 1 行；P1推门。Q1亮起。 在 offset 0、第 1 行；P2收灯。 在 offset 11、第 2 行。
const H1_TEXT = 'P1推门。Q1亮起。\nP2收灯。';
// H2：P3叹气。\n灯亮起又灭。\nQ2熄灭。
//     Q2熄灭。 在 offset 13、第 3 行；“亮起”在 offset 7，但完整引句“Q1亮起。”不在本章。
const H2_TEXT = 'P3叹气。\n灯亮起又灭。\nQ2熄灭。';
// H4：同一引句出现 2 次（offset 0 与 6）。
const H4_TEXT = 'Q1亮起。\nQ1亮起。';
// H5：同一引句出现 4 次。
const H5_TEXT = 'Q1亮起。Q1亮起。Q1亮起。Q1亮起。';

const ROW_KEYS = ['index', 'point', 'state'];
const POINT_KEYS = ['line', 'offset'];
const STATES = ['held', 'unavailable', 'stale', 'missing', 'multiple', 'located'];

function chapter(chapterId, revisionId = REV_A, text = '') {
  return { chapterId, revisionId, text };
}

function basis(chapterId, quote, revisionId = REV_A) {
  return { chapterId, revisionId, quote };
}

/** 造一条候选依据行；fragment 传 undefined 时省略该键（与“未给片段”同形）。 */
function item(holder, kind, memory, basisValue, fragment, extra = {}) {
  return {
    holder,
    kind,
    memory,
    basis: basisValue,
    ...(fragment === undefined ? {} : { fragment }),
    ...extra,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** 逐行核对形状：固定键、合法 state、仅 located 有 point、point 只有 offset/line。 */
function assertRowShape(row, label) {
  assert.equal(row !== null && typeof row === 'object' && !Array.isArray(row), true, `${label}: row 必须是普通对象`);
  assert.equal(Object.getPrototypeOf(row), Object.prototype, `${label}: row 应是普通对象`);
  assert.deepEqual(Object.keys(row).sort(), ROW_KEYS, `${label}: row 只能有 index/state/point`);
  assert.equal(Number.isSafeInteger(row.index) && row.index >= 0, true, `${label}: index 必须是 0 起整数`);
  assert.equal(STATES.includes(row.state), true, `${label}: state 不在契约集合内：${row.state}`);
  assert.equal(Object.hasOwn(row, 'point'), true, `${label}: point 键必须存在`);
  if (row.state === 'located') {
    assert.equal(row.point !== null && typeof row.point === 'object' && !Array.isArray(row.point), true, `${label}: located 必须带 point`);
    assert.equal(Object.getPrototypeOf(row.point), Object.prototype, `${label}: point 应是普通对象`);
    assert.deepEqual(Object.keys(row.point).sort(), POINT_KEYS, `${label}: point 只能有 offset/line`);
    assert.equal(Number.isSafeInteger(row.point.offset) && row.point.offset >= 0, true, `${label}: offset 必须是 0 起整数`);
    assert.equal(Number.isSafeInteger(row.point.line) && row.point.line >= 1, true, `${label}: line 必须是 1 起整数`);
  } else {
    assert.equal(row.point, null, `${label}: 非 located 行 point 必须为 null`);
  }
  return row;
}

/** 核对成功结果：严格白名单、行序按原下标、行形状与期望逐项相等（期望可省略，仅核对形状）。 */
function assertSuccess(result, expectedRows, label) {
  assert.equal(result !== null && typeof result === 'object' && !Array.isArray(result), true, `${label}: 结果必须是对象`);
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label}: 结果应是普通对象`);
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'rows'], `${label}: 成功结果只能有 ok/rows`);
  assert.equal(result.ok, true, `${label}: 应成功：${JSON.stringify(result)}`);
  assert.equal(Array.isArray(result.rows), true, `${label}: rows 必须是数组`);
  assert.equal(Object.getPrototypeOf(result.rows), Array.prototype, `${label}: rows 应是普通数组`);
  for (const row of result.rows) assertRowShape(row, label);
  const indexes = result.rows.map(row => row.index);
  assert.deepEqual(indexes, [...indexes].sort((left, right) => left - right), `${label}: 行须按原输入下标升序`);
  assert.equal(new Set(indexes).size, indexes.length, `${label}: 原输入下标不得重复`);
  if (expectedRows !== undefined) {
    const actual = result.rows.map(row => ({ index: row.index, state: row.state, point: row.point }));
    assert.deepEqual(actual, expectedRows, label);
  }
  return result;
}

/** 核对失败结果：只有 ok/code 两键；不给原因、路径或异常信息。 */
function assertFailure(result, code, label) {
  assert.deepEqual(result, { ok: false, code }, label);
  assert.equal(result !== null && typeof result === 'object', true, `${label}: 失败也必须是对象`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}: 失败结果只能有 ok/code`);
  return result;
}

function assertInvalid(result, label) {
  return assertFailure(result, 'invalid', label);
}

function auditOk(input, expectedRows, label) {
  return assertSuccess(auditPersonalBasis(input), expectedRows, label);
}

/* ------------------------------------------------------------------ */
/* C01 只有本人听到                                                     */
/* ------------------------------------------------------------------ */

test('C01 只有本人听到：只列 holder 精确等于 actor 的行，同句、同版与正文出现都不派生给旁人', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H2', REV_A, H2_TEXT)];
  const items = [
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 0 本人听到
    item('P2', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 1 旁人，同句同依据
    item('p1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 2 仅大小写不同
    item('P10', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 3 仅前缀相同
    item('P1', 'heard', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'), // 4 本人听到
    item('P2', 'heard', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'), // 5 旁人
    item('P1', 'experience', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'), // 6 本人经历同样只列本人
    item('P 1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 7 名字含内部空格，按精确值处理
    item('P  1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 8 内部空格数不同即不同名
  ];
  const input = { expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items };

  // P1 只拿到自己的 0、4、6。P2 在正文与批次里都出现、且与 P1 同句同依据，也不因此进入 P1 的行。
  const p1 = auditOk(input, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 4, state: 'located', point: { offset: 13, line: 3 } },
    { index: 6, state: 'located', point: { offset: 13, line: 3 } },
  ], 'C01-P1');
  assert.equal(JSON.stringify(p1).includes('P2'), false, 'P1 的结果不得出现旁人的名字');

  // 同一个输入换成 P2 查：只拿到 1、5；P1 的本人行不会因同句或同章倒给 P2。
  auditOk({ ...input, actor: 'P2' }, [
    { index: 1, state: 'located', point: { offset: 5, line: 1 } },
    { index: 5, state: 'located', point: { offset: 13, line: 3 } },
  ], 'C01-P2');

  // 精确区分大小写、前缀与内部空格；没有此人的行时返回空 rows（即便正文里出现过 P3）。
  auditOk({ ...input, actor: 'p1' }, [{ index: 2, state: 'located', point: { offset: 5, line: 1 } }], 'C01-p1');
  auditOk({ ...input, actor: 'P10' }, [{ index: 3, state: 'located', point: { offset: 5, line: 1 } }], 'C01-P10');
  auditOk({ ...input, actor: 'P 1' }, [{ index: 7, state: 'located', point: { offset: 5, line: 1 } }], 'C01-space');
  assert.deepEqual(auditOk({ ...input, actor: 'P3' }, [], 'C01-none').rows, []);
  // 内部空格数不同的两个名字是两个不同的人：P  1 只拿到 8，不会拿到 P 1 的 7。
  auditOk({ ...input, actor: 'P  1' }, [{ index: 8, state: 'located', point: { offset: 5, line: 1 } }], 'C01-two-spaces');
});

/* ------------------------------------------------------------------ */
/* C02 仅正式记忆（remembers）才进入定位，记不清不检索                   */
/* ------------------------------------------------------------------ */

test('C02 仅正式记忆：forgot/uncertain/unknown 一律 held 且不检索，remembers 才定位，belief 不参与', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H2', REV_A, H2_TEXT)];
  const items = [
    item('P1', 'heard', 'forgot', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 0 忘记 -> held
    item('P1', 'experience', 'uncertain', basis('H9', 'Q1亮起。'), 'Q1亮起。'), // 1 记不清 + 缺章 -> held（不检索）
    item('P1', 'relationship', 'unknown', basis('H1', 'Q1亮起。', REV_B), 'Q1亮起。'), // 2 未知 + 换版 -> held（不检索）
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 3 located
    item('P1', 'experience', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'), // 4 located
    item('P1', 'relationship', 'remembers', basis('H1', 'Q1亮起。'), '亮起'), // 5 located（片段为引文内连续子串）
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { belief: 'rejects' }), // 6 located
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { belief: 'unknown' }), // 7 located
    item('P1', 'experience', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { belief: 'doubts' }), // 8 located
    item('P1', 'heard', 'forgot', basis('H1', 'Q1亮起。'), undefined), // 9 缺片段且非正式记忆 -> held
  ];
  const result = auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items }, [
    { index: 0, state: 'held', point: null },
    { index: 1, state: 'held', point: null },
    { index: 2, state: 'held', point: null },
    { index: 3, state: 'located', point: { offset: 5, line: 1 } },
    { index: 4, state: 'located', point: { offset: 13, line: 3 } },
    { index: 5, state: 'located', point: { offset: 5, line: 1 } },
    { index: 6, state: 'located', point: { offset: 5, line: 1 } },
    { index: 7, state: 'located', point: { offset: 5, line: 1 } },
    { index: 8, state: 'located', point: { offset: 5, line: 1 } },
    { index: 9, state: 'held', point: null },
  ], 'C02');
  // 记得不等于相信：belief 只被忽略，既不改 state，也不出现在结果里。
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('belief'), false, '结果不回显 belief');
  assert.equal(serialized.includes('rejects'), false, '结果不把 belief 值回显');
});

/* ------------------------------------------------------------------ */
/* C03 对象反向：关系方向只看 holder                                    */
/* ------------------------------------------------------------------ */

test('C03 对象反向：关系方向只看 holder，target 不因同句或同依据获得该行', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT)];
  const sharedBasis = basis('H1', 'Q1亮起。');
  const p1ToP2 = item('P1', 'relationship', 'remembers', sharedBasis, 'Q1亮起。', { target: 'P2' });
  const p2ToP1 = item('P2', 'relationship', 'remembers', sharedBasis, 'Q1亮起。', { target: 'P1' });
  const batch = [p1ToP2, p2ToP1];

  // 双方各说一条时，P1 只拿自己发起的 0，P2 只拿自己发起的 1；target 不产生反向投递。
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items: batch }, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C03-P1');
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P2', items: batch }, [
    { index: 1, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C03-P2');

  // 只有 P1→P2 一条时，被写成 target 的 P2 没有任何行：同句同依据不等于 P2 的本人依据。
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P2', items: [p1ToP2] }, [], 'C03-target-empty');
  // 只有 P2→P1 一条时，被写成 target 的 P1 也没有任何行。
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items: [p2ToP1] }, [], 'C03-reverse');

  // 关系方向只由 holder 决定：省略 target 与写了 target 对结论无影响，均只按 holder 命中本人。
  const noTarget = item('P1', 'relationship', 'remembers', sharedBasis, 'Q1亮起。');
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items: [noTarget] }, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C03-no-target');
});

/* ------------------------------------------------------------------ */
/* C04 作者概括与私念                                                   */
/* ------------------------------------------------------------------ */

test('C04 作者概括与私念：author/private 即使原句可定位、片段吻合也 held，且跳过章节检索', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT)];
  const items = [
    item('P1', 'author', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { privateNote: 'PRIVATE-A' }), // 0 held
    item('P1', 'private', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { privateNote: 'PRIVATE-B' }), // 1 held
    item('P1', 'author', 'remembers', basis('H9', 'Q1亮起。'), 'Q1亮起。'), // 2 缺章也 held，不得变 unavailable
    item('P1', 'private', 'remembers', basis('H1', 'Q1亮起。', REV_B), 'Q1亮起。'), // 3 换版也 held，不得变 stale
    item('P1', 'private', 'remembers', basis('H1', 'Q1亮起。'), '亮起。'), // 4 片段合规也不检索 -> held
    item('P2', 'author', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 5 非本人不列
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 6 对照：正式听闻可定位
  ];
  const result = auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items }, [
    { index: 0, state: 'held', point: null },
    { index: 1, state: 'held', point: null },
    { index: 2, state: 'held', point: null },
    { index: 3, state: 'held', point: null },
    { index: 4, state: 'held', point: null },
    { index: 6, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C04');
  // 作者概括与私念不是投给演员的材料；作者私念字段不得随结果回显。
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false, '私念内容不得回显');
});

/* ------------------------------------------------------------------ */
/* C05 非连续半句：片段必须在 quote.trim() 内逐字连续                     */
/* ------------------------------------------------------------------ */

test('C05 非连续半句：片段必须是 quote.trim() 内逐字连续子串，不从整句或全章捞取，且先于查章', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT)];
  const longQuote = 'P1推门。Q1亮起。'; // H1 第 1 行 offset 0；片段“Q1亮起。”在其内 offset 5
  const items = [
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P1推门。'), // 0 连续前缀 -> located {0,1}
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'Q1亮起。'), // 1 连续后缀 -> located {0,1}（点是完整引句起点，不是片段起点 5）
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P1。Q1亮起。'), // 2 跳过“推门” -> held
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P1推门。亮起。'), // 3 跳过“Q1” -> held
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P1Q1亮起。'), // 4 拼接两段 -> held
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P2收灯。'), // 5 片段在原章别处、不在引句内 -> held
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P1推门。Q1亮起。\n'), // 6 多出引句外的换行 -> held
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'p1推门。'), // 7 大小写不同 -> held
    item('P1', 'heard', 'remembers', basis('H1', longQuote), 'P1推门。Q1亮起。\nP2收灯。'), // 8 片段比引句长 -> held
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), undefined), // 9 缺片段 -> held
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1。'), // 10 非连续半句 -> held
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), '亮起'), // 11 连续子串 -> located {5,1}
  ];
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items }, [
    { index: 0, state: 'located', point: { offset: 0, line: 1 } },
    { index: 1, state: 'located', point: { offset: 0, line: 1 } },
    { index: 2, state: 'held', point: null },
    { index: 3, state: 'held', point: null },
    { index: 4, state: 'held', point: null },
    { index: 5, state: 'held', point: null },
    { index: 6, state: 'held', point: null },
    { index: 7, state: 'held', point: null },
    { index: 8, state: 'held', point: null },
    { index: 9, state: 'held', point: null },
    { index: 10, state: 'held', point: null },
    { index: 11, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C05');

  // 片段不连续 + 缺章 + 换版：held 先于查章，不得变成 unavailable/stale。
  const precedence = [
    item('P1', 'heard', 'remembers', basis('H9', longQuote), 'P1。Q1亮起。'), // 0
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。', REV_B), 'Q1。'), // 1
  ];
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items: precedence }, [
    { index: 0, state: 'held', point: null },
    { index: 1, state: 'held', point: null },
  ], 'C05-precedence');

  // 自检：片段“Q1亮起。”在 H1 正文 index 5，但完整引句从 0 开始，点报的是引句位置。
  assert.equal(H1_TEXT.indexOf('Q1亮起。'), 5);
  assert.equal(H1_TEXT.indexOf(longQuote), 0);
});

/* ------------------------------------------------------------------ */
/* C06 同句错章与换版                                                   */
/* ------------------------------------------------------------------ */

test('C06 同句错章与换版：只按 basis.chapterId 查该章，缺章 unavailable、异版 stale，不借别章别版补正', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H2', REV_A, H2_TEXT)];
  const items = [
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 0 located {5,1}
    item('P1', 'heard', 'remembers', basis('H2', 'Q1亮起。'), 'Q1亮起。'), // 1 同句在 H1，但 basis 指 H2 -> missing
    item('P1', 'heard', 'remembers', basis('H3', 'Q1亮起。'), 'Q1亮起。'), // 2 无章 -> unavailable
    item('P1', 'heard', 'remembers', basis('H3', 'Q1亮起。', REV_B), 'Q1亮起。'), // 3 无章且版本不同 -> unavailable（先看章）
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。', REV_B), 'Q1亮起。'), // 4 同章换版 -> stale
    item('P1', 'heard', 'remembers', basis('H2', 'Q2熄灭。', REV_B), 'Q2熄灭。'), // 5 同章换版，正文有原句也 stale
    item('P1', 'heard', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'), // 6 H2 同版 -> located {13,3}
    item('P1', 'heard', 'remembers', basis('H1', 'Q2熄灭。'), 'Q2熄灭。'), // 7 同句在 H2，但 basis 指 H1 -> missing
    item('P1', 'heard', 'remembers', basis('H2', 'Q1亮起。'), '亮起'), // 8 片段在 H2 确实出现，但完整 quote 不在 -> missing
    item('P1', 'heard', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'), // 9 独立重复项仍 located
  ];
  auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items }, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'missing', point: null },
    { index: 2, state: 'unavailable', point: null },
    { index: 3, state: 'unavailable', point: null },
    { index: 4, state: 'stale', point: null },
    { index: 5, state: 'stale', point: null },
    { index: 6, state: 'located', point: { offset: 13, line: 3 } },
    { index: 7, state: 'missing', point: null },
    { index: 8, state: 'missing', point: null },
    { index: 9, state: 'located', point: { offset: 13, line: 3 } },
  ], 'C06');

  // 自检：H2 正文有“亮起”（index 7）但没有完整引句“Q1亮起。”；H1 没有“Q2熄灭。”。
  // 第 8 项因此证明定位的是完整 quote，而不是片段；错章/换版都不从另一章或另一版补值。
  assert.equal(H2_TEXT.indexOf('亮起'), 7);
  assert.equal(H2_TEXT.indexOf('Q1亮起。'), -1);
  assert.equal(H1_TEXT.indexOf('Q2熄灭。'), -1);
});

/* ------------------------------------------------------------------ */
/* C07 独立两项同字与多处命中                                            */
/* ------------------------------------------------------------------ */

test('C07 独立两项同字与多处命中：同字不去重；重复引文为 multiple，只给 state 与 null', () => {
  const chapters = [
    chapter('H1', REV_A, H1_TEXT),
    chapter('H4', REV_A, H4_TEXT),
    chapter('H5', REV_A, H5_TEXT),
  ];
  const items = [
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 0 located {5,1}
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 1 与 0 完全相同，独立保留
    item('P1', 'experience', 'remembers', basis('H1', 'Q1亮起。'), '亮起'), // 2 同句同依据的另一项，仍独立
    item('P1', 'heard', 'remembers', basis('H4', 'Q1亮起。'), 'Q1亮起。'), // 3 H4 两次 -> multiple
    item('P1', 'heard', 'remembers', basis('H5', 'Q1亮起。'), 'Q1亮起。'), // 4 H5 四次 -> multiple
  ];
  const result = auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items }, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'located', point: { offset: 5, line: 1 } },
    { index: 2, state: 'located', point: { offset: 5, line: 1 } },
    { index: 3, state: 'multiple', point: null },
    { index: 4, state: 'multiple', point: null },
  ], 'C07');

  // 同字两项各自成行、各自新建对象，不按同字合并、不共用 point 引用。
  assert.notEqual(result.rows[0], result.rows[1]);
  assert.notEqual(result.rows[0].point, result.rows[1].point);
  assert.equal(result.rows[0].state, result.rows[1].state);
  assert.deepEqual(result.rows[0].point, result.rows[1].point);
  assert.notEqual(result.rows[0].index, result.rows[1].index, '两项保留各自的原输入下标');

  // 多处命中的行只给 state 与 null：不输出 points/match/more 或挑第一处当唯一。
  for (const row of result.rows.slice(3)) {
    assert.equal(Object.hasOwn(row, 'points'), false, 'multiple 行不得带 points');
    assert.equal(Object.hasOwn(row, 'match'), false, 'multiple 行不得带 match');
    assert.equal(Object.hasOwn(row, 'more'), false, 'multiple 行不得带 more');
    assert.equal(row.point, null);
  }

  // 自检：H4 两处、H5 四处，确为重复引文而非唯一。
  assert.deepEqual([H4_TEXT.indexOf('Q1亮起。'), H4_TEXT.lastIndexOf('Q1亮起。')], [0, 6]);
  assert.equal(H5_TEXT.split('Q1亮起。').length - 1, 4);
});

/* ------------------------------------------------------------------ */
/* C08 同批好坏依据并存                                                 */
/* ------------------------------------------------------------------ */

test('C08 同批好坏依据并存：located/held/stale/unavailable/missing/multiple 按原索引并存，非本人行跳过但保留原编号', () => {
  const chapters = [
    chapter('H1', REV_A, H1_TEXT),
    chapter('H2', REV_A, H2_TEXT),
    chapter('H4', REV_A, H4_TEXT),
    chapter('H5', REV_A, H5_TEXT),
  ];
  const items = [
    item('P2', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 0 非本人 -> 不列
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 1 located {5,1}
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1'), // 2 连续片段 -> located {5,1}
    item('P1', 'experience', 'forgot', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 3 held
    item('P1', 'author', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 4 held
    item('P1', 'relationship', 'remembers', basis('H1', 'Q1亮起。', REV_B), 'Q1亮起。'), // 5 stale
    item('P1', 'private', 'remembers', basis('H3', 'Q1亮起。'), 'Q1亮起。'), // 6 held（私念先于缺章）
    item('P1', 'heard', 'remembers', basis('H3', 'Q1亮起。'), 'Q1亮起。'), // 7 unavailable
    item('P1', 'heard', 'remembers', basis('H2', 'Q1亮起。'), 'Q1亮起。'), // 8 missing
    item('P1', 'heard', 'remembers', basis('H4', 'Q1亮起。'), 'Q1亮起。'), // 9 multiple
    item('P1', 'heard', 'remembers', basis('H5', 'Q1亮起。'), 'Q1亮起。'), // 10 multiple
    item('P1', 'heard', 'remembers', basis('H1', 'P1推门。Q1亮起。'), 'Q1亮起。'), // 11 located {0,1}（完整引句起点）
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1。'), // 12 held（非连续）
    item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), undefined), // 13 held（缺片段）
    item('P2', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), // 14 非本人 -> 不列
    item('P1', 'relationship', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { target: 'P2' }), // 15 located，target 不改方向
  ];
  const result = auditOk({ expectedVersionId: V1, versionId: V1, chapters, actor: 'P1', items }, [
    { index: 1, state: 'located', point: { offset: 5, line: 1 } },
    { index: 2, state: 'located', point: { offset: 5, line: 1 } },
    { index: 3, state: 'held', point: null },
    { index: 4, state: 'held', point: null },
    { index: 5, state: 'stale', point: null },
    { index: 6, state: 'held', point: null },
    { index: 7, state: 'unavailable', point: null },
    { index: 8, state: 'missing', point: null },
    { index: 9, state: 'multiple', point: null },
    { index: 10, state: 'multiple', point: null },
    { index: 11, state: 'located', point: { offset: 0, line: 1 } },
    { index: 12, state: 'held', point: null },
    { index: 13, state: 'held', point: null },
    { index: 15, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C08');

  // 非本人行被跳过，但其余行的 index 仍是原输入下标（0 与 14 留下空档，不重排、不压缩）。
  assert.deepEqual(result.rows.map(row => row.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15]);
  assert.equal(result.rows.some(row => row.index === 0 || row.index === 14), false);
});

/* ------------------------------------------------------------------ */
/* C09 版本门禁                                                         */
/* ------------------------------------------------------------------ */

test('C09 版本门禁：两个版本键合法且逐字相同才继续，不等返回 version，坏键 invalid', () => {
  const chapters = [chapter('H1', REV_A, H1_TEXT)];
  const items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')];
  const base = { chapters, actor: 'P1', items };
  const locatedRow = [{ index: 0, state: 'located', point: { offset: 5, line: 1 } }];

  // 相同的普通键与长键都可用（长键 > 300 单元；版本键不设长度上限）。
  assert.equal(LONG_V.length > 300, true);
  auditOk({ ...base, expectedVersionId: V1, versionId: V1 }, locatedRow, 'C09-equal');
  auditOk({ ...base, expectedVersionId: LONG_V, versionId: LONG_V }, locatedRow, 'C09-long');

  // 合法但逐字不同（差一个字符、仅大小写不同、长键尾部差一字符）-> version，只有 ok/code 两键。
  assertFailure(auditPersonalBasis({ ...base, expectedVersionId: V1, versionId: 'V-P07-C-02' }), 'version', 'C09-diff');
  assertFailure(auditPersonalBasis({ ...base, expectedVersionId: V1, versionId: 'v-p07-c-01' }), 'version', 'C09-case');
  assertFailure(auditPersonalBasis({ ...base, expectedVersionId: LONG_V, versionId: `${LONG_V}x` }), 'version', 'C09-long-diff');

  // 版本门禁先于其余字段：逐字不同时不继续读 actor/chapters/items（缺字段或坏形状也先报 version）。
  assertFailure(auditPersonalBasis({ expectedVersionId: V1, versionId: 'V-P07-C-02' }), 'version', 'C09-minimal');
  assertFailure(
    auditPersonalBasis({ expectedVersionId: V1, versionId: 'V-P07-C-02', chapters: 'bad', actor: 'P1', items: 'bad' }),
    'version',
    'C09-before-structure',
  );

  // 缺键、空白、非字符串、首尾空白、控制字符一律 invalid（不能当成 version）。
  const badVersions = [
    { ...base, versionId: V1 }, // 缺 expectedVersionId
    { ...base, expectedVersionId: V1 }, // 缺 versionId
    { ...base, expectedVersionId: 1, versionId: V1 },
    { ...base, expectedVersionId: V1, versionId: null },
    { ...base, expectedVersionId: V1, versionId: '' },
    { ...base, expectedVersionId: '', versionId: '' },
    { ...base, expectedVersionId: ' ', versionId: ' ' },
    { ...base, expectedVersionId: ` ${V1}`, versionId: ` ${V1}` },
    { ...base, expectedVersionId: `${V1} `, versionId: `${V1} ` },
    { ...base, expectedVersionId: V1, versionId: 'V1\n' },
    { ...base, expectedVersionId: V1, versionId: 'V\u0001' },
  ];
  for (const [index, input] of badVersions.entries()) assertInvalid(auditPersonalBasis(input), `C09-bad-${index}`);
});

/* ------------------------------------------------------------------ */
/* C10 严格白名单与无回显                                               */
/* ------------------------------------------------------------------ */

test('C10 严格白名单与无回显：成功只含 index/state/point，失败只含 ok/code，不泄漏名字、原文、私念或片段', () => {
  // 运行时只导出 auditPersonalBasis；类型导出在编译后不存在。
  assert.deepEqual(Object.keys(personalBasis).sort(), ['auditPersonalBasis']);

  const markerText = 'MARK-TEXT-甲。MARK-TEXT-乙。\nMARK-TEXT-丙。';
  const chapters = [
    { chapterId: 'H-MARK', revisionId: REV_A, text: markerText, title: 'MARK-TITLE', order: 1 },
    { chapterId: 'H-DUP', revisionId: REV_B, text: 'MARK-TEXT-甲。MARK-TEXT-甲。', title: 'MARK-TITLE-2' },
  ];
  const items = [
    {
      holder: 'P1', kind: 'heard', memory: 'remembers', target: 'MARK-TARGET', source: 'MARK-SOURCE',
      belief: 'rejects', privateNote: 'MARK-PRIVATE', note: 'MARK-NOTE',
      basis: { chapterId: 'H-MARK', revisionId: REV_A, quote: 'MARK-TEXT-甲。', extra: 'MARK-BASIS' },
      fragment: 'MARK-TEXT-甲。',
    }, // 0 located
    {
      holder: 'P1', kind: 'relationship', memory: 'remembers', target: 'MARK-TARGET-2',
      basis: { chapterId: 'H-DUP', revisionId: REV_B, quote: 'MARK-TEXT-甲。' },
      fragment: 'MARK-TEXT-甲。',
    }, // 1 multiple
    {
      holder: 'P2', kind: 'heard', memory: 'remembers', privateNote: 'MARK-PRIVATE-2',
      basis: { chapterId: 'H-MARK', revisionId: REV_A, quote: 'MARK-TEXT-甲。' },
      fragment: 'MARK-TEXT-甲。',
    }, // 2 非本人
  ];
  const input = {
    expectedVersionId: V1, versionId: V1, projectId: 'MARK-PROJECT',
    chapters, actor: 'P1', items, note: 'MARK-ROOT',
  };
  const result = auditOk(input, [
    { index: 0, state: 'located', point: { offset: 0, line: 1 } },
    { index: 1, state: 'multiple', point: null },
  ], 'C10');

  // 结果逐层白名单：普通原型、键精确；point 只在 located 出现且只有 offset/line；multiple 不带点。
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'rows']);
  assert.deepEqual(Object.keys(result.rows[0]).sort(), ROW_KEYS);
  assert.deepEqual(Object.keys(result.rows[0].point).sort(), POINT_KEYS);
  assert.equal(Object.getPrototypeOf(result.rows[0].point), Object.prototype);
  assert.deepEqual(Object.keys(result.rows[1]).sort(), ROW_KEYS);
  assert.equal(result.rows[1].point, null);

  // 无回显：序列化结果不得含人物名、原文、引句、片段、章节/修订标识、私念、目标、来源或额外备注。
  const serialized = JSON.stringify(result);
  for (const marker of [
    'P1', 'P2', 'H-MARK', 'H-DUP', 'MARK-', 'sha256', 'a'.repeat(64), 'b'.repeat(64),
    'PRIVATE', 'TARGET', 'SOURCE', 'TITLE', 'PROJECT', 'NOTE', 'belief', 'target', 'source',
    'fragment', 'quote', 'chapter', 'revision', 'actor', 'holder', 'reason', 'message', 'path',
  ]) {
    assert.equal(serialized.includes(marker), false, `成功结果不应回显 ${JSON.stringify(marker)}`);
  }
  // 成功时不得带失败码、原因、消息、定位明细或输入集合。
  for (const key of ['code', 'reason', 'message', 'error', 'points', 'match', 'more', 'items', 'actor', 'chapters']) {
    assert.equal(Object.hasOwn(result, key), false, `成功结果不应有 ${key}`);
  }
  assert.deepEqual(JSON.parse(serialized), result, '结果应是可 JSON 往返的纯数据');

  // 失败严格只有 ok/code；不得夹带原因、路径、异常或任何输入内容。
  const failure = auditPersonalBasis({ ...input, actor: '' });
  assertFailure(failure, 'invalid', 'C10-failure');
  const failureSerialized = JSON.stringify(failure);
  for (const marker of ['P1', 'MARK-', 'H-MARK', 'sha256', 'actor', 'Error', 'at ', 'boom']) {
    assert.equal(failureSerialized.includes(marker), false, `失败结果不应回显 ${JSON.stringify(marker)}`);
  }
});

/* ------------------------------------------------------------------ */
/* C11 空集合、无此人与限量                                             */
/* ------------------------------------------------------------------ */

test('C11 空集合与限量：空 chapters/items、无此人、空正文的边界；chapters ≤256、items ≤128', () => {
  // 空 items / 空 chapters / 无此人：成功且 rows 为空的新数组。
  const noItems = { expectedVersionId: V1, versionId: V1, chapters: [chapter('H1', REV_A, H1_TEXT)], actor: 'P1', items: [] };
  assert.deepEqual(auditOk(noItems, [], 'C11-no-items').rows, []);
  const noChapters = { expectedVersionId: V1, versionId: V1, chapters: [], actor: 'P1', items: [] };
  assert.deepEqual(auditOk(noChapters, [], 'C11-no-chapters').rows, []);
  const otherOnly = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT)],
    actor: 'P9',
    items: [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')],
  };
  assert.deepEqual(auditOk(otherOnly, [], 'C11-other-only').rows, []);

  // 空 chapters 合法：本人听闻行按章缺失 unavailable（不是 invalid）；author 行仍 held。
  const emptyWithItems = {
    expectedVersionId: V1, versionId: V1, chapters: [], actor: 'P1',
    items: [
      item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'),
      item('P1', 'author', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'),
    ],
  };
  auditOk(emptyWithItems, [
    { index: 0, state: 'unavailable', point: null },
    { index: 1, state: 'held', point: null },
  ], 'C11-empty-chapters');

  // text 为空字符串的章节合法：引句非空白但正文为空 -> missing。
  const emptyText = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H0', REV_A, '')],
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H0', 'Q1亮起。'), 'Q1亮起。')],
  };
  auditOk(emptyText, [{ index: 0, state: 'missing', point: null }], 'C11-empty-text');

  // 256 章恰好通过；第 256 章（下标 255）里的引句照常定位。
  const chapters256 = Array.from({ length: 256 }, (_, index) => chapter(`H${String(index)}`, REV_A, index === 255 ? 'Q1亮起。' : '空章。'));
  const input256 = {
    expectedVersionId: V1, versionId: V1,
    chapters: chapters256,
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H255', 'Q1亮起。'), 'Q1亮起。')],
  };
  auditOk(input256, [{ index: 0, state: 'located', point: { offset: 0, line: 1 } }], 'C11-256');
  assertInvalid(auditPersonalBasis({ ...input256, chapters: [...chapters256, chapter('H256', REV_A, '多出来。')] }), 'C11-257');

  // 128 项恰好通过；129 项 invalid。
  const items128 = Array.from({ length: 128 }, () => item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'));
  const input128 = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT)],
    actor: 'P1',
    items: items128,
  };
  const result128 = auditOk(input128, undefined, 'C11-128');
  assert.equal(result128.rows.length, 128, '128 项应逐项保留，不截断、不去重');
  assert.deepEqual(result128.rows[0], { index: 0, state: 'located', point: { offset: 5, line: 1 } });
  assert.deepEqual(result128.rows[127], { index: 127, state: 'located', point: { offset: 5, line: 1 } });
  assertInvalid(
    auditPersonalBasis({ ...input128, items: [...items128, item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')] }),
    'C11-129',
  );
});

/* ------------------------------------------------------------------ */
/* C12 结构校验：所有行先检查，坏结构统一 invalid                        */
/* ------------------------------------------------------------------ */

test('C12 结构校验：所有行先结构检查，坏字段、稀疏数组、重复章与超限统一 invalid，不返回部分结果', () => {
  const base = () => ({
    expectedVersionId: V1,
    versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT)],
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')],
  });
  let checked = 0;
  const expectInvalid = (label, value) => {
    const result = auditPersonalBasis(value);
    assertInvalid(result, label);
    checked += 1;
  };
  const mutate = (label, change) => {
    const input = base();
    change(input);
    expectInvalid(label, input);
  };

  // 根必须是普通对象。
  const rootCases = [
    ['null', null], ['undefined', undefined], ['zero', 0], ['number', 7], ['nan', NaN], ['infinity', Infinity],
    ['string', 'P1'], ['boolean', true], ['symbol', Symbol('s')], ['bigint', 1n], ['array', []], ['array-item', [null]],
    ['date', new Date(0)], ['map', new Map()], ['set', new Set()], ['regexp', /x/u], ['function', () => {}],
    ['custom-proto', Object.create({})],
  ];
  for (const [label, value] of rootCases) expectInvalid(`C12-root-${label}`, value);

  // actor：必填、非空、首尾无空白、无控制字符、必须是字符串。
  mutate('C12-actor-missing', input => { delete input.actor; });
  mutate('C12-actor-empty', input => { input.actor = ''; });
  mutate('C12-actor-leading-space', input => { input.actor = ' P1'; });
  mutate('C12-actor-trailing-space', input => { input.actor = 'P1 '; });
  mutate('C12-actor-control', input => { input.actor = 'P\t1'; });
  mutate('C12-actor-newline', input => { input.actor = 'P1\n'; });
  mutate('C12-actor-number', input => { input.actor = 1; });
  mutate('C12-actor-null', input => { input.actor = null; });

  // chapters：必填、普通数组、稠密、每章唯一、字段类型正确。
  mutate('C12-chapters-missing', input => { delete input.chapters; });
  mutate('C12-chapters-null', input => { input.chapters = null; });
  mutate('C12-chapters-object', input => { input.chapters = {}; });
  mutate('C12-chapters-string', input => { input.chapters = 'H1'; });
  mutate('C12-chapters-arraylike', input => { input.chapters = { 0: chapter('H1', REV_A, H1_TEXT), length: 1 }; });
  mutate('C12-chapters-entry-null', input => { input.chapters = [null]; });
  mutate('C12-chapters-entry-array', input => { input.chapters = [[]]; });
  mutate('C12-chapters-entry-string', input => { input.chapters = ['H1']; });
  mutate('C12-chapter-id-empty', input => { input.chapters = [chapter('', REV_A, 'x')]; });
  mutate('C12-chapter-id-leading-space', input => { input.chapters = [chapter(' H1', REV_A, 'x')]; });
  mutate('C12-chapter-id-control', input => { input.chapters = [chapter('H1\n', REV_A, 'x')]; });
  mutate('C12-chapter-id-number', input => { input.chapters = [chapter(7, REV_A, 'x')]; });
  mutate('C12-chapter-rev-noprefix', input => { input.chapters = [chapter('H1', 'a'.repeat(64), 'x')]; });
  mutate('C12-chapter-rev-upper', input => { input.chapters = [chapter('H1', `sha256:${'A'.repeat(64)}`, 'x')]; });
  mutate('C12-chapter-rev-short', input => { input.chapters = [chapter('H1', `sha256:${'a'.repeat(63)}`, 'x')]; });
  mutate('C12-chapter-rev-long', input => { input.chapters = [chapter('H1', `sha256:${'a'.repeat(65)}`, 'x')]; });
  mutate('C12-chapter-rev-nonhex', input => { input.chapters = [chapter('H1', `sha256:${'g'.repeat(64)}`, 'x')]; });
  mutate('C12-chapter-rev-number', input => { input.chapters = [chapter('H1', 7, 'x')]; });
  mutate('C12-chapter-text-null', input => { input.chapters = [chapter('H1', REV_A, null)]; });
  mutate('C12-chapter-text-number', input => { input.chapters = [chapter('H1', REV_A, 7)]; });
  mutate('C12-chapters-duplicate', input => { input.chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H1', REV_A, H1_TEXT)]; });
  mutate('C12-chapters-duplicate-diff', input => { input.chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H1', REV_B, '异文。')]; });
  mutate('C12-chapters-sparse-hole', input => { const list = [chapter('H1', REV_A, H1_TEXT)]; list.length = 2; input.chapters = list; });
  mutate('C12-chapters-sparse-delete', input => { const list = [chapter('H1', REV_A, H1_TEXT)]; delete list[0]; input.chapters = list; });
  mutate('C12-chapters-extra-prop', input => { const list = [chapter('H1', REV_A, H1_TEXT)]; list.note = 'extra'; input.chapters = list; });

  // items：必填、普通数组、稠密、每行先做结构检查（不管 holder 是不是 actor）。
  mutate('C12-items-missing', input => { delete input.items; });
  mutate('C12-items-null', input => { input.items = null; });
  mutate('C12-items-object', input => { input.items = {}; });
  mutate('C12-items-string', input => { input.items = 'x'; });
  mutate('C12-items-arraylike', input => { input.items = { 0: item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'), length: 1 }; });
  mutate('C12-items-entry-null', input => { input.items = [null]; });
  mutate('C12-items-entry-array', input => { input.items = [[]]; });
  mutate('C12-items-entry-string', input => { input.items = ['x']; });
  mutate('C12-items-sparse-hole', input => { const list = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; list.length = 2; input.items = list; });
  mutate('C12-items-sparse-delete', input => { const list = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; delete list[0]; input.items = list; });
  mutate('C12-items-extra-prop', input => { const list = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; list.note = 'extra'; input.items = list; });

  // 行字段：holder、kind、memory、basis、fragment 的类型与枚举。
  mutate('C12-item-holder-missing', input => { input.items = [{ kind: 'heard', memory: 'remembers', basis: basis('H1', 'Q1亮起。'), fragment: 'Q1亮起。' }]; });
  mutate('C12-item-holder-empty', input => { input.items = [item('', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-holder-trailing-space', input => { input.items = [item('P1 ', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-holder-control', input => { input.items = [item('P\u0001', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-holder-number', input => { input.items = [item(7, 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-kind-short', input => { input.items = [item('P1', 'hear', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-kind-case', input => { input.items = [item('P1', 'Heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-kind-missing', input => { input.items = [{ holder: 'P1', memory: 'remembers', basis: basis('H1', 'Q1亮起。'), fragment: 'Q1亮起。' }]; });
  mutate('C12-item-kind-number', input => { input.items = [item('P1', 1, 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-memory-invalid', input => { input.items = [item('P1', 'heard', 'remembers!', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-memory-believes', input => { input.items = [item('P1', 'heard', 'believes', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-memory-case', input => { input.items = [item('P1', 'heard', 'Remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-memory-missing', input => { input.items = [{ holder: 'P1', kind: 'heard', basis: basis('H1', 'Q1亮起。'), fragment: 'Q1亮起。' }]; });
  mutate('C12-item-memory-number', input => { input.items = [item('P1', 'heard', 1, basis('H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-item-basis-missing', input => { input.items = [{ holder: 'P1', kind: 'heard', memory: 'remembers', fragment: 'Q1亮起。' }]; });
  mutate('C12-item-basis-null', input => { input.items = [{ holder: 'P1', kind: 'heard', memory: 'remembers', basis: null, fragment: 'Q1亮起。' }]; });
  mutate('C12-item-basis-array', input => { input.items = [{ holder: 'P1', kind: 'heard', memory: 'remembers', basis: [], fragment: 'Q1亮起。' }]; });
  mutate('C12-basis-chapter-empty', input => { input.items = [item('P1', 'heard', 'remembers', basis('', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-basis-chapter-leading-space', input => { input.items = [item('P1', 'heard', 'remembers', basis(' H1', 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-basis-chapter-number', input => { input.items = [item('P1', 'heard', 'remembers', basis(7, 'Q1亮起。'), 'Q1亮起。')]; });
  mutate('C12-basis-rev-bad', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。', 'sha256:abc'), 'Q1亮起。')]; });
  mutate('C12-basis-rev-upper', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。', `sha256:${'A'.repeat(64)}`), 'Q1亮起。')]; });
  mutate('C12-basis-quote-empty', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', ''), 'Q1亮起。')]; });
  mutate('C12-basis-quote-blank', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', ' \t\n'), 'Q1亮起。')]; });
  mutate('C12-basis-quote-number', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 7), 'Q1亮起。')]; });
  mutate('C12-basis-quote-missing', input => { input.items = [{ holder: 'P1', kind: 'heard', memory: 'remembers', basis: { chapterId: 'H1', revisionId: REV_A }, fragment: 'Q1亮起。' }]; });
  mutate('C12-fragment-empty', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), '')]; });
  mutate('C12-fragment-blank', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), ' \t\n')]; });
  mutate('C12-fragment-ideographic-space', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), '\u3000')]; });
  mutate('C12-fragment-null', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), null)]; });
  mutate('C12-fragment-number', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 7)]; });
  mutate('C12-fragment-false', input => { input.items = [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), false)]; });

  // 结构性错误先于逐行结论：不属于 actor 的坏行、held 行里的坏 basis/片段、无人匹配时的坏章节，都整份 invalid。
  mutate('C12-other-row-blank-fragment', input => {
    input.items = [
      item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'),
      { holder: 'P2', kind: 'heard', memory: 'remembers', basis: basis('H1', 'Q1亮起。'), fragment: '   ' },
    ];
  });
  mutate('C12-other-row-bad-basis', input => {
    input.actor = 'P9';
    input.items = [{ holder: 'P2', kind: 'heard', memory: 'remembers', basis: { chapterId: 'H1', revisionId: 'bad', quote: 'Q1亮起。' }, fragment: 'Q1亮起。' }];
  });
  mutate('C12-author-bad-basis', input => { input.items = [item('P1', 'author', 'remembers', basis('H1', 'Q1亮起。', 'bad'), 'Q1亮起。')]; });
  mutate('C12-author-blank-fragment', input => { input.items = [item('P1', 'author', 'remembers', basis('H1', 'Q1亮起。'), '   ')]; });
  mutate('C12-private-bad-fragment', input => { input.items = [item('P1', 'private', 'remembers', basis('H1', 'Q1亮起。'), null)]; });
  mutate('C12-unmatched-actor-bad-chapter', input => {
    input.actor = 'P9';
    input.chapters = [chapter('H1', REV_A, H1_TEXT), chapter('H2', 'bad', 'x')];
    input.items = [];
  });
  mutate('C12-unmatched-actor-bad-row', input => {
    input.actor = 'P9';
    input.items = [{ holder: 'P2', kind: 'bogus', memory: 'remembers', basis: basis('H1', 'Q1亮起。'), fragment: 'Q1亮起。' }];
  });

  assert.ok(checked >= 80, `结构反例覆盖应足够多，实际 ${checked} 项`);
});

/* ------------------------------------------------------------------ */
/* C13 位置口径：复用 locatePreviewBasis                               */
/* ------------------------------------------------------------------ */

test('C13 位置口径：复用 locatePreviewBasis 的 CRLF/CR 归一、UTF-16 偏移与行号；quote 只 trim、内部不二次规范', () => {
  // CRLF 正文归一为 LF 后定位；quote 内部 CRLF 不转换，因此带 CRLF 的引文不命中。
  const crlfText = 'P1推门。Q1亮起。\r\nP2收灯。';
  assert.equal(crlfText.length, 17);
  assert.equal(crlfText.indexOf('Q1亮起。'), 5);
  const crlfInput = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H7', REV_A, crlfText)],
    actor: 'P1',
    items: [
      item('P1', 'heard', 'remembers', basis('H7', 'Q1亮起。\nP2收灯。'), 'Q1亮起。'), // 0 跨行引文（LF）-> located {5,1}
      item('P1', 'heard', 'remembers', basis('H7', 'Q1亮起。\r\nP2收灯。'), 'Q1亮起。'), // 1 quote 内部 CRLF 不二次规范 -> missing
      item('P1', 'heard', 'remembers', basis('H7', '  Q1亮起。  '), 'Q1亮起。'), // 2 quote 首尾空白按既有口径 trim -> located {5,1}
      item('P1', 'heard', 'remembers', basis('H7', 'Q1亮起。'), ' Q1'), // 3 片段不 trim，不是引文子串 -> held
      item('P1', 'heard', 'remembers', basis('H7', 'Q1亮起。'), 'Q1'), // 4 片段合法 -> located {5,1}
    ],
  };
  auditOk(crlfInput, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'missing', point: null },
    { index: 2, state: 'located', point: { offset: 5, line: 1 } },
    { index: 3, state: 'held', point: null },
    { index: 4, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C13-crlf');

  // 单独的 CR 也归一为一个 LF：Q1 从 offset 6、第 2 行开始。
  const crText = 'P1推门。\rQ1亮起。';
  assert.equal(crText.replace(/\r\n?/gu, '\n').indexOf('Q1亮起。'), 6);
  auditOk({
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H8', REV_A, crText)],
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H8', 'Q1亮起。'), 'Q1亮起。')],
  }, [{ index: 0, state: 'located', point: { offset: 6, line: 2 } }], 'C13-cr');

  // UTF-16 偏移：表情占 2 个单元、CRLF 归一后换行占 1 个；Q3 起点是 4（不是码点 3，也不是原始 5）。
  const emojiText = 'T😀\r\nQ3亮。';
  assert.equal(emojiText.length, 9);
  assert.equal('T😀\nQ3亮。'.length, 8);
  assert.equal('T😀\nQ3亮。'.indexOf('Q3亮。'), 4);
  auditOk({
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H6', REV_A, emojiText)],
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H6', 'Q3亮。'), 'Q3亮。')],
  }, [{ index: 0, state: 'located', point: { offset: 4, line: 2 } }], 'C13-utf16');
});

/* ------------------------------------------------------------------ */
/* C14 可选字段与额外字段不解读、不复制                                  */
/* ------------------------------------------------------------------ */

test('C14 可选与额外字段：target/source/belief/privateNote/备注与未知字段不解读、不复制、不影响结论', () => {
  const clean = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT), chapter('H2', REV_A, H2_TEXT)],
    actor: 'P1',
    items: [
      item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'),
      item('P1', 'experience', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'),
    ],
  };
  const cleanResult = auditOk(clean, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'located', point: { offset: 13, line: 3 } },
  ], 'C14-clean');

  const dirty = {
    expectedVersionId: V1, versionId: V1,
    projectId: 'PX', branchId: 'S1', note: 'MARK-ROOT', actorName: 'MARK-NAME',
    chapters: [
      { ...chapter('H1', REV_A, H1_TEXT), title: 'MARK-TITLE', order: 0, textSha256: 'MARK-SHA' },
      { ...chapter('H2', REV_A, H2_TEXT), title: 'MARK-TITLE-2', file: 'MARK-FILE' },
    ],
    actor: 'P1',
    items: [
      {
        holder: 'P1', kind: 'heard', memory: 'remembers', target: 'MARK-TARGET', source: 'MARK-SOURCE',
        belief: 'rejects', privateNote: 'MARK-PRIVATE', notes: ['MARK-NOTE'],
        basis: { chapterId: 'H1', revisionId: REV_A, quote: 'Q1亮起。', quoteHash: 'MARK-QH', source: 'MARK-BS' },
        fragment: 'Q1亮起。', channel: 'heard', recognizedFrom: 'MARK-FROM', extra: { deep: 'MARK-OBJ' },
      },
      {
        holder: 'P1', kind: 'experience', memory: 'remembers', target: { some: 'MARK-TARGET-OBJ' },
        belief: false, privateNote: { secret: 'MARK-PRIVATE-OBJ' }, note: 'MARK-NOTE',
        basis: { chapterId: 'H2', revisionId: REV_A, quote: 'Q2熄灭。', extra: 42 },
        fragment: 'Q2熄灭。', topics: ['MARK-TOPIC'],
      },
    ],
  };
  const dirtyResult = auditOk(dirty, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'located', point: { offset: 13, line: 3 } },
  ], 'C14-dirty');
  assert.deepEqual(dirtyResult, cleanResult, '额外字段与可选字段不得改变结论');
  const serialized = JSON.stringify(dirtyResult);
  for (const marker of ['MARK-', 'target', 'source', 'private', 'belief', 'note', 'channel', 'recognizedFrom', 'quoteHash', 'topic']) {
    assert.equal(serialized.includes(marker), false, `结果不应包含额外字段 ${marker}`);
  }

  // 显式 fragment: undefined 按“未给”处理（可选字段）：即使引句可定位，也因缺片段 held；与省略该键结论一致。
  const withUndefined = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT)],
    actor: 'P1',
    items: [{ holder: 'P1', kind: 'heard', memory: 'remembers', basis: basis('H1', 'Q1亮起。'), fragment: undefined }],
  };
  auditOk(withUndefined, [{ index: 0, state: 'held', point: null }], 'C14-fragment-undefined');
  const omitted = structuredClone(withUndefined);
  delete omitted.items[0].fragment;
  assert.deepEqual(auditPersonalBasis(withUndefined), auditPersonalBasis(omitted), '显式 undefined 与省略片段键应同结论');

  // belief 不把 remembers 变成相信/不信：rejects 仍按 remembers 定位；结果中也没有 belief 字段。
  assert.equal(Object.hasOwn(dirtyResult.rows[0], 'belief'), false);
  auditOk({
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT)],
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。', { belief: 'rejects' })],
  }, [{ index: 0, state: 'located', point: { offset: 5, line: 1 } }], 'C14-belief-ignored');
});

/* ------------------------------------------------------------------ */
/* C15 冻结输入、不变性与无缓存                                          */
/* ------------------------------------------------------------------ */

test('C15 冻结输入与无缓存：不改输入、不返回共享引用、每次新建、跨调用不记忆', () => {
  const input = {
    expectedVersionId: V1, versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT), chapter('H2', REV_A, H2_TEXT)],
    actor: 'P1',
    items: [
      item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'),
      item('P1', 'heard', 'remembers', basis('H2', 'Q2熄灭。'), 'Q2熄灭。'),
      item('P1', 'author', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。'),
    ],
  };
  const before = JSON.stringify(input);
  const expected = [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'located', point: { offset: 13, line: 3 } },
    { index: 2, state: 'held', point: null },
  ];

  // 深冻结输入可正常核对；输入内容与字段不变。
  const frozen = deepFreeze(structuredClone(input));
  const first = auditOk(frozen, expected, 'C15-first');
  const second = auditOk(frozen, expected, 'C15-second');
  assert.equal(JSON.stringify(frozen), before, '冻结输入不得被改写');

  // 非冻结输入同样只读。
  const unfrozen = structuredClone(input);
  const unfrozenBefore = JSON.stringify(unfrozen);
  auditOk(unfrozen, expected, 'C15-unfrozen');
  assert.equal(JSON.stringify(unfrozen), unfrozenBefore, '非冻结输入也不得被改写');

  // 每次新建结果、rows 与 point；同输入两次不共享引用（无缓存）。
  assert.notEqual(first, second);
  assert.notEqual(first.rows, second.rows);
  assert.notEqual(first.rows[0], second.rows[0]);
  assert.notEqual(first.rows[0].point, second.rows[0].point);
  assert.notEqual(first.rows[1].point, second.rows[1].point);

  // 改写首次返回不影响第二次及之后的调用。
  first.rows[0].state = 'held';
  first.rows[0].point.offset = 999;
  first.rows[0].point.line = 999;
  first.rows.push({ index: 99, state: 'held', point: null });
  assert.deepEqual(second.rows, expected, '首次返回被改写后，第二次结果保持不变');
  auditOk(frozen, expected, 'C15-third');
  assert.equal(JSON.stringify(frozen), before, '改写返回后输入仍未变');

  // 不跨调用记忆：同一对象改正文版本后再查，结论随输入变化；改回后恢复。
  const mutable = structuredClone(input);
  assert.deepEqual(auditPersonalBasis(mutable), second);
  mutable.chapters[0].revisionId = REV_B;
  auditOk(mutable, [
    { index: 0, state: 'stale', point: null },
    { index: 1, state: 'located', point: { offset: 13, line: 3 } },
    { index: 2, state: 'held', point: null },
  ], 'C15-mutated');
  mutable.chapters[0].revisionId = REV_A;
  mutable.items[1].basis.chapterId = 'H1';
  auditOk(mutable, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 1, state: 'missing', point: null },
    { index: 2, state: 'held', point: null },
  ], 'C15-redirected');
});

/* ------------------------------------------------------------------ */
/* C16 不抛异常与坏读取                                                 */
/* ------------------------------------------------------------------ */

test('C16 不抛异常：null、原始值、数组、类实例、抛错 getter 与代理一律安全 invalid，不泄漏异常信息', () => {
  const weird = [
    null, undefined, 0, 1, -1, NaN, Infinity, '', 'P1', true, false, Symbol('s'), 1n,
    [], [null], new Date(0), new Map(), new Set(), /x/u, () => {}, Object.create({}),
    new (class Sample { constructor() { this.expectedVersionId = V1; this.versionId = V1; } })(),
  ];
  for (const [index, value] of weird.entries()) assertInvalid(auditPersonalBasis(value), `C16-weird-${index}`);

  const baseInput = () => ({
    expectedVersionId: V1,
    versionId: V1,
    chapters: [chapter('H1', REV_A, H1_TEXT)],
    actor: 'P1',
    items: [item('P1', 'heard', 'remembers', basis('H1', 'Q1亮起。'), 'Q1亮起。')],
  });

  // 根字段、版本键、行字段、章节字段、basis 字段的 getter 抛错：一律安全 invalid，不向调用方抛原生异常。
  const rootGetter = baseInput();
  Object.defineProperty(rootGetter, 'actor', { get() { throw new Error('BOOM-ROOT'); } });
  assertInvalid(auditPersonalBasis(rootGetter), 'C16-root-getter');

  const versionGetter = baseInput();
  Object.defineProperty(versionGetter, 'versionId', { get() { throw new Error('BOOM-VERSION'); } });
  assertInvalid(auditPersonalBasis(versionGetter), 'C16-version-getter');

  const itemGetter = baseInput();
  Object.defineProperty(itemGetter.items[0], 'holder', { get() { throw new Error('BOOM-ITEM'); } });
  assertInvalid(auditPersonalBasis(itemGetter), 'C16-item-getter');

  const chapterGetter = baseInput();
  Object.defineProperty(chapterGetter.chapters[0], 'text', { get() { throw new Error('BOOM-CHAPTER'); } });
  assertInvalid(auditPersonalBasis(chapterGetter), 'C16-chapter-getter');

  const basisGetter = baseInput();
  Object.defineProperty(basisGetter.items[0].basis, 'quote', { get() { throw new Error('BOOM-BASIS'); } });
  assertInvalid(auditPersonalBasis(basisGetter), 'C16-basis-getter');

  // 代理：读取原型或 own 属性时抛错，也按坏输入处理。
  const protoProxy = new Proxy({}, { getPrototypeOf() { throw new Error('BOOM-PROTO'); } });
  assertInvalid(auditPersonalBasis(protoProxy), 'C16-proto-proxy');
  const ownProxy = new Proxy(baseInput(), { getOwnPropertyDescriptor() { throw new Error('BOOM-OWN'); } });
  assertInvalid(auditPersonalBasis(ownProxy), 'C16-own-proxy');

  // 失败结果不得包含异常文本、栈或输入内容。
  for (const result of [auditPersonalBasis(rootGetter), auditPersonalBasis(versionGetter), auditPersonalBasis(itemGetter)]) {
    const serialized = JSON.stringify(result);
    for (const marker of ['BOOM', 'Error', 'at ', 'actor', 'P1', 'H1', 'Q1']) {
      assert.equal(serialized.includes(marker), false, `失败结果不得回显 ${JSON.stringify(marker)}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* C17 保留标识按普通值处理                                              */
/* ------------------------------------------------------------------ */

test('C17 保留标识：actor/holder/chapterId 为 __proto__、constructor 等按普通标识处理，不污染原型、不串行', () => {
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort();
  const chapters = [
    chapter('__proto__', REV_A, H1_TEXT),
    chapter('constructor', REV_A, 'P3叹气。\nQ2熄灭。'),
  ];
  const items = [
    item('__proto__', 'heard', 'remembers', basis('__proto__', 'Q1亮起。'), 'Q1亮起。'), // 0 located {5,1}
    item('constructor', 'heard', 'remembers', basis('constructor', 'Q2熄灭。'), 'Q2熄灭。'), // 1 非本人
    item('__proto__', 'heard', 'remembers', basis('constructor', 'Q2熄灭。'), 'Q2熄灭。'), // 2 located {6,2}
    item('__proto__', 'heard', 'remembers', basis('hasOwnProperty', 'Q1亮起。'), 'Q1亮起。'), // 3 查无此章 -> unavailable
    item('toString', 'heard', 'remembers', basis('__proto__', 'Q1亮起。'), 'Q1亮起。'), // 4 非本人
  ];
  const input = { expectedVersionId: V1, versionId: V1, chapters, actor: '__proto__', items };
  auditOk(input, [
    { index: 0, state: 'located', point: { offset: 5, line: 1 } },
    { index: 2, state: 'located', point: { offset: 6, line: 2 } },
    { index: 3, state: 'unavailable', point: null },
  ], 'C17-proto');
  auditOk({ ...input, actor: 'constructor' }, [
    { index: 1, state: 'located', point: { offset: 6, line: 2 } },
  ], 'C17-constructor');
  auditOk({ ...input, actor: 'toString' }, [
    { index: 4, state: 'located', point: { offset: 5, line: 1 } },
  ], 'C17-toString');

  // 原型未被污染：保留名只当普通字符串比较与 Map/Set 键，不当对象键查章或查人。
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), protoBefore, 'Object.prototype 不得被改动');
  assert.equal(Object.hasOwn(Object.prototype, 'holder'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  const probe = {};
  assert.equal(probe.polluted, undefined);
  assert.equal(Object.getPrototypeOf(probe), Object.prototype);
});
