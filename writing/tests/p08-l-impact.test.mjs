/**
 * L｜长篇支线影响：traceLineImpact 的独立测试（并行 08，047 基线）。
 *
 * 只从 ../dist/domain/line-impact.js 调真实实现；全部使用本文件自造的合成编号与短串，
 * 不读取任务目录、源码、日志或其它组的文件来推导预期，也不访问真实作品、模型或网络。
 * ../dist/domain/preview-location.js 仅作 047 原定位器的逐项对照，不替代本函数断言。
 *
 * 覆盖：编号示例与最小正例、乱序章节/接点、同标题异线、同章序异支、未来较新、另一支同号、
 * 旧依据错而末项正常、末项失效不回退、三种正常 pending、重复与缺章、同文换版、无命中、
 * 先验结构与版本门禁、稠密性/上限/普通对象、0–256 章边界、输出白名单与无回显、投毒额外字段、
 * 冻结输入与无缓存、异常安全、__proto__/constructor 保留标识、160 个合成章切片、
 * stale 矩阵与 locatePreviewBasis 位置口径。所有台账、章节、修订与待办项均为自造合成材料，
 * 不代表任何真实长篇或真实作品。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceLineImpact } from '../dist/domain/line-impact.js';
import * as lineImpactModule from '../dist/domain/line-impact.js';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';

const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;
const REV_C = `sha256:${'c'.repeat(64)}`;
const REV_D = `sha256:${'d'.repeat(64)}`;
const REV_E = `sha256:${'e'.repeat(64)}`;
const VERSION = 'V1';
const LONG_VERSION = `V-${'x'.repeat(4096)}`;

const SUCCESS_KEYS = ['lines', 'ok'];
const LINE_KEYS = ['index', 'latestIndex', 'needsCheck', 'pending', 'steps'];
const STEP_KEYS = ['check', 'index', 'point'];
const POINT_KEYS = ['line', 'offset'];
const FAILURE_KEYS = ['code', 'ok'];
const CHECK_VALUES = ['unavailable', 'stale', 'unique', 'multiple', 'missing'];
const PENDING_VALUES = ['unverified', 'unknown', 'none', 'open'];
const ALL_SUCCESS_KEYS = ['check', 'index', 'latestIndex', 'line', 'lines', 'needsCheck', 'offset', 'ok', 'pending', 'point', 'steps'];

/** 按序号造一个合法 sha256 身份串（只用于合成章节与限值/160 章测试）。 */
function revOf(index) {
  return `sha256:${index.toString(16).padStart(64, '0')}`;
}

function chapter(chapterId, order, revisionId, text) {
  return { chapterId, order, revisionId, text };
}

function basis(chapterId, revisionId, quote) {
  return { chapterId, revisionId, quote };
}

function makeCheckpoint({ branchId = 'M1', chapterOrder, basis: cpBasis, progress = 'X6', pending = null } = {}) {
  return { branchId, chapterOrder, basis: cpBasis, progress, pending };
}

function makeLine(id, title, checkpoints) {
  return { id, title, checkpoints };
}

function makeLedger(projectId, lines) {
  return { version: 1, projectId, lines };
}

function makeInput(overrides = {}) {
  return {
    expectedVersionId: VERSION,
    versionId: VERSION,
    projectId: 'P0',
    branchId: 'M1',
    throughOrder: 1,
    edited: { chapterId: 'H1', order: 1, revisionId: REV_A },
    chapters: [chapter('H1', 1, REV_A, 'X1\nQ7 S5\nX2')],
    ledger: makeLedger('P0', [
      makeLine('L1', 'T0', [
        makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: null }),
      ]),
    ]),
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

/** 冻结输入并核对未被改写；只用于正常形状的调用。 */
function run(input) {
  const snapshot = structuredClone(input);
  deepFreeze(input);
  const result = traceLineImpact(input);
  assert.deepEqual(input, snapshot, 'traceLineImpact 不得修改输入');
  return result;
}

function assertFailure(result, code, label = '') {
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, `${label}：失败结果只能有 ok/code`);
  assert.deepEqual(result, { ok: false, code }, label);
}

function assertSuccessShape(result, label = '') {
  assert.deepEqual(Object.keys(result).sort(), SUCCESS_KEYS, `${label}：成功结果只能有 ok/lines`);
  assert.equal(result.ok, true, `${label}：ok 须为 true`);
  assert.equal(Array.isArray(result.lines), true, `${label}：lines 须为数组`);
  let previousIndex = -1;
  for (const entry of result.lines) {
    assert.deepEqual(Object.keys(entry).sort(), LINE_KEYS, `${label}：line 键白名单`);
    assert.equal(Number.isSafeInteger(entry.index) && entry.index >= 0, true, `${label}：line.index`);
    assert.equal(entry.index > previousIndex, true, `${label}：lines 须按 ledger 原下标升序`);
    previousIndex = entry.index;
    assert.equal(Array.isArray(entry.steps), true, `${label}：steps 须为数组`);
    assert.equal(entry.steps.length > 0, true, `${label}：选中线至少含 edited.order 一步`);
    assert.equal(Number.isSafeInteger(entry.latestIndex) && entry.latestIndex >= 0, true, `${label}：latestIndex`);
    assert.equal(PENDING_VALUES.includes(entry.pending), true, `${label}：pending 非法`);
    assert.equal(typeof entry.needsCheck, 'boolean', `${label}：needsCheck 须为布尔`);

    const seenIndexes = new Set();
    for (const step of entry.steps) {
      assert.deepEqual(Object.keys(step).sort(), STEP_KEYS, `${label}：step 键白名单`);
      assert.equal(Number.isSafeInteger(step.index) && step.index >= 0, true, `${label}：step.index`);
      assert.equal(seenIndexes.has(step.index), false, `${label}：同线步骤下标不得重复`);
      seenIndexes.add(step.index);
      assert.equal(CHECK_VALUES.includes(step.check), true, `${label}：check 非法`);
      if (step.check === 'unique') {
        assert.notEqual(step.point, null, `${label}：unique 必须给 point`);
        assert.deepEqual(Object.keys(step.point).sort(), POINT_KEYS, `${label}：point 键白名单`);
        assert.equal(Number.isSafeInteger(step.point.offset) && step.point.offset >= 0, true, `${label}：offset`);
        assert.equal(Number.isSafeInteger(step.point.line) && step.point.line >= 1, true, `${label}：line`);
      } else {
        assert.equal(step.point, null, `${label}：非 unique 不得给 point`);
      }
    }

    assert.equal(
      entry.needsCheck,
      entry.steps.some(step => step.check !== 'unique'),
      `${label}：needsCheck 须等价于任一步非 unique`,
    );
    const latestStep = entry.steps.find(step => step.index === entry.latestIndex);
    assert.notEqual(latestStep, undefined, `${label}：latestIndex 必在 steps 内`);
    if (latestStep.check !== 'unique') {
      assert.equal(entry.pending, 'unverified', `${label}：末项非 unique 必须 unverified`);
    } else {
      assert.equal(['unknown', 'none', 'open'].includes(entry.pending), true, `${label}：末项 unique 的 pending 分类`);
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：结果须为普通 JSON 数据`);
}

function expectOk(input, label = '') {
  const result = run(input);
  assertSuccessShape(result, label);
  return result;
}

function assertNoEcho(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label}：结果不应回显 ${JSON.stringify(token)}`);
  }
}

/* ------------------------------------------------------------------ */
/* L01 编号示例与最小正例                                              */
/* ------------------------------------------------------------------ */

test('L01 编号示例与最小正例：唯一命中给偏移/行号，null 待办为 unknown，模块只导出一个同步函数', () => {
  assert.deepEqual(Object.keys(lineImpactModule), ['traceLineImpact'], '只允许一个运行时导出');

  const result = expectOk(makeInput(), 'L01');
  assert.deepEqual(result, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });
  assert.equal(result instanceof Promise, false, '必须是同步返回值');
});

/* ------------------------------------------------------------------ */
/* L02 乱序章节与乱序接点                                              */
/* ------------------------------------------------------------------ */

test('L02 乱序章节与乱序接点：章节按 id 查，steps 按 chapterOrder 升序并保留接点原下标', () => {
  const chapters = [
    chapter('H3', 3, REV_C, 'C3\nQ3'),
    chapter('H1', 1, REV_A, 'A1\nQ1'),
    chapter('H2', 2, REV_B, 'B2\nQ2'),
  ];
  const lines = [
    makeLine('L1', 'T0', [
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3') }), // 0
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1') }), // 1
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2') }), // 2
    ]),
  ];
  const result = expectOk(makeInput({
    chapters,
    edited: { chapterId: 'H1', order: 1, revisionId: REV_A },
    throughOrder: 3,
    ledger: makeLedger('P0', lines),
  }), 'L02');
  assert.deepEqual(result, {
    ok: true,
    lines: [{
      index: 0,
      steps: [
        { index: 1, check: 'unique', point: { offset: 3, line: 2 } },
        { index: 2, check: 'unique', point: { offset: 3, line: 2 } },
        { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
      ],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });
  assert.deepEqual(result.lines[0].steps.map(step => step.index), [1, 2, 0], 'steps 不按接点原下标排序');
});

/* ------------------------------------------------------------------ */
/* L03 同标题异线不合并                                                */
/* ------------------------------------------------------------------ */

test('L03 同标题异线不合并：按 ledger 原顺序逐线列出，只按分支与接点章序选择，标题与线 id 不参与', () => {
  const chapters = [chapter('H1', 1, REV_A, 'Q1\nQ2\nQ3')];
  const lines = [
    makeLine('M1', '同名', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null })]),
    makeLine('L2', '同名', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q2'), pending: [] })]),
    makeLine('L3', '同名', [makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q3'), pending: ['other'] })]),
    makeLine('M2', '同名', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q3'), pending: ['A', 'B'] })]),
    makeLine('L5', '别题', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['x'] })]),
  ];
  const result = expectOk(makeInput({ chapters, ledger: makeLedger('P0', lines) }), 'L03');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
        latestIndex: 0,
        pending: 'unknown',
        needsCheck: false,
      },
      {
        index: 1,
        steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
        latestIndex: 0,
        pending: 'none',
        needsCheck: false,
      },
      {
        index: 3,
        steps: [{ index: 0, check: 'unique', point: { offset: 6, line: 3 } }],
        latestIndex: 0,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 4,
        steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
        latestIndex: 0,
        pending: 'open',
        needsCheck: false,
      },
    ],
  });
  assertNoEcho(result, ['同名', '别题', 'T0'], 'L03');
});

/* ------------------------------------------------------------------ */
/* L04 同章序异支                                                      */
/* ------------------------------------------------------------------ */

test('L04 同章序异支：别支接点不选线、不进 steps，也不影响 latestIndex/pending/needsCheck', () => {
  const chapters = [
    chapter('H1', 1, REV_A, 'Q1\nQ2'),
    chapter('H2', 2, REV_B, 'Q3'),
    chapter('H3', 3, REV_C, 'Q4'),
  ];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 0
      makeCheckpoint({ branchId: 'M2', chapterOrder: 2, basis: basis('H9', REV_A, '无'), pending: ['other'] }), // 1 别支，若参与会 unavailable
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q4'), pending: ['p'] }), // 2
      makeCheckpoint({ branchId: 'M2', chapterOrder: 3, basis: basis('H3', REV_C, 'Q4'), pending: [] }), // 3 别支，若为末项会 none
    ]),
    // 只有别支在 edited.order 有接点 → 不选。
    makeLine('L2', 'T', [
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 0
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q3'), pending: [] }), // 1
    ]),
    makeLine('L3', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q2'), pending: [] }), // 0
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['other'] }), // 1 别支同章序
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q3'), pending: ['x'] }), // 2
    ]),
    makeLine('L4', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H9', REV_A, 'Q1'), pending: ['p'] }), // 0 unavailable
      makeCheckpoint({ chapterOrder: 3, basis: basis('H1', REV_A, 'Q1'), pending: ['p'] }), // 1 stale（H1 是第 1 章）
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 2 别支
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 3, ledger: makeLedger('P0', lines) }), 'L04');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 2,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 2,
        steps: [
          { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
          { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 2,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 3,
        steps: [
          { index: 0, check: 'unavailable', point: null },
          { index: 1, check: 'stale', point: null },
        ],
        latestIndex: 1,
        pending: 'unverified',
        needsCheck: true,
      },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* L05 未来较新                                                        */
/* ------------------------------------------------------------------ */

test('L05 未来较新：超过 throughOrder 的章与接点不参与步骤或末项，未来内容不泄露', () => {
  const chapters = [
    chapter('H1', 1, REV_A, 'Q1'),
    chapter('H2', 2, REV_B, 'Q2'),
    chapter('H4', 4, REV_D, 'Q4'),
    chapter('H5', 5, REV_E, 'Q5'),
  ];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 0
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: [] }), // 1
      makeCheckpoint({ chapterOrder: 4, basis: basis('H4', REV_D, 'Q4'), pending: ['future'] }), // 2 未来
      makeCheckpoint({ chapterOrder: 5, basis: basis('H5', REV_E, 'Q5'), pending: null }), // 3 未来
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_B, 'Q1'), pending: [] }), // 0 stale（同文异修订）
      makeCheckpoint({ chapterOrder: 4, basis: basis('H4', REV_D, 'Q4'), pending: ['future'] }), // 1 未来 unique，若借用会 open
      makeCheckpoint({ chapterOrder: 5, basis: basis('H5', REV_E, 'Q9'), pending: null }), // 2 未来 missing
    ]),
    // 只有未来接点 → 不选。
    makeLine('L3', 'T', [
      makeCheckpoint({ chapterOrder: 4, basis: basis('H4', REV_D, 'Q4'), pending: null }),
      makeCheckpoint({ chapterOrder: 5, basis: basis('H5', REV_E, 'Q5'), pending: null }),
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 2, ledger: makeLedger('P0', lines) }), 'L05');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 1,
        pending: 'none',
        needsCheck: false,
      },
      {
        index: 1,
        steps: [{ index: 0, check: 'stale', point: null }],
        latestIndex: 0,
        pending: 'unverified',
        needsCheck: true,
      },
    ],
  });
  assertNoEcho(result, ['future', 'Q4', 'Q5', 'Q9'], 'L05');
});

/* ------------------------------------------------------------------ */
/* L06 另一支同号                                                      */
/* ------------------------------------------------------------------ */

test('L06 另一支同号：别支同章序/同依据不选线、不当末项；线 id 与 branchId 不混同', () => {
  const chapters = [
    chapter('H1', 1, REV_A, 'Q1'),
    chapter('H2', 2, REV_B, 'Q2'),
    chapter('H3', 3, REV_C, 'Q3'),
  ];
  const lines = [
    // 只有别支在 edited.order 有接点（且 basis 与当前章相同）→ 不选。
    makeLine('L1', 'T', [
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 0
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: [] }), // 1
      makeCheckpoint({ branchId: 'M2', chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: ['other'] }), // 2
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: ['p'] }), // 3
    ]),
    // 本支线在 order 1 与 order 3 有接点；order 2/3 的别支接点同号但被排除。
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 0
      makeCheckpoint({ branchId: 'M2', chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: ['other'] }), // 1
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: ['p'] }), // 2
      makeCheckpoint({ branchId: 'M2', chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: [] }), // 3
    ]),
    // 线 id 与版本支线同名不是同一种编号：仍按接点 branchId 选线。
    makeLine('M1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: [] }), // 0
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }), // 1
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 3, ledger: makeLedger('P0', lines) }), 'L06');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 1,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 2,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 2,
        steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
        latestIndex: 0,
        pending: 'none',
        needsCheck: false,
      },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* L07 旧依据错而末项正常                                              */
/* ------------------------------------------------------------------ */

test('L07 旧依据错而末项正常：needsCheck 为真，但 pending 仍取末项正常值，不因旧步失败改判', () => {
  const chapters = [
    chapter('H1', 1, REV_A, 'Q1'),
    chapter('H2', 2, REV_B, 'Q2\nQ2'),
    chapter('H3', 3, REV_C, 'Q3'),
  ];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_A, 'Q2'), pending: ['old'] }), // stale
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: ['p1'] }),
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: [] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: [] }), // multiple
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: null }),
    ]),
    makeLine('L3', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_A, 'Q2'), pending: [] }), // stale
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: [] }),
    ]),
    makeLine('L4', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H9', REV_A, 'Q9'), pending: [] }), // unavailable
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: ['p'] }),
    ]),
    // edited.order 处的接点章号与当前章不符（basis 指向第 2 章却标在章序 1）：仍选该线，只在首步 stale。
    makeLine('L5', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H2', REV_B, 'Q2'), pending: ['old'] }), // stale（H2 是第 2 章）
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: [] }), // multiple
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: ['p'] }),
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 3, ledger: makeLedger('P0', lines) }), 'L07');
  const uniqueFirst = { index: 0, check: 'unique', point: { offset: 0, line: 1 } };
  const uniqueLast = { index: 2, check: 'unique', point: { offset: 0, line: 1 } };
  assert.deepEqual(result, {
    ok: true,
    lines: [
      { index: 0, steps: [uniqueFirst, { index: 1, check: 'stale', point: null }, uniqueLast], latestIndex: 2, pending: 'open', needsCheck: true },
      { index: 1, steps: [uniqueFirst, { index: 1, check: 'multiple', point: null }, uniqueLast], latestIndex: 2, pending: 'unknown', needsCheck: true },
      { index: 2, steps: [uniqueFirst, { index: 1, check: 'stale', point: null }, uniqueLast], latestIndex: 2, pending: 'none', needsCheck: true },
      { index: 3, steps: [uniqueFirst, { index: 1, check: 'unavailable', point: null }, uniqueLast], latestIndex: 2, pending: 'open', needsCheck: true },
      { index: 4, steps: [{ index: 0, check: 'stale', point: null }, { index: 1, check: 'multiple', point: null }, uniqueLast], latestIndex: 2, pending: 'open', needsCheck: true },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* L08 末项失效不回退                                                  */
/* ------------------------------------------------------------------ */

test('L08 末项失效不回退：末项 stale/multiple/unavailable/missing 均为 unverified，不借早期 pending 或位置', () => {
  const chapters = [
    chapter('H1', 1, REV_A, 'Q1'),
    chapter('H2', 2, REV_B, 'Q2'),
    chapter('H3', 3, REV_C, 'Q3\nQ3'),
  ];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['early-open'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: [] }),
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_A, 'Q3'), pending: [] }), // stale
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: [] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: ['later'] }), // multiple
    ]),
    makeLine('L3', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: null }),
      makeCheckpoint({ chapterOrder: 3, basis: basis('H9', REV_A, 'Q9'), pending: ['later'] }), // unavailable
    ]),
    makeLine('L4', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: [] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q9'), pending: ['later'] }), // missing
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 3, ledger: makeLedger('P0', lines) }), 'L08');
  const uniqueFirst = { index: 0, check: 'unique', point: { offset: 0, line: 1 } };
  const uniqueSecond = { index: 1, check: 'unique', point: { offset: 0, line: 1 } };
  assert.deepEqual(result, {
    ok: true,
    lines: [
      { index: 0, steps: [uniqueFirst, uniqueSecond, { index: 2, check: 'stale', point: null }], latestIndex: 2, pending: 'unverified', needsCheck: true },
      { index: 1, steps: [uniqueFirst, uniqueSecond, { index: 2, check: 'multiple', point: null }], latestIndex: 2, pending: 'unverified', needsCheck: true },
      { index: 2, steps: [uniqueFirst, uniqueSecond, { index: 2, check: 'unavailable', point: null }], latestIndex: 2, pending: 'unverified', needsCheck: true },
      { index: 3, steps: [uniqueFirst, uniqueSecond, { index: 2, check: 'missing', point: null }], latestIndex: 2, pending: 'unverified', needsCheck: true },
    ],
  });
  for (const entry of result.lines) assert.equal(entry.pending, 'unverified', '末项失效时必须 unverified');
});

/* ------------------------------------------------------------------ */
/* L09 三种正常 pending                                                */
/* ------------------------------------------------------------------ */

test('L09 三种正常 pending 与末项为准：null→unknown、[]→none、有项→open；早期 pending 不借用', () => {
  const chapters = [chapter('H1', 1, REV_A, 'Q1'), chapter('H2', 2, REV_B, 'Q2')];
  const pendingSix = Array.from({ length: 6 }, (_, index) => `P${index}`);
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: null }), // unknown
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['early'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: [] }), // none
    ]),
    makeLine('L3', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: [] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: ['A', 'B'] }), // open
    ]),
    makeLine('L4', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: pendingSix }), // open，6 项恰满
    ]),
    makeLine('L5', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['only'] }), // 末项就是 edited.order
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 2, ledger: makeLedger('P0', lines) }), 'L09');
  const unique = { check: 'unique', point: { offset: 0, line: 1 } };
  assert.deepEqual(result, {
    ok: true,
    lines: [
      { index: 0, steps: [{ index: 0, ...unique }, { index: 1, ...unique }], latestIndex: 1, pending: 'unknown', needsCheck: false },
      { index: 1, steps: [{ index: 0, ...unique }, { index: 1, ...unique }], latestIndex: 1, pending: 'none', needsCheck: false },
      { index: 2, steps: [{ index: 0, ...unique }, { index: 1, ...unique }], latestIndex: 1, pending: 'open', needsCheck: false },
      { index: 3, steps: [{ index: 0, ...unique }, { index: 1, ...unique }], latestIndex: 1, pending: 'open', needsCheck: false },
      { index: 4, steps: [{ index: 0, ...unique }], latestIndex: 0, pending: 'open', needsCheck: false },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* L10 重复与缺章                                                      */
/* ------------------------------------------------------------------ */

test('L10 重复与缺章：重复关键身份 invalid；缺章 unavailable、章序错 stale；空 chapters 使 edited 过期', () => {
  for (const [label, input] of [
    ['重复 chapterId', makeInput({ chapters: [chapter('H1', 1, REV_A, 'Q1'), chapter('H1', 2, REV_B, 'Q2')] })],
    ['重复 order', makeInput({ chapters: [chapter('H1', 1, REV_A, 'Q1'), chapter('H2', 1, REV_B, 'Q2')] })],
    ['重复 line id', makeInput({
      ledger: makeLedger('P0', [
        makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })]),
        makeLine('L1', 'T2', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })]),
      ]),
    })],
    ['同线重复 branch+order 接点', makeInput({
      ledger: makeLedger('P0', [makeLine('L1', 'T', [
        makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') }),
        makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1') }),
      ])]),
    })],
  ]) {
    assertFailure(traceLineImpact(input), 'invalid', label);
  }

  const chapters = [chapter('H1', 1, REV_A, 'Q1'), chapter('H3', 3, REV_C, 'Q3')];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q2'), pending: ['p'] }), // 缺章
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: [] }),
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H3', REV_C, 'Q3'), pending: ['p'] }), // 章 H3 是第 3 章，章序错
      makeCheckpoint({ chapterOrder: 3, basis: basis('H3', REV_C, 'Q3'), pending: null }),
    ]),
  ];
  const result = expectOk(makeInput({ chapters, throughOrder: 3, ledger: makeLedger('P0', lines) }), 'L10');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 1, check: 'unavailable', point: null },
          { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 2,
        pending: 'none',
        needsCheck: true,
      },
      {
        index: 1,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 1, check: 'stale', point: null },
          { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 2,
        pending: 'unknown',
        needsCheck: true,
      },
    ],
  });

  // 空 chapters 时 edited 不在范围 → stale（即使台账为空）。
  assertFailure(traceLineImpact(makeInput({ chapters: [], ledger: makeLedger('P0', []) })), 'stale', '空 chapters 空台账');
  assertFailure(traceLineImpact(makeInput({ chapters: [] })), 'stale', '空 chapters');
});

/* ------------------------------------------------------------------ */
/* L11 同文换版                                                        */
/* ------------------------------------------------------------------ */

test('L11 同文换版：同文不同修订判 stale，不按同文补值；edited 修订/章号/章序不符整份 stale', () => {
  const chapters = [
    chapter('H1', 1, REV_B, 'Q1\nQ2'),
    chapter('H2', 2, REV_C, 'Q3'),
  ];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['old'] }),
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_B, 'Q1'), pending: [] }),
    ]),
    // edited.order 处修订不符（同文旧修订）仍选该线，首步 stale；后续接点正常时 pending 取末项。
    makeLine('L3', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['old'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_C, 'Q3'), pending: ['now'] }),
    ]),
  ];
  const baseInput = {
    chapters,
    edited: { chapterId: 'H1', order: 1, revisionId: REV_B },
    throughOrder: 2,
    ledger: makeLedger('P0', lines),
  };
  const result = expectOk(makeInput(baseInput), 'L11');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [{ index: 0, check: 'stale', point: null }],
        latestIndex: 0,
        pending: 'unverified',
        needsCheck: true,
      },
      {
        index: 1,
        steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
        latestIndex: 0,
        pending: 'none',
        needsCheck: false,
      },
      {
        index: 2,
        steps: [
          { index: 0, check: 'stale', point: null },
          { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 1,
        pending: 'open',
        needsCheck: true,
      },
    ],
  });

  // edited 自身与当前章不一致 → 整份 stale，不猜新版本、不按同文放行。
  assertFailure(traceLineImpact(makeInput({ ...baseInput, edited: { chapterId: 'H1', order: 1, revisionId: REV_A } })), 'stale', 'edited 旧修订');
  assertFailure(traceLineImpact(makeInput({ ...baseInput, edited: { chapterId: 'H1', order: 2, revisionId: REV_B } })), 'stale', 'edited 章序不符');
  assertFailure(traceLineImpact(makeInput({ ...baseInput, edited: { chapterId: 'H9', order: 1, revisionId: REV_B } })), 'stale', 'edited 章号不符');
});

/* ------------------------------------------------------------------ */
/* L12 无命中                                                          */
/* ------------------------------------------------------------------ */

test('L12 无命中与索引保持：未选中返回空 lines；引文 missing 为 unverified；原下标不压缩、别线不借位', () => {
  const chapters = [chapter('H1', 1, REV_A, 'Q1')];
  const lines = [
    makeLine('L0', 'T', [makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null })]), // 别支
    makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q9'), pending: ['p'] })]), // missing
    makeLine('L2', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: [] })]), // unique
    makeLine('L3', 'T', [makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null })]), // 别支
    makeLine('L4', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q9'), pending: null })]), // missing
  ];
  const result = expectOk(makeInput({ chapters, ledger: makeLedger('P0', lines) }), 'L12');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      { index: 1, steps: [{ index: 0, check: 'missing', point: null }], latestIndex: 0, pending: 'unverified', needsCheck: true },
      { index: 2, steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }], latestIndex: 0, pending: 'none', needsCheck: false },
      { index: 4, steps: [{ index: 0, check: 'missing', point: null }], latestIndex: 0, pending: 'unverified', needsCheck: true },
    ],
  });

  // 无任何选中线 → 成功空列表；空台账同样成功。
  assert.deepEqual(expectOk(makeInput({ ledger: makeLedger('P0', []) }), 'L12-空台账'), { ok: true, lines: [] });
  assert.deepEqual(expectOk(makeInput({
    ledger: makeLedger('P0', [
      makeLine('L0', 'T', [makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: null })]),
    ]),
  }), 'L12-无选中'), { ok: true, lines: [] });

  // 空正文 → missing，不把空串当作所有位置，也不借别章/别线。
  assert.deepEqual(expectOk(makeInput({ chapters: [chapter('H1', 1, REV_A, '')] }), 'L12-空正文'), {
    ok: true,
    lines: [{ index: 0, steps: [{ index: 0, check: 'missing', point: null }], latestIndex: 0, pending: 'unverified', needsCheck: true }],
  });
});

/* ------------------------------------------------------------------ */
/* L13 版本门禁与先验结构                                              */
/* ------------------------------------------------------------------ */

test('L13 版本门禁与先验结构：坏版本键 invalid、异版 version；结构坏先于 stale，坏台账整份 invalid', () => {
  // 版本键形状先于一切；两个合法键不同才是 version。
  assertFailure(traceLineImpact({ versionId: 'V2', expectedVersionId: 'V1' }), 'version', '异版且缺其余字段');
  assertFailure(traceLineImpact({ versionId: 'V2', expectedVersionId: 'V1', chapters: 'bad', ledger: null }), 'version', '异版且结构坏');
  assertFailure(traceLineImpact({ versionId: 'V1 ', expectedVersionId: 'V2' }), 'invalid', '坏键+异键');
  assertFailure(traceLineImpact({ versionId: 'V1', expectedVersionId: 'V1 ' }), 'invalid', '单侧尾空格');
  assertFailure(traceLineImpact({ versionId: '', expectedVersionId: '' }), 'invalid', '空版本键');
  assertFailure(traceLineImpact({ versionId: 'V\t1', expectedVersionId: 'V\t1' }), 'invalid', '控制字符');
  assertFailure(traceLineImpact({ versionId: 'V\u20281', expectedVersionId: 'V\u20281' }), 'invalid', '行分隔符');
  assertFailure(traceLineImpact({ versionId: '\u3000V1', expectedVersionId: '\u3000V1' }), 'invalid', '全角空白');
  assertFailure(traceLineImpact({ versionId: null, expectedVersionId: null }), 'invalid', 'null 版本键');
  assertFailure(traceLineImpact({ versionId: 1, expectedVersionId: 1 }), 'invalid', '数字版本键');
  assertFailure(traceLineImpact({}), 'invalid', '缺版本键');
  assertFailure(traceLineImpact({ ...makeInput(), versionId: 'v1' }), 'version', '大小写不同');
  assertFailure(traceLineImpact({ ...makeInput(), versionId: 'V 1' }), 'version', '内部空格不同');
  assertFailure(traceLineImpact({ ...makeInput(), versionId: `${LONG_VERSION}a`, expectedVersionId: LONG_VERSION }), 'version', '长串差一位');
  const longOk = expectOk(makeInput({ versionId: LONG_VERSION, expectedVersionId: LONG_VERSION }), 'L13-长串同键');
  assert.equal(longOk.lines[0].pending, 'unknown');

  // 先验结构：结构坏时即使 project/edited 过期也 invalid。
  const baseLines = makeInput().ledger.lines;
  const badLedger = makeLedger('P0', [makeLine('L1', 'T', [
    makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }),
  ])]);
  assertFailure(traceLineImpact(makeInput({ ledger: badLedger })), 'invalid', '坏台账');
  assertFailure(traceLineImpact(makeInput({ ledger: badLedger, edited: { chapterId: 'H9', order: 9, revisionId: REV_A } })), 'invalid', '坏台账+edited 过期');
  assertFailure(traceLineImpact(makeInput({ ledger: badLedger, chapters: [chapter('H1', 1, REV_A, 'Q1'), chapter('H2', 1, REV_B, 'Q2')] })), 'invalid', '坏台账+重复章序');
  assertFailure(traceLineImpact(makeInput({ chapters: 'bad', ledger: makeLedger('P1', baseLines) })), 'invalid', '坏 chapters+project 过期');
  assertFailure(traceLineImpact(makeInput({ projectId: 'P1', chapters: 'bad' })), 'invalid', 'project 过期但 chapters 坏');
  // 结构全好，project 不符才是 stale。
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P1', baseLines) })), 'stale', 'project 不符');

  // 基础字段形状。
  for (const [label, patch] of [
    ['projectId 空', { projectId: '' }],
    ['projectId 前空白', { projectId: ' P0' }],
    ['projectId 控制字符', { projectId: 'P\t0' }],
    ['projectId 非字符串', { projectId: 1 }],
    ['projectId 缺', { projectId: undefined }],
    ['branchId 空', { branchId: '' }],
    ['branchId 尾空白', { branchId: 'M1 ' }],
    ['branchId U+2028', { branchId: 'M\u20281' }],
    ['throughOrder 0', { throughOrder: 0 }],
    ['throughOrder 负', { throughOrder: -1 }],
    ['throughOrder 小数', { throughOrder: 1.5 }],
    ['throughOrder 字符串', { throughOrder: '1' }],
    ['throughOrder 缺', { throughOrder: undefined }],
    ['edited 缺', { edited: undefined }],
    ['edited 非对象', { edited: [] }],
    ['edited 缺 chapterId', { edited: { order: 1, revisionId: REV_A } }],
    ['edited chapterId 坏', { edited: { chapterId: ' H1', order: 1, revisionId: REV_A } }],
    ['edited order 0', { edited: { chapterId: 'H1', order: 0, revisionId: REV_A } }],
    ['edited order 小数', { edited: { chapterId: 'H1', order: 1.5, revisionId: REV_A } }],
    ['edited revision 坏', { edited: { chapterId: 'H1', order: 1, revisionId: 'sha256:bad' } }],
  ]) {
    assertFailure(traceLineImpact(makeInput(patch)), 'invalid', label);
  }

  // 台账原解析器与前置结构检查拦截的坏形状：整份 invalid，不做局部结果。
  const okCp = () => makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: null });
  const badLedgers = [
    ['ledger null', null],
    ['ledger 数组', []],
    ['ledger 字符串', 'x'],
    ['version 2', { version: 2, projectId: 'P0', lines: [makeLine('L1', 'T0', [okCp()])] }],
    ['缺 projectId', { version: 1, lines: [makeLine('L1', 'T0', [okCp()])] }],
    ['缺 lines', { version: 1, projectId: 'P0' }],
    ['lines 非数组', { version: 1, projectId: 'P0', lines: {} }],
    ['line 缺 title', { version: 1, projectId: 'P0', lines: [{ id: 'L1', checkpoints: [okCp()] }] }],
    ['line 缺 id', { version: 1, projectId: 'P0', lines: [{ title: 'T0', checkpoints: [okCp()] }] }],
    ['line id 前空白', { version: 1, projectId: 'P0', lines: [makeLine(' L1', 'T0', [okCp()])] }],
    ['line id 空', { version: 1, projectId: 'P0', lines: [makeLine('', 'T0', [okCp()])] }],
    ['line title 空', { version: 1, projectId: 'P0', lines: [makeLine('L1', '', [okCp()])] }],
    ['line title 尾空白', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0 ', [okCp()])] }],
    ['line checkpoints 空', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [])] }],
    ['checkpoint branchId 空', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), branchId: '' }])] }],
    ['checkpoint branchId 前空白', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), branchId: ' M1' }])] }],
    ['checkpoint chapterOrder 0', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), chapterOrder: 0 }])] }],
    ['checkpoint chapterOrder 小数', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), chapterOrder: 1.5 }])] }],
    ['checkpoint chapterOrder 字符串', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), chapterOrder: '1' }])] }],
    ['checkpoint 缺 basis', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ branchId: 'M1', chapterOrder: 1, progress: 'X6', pending: null }])] }],
    ['checkpoint basis 缺 quote', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), basis: { chapterId: 'H1', revisionId: REV_A } }])] }],
    ['checkpoint basis quote 空白', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), basis: basis('H1', REV_A, '   ') }])] }],
    ['checkpoint basis chapterId 前空白', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), basis: basis(' H1', REV_A, 'Q1') }])] }],
    ['checkpoint basis revisionId 坏', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), basis: basis('H1', 'sha256:bad', 'Q1') }])] }],
    ['checkpoint progress 空', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), progress: '' }])] }],
    ['checkpoint progress 前空白', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), progress: ' X6' }])] }],
    ['checkpoint 缺 pending', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ branchId: 'M1', chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), progress: 'X6' }])] }],
    ['pending 字符串', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), pending: 'x' }])] }],
    ['pending 元素非字符串', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), pending: [1] }])] }],
    ['pending 元素空串', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), pending: [''] }])] }],
    ['pending 超 6 项', { version: 1, projectId: 'P0', lines: [makeLine('L1', 'T0', [{ ...okCp(), pending: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }])] }],
  ];
  for (const [label, ledgerValue] of badLedgers) {
    assertFailure(traceLineImpact(makeInput({ ledger: ledgerValue })), 'invalid', label);
  }

  // 非选中线的坏结构同样使整份 invalid，不因不选它而放行。
  const nonSelectedBad = makeLedger('P0', [
    makeLine('L0', 'T', [
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') }),
      makeCheckpoint({ branchId: 'M2', chapterOrder: 1, basis: basis('H1', REV_A, 'Q1') }),
    ]),
    makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })]),
  ]);
  assertFailure(traceLineImpact(makeInput({ ledger: nonSelectedBad })), 'invalid', '非选中线坏结构');
});

/* ------------------------------------------------------------------ */
/* L14 台账上限、稠密性与普通对象                                      */
/* ------------------------------------------------------------------ */

test('L14 台账稠密性、上限与普通对象：40 线/1200 接点/6 项 pending 可接受，超限、稀疏、类实例、继承字段 invalid；null 与 [] 语义不变', () => {
  // 40 条线可接受；41 条 invalid。
  const makeLines = count => Array.from({ length: count }, (_, index) => makeLine(`L${index}`, 'T', [
    makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: null }),
  ]));
  const forty = expectOk(makeInput({ ledger: makeLedger('P0', makeLines(40)) }), 'L14-40');
  assert.equal(forty.lines.length, 40);
  assert.deepEqual(forty.lines.map(entry => entry.index), Array.from({ length: 40 }, (_, index) => index));
  assert.equal(forty.lines.every(entry => entry.pending === 'unknown' && entry.needsCheck === false), true);
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P0', makeLines(41)) })), 'invalid', '41 条线');

  // 1200 个接点可接受；1201 个 invalid。throughOrder=1 使 steps 只含 order 1。
  const hugeCps = count => Array.from({ length: count }, (_, index) => makeCheckpoint({
    chapterOrder: index + 1,
    basis: basis('H1', REV_A, 'Q7 S5'),
    pending: null,
  }));
  const twelveHundred = expectOk(makeInput({
    throughOrder: 1,
    ledger: makeLedger('P0', [makeLine('L1', 'T', hugeCps(1200))]),
  }), 'L14-1200');
  assert.deepEqual(twelveHundred, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });
  assertFailure(traceLineImpact(makeInput({
    throughOrder: 1,
    ledger: makeLedger('P0', [makeLine('L1', 'T', hugeCps(1201))]),
  })), 'invalid', '1201 个接点');

  // pending 6 项可接受（open），7 项 invalid。
  const six = expectOk(makeInput({
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: ['1', '2', '3', '4', '5', '6'] }),
    ])]),
  }), 'L14-pending6');
  assert.equal(six.lines[0].pending, 'open');

  // null（未标）与 []（明确无未了项）保持区别。
  const nullVsEmpty = expectOk(makeInput({
    ledger: makeLedger('P0', [
      makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: null })]),
      makeLine('L2', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: [] })]),
    ]),
  }), 'L14-null-vs-empty');
  assert.deepEqual(nullVsEmpty.lines.map(entry => entry.pending), ['unknown', 'none']);

  // 稀疏数组（lines / checkpoints / pending / 空槽）invalid。
  const sparseLines = [makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })])];
  sparseLines.length = 2;
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P0', sparseLines) })), 'invalid', '稀疏 lines');
  const sparseCps = [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })];
  sparseCps.length = 2;
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P0', [makeLine('L1', 'T', sparseCps)]) })), 'invalid', '稀疏 checkpoints');
  const sparsePending = [];
  sparsePending[1] = 'x';
  assertFailure(traceLineImpact(makeInput({
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: sparsePending }),
    ])]),
  })), 'invalid', '稀疏 pending');
  const holePending = ['a'];
  delete holePending[0];
  assertFailure(traceLineImpact(makeInput({
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: holePending }),
    ])]),
  })), 'invalid', '空槽 pending');

  // 显式 undefined 元素不算合法元素。
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P0', [undefined]) })), 'invalid', 'lines 元素 undefined');
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P0', [makeLine('L1', 'T', [undefined])]) })), 'invalid', 'checkpoints 元素 undefined');
  assertFailure(traceLineImpact(makeInput({
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: [undefined] }),
    ])]),
  })), 'invalid', 'pending 元素 undefined');

  // 类实例不被接受（即使字段齐全、原型可读）；继承字段的台账也不接受。
  class LedgerClass {
    constructor() {
      Object.assign(this, makeLedger('P0', [makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })])]));
    }
  }
  class LineClass {
    constructor() {
      Object.assign(this, { id: 'L1', title: 'T', checkpoints: [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })] });
    }
  }
  class CpClass {
    constructor() {
      Object.assign(this, makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') }));
    }
  }
  class BasisClass {
    constructor() {
      Object.assign(this, basis('H1', REV_A, 'Q7 S5'));
    }
  }
  assertFailure(traceLineImpact(makeInput({ ledger: new LedgerClass() })), 'invalid', 'ledger 类实例');
  assertFailure(traceLineImpact(makeInput({ ledger: { version: 1, projectId: 'P0', lines: [new LineClass()] } })), 'invalid', 'line 类实例');
  assertFailure(traceLineImpact(makeInput({ ledger: makeLedger('P0', [makeLine('L1', 'T', [new CpClass()])]) })), 'invalid', 'checkpoint 类实例');
  assertFailure(traceLineImpact(makeInput({
    ledger: makeLedger('P0', [makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: new BasisClass() })])]),
  })), 'invalid', 'basis 类实例');
  const inheritedLedger = Object.create({
    version: 1,
    projectId: 'P0',
    lines: [makeLine('L1', 'T', [makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5') })])],
  });
  assertFailure(traceLineImpact(makeInput({ ledger: inheritedLedger })), 'invalid', '继承字段 ledger');

  // 空原型（普通对象）台账可接受：逐层只用自身字段。
  const nullBasis = Object.assign(Object.create(null), basis('H1', REV_A, 'Q7 S5'));
  const nullCp = Object.assign(Object.create(null), {
    branchId: 'M1', chapterOrder: 1, basis: nullBasis, progress: 'X6', pending: null,
  });
  const nullLine = Object.assign(Object.create(null), { id: 'L1', title: 'T0', checkpoints: [nullCp] });
  const nullLedger = Object.assign(Object.create(null), { version: 1, projectId: 'P0', lines: [nullLine] });
  const nullProtoOk = traceLineImpact(makeInput({ ledger: nullLedger }));
  assertSuccessShape(nullProtoOk, 'L14-null-proto');
  assert.deepEqual(nullProtoOk, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });
});

/* ------------------------------------------------------------------ */
/* L15 chapters 边界                                                   */
/* ------------------------------------------------------------------ */

test('L15 chapters 边界：0–256 行、章号与 order 分别唯一、order 正安全整数；256 可接受、257 invalid、空切片 stale', () => {
  // 256 章边界（顺序可乱；超出 throughOrder 的章允许存在）。
  const chapters256 = Array.from({ length: 256 }, (_, index) => {
    const order = index + 1;
    return chapter(`H${order}`, order, revOf(order), order === 1 ? 'Q1' : '无');
  });
  const out = expectOk(makeInput({
    chapters: chapters256,
    edited: { chapterId: 'H1', order: 1, revisionId: revOf(1) },
    throughOrder: 256,
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', revOf(1), 'Q1'), pending: null }),
    ])]),
  }), 'L15-256');
  assert.deepEqual(out, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });
  assertFailure(traceLineImpact(makeInput({
    chapters: [...chapters256, chapter('H257', 257, revOf(257), '无')],
  })), 'invalid', '257 章');

  // order 可远大于 256，且不要求连续；正安全整数边界可用。
  const big = 9007199254740991;
  const hugeOrder = expectOk(makeInput({
    chapters: [chapter('H1', big, REV_A, 'Q1')],
    edited: { chapterId: 'H1', order: big, revisionId: REV_A },
    throughOrder: big,
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: big, basis: basis('H1', REV_A, 'Q1'), pending: null }),
    ])]),
  }), 'L15-big');
  assert.equal(hugeOrder.lines[0].steps[0].check, 'unique');

  // 空 chapters 使 edited 不在范围 → stale；空正文合法但引文只能 missing。
  assertFailure(traceLineImpact(makeInput({ chapters: [] })), 'stale', '空 chapters');
  assert.deepEqual(expectOk(makeInput({ chapters: [chapter('H1', 1, REV_A, '')] }), 'L15-空正文'), {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'missing', point: null }],
      latestIndex: 0,
      pending: 'unverified',
      needsCheck: true,
    }],
  });

  const base = makeInput();
  const badChapters = [
    ['缺 order', [{ chapterId: 'H1', revisionId: REV_A, text: 'Q1' }]],
    ['order 0', [chapter('H1', 0, REV_A, 'Q1')]],
    ['order 负', [chapter('H1', -1, REV_A, 'Q1')]],
    ['order 小数', [chapter('H1', 1.5, REV_A, 'Q1')]],
    ['order 字符串', [{ chapterId: 'H1', order: '1', revisionId: REV_A, text: 'Q1' }]],
    ['缺 text', [{ chapterId: 'H1', order: 1, revisionId: REV_A }]],
    ['text null', [chapter('H1', 1, REV_A, null)]],
    ['text 数字', [chapter('H1', 1, REV_A, 7)]],
    ['chapterId 空', [chapter('', 1, REV_A, 'Q1')]],
    ['chapterId 前空白', [chapter(' H1', 1, REV_A, 'Q1')]],
    ['chapterId 尾换行', [chapter('H1\n', 1, REV_A, 'Q1')]],
    ['chapterId 行分隔符', [chapter('H\u20281', 1, REV_A, 'Q1')]],
    ['chapterId 数字', [{ chapterId: 1, order: 1, revisionId: REV_A, text: 'Q1' }]],
    ['revision 缺前缀', [chapter('H1', 1, 'a'.repeat(64), 'Q1')]],
    ['revision 前缀大写', [chapter('H1', 1, `SHA256:${'a'.repeat(64)}`, 'Q1')]],
    ['revision 63 位', [chapter('H1', 1, `sha256:${'a'.repeat(63)}`, 'Q1')]],
    ['revision 65 位', [chapter('H1', 1, `sha256:${'a'.repeat(65)}`, 'Q1')]],
    ['revision 大写十六进制', [chapter('H1', 1, `sha256:${'A'.repeat(64)}`, 'Q1')]],
    ['章节为 null', [null]],
    ['章节为数组', [[]]],
    ['章节为字符串', ['H1']],
    ['章节缺章号', [{ order: 1, revisionId: REV_A, text: 'Q1' }]],
    ['稀疏 chapters', (() => { const list = [chapter('H1', 1, REV_A, 'Q1')]; list.length = 2; return list; })()],
    ['arraylike chapters', { 0: chapter('H1', 1, REV_A, 'Q1'), length: 1 }],
  ];
  for (const [label, chaptersValue] of badChapters) {
    assertFailure(traceLineImpact(makeInput({ ...base, chapters: chaptersValue })), 'invalid', label);
  }

  // 章节与 edited 的未声明额外字段忽略，不影响结果。
  const extraOk = expectOk(makeInput({
    chapters: [{ ...chapter('H1', 1, REV_A, 'Q1'), branchId: 'OTHER', title: '忽略', note: 'IGNORED' }],
    edited: { chapterId: 'H1', order: 1, revisionId: REV_A, note: 'IGNORED' },
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: null }),
    ])]),
  }), 'L15-额外字段');
  assert.equal(extraOk.lines[0].steps[0].check, 'unique');
  assertNoEcho(extraOk, ['OTHER', 'IGNORED', '忽略'], 'L15-额外字段');
});

/* ------------------------------------------------------------------ */
/* L16 输出白名单与无回显                                              */
/* ------------------------------------------------------------------ */

test('L16 输出白名单与无回显：不返回标题/progress/待办内容/原句/章号/修订；投毒额外备注不被读取', () => {
  const text = 'AAA SECRET-Q1 BBB\nSECRET-Q2 CCC';
  const chapters = [chapter('SECRET-H-1', 1, REV_A, text)];
  const lines = [
    makeLine('LINE-SECRET-1', 'TITLE-SECRET-1', [
      makeCheckpoint({
        branchId: 'M-SECRET-1', chapterOrder: 1, basis: basis('SECRET-H-1', REV_A, 'SECRET-Q1'),
        progress: 'PROGRESS-SECRET-1', pending: ['PENDING-SECRET-1'],
      }),
    ]),
    makeLine('LINE-SECRET-2', 'TITLE-SECRET-2', [
      makeCheckpoint({
        branchId: 'M-SECRET-1', chapterOrder: 1, basis: basis('SECRET-H-1', REV_A, 'SECRET-Q2'),
        progress: 'PROGRESS-SECRET-2', pending: null,
      }),
    ]),
  ];
  const input = makeInput({
    versionId: 'V-SECRET-1',
    expectedVersionId: 'V-SECRET-1',
    projectId: 'P-SECRET-1',
    branchId: 'M-SECRET-1',
    edited: { chapterId: 'SECRET-H-1', order: 1, revisionId: REV_A },
    chapters,
    ledger: makeLedger('P-SECRET-1', lines),
  });
  const result = expectOk(input, 'L16');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [{ index: 0, check: 'unique', point: { offset: 4, line: 1 } }],
        latestIndex: 0,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 1,
        steps: [{ index: 0, check: 'unique', point: { offset: 18, line: 2 } }],
        latestIndex: 0,
        pending: 'unknown',
        needsCheck: false,
      },
    ],
  });

  // 逐层严格白名单：结果只允许这些键（point 的 line 是偏移行号，不是故事线）。
  const keys = new Set();
  const walk = node => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const key of Object.keys(node)) {
      keys.add(key);
      walk(node[key]);
    }
  };
  walk(result);
  assert.deepEqual([...keys].sort(), ALL_SUCCESS_KEYS, '成功结果只允许契约列出的键');
  for (const key of [
    'id', 'title', 'progress', 'quote', 'text', 'chapterId', 'revisionId', 'branchId', 'projectId',
    'versionId', 'edited', 'chapters', 'ledger', 'note', 'message', 'body', 'status', 'source',
    'lineId', 'pendingItems', 'pendingText', 'background', 'noteToWriter',
  ]) {
    assert.equal(keys.has(key), false, `成功结果不应含键 ${key}`);
  }
  assertNoEcho(result, [
    'SECRET', 'TITLE-', 'PROGRESS-', 'PENDING-', 'LINE-', 'sha256', 'AAA ', 'BBB', 'CCC', 'Q1', 'Q2', 'T0',
  ], 'L16');

  // 失败只给 {ok:false, code}，不回显任何输入内容或异常/原因文本。
  const versionFail = traceLineImpact({ versionId: 'V-SECRET-1', expectedVersionId: 'V-OTHER-SECRET' });
  assertFailure(versionFail, 'version', 'L16-version');
  assertNoEcho(versionFail, ['SECRET', 'V-OTHER', 'sha256', 'message', 'reason'], 'L16-version');

  const staleFail = traceLineImpact(makeInput({
    versionId: 'V-SECRET-1',
    expectedVersionId: 'V-SECRET-1',
    projectId: 'P-SECRET-1',
    branchId: 'M-SECRET-1',
    edited: { chapterId: 'SECRET-H-1', order: 1, revisionId: REV_A },
    chapters,
    ledger: makeLedger('P-OTHER-SECRET', lines),
  }));
  assertFailure(staleFail, 'stale', 'L16-stale');
  assertNoEcho(staleFail, ['SECRET', 'P-OTHER', 'sha256', 'message', 'reason'], 'L16-stale');

  const invalidFail = traceLineImpact(makeInput({
    versionId: 'V-SECRET-1',
    expectedVersionId: 'V-SECRET-1',
    projectId: 'P-SECRET-1',
    branchId: 'M-SECRET-1',
    edited: { chapterId: 'SECRET-H-1', order: 1, revisionId: REV_A },
    chapters,
    ledger: makeLedger('P-SECRET-1', [makeLine('LINE-SECRET-1', 'TITLE-SECRET-1', [
      makeCheckpoint({
        branchId: 'M-SECRET-1', chapterOrder: 1, basis: basis('SECRET-H-1', REV_A, 'SECRET-Q1'),
        progress: 'PROGRESS-SECRET-1', pending: 'bad',
      }),
    ])]),
  }));
  assertFailure(invalidFail, 'invalid', 'L16-invalid');
  assertNoEcho(invalidFail, ['SECRET', 'TITLE-', 'PENDING-', 'sha256', 'message', 'reason'], 'L16-invalid');

  // 未声明的额外字段（含 getter）不读取、不回显、不改变结果；数组额外属性同样不解读。
  let extraReads = 0;
  const poison = () => {
    extraReads += 1;
    return 'POISON-VALUE';
  };
  const clean = makeInput();
  for (const [target, key] of [
    [clean, 'note'],
    [clean, 'title'],
    [clean, 'message'],
    [clean.edited, 'note'],
    [clean.chapters[0], 'note'],
    [clean.chapters[0], 'title'],
    [clean.ledger, 'note'],
    [clean.ledger.lines[0], 'note'],
    [clean.ledger.lines[0].checkpoints[0], 'note'],
    [clean.ledger.lines[0].checkpoints[0].basis, 'note'],
  ]) {
    Object.defineProperty(target, key, { enumerable: true, configurable: true, get: poison });
  }
  clean.chapters.extra = 'POISON-ARRAY';
  clean.ledger.lines.extra = 'POISON-ARRAY';
  clean.edited.extra = 'POISON-EDIT';
  const cleanResult = traceLineImpact(clean);
  assertSuccessShape(cleanResult, 'L16-poison');
  assert.deepEqual(cleanResult, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });
  assert.equal(extraReads, 0, '未声明的额外字段（含 getter）不得被读取');
  assertNoEcho(cleanResult, ['POISON'], 'L16-poison');
});

/* ------------------------------------------------------------------ */
/* L17 冻结输入、不变性、无缓存与结果独立                              */
/* ------------------------------------------------------------------ */

test('L17 冻结输入、不变性、无缓存与结果独立：不改输入、不跨调用记忆、返回新对象', () => {
  const input = makeInput({
    chapters: [chapter('H1', 1, REV_A, 'Q1\nQ2'), chapter('H2', 2, REV_B, 'Q3')],
    edited: { chapterId: 'H1', order: 1, revisionId: REV_A },
    throughOrder: 2,
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q1'), pending: ['p'] }),
      makeCheckpoint({ chapterOrder: 2, basis: basis('H2', REV_B, 'Q3'), pending: [] }),
    ])]),
  });
  const expected = {
    ok: true,
    lines: [{
      index: 0,
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      ],
      latestIndex: 1,
      pending: 'none',
      needsCheck: false,
    }],
  };
  const snapshot = structuredClone(input);
  deepFreeze(input);
  const first = traceLineImpact(input);
  assert.deepEqual(first, expected);
  assert.deepEqual(input, snapshot, '冻结输入未被改写');
  const second = traceLineImpact(input);
  assert.deepEqual(second, expected);
  assert.deepEqual(input, snapshot);

  // 每次调用返回新结果；结果各层都不引用输入容器。
  assert.notEqual(first, second);
  assert.notEqual(first.lines, second.lines);
  assert.notEqual(first.lines[0], second.lines[0]);
  assert.notEqual(first.lines[0].steps, second.lines[0].steps);
  assert.notEqual(first.lines[0].steps[0], second.lines[0].steps[0]);
  assert.notEqual(first.lines[0].steps[0].point, second.lines[0].steps[0].point);
  assert.notEqual(first.lines, input.ledger.lines);
  assert.notEqual(first.lines[0].steps, input.ledger.lines[0].checkpoints);

  // 改写返回值不影响输入或后续调用。
  first.lines[0].steps[0].check = 'missing';
  first.lines[0].steps[0].point.offset = 999;
  first.lines[0].steps.push({ index: 9, check: 'missing', point: null });
  first.lines.push({ index: 9, steps: [], latestIndex: 0, pending: 'none', needsCheck: false });
  assert.deepEqual(input, snapshot, '改写返回值后输入仍未变');
  assert.deepEqual(second, expected, '已有结果不被后续改写污染');
  assert.deepEqual(traceLineImpact(input), expected, '再次调用仍得原结果');

  // 无缓存：同一可变输入改动正文/修订/pending 后，结论随输入变化，恢复后回到原结果。
  const mutable = structuredClone(input);
  assert.deepEqual(traceLineImpact(mutable), expected);
  mutable.chapters[0].text = 'Q9';
  assert.deepEqual(traceLineImpact(mutable), {
    ok: true,
    lines: [{
      index: 0,
      steps: [
        { index: 0, check: 'missing', point: null },
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      ],
      latestIndex: 1,
      pending: 'none',
      needsCheck: true,
    }],
  }, '改动正文后结论随输入变化');
  mutable.chapters[0].text = 'Q1\nQ2';
  assert.deepEqual(traceLineImpact(mutable), expected, '恢复正文后恢复原结果');
  mutable.ledger.lines[0].checkpoints[1].pending = ['now-open'];
  assert.equal(traceLineImpact(mutable).lines[0].pending, 'open', '末项 pending 变化立即反映');
  mutable.ledger.lines[0].checkpoints[1].pending = null;
  assert.equal(traceLineImpact(mutable).lines[0].pending, 'unknown');
  mutable.chapters[1].revisionId = REV_C;
  const staleLast = traceLineImpact(mutable);
  assert.deepEqual(staleLast.lines[0].steps[1], { index: 1, check: 'stale', point: null });
  assert.equal(staleLast.lines[0].pending, 'unverified');
  assert.equal(staleLast.lines[0].needsCheck, true);
});

/* ------------------------------------------------------------------ */
/* L18 异常安全与普通对象根                                            */
/* ------------------------------------------------------------------ */

test('L18 异常安全与普通对象根：原始值/类实例/继承根/抛错 getter/代理一律安全 invalid；空原型根可用', () => {
  const base = makeInput();
  const weird = [
    undefined, null, 0, 1, 'V1', true, false, Symbol('s'), 1n, [], [null],
    new Date(0), new Map(), new Set(), /x/u, () => base, Object.create({}),
    new (class Input { constructor() { Object.assign(this, base); } })(),
  ];
  for (const [index, value] of weird.entries()) {
    let result;
    assert.doesNotThrow(() => { result = traceLineImpact(value); }, `weird-${index} 不得抛原生异常`);
    assertFailure(result, 'invalid', `weird-${index}`);
  }

  // 空原型根（自身字段）可用。
  const nullRoot = Object.create(null);
  Object.assign(nullRoot, makeInput());
  const nullResult = traceLineImpact(nullRoot);
  assertSuccessShape(nullResult, 'L18-null-root');
  assert.deepEqual(nullResult, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });

  // 继承字段的根（无自身键）invalid。
  assertFailure(traceLineImpact(Object.create(base)), 'invalid', '继承根');

  // 声明的字段 getter 抛错：不向调用方抛异常，统一 invalid。
  const throwingKey = (object, key) => {
    Object.defineProperty(object, key, {
      enumerable: true,
      configurable: true,
      get() { throw new Error(`BOOM-${key}`); },
    });
    return object;
  };
  const nestedGetterInputs = [
    ['chapter.text', () => { const input = makeInput(); throwingKey(input.chapters[0], 'text'); return input; }],
    ['chapter.order', () => { const input = makeInput(); throwingKey(input.chapters[0], 'order'); return input; }],
    ['edited.order', () => { const input = makeInput(); throwingKey(input.edited, 'order'); return input; }],
    ['ledger.version', () => { const input = makeInput(); throwingKey(input.ledger, 'version'); return input; }],
    ['ledger.lines', () => { const input = makeInput(); throwingKey(input.ledger, 'lines'); return input; }],
    ['line.id', () => { const input = makeInput(); throwingKey(input.ledger.lines[0], 'id'); return input; }],
    ['line.checkpoints', () => { const input = makeInput(); throwingKey(input.ledger.lines[0], 'checkpoints'); return input; }],
    ['checkpoint.branchId', () => { const input = makeInput(); throwingKey(input.ledger.lines[0].checkpoints[0], 'branchId'); return input; }],
    ['checkpoint.pending', () => { const input = makeInput(); throwingKey(input.ledger.lines[0].checkpoints[0], 'pending'); return input; }],
    ['checkpoint.basis', () => { const input = makeInput(); throwingKey(input.ledger.lines[0].checkpoints[0], 'basis'); return input; }],
    ['basis.quote', () => { const input = makeInput(); throwingKey(input.ledger.lines[0].checkpoints[0].basis, 'quote'); return input; }],
    ['basis.chapterId', () => { const input = makeInput(); throwingKey(input.ledger.lines[0].checkpoints[0].basis, 'chapterId'); return input; }],
  ];
  const failures = [];
  for (const [label, build] of nestedGetterInputs) {
    let result;
    assert.doesNotThrow(() => { result = traceLineImpact(build()); }, `${label} getter 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
    failures.push(result);
  }
  for (const [label, makeInputWithGetter] of [
    ['root.versionId', () => throwingKey(makeInput(), 'versionId')],
    ['root.expectedVersionId', () => throwingKey(makeInput(), 'expectedVersionId')],
    ['root.projectId', () => throwingKey(makeInput(), 'projectId')],
    ['root.chapters', () => throwingKey(makeInput(), 'chapters')],
    ['root.edited', () => throwingKey(makeInput(), 'edited')],
    ['root.ledger', () => throwingKey(makeInput(), 'ledger')],
  ]) {
    let result;
    assert.doesNotThrow(() => { result = traceLineImpact(makeInputWithGetter()); }, `${label} getter 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
    failures.push(result);
  }

  // 代理/撤销代理：读取原型或 own 属性时抛错，都按坏输入处理。
  const throwingProxy = new Proxy({}, { get() { throw new Error('BOOM-PROXY'); } });
  const throwingProtoProxy = new Proxy({}, { getPrototypeOf() { throw new Error('BOOM-PROTO'); } });
  const revocable = Proxy.revocable(makeInput(), {});
  revocable.revoke();
  const proxyInput = new Proxy(makeInput(), { get() { throw new Error('BOOM-GET'); } });
  for (const [label, value] of [
    ['抛错 Proxy', throwingProxy],
    ['getPrototypeOf 抛错 Proxy', throwingProtoProxy],
    ['撤销 Proxy', revocable.proxy],
    ['get 抛错 Proxy', proxyInput],
  ]) {
    let result;
    assert.doesNotThrow(() => { result = traceLineImpact(value); }, `${label} 不得抛原生异常`);
    assertFailure(result, 'invalid', label);
    failures.push(result);
  }

  // 失败结果不得泄漏异常文本、栈或输入内容。
  for (const failure of failures) {
    const serialized = JSON.stringify(failure);
    for (const marker of ['BOOM', 'Error', 'at ', 'CANARY', 'P0', 'H1', 'sha256', 'line-impact']) {
      assert.equal(serialized.includes(marker), false, `失败结果不得回显 ${JSON.stringify(marker)}`);
    }
  }

  // 版本键只读取一次：即使 getter 每次返回不同值，也按首次读到的值判定。
  let versionReads = 0;
  const toggling = makeInput();
  Object.defineProperty(toggling, 'versionId', {
    enumerable: true,
    configurable: true,
    get() {
      versionReads += 1;
      return versionReads === 1 ? VERSION : 'V2-DIFFERENT';
    },
  });
  const toggleResult = traceLineImpact(toggling);
  assertSuccessShape(toggleResult, 'L18-version-once');
  assert.equal(toggleResult.lines[0].pending, 'unknown');
  assert.equal(versionReads, 1, '版本键只读一次，不因重复读取改变判定');
});

/* ------------------------------------------------------------------ */
/* L19 保留标识按普通字符串处理                                        */
/* ------------------------------------------------------------------ */

test('L19 保留标识按普通字符串处理：__proto__/constructor 可作章节、支线、作品与线 id，不污染原型、不串行', () => {
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort();
  const chapters = [
    chapter('__proto__', 1, REV_A, 'Q1\nQ2'),
    chapter('constructor', 2, REV_B, 'Q3'),
  ];
  const lines = [
    makeLine('constructor', 'T', [
      makeCheckpoint({ branchId: 'constructor', chapterOrder: 1, basis: basis('__proto__', REV_A, 'Q1'), pending: null }),
      makeCheckpoint({ branchId: 'constructor', chapterOrder: 2, basis: basis('constructor', REV_B, 'Q3'), pending: ['p'] }),
    ]),
    makeLine('Lproto', 'T', [
      makeCheckpoint({ branchId: 'constructor', chapterOrder: 1, basis: basis('__proto__', REV_A, 'Q2'), pending: [] }),
    ]),
    makeLine('hasOwnProperty', 'T', [
      makeCheckpoint({ branchId: 'constructor', chapterOrder: 1, basis: basis('toString', REV_A, 'Q1'), pending: [] }),
    ]),
    // 别支同号，按 branchId 排除。
    makeLine('toString', 'T', [
      makeCheckpoint({ branchId: '__proto__', chapterOrder: 1, basis: basis('__proto__', REV_A, 'Q1'), pending: null }),
    ]),
  ];
  const result = expectOk(makeInput({
    projectId: '__proto__',
    branchId: 'constructor',
    edited: { chapterId: '__proto__', order: 1, revisionId: REV_A },
    throughOrder: 2,
    chapters,
    ledger: makeLedger('__proto__', lines),
  }), 'L19');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 1,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 1,
        steps: [{ index: 0, check: 'unique', point: { offset: 3, line: 2 } }],
        latestIndex: 0,
        pending: 'none',
        needsCheck: false,
      },
      {
        index: 2,
        steps: [{ index: 0, check: 'unavailable', point: null }],
        latestIndex: 0,
        pending: 'unverified',
        needsCheck: true,
      },
    ],
  });
  assert.equal(({}).polluted, undefined, '不得把结果写到普通对象原型上');
  assert.equal(({}).constructor, Object, '普通对象的 constructor 不应被编号污染');
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), protoBefore, 'Object.prototype 不得被改动');

  // 另一种保留名组合：branchId 为 __proto__、projectId 为 constructor、章节为 toString。
  const other = expectOk(makeInput({
    projectId: 'constructor',
    branchId: '__proto__',
    edited: { chapterId: 'toString', order: 1, revisionId: REV_A },
    chapters: [chapter('toString', 1, REV_A, 'Q1')],
    ledger: makeLedger('constructor', [makeLine('constructor', 'T', [
      makeCheckpoint({ branchId: '__proto__', chapterOrder: 1, basis: basis('toString', REV_A, 'Q1'), pending: null }),
    ])]),
  }), 'L19-other');
  assert.deepEqual(other, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
      latestIndex: 0,
      pending: 'unknown',
      needsCheck: false,
    }],
  });

  // 重复的保留名同样按重复身份 invalid，不因特殊键名放行。
  assertFailure(traceLineImpact(makeInput({
    projectId: '__proto__',
    branchId: 'constructor',
    edited: { chapterId: '__proto__', order: 1, revisionId: REV_A },
    chapters: [chapter('__proto__', 1, REV_A, 'Q1'), chapter('__proto__', 2, REV_B, 'Q2')],
    ledger: makeLedger('__proto__', lines),
  })), 'invalid', '重复 __proto__ 章节');
  assertFailure(traceLineImpact(makeInput({
    projectId: '__proto__',
    branchId: 'constructor',
    edited: { chapterId: '__proto__', order: 1, revisionId: REV_A },
    chapters,
    ledger: makeLedger('__proto__', [
      makeLine('Lproto', 'T', [makeCheckpoint({ branchId: 'constructor', chapterOrder: 1, basis: basis('__proto__', REV_A, 'Q1') })]),
      makeLine('Lproto', 'T2', [makeCheckpoint({ branchId: 'constructor', chapterOrder: 1, basis: basis('__proto__', REV_A, 'Q2') })]),
    ]),
  })), 'invalid', '重复线 id');
  // 047 台账的故事线 id 有自己的形状（须字母数字开头），与 chapterId/branchId/projectId 的普通编号不同；
  // 线 id 为 '__proto__' 由原解析器按形状拒绝，而不是按对象原型键处理。
  assertFailure(traceLineImpact(makeInput({
    projectId: '__proto__',
    branchId: 'constructor',
    edited: { chapterId: '__proto__', order: 1, revisionId: REV_A },
    chapters,
    ledger: makeLedger('__proto__', [
      makeLine('__proto__', 'T', [makeCheckpoint({ branchId: 'constructor', chapterOrder: 1, basis: basis('__proto__', REV_A, 'Q1') })]),
    ]),
  })), 'invalid', 'line id 形状（下划线开头）');
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), protoBefore, '失败调用同样不得改动 Object.prototype');
});

/* ------------------------------------------------------------------ */
/* L20 160 个合成章切片                                                */
/* ------------------------------------------------------------------ */

test('L20 160 个合成章切片：乱序章、上下界截断、别支排除、步数/原下标/位置/末项/pending 全部可核对', () => {
  const chapterCount = 160;
  const editedOrder = 40;
  const throughOrder = 150;
  const chapters = Array.from({ length: chapterCount }, (_, index) => {
    const order = index + 1;
    return chapter(`H${order}`, order, revOf(order), `T${order}\nQ${order}\nU${order}`);
  }).reverse();
  const checkpoints = [];
  for (let order = 1; order <= chapterCount; order += 1) {
    const early = order < editedOrder;
    const future = order > throughOrder;
    // 本支线接点：edited.order..throughOrder 唯一；范围外故意用错修订，若被误纳入会 stale 并污染 needsCheck。
    checkpoints.push(makeCheckpoint({
      branchId: 'M1',
      chapterOrder: order,
      basis: basis(`H${order}`, early || future ? REV_A : revOf(order), `Q${order}`),
      progress: future ? 'FUTURE-PROGRESS' : 'P',
      pending: order === throughOrder ? ['待复核'] : (future ? ['FUTURE-PENDING'] : (early ? ['EARLY'] : null)),
    }));
    // 别支接点：与 M1 同号同依据；若被纳入会改变步数、末项与 pending。
    checkpoints.push(makeCheckpoint({
      branchId: 'M2',
      chapterOrder: order,
      basis: basis(`H${order}`, revOf(order), `Q${order}`),
      progress: 'OTHER',
      pending: order === throughOrder ? [] : ['OTHER'],
    }));
  }
  const lines = [
    makeLine('L1', 'TITLE-160', checkpoints),
    // 只有别支在 edited.order 有接点 → 不选。
    makeLine('L0', 'TITLE-0', [
      makeCheckpoint({
        branchId: 'M2', chapterOrder: editedOrder,
        basis: basis(`H${editedOrder}`, revOf(editedOrder), `Q${editedOrder}`), pending: ['OTHER'],
      }),
    ]),
  ];
  const input = makeInput({
    edited: { chapterId: `H${editedOrder}`, order: editedOrder, revisionId: revOf(editedOrder) },
    throughOrder,
    chapters,
    ledger: makeLedger('P0', lines),
  });
  assert.equal(chapters.length, 160);

  const result = expectOk(input, 'L20');
  const expectedSteps = Array.from({ length: throughOrder - editedOrder + 1 }, (_, stepIndex) => {
    const order = editedOrder + stepIndex;
    return {
      index: 2 * (order - 1),
      check: 'unique',
      point: { offset: String(order).length + 2, line: 2 },
    };
  });
  assert.deepEqual(result, {
    ok: true,
    lines: [{
      index: 0,
      steps: expectedSteps,
      latestIndex: 2 * (throughOrder - 1),
      pending: 'open',
      needsCheck: false,
    }],
  });
  assert.equal(expectedSteps.length, 111, '40..150 含两端共 111 步');
  assert.deepEqual(
    result.lines[0].steps.map(step => step.index),
    Array.from({ length: 111 }, (_, stepIndex) => 2 * (editedOrder + stepIndex - 1)),
    '步骤仅取同支线 M1，并按 chapterOrder 升序保留接点原下标',
  );
  assert.equal(result.lines[0].latestIndex, 298, '末项为 M1 order 150 的原下标');
  assert.equal(result.lines[0].pending, 'open', '末项 pending 有项；不借别支 order 150 的 []');

  // 未来、范围外接点、别支、标题、progress、待办正文都不出现在结果里。
  assertNoEcho(result, ['FUTURE', 'EARLY', 'OTHER', 'TITLE-', '待复核', 'Q151', 'Q150', 'H150', 'progress'], 'L20');
});

/* ------------------------------------------------------------------ */
/* L21 stale 矩阵                                                      */
/* ------------------------------------------------------------------ */

test('L21 stale 矩阵：作品不符、edited 不在范围或章号/序/修订不一致整份 stale；checkpoint 过期只在步骤内报 stale', () => {
  // ledger.projectId 与请求不符（不同作品、大小写、内部空格）→ stale。
  for (const [label, projectId] of [['不同作品', 'P1'], ['大小写不同', 'p0'], ['内部空格不同', 'P 0']]) {
    assertFailure(
      traceLineImpact(makeInput({ ledger: makeLedger(projectId, makeInput().ledger.lines) })),
      'stale',
      label,
    );
  }

  // edited 不在范围/与当前章号、序、修订不一致。
  const base = makeInput({ chapters: [chapter('H1', 1, REV_A, 'Q1')] });
  assertFailure(traceLineImpact({ ...base, edited: { chapterId: 'H9', order: 1, revisionId: REV_A } }), 'stale', '章号不存在');
  assertFailure(traceLineImpact({ ...base, edited: { chapterId: 'H1', order: 2, revisionId: REV_A } }), 'stale', '章序不符');
  assertFailure(traceLineImpact({ ...base, edited: { chapterId: 'H1', order: 1, revisionId: REV_B } }), 'stale', '修订不符');
  assertFailure(traceLineImpact({ ...base, throughOrder: 0 }), 'invalid', 'throughOrder 0 属于结构坏');

  // 拟修改章在截止之后：即使章存在、台账为空，也 stale。
  const withFuture = makeInput({
    chapters: [chapter('H1', 1, REV_A, 'Q1'), chapter('H2', 2, REV_B, 'Q2'), chapter('H3', 3, REV_C, 'Q3')],
    edited: { chapterId: 'H3', order: 3, revisionId: REV_C },
    throughOrder: 2,
    ledger: makeLedger('P0', []),
  });
  assertFailure(traceLineImpact(withFuture), 'stale', 'edited 在截止之后');

  // 即使没有任何选中线（或台账为空），过期请求也整份 stale。
  assertFailure(traceLineImpact(makeInput({
    ledger: makeLedger('P0', []),
    edited: { chapterId: 'H9', order: 1, revisionId: REV_A },
  })), 'stale', '无命中但 edited 过期');
  assertFailure(traceLineImpact(makeInput({
    ledger: makeLedger('P1', []),
    edited: { chapterId: 'H9', order: 1, revisionId: REV_A },
  })), 'stale', '无命中的过期请求');

  // 有效请求下，checkpoint 依据过期只在该步报 stale，不使整份失败。
  const stepStale = expectOk(makeInput({
    chapters: [chapter('H1', 1, REV_B, 'Q7 S5')],
    edited: { chapterId: 'H1', order: 1, revisionId: REV_B },
    ledger: makeLedger('P0', [makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H1', REV_A, 'Q7 S5'), pending: null }),
    ])]),
  }), 'L21-步骤过期');
  assert.deepEqual(stepStale, {
    ok: true,
    lines: [{
      index: 0,
      steps: [{ index: 0, check: 'stale', point: null }],
      latestIndex: 0,
      pending: 'unverified',
      needsCheck: true,
    }],
  });
});

/* ------------------------------------------------------------------ */
/* L22 位置口径复用 locatePreviewBasis                                 */
/* ------------------------------------------------------------------ */

test('L22 位置口径复用 locatePreviewBasis：CRLF/代理对/重叠/首尾空白与 multiple/missing 逐项一致', () => {
  const chapters = [
    chapter('H0', 1, REV_A, 'T😀\r\n甲甲甲'),
    chapter('H1', 2, REV_B, '一\r\n二\r三\n四'),
    chapter('H2', 3, REV_C, 'P04 取牌 \nP04 放牌。'),
    chapter('H3', 4, REV_D, '甲乙甲乙甲'),
  ];
  const lines = [
    makeLine('L1', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H0', REV_A, '甲甲'), pending: null }), // multiple
      makeCheckpoint({ chapterOrder: 2, basis: basis('H1', REV_B, '二\n三'), pending: null }), // unique (2,2)
      makeCheckpoint({ chapterOrder: 3, basis: basis('H2', REV_C, ' 取牌 '), pending: null }), // unique (4,1)
      makeCheckpoint({ chapterOrder: 4, basis: basis('H3', REV_D, '甲乙甲'), pending: null }), // multiple
    ]),
    makeLine('L2', 'T', [
      makeCheckpoint({ chapterOrder: 1, basis: basis('H0', REV_A, '甲甲甲'), pending: ['p'] }), // unique (4,2)
    ]),
  ];
  const result = expectOk(makeInput({
    chapters,
    edited: { chapterId: 'H0', order: 1, revisionId: REV_A },
    throughOrder: 4,
    ledger: makeLedger('P0', lines),
  }), 'L22');
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'multiple', point: null },
          { index: 1, check: 'unique', point: { offset: 2, line: 2 } },
          { index: 2, check: 'unique', point: { offset: 4, line: 1 } },
          { index: 3, check: 'multiple', point: null },
        ],
        latestIndex: 3,
        pending: 'unverified',
        needsCheck: true,
      },
      {
        index: 1,
        steps: [{ index: 0, check: 'unique', point: { offset: 4, line: 2 } }],
        latestIndex: 0,
        pending: 'open',
        needsCheck: false,
      },
    ],
  });

  // 逐项与 047 原定位器对照：直接调用 locatePreviewBasis，把 match/points 映射回本模块结果。
  const probes = [
    { chapterIndex: 0, quote: '甲甲', expectedCheck: 'multiple', expectedPoint: null },
    { chapterIndex: 1, quote: '二\n三', expectedCheck: 'unique', expectedPoint: { offset: 2, line: 2 } },
    { chapterIndex: 2, quote: ' 取牌 ', expectedCheck: 'unique', expectedPoint: { offset: 4, line: 1 } },
    { chapterIndex: 3, quote: '甲乙甲', expectedCheck: 'multiple', expectedPoint: null },
  ];
  for (const [stepPosition, probe] of probes.entries()) {
    const spot = locatePreviewBasis(chapters[probe.chapterIndex].text, probe.quote);
    const mappedCheck = spot.points.length === 0 ? 'missing' : spot.points.length === 1 ? 'unique' : 'multiple';
    assert.equal(spot.match, mappedCheck, `步骤 ${stepPosition}：原定位器 match 与 points 自洽`);
    assert.equal(result.lines[0].steps[stepPosition].check, mappedCheck, `步骤 ${stepPosition}：check 应与原定位器一致`);
    assert.equal(result.lines[0].steps[stepPosition].check, probe.expectedCheck);
    assert.deepEqual(result.lines[0].steps[stepPosition].point, probe.expectedPoint);
    if (spot.points.length === 1) {
      assert.deepEqual(
        result.lines[0].steps[stepPosition].point,
        { offset: spot.points[0].offset, line: spot.points[0].line },
        `步骤 ${stepPosition}：唯一位置应与原定位器一致`,
      );
    } else {
      assert.equal(result.lines[0].steps[stepPosition].point, null, `步骤 ${stepPosition}：非唯一不得给点`);
    }
  }
});

test('L23 台账内嵌编号与请求同样拒绝跨行或控制字符，不能静默漏线', () => {
  for (const ch of ['\u0085', '\u2028', '\u2029']) {
    for (const field of ['projectId', 'branchId', 'chapterId']) {
      const input = structuredClone(makeInput());
      const first = input.ledger.lines[0].checkpoints[0];
      const target = field === 'projectId' ? input.ledger : field === 'branchId' ? first : first.basis;
      target[field] = `X${ch}1`;
      assertFailure(traceLineImpact(input), 'invalid', field);
    }
  }
});
