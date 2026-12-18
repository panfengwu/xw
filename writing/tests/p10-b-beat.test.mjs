/**
 * 并行 10 · B｜本拍外显候选在新稿的原字痕迹：checkBeatText 的独立纯函数测试。
 *
 * 只用合成编号短串、临时工作区与既有 048b 夹具；不读真实作品/会话/密钥/其他工作树，
 * 不调用真实模型、演员、外部服务，不联网、不安装、不改旧文件。
 * 大部分期望值由本文自造合成文本手工推算并写死；B01 用真实 apply + writing_actor_stage 的
 * 绑定首拍 open→dispatch 回执，证明实际回执形状能被核对，而不是只对自造回执成立。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { checkBeatText } from '../scripts/trial-audit-beat.mjs';
import * as beatModule from '../scripts/trial-audit-beat.mjs';
import {
  P01, P02, bindSingleProject, entriesA,
} from './support/bound-beat-fixture.mjs';

const SCENE = 'S-B10';
const OTHER_SCENE = 'S-OTHER';
const ROW_KEYS = ['action', 'index', 'pick', 'speech', 'status'];
const SPOT_KEYS = ['match', 'more', 'points'];
const POINT_KEYS = ['line', 'offset'];
const FAILURE_KEYS = ['code', 'ok'];

const sha = value => `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
const cid = (actor, sceneId = SCENE) => `${sceneId}:b1:${actor}`;

/** 期望 Spot 构造：只用普通对象写死，不复用被测实现。 */
const uni = (offset, line) => ({ match: 'unique', points: [{ offset, line }], more: false });
const miss = () => ({ match: 'missing', points: [], more: false });
const multi = (points, more) => ({
  match: 'multiple',
  points: points.map(([offset, line]) => ({ offset, line })),
  more,
});

/** 合成候选：extra 可覆盖候选字段（如错号、错人）。 */
function candidate(actor, outcome, text, extra = {}) {
  return { candidateId: cid(actor), actor, outcome, text, ...extra };
}
function candRow(actor, outcome, text, extra = {}, rowExtra = {}) {
  return { actor, status: 'candidate', candidate: candidate(actor, outcome, text, extra), ...rowExtra };
}
function silentRow(actor, rowExtra = {}) {
  return { actor, status: 'silent', ...rowExtra };
}
function placeholderRow(actor, candidateId = 'silent', note) {
  return {
    actor,
    status: 'silent',
    candidate: {
      candidateId, actor, outcome: 'silent', text: '',
      ...(note === undefined ? {} : { privateNote: note }),
    },
  };
}
function failedRow(actor, status, extra = {}) {
  return { actor, status, ...extra };
}

/** 合法基线输入：默认场 S-B10、拍 1、代 1、全部 now 的整拍派发成功回执形状。 */
function base({
  sceneId = SCENE, actors = ['P1', 'P2'], rows, text = 'Q1', inactive = [], unresolved = [],
  textSha256, withdrawn = false,
} = {}) {
  return {
    sceneId,
    actors,
    withdrawn,
    dispatch: {
      ok: true, action: 'dispatch', sceneId, beat: 1, epoch: 1,
      rows, inactive, unresolved, requestsSent: true, candidatesOnly: true, stateWritten: false,
    },
    textSha256: textSha256 ?? sha(text),
    text,
  };
}

function expectFailure(input, code, label) {
  let result;
  assert.doesNotThrow(() => { result = checkBeatText(input); }, `${label}：不得抛原生异常`);
  assert.deepEqual(result, { ok: false, code }, `${label}：应为 ${code}`);
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, `${label}：失败结果只能有 ok/code 两键`);
}
const expectInvalid = (input, label) => expectFailure(input, 'invalid', label);
const expectScope = (input, label) => expectFailure(input, 'scope', label);
const expectVersion = (input, label) => expectFailure(input, 'version', label);

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function assertNoMarkers(value, markers, label) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  for (const marker of markers) {
    assert.equal(serialized.includes(marker), false, `${label}：不得包含 ${marker}`);
  }
}

function assertRowWhitelist(result, label) {
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'rows'], `${label}：成功只含 ok/rows`);
  for (const row of result.rows) {
    assert.deepEqual(Object.keys(row).sort(), ROW_KEYS, `${label}：行键白名单`);
    for (const spot of [row.speech, row.action]) {
      if (spot === null) continue;
      assert.deepEqual(Object.keys(spot).sort(), SPOT_KEYS, `${label}：Spot 键白名单`);
      for (const point of spot.points) {
        assert.deepEqual(Object.keys(point).sort(), POINT_KEYS, `${label}：点键白名单`);
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* B01 实际绑定首拍回执                                               */
/* ------------------------------------------------------------------ */

test('B01 实际绑定首拍回执：真实 open→dispatch 回执直接核对，说做/沉默/私念按 07 定位', async t => {
  const s = await bindSingleProject(t, {
    entries: entriesA(),
    responses: {
      [P01]: { outcome: 'speak', text: '甲说第一句', actionText: '甲抬手', privateNote: '甲私下' },
      [P02]: { outcome: 'silent', text: '', privateNote: '乙私下' },
    },
  });
  const opened = await s.c.call('writing_actor_stage', {
    action: 'open',
    trialTaskId: s.binding.trialTaskId,
    scene: {
      location: 'ROOM',
      participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const sceneId = opened.scene.sceneId;
  const dispatched = await s.c.call('writing_actor_stage', { action: 'dispatch', sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));

  // 真实回执必须正好是 B 接收的 11 键绑定首拍形状。
  assert.deepEqual(Object.keys(dispatched).sort(), [
    'action', 'beat', 'candidatesOnly', 'epoch', 'inactive', 'ok', 'requestsSent', 'rows',
    'sceneId', 'stateWritten', 'unresolved',
  ]);
  assert.equal(dispatched.action, 'dispatch');
  assert.equal(dispatched.beat, 1);
  assert.equal(dispatched.epoch, 1);
  assert.equal(dispatched.requestsSent, true);
  assert.deepEqual(dispatched.inactive, []);
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status]), [[P01, 'candidate'], [P02, 'silent']]);
  assert.equal(dispatched.rows[0].candidate.candidateId, `${sceneId}:b1:${P01}`);
  assert.equal(dispatched.rows[1].candidate.candidateId, `${sceneId}:b1:${P02}`, '真实 silent 占位已规范化为同人 ID');

  // 正文含私念与候选原句；私念即使逐字在稿中也不得成为痕迹。
  const text = '甲私下\n乙私下\n甲说第一句\n甲抬手\n尾行';
  const input = deepFreeze({
    sceneId,
    actors: [P01, P02],
    withdrawn: false,
    dispatch: dispatched,
    textSha256: sha(text),
    text,
  });
  const before = JSON.stringify(input);
  const result = checkBeatText(input);
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(8, 3), action: uni(14, 4) },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
    ],
  });
  assert.equal(JSON.stringify(input), before, '不得修改输入');
  assertRowWhitelist(result, 'B01');
  assertNoMarkers(result, [sceneId, P01, P02, `${sceneId}:b1:${P01}`, '甲私下', '乙私下', '甲说第一句', '甲抬手', '尾行'], 'B01');
});

/* ------------------------------------------------------------------ */
/* B02 同字异人与倒序                                                 */
/* ------------------------------------------------------------------ */

test('B02 同字异人和倒序：按 actors 重排，不按回执行序配人，也不按同字合并', () => {
  const actors = ['P1', 'P2', 'P3'];
  const rows = [
    failedRow('P3', 'timeout', { code: 'actor_timeout', message: '超时' }),
    candRow('P2', 'speak', 'SAME'),
    candRow('P1', 'speak', 'SAME'),
  ];
  const result = checkBeatText(base({ actors, rows, text: 'SAME' }));
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null },
      { index: 1, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null },
      { index: 2, status: 'timeout', pick: 'na', speech: null, action: null },
    ],
  });
  assert.equal(result.rows.length, 3, '同字不得合并成一行');
  assert.equal(result.rows[2].status, 'timeout', '倒序回执必须按 actors 重排');
  assert.equal(result.rows.every(row => row.pick === 'unknown' || row.pick === 'na'), true);
});

/* ------------------------------------------------------------------ */
/* B03 说做分开                                                       */
/* ------------------------------------------------------------------ */

test('B03 说做分开：speak 的 text 查 speech、非空 actionText 另查 action；act 只查 action；空动作不产生 action', () => {
  const text = 'A1\nQ1\nM1\nQ2';
  const actors = ['P1', 'P2', 'P3'];
  const rows = [
    candRow('P1', 'speak', 'Q1', { actionText: 'A1', privateNote: 'Z1' }),
    candRow('P2', 'act', 'M1'),
    candRow('P3', 'speak', 'Q2', { actionText: '' }),
  ];
  const result = checkBeatText(base({ actors, rows, text }));
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(3, 2), action: uni(0, 1) },
      { index: 1, status: 'candidate', pick: 'unknown', speech: null, action: uni(6, 3) },
      { index: 2, status: 'candidate', pick: 'unknown', speech: uni(9, 4), action: null },
    ],
  });
  assert.notDeepEqual(result.rows[0].speech.points, result.rows[0].action.points, '说与做分别定位，不互相替代');
  assertNoMarkers(result, ['Z1', 'Q1', 'A1', 'M1', 'Q2'], 'B03');
});

/* ------------------------------------------------------------------ */
/* B04 沉默占位与私念                                                 */
/* ------------------------------------------------------------------ */

test('B04 沉默占位与私念：旧 07 两种占位、无候选沉默均 na/null；私念与占位字面永不检索', () => {
  const text = 'silent\nZP1\nZP2\nZP4\nQ1';
  const actors = ['P1', 'P2', 'P3', 'P4'];
  const rows = [
    placeholderRow('P1', 'silent', 'ZP1'),
    placeholderRow('P2', cid('P2'), 'ZP2'),
    silentRow('P3'),
    candRow('P4', 'speak', 'Q1', { privateNote: 'ZP4' }),
  ];
  const result = checkBeatText(base({ actors, rows, text }));
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 2, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 3, status: 'candidate', pick: 'unknown', speech: uni(19, 5), action: null },
    ],
  });
  assert.equal(result.rows.slice(0, 3).every(row => row.speech === null && row.action === null), true);
  assertNoMarkers(result, ['ZP1', 'ZP2', 'ZP4'], 'B04');
});

/* ------------------------------------------------------------------ */
/* B05 八种状态与超时/失败                                            */
/* ------------------------------------------------------------------ */

test('B05 八种状态各一行：候选/沉默/超时/失败/取消/不可用/缺料/未核原样保留，错误文案不检索', () => {
  const text = 'Q1\nMK-TIMEOUT\nMK-FAIL\nMK-CANCEL\nMK-UNAVAIL\nMK-MISS\nMK-MAT\nMK-UNVER';
  const actors = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
  const rows = [
    candRow('P1', 'speak', 'Q1'),
    silentRow('P2'),
    failedRow('P3', 'timeout', { code: 'actor_timeout', message: 'MK-TIMEOUT' }),
    failedRow('P4', 'failed', { code: 'actor_failed', message: 'MK-FAIL' }),
    failedRow('P5', 'cancelled', { code: 'actor_cancelled', message: 'MK-CANCEL' }),
    failedRow('P6', 'unavailable', { code: 'actor_unavailable', message: 'MK-UNAVAIL' }),
    failedRow('P7', 'missing_material', {
      code: 'stage_material_missing', message: '缺料', materialCode: 'MK-MAT',
    }),
    failedRow('P8', 'unverified', { code: 'actor_request_unverified', message: 'MK-UNVER' }),
  ];
  const result = checkBeatText(base({ actors, rows, text }));
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 2, status: 'timeout', pick: 'na', speech: null, action: null },
      { index: 3, status: 'failed', pick: 'na', speech: null, action: null },
      { index: 4, status: 'cancelled', pick: 'na', speech: null, action: null },
      { index: 5, status: 'unavailable', pick: 'na', speech: null, action: null },
      { index: 6, status: 'missing_material', pick: 'na', speech: null, action: null },
      { index: 7, status: 'unverified', pick: 'na', speech: null, action: null },
    ],
  });
  assertNoMarkers(result, ['MK-TIMEOUT', 'MK-FAIL', 'MK-CANCEL', 'MK-UNAVAIL', 'MK-MISS', 'MK-MAT', 'MK-UNVER'], 'B05');
  assert.equal(result.rows.slice(2).every(row => row.status !== 'silent'), true, '失败状态不得转成 silent');
});

/* ------------------------------------------------------------------ */
/* B06 提议与改写                                                     */
/* ------------------------------------------------------------------ */

test('B06 提议与改写：propose 不查原句；有效台词/动作改写后给 missing Spot，无此类候选才是 null', () => {
  const text = '先写 Q1\n改写后的 R2\nM-REAL';
  const actors = ['P1', 'P2', 'P3', 'P4'];
  const rows = [
    candRow('P1', 'propose', '先写 Q1'),
    candRow('P2', 'speak', 'Q-OLD'),
    candRow('P3', 'act', 'M-OLD'),
    candRow('P4', 'speak', 'R2', { actionText: 'A-ABSENT' }),
  ];
  const result = checkBeatText(base({ actors, rows, text }));
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: null, action: null },
      { index: 1, status: 'candidate', pick: 'unknown', speech: miss(), action: null },
      { index: 2, status: 'candidate', pick: 'unknown', speech: null, action: miss() },
      { index: 3, status: 'candidate', pick: 'unknown', speech: uni(11, 2), action: miss() },
    ],
  });
  assertNoMarkers(result, ['先写 Q1', 'Q-OLD', 'M-OLD', 'A-ABSENT', 'R2', 'M-REAL'], 'B06');
});

/* ------------------------------------------------------------------ */
/* B07 重叠起点与换行                                                 */
/* ------------------------------------------------------------------ */

test('B07 重叠起点与换行：前 3 点 + more、空行计行、CRLF 归一后定位但摘要仍按原样字节', () => {
  const overlap = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'AA')], text: 'AAAAA',
  }));
  assert.deepEqual(overlap.rows[0].speech, multi([[0, 1], [1, 1], [2, 1]], true), '重叠起点按正文顺序计入前 3 点');
  assert.equal(overlap.rows[0].speech.points[1].offset, overlap.rows[0].speech.points[0].offset + 1);

  const fourth = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'W1')], text: 'W1 W1\nW1 W1',
  }));
  assert.deepEqual(fourth.rows[0].speech, multi([[0, 1], [3, 1], [6, 2]], true), '第 4 处起点只用于 more:true');

  const crlf = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'Q1')], text: '首行\r\nQ1\r\n尾行',
  }));
  assert.deepEqual(crlf, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: uni(3, 2), action: null }],
  }, 'CRLF 归一为 LF 后定位，line 按 LF 计');

  const blankLine = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'Q1')], text: 'A\n\nQ1',
  }));
  assert.deepEqual(blankLine.rows[0].speech, uni(3, 3), '空行也计数');
});

/* ------------------------------------------------------------------ */
/* B08 摘要错                                                         */
/* ------------------------------------------------------------------ */

test('B08 摘要错：版本两键为传入 textSha256 与真实 UTF-8 摘要，错摘要固定 version，畸形摘要 invalid', () => {
  const make = (text, textSha256) => base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'Q1')], text,
    ...(textSha256 === undefined ? {} : { textSha256 }),
  });

  assert.deepEqual(checkBeatText(make('Q1')), {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null }],
  }, '正确摘要应通过');

  expectVersion(make('Q1', sha('Q1\n')), '多一个换行');
  expectVersion(make('Q1', sha('Q2')), '另一份正文摘要');
  expectVersion(make('首行\r\nQ1\r\n尾行', sha('首行\nQ1\n尾行')), '只改换行口径的摘要');

  const bad = [
    ['大写十六进制', `sha256:${'A'.repeat(64)}`],
    ['63 位', `sha256:${'a'.repeat(63)}`],
    ['65 位', `sha256:${'a'.repeat(65)}`],
    ['非十六进制', `sha256:${'g'.repeat(64)}`],
    ['缺前缀', 'a'.repeat(64)],
    ['前缀大写', `SHA256:${'a'.repeat(64)}`],
    ['空串', ''],
    ['非字符串', 7],
  ];
  for (const [label, digest] of bad) expectInvalid(make('Q1', digest), `摘要格式 ${label}`);

  const missing = make('Q1');
  delete missing.textSha256;
  expectInvalid(missing, '缺 textSha256');
});

/* ------------------------------------------------------------------ */
/* B09 换场/撤场/换代次                                               */
/* ------------------------------------------------------------------ */

test('B09 换场、撤场、换代次：场号/拍/代次不符或 withdrawn=true 固定 scope，不给任何旧行', () => {
  const make = (overrides = {}) => base({
    actors: ['P1', 'P2'],
    rows: [candRow('P1', 'speak', 'Q1'), silentRow('P2')],
    text: 'Q1',
    ...overrides,
  });
  assert.equal(checkBeatText(make()).ok, true, '基线应合法');

  const inputScene = make();
  inputScene.sceneId = OTHER_SCENE;
  expectScope(inputScene, '输入场号与回执不同');

  const receiptScene = make();
  receiptScene.dispatch.sceneId = OTHER_SCENE;
  expectScope(receiptScene, '回执场号与输入不同');

  expectScope(make({ withdrawn: true }), '已撤场');

  const nextBeat = make();
  nextBeat.dispatch.beat = 2;
  nextBeat.dispatch.epoch = 2;
  expectScope(nextBeat, '拍/代次不符');

  const nextEpoch = make();
  nextEpoch.dispatch.epoch = 2;
  expectScope(nextEpoch, '代次不符');

  const firstEpoch = make();
  firstEpoch.dispatch.epoch = 0;
  expectScope(firstEpoch, '代次 0 不是本次首拍');

  const nextBeatOnly = make();
  nextBeatOnly.dispatch.beat = 2;
  expectScope(nextBeatOnly, '拍号不符');
});

/* ------------------------------------------------------------------ */
/* B10 错号 scope                                                     */
/* ------------------------------------------------------------------ */

test('B10 错号：有效候选的原始编号必须是本场同人，错号 scope；候选不合法或占位越界仍按 07 invalid', () => {
  const actors = ['P1', 'P2'];
  const text = 'Q1\nQ2';
  const validRows = [candRow('P1', 'speak', 'Q1'), candRow('P2', 'speak', 'Q2')];
  assert.equal(checkBeatText(base({ actors, rows: validRows, text })).ok, true, '基线应合法');

  const one = (p1Extra, p2Row = silentRow('P2')) => base({
    actors, rows: [candRow('P1', 'speak', 'Q1', p1Extra), p2Row], text,
  });

  expectScope(one({ candidateId: `${SCENE}:b2:P1` }), '拍号错');
  expectScope(one({ candidateId: cid('P1', OTHER_SCENE) }), '场号错');
  expectScope(one({ candidateId: cid('P2') }), '同场异人编号');
  expectScope(one({ candidateId: 'pending' }), '未规范的 pending 编号');
  expectScope(base({
    actors,
    rows: [candRow('P1', 'speak', 'Q1', { candidateId: cid('P2') }), candRow('P2', 'speak', 'Q2', { candidateId: cid('P1') })],
    text,
  }), '两人编号互换');
  expectScope(one({ candidateId: 'pending' }, candRow('P2', 'speak', 'Q2')), '两候选同行号错');

  // 候选本身不合法时先按 07 结构规则失败，不因错号就当成有效候选。
  expectInvalid(one({ candidateId: cid('P1', OTHER_SCENE), text: '' }), '错号且候选文字空白');
  expectInvalid(one({ actor: 'P2', candidateId: cid('P1', OTHER_SCENE) }), '错号且候选 actor 与行不符');
  expectInvalid(one({ candidateId: 'silent' }), '真实候选占用保留 silent');
  expectInvalid(one({ candidateId: `${cid('P1')} ` }), '候选编号带尾空白');
  expectInvalid(one({ candidateId: 'x'.repeat(201) }), '候选编号越限');

  // 沉默占位只认 07 的两种；不属于有效候选，错号仍 invalid 而非 scope。
  expectInvalid(base({
    actors, rows: [silentRow('P1'), placeholderRow('P2', cid('P2', OTHER_SCENE))], text,
  }), '沉默占位他场编号');
  expectInvalid(base({
    actors, rows: [silentRow('P1'), placeholderRow('P2', cid('P1'))], text,
  }), '沉默占位他人编号');
});

/* ------------------------------------------------------------------ */
/* B11 伪选择与伪造回执                                               */
/* ------------------------------------------------------------------ */

test('B11 伪选择与伪造回执：selected/evidence/额外字段、失败回执、无实际发送均 invalid', () => {
  const make = () => base({
    actors: ['P1', 'P2'],
    rows: [candRow('P1', 'speak', 'Q1'), candRow('P2', 'speak', 'Q2')],
    text: 'Q1\nQ2',
  });
  assert.equal(checkBeatText(make()).ok, true, '基线应合法');

  for (const [label, mutate] of [
    ['回执 selected=[]', i => { i.dispatch.selected = []; }],
    ['回执 selected 有值', i => { i.dispatch.selected = [cid('P1')]; }],
    ['回执 evidence=[]', i => { i.dispatch.evidence = []; }],
    ['回执 actionReceipt', i => { i.dispatch.actionReceipt = {}; }],
    ['回执 speechRef', i => { i.dispatch.speechRef = 'SR'; }],
    ['回执 ok=false', i => { i.dispatch.ok = false; }],
    ['回执 requestsSent=false', i => { i.dispatch.requestsSent = false; }],
    ['回执 candidatesOnly=false', i => { i.dispatch.candidatesOnly = false; }],
    ['回执 stateWritten=true', i => { i.dispatch.stateWritten = true; }],
    ['回执 action=next', i => { i.dispatch.action = 'next'; }],
    ['根 selected', i => { i.selected = []; }],
    ['根 evidence', i => { i.evidence = []; }],
    ['根 note', i => { i.note = 'x'; }],
    ['行 evidence', i => { i.dispatch.rows[0].evidence = []; }],
    ['行 selected', i => { i.dispatch.rows[0].selected = true; }],
    ['候选 selected', i => { i.dispatch.rows[0].candidate.selected = true; }],
    ['候选 evidence', i => { i.dispatch.rows[0].candidate.evidence = []; }],
  ]) {
    const input = make();
    mutate(input);
    expectInvalid(input, `伪造：${label}`);
  }

  const failed = make();
  failed.dispatch = { ok: false, code: 'actor_failed', message: '演员请求失败', requestsSent: false };
  expectInvalid(failed, '失败回执');
});

/* ------------------------------------------------------------------ */
/* B12 行结构                                                         */
/* ------------------------------------------------------------------ */

test('B12 行结构：每人恰一行、名单内不重复；坏行键/类型/越限 invalid，协议文本键字符串可用', () => {
  const actors = ['P1', 'P2'];
  const text = 'Q1\nQ2';
  const goodRows = () => [candRow('P1', 'speak', 'Q1'), candRow('P2', 'speak', 'Q2')];
  assert.equal(checkBeatText(base({ actors, rows: goodRows(), text })).ok, true, '基线应合法');
  const make = rows => base({ actors, rows, text });

  for (const [label, rows] of [
    ['缺行', [candRow('P1', 'speak', 'Q1')]],
    ['多行', [...goodRows(), silentRow('P3')]],
    ['重行', [candRow('P1', 'speak', 'Q1'), candRow('P1', 'speak', 'Q1')]],
    ['名单外', [candRow('P1', 'speak', 'Q1'), silentRow('P3')]],
    ['行非对象 null', [null, candRow('P2', 'speak', 'Q2')]],
    ['行非对象数组', [[], candRow('P2', 'speak', 'Q2')]],
    ['行非对象字符串', ['row', candRow('P2', 'speak', 'Q2')]],
    ['非稠密 rows', (() => { const r = goodRows(); delete r[1]; return r; })()],
    ['行 actor 空白', [{ actor: '', status: 'silent' }, silentRow('P2')]],
    ['行 actor 首空白', [{ actor: ' P1', status: 'silent' }, silentRow('P2')]],
    ['行 actor 尾空白', [{ actor: 'P1 ', status: 'silent' }, silentRow('P2')]],
    ['行 actor 控制符', [{ actor: 'P1\n', status: 'silent' }, silentRow('P2')]],
    ['行 actor 非字符串', [{ actor: 7, status: 'silent' }, silentRow('P2')]],
    ['行 actor 越限', [{ actor: 'A'.repeat(81), status: 'silent' }, silentRow('P2')]],
    ['行缺 actor', [{ status: 'silent' }, silentRow('P2')]],
    ['行缺 status', [{ actor: 'P1' }, silentRow('P2')]],
    ['行 status 未知', [{ actor: 'P1', status: 'done' }, silentRow('P2')]],
    ['行 status 大写', [{ actor: 'P1', status: 'CANDIDATE' }, silentRow('P2')]],
    ['行 status 非字符串', [{ actor: 'P1', status: 7 }, silentRow('P2')]],
    ['行额外键', [{ ...silentRow('P1'), note: 'x' }, silentRow('P2')]],
    ['行 code 非字符串', [{ actor: 'P1', status: 'failed', code: 7 }, silentRow('P2')]],
    ['行 code=null', [{ actor: 'P1', status: 'failed', code: null }, silentRow('P2')]],
    ['行 code=undefined 自有键', [{ actor: 'P1', status: 'failed', code: undefined }, silentRow('P2')]],
    ['行 message 非字符串', [{ actor: 'P1', status: 'failed', message: 7 }, silentRow('P2')]],
    ['行 materialCode 非字符串', [{ actor: 'P1', status: 'missing_material', materialCode: 7 }, silentRow('P2')]],
    ['候选行缺 candidate', [{ actor: 'P1', status: 'candidate' }, silentRow('P2')]],
    ['候选行 candidate=null', [{ actor: 'P1', status: 'candidate', candidate: null }, silentRow('P2')]],
    ['候选行 candidate 数组', [{ actor: 'P1', status: 'candidate', candidate: [] }, silentRow('P2')]],
    ['失败行带候选', [{
      actor: 'P1', status: 'failed',
      candidate: { candidateId: cid('P1'), actor: 'P1', outcome: 'speak', text: 'Q1' },
    }, silentRow('P2')]],
    ['超时行带沉默占位', [{
      actor: 'P1', status: 'timeout', code: 'actor_timeout',
      candidate: { candidateId: 'silent', actor: 'P1', outcome: 'silent', text: '' },
    }, silentRow('P2')]],
    ['未核行带候选', [{
      actor: 'P1', status: 'unverified', code: 'actor_request_unverified',
      candidate: { candidateId: cid('P1'), actor: 'P1', outcome: 'speak', text: 'Q1' },
    }, silentRow('P2')]],
  ]) expectInvalid(make(rows), `行结构：${label}`);

  // 行数多于 actors、rows 非数组/带额外键、actors 少于行数。
  expectInvalid(base({ actors: ['P1'], rows: goodRows(), text }), 'actors 少于行数');
  expectInvalid(base({ actors, rows: 'rows', text }), 'rows 非数组');
  const rowsWithExtra = goodRows();
  rowsWithExtra.note = 'x';
  expectInvalid(base({ actors, rows: rowsWithExtra, text }), 'rows 数组带额外键');

  // 协议明确键为正例：failed 的 code/message、missing_material 的 materialCode 均为字符串即可。
  const failed = checkBeatText(base({
    actors,
    rows: [failedRow('P1', 'failed', { code: 'actor_failed', message: '失败' }), silentRow('P2')],
    text,
  }));
  assert.deepEqual(failed, {
    ok: true,
    rows: [
      { index: 0, status: 'failed', pick: 'na', speech: null, action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
    ],
  });
  const missing = checkBeatText(base({
    actors,
    rows: [failedRow('P1', 'missing_material', {
      code: 'stage_material_missing', message: '缺料', materialCode: 'm1',
    }), silentRow('P2')],
    text,
  }));
  assert.equal(missing.ok, true);
  assert.equal(missing.rows[0].status, 'missing_material');
});

/* ------------------------------------------------------------------ */
/* B13 回执字段                                                       */
/* ------------------------------------------------------------------ */

test('B13 回执字段：缺键、坏类型、越限、非空 inactive、坏 unresolved 与额外字段都 invalid；非空 unresolved 可用', () => {
  const make = () => base({
    actors: ['P1', 'P2'],
    rows: [candRow('P1', 'speak', 'Q1'), silentRow('P2')],
    text: 'Q1',
    unresolved: ['待定'],
  });
  assert.deepEqual(checkBeatText(make()), {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
    ],
  }, '非空 unresolved 字符串数组应可用');

  const sparseUnresolved = ['待定'];
  sparseUnresolved.length = 2;

  for (const [label, mutate] of [
    ['缺 ok', i => { delete i.dispatch.ok; }],
    ['ok=1', i => { i.dispatch.ok = 1; }],
    ['ok=false', i => { i.dispatch.ok = false; }],
    ['缺 action', i => { delete i.dispatch.action; }],
    ['action=select', i => { i.dispatch.action = 'select'; }],
    ['缺 sceneId', i => { delete i.dispatch.sceneId; }],
    ['sceneId 非字符串', i => { i.dispatch.sceneId = 7; }],
    ['sceneId 空串', i => { i.dispatch.sceneId = ''; }],
    ['sceneId 首空白', i => { i.dispatch.sceneId = ' S-B10'; }],
    ['sceneId 尾空白', i => { i.dispatch.sceneId = 'S-B10 '; }],
    ['缺 beat', i => { delete i.dispatch.beat; }],
    ['beat=0', i => { i.dispatch.beat = 0; }],
    ['beat=-1', i => { i.dispatch.beat = -1; }],
    ['beat=1.5', i => { i.dispatch.beat = 1.5; }],
    ['beat 字符串', i => { i.dispatch.beat = '1'; }],
    ['beat=NaN', i => { i.dispatch.beat = Number.NaN; }],
    ['beat=Infinity', i => { i.dispatch.beat = Number.POSITIVE_INFINITY; }],
    ['beat 超安全整数', i => { i.dispatch.beat = Number.MAX_SAFE_INTEGER + 1; }],
    ['缺 epoch', i => { delete i.dispatch.epoch; }],
    ['epoch=-1', i => { i.dispatch.epoch = -1; }],
    ['epoch=0.5', i => { i.dispatch.epoch = 0.5; }],
    ['epoch 字符串', i => { i.dispatch.epoch = '1'; }],
    ['epoch=NaN', i => { i.dispatch.epoch = Number.NaN; }],
    ['缺 rows', i => { delete i.dispatch.rows; }],
    ['rows=null', i => { i.dispatch.rows = null; }],
    ['rows 对象', i => { i.dispatch.rows = {}; }],
    ['缺 inactive', i => { delete i.dispatch.inactive; }],
    ['inactive=null', i => { i.dispatch.inactive = null; }],
    ['inactive 非空', i => { i.dispatch.inactive = [{ actor: 'P1', feedback: 'now' }]; }],
    ['inactive 数字项', i => { i.dispatch.inactive = [1]; }],
    ['缺 unresolved', i => { delete i.dispatch.unresolved; }],
    ['unresolved=null', i => { i.dispatch.unresolved = null; }],
    ['unresolved 非数组', i => { i.dispatch.unresolved = 'x'; }],
    ['unresolved 数字项', i => { i.dispatch.unresolved = [1]; }],
    ['unresolved null 项', i => { i.dispatch.unresolved = [null]; }],
    ['unresolved 稀疏', i => { i.dispatch.unresolved = sparseUnresolved; }],
    ['缺 requestsSent', i => { delete i.dispatch.requestsSent; }],
    ['requestsSent=false', i => { i.dispatch.requestsSent = false; }],
    ['requestsSent=1', i => { i.dispatch.requestsSent = 1; }],
    ['缺 candidatesOnly', i => { delete i.dispatch.candidatesOnly; }],
    ['candidatesOnly=false', i => { i.dispatch.candidatesOnly = false; }],
    ['缺 stateWritten', i => { delete i.dispatch.stateWritten; }],
    ['stateWritten=true', i => { i.dispatch.stateWritten = true; }],
    ['stateWritten=0', i => { i.dispatch.stateWritten = 0; }],
    ['回执额外键', i => { i.dispatch.note = 'x'; }],
    ['回执为 null', i => { i.dispatch = null; }],
    ['回执为数组', i => { i.dispatch = []; }],
    ['回执为字符串', i => { i.dispatch = 'dispatch'; }],
    ['回执为 Date', i => { i.dispatch = new Date(0); }],
  ]) {
    const input = make();
    mutate(input);
    expectInvalid(input, `回执字段：${label}`);
  }
});

/* ------------------------------------------------------------------ */
/* B14 actors 与场号                                                  */
/* ------------------------------------------------------------------ */

test('B14 actors 与场号：1–8 个互异姓名、稠密有序、无越限；空/重复/稀疏/坏名/场号越限 invalid', () => {
  const one = extra => base({ actors: ['P1'], rows: [silentRow('P1')], text: 'Q1', ...extra });
  assert.equal(checkBeatText(one()).ok, true, '单人基线应合法');

  const eight = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);
  const eightResult = checkBeatText(base({ actors: eight, rows: eight.map(name => silentRow(name)), text: 'Q1' }));
  assert.equal(eightResult.ok, true, '8 人应合法');
  assert.equal(eightResult.rows.length, 8);
  assert.deepEqual(eightResult.rows.map(row => row.status), Array.from({ length: 8 }, () => 'silent'));

  const nine = Array.from({ length: 9 }, (_, index) => `P${index + 1}`);
  expectInvalid(base({ actors: nine, rows: nine.map(name => silentRow(name)), text: 'Q1' }), '9 人超限');
  expectInvalid(base({ actors: [], rows: [], text: 'Q1' }), '0 人');
  expectInvalid(base({
    actors: ['P1', 'P1'], rows: [silentRow('P1'), silentRow('P1')], text: 'Q1',
  }), '重复姓名');
  expectInvalid(base({ actors: 'P1', rows: [silentRow('P1')], text: 'Q1' }), 'actors 非数组');
  expectInvalid(base({ actors: null, rows: [silentRow('P1')], text: 'Q1' }), 'actors=null');

  const sparseActors = ['P1', 'P2'];
  delete sparseActors[1];
  expectInvalid(base({
    actors: sparseActors, rows: [silentRow('P1'), silentRow('P2')], text: 'Q1',
  }), '稀疏 actors');
  const extraPropActors = ['P1'];
  extraPropActors.note = 'x';
  expectInvalid(base({ actors: extraPropActors, rows: [silentRow('P1')], text: 'Q1' }), 'actors 带额外键');

  for (const [label, bad] of [
    ['空串', ''],
    ['首空白', ' P1'],
    ['尾空白', 'P1 '],
    ['换行', 'P1\n'],
    ['段分隔符', 'P1\u2028'],
    ['非字符串', 7],
    ['null', null],
    ['81 单元', 'A'.repeat(81)],
  ]) {
    expectInvalid(base({ actors: [bad], rows: [silentRow('P1')], text: 'Q1' }), `姓名 ${label}`);
  }

  // 80 单元姓名与 200 单元场号是边界正例。
  const name80 = 'A'.repeat(80);
  assert.equal(checkBeatText(base({
    actors: [name80], rows: [silentRow(name80)], text: 'Q1',
  })).ok, true, '80 单元姓名应合法');
  const scene200 = 'S'.repeat(200);
  assert.equal(checkBeatText(base({
    sceneId: scene200, actors: ['P1'], rows: [silentRow('P1')], text: 'Q1',
  })).ok, true, '200 单元场号应合法');

  for (const [label, bad] of [
    ['201 单元场号', 'S'.repeat(201)],
    ['空场号', ''],
    ['首空白场号', ' S'],
    ['尾空白场号', 'S '],
    ['换行场号', 'S\n'],
    ['段分隔符场号', 'S\u2029'],
    ['非字符串场号', 7],
  ]) {
    expectInvalid(base({
      sceneId: bad, actors: ['P1'], rows: [silentRow('P1')], text: 'Q1',
    }), `场号 ${label}`);
  }
});

/* ------------------------------------------------------------------ */
/* B15 新稿文本                                                       */
/* ------------------------------------------------------------------ */

test('B15 新稿文本：非空白、无孤立代理项、最长 1,000,000 单元；配对代理项与正文/引文裁边口径按 07', () => {
  const make = (text, textSha256) => base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'Q1')], text,
    ...(textSha256 === undefined ? {} : { textSha256 }),
  });
  assert.equal(checkBeatText(make('Q1')).ok, true, '基线应合法');

  for (const [label, text] of [
    ['空串', ''],
    ['纯空白', '   '],
    ['空白与换行', '\n\t\r '],
    ['BOM 空白', '\uFEFF'],
    ['孤立高代理项', 'Q1\uD800'],
    ['孤立低代理项', '\uDC00Q1'],
    ['高代理项后接非低代理项', 'Q1\uD800x'],
    ['低代理项后接高代理项', '\uDC00\uD800'],
  ]) expectInvalid(make(text), `文本 ${label}`);

  for (const [label, value] of [['数字', 7], ['null', null], ['数组', ['Q1']]]) {
    expectInvalid(make(value, sha('Q1')), `文本类型 ${label}`);
  }

  // 配对代理项是正常字符，按 JS 单元定位。
  const emoji = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', '😀')], text: 'Q1😀',
  }));
  assert.deepEqual(emoji, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: uni(2, 1), action: null }],
  }, '配对代理项文本有效并按 JS 单元计偏移');

  // 正文不裁边，候选引文只 trim 首尾；定位沿用 07 的 LF 口径。
  const trimmed = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', ' Q1 ')], text: ' \nQ1 ',
  }));
  assert.deepEqual(trimmed.rows[0].speech, uni(2, 2), '正文首尾空白保留，引文 trim 后命中');

  // 长度边界：1,000,000 单元可核对；1,000,001 单元越限。
  const million = 'x'.repeat(1_000_000);
  const atLimit = checkBeatText(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'Q1')], text: million,
  }));
  assert.deepEqual(atLimit, {
    ok: true,
    rows: [{ index: 0, status: 'candidate', pick: 'unknown', speech: miss(), action: null }],
  }, '1,000,000 单元边界应可核对');
  expectInvalid(base({
    actors: ['P1'], rows: [candRow('P1', 'speak', 'Q1')], text: 'x'.repeat(1_000_001),
  }), '1,000,001 单元越限');
});

/* ------------------------------------------------------------------ */
/* B16 根对象、白名单与访问器                                         */
/* ------------------------------------------------------------------ */

test('B16 根与白名单：非普通对象、额外/不可枚举/symbol 键、访问器与代理一律 invalid 且不抛不泄漏', () => {
  const valid = () => base({
    actors: ['P1', 'P2'],
    rows: [candRow('P1', 'speak', 'Q1'), silentRow('P2')],
    text: 'Q1',
  });

  for (const root of [null, undefined, 0, 1.5, 'x', true, [], new Date(0), new Map(), Symbol('x'), () => undefined]) {
    expectInvalid(root, `非法根 ${String(root)}`);
  }

  // 空原型对象可用；类实例不可用。
  const nullProto = Object.assign(Object.create(null), valid());
  assert.equal(checkBeatText(nullProto).ok, true, '空原型对象应可用');
  class Input {}
  expectInvalid(Object.assign(new Input(), valid()), '类实例根');

  // 根缺必填键 / 额外键 / symbol / 不可枚举。
  for (const key of ['sceneId', 'actors', 'withdrawn', 'dispatch', 'textSha256', 'text']) {
    const input = valid();
    delete input[key];
    expectInvalid(input, `根缺 ${key}`);
  }
  for (const [label, mutate] of [
    ['根额外 selected', i => { i.selected = []; }],
    ['根额外 evidence', i => { i.evidence = []; }],
    ['根额外 note', i => { i.note = 'x'; }],
    ['根 symbol 键', i => { i[Symbol('x')] = 1; }],
    ['根不可枚举额外键', i => { Object.defineProperty(i, 'hidden', { value: 1, enumerable: false }); }],
    ['根白名单键不可枚举', i => { Object.defineProperty(i, 'text', { value: i.text, enumerable: false }); }],
    ['回执额外 symbol 键', i => { i.dispatch[Symbol('x')] = 1; }],
    ['行额外 symbol 键', i => { i.dispatch.rows[1][Symbol('x')] = 1; }],
  ]) {
    const input = valid();
    mutate(input);
    expectInvalid(input, label);
  }

  // 访问器不触发、不抛、不把 getter 的异常文本带出。
  for (const [label, attach] of [
    ['根 text getter', i => { Object.defineProperty(i, 'text', { enumerable: true, get() { throw new Error('MARK-GET-TEXT'); } }); }],
    ['回执 rows getter', i => { Object.defineProperty(i.dispatch, 'rows', { enumerable: true, get() { throw new Error('MARK-GET-ROWS'); } }); }],
    ['行 status getter', i => { Object.defineProperty(i.dispatch.rows[0], 'status', { enumerable: true, get() { throw new Error('MARK-GET-STATUS'); } }); }],
    ['候选 text getter', i => { Object.defineProperty(i.dispatch.rows[0].candidate, 'text', { enumerable: true, get() { throw new Error('MARK-GET-CAND'); } }); }],
  ]) {
    const input = valid();
    attach(input);
    let result;
    assert.doesNotThrow(() => { result = checkBeatText(input); }, `${label}：不得抛原生异常`);
    assert.deepEqual(result, { ok: false, code: 'invalid' }, `${label}：访问器应 invalid`);
    assertNoMarkers(result, ['MARK-GET-TEXT', 'MARK-GET-ROWS', 'MARK-GET-STATUS', 'MARK-GET-CAND'], label);
  }

  // 代理（含仅 get trap 抛错者）不是普通对象；即使不抛也不接受。
  const benignProxy = new Proxy(valid(), {});
  expectInvalid(benignProxy, '普通对象代理');
  const throwingGetProxy = new Proxy(valid(), { get() { throw new Error('MARK-PROXY-GET'); } });
  let proxyResult;
  assert.doesNotThrow(() => { proxyResult = checkBeatText(throwingGetProxy); }, 'get trap 抛错代理不得抛出');
  assert.deepEqual(proxyResult, { ok: false, code: 'invalid' });
  assertNoMarkers(proxyResult, ['MARK-PROXY-GET'], '代理');
  const proxyArray = base({
    actors: new Proxy(['P1'], {}), rows: [silentRow('P1')], text: 'Q1',
  });
  expectInvalid(proxyArray, '代理数组');
});

/* ------------------------------------------------------------------ */
/* B17 候选结构与伪装沉默                                             */
/* ------------------------------------------------------------------ */

test('B17 候选结构与伪装沉默：候选白名单/类型/说做归属按 07；占位越界与失败冒称沉默 invalid', () => {
  const actors = ['P1', 'P2'];
  const text = 'Q1\nM1';
  const good = base({ actors, rows: [candRow('P1', 'speak', 'Q1'), candRow('P2', 'act', 'M1')], text });
  assert.deepEqual(checkBeatText(good), {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null },
      { index: 1, status: 'candidate', pick: 'unknown', speech: null, action: uni(3, 2) },
    ],
  }, '基线应合法');
  const make = (first, second = silentRow('P2')) => base({ actors, rows: [first, second], text });

  for (const [label, candidateValue] of [
    ['缺 candidateId', (() => { const c = candidate('P1', 'speak', 'Q1'); delete c.candidateId; return c; })()],
    ['缺 actor', (() => { const c = candidate('P1', 'speak', 'Q1'); delete c.actor; return c; })()],
    ['缺 outcome', (() => { const c = candidate('P1', 'speak', 'Q1'); delete c.outcome; return c; })()],
    ['缺 text', (() => { const c = candidate('P1', 'speak', 'Q1'); delete c.text; return c; })()],
    ['额外候选键', candidate('P1', 'speak', 'Q1', { selected: true })],
    ['actionText=42', candidate('P1', 'speak', 'Q1', { actionText: 42 })],
    ['actionText=null', candidate('P1', 'speak', 'Q1', { actionText: null })],
    ['actionText 自有 undefined', candidate('P1', 'speak', 'Q1', { actionText: undefined })],
    ['privateNote=42', candidate('P1', 'speak', 'Q1', { privateNote: 42 })],
    ['privateNote=null', candidate('P1', 'speak', 'Q1', { privateNote: null })],
    ['privateNote 自有 undefined', candidate('P1', 'speak', 'Q1', { privateNote: undefined })],
    ['outcome=silent', candidate('P1', 'silent', 'Q1')],
    ['outcome=other', candidate('P1', 'other', 'Q1')],
    ['outcome 大写', candidate('P1', 'SPEAK', 'Q1')],
    ['outcome 数字', candidate('P1', 7, 'Q1')],
    ['text 空串', candidate('P1', 'speak', '')],
    ['text 纯空白', candidate('P1', 'speak', '   ')],
    ['text 数字', candidate('P1', 'speak', 7)],
    ['text null', candidate('P1', 'speak', null)],
    ['候选 actor 与行不符', candidate('P1', 'speak', 'Q1', { actor: 'P2' })],
    ['act 带非空 actionText', candidate('P1', 'act', 'Q1', { actionText: 'A1' })],
    ['propose 带非空 actionText', candidate('P1', 'propose', 'Q1', { actionText: 'A1' })],
  ]) {
    expectInvalid(make({ actor: 'P1', status: 'candidate', candidate: candidateValue }), `候选结构：${label}`);
  }

  // 真实候选不得占用保留 silent；候选对象本身必须是普通对象。
  expectInvalid(make({ actor: 'P1', status: 'candidate', candidate: { ...candidate('P1', 'speak', 'Q1'), candidateId: 'silent' } }), '候选占用 silent');
  expectInvalid(make({ actor: 'P1', status: 'candidate' }), '候选行无 candidate');
  expectInvalid(make({ actor: 'P1', status: 'candidate', candidate: null }), '候选行 null');
  expectInvalid(make({ actor: 'P1', status: 'candidate', candidate: 'x' }), '候选行字符串');

  // 沉默占位的 07 规则：只认原两种，错人/错拍/错场/非 silent/带字/带动作/坏私念都 invalid。
  for (const [label, placeholder] of [
    ['actor 错人', { candidateId: 'silent', actor: 'P1', outcome: 'silent', text: '' }],
    ['outcome 非 silent', { candidateId: 'silent', actor: 'P2', outcome: 'speak', text: '' }],
    ['text 非空', { candidateId: 'silent', actor: 'P2', outcome: 'silent', text: 'Q1' }],
    ['text 空白', { candidateId: 'silent', actor: 'P2', outcome: 'silent', text: ' ' }],
    ['非原生 ID', { candidateId: 'SIL-P2', actor: 'P2', outcome: 'silent', text: '' }],
    ['他拍规范化 ID', { candidateId: `${SCENE}:b2:P2`, actor: 'P2', outcome: 'silent', text: '' }],
    ['他场规范化 ID', { candidateId: cid('P2', OTHER_SCENE), actor: 'P2', outcome: 'silent', text: '' }],
    ['他人规范化 ID', { candidateId: cid('P1'), actor: 'P2', outcome: 'silent', text: '' }],
    ['带非空动作', { candidateId: 'silent', actor: 'P2', outcome: 'silent', text: '', actionText: 'A1' }],
    ['私念非字符串', { candidateId: 'silent', actor: 'P2', outcome: 'silent', text: '', privateNote: 42 }],
    ['额外键', { candidateId: 'silent', actor: 'P2', outcome: 'silent', text: '', selected: true }],
  ]) {
    expectInvalid(make(silentRow('P1'), { actor: 'P2', status: 'silent', candidate: placeholder }), `沉默占位：${label}`);
  }
  expectInvalid(make(silentRow('P1'), { actor: 'P2', status: 'silent', candidate: [] }), '沉默占位 candidate 数组');
  expectInvalid(make(silentRow('P1'), { actor: 'P2', status: 'silent', candidate: null }), '沉默占位 candidate=null');

  // 伪装成沉默的异常行：失败/超时/未核不得带候选，沉默行不得夹真实候选。
  for (const status of ['timeout', 'failed', 'cancelled', 'unavailable', 'missing_material', 'unverified']) {
    expectInvalid(make({
      actor: 'P1', status,
      candidate: { candidateId: 'silent', actor: 'P1', outcome: 'silent', text: '' },
    }), `${status} 带沉默占位`);
    expectInvalid(make({
      actor: 'P1', status,
      candidate: { candidateId: cid('P1'), actor: 'P1', outcome: 'speak', text: 'Q1' },
    }), `${status} 带真实候选`);
  }
  expectInvalid(make(silentRow('P1', {
    candidate: { candidateId: cid('P1'), actor: 'P1', outcome: 'speak', text: 'Q1' },
  })), '沉默行夹真实候选');
});

/* ------------------------------------------------------------------ */
/* B18 冻结输入、无缓存与无外泄                                       */
/* ------------------------------------------------------------------ */

test('B18 冻结输入不改、不缓存、结果白名单、无外泄：原文/人名/编号/私念/错误码/场号都不回显', () => {
  const scene = 'SC-MK-30';
  const text = 'DR-MK\nQ1\nA1\nNOTE-MK\nNOTE-MK-2\nERR-MK\nCODE-MK';
  const input = {
    sceneId: scene,
    actors: ['AC-MK-P1', 'AC-MK-P2', 'AC-MK-P3'],
    withdrawn: false,
    dispatch: {
      ok: true,
      action: 'dispatch',
      sceneId: scene,
      beat: 1,
      epoch: 1,
      rows: [
        {
          actor: 'AC-MK-P1',
          status: 'candidate',
          candidate: {
            candidateId: `${scene}:b1:AC-MK-P1`, actor: 'AC-MK-P1', outcome: 'speak',
            text: 'Q1', actionText: 'A1', privateNote: 'NOTE-MK',
          },
        },
        {
          actor: 'AC-MK-P2',
          status: 'silent',
          candidate: {
            candidateId: `${scene}:b1:AC-MK-P2`, actor: 'AC-MK-P2', outcome: 'silent',
            text: '', privateNote: 'NOTE-MK-2',
          },
        },
        {
          actor: 'AC-MK-P3',
          status: 'timeout',
          code: 'CODE-MK',
          message: 'ERR-MK',
        },
      ],
      inactive: [],
      unresolved: [],
      requestsSent: true,
      candidatesOnly: true,
      stateWritten: false,
    },
    textSha256: sha(text),
    text,
  };
  const expected = {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(6, 2), action: uni(9, 3) },
      { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      { index: 2, status: 'timeout', pick: 'na', speech: null, action: null },
    ],
  };

  deepFreeze(input);
  const before = JSON.stringify(input);
  const first = checkBeatText(input);
  assert.deepEqual(first, expected);
  assert.equal(JSON.stringify(input), before, '冻结输入不得被改写');
  assertRowWhitelist(first, 'B18');

  const second = checkBeatText(input);
  assert.deepEqual(second, expected);
  assert.notEqual(second.rows, first.rows, '两次调用不共享可变结果引用');
  assert.notEqual(second.rows[0].speech, first.rows[0].speech, 'Spot 也不跨调用共享');

  // 无跨次缓存：换一份期望摘要只反映本次输入，原输入结果不变。
  const another = structuredClone(input);
  another.textSha256 = sha('OTHER');
  expectVersion(another, '换摘要后再调');
  assert.deepEqual(checkBeatText(input), expected, '原输入结果不受上一次调用影响');

  assertNoMarkers(first, [
    scene, 'AC-MK-P1', 'AC-MK-P2', 'AC-MK-P3',
    `${scene}:b1:AC-MK-P1`, `${scene}:b1:AC-MK-P2`,
    'DR-MK', 'Q1', 'A1', 'NOTE-MK', 'NOTE-MK-2', 'ERR-MK', 'CODE-MK',
  ], 'B18');
});

/* ------------------------------------------------------------------ */
/* B19 特殊标识                                                       */
/* ------------------------------------------------------------------ */

test('B19 特殊标识：__proto__/constructor/toString 当普通字符串处理，不污染原型、不回显', () => {
  const scene = 'SC-SPECIAL';
  const rows = [
    {
      actor: '__proto__', status: 'candidate',
      candidate: { candidateId: `${scene}:b1:__proto__`, actor: '__proto__', outcome: 'speak', text: 'Q1' },
    },
    {
      actor: 'constructor', status: 'candidate',
      candidate: { candidateId: `${scene}:b1:constructor`, actor: 'constructor', outcome: 'act', text: 'ABSENT' },
    },
    {
      actor: 'toString', status: 'candidate',
      candidate: { candidateId: `${scene}:b1:toString`, actor: 'toString', outcome: 'propose', text: 'Q1' },
    },
  ];
  const result = checkBeatText({
    sceneId: scene,
    actors: ['__proto__', 'constructor', 'toString'],
    withdrawn: false,
    dispatch: {
      ok: true, action: 'dispatch', sceneId: scene, beat: 1, epoch: 1,
      rows, inactive: [], unresolved: [], requestsSent: true, candidatesOnly: true, stateWritten: false,
    },
    textSha256: sha('Q1\nX2'),
    text: 'Q1\nX2',
  });
  assert.deepEqual(result, {
    ok: true,
    rows: [
      { index: 0, status: 'candidate', pick: 'unknown', speech: uni(0, 1), action: null },
      { index: 1, status: 'candidate', pick: 'unknown', speech: null, action: miss() },
      { index: 2, status: 'candidate', pick: 'unknown', speech: null, action: null },
    ],
  });
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
  assert.equal(({}).constructor, Object);
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assertNoMarkers(result, ['__proto__', 'constructor', 'toString', scene, 'Q1', 'ABSENT'], 'B19');
});

/* ------------------------------------------------------------------ */
/* B20 导出面与零执行副作用                                           */
/* ------------------------------------------------------------------ */

test('B20 导出面与零执行副作用：只导出 checkBeatText，独立导入无输出、无报错', () => {
  assert.deepEqual(Object.keys(beatModule), ['checkBeatText'], '模块只导出一个运行时函数');
  assert.equal(typeof beatModule.checkBeatText, 'function');
  assert.equal(beatModule.checkBeatText, checkBeatText);
  const url = new URL('../scripts/trial-audit-beat.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)});`], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
  });
  assert.equal(child.error, undefined, `子进程启动失败：${String(child.error)}`);
  assert.equal(child.status, 0, `导入应成功：${child.stderr}`);
  assert.equal(child.stdout, '', '导入时不得打印');
  assert.equal(child.stderr, '', '导入时不得报错或打印');
});

// 正常回执的沉默或候选不能与失败字段同时成立。诊断仍允许出现在原错误行中。
for (const status of ['silent', 'candidate']) {
  test(`B21 ${status} 行夹带失败诊断时不交出正记录`, () => {
    for (const diagnostic of [{ code: 'actor_timeout' }, { message: 'ERR-10' }, { materialCode: 'M-10' }]) {
      const row = status === 'silent' ? silentRow('P1') : candRow('P1', 'speak', 'Q1');
      const input = base({ rows: [{ ...row, ...diagnostic }, silentRow('P2')] });
      expectInvalid(input, '状态与诊断矛盾');
    }
  });
}
