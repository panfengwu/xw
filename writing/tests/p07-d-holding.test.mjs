/**
 * D｜物件来路：traceHoldingTrail 的独立测试（并行 07，047 基线）。
 *
 * 只从 ../dist/domain/holding-trail.js 调真实导出；全部使用本文件自造的合成编号与短串，
 * 不读取任务目录、源码、日志或其它组的文件来推导预期，也不访问真实作品、模型或网络。
 *
 * 覆盖：正例、逆序、别支同号、同名两件、只有所有权无持有人、中间断证后面仍有字、
 * 环、分叉、断链、跨对象引用、重号、未给 ID、同句换版、持有人未变但状态改变、
 * 同版多次/重叠/缺失、空章与缺章、CRLF 偏移口径、版本门禁、结构非法、数组稠密、
 * 数量上限、冻结输入不变性、无缓存、无回显、异常安全与 __proto__ 普通标识。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceHoldingTrail } from '../dist/domain/holding-trail.js';
import * as holdingTrailModule from '../dist/domain/holding-trail.js';

const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;

const H1_TEXT = 'Q1\nQ2\nQ3'; // Q1 (0,1)、Q2 (3,2)、Q3 (6,3)
const SUCCESS_KEYS = ['holderAt', 'ok', 'state', 'steps'];
const FAILURE_KEYS = ['code', 'ok'];
const STEP_KEYS = ['check', 'index', 'point'];
const POINT_KEYS = ['line', 'offset'];
const CHECK_VALUES = ['unavailable', 'stale', 'unique', 'multiple', 'missing'];

/** 表示“省略这个可选字段”；与 undefined（可能被默认值接住）区分。 */
const OMIT = Symbol('omit');

function makeChapter(chapterId = 'H1', revisionId = REV_A, text = H1_TEXT) {
  return { chapterId, revisionId, text };
}

function makeBasis(chapterId = 'H1', revisionId = REV_A, quote = 'Q1') {
  return { chapterId, revisionId, quote };
}

function makeHoldingEvent({
  recordId,
  holdingId = 'O1',
  branchId = 'S1',
  subject = 'T1',
  subjectKind = 'item',
  changes = { state: 'X1' },
  eventBasis = makeBasis(),
  previousRecordId = OMIT,
} = {}) {
  return {
    kind: 'holding',
    recordId,
    ...(holdingId === OMIT ? {} : { holdingId }),
    ...(branchId === OMIT ? {} : { branchId }),
    subject,
    subjectKind,
    changes,
    basis: eventBasis,
    ...(previousRecordId === OMIT ? {} : { previousRecordId }),
  };
}

function makePromiseEvent({
  recordId,
  branchId = 'S1',
  promiseId,
  promiseKind = 'promise',
  promisor = 'P1',
  promisee = 'P2',
  content = 'C1',
  status = 'open',
  eventBasis = makeBasis(),
  previousRecordId = OMIT,
  terms = OMIT,
  note = OMIT,
  doneBy = OMIT,
} = {}) {
  return {
    kind: 'promise',
    recordId,
    ...(branchId === OMIT ? {} : { branchId }),
    promiseId,
    promiseKind,
    promisor,
    promisee,
    content,
    ...(terms === OMIT ? {} : { terms }),
    status,
    ...(note === OMIT ? {} : { note }),
    ...(doneBy === OMIT ? {} : { doneBy }),
    basis: eventBasis,
    ...(previousRecordId === OMIT ? {} : { previousRecordId }),
  };
}

function makeInput(overrides = {}) {
  return {
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters: [makeChapter('H1', REV_A, H1_TEXT)],
    branchId: 'S1',
    holdingId: 'O1',
    records: [],
    ...overrides,
  };
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/** 冻结输入并核对未被改写；用于正常形状的调用。 */
function run(input) {
  const snapshot = structuredClone(input);
  deepFreeze(input);
  const result = traceHoldingTrail(input);
  assert.deepEqual(input, snapshot, 'traceHoldingTrail 不得修改输入');
  return result;
}

function assertFailure(result, code) {
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS);
  assert.deepEqual(result, { ok: false, code });
}

function assertSuccessShape(result) {
  assert.deepEqual(Object.keys(result).sort(), SUCCESS_KEYS);
  assert.equal(result.ok, true);
  assert.equal(['located', 'pending', 'unknown'].includes(result.state), true, `未知 state：${result.state}`);
  assert.equal(Array.isArray(result.steps), true);
  assert.equal(result.holderAt === null || Number.isInteger(result.holderAt), true);
  if (result.state !== 'located') assert.equal(result.holderAt, null, '非 located 的 holderAt 必须为 null');
  if (result.state === 'unknown') assert.deepEqual(result.steps, [], 'unknown 不带 steps');
  for (const step of result.steps) {
    assert.deepEqual(Object.keys(step).sort(), STEP_KEYS);
    assert.equal(Number.isInteger(step.index) && step.index >= 0, true);
    assert.equal(CHECK_VALUES.includes(step.check), true, `未知 check：${step.check}`);
    if (step.point === null) continue;
    assert.equal(step.check, 'unique', '只有 unique 才给 point');
    assert.deepEqual(Object.keys(step.point).sort(), POINT_KEYS);
    assert.equal(Number.isInteger(step.point.offset) && step.point.offset >= 0, true);
    assert.equal(Number.isInteger(step.point.line) && step.point.line >= 1, true);
  }
}

function assertNoEcho(result, tokens) {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `结果不应包含 ${JSON.stringify(token)}`);
  }
}

/* ------------------------------------------------------------------ */
/* D01 逆序与倒置章序：链序只来自 previousRecordId                     */
/* ------------------------------------------------------------------ */

test('D01 逆序记录与倒置章序：按 previousRecordId 从根到末重建链，逐项定位并取最后明确持有人', () => {
  const chapters = [
    makeChapter('H2', REV_B, 'AA\nQ2'), // Q2 -> offset 3, line 2
    makeChapter('H1', REV_A, H1_TEXT), // Q1 (0,1)、Q3 (6,3)
  ];
  const r1 = makeHoldingEvent({
    recordId: 'R1',
    changes: { state: 'X1', holder: 'P1' },
    eventBasis: makeBasis('H1', REV_A, 'Q1'),
  });
  const r2 = makeHoldingEvent({
    recordId: 'R2',
    previousRecordId: 'R1',
    changes: { state: 'X2' },
    eventBasis: makeBasis('H2', REV_B, 'Q2'),
  });
  const r3 = makeHoldingEvent({
    recordId: 'R3',
    previousRecordId: 'R2',
    changes: { state: 'X3', holder: 'P2' },
    eventBasis: makeBasis('H1', REV_A, 'Q3'),
  });

  const result = run(makeInput({ chapters, records: [r3, r1, r2] })); // R3 idx0、R1 idx1、R2 idx2
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    state: 'located',
    steps: [
      { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 2, check: 'unique', point: { offset: 3, line: 2 } },
      { index: 0, check: 'unique', point: { offset: 6, line: 3 } },
    ],
    holderAt: 0,
  });
  assert.deepEqual(result.steps.map(step => step.index), [1, 2, 0], '链序不按数组下标排序');
  assert.equal(result.holderAt, 0, '最后明确 holder 的是末事件（原索引 0）');
});

/* ------------------------------------------------------------------ */
/* D02 严格筛选目标：缺 ID 旧行、同名件、别支、promise 均不可借用     */
/* ------------------------------------------------------------------ */

test('D02 严格按显式 branchId+holdingId 筛选：缺 ID 旧行、同名件、别支、promise 都不借用，未找到返回 unknown', () => {
  const legacy = makeHoldingEvent({ recordId: 'R1', holdingId: OMIT, changes: { state: 'X1', holder: 'P9' } });
  const sameNameOtherId = makeHoldingEvent({ recordId: 'R2', holdingId: 'O2', changes: { state: 'X2', holder: 'P8' } });
  const otherBranch = makeHoldingEvent({ recordId: 'R3', branchId: 'S2', holdingId: 'O1', changes: { state: 'X3', holder: 'P7' } });
  const noBranch = makeHoldingEvent({ recordId: 'R4', branchId: OMIT, holdingId: 'O1', changes: { state: 'X4', holder: 'P6' } });
  const promise = makePromiseEvent({ recordId: 'R5', promiseId: 'O1', eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const records = [legacy, sameNameOtherId, otherBranch, noBranch, promise]; // 下标依次 0..4

  const missing = run(makeInput({ records }));
  assertSuccessShape(missing);
  assert.deepEqual(missing, { ok: true, state: 'unknown', steps: [], holderAt: null });

  const o2 = run(makeInput({ records, holdingId: 'O2' }));
  assertSuccessShape(o2);
  assert.deepEqual(o2, {
    ok: true,
    state: 'located',
    steps: [{ index: 1, check: 'unique', point: { offset: 0, line: 1 } }],
    holderAt: 1,
  });

  const s2 = run(makeInput({ records, branchId: 'S2', holdingId: 'O1' }));
  assertSuccessShape(s2);
  assert.deepEqual(s2, {
    ok: true,
    state: 'located',
    steps: [{ index: 2, check: 'unique', point: { offset: 0, line: 1 } }],
    holderAt: 2,
  });
});

/* ------------------------------------------------------------------ */
/* D03 同一支线同名两件：只按显式 holdingId 取件                        */
/* ------------------------------------------------------------------ */

test('D03 同一支线同名两件物件：只按显式 holdingId 取件，两个同名件各自成链、互不串链', () => {
  const chapters = [makeChapter('H1', REV_A, H1_TEXT)];
  const a1 = makeHoldingEvent({
    recordId: 'R1', holdingId: 'O1', subject: 'T1',
    changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
  });
  const a2 = makeHoldingEvent({
    recordId: 'R2', holdingId: 'O1', subject: 'T1', previousRecordId: 'R1',
    changes: { state: 'X2', holder: 'P2' }, eventBasis: makeBasis('H1', REV_A, 'Q2'),
  });
  const b1 = makeHoldingEvent({
    recordId: 'S1', holdingId: 'O2', subject: 'T1',
    changes: { state: 'X1', holder: 'P3' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
  });
  const b2 = makeHoldingEvent({
    recordId: 'S2', holdingId: 'O2', subject: 'T1', previousRecordId: 'S1',
    changes: { state: 'X2', holder: 'P4' }, eventBasis: makeBasis('H1', REV_A, 'Q2'),
  });
  const records = [a2, b1, a1, b2]; // a2 idx0、b1 idx1、a1 idx2、b2 idx3

  const o1 = run(makeInput({ chapters, holdingId: 'O1', records }));
  assertSuccessShape(o1);
  assert.deepEqual(o1, {
    ok: true,
    state: 'located',
    steps: [
      { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
    ],
    holderAt: 0,
  });

  const o2 = run(makeInput({ chapters, holdingId: 'O2', records }));
  assertSuccessShape(o2);
  assert.deepEqual(o2, {
    ok: true,
    state: 'located',
    steps: [
      { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 3, check: 'unique', point: { offset: 3, line: 2 } },
    ],
    holderAt: 3,
  });
});

/* ------------------------------------------------------------------ */
/* D04 只有所有权，没有 changes.holder：不能代填持有人                 */
/* ------------------------------------------------------------------ */

test('D04 只有归属、状态、可用性、条件与正文提及，没有 changes.holder：located 但 holderAt 为 null', () => {
  const chapters = [makeChapter('H1', REV_A, 'P1递出T1。\nQ2\nP3看见T1。')];
  const r1 = makeHoldingEvent({
    recordId: 'R1',
    changes: { state: 'X1', owner: 'P1', usable: 'yes', condition: 'C1' },
    eventBasis: makeBasis('H1', REV_A, 'P1递出T1。'), // offset 0、line 1
  });
  const r2 = makeHoldingEvent({
    recordId: 'R2',
    previousRecordId: 'R1',
    changes: { state: 'X2', owner: 'P2' },
    eventBasis: makeBasis('H1', REV_A, 'P3看见T1。'), // offset 11、line 3
  });
  const promise = makePromiseEvent({
    recordId: 'PR1', promiseId: 'PR1', promisor: 'P1', promisee: 'P2', content: 'T1交付',
    eventBasis: makeBasis('H1', REV_A, 'Q2'),
  });

  const result = run(makeInput({ chapters, records: [r2, promise, r1] })); // R2 idx0、PR1 idx1、R1 idx2
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    state: 'located',
    steps: [
      { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 0, check: 'unique', point: { offset: 11, line: 3 } },
    ],
    holderAt: null,
  }, 'owner/state/可用性/条件/递出/看见/许诺都不能代填持有人');
  assertNoEcho(result, ['P1', 'P2', 'P3', 'T1', '递出', '看见', 'Q2', 'X1', 'X2', 'C1', 'PR1']);
});

/* ------------------------------------------------------------------ */
/* D05 中间断证、后面仍有字：pending 保留逐项结果                      */
/* ------------------------------------------------------------------ */

test('D05 中间断证、后面仍有字：逐项保留 unique 位置，但整体 pending 且 holderAt 为 null', () => {
  const chapters = [makeChapter('H1', REV_A, H1_TEXT)];
  const build = middleBasis => {
    const r1 = makeHoldingEvent({
      recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
    });
    const r2 = makeHoldingEvent({
      recordId: 'R2', previousRecordId: 'R1', changes: { state: 'X2', holder: 'P2' }, eventBasis: middleBasis,
    });
    const r3 = makeHoldingEvent({
      recordId: 'R3', previousRecordId: 'R2', changes: { state: 'X3', holder: 'P3' }, eventBasis: makeBasis('H1', REV_A, 'Q3'),
    });
    return [r2, r3, r1]; // R2 idx0、R3 idx1、R1 idx2
  };

  for (const [label, middleBasis, expectedCheck] of [
    ['missing', makeBasis('H1', REV_A, 'Q9'), 'missing'],
    ['unavailable', makeBasis('H9', REV_A, 'Q2'), 'unavailable'],
    ['stale', makeBasis('H1', REV_B, 'Q2'), 'stale'],
  ]) {
    const result = run(makeInput({ chapters, records: build(middleBasis) }));
    assertSuccessShape(result);
    assert.deepEqual(result, {
      ok: true,
      state: 'pending',
      steps: [
        { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 0, check: expectedCheck, point: null },
        { index: 1, check: 'unique', point: { offset: 6, line: 3 } },
      ],
      holderAt: null,
    }, label);
  }
});

/* ------------------------------------------------------------------ */
/* D06 环、自环与不可达的孤立环                                        */
/* ------------------------------------------------------------------ */

test('D06 环与孤立环：自环、双节点环、根加不可达环都判 chain，不输出半截链', () => {
  const chapters = [makeChapter('H1', REV_A, H1_TEXT)];
  const twoNodeCycle = [
    makeHoldingEvent({ recordId: 'R1', previousRecordId: 'R2', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'R2', previousRecordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
  ];
  const selfLoop = [
    makeHoldingEvent({ recordId: 'R1', previousRecordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
  ];
  const rootPlusDisconnectedCycle = [
    makeHoldingEvent({ recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'R2', previousRecordId: 'R3', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
    makeHoldingEvent({ recordId: 'R3', previousRecordId: 'R2', eventBasis: makeBasis('H1', REV_A, 'Q3') }),
  ];

  for (const [label, records] of [
    ['two-node-cycle', twoNodeCycle],
    ['self-loop', selfLoop],
    ['root-plus-unreachable-cycle', rootPlusDisconnectedCycle],
  ]) {
    const result = run(makeInput({ chapters, records }));
    assertFailure(result, 'chain');
    assert.equal('steps' in result, false, label);
    assert.equal('state' in result, false, label);
  }
});

/* ------------------------------------------------------------------ */
/* D07 分叉：同一前驱被两个目标事件指向                                */
/* ------------------------------------------------------------------ */

test('D07 分叉：两个目标事件指向同一前驱判 chain，不选其中一支输出', () => {
  const chapters = [makeChapter('H1', REV_A, H1_TEXT)];
  const r1 = makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const r2 = makeHoldingEvent({ recordId: 'R2', previousRecordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q2') });
  const r3 = makeHoldingEvent({ recordId: 'R3', previousRecordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q3') });

  assertFailure(run(makeInput({ chapters, records: [r1, r2, r3] })), 'chain');

  // 非根处也会分叉：R1→R2 之后，R3 与 R4 都指向 R2。
  const r4 = makeHoldingEvent({ recordId: 'R4', previousRecordId: 'R2', eventBasis: makeBasis('H1', REV_A, 'Q3') });
  assertFailure(run(makeInput({ chapters, records: [r1, r2, r3, r4] })), 'chain');
});

/* ------------------------------------------------------------------ */
/* D08 断链与跨对象引用                                                */
/* ------------------------------------------------------------------ */

test('D08 断链与跨对象引用：前驱不在、指向 promise、别件、别支、缺 ID 旧行都判 chain', () => {
  const chapters = [makeChapter('H1', REV_A, 'Q1\nQ2')];
  const targetRoot = (recordId = 'R1') => makeHoldingEvent({ recordId, eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const targetChild = (previousRecordId, recordId = 'R2') => makeHoldingEvent({
    recordId, previousRecordId, eventBasis: makeBasis('H1', REV_A, 'Q2'),
  });

  const promise = makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const otherHolding = makeHoldingEvent({ recordId: 'OH1', holdingId: 'O2', eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const otherBranch = makeHoldingEvent({ recordId: 'OB1', branchId: 'S2', holdingId: 'O1', eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const legacyNoHoldingId = makeHoldingEvent({ recordId: 'L1', holdingId: OMIT, eventBasis: makeBasis('H1', REV_A, 'Q1') });
  const legacyNoBranchId = makeHoldingEvent({ recordId: 'L2', branchId: OMIT, holdingId: 'O1', eventBasis: makeBasis('H1', REV_A, 'Q1') });

  const cases = [
    ['prev-not-found', [targetRoot(), targetChild('R9')]],
    ['prev-to-promise', [targetRoot(), targetChild('PR1'), promise]],
    ['prev-to-other-holding', [targetRoot(), targetChild('OH1'), otherHolding]],
    ['prev-to-other-branch-same-holdingId', [targetRoot(), targetChild('OB1'), otherBranch]],
    ['prev-to-legacy-missing-holdingId', [targetRoot(), targetChild('L1'), legacyNoHoldingId]],
    ['prev-to-legacy-missing-branchId', [targetRoot(), targetChild('L2'), legacyNoBranchId]],
    ['single-target-with-broken-prev', [targetChild('R9', 'R1')]],
    ['single-target-with-cross-object-prev', [targetChild('PR1', 'R1'), promise]],
  ];

  for (const [label, records] of cases) {
    const result = run(makeInput({ chapters, records }));
    assertFailure(result, 'chain');
    assert.equal('steps' in result, false, label);
    assert.equal('state' in result, false, label);
  }
});

/* ------------------------------------------------------------------ */
/* D09 重号：目标事件 ID 在全体 records 内唯一；非目标重号不牵连       */
/* ------------------------------------------------------------------ */

test('D09 重号：目标 recordId 在全体记录中必须唯一；仅非目标之间重号不牵连目标', () => {
  const chapters = [makeChapter('H1', REV_A, 'Q1\nQ2')];

  // 两个目标事件重号
  const duplicateTargetIds = [
    makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'R1', previousRecordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
  ];
  assertFailure(run(makeInput({ chapters, records: duplicateTargetIds })), 'chain');

  // 目标事件与 promise 重号
  const targetCollidesWithPromise = [
    makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makePromiseEvent({ recordId: 'R1', promiseId: 'PR1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
  ];
  assertFailure(run(makeInput({ chapters, records: targetCollidesWithPromise })), 'chain');

  // 目标事件与另一件 holding 重号
  const targetCollidesWithOtherHolding = [
    makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'R1', holdingId: 'O2', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
  ];
  assertFailure(run(makeInput({ chapters, records: targetCollidesWithOtherHolding })), 'chain');

  // 非目标之间重号（promise 之间、别件 holding 之间）不牵连目标
  const target = [
    makeHoldingEvent({
      recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
    }),
    makeHoldingEvent({
      recordId: 'R2', previousRecordId: 'R1', changes: { state: 'X2', holder: 'P2' }, eventBasis: makeBasis('H1', REV_A, 'Q2'),
    }),
  ];
  const duplicatePromises = [
    makePromiseEvent({ recordId: 'D1', promiseId: 'DP1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makePromiseEvent({ recordId: 'D1', promiseId: 'DP2', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
  ];
  const duplicateOtherHoldings = [
    makeHoldingEvent({ recordId: 'D2', holdingId: 'O2', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'D2', holdingId: 'O2', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
  ];

  const ok = run(makeInput({
    chapters,
    records: [
      target[0], // idx0
      duplicatePromises[0], // idx1
      target[1], // idx2
      duplicatePromises[1], // idx3
      duplicateOtherHoldings[0], // idx4
      duplicateOtherHoldings[1], // idx5
    ],
  }));
  assertSuccessShape(ok);
  assert.deepEqual(ok, {
    ok: true,
    state: 'located',
    steps: [
      { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 2, check: 'unique', point: { offset: 3, line: 2 } },
    ],
    holderAt: 2,
  });
});

/* ------------------------------------------------------------------ */
/* D10 根不唯一：同一目标出现两条无前驱链                              */
/* ------------------------------------------------------------------ */

test('D10 根不唯一：同一目标出现两个根或两条互不相接的链都判 chain', () => {
  const chapters = [makeChapter('H1', REV_A, 'Q1\nQ2')];
  const twoRoots = [
    makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'R2', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
  ];
  assertFailure(run(makeInput({ chapters, records: twoRoots })), 'chain');

  const twoComponents = [
    makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
    makeHoldingEvent({ recordId: 'R2', eventBasis: makeBasis('H1', REV_A, 'Q2') }),
    makeHoldingEvent({ recordId: 'R3', previousRecordId: 'R2', eventBasis: makeBasis('H1', REV_A, 'Q1') }),
  ];
  assertFailure(run(makeInput({ chapters, records: twoComponents })), 'chain');
});

/* ------------------------------------------------------------------ */
/* D11 同句换版与缺章：stale / unavailable 不借别章别修订              */
/* ------------------------------------------------------------------ */

test('D11 同句换版与缺章：同文不同修订判 stale，章缺失判 unavailable，不借别章别修订补正', () => {
  const chapters = [
    makeChapter('H1', REV_A, H1_TEXT),
    makeChapter('H2', REV_B, H1_TEXT), // 同文，不同修订
  ];
  const r1 = makeHoldingEvent({
    recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q2'),
  });
  const r2 = makeHoldingEvent({
    recordId: 'R2', previousRecordId: 'R1', changes: { state: 'X2', holder: 'P2' }, eventBasis: makeBasis('H1', REV_B, 'Q2'),
  });
  const r3 = makeHoldingEvent({
    recordId: 'R3', previousRecordId: 'R2', changes: { state: 'X3', holder: 'P3' }, eventBasis: makeBasis('H9', REV_A, 'Q2'),
  });
  const r4 = makeHoldingEvent({
    recordId: 'R4', previousRecordId: 'R3', changes: { state: 'X4', holder: 'P4' }, eventBasis: makeBasis('H2', REV_B, 'Q2'),
  });
  // 数组 [r4 idx0, r2 idx1, r1 idx2, r3 idx3]；链序 r1(2)→r2(1)→r3(3)→r4(0)
  const result = run(makeInput({ chapters, records: [r4, r2, r1, r3] }));
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    state: 'pending',
    steps: [
      { index: 2, check: 'unique', point: { offset: 3, line: 2 } },
      { index: 1, check: 'stale', point: null },
      { index: 3, check: 'unavailable', point: null },
      { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
    ],
    holderAt: null,
  });

  // H2 缺席时，basis 指向 H2 不能按同文借用 H1；反向已由上一步 r2 核过。
  const noH2 = run(makeInput({
    chapters: [makeChapter('H1', REV_A, H1_TEXT)],
    records: [makeHoldingEvent({ recordId: 'R1', eventBasis: makeBasis('H2', REV_B, 'Q2') })],
  }));
  assertSuccessShape(noH2);
  assert.deepEqual(noH2, {
    ok: true,
    state: 'pending',
    steps: [{ index: 0, check: 'unavailable', point: null }],
    holderAt: null,
  });
});

/* ------------------------------------------------------------------ */
/* D12 持有人未变但状态改变：holderAt 取最后一条明确 holder            */
/* ------------------------------------------------------------------ */

test('D12 持有人未变但状态改变：holderAt 仍指最后一条明确 changes.holder 的事件，owner/state/usable/condition 不代填也不重置', () => {
  const chapters = [makeChapter('H1', REV_A, H1_TEXT)];
  const makeChain = changesList => {
    const records = [];
    let previousRecordId = OMIT;
    changesList.forEach((changes, index) => {
      records.push(makeHoldingEvent({
        recordId: `R${index + 1}`,
        ...(previousRecordId === OMIT ? {} : { previousRecordId }),
        changes,
        eventBasis: makeBasis('H1', REV_A, ['Q1', 'Q2', 'Q3'][index]),
      }));
      previousRecordId = `R${index + 1}`;
    });
    return records;
  };

  // (a) 先给持有人，后续只改状态/归属/可用性/条件：holderAt 仍指向第一条
  const stateOnly = run(makeInput({
    chapters,
    records: makeChain([
      { state: 'X1', holder: 'P1' },
      { state: 'X2' },
      { state: 'X3', owner: 'P3', usable: 'no', condition: 'C3' },
    ]),
  }));
  assertSuccessShape(stateOnly);
  assert.deepEqual(stateOnly, {
    ok: true,
    state: 'located',
    steps: [
      { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 1, check: 'unique', point: { offset: 3, line: 2 } },
      { index: 2, check: 'unique', point: { offset: 6, line: 3 } },
    ],
    holderAt: 0,
  });

  // (b) 末事件明确重述同一持有人：仍算明确给出，holderAt 指向末事件
  const restated = run(makeInput({
    chapters,
    records: makeChain([
      { state: 'X1', holder: 'P1' },
      { state: 'X2', holder: 'P1' },
      { state: 'X3' },
    ]),
  }));
  assert.equal(restated.state, 'located');
  assert.equal(restated.holderAt, 1);

  // (c) 中间明确给出持有人，前后都只改状态：取中间那条
  const middle = run(makeInput({
    chapters,
    records: makeChain([
      { state: 'X1' },
      { state: 'X2', holder: 'P1' },
      { state: 'X3' },
    ]),
  }));
  assert.equal(middle.state, 'located');
  assert.equal(middle.holderAt, 1);

  // (d) 后一条明确改换持有人：取最后一条
  const changed = run(makeInput({
    chapters,
    records: makeChain([
      { state: 'X1', holder: 'P1' },
      { state: 'X2', holder: 'P2' },
      { state: 'X3' },
    ]),
  }));
  assert.equal(changed.state, 'located');
  assert.equal(changed.holderAt, 1);

  for (const result of [restated, middle, changed]) assertSuccessShape(result);
});

/* ------------------------------------------------------------------ */
/* D13 同版多次命中、重叠与 missing                                    */
/* ------------------------------------------------------------------ */

test('D13 同版多次命中与重叠：multiple 不给 point，missing 不给 point；仅全 unique 才 located', () => {
  const chapters = [makeChapter('H1', REV_A, 'Q1\nQ1\nQ3')]; // Q1 multiple；Q3 (6,3)
  const r1 = makeHoldingEvent({
    recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
  });
  const r2 = makeHoldingEvent({
    recordId: 'R2', previousRecordId: 'R1', changes: { state: 'X2', holder: 'P2' }, eventBasis: makeBasis('H1', REV_A, 'Q3'),
  });
  const r3 = makeHoldingEvent({
    recordId: 'R3', previousRecordId: 'R2', changes: { state: 'X3', holder: 'P3' }, eventBasis: makeBasis('H1', REV_A, 'Q9'),
  });

  const mixed = run(makeInput({ chapters, records: [r1, r2, r3] }));
  assertSuccessShape(mixed);
  assert.deepEqual(mixed, {
    ok: true,
    state: 'pending',
    steps: [
      { index: 0, check: 'multiple', point: null },
      { index: 1, check: 'unique', point: { offset: 6, line: 3 } },
      { index: 2, check: 'missing', point: null },
    ],
    holderAt: null,
  });

  // 重叠命中：AAAA 中 AA 有 0/1/2 三个起点，仍是 multiple，不取第一处。
  const overlap = run(makeInput({
    chapters: [makeChapter('H1', REV_A, 'AAAA')],
    records: [makeHoldingEvent({
      recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'AA'),
    })],
  }));
  assertSuccessShape(overlap);
  assert.deepEqual(overlap, {
    ok: true,
    state: 'pending',
    steps: [{ index: 0, check: 'multiple', point: null }],
    holderAt: null,
  });

  // 整句唯一：located，holderAt 指向该事件。
  const unique = run(makeInput({
    chapters: [makeChapter('H1', REV_A, 'AAAA')],
    records: [makeHoldingEvent({
      recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'AAAA'),
    })],
  }));
  assertSuccessShape(unique);
  assert.deepEqual(unique, {
    ok: true,
    state: 'located',
    steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
    holderAt: 0,
  });
});

/* ------------------------------------------------------------------ */
/* D14 CRLF 与 quote 口径：复用 locatePreviewBasis                     */
/* ------------------------------------------------------------------ */

test('D14 正文 CRLF 归一与位置口径：复用 locatePreviewBasis，偏移按 LF 正文计；quote 只 trim、不二次规范', () => {
  const chapters = [makeChapter('H1', REV_A, 'A\r\nQ2\r\nB')];
  const single = quote => run(makeInput({
    chapters,
    records: [makeHoldingEvent({
      recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, quote),
    })],
  }));

  const plain = single('Q2');
  assertSuccessShape(plain);
  assert.deepEqual(plain, {
    ok: true,
    state: 'located',
    steps: [{ index: 0, check: 'unique', point: { offset: 2, line: 2 } }],
    holderAt: 0,
  });
  assert.equal('A\r\nQ2\r\nB'.indexOf('Q2'), 3, '夹具前提：原始 CRLF 文本中 Q2 从 3 起');
  assert.equal(plain.steps[0].point.offset, 2, '偏移按规范化 LF 正文计，不是原始 CRLF 下标');

  // 引文只按既有口径 trim 首尾，不裁内部。
  assert.deepEqual(single('  Q2  '), plain, 'quote 首尾留白按既有口径 trim');

  // 正文已归一为 LF：LF 引文可以跨行命中，起点行按起始行计。
  assert.deepEqual(single('Q2\nB'), {
    ok: true,
    state: 'located',
    steps: [{ index: 0, check: 'unique', point: { offset: 2, line: 2 } }],
    holderAt: 0,
  });

  // quote 内部不二次规范：CRLF 引文不命中 LF 正文。
  assert.deepEqual(single('Q2\r\nB'), {
    ok: true,
    state: 'pending',
    steps: [{ index: 0, check: 'missing', point: null }],
    holderAt: null,
  }, 'quote 内部不二次规范，CRLF 引文不命中 LF 正文');
});

/* ------------------------------------------------------------------ */
/* D15 冻结输入、返回新对象、无缓存                                    */
/* ------------------------------------------------------------------ */

test('D15 冻结输入、不返回输入引用、无缓存：重复调用结果相同且互不污染，额外字段不被解读', () => {
  const input = makeInput({
    chapters: [makeChapter('H1', REV_A, 'Q1\nQ2')],
    records: [
      makeHoldingEvent({
        recordId: 'R2', previousRecordId: 'R1', changes: { state: 'X2', holder: 'P2' },
        eventBasis: makeBasis('H1', REV_A, 'Q2'),
      }),
      makeHoldingEvent({
        recordId: 'R1', changes: { state: 'X1', holder: 'P1' },
        eventBasis: makeBasis('H1', REV_A, 'Q1'),
      }),
      makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1' }),
    ],
    extra: { note: 'IGNORE', nested: ['IGNORE'] },
  });
  input.chapters[0].extra = 'IGNORE';
  input.records[0].createdAt = 'T-IGNORE';
  input.records[0].holderName = 'P-IGNORE';
  input.records[1].futureField = { kept: 'IGNORE' };

  const snapshot = structuredClone(input);
  deepFreeze(input);
  const first = traceHoldingTrail(input);
  assert.deepEqual(input, snapshot, '输入（含嵌套对象与数组）不得被修改');
  assertSuccessShape(first);
  assert.deepEqual(first, {
    ok: true,
    state: 'located',
    steps: [
      { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
    ],
    holderAt: 0,
  });
  assertNoEcho(first, ['IGNORE', 'T-IGNORE', 'P-IGNORE', 'PR1', 'R1', 'R2']);

  const second = traceHoldingTrail(input);
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
  assert.notEqual(second.steps, first.steps);
  assert.notEqual(second.steps[0], first.steps[0]);
  assert.notEqual(second.steps[0].point, first.steps[0].point);
  assert.notEqual(first.steps, input.records, '不得返回输入数组引用');

  // 修改第一次返回的结果，不得影响后续调用（无全局缓存，也不共享对象）。
  first.steps[0].point.offset = 999;
  first.steps[0].check = 'missing';
  first.steps.push({ index: 99, check: 'unique', point: { offset: 0, line: 1 } });
  first.state = 'pending';
  first.holderAt = 77;
  const third = traceHoldingTrail(input);
  assert.deepEqual(third, second, '返回结果被改动后，新调用必须重新计算');
});

/* ------------------------------------------------------------------ */
/* D16 无回显、白名单与唯一运行时导出                                  */
/* ------------------------------------------------------------------ */

test('D16 无回显与严格白名单：成功、失败、未知结果都不带输入内容或解析器文案，模块只导出一个运行时函数', () => {
  assert.deepEqual(Object.keys(holdingTrailModule), ['traceHoldingTrail'], '只允许一个运行时导出');

  const tokens = [
    'V-ECHO', 'S-ECHO', 'O-ECHO', 'T-ECHO', 'P-ECHO', 'O-OWN', 'ST-ECHO', 'CD-ECHO',
    'H-ECHO', 'R-ECHO', 'Q-ECHO', '前缀', '后缀', 'ECHO', 'sha256', 'records', '必须',
  ];
  const located = run(makeInput({
    versionId: 'V-ECHO',
    expectedVersionId: 'V-ECHO',
    chapters: [makeChapter('H-ECHO', REV_A, '前缀Q-ECHO后缀')],
    branchId: 'S-ECHO',
    holdingId: 'O-ECHO',
    records: [makeHoldingEvent({
      recordId: 'R-ECHO1',
      holdingId: 'O-ECHO',
      branchId: 'S-ECHO',
      subject: 'T-ECHO',
      changes: { state: 'ST-ECHO', owner: 'O-OWN', holder: 'P-ECHO', condition: 'CD-ECHO' },
      eventBasis: makeBasis('H-ECHO', REV_A, 'Q-ECHO'),
    })],
  }));
  assertSuccessShape(located);
  assert.deepEqual(located, {
    ok: true,
    state: 'located',
    steps: [{ index: 0, check: 'unique', point: { offset: 2, line: 1 } }],
    holderAt: 0,
  });
  assertNoEcho(located, tokens);

  // 结构非法：解析器可能静默放过的可选字段错误也要 invalid，且不回传解析器文案或字段内容。
  const invalid = run(makeInput({
    chapters: [makeChapter('H-ECHO', REV_A, '前缀Q-ECHO后缀')],
    branchId: 'S-ECHO',
    holdingId: 'O-ECHO',
    records: [
      {
        kind: 'holding',
        recordId: 'R-CANARY',
        holdingId: 'O-ECHO',
        branchId: 'S-ECHO',
        subject: 'T-CANARY',
        subjectKind: 'item',
        changes: { state: 'ST-CANARY', holder: 42 },
        basis: makeBasis('H-ECHO', REV_A, 'Q-ECHO'),
      },
      makeHoldingEvent({
        recordId: 'R-ECHO1', holdingId: 'O-ECHO', branchId: 'S-ECHO', subject: 'T-ECHO',
        eventBasis: makeBasis('H-ECHO', REV_A, 'Q-ECHO'),
      }),
    ],
  }));
  assertFailure(invalid, 'invalid');
  assertNoEcho(invalid, [...tokens, 'R-CANARY', 'T-CANARY', 'ST-CANARY', 'CANARY']);

  // 链失败只给 code，不回显链上任何物件/人物/编号。
  const chainBad = run(makeInput({
    chapters: [makeChapter('H-ECHO', REV_A, '前缀Q-ECHO后缀')],
    branchId: 'S-ECHO',
    holdingId: 'O-ECHO',
    records: [
      makeHoldingEvent({
        recordId: 'R-ECHO1', holdingId: 'O-ECHO', branchId: 'S-ECHO', subject: 'T-ECHO',
        eventBasis: makeBasis('H-ECHO', REV_A, 'Q-ECHO'),
      }),
      makeHoldingEvent({
        recordId: 'R-ECHO2', holdingId: 'O-ECHO', branchId: 'S-ECHO', subject: 'T-ECHO',
        previousRecordId: 'R-MISSING', eventBasis: makeBasis('H-ECHO', REV_A, 'Q-ECHO'),
      }),
    ],
  }));
  assertFailure(chainBad, 'chain');
  assertNoEcho(chainBad, [...tokens, 'R-MISSING', 'R-ECHO1', 'R-ECHO2']);

  // 版本失败只给 code；未知目标只有固定形状。
  const versionBad = traceHoldingTrail({ versionId: 'V-ECHO', expectedVersionId: 'V-OTHER' });
  assertFailure(versionBad, 'version');
  assertNoEcho(versionBad, ['V-ECHO', 'V-OTHER', 'ECHO']);

  const unknown = run(makeInput({ chapters: [], branchId: 'S-ECHO', holdingId: 'O-ECHO', records: [] }));
  assertSuccessShape(unknown);
  assert.deepEqual(unknown, { ok: true, state: 'unknown', steps: [], holderAt: null });
  assertNoEcho(unknown, tokens);
});

/* ------------------------------------------------------------------ */
/* D17 版本门禁、普通对象根与基础字段                                  */
/* ------------------------------------------------------------------ */

test('D17 版本门禁与输入根：逐字相同才继续；不同版本返回 version；缺键、空白、非字符串与非普通对象根一律 invalid', () => {
  const base = makeInput({ records: [] });

  // 版本不同：门禁先于材料校验，即使其余字段缺失也返回 version。
  assertFailure(run({ versionId: 'V2', expectedVersionId: 'V1' }), 'version');
  assertFailure(run({ ...base, versionId: 'V2' }), 'version');

  // 不 trim：首尾空白是坏键；合法键之间才比较大小写。
  assertFailure(run({ ...base, versionId: 'V1 ' }), 'invalid');
  assertFailure(run({ ...base, versionId: 'v1' }), 'version');

  // 缺键、空白、非字符串：invalid。
  for (const [label, patch] of [
    ['missing versionId', { versionId: undefined }],
    ['missing expectedVersionId', { expectedVersionId: undefined }],
    ['empty both', { versionId: '', expectedVersionId: '' }],
    ['blank both', { versionId: '  ', expectedVersionId: '  ' }],
    ['null versionId', { versionId: null }],
    ['number version', { versionId: 1, expectedVersionId: 1 }],
    ['object version', { versionId: {}, expectedVersionId: {} }],
    ['String object version', { versionId: new String('V1'), expectedVersionId: 'V1' }],
    ['blank expectedVersionId', { expectedVersionId: '\t\n' }],
  ]) {
    assertFailure(traceHoldingTrail({ ...base, ...patch }), 'invalid');
  }

  // 根必须是普通对象；数组、原始值、函数、Date、类实例都不算。
  for (const [label, value] of [
    ['undefined', undefined],
    ['null', null],
    ['array', []],
    ['string', 'V1'],
    ['number', 1],
    ['boolean', true],
    ['function', () => base],
    ['Date', new Date()],
    ['class instance', new (class Input { constructor() { Object.assign(this, base); } })()],
  ]) {
    const result = traceHoldingTrail(value);
    assertFailure(result, 'invalid');
    assert.equal(result.ok, false, label);
  }

  // 缺失或错误的基础字段。
  for (const [label, patch] of [
    ['missing chapters', { chapters: undefined }],
    ['missing branchId', { branchId: undefined }],
    ['missing holdingId', { holdingId: undefined }],
    ['missing records', { records: undefined }],
    ['blank branchId', { branchId: '  ' }],
    ['blank holdingId', { holdingId: ' ' }],
    ['padded branchId', { branchId: ' S1' }],
    ['padded holdingId', { holdingId: 'O1 ' }],
    ['null branchId', { branchId: null }],
    ['control holdingId', { holdingId: 'O1\u0000' }],
  ]) {
    assertFailure(traceHoldingTrail({ ...base, ...patch }), 'invalid');
  }
});

/* ------------------------------------------------------------------ */
/* D18 chapters 结构、唯一性与上限                                     */
/* ------------------------------------------------------------------ */

test('D18 chapters 结构、唯一性与上限：坏修订、重复 chapterId、稀疏数组与超 256 章都 invalid；256 章可接受', () => {
  const base = { versionId: 'V1', expectedVersionId: 'V1', branchId: 'S1', holdingId: 'O1', records: [] };
  const good = makeChapter('H1', REV_A, 'Q1');

  const badChapters = [
    ['missing chapters', undefined],
    ['null chapters', null],
    ['non-array chapters', {}],
    ['sparse chapters', (() => { const list = []; list[1] = good; return list; })()],
    ['chapter not object', ['H1']],
    ['chapter null', [null]],
    ['missing chapterId', [{ revisionId: REV_A, text: 'Q1' }]],
    ['empty chapterId', [makeChapter('', REV_A, 'Q1')]],
    ['padded chapterId', [makeChapter(' H1', REV_A, 'Q1')]],
    ['control chapterId', [makeChapter('H1\u0000', REV_A, 'Q1')]],
    ['short revision', [makeChapter('H1', `sha256:${'a'.repeat(63)}`, 'Q1')]],
    ['uppercase hex', [makeChapter('H1', `sha256:${'A'.repeat(64)}`, 'Q1')]],
    ['wrong prefix', [makeChapter('H1', `sha1:${'a'.repeat(64)}`, 'Q1')]],
    ['revision trailing newline', [makeChapter('H1', `${REV_A}\n`, 'Q1')]],
    ['revision non-string', [makeChapter('H1', null, 'Q1')]],
    ['text non-string', [makeChapter('H1', REV_A, null)]],
    ['duplicate chapterId', [makeChapter('H1', REV_A, 'Q1'), makeChapter('H1', REV_B, 'Q2')]],
  ];
  for (const [label, chapters] of badChapters) {
    assertFailure(traceHoldingTrail({ ...base, chapters }), 'invalid');
  }

  // 256 章可接受（记录为空，目标未找到 → unknown）；257 章超限 invalid。
  const maxChapters = Array.from({ length: 256 }, (_, index) => makeChapter(`H${index + 1}`, REV_A, ''));
  assert.deepEqual(
    traceHoldingTrail({ ...base, chapters: maxChapters }),
    { ok: true, state: 'unknown', steps: [], holderAt: null },
  );
  assertFailure(traceHoldingTrail({ ...base, chapters: [...maxChapters, makeChapter('H257', REV_A, '')] }), 'invalid');

  // 章上的未规定额外字段不解读、不复制，也不影响结果。
  assert.deepEqual(
    traceHoldingTrail({ ...base, chapters: [{ ...good, note: 'IGNORE', order: 7 }] }),
    { ok: true, state: 'unknown', steps: [], holderAt: null },
  );
});

/* ------------------------------------------------------------------ */
/* D19 records 结构、严格标识与上限                                    */
/* ------------------------------------------------------------------ */

test('D19 records 结构、标识与上限：解析器静默放过的可选字段错误、隐式裁边、坏记录与超 4096 条都 invalid；4096 条可接受', () => {
  const chapters = [makeChapter('H1', REV_A, 'Q1\nQ2')];
  const target = makeHoldingEvent({
    recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
  });
  const baseInput = records => makeInput({ chapters, records });

  const badRecords = [
    ['missing records', undefined],
    ['null records', null],
    ['non-array records', {}],
    ['sparse records', (() => { const list = [target]; list[2] = makeHoldingEvent({ recordId: 'R3' }); return list; })()],
    ['null element', [null]],
    ['array element', [[]]],
    ['string element', ['R1']],
    ['number element', [1]],
    ['bad kind', [{ ...target, kind: 'note' }]],
    ['missing recordId', (() => { const record = { ...target }; delete record.recordId; return [record]; })()],
    ['missing subject', (() => { const record = { ...target }; delete record.subject; return [record]; })()],
    ['bad subjectKind', [{ ...target, subjectKind: 'thing' }]],
    ['missing changes', (() => { const record = { ...target }; delete record.changes; return [record]; })()],
    ['missing state', [{ ...target, changes: { holder: 'P1' } }]],
    ['missing basis', (() => { const record = { ...target }; delete record.basis; return [record]; })()],
    ['bad basis revision', [{ ...target, basis: makeBasis('H1', 'bad', 'Q1') }]],
    ['blank basis quote', [{ ...target, basis: makeBasis('H1', REV_A, '  ') }]],
    ['bad holdingId type', [{ ...target, holdingId: 42 }]],
    ['blank holdingId', [{ ...target, holdingId: '  ' }]],
    ['bad branchId type', [{ ...target, branchId: 42 }]],
    ['bad previousRecordId blank', [{ ...target, previousRecordId: '  ' }]],
    ['bad previousRecordId type', [{ ...target, previousRecordId: 42 }]],
    ['bad holder type', [{ ...target, changes: { state: 'X1', holder: 42 } }]],
    ['blank holder', [{ ...target, changes: { state: 'X1', holder: '  ' } }]],
    ['padded holder', [{ ...target, changes: { state: 'X1', holder: ' P1 ' } }]],
    ['bad owner type', [{ ...target, changes: { state: 'X1', owner: 42 } }]],
    ['blank condition', [{ ...target, changes: { state: 'X1', condition: ' ' } }]],
    ['bad usable', [{ ...target, changes: { state: 'X1', usable: 'maybe' } }]],
    ['padded recordId', [{ ...target, recordId: ' R1 ' }]],
    ['padded holdingId', [{ ...target, holdingId: 'O1 ' }]],
    ['padded branchId', [{ ...target, branchId: 'S1 ' }]],
    ['padded previousRecordId', [{ ...target, recordId: 'R2', previousRecordId: 'R1 ' }]],
    ['padded basis chapterId', [{ ...target, basis: makeBasis(' H1', REV_A, 'Q1') }]],
    ['padded subject', [{ ...target, subject: 'T1 ' }]],
    ['control subject', [{ ...target, subject: 'T1\u0001' }]],
    ['bad promise branchId', [makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', branchId: 42 })]],
    ['bad promise previousRecordId', [makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', previousRecordId: 42 })]],
    ['bad promise terms', [makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', terms: 42 })]],
    ['blank promise note', [makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', note: '  ' })]],
    ['bad promise doneBy', [makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', doneBy: 42 })]],
    ['padded promiseId', [makePromiseEvent({ recordId: 'PR1', promiseId: ' PR1 ' })]],
    ['padded promisor', [makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', promisor: ' P1' })]],
  ];
  for (const [label, records] of badRecords) {
    assertFailure(traceHoldingTrail(baseInput(records)), 'invalid');
  }

  // 合法目标与带坏可选字段的非目标 promise 同批：坏记录仍整份 invalid，不因目标合法而放行。
  assertFailure(traceHoldingTrail(baseInput([
    target,
    makePromiseEvent({ recordId: 'PR1', promiseId: 'PR1', terms: 42 }),
  ])), 'invalid');

  // 4096 条非目标记录可接受；4097 条超限 invalid。
  const nonTarget = index => makePromiseEvent({ recordId: `PR${index}`, promiseId: `PR${index}` });
  const many = Array.from({ length: 4096 }, (_, index) => nonTarget(index));
  assert.deepEqual(
    traceHoldingTrail(baseInput(many)),
    { ok: true, state: 'unknown', steps: [], holderAt: null },
  );
  assertFailure(traceHoldingTrail(baseInput([...many, nonTarget(4096)])), 'invalid');

  // 记录上的未规定额外字段不解读、不复制，也不影响链与结果。
  const extraRecord = makeHoldingEvent({
    recordId: 'R1', changes: { state: 'X1', holder: 'P1' }, eventBasis: makeBasis('H1', REV_A, 'Q1'),
  });
  extraRecord.createdAt = 'T-IGNORE';
  extraRecord.holderName = 'P-IGNORE';
  const withExtra = traceHoldingTrail(baseInput([extraRecord]));
  assert.deepEqual(withExtra, {
    ok: true,
    state: 'located',
    steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
    holderAt: 0,
  });
  assertNoEcho(withExtra, ['IGNORE', 'T-IGNORE', 'P-IGNORE']);
});

/* ------------------------------------------------------------------ */
/* D20 异常安全与 __proto__ 等普通标识                                 */
/* ------------------------------------------------------------------ */

test('D20 异常安全与普通标识：抛错 getter/撤销代理不抛原生异常；__proto__ 等按普通标识处理且不污染原型', () => {
  const prototypeKeysBefore = Object.getOwnPropertyNames(Object.prototype).sort();

  const chapters = [makeChapter('__proto__', REV_A, 'Q1\nQ2')];
  const r1 = makeHoldingEvent({
    recordId: '__proto__',
    holdingId: '__proto__',
    branchId: 'constructor',
    changes: { state: 'X1', holder: 'P1' },
    eventBasis: makeBasis('__proto__', REV_A, 'Q1'),
  });
  const r2 = makeHoldingEvent({
    recordId: 'constructor',
    holdingId: '__proto__',
    branchId: 'constructor',
    previousRecordId: '__proto__',
    changes: { state: 'X2', holder: 'P2' },
    eventBasis: makeBasis('__proto__', REV_A, 'Q2'),
  });
  const result = run({
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters,
    branchId: 'constructor',
    holdingId: '__proto__',
    records: [r2, r1], // R2 idx0、R1 idx1
  });
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    state: 'located',
    steps: [
      { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
    ],
    holderAt: 0,
  });
  assert.equal(({}).holderAt, undefined, '不得把结果写到普通对象原型上');
  assert.equal(({}).constructor, Object, '普通对象的 constructor 不应被编号污染');
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), prototypeKeysBefore);

  // 抛错 getter：不抛原生异常，按 invalid 处理。
  const throwingRoot = {};
  Object.defineProperty(throwingRoot, 'versionId', {
    enumerable: true,
    get() { throw new Error('CANARY_GET'); },
  });
  assertFailure(traceHoldingTrail(throwingRoot), 'invalid');

  const throwingChapters = {
    versionId: 'V1',
    expectedVersionId: 'V1',
    branchId: 'S1',
    holdingId: 'O1',
    records: [],
    get chapters() { throw new Error('CANARY_CHAPTERS'); },
  };
  assertFailure(traceHoldingTrail(throwingChapters), 'invalid');

  const throwingRecord = { ...makeHoldingEvent({ recordId: 'R1' }) };
  Object.defineProperty(throwingRecord, 'subject', {
    enumerable: true,
    get() { throw new Error('CANARY_SUBJECT'); },
  });
  assertFailure(traceHoldingTrail(makeInput({ chapters, records: [throwingRecord] })), 'invalid');

  // 恶意 Proxy 与撤销代理：不抛原生异常。
  const throwingProxy = new Proxy({}, {
    get() { throw new Error('CANARY_PROXY'); },
  });
  assertFailure(traceHoldingTrail(throwingProxy), 'invalid');

  const revocable = Proxy.revocable({
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters: [],
    branchId: 'S1',
    holdingId: 'O1',
    records: [],
  }, {});
  revocable.revoke();
  assertFailure(traceHoldingTrail(revocable.proxy), 'invalid');
});

test('D21 坏版本键不能配对成功，持有人及记录标识不能跨行', () => {
  const event = makeHoldingEvent({ recordId: 'R1', changes: { state: 'X', holder: 'P1' } });
  const data = makeInput({ records: [event] });
  for (const v of [' V1', 'V1 ', 'V\t1', 'V\u20281', 'V\u20291']) {
    assertFailure(run({ ...data, versionId: v, expectedVersionId: v }), 'invalid');
    assertFailure(run({ ...data, expectedVersionId: v }), 'invalid');
  }
  for (const patch of [{ recordId: 'R\u20281' }, { changes: { state: 'X', holder: 'P\u20291' } }]) {
    assertFailure(run({ ...data, records: [{ ...event, ...patch }] }), 'invalid');
  }
  const v = `V A-${'X'.repeat(4096)}`;
  assert.equal(run({ ...data, versionId: v, expectedVersionId: v }).holderAt, 0);
  assertFailure(run({ ...data, versionId: v, expectedVersionId: v.replace(' ', '  ') }), 'version');
});
