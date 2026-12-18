/**
 * B｜人物取舍：traceBeatDraft 的独立纯函数测试（并行 07；只用合成编号短串）。
 *
 * 直接导入 ../dist/domain/beat-draft-trace.js 调真实导出；不读任务文件、源码、日志或磁盘，
 * 不调用真实模型、演员或外部服务，不写共享 dist。所有期望值由本文自造合成文本手工推算并写死，
 * 不通过被测实现或别的模块反推。
 *
 * 覆盖：speak 说做分开、act 只查动作、propose 不查原句、同字异人、改写找不到、重复/重叠位置、
 * 明确未选却命中、无选用记录与空数组的差别、两人同时沉默含私念占位、真实 ActorStage 规范化
 * silent 占位、超时/失败/取消/缺料/未核、过期与撤场、版本门禁、通用形状异常、行/候选/选用冲突、
 * 32 行上限与稀疏数组、特殊标识、冻结输入不变性、不回显、额外字段忽略、私念永不检索、定位口径复用。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceBeatDraft } from '../dist/domain/beat-draft-trace.js';
import * as traceModule from '../dist/domain/beat-draft-trace.js';

const ROW_KEYS = ['action', 'index', 'pick', 'speech', 'status'];
const SPOT_KEYS = ['match', 'more', 'points'];
const POINT_KEYS = ['line', 'offset'];
const FAILURE_KEYS = ['code', 'ok'];

/** 期望 Spot 构造：只用普通对象写死额度，不复用被测实现。 */
const uni = (offset, line) => ({ match: 'unique', points: [{ offset, line }], more: false });
const miss = () => ({ match: 'missing', points: [], more: false });
const multi = (points, more) => ({
  match: 'multiple',
  points: points.map(([offset, line]) => ({ offset, line })),
  more,
});

/** 合成行/候选构造；只拼接测试数据，不做产品必填校验。 */
const cand = (actor, candidateId, outcome, text, extra = {}) => ({
  actor, candidateId, outcome, text, ...extra,
});
const crow = (actor, candidate, extra = {}) => ({ actor, status: 'candidate', candidate, ...extra });
const silentRow = (actor, candidate) => ({
  actor, status: 'silent', ...(candidate === undefined ? {} : { candidate }),
});
const failRow = (actor, status, extra = {}) => ({ actor, status, ...extra });

/** 合成输入：默认场号 S01、拍 1、代 0；selected 只在显式给出时出现（缺省与 [] 语义不同）。 */
function makeInput({
  text = '', rows = [], selected, sceneId = 'S01', beat = 1, epoch = 0, version = 'V-B',
  withdrawn = false, expectedSceneId = sceneId, expectedBeat = beat, expectedEpoch = epoch,
} = {}) {
  return {
    versionId: version,
    expectedVersionId: version,
    text,
    expected: { sceneId: expectedSceneId, beat: expectedBeat, epoch: expectedEpoch },
    beat: {
      sceneId,
      beat,
      epoch,
      withdrawn,
      rows,
      ...(selected === undefined ? {} : { selected }),
    },
  };
}

function expectFailure(input, code, label) {
  let result;
  assert.doesNotThrow(() => { result = traceBeatDraft(input); }, `${label}：不得抛原生异常`);
  assert.deepEqual(result, { ok: false, code }, `${label}：应为 ${code}`);
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, `${label}：失败结果只能有 ok/code 两键`);
}

function expectInvalid(input, label) {
  expectFailure(input, 'invalid', label);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* B01 基线正例：speak 唯一命中、无选用记录为 unknown、导出面与键白名单 */
/* ------------------------------------------------------------------ */

test('B01 基线正例：speak 原句唯一命中，无选用记录为 unknown，结果与导出面严格白名单', () => {
  const input = makeInput({
    text: 'Q2\nQ1\nQ3',
    rows: [crow('P1', cand('P1', 'N1', 'speak', 'Q1', { privateNote: 'Z1' }))],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: uni(3, 2), action: null }],
  });
  assert.deepEqual(Object.keys(traceModule), ['traceBeatDraft'], '模块只导出一个运行时函数');
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'rows']);
  assert.deepEqual(Object.keys(result.rows[0]).sort(), ROW_KEYS);
  const serialized = JSON.stringify(result);
  for (const marker of ['Q1', 'Z1', 'P1', 'N1']) {
    assert.equal(serialized.includes(marker), false, `结果不得回显 ${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* B02 同一候选说做分开                                               */
/* ------------------------------------------------------------------ */

test('B02 同一候选说做分开：speak 的 text 查 speech，非空白 actionText 另查 action；空动作不产生 action', () => {
  const input = makeInput({
    text: 'A1\nQ1\nQ2',
    rows: [
      crow('P1', cand('P1', 'C1', 'speak', 'Q1', { actionText: 'A1', privateNote: 'Z1' })),
      crow('P2', cand('P2', 'C2', 'speak', 'Q2', { actionText: '' })),
    ],
    selected: ['C1'],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'selected', speech: uni(3, 2), action: uni(0, 1) },
      { index: 1, status: 'candidate', pick: 'unselected', speech: uni(6, 3), action: null },
    ],
  });
  assert.notDeepEqual(result.rows[0].speech.points, result.rows[0].action.points, '说与做分别定位，不互相替代');
  assert.equal(JSON.stringify(result).includes('A1'), false, '动作原文不回显');
});

/* ------------------------------------------------------------------ */
/* B03 act 只查 action；missing Spot 与 null 区分                     */
/* ------------------------------------------------------------------ */

test('B03 act 只查 action、speak 只查 speech；查不到仍给完整 missing Spot，无该种片段才是 null', () => {
  const input = makeInput({
    text: 'X1\nM1\nX2',
    rows: [
      crow('P1', cand('P1', 'A-1', 'act', 'M1')),
      crow('P2', cand('P2', 'A-2', 'act', 'M2')),
      crow('P3', cand('P3', 'A-3', 'speak', 'M3')),
    ],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: null, action: uni(3, 2) },
      { index: 1, status: 'candidate', pick: 'unknown', speech: null, action: miss() },
      { index: 2, status: 'candidate', pick: 'unknown', speech: miss(), action: null },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* B04 提出另一走法：propose 不查原句                                 */
/* ------------------------------------------------------------------ */

test('B04 提出另一走法：propose 不查原句，句在稿中仍为 null；选用证据照常按记录判定', () => {
  const input = makeInput({
    text: 'Q2 先写\nQ1 后写',
    rows: [
      crow('P1', cand('P1', 'SP1', 'speak', 'Q1')),
      crow('P2', cand('P2', 'PR1', 'propose', 'Q2', { privateNote: 'Z2' })),
      crow('P3', cand('P3', 'PR2', 'propose', 'Q3')),
    ],
    selected: ['PR1'],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unselected', speech: uni(6, 2), action: null },
      { index: 1, status: 'candidate', pick: 'selected', speech: null, action: null },
      { index: 2, status: 'candidate', pick: 'unselected', speech: null, action: null },
    ],
  });
  const serialized = JSON.stringify(result);
  for (const marker of ['Q2', 'Q3', 'Z2']) {
    assert.equal(serialized.includes(marker), false, `propose 原句/私念不得回显：${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* B05 同字异人                                                       */
/* ------------------------------------------------------------------ */

test('B05 同字异人：两人交出同一句时各自定位、不按同字去重；选用只认候选 ID', () => {
  const input = makeInput({
    text: '前\nSAME\n后',
    rows: [
      crow('P1', cand('P1', 'C-P1', 'speak', 'SAME')),
      crow('P2', cand('P2', 'C-P2', 'speak', 'SAME')),
    ],
    selected: ['C-P1'],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'selected', speech: uni(2, 2), action: null },
      { index: 1, status: 'candidate', pick: 'unselected', speech: uni(2, 2), action: null },
    ],
  });
  assert.equal(result.rows.length, 2, '同字不得合并成一行');
});

/* ------------------------------------------------------------------ */
/* B06/B07 重复位置、重叠起点与 more 口径                             */
/* ------------------------------------------------------------------ */

test('B06 重复位置：第 4 个起点才 more:true；仅两点时 more:false', () => {
  const four = traceBeatDraft(makeInput({
    text: 'W1 W1\nW1 W1',
    rows: [crow('P1', cand('P1', 'N1', 'speak', 'W1'))],
  }));
  assert.deepEqual(four, {
    ok: true,
    rows: [{
      index: 0, status: 'candidate', pick: 'unknown',
      speech: multi([[0, 1], [3, 1], [6, 2]], true), action: null,
    }],
  });

  const two = traceBeatDraft(makeInput({
    text: 'W1 W1',
    rows: [crow('P1', cand('P1', 'N1', 'speak', 'W1'))],
  }));
  assert.deepEqual(two.rows[0].speech, multi([[0, 1], [3, 1]], false), '仅两处时不得置 more');
});

test('B07 重叠起点：同一候选引文在正文里可重叠命中，按正文顺序计入前 3 点并置 more', () => {
  const overlap = traceBeatDraft(makeInput({
    text: 'AAAAA',
    rows: [crow('P1', cand('P1', 'N1', 'speak', 'AA'))],
  }));
  assert.deepEqual(overlap.rows[0].speech, multi([[0, 1], [1, 1], [2, 1]], true), '重叠起点按正文顺序计入');
  assert.equal(overlap.rows[0].speech.points[1].offset, overlap.rows[0].speech.points[0].offset + 1);
});

/* ------------------------------------------------------------------ */
/* B08 明确未选却命中                                                 */
/* ------------------------------------------------------------------ */

test('B08 明确未选却命中：selected 为 [] 时仍查外显片段，但 pick 只能是 unselected', () => {
  const input = makeInput({
    text: 'HIT\nACT',
    rows: [
      crow('P1', cand('P1', 'N1', 'speak', 'HIT')),
      crow('P2', cand('P2', 'N2', 'act', 'ACT')),
    ],
    selected: [],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unselected', speech: uni(0, 1), action: null },
      { index: 1, status: 'candidate', pick: 'unselected', speech: null, action: uni(4, 2) },
    ],
  });
  assert.equal(result.rows.every(row => row.pick === 'unselected'), true);
});

/* ------------------------------------------------------------------ */
/* B09 改写找不到                                                     */
/* ------------------------------------------------------------------ */

test('B09 改写导致原句找不到：已选用仍记 selected，只报 missing Spot，不据此断言没有采纳', () => {
  const input = makeInput({
    text: '改写后仍是 R2',
    rows: [
      crow('P1', cand('P1', 'S-OLD', 'speak', 'Q-OLD')),
      crow('P2', cand('P2', 'S-NEW', 'speak', 'R2')),
      crow('P3', cand('P3', 'S-UN', 'speak', 'Q-UN')),
    ],
    selected: ['S-OLD', 'S-NEW'],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'selected', speech: miss(), action: null },
      { index: 1, status: 'candidate', pick: 'selected', speech: uni(6, 1), action: null },
      { index: 2, status: 'candidate', pick: 'unselected', speech: miss(), action: null },
    ],
  });
  const serialized = JSON.stringify(result);
  for (const marker of ['Q-OLD', 'Q-UN', 'R2']) {
    assert.equal(serialized.includes(marker), false, `不得回显候选原文：${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* B10 无选用记录与空数组语义不同                                     */
/* ------------------------------------------------------------------ */

test('B10 无选用记录与空数组语义不同：省略为 unknown，给出 [] 为 unselected；成文同句不推出已选', () => {
  const rows = [crow('P1', cand('P1', 'N1', 'speak', 'HIT'))];
  const omitted = traceBeatDraft(makeInput({ text: 'HIT', rows }));
  const empty = traceBeatDraft(makeInput({ text: 'HIT', rows, selected: [] }));
  assert.deepEqual(omitted, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null }],
  });
  assert.deepEqual(empty, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unselected', speech: uni(0, 1), action: null }],
  });
  assert.notEqual(omitted.rows[0].pick, empty.rows[0].pick);
  assert.deepEqual(omitted.rows[0].speech, empty.rows[0].speech, '命中与否不改变选用证据');
});

/* ------------------------------------------------------------------ */
/* B11 两人同时沉默含私念占位                                         */
/* ------------------------------------------------------------------ */

test('B11 两人同时沉默含私念占位：字面 silent 可多人复用，无候选 silent 也允许；均 na/null 且不检索私念', () => {
  const input = makeInput({
    text: 'silent\nZP1\nZP2\nZP4',
    rows: [
      silentRow('P1', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 'ZP1' }),
      silentRow('P2', { actor: 'P2', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 'ZP2' }),
      silentRow('P3'),
      silentRow('P4', { actor: 'P4', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 'ZP4' }),
    ],
    selected: [],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 2, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 3, status: 'silent', pick: 'na', speech: null, action: null },
    ],
  });
  const serialized = JSON.stringify(result);
  for (const marker of ['ZP1', 'ZP2', 'ZP4']) {
    assert.equal(serialized.includes(marker), false, `沉默私念不得回显或被检索：${marker}`);
  }
  assert.equal(result.rows.some(row => row.speech !== null || row.action !== null), false, '沉默占位不是原文证据');
});

/* ------------------------------------------------------------------ */
/* B12 真实 ActorStage 规范化的 silent 占位（跨线兼容）               */
/* ------------------------------------------------------------------ */

test('B12 真实 ActorStage 规范化的 silent 占位：同人规范化 ID 被接受但不可选，pick 仍为 na', () => {
  const sceneId = 'S11';
  const realId = `${sceneId}:b1:P1`;
  const silentId = `${sceneId}:b1:P2`;
  const input = makeInput({
    sceneId, beat: 1, epoch: 1, version: 'V11',
    text: 'Q1\nZP2',
    rows: [
      crow('P1', cand('P1', realId, 'speak', 'Q1', { privateNote: 'ZP1' })),
      silentRow('P2', { actor: 'P2', candidateId: silentId, outcome: 'silent', text: '', privateNote: 'ZP2' }),
    ],
    selected: [realId],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'selected', speech: uni(0, 1), action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
    ],
  });
  assert.equal(JSON.stringify(result).includes('ZP2'), false, '规范化占位私念不得回显');
  assert.equal(JSON.stringify(result).includes(silentId), false, '规范化占位 ID 不回显');

  // 对照：规范化 silent 占位 ID 不是真实候选，不能被选用。
  expectInvalid(makeInput({
    sceneId, beat: 1, epoch: 1, version: 'V11',
    text: 'Q1',
    rows: [
      crow('P1', cand('P1', realId, 'speak', 'Q1')),
      silentRow('P2', { actor: 'P2', candidateId: silentId, outcome: 'silent', text: '', privateNote: 'ZP2' }),
    ],
    selected: [silentId],
  }), '选中规范化 silent 占位 ID');
});

/* ------------------------------------------------------------------ */
/* B13 超时、失败、取消、缺料、未核                                   */
/* ------------------------------------------------------------------ */

test('B13 超时/失败/取消/缺料/未核：状态原样、不带候选、不转 silent，错误文案不检索不回显', () => {
  const text = 'MK-TIMEOUT\nMK-FAIL\nMK-CANCEL\nMK-UNAVAIL\nMK-MISS\nMK-MAT\nMK-UNVER';
  const input = makeInput({
    text,
    rows: [
      failRow('P1', 'timeout', { code: 'actor_timeout', message: 'MK-TIMEOUT' }),
      failRow('P2', 'failed', { code: 'MK-FAIL', message: 'MK-FAIL' }),
      failRow('P3', 'cancelled', { code: 'actor_cancelled', message: 'MK-CANCEL' }),
      failRow('P4', 'unavailable', { code: 'actor_unavailable', message: 'MK-UNAVAIL' }),
      failRow('P5', 'missing_material', { code: 'MK-MISS', materialCode: 'MK-MAT' }),
      failRow('P6', 'unverified', { code: 'actor_request_unverified', message: 'MK-UNVER' }),
    ],
    selected: [],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'timeout', pick: 'na', speech: null, action: null },
      { index: 1, status: 'failed', pick: 'na', speech: null, action: null },
      { index: 2, status: 'cancelled', pick: 'na', speech: null, action: null },
      { index: 3, status: 'unavailable', pick: 'na', speech: null, action: null },
      { index: 4, status: 'missing_material', pick: 'na', speech: null, action: null },
      { index: 5, status: 'unverified', pick: 'na', speech: null, action: null },
    ],
  });
  const serialized = JSON.stringify(result);
  for (const marker of ['MK-TIMEOUT', 'MK-FAIL', 'MK-CANCEL', 'MK-UNAVAIL', 'MK-MISS', 'MK-MAT', 'MK-UNVER']) {
    assert.equal(serialized.includes(marker), false, `错误文案不得被检索或回显：${marker}`);
  }
  assert.equal(result.rows.every(row => row.status !== 'silent'), true, '失败状态不得转成 silent');
});

/* ------------------------------------------------------------------ */
/* B14 过期与撤场                                                     */
/* ------------------------------------------------------------------ */

test('B14 过期与撤场：场号、拍号、代次任一不符或 withdrawn 为真，固定 stale 且只有两键', () => {
  const base = () => makeInput({
    sceneId: 'S13', beat: 2, epoch: 1, version: 'V13', text: 'Q1',
    rows: [silentRow('P1')],
  });
  assert.deepEqual(traceBeatDraft(base()), {
    ok: true,
    rows: [{ index: 0, status: 'silent', pick: 'na', speech: null, action: null }],
  });

  const expectedScene = base();
  expectedScene.expected.sceneId = 's13'; // 精确区分，大小写不同即不符
  const beatScene = base();
  beatScene.beat.sceneId = 'S-OLD';
  const expectedBeat = base();
  expectedBeat.expected.beat = 3;
  const expectedEpoch = base();
  expectedEpoch.expected.epoch = 2;
  const withdrawn = base();
  withdrawn.beat.withdrawn = true;

  for (const [label, input] of [
    ['场号大小写不同', expectedScene],
    ['拍记录场号不符', beatScene],
    ['拍号不符', expectedBeat],
    ['代次不符', expectedEpoch],
    ['已撤场', withdrawn],
  ]) expectFailure(input, 'stale', label);
});

/* ------------------------------------------------------------------ */
/* B15 版本键                                                         */
/* ------------------------------------------------------------------ */

test('B15 版本键：不同固定 version；长串相同可通过；缺/空白/控制/非字符串 invalid', () => {
  const make = () => makeInput({
    sceneId: 'S14', beat: 1, epoch: 0, version: 'V14', text: 'Q1', rows: [silentRow('P1')],
  });

  const longVersion = `V-LONG-${'x'.repeat(200)}`;
  assert.deepEqual(traceBeatDraft(makeInput({
    sceneId: 'S14', beat: 1, epoch: 0, version: longVersion, text: 'Q1', rows: [silentRow('P1')],
  })), {
    ok: true,
    rows: [{ index: 0, status: 'silent', pick: 'na', speech: null, action: null }],
  }, '长版本串逐字相同应可通过');

  // 版本不同 → version；即使拍也过期，版本门禁先拒绝（逐字相同才继续）。
  const mismatch = make();
  mismatch.versionId = 'V-OTHER';
  expectFailure(mismatch, 'version', '版本不同');
  const mismatchStale = make();
  mismatchStale.versionId = 'V-OTHER';
  mismatchStale.expected.sceneId = 'S-OLD';
  expectFailure(mismatchStale, 'version', '版本不同且拍已过期');

  const missingExpected = make();
  delete missingExpected.expectedVersionId;
  expectInvalid(missingExpected, '缺 expectedVersionId');
  const missingVersion = make();
  delete missingVersion.versionId;
  expectInvalid(missingVersion, '缺 versionId');

  const blankBoth = make();
  blankBoth.expectedVersionId = '   ';
  blankBoth.versionId = '   ';
  expectInvalid(blankBoth, '两键同为空白');

  for (const [label, mutate] of [
    ['expectedVersionId 为空串', i => { i.expectedVersionId = ''; i.versionId = ''; }],
    ['expectedVersionId 带首空白', i => { i.expectedVersionId = ' V14'; }],
    ['versionId 带尾空白', i => { i.versionId = 'V14 '; }],
    ['两键同含控制字符', i => { i.expectedVersionId = 'V\n14'; i.versionId = 'V\n14'; }],
    ['expectedVersionId 非字符串', i => { i.expectedVersionId = 7; }],
    ['versionId 为 null', i => { i.versionId = null; }],
    ['缺键但有异版', i => { delete i.versionId; i.expectedVersionId = 'V-OTHER'; }],
  ]) {
    const input = make();
    mutate(input);
    expectInvalid(input, label);
  }
});

/* ------------------------------------------------------------------ */
/* B16 根与字段形状（通用异常）                                       */
/* ------------------------------------------------------------------ */

test('B16 根与字段形状：null、原始值、缺字段、错类型、错范围、异常 getter 都返回 invalid 且不抛', () => {
  for (const root of [null, undefined, 0, 1.5, 'x', true, [], new Date(), new Map(), Symbol('x'), () => undefined]) {
    expectInvalid(root, `非法根 ${String(root)}`);
  }
  const valid = () => makeInput({
    sceneId: 'S15', beat: 1, epoch: 0, version: 'V15', text: 'Q1', rows: [silentRow('P1')],
  });

  for (const mutate of [
    i => { delete i.text; },
    i => { i.text = null; },
    i => { i.text = 42; },
    i => { i.text = ['Q1']; },
    i => { i.text = { q: 'Q1' }; },
  ]) {
    const input = valid();
    mutate(input);
    expectInvalid(input, 'text 形状');
  }

  for (const mutate of [
    i => { delete i.expected; },
    i => { i.expected = null; },
    i => { i.expected = []; },
    i => { i.expected = 'S15'; },
    i => { delete i.expected.sceneId; },
    i => { i.expected.sceneId = ''; },
    i => { i.expected.sceneId = ' S15'; },
    i => { i.expected.sceneId = 'S15 '; },
    i => { i.expected.sceneId = 'S\n15'; },
    i => { i.expected.sceneId = 7; },
    i => { i.expected.beat = 0; },
    i => { i.expected.beat = -1; },
    i => { i.expected.beat = 1.5; },
    i => { i.expected.beat = '1'; },
    i => { i.expected.beat = Number.NaN; },
    i => { i.expected.beat = Number.POSITIVE_INFINITY; },
    i => { i.expected.beat = Number.MAX_SAFE_INTEGER + 1; },
    i => { i.expected.epoch = -1; },
    i => { i.expected.epoch = 0.5; },
    i => { i.expected.epoch = '0'; },
    i => { i.expected.epoch = Number.NaN; },
  ]) {
    const input = valid();
    mutate(input);
    expectInvalid(input, 'expected 形状');
  }

  for (const mutate of [
    i => { delete i.beat; },
    i => { i.beat = null; },
    i => { i.beat = []; },
    i => { i.beat = 'beat'; },
    i => { delete i.beat.sceneId; },
    i => { i.beat.sceneId = ''; },
    i => { i.beat.sceneId = 'S15 '; },
    i => { i.beat.sceneId = 'S\t15'; },
    i => { i.beat.sceneId = 15; },
    i => { i.beat.beat = 0; },
    i => { i.beat.beat = 1.5; },
    i => { i.beat.beat = '1'; },
    i => { i.beat.epoch = -1; },
    i => { i.beat.epoch = '0'; },
    i => { delete i.beat.withdrawn; },
    i => { i.beat.withdrawn = 'false'; },
    i => { i.beat.withdrawn = 0; },
    i => { i.beat.withdrawn = null; },
  ]) {
    const input = valid();
    mutate(input);
    expectInvalid(input, 'beat 形状');
  }

  for (const mutate of [
    i => { delete i.beat.rows; },
    i => { i.beat.rows = null; },
    i => { i.beat.rows = {}; },
    i => { i.beat.rows = 'rows'; },
  ]) {
    const input = valid();
    mutate(input);
    expectInvalid(input, 'rows 形状');
  }

  for (const selected of [null, 'N1', {}, true, 0]) {
    const input = valid();
    input.beat.selected = selected;
    expectInvalid(input, 'selected 非数组');
  }

  // 异常 getter 不得把原生异常或异常文本带出。
  const throwingText = valid();
  Object.defineProperty(throwingText, 'text', {
    enumerable: true, get() { throw new Error('MARK-ERR-TEXT'); },
  });
  expectInvalid(throwingText, 'text getter 抛错');
  assert.equal(JSON.stringify(traceBeatDraft(throwingText)).includes('MARK-ERR-TEXT'), false);

  const throwingRows = valid();
  Object.defineProperty(throwingRows.beat, 'rows', {
    enumerable: true, get() { throw new Error('MARK-ERR-ROWS'); },
  });
  expectInvalid(throwingRows, 'rows getter 抛错');

  const throwingVersion = valid();
  Object.defineProperty(throwingVersion, 'expectedVersionId', {
    enumerable: true, get() { throw new Error('MARK-ERR-VER'); },
  });
  expectInvalid(throwingVersion, 'version getter 抛错');
});

/* ------------------------------------------------------------------ */
/* B17 行与候选结构冲突                                               */
/* ------------------------------------------------------------------ */

test('B17 行与候选结构冲突：坏行、重复 actor、坏 status、错人/保留 ID/坏候选文字一律 invalid', () => {
  const base = (rows, selected) => makeInput({
    sceneId: 'S16', beat: 1, epoch: 0, version: 'V16', text: 'Q1\nM1\nA1', rows,
    ...(selected === undefined ? {} : { selected }),
  });

  assert.equal(traceBeatDraft(base([crow('P1', cand('P1', 'N1', 'speak', 'Q1'))])).ok, true, '基线夹具应合法');

  for (const rows of [
    [null],
    [42],
    ['row'],
    [[]],
    [silentRow('')],
    [silentRow(' P1')],
    [silentRow('P1 ')],
    [silentRow('P\n1')],
    [silentRow(7)],
    [silentRow('P1'), silentRow('P1')],
    [silentRow('P1'), crow('P1', cand('P1', 'N1', 'speak', 'Q1'))],
  ]) expectInvalid(base(rows), '坏行或重复 actor');

  for (const status of [undefined, null, '', 'done', 'CANDIDATE', 7]) {
    expectInvalid(base([{ actor: 'P1', status }]), `坏 status=${String(status)}`);
  }

  expectInvalid(base([{ actor: 'P1', status: 'candidate' }]), 'candidate 缺失');
  expectInvalid(base([{ actor: 'P1', status: 'candidate', candidate: null }]), 'candidate=null');
  expectInvalid(base([{ actor: 'P1', status: 'candidate', candidate: 'N1' }]), 'candidate 非对象');
  expectInvalid(base([{ actor: 'P1', status: 'candidate', candidate: [] }]), 'candidate 数组');

  const withCand = mutate => {
    const candidate = cand('P1', 'N1', 'speak', 'Q1');
    mutate(candidate);
    return base([crow('P1', candidate)]);
  };
  for (const mutate of [
    c => { delete c.actor; },
    c => { c.actor = 'P2'; },
    c => { c.actor = 'P1 '; },
    c => { delete c.outcome; },
    c => { c.outcome = 'silent'; },
    c => { c.outcome = 'SPEAK'; },
    c => { c.outcome = 'other'; },
    c => { c.outcome = 7; },
    c => { delete c.candidateId; },
    c => { c.candidateId = ''; },
    c => { c.candidateId = ' N1'; },
    c => { c.candidateId = 'N1 '; },
    c => { c.candidateId = 'N\n1'; },
    c => { c.candidateId = 7; },
    c => { c.candidateId = 'silent'; }, // 真实候选不得使用保留 ID，即使 outcome=speak
    c => { delete c.text; },
    c => { c.text = ''; },
    c => { c.text = '   '; },
    c => { c.text = '\t\n'; },
    c => { c.text = 42; },
    c => { c.text = null; },
    c => { c.actionText = 42; },
    c => { c.actionText = null; },
    c => { c.actionText = ['A1']; },
    c => { c.privateNote = 42; },
    c => { c.privateNote = null; },
    c => { c.privateNote = []; },
  ]) expectInvalid(withCand(mutate), '坏候选字段');

  expectInvalid(base([crow('P1', cand('P1', 'N1', 'act', 'M1', { actionText: 'A1' }))]), 'act 带非空动作');
  expectInvalid(base([crow('P1', cand('P1', 'N1', 'propose', 'Q1', { actionText: 'A1' }))]), 'propose 带非空动作');
  expectInvalid(base([
    crow('P1', cand('P1', 'N1', 'speak', 'Q1')),
    crow('P2', cand('P2', 'N1', 'speak', 'Q1')),
  ]), '重复候选 ID');

  // 空动作在 act 上等同没有动作（047 兼容），不产生 action。
  assert.deepEqual(traceBeatDraft(base([crow('P1', cand('P1', 'N1', 'act', 'M1', { actionText: '' }))])), {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: null, action: uni(3, 2) }],
  });
});

/* ------------------------------------------------------------------ */
/* B18 silent 占位规则与不可选                                        */
/* ------------------------------------------------------------------ */

test('B18 silent 占位：字面 silent 与规范化同人 ID 均可，错人/错拍/非原生形态 invalid；占位不可选', () => {
  const sceneId = 'S17';
  const base = (rows, selected) => makeInput({
    sceneId, beat: 1, epoch: 0, version: 'V17', text: 'Q1\nM1', rows,
    ...(selected === undefined ? {} : { selected }),
  });
  const real = crow('P2', cand('P2', 'N2', 'speak', 'Q1'));
  const literal = silentRow('P1', {
    actor: 'P1', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 'ZP1',
  });
  const normalized = silentRow('P3', {
    actor: 'P3', candidateId: `${sceneId}:b1:P3`, outcome: 'silent', text: '', privateNote: 'ZP3',
  });

  assert.deepEqual(traceBeatDraft(base([literal, normalized, real], ['N2'])), {
    ok: true,
    rows: [
      { index: 0, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 2, status: 'candidate', pick: 'selected', speech: uni(0, 1), action: null },
    ],
  });

  const one = candidate => base([silentRow('P1', candidate)]);
  const bad = [
    ['错人', { actor: 'P2', candidateId: 'silent', outcome: 'silent', text: '' }],
    ['错人规范化 ID', { actor: 'P2', candidateId: `${sceneId}:b1:P1`, outcome: 'silent', text: '' }],
    ['outcome 非 silent', { actor: 'P1', candidateId: 'silent', outcome: 'speak', text: '' }],
    ['text 非空', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: 'Q1' }],
    ['text 空白', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: ' ' }],
    ['text 缺失', { actor: 'P1', candidateId: 'silent', outcome: 'silent' }],
    ['非原生 ID', { actor: 'P1', candidateId: 'SIL-P1', outcome: 'silent', text: '' }],
    ['他拍规范化 ID', { actor: 'P1', candidateId: `${sceneId}:b2:P1`, outcome: 'silent', text: '' }],
    ['他场规范化 ID', { actor: 'P1', candidateId: 'S-OTHER:b1:P1', outcome: 'silent', text: '' }],
    ['他人规范化 ID', { actor: 'P1', candidateId: `${sceneId}:b1:P9`, outcome: 'silent', text: '' }],
    ['普通候选 ID', { actor: 'P1', candidateId: 'N1', outcome: 'silent', text: '' }],
    ['ID 带空白', { actor: 'P1', candidateId: ' silent', outcome: 'silent', text: '' }],
    ['带非空动作', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: '', actionText: 'M1' }],
    ['动作类型错', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: '', actionText: 42 }],
    ['私念类型错', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 42 }],
  ];
  for (const [label, candidate] of bad) expectInvalid(one(candidate), `silent 占位 ${label}`);
  expectInvalid(base([{ actor: 'P1', status: 'silent', candidate: null }]), 'silent candidate=null');
  expectInvalid(base([{ actor: 'P1', status: 'silent', candidate: 'x' }]), 'silent candidate 非对象');

  // 规范化占位 ID 与真实候选 ID 相撞：身份冲突，整体 invalid。
  expectInvalid(base([
    normalized,
    crow('P9', cand('P9', `${sceneId}:b1:P3`, 'speak', 'Q1')),
  ]), '规范化 silent 占位 ID 与真实候选 ID 冲突');

  // 占位不可选：字面 'silent' 与规范化占位 ID 都不是真实候选 ID。
  expectInvalid(base([literal, real], ['silent']), 'selected 字面 silent');
  expectInvalid(base([normalized, real], [`${sceneId}:b1:P3`]), 'selected 规范化 silent 占位 ID');
  expectInvalid(base([normalized, real], [`${sceneId}:b1:P3`, 'N2']), 'selected 含规范化 silent 占位 ID');
});

/* ------------------------------------------------------------------ */
/* B19 其它状态不得带候选                                             */
/* ------------------------------------------------------------------ */

test('B19 其它状态不得带候选：失败/超时/取消/缺料/未核带真实候选或 silent 占位都整体 invalid', () => {
  for (const status of ['timeout', 'cancelled', 'failed', 'unavailable', 'missing_material', 'unverified']) {
    for (const [kind, candidate] of [
      ['真实候选', cand('P1', 'N1', 'speak', 'Q1')],
      ['silent 占位', { actor: 'P1', candidateId: 'silent', outcome: 'silent', text: '' }],
    ]) {
      expectInvalid(makeInput({
        sceneId: 'S18', version: 'V18', text: 'Q1',
        rows: [{ actor: 'P1', status, candidate }],
      }), `${status} 带${kind}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* B20 选用记录校验                                                   */
/* ------------------------------------------------------------------ */

test('B20 选用记录校验：未知、他拍、占位、重复、非字符串、稀疏都 invalid；合法顺序无关', () => {
  const sceneId = 'S19';
  const base = selected => makeInput({
    sceneId, version: 'V19', text: 'Q1\nQ2',
    rows: [
      crow('P1', cand('P1', 'N1', 'speak', 'Q1')),
      crow('P2', cand('P2', 'N2', 'speak', 'Q2')),
    ],
    ...(selected === undefined ? {} : { selected }),
  });

  assert.deepEqual(traceBeatDraft(base(['N2'])), {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unselected', speech: uni(0, 1), action: null },
      { index: 1, status: 'candidate', pick: 'selected', speech: uni(3, 2), action: null },
    ],
  }, '选用第二个候选、顺序无关');
  assert.deepEqual(
    traceBeatDraft(base(['N2', 'N1'])).rows.map(row => row.pick),
    ['selected', 'selected'],
    '两个都选也可',
  );

  const sparse = ['N1'];
  sparse.length = 2;
  const withSilent = makeInput({
    sceneId, version: 'V19', text: 'Q1',
    rows: [
      crow('P1', cand('P1', 'N1', 'speak', 'Q1')),
      silentRow('P2', { actor: 'P2', candidateId: `${sceneId}:b1:P2`, outcome: 'silent', text: '', privateNote: 'ZP2' }),
    ],
    selected: [`${sceneId}:b1:P2`],
  });

  for (const [label, selected] of [
    ['未知 ID', ['NOPE']],
    ['他拍 ID 形状', ['S-OLD:b1:P1']],
    ['字面 silent', ['silent']],
    ['重复 ID', ['N1', 'N1']],
    ['非字符串', ['N1', 7]],
    ['undefined 项', ['N1', undefined]],
    ['null 项', [null]],
    ['对象项', [{}]],
    ['带前空白 ID', [' N1']],
    ['带尾空白 ID', ['N1 ']],
    ['稀疏数组', sparse],
  ]) expectInvalid(base(selected), `selected ${label}`);
  expectInvalid(withSilent, 'selected 规范化 silent 占位 ID');
});

/* ------------------------------------------------------------------ */
/* B21 限额、稠密与边界                                               */
/* ------------------------------------------------------------------ */

test('B21 限额与稠密：0 行与 32 行合法，33 行、稀疏 rows/selected 与超限 selected 都 invalid', () => {
  const makeRows = count => Array.from({ length: count }, (_, index) => silentRow(`P${index + 1}`));
  const base = (rows, selected) => makeInput({
    sceneId: 'S20', beat: 1, epoch: 0, version: 'V20', text: 'Q1', rows,
    ...(selected === undefined ? {} : { selected }),
  });

  assert.deepEqual(traceBeatDraft(base([])), { ok: true, rows: [] }, '空 rows 合法');

  const full = traceBeatDraft(base(makeRows(32), []));
  assert.equal(full.ok, true);
  assert.equal(full.rows.length, 32);
  assert.deepEqual(full.rows.map(row => row.index), Array.from({ length: 32 }, (_, index) => index));
  assert.equal(full.rows.every(row => row.status === 'silent' && row.pick === 'na'
    && row.speech === null && row.action === null), true);

  expectInvalid(base(makeRows(33)), '33 行');

  const sparseRows = makeRows(2);
  delete sparseRows[1];
  expectInvalid(base(sparseRows), '稀疏 rows（洞在末尾）');
  const holeyStart = [undefined, silentRow('P1')];
  delete holeyStart[0];
  expectInvalid(base(holeyStart), '稀疏 rows（洞在开头）');
  expectInvalid(base(new Array(2)), '全空稀疏 rows');

  const candRows = [crow('P1', cand('P1', 'N1', 'speak', 'Q1'))];
  const sparseSelected = ['N1'];
  sparseSelected.length = 2;
  expectInvalid(base(candRows, sparseSelected), '稀疏 selected');
  expectInvalid(base(candRows, Array.from({ length: 33 }, () => 'N1')), 'selected 超过 32 项');

  const mixed = makeRows(31);
  mixed.push(crow('P32', cand('P32', 'N32', 'speak', 'Q1')));
  const mixedResult = traceBeatDraft(base(mixed, ['N32']));
  assert.equal(mixedResult.ok, true);
  assert.equal(mixedResult.rows.length, 32);
  assert.deepEqual(mixedResult.rows[31], {
    index: 31, status: 'candidate', pick: 'selected', speech: uni(0, 1), action: null,
  });
  assert.deepEqual(mixedResult.rows[0], {
    index: 0, status: 'silent', pick: 'na', speech: null, action: null,
  });
});

/* ------------------------------------------------------------------ */
/* B22 特殊标识                                                       */
/* ------------------------------------------------------------------ */

test('B22 特殊标识按普通字符串处理：__proto__/constructor 等不做对象键、不崩溃、不污染原型', () => {
  const input = makeInput({
    sceneId: 'S21', beat: 1, epoch: 0, version: 'V21', text: 'Q1\nM1',
    rows: [
      crow('constructor', cand('constructor', '__proto__', 'speak', 'Q1')),
      crow('__proto__', cand('__proto__', 'toString', 'act', 'M1')),
      crow('toString', cand('toString', 'hasOwnProperty', 'propose', 'Q-ALT')),
    ],
    selected: ['__proto__', 'hasOwnProperty'],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'selected', speech: uni(0, 1), action: null },
      { index: 1, status: 'candidate', pick: 'unselected', speech: null, action: uni(3, 2) },
      { index: 2, status: 'candidate', pick: 'selected', speech: null, action: null },
    ],
  });
  assert.equal(Object.getPrototypeOf({}) === Object.prototype, true);
  assert.equal(({}).constructor, Object);
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  const serialized = JSON.stringify(result);
  for (const marker of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'Q-ALT']) {
    assert.equal(serialized.includes(marker), false, `结果不得回显标识 ${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* B23 冻结输入不变性、不缓存、无回显、额外字段忽略                   */
/* ------------------------------------------------------------------ */

test('B23 冻结输入不变、不改输入、不缓存、不回显；额外字段一律不解读，结果只含白名单', () => {
  const make = selected => makeInput({
    sceneId: 'SC-MK-22', beat: 1, epoch: 0, version: 'VER-MK-22',
    text: 'DR-MK-22\nQ1\nA1\nNOTE-MK-22\nERR-MK-22',
    rows: [
      {
        actor: 'AC-MK-P1',
        status: 'candidate',
        candidate: {
          actor: 'AC-MK-P1', candidateId: 'CID-MK-1', outcome: 'speak', text: 'Q1', actionText: 'A1',
          privateNote: 'NOTE-MK-22', extraCandidate: 'X-MK-CAND',
        },
        evidence: 'X-MK-EV',
      },
      {
        actor: 'AC-MK-P2',
        status: 'silent',
        candidate: {
          actor: 'AC-MK-P2', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 'NOTE-MK-2',
        },
      },
      { actor: 'AC-MK-P3', status: 'timeout', code: 'CODE-MK-3', message: 'ERR-MK-22' },
    ],
    selected,
  });
  const input = make(['CID-MK-1']);
  input.extraRoot = 'X-MK-ROOT';
  input.expected.extraExpected = 'X-MK-EXP';
  input.beat.createdAt = 'X-MK-TIME';
  input.beat.extraBeat = 'X-MK-BEAT';
  deepFreeze(input);
  const before = JSON.stringify(input);

  const result = traceBeatDraft(input);
  assert.equal(JSON.stringify(input), before, '冻结输入不得被改写');
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'selected', speech: uni(9, 2), action: uni(12, 3) },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 2, status: 'timeout', pick: 'na', speech: null, action: null },
    ],
  });

  // 同一输入重复调用：结果相等但不共享可变引用，也不跨调用记忆。
  const result2 = traceBeatDraft(input);
  assert.deepEqual(result2, result);
  assert.notEqual(result2.rows, result.rows);
  assert.notEqual(result2.rows[0].speech, result.rows[0].speech);
  assert.notEqual(result.rows, input.beat.rows);

  const serialized = JSON.stringify(result);
  for (const marker of [
    'DR-MK-22', 'Q1', 'A1', 'NOTE-MK-22', 'NOTE-MK-2', 'ERR-MK-22', 'CODE-MK-3',
    'AC-MK-P1', 'AC-MK-P2', 'AC-MK-P3', 'CID-MK-1', 'VER-MK-22', 'SC-MK-22',
    'X-MK-ROOT', 'X-MK-EXP', 'X-MK-TIME', 'X-MK-BEAT', 'X-MK-EV', 'X-MK-CAND',
  ]) {
    assert.equal(serialized.includes(marker), false, `结果不得回显 ${marker}`);
  }
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'rows']);
  for (const row of result.rows) assert.deepEqual(Object.keys(row).sort(), ROW_KEYS);
  for (const spot of [result.rows[0].speech, result.rows[0].action]) {
    assert.deepEqual(Object.keys(spot).sort(), SPOT_KEYS);
    for (const point of spot.points) assert.deepEqual(Object.keys(point).sort(), POINT_KEYS);
  }

  // 换成空选用记录后再调原输入：只反映本次输入，没有跨调用状态。
  const emptySelection = structuredClone(input);
  emptySelection.beat.selected = [];
  assert.equal(traceBeatDraft(emptySelection).rows[0].pick, 'unselected');
  assert.equal(traceBeatDraft(input).rows[0].pick, 'selected');
});

/* ------------------------------------------------------------------ */
/* B24 私念与错误文案永不检索                                         */
/* ------------------------------------------------------------------ */

test('B24 私念与行内错误文案永不检索：只有真实外显文字参与定位，私念命中稿件也不填 Spot', () => {
  const input = makeInput({
    sceneId: 'S23', beat: 1, epoch: 0, version: 'V23',
    text: 'Z1\nZ2\nZ3\nQK\nMK-ERR',
    rows: [
      crow('P1', cand('P1', 'N-1', 'speak', 'QK', { privateNote: 'Z1' })),
      crow('P2', cand('P2', 'N-2', 'speak', 'Q-ABSENT', { privateNote: 'QK' })),
      silentRow('P3', { actor: 'P3', candidateId: 'silent', outcome: 'silent', text: '', privateNote: 'Z2' }),
      failRow('P4', 'timeout', { code: 'Z3', message: 'MK-ERR' }),
    ],
  });
  const result = traceBeatDraft(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(9, 4), action: null },
      { index: 1, status: 'candidate', pick: 'unknown', speech: miss(), action: null },
      { index: 2, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 3, status: 'timeout', pick: 'na', speech: null, action: null },
    ],
  });
  const serialized = JSON.stringify(result);
  for (const marker of ['Z1', 'Z2', 'Z3', 'MK-ERR', 'QK', 'Q-ABSENT']) {
    assert.equal(serialized.includes(marker), false, `结果不得回显或借私念/错误文案命中：${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* B25 定位口径复用：CRLF、引文 trim、空稿                             */
/* ------------------------------------------------------------------ */

test('B25 定位口径复用 locatePreviewBasis：CRLF 归一、引文只 trim、空稿 missing；候选 text 只需非空白', () => {
  const crlfTrim = traceBeatDraft(makeInput({
    sceneId: 'S24', version: 'V24', text: '  Q1\r\nQ2  ',
    rows: [crow('P1', cand('P1', 'N1', 'speak', ' Q1 '))],
  }));
  assert.deepEqual(crlfTrim, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: uni(2, 1), action: null }],
  }, '正文 CRLF 归一为 LF；候选引文只 trim 首尾；候选 text 只要求非空白');

  const twoLines = traceBeatDraft(makeInput({
    sceneId: 'S24', version: 'V24', text: 'Q1\r\nQ2\r\nQ1',
    rows: [crow('P1', cand('P1', 'N1', 'speak', 'Q1'))],
  }));
  assert.deepEqual(twoLines.rows[0].speech, multi([[0, 1], [6, 3]], false));

  const emptyDraft = traceBeatDraft(makeInput({
    sceneId: 'S24', version: 'V24', text: '',
    rows: [crow('P1', cand('P1', 'N1', 'speak', 'Q1', { actionText: 'A1' }))],
  }));
  assert.deepEqual(emptyDraft, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: miss(), action: miss() }],
  }, '空稿两段外显都只能是 missing Spot；有该种片段就不是 null');
});

test('B26 根对象字段完整也要核实为普通对象；空原型字典仍可用', () => {
  const data = makeInput({ rows: [silentRow('P1')] });
  class Input {}
  expectInvalid(Object.assign(new Input(), data), '类实例');
  expectInvalid(Object.assign(new Date(0), data), '带字段的 Date');
  assert.deepEqual(traceBeatDraft(Object.assign(Object.create(null), data)), {
    ok: true, rows: [{ index: 0, status: 'silent', pick: 'na', speech: null, action: null }],
  });
});
