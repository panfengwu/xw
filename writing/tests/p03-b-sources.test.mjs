/**
 * 并行 03｜B 人物选择：上一拍动作来源（selectActionSources）。
 *
 * 全部使用合成编号与手造 beat / prior / views；不调用模型、不读真实作品或聊天、
 * 不访问网络。这里只核对“候选编号 → 动作来源 → 本拍可见转送下标”的编号请求链，
 * 不代表真实模型效果、动作完成、正文采纳或世界后果。
 *
 * 原函数 outwardForDeliveries 由 044b 提供，本线不改；最后一项用真实 open/record/select/
 * validate 流程对照“本人 did”与“他人 saw”不是同一事实。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectActionSources } from '../dist/domain/action-sources.js';
import {
  openStageScene,
  recordStageBeat,
  selectStageCandidates,
  validateDeliveries,
  outwardForDeliveries,
} from '../dist/domain/actor-stage.js';

const NOW = '2026-01-01T00:00:00.000Z';

/** 合成候选；candidateId 可随时被 beat/record 覆盖，这里只当编号。 */
function candOf(actor, candidateId, outcome, text, extra = {}) {
  return { candidateId, actor, outcome, text, ...extra };
}

/** 合成一行调度结果。 */
function rowOf(actor, status, candidate) {
  return candidate === undefined ? { actor, status } : { actor, status, candidate };
}

/** 合成一拍；默认未撤场、拍次/纪元为 1。 */
function beatOf(rows, selected, overrides = {}) {
  return {
    sceneId: 'scn-b-syn',
    beat: 1,
    epoch: 1,
    createdAt: NOW,
    rows,
    selected,
    withdrawn: false,
    ...overrides,
  };
}

/** 合成一条上一拍请求事实（与 StageSpeechRequestFact 同形的局部结构）。 */
function factOf(actor, candidateId, overrides = {}) {
  return {
    actor,
    status: 'candidate',
    requestVerified: true,
    ...(candidateId === undefined ? {} : { candidateId }),
    perceived: [],
    ...overrides,
  };
}

/** 合成一条本次已核感知（views 原序即传入顺序）。 */
function viewOf(holder, channel, fragment, sourceId, extra = {}) {
  return {
    holder,
    channel,
    fragment,
    basis: '合成依据',
    ...(sourceId === undefined ? {} : { sourceId }),
    ...extra,
  };
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

test('B1 混合选择与重选顺序：纯说/沉默/propose 跳过，selectedIndex 保持 selected 原序', () => {
  const rows = [
    rowOf('P01', 'candidate', candOf('P01', 'c-pure', 'speak', 'X11')),
    rowOf('P02', 'candidate', candOf('P02', 'c-act1', 'act', 'M66')),
    rowOf('P03', 'candidate', candOf('P03', 'c-silent', 'silent', '')),
    rowOf('P04', 'candidate', candOf('P04', 'c-with', 'speak', 'X22', { actionText: 'M67' })),
    rowOf('P05', 'candidate', candOf('P05', 'c-propose', 'propose', 'X33')),
    rowOf('P06', 'candidate', candOf('P06', 'c-act2', 'act', 'M68')),
  ];
  // 选用顺序与派发行顺序不同：只认 selected 的最终顺序，selectedIndex 是它在 selected 里的原序。
  const selected = ['c-with', 'c-pure', 'c-act2', 'c-act1', 'c-silent', 'c-propose'];
  const prior = [
    factOf('P01', 'c-pure'),
    factOf('P03', 'c-silent'),
    factOf('P04', 'c-with'),
    factOf('P05', 'c-propose'),
    factOf('P06', 'c-act2'),
    // P02（c-act1）没有已核请求事实：动作仍在，来源 unknown。
  ];
  const views = [
    viewOf('P03', 'saw', 'M67', 'c-with'), // 0
    viewOf('P02', 'heard', 'X22', 'c-with'), // 1 听，不算 saw
    viewOf('P03', 'saw', 'M68', 'c-act2'), // 2
    viewOf('P04', 'saw', 'M66', 'c-act1'), // 3
    viewOf('P05', 'heard', 'X11', 'c-pure'), // 4 纯说没有动作项
    viewOf('P06', 'saw', 'M68', 'c-act2'), // 5
  ];

  assert.deepEqual(selectActionSources(beatOf(rows, selected), prior, views), [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [0] },
    { selectedIndex: 2, form: 'act', origin: 'verified', viewIndexes: [2, 5] },
    { selectedIndex: 3, form: 'act', origin: 'unknown', viewIndexes: [3] },
  ]);
});

test('B2 被打断的发言与同刻动作：话被截断只列动作 saw，动作项仍为 with_speech', () => {
  const rows = [
    rowOf('P01', 'candidate', candOf('P01', 'c-cut', 'speak', 'X11X12', { actionText: 'M66' })),
    rowOf('P02', 'candidate', candOf('P02', 'c-act', 'act', 'M68')),
  ];
  const selected = ['c-cut', 'c-act'];
  const prior = [factOf('P01', 'c-cut')]; // P02 的来源未核
  const views = [
    viewOf('P03', 'half_heard', 'X11', 'c-cut'), // 0 发言只出去了前半句
    viewOf('P03', 'saw', 'M66', 'c-cut'), // 1 同刻动作被看见
    viewOf('P04', 'saw', 'M66', 'c-cut'), // 2
    viewOf('P04', 'saw', 'M68', 'c-act'), // 3
    viewOf('P05', 'told', 'X11', 'c-cut'), // 4 转告既不是 saw，也不属于动作
  ];

  assert.deepEqual(selectActionSources(beatOf(rows, selected), prior, views), [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [1, 2] },
    { selectedIndex: 1, form: 'act', origin: 'unknown', viewIndexes: [3] },
  ]);
});

test('B3 两人同字不同来源：同文动作按候选 ID 归属，不按片段文字合并', () => {
  const rows = [
    rowOf('P01', 'candidate', candOf('P01', 'c-a', 'act', 'M66')),
    rowOf('P02', 'candidate', candOf('P02', 'c-b', 'act', 'M66')),
  ];
  const selected = ['c-b', 'c-a']; // 反序选用
  const prior = [factOf('P01', 'c-a'), factOf('P02', 'c-b')];
  const views = [
    viewOf('P03', 'saw', 'M66', 'c-a'), // 0
    viewOf('P04', 'saw', 'M66', 'c-b'), // 1
    viewOf('P03', 'saw', 'M66', 'c-b'), // 2
    viewOf('P05', 'saw', 'M66'), // 3 缺 sourceId：不能按同字认领
    viewOf('P06', 'saw', 'M66', 'c-other'), // 4 另一个来源：不能按同字认领
    viewOf('P07', 'saw', 'M67', 'c-a'), // 5 片段不同但 sourceId 精确匹配；完整性由 validateDeliveries 保证
    viewOf('P08', 'heard', 'M66', 'c-a'), // 6 不是 saw
  ];

  assert.deepEqual(selectActionSources(beatOf(rows, selected), prior, views), [
    { selectedIndex: 0, form: 'act', origin: 'verified', viewIndexes: [1, 2] },
    { selectedIndex: 1, form: 'act', origin: 'verified', viewIndexes: [0, 5] },
  ]);
});

test('B4 同刻说做实际只转话：动作项保留且 viewIndexes 为空，不串入别的动作或 raw args', () => {
  const rows = [
    rowOf('P01', 'candidate', candOf('P01', 'c-with', 'speak', 'X11', { actionText: 'M66' })),
    rowOf('P02', 'candidate', candOf('P02', 'c-act', 'act', 'M68')),
  ];
  const selected = ['c-with', 'c-act'];
  const prior = [factOf('P01', 'c-with'), factOf('P02', 'c-act')];
  const views = [
    viewOf('P03', 'heard', 'X11', 'c-with'), // 0 只转话
    viewOf('P04', 'half_heard', 'X11', 'c-with'), // 1 只转话（半句）
    viewOf('P03', 'saw', 'M68', 'c-act'), // 2 另一个动作的 saw
    viewOf('P05', 'saw', 'M66', 'c-act'), // 3 同字不同来源：归 c-act，不归 c-with
    viewOf('P06', 'heard', 'X11', 'c-with', {
      rawArgs: { channel: 'saw', fragment: 'M66', sourceId: 'c-with' },
    }), // 4 raw args 不参与判断
    viewOf('P07', 'saw', 'M66', undefined, { rawArgs: { sourceId: 'c-with' } }), // 5 没有顶层 sourceId，不认领
  ];

  assert.deepEqual(selectActionSources(beatOf(rows, selected), prior, views), [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [] },
    { selectedIndex: 1, form: 'act', origin: 'verified', viewIndexes: [2, 3] },
  ]);
});

test('B5 同一动作多接收者：全部 saw 原序下标列入，升序、不去重、按渠道过滤', () => {
  const rows = [rowOf('P01', 'candidate', candOf('P01', 'c-multi', 'act', 'M66'))];
  const prior = [factOf('P01', 'c-multi')];
  const views = [
    viewOf('P03', 'saw', 'M66', 'c-multi'), // 0
    viewOf('P04', 'saw', 'M66', 'c-multi'), // 1
    viewOf('P05', 'saw', 'M66', 'c-multi'), // 2
    viewOf('P03', 'told', 'M66', 'c-multi'), // 3 转告不是看见
    viewOf('P03', 'saw', 'M66', 'c-multi'), // 4 同一接收人再次出现：按原序保留，不去重
    viewOf('P06', 'saw', 'M66', 'c-other'), // 5 另一来源
  ];

  assert.deepEqual(selectActionSources(beatOf(rows, ['c-multi']), prior, views), [
    { selectedIndex: 0, form: 'act', origin: 'verified', viewIndexes: [0, 1, 2, 4] },
  ]);
});

test('B6 错人/错号/未核/状态不符/非严格 true：一律 unknown，另一人的已核请求不代签', () => {
  const actors = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06'];
  const rows = actors.map((actor, index) => rowOf(actor, 'candidate', candOf(actor, `c-${index + 1}`, 'act', `M${index + 1}`)));
  const selected = ['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6'];
  const prior = [
    factOf('P99', 'c-1'), // 同候选号、错人
    factOf('P02', 'c-2-old'), // 同人、错号
    factOf('P01', 'c-2'), // 另一人的已核请求：不能替 P02 代签
    factOf('P03', 'c-3', { requestVerified: false }), // 同人同号，但请求未核
    factOf('P04', 'c-4', { status: 'unverified' }), // 状态不符
    factOf('P04', 'c-4', { status: 'failed' }), // 失败行不算
    factOf('P05', 'c-5', { requestVerified: 'true' }), // 非严格 true
    factOf('P06', 'c-6'), // 对照：唯一完全匹配
    factOf('P01', 'c-6'), // 另一人的已核请求：既不代签也不影响 P06 的唯一匹配
  ];
  const views = selected.map((id, index) => viewOf(`R${index + 1}`, 'saw', `M${index + 1}`, id));

  assert.deepEqual(selectActionSources(beatOf(rows, selected), prior, views), [
    { selectedIndex: 0, form: 'act', origin: 'unknown', viewIndexes: [0] },
    { selectedIndex: 1, form: 'act', origin: 'unknown', viewIndexes: [1] },
    { selectedIndex: 2, form: 'act', origin: 'unknown', viewIndexes: [2] },
    { selectedIndex: 3, form: 'act', origin: 'unknown', viewIndexes: [3] },
    { selectedIndex: 4, form: 'act', origin: 'unknown', viewIndexes: [4] },
    { selectedIndex: 5, form: 'act', origin: 'verified', viewIndexes: [5] },
  ]);
});

test('B7 唯一完全匹配才算 verified：重复匹配、缺号、错号都 unknown，未知来源仍保留动作与 saw', () => {
  const actors = ['P01', 'P02', 'P03', 'P04', 'P05'];
  const rows = actors.map((actor, index) => rowOf(actor, 'candidate', candOf(actor, `c-${index + 1}`, 'act', `M${index + 1}`)));
  const selected = ['c-1', 'c-2', 'c-3', 'c-4', 'c-5'];
  const prior = [
    factOf('P01', 'c-1'),
    factOf('P01', 'c-1'), // 两条完全匹配 → unknown
    // c-2 没有任何事实 → unknown
    factOf('P03', 'c-3'), // 唯一完全匹配
    factOf('P99', 'c-3'), // 错人：不算匹配
    factOf('P03', 'c-3', { status: 'silent' }), // 状态不符：不算匹配
    factOf('P03', 'c-3', { requestVerified: false }), // 未核：不算匹配
    factOf('P04'), // 缺 candidateId
    factOf('P05', 'c-5-wrong'), // 同人错号
    factOf('P05', 'c-5', { status: 'failed' }), // 同号但状态不符
  ];
  const views = [
    viewOf('R1', 'saw', 'M1', 'c-1'), // 0
    viewOf('R3', 'saw', 'M3', 'c-3'), // 1
    viewOf('R4', 'saw', 'M3', 'c-3'), // 2
  ];

  assert.deepEqual(selectActionSources(beatOf(rows, selected), prior, views), [
    { selectedIndex: 0, form: 'act', origin: 'unknown', viewIndexes: [0] },
    { selectedIndex: 1, form: 'act', origin: 'unknown', viewIndexes: [] },
    { selectedIndex: 2, form: 'act', origin: 'verified', viewIndexes: [1, 2] },
    { selectedIndex: 3, form: 'act', origin: 'unknown', viewIndexes: [] },
    { selectedIndex: 4, form: 'act', origin: 'unknown', viewIndexes: [] },
  ]);
});

test('B8 撤换、空结果与未选动作：整拍无回执或空列表', () => {
  const rows = [
    rowOf('P01', 'candidate', candOf('P01', 'c-act', 'act', 'M66')),
    rowOf('P02', 'candidate', candOf('P02', 'c-pure', 'speak', 'X11')),
    rowOf('P03', 'candidate', candOf('P03', 'c-silent', 'silent', '')),
    rowOf('P04', 'candidate', candOf('P04', 'c-propose', 'propose', 'X33')),
  ];
  const prior = [factOf('P01', 'c-act'), factOf('P02', 'c-pure')];
  const views = [viewOf('P05', 'saw', 'M66', 'c-act')];

  // 撤场：行、事实、视图都齐全也不出回执。
  assert.deepEqual(selectActionSources(beatOf(rows, ['c-act'], { withdrawn: true }), prior, views), []);
  // 没有选用任何候选。
  assert.deepEqual(selectActionSources(beatOf(rows, []), prior, views), []);
  // 只选了纯说、沉默、propose：全是非动作。
  assert.deepEqual(selectActionSources(beatOf(rows, ['c-pure', 'c-silent', 'c-propose']), prior, views), []);
  // 行里有 act 候选，但没有被选用：未选动作不列出。
  assert.deepEqual(selectActionSources(beatOf(rows, ['c-pure', 'c-silent']), prior, views), []);
});

test('B9 异常拍整拍无回执：不返回部分结果，也不抛错', () => {
  const goodRow = rowOf('P01', 'candidate', candOf('P01', 'c-good', 'act', 'M66'));
  const prior = [factOf('P01', 'c-good')];
  const views = [viewOf('R1', 'saw', 'M66', 'c-good')];

  // 一个有效动作 + 一个找不到的候选：整拍 []，不能只交前半。
  assert.deepEqual(selectActionSources(beatOf([goodRow], ['c-good', 'c-missing']), prior, views), []);
  // 重复选用（含重复的非动作候选）。
  assert.deepEqual(selectActionSources(beatOf([goodRow], ['c-good', 'c-good']), prior, views), []);
  const pureRow = rowOf('P02', 'candidate', candOf('P02', 'c-pure', 'speak', 'X11'));
  assert.deepEqual(selectActionSources(beatOf([goodRow, pureRow], ['c-pure', 'c-pure']), prior, views), []);
  // 同一个候选 ID 出现在两行：多个匹配。
  const dupRows = [
    goodRow,
    rowOf('P02', 'candidate', candOf('P02', 'c-good', 'act', 'M66')),
  ];
  assert.deepEqual(selectActionSources(beatOf(dupRows, ['c-good']), prior, views), []);
  // 选中的行状态不是 candidate。
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('P01', 'failed', candOf('P01', 'c-good', 'act', 'M66'))], ['c-good']), prior, views),
    [],
  );
  // 行与 candidate.actor 不一致，或 actor 为空 / 只有空白。
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('P02', 'candidate', candOf('P01', 'c-good', 'act', 'M66'))], ['c-good']), prior, views),
    [],
  );
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('', 'candidate', candOf('', 'c-good', 'act', 'M66'))], ['c-good']), prior, views),
    [],
  );
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('P01', 'candidate', candOf('  ', 'c-good', 'act', 'M66'))], ['c-good']), prior, views),
    [],
  );
  // act 没有非空 text（空串或只有空白）：不自洽，不当纯说跳过。
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('P01', 'candidate', candOf('P01', 'c-good', 'act', ''))], ['c-good']), prior, views),
    [],
  );
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('P01', 'candidate', candOf('P01', 'c-good', 'act', '   '))], ['c-good']), prior, views),
    [],
  );
  // speak 的 actionText 类型异常；未知 outcome；空号或非字符串选用号。
  assert.deepEqual(
    selectActionSources(
      beatOf([rowOf('P01', 'candidate', candOf('P01', 'c-good', 'speak', 'X11', { actionText: 42 }))], ['c-good']),
      prior,
      views,
    ),
    [],
  );
  assert.deepEqual(
    selectActionSources(beatOf([rowOf('P01', 'candidate', candOf('P01', 'c-good', 'dance', 'M66'))], ['c-good']), prior, views),
    [],
  );
  assert.deepEqual(selectActionSources(beatOf([goodRow], ['']), prior, views), []);
  assert.deepEqual(selectActionSources(beatOf([goodRow], [42]), prior, views), []);
  // 拍字段缺失、类型损坏或整拍不是对象。
  assert.deepEqual(selectActionSources(beatOf([goodRow], ['c-good'], { withdrawn: undefined }), prior, views), []);
  assert.deepEqual(selectActionSources(beatOf([goodRow], ['c-good'], { rows: 'not-array' }), prior, views), []);
  assert.deepEqual(selectActionSources(beatOf([goodRow], ['c-good'], { selected: 'c-good' }), prior, views), []);
  assert.deepEqual(selectActionSources({ rows: [goodRow], selected: ['c-good'] }, prior, views), []);
  assert.deepEqual(selectActionSources(null, prior, views), []);
  // 行结构损坏：非对象行、candidate 不是对象。
  assert.deepEqual(selectActionSources(beatOf([goodRow, null], ['c-good']), prior, views), []);
  assert.deepEqual(
    selectActionSources(beatOf([goodRow, { actor: 'P02', status: 'silent', candidate: 7 }], ['c-good']), prior, views),
    [],
  );
});

test('B10 只读输入：冻结的 beat/prior/views 不被修改，结果与输入不共享可变引用', () => {
  const rows = [
    rowOf('P01', 'candidate', candOf('P01', 'c-1', 'act', 'M66')),
    rowOf('P02', 'candidate', candOf('P02', 'c-2', 'speak', 'X11', { actionText: 'M67' })),
    rowOf('P03', 'candidate', candOf('P03', 'c-3', 'silent', '')),
  ];
  const beat = beatOf(rows, ['c-2', 'c-1', 'c-3']);
  const prior = [factOf('P01', 'c-1'), factOf('P02', 'c-2')];
  const views = [
    viewOf('R1', 'saw', 'M66', 'c-1'), // 0
    viewOf('R2', 'heard', 'X11', 'c-2'), // 1
    viewOf('R3', 'saw', 'M67', 'c-2'), // 2
  ];
  const beatBefore = structuredClone(beat);
  const priorBefore = structuredClone(prior);
  const viewsBefore = structuredClone(views);

  const expected = [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [2] },
    { selectedIndex: 1, form: 'act', origin: 'verified', viewIndexes: [0] },
  ];
  // 深度冻结后调用：若函数写入输入，严格模式下会直接抛错。
  const frozenBeat = deepFreeze(structuredClone(beat));
  const frozenPrior = deepFreeze(structuredClone(prior));
  const frozenViews = deepFreeze(structuredClone(views));
  assert.deepEqual(selectActionSources(frozenBeat, frozenPrior, frozenViews), expected);
  assert.deepEqual(structuredClone(frozenBeat), beatBefore);
  assert.deepEqual(structuredClone(frozenPrior), priorBefore);
  assert.deepEqual(structuredClone(frozenViews), viewsBefore);

  assert.deepEqual(selectActionSources(beat, prior, views), expected);
  assert.deepEqual(beat, beatBefore);
  assert.deepEqual(prior, priorBefore);
  assert.deepEqual(views, viewsBefore);

  // 每次调用都返回新的对象与数组；改动结果不回写输入，也不影响下一次结果。
  const first = selectActionSources(beat, prior, views);
  const second = selectActionSources(beat, prior, views);
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.notEqual(first[0].viewIndexes, second[0].viewIndexes);
  first[0].viewIndexes.push(99);
  assert.deepEqual(selectActionSources(beat, prior, views), expected);
});

test('B11 输出不含正文、人物身份、候选 ID 或 sourceId，键与枚举严格', () => {
  const CANARY_ACTOR = 'CANARY-ACTOR-甲';
  const CANARY_TEXT = 'CANARY-ACTION-TEXT';
  const CANARY_SPEECH = 'CANARY-SPEECH-TEXT';
  const CANARY_FRAGMENT = 'CANARY-FRAGMENT';
  const CANARY_CID = 'CANARY-CANDIDATE-01';
  const rows = [
    rowOf(CANARY_ACTOR, 'candidate', candOf(CANARY_ACTOR, CANARY_CID, 'act', CANARY_TEXT)),
    rowOf('P02', 'candidate', candOf('P02', 'c-2', 'speak', CANARY_SPEECH, { actionText: 'M67' })),
  ];
  const prior = [
    factOf(CANARY_ACTOR, CANARY_CID, {
      perceived: [{ channel: 'saw', fragment: CANARY_FRAGMENT, sourceId: CANARY_CID }],
    }),
    // P02 没有已核请求事实 → unknown。
  ];
  const views = [
    viewOf('R1', 'saw', CANARY_FRAGMENT, CANARY_CID), // 0
    viewOf('R2', 'heard', CANARY_SPEECH, 'c-2'), // 1
  ];

  const result = selectActionSources(beatOf(rows, [CANARY_CID, 'c-2']), prior, views);
  assert.deepEqual(result, [
    { selectedIndex: 0, form: 'act', origin: 'verified', viewIndexes: [0] },
    { selectedIndex: 1, form: 'with_speech', origin: 'unknown', viewIndexes: [] },
  ]);
  for (const item of result) {
    assert.deepEqual(Object.keys(item), ['selectedIndex', 'form', 'origin', 'viewIndexes']);
    assert.ok(['act', 'with_speech'].includes(item.form));
    assert.ok(['verified', 'unknown'].includes(item.origin));
    assert.ok(item.viewIndexes.every(index => Number.isSafeInteger(index)));
  }
  const serialized = JSON.stringify(result);
  for (const canary of [CANARY_ACTOR, CANARY_TEXT, CANARY_SPEECH, CANARY_FRAGMENT, CANARY_CID, 'R1', 'R2', 'P02']) {
    assert.equal(serialized.includes(canary), false, `输出不应包含 ${canary}`);
  }
});

test('B12 本人 did 与他人 saw 不是同一事实：outwardForDeliveries 原行为不变，动作交接只按来源核对', () => {
  const identity = {
    sceneId: 'scn-p03b-syn-1',
    sessionId: 'sess-p03b-syn-1',
    workspaceKey: 'C:/syn/book-p03b',
    registered: true,
    opening: false,
    projectId: 'proj-p03b-syn',
    branchId: 'main',
    continuationId: 'cont-p03b-syn',
    predecessor: { chapterId: 'ch-p03b-syn-1', revisionId: `sha256:${'b'.repeat(64)}`, order: 1 },
  };
  const opened = openStageScene(identity, {
    location: '合成场地',
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'now' },
      { holder: 'P04', feedback: 'now' },
    ],
    unresolved: ['U01'],
  }, NOW);
  assert.equal(opened.ok, true, JSON.stringify(opened));

  const beat1 = recordStageBeat(opened.scene, [
    { actor: 'P01', status: 'candidate', candidate: { candidateId: 'pending', actor: 'P01', outcome: 'act', text: 'M66' } },
    { actor: 'P02', status: 'candidate', candidate: { candidateId: 'pending', actor: 'P02', outcome: 'act', text: 'M66' } },
    { actor: 'P03', status: 'silent' },
    { actor: 'P04', status: 'silent' },
  ], NOW);
  assert.equal(beat1.ok, true, JSON.stringify(beat1));
  const rowP01 = beat1.beat.rows.find(row => row.actor === 'P01');
  const rowP02 = beat1.beat.rows.find(row => row.actor === 'P02');
  const idP01 = rowP01.candidate.candidateId;
  const idP02 = rowP02.candidate.candidateId;
  assert.notEqual(idP01, idP02, '同字动作仍各有候选 ID');
  assert.match(idP01, /^scn-p03b-syn-1:b1:P01$/u);

  const picked = selectStageCandidates(beat1.beat, [idP02, idP01]); // 反序选用
  assert.equal(picked.ok, true, JSON.stringify(picked));

  // 两人都做同字动作 M66：P03 看见两者，P04 也看见两者；views 原序与 deliveries 一致。
  const deliveries = [
    { fromCandidateId: idP02, toHolder: 'P03', fragment: 'M66', basis: '合成：看见 P02 抬手', channel: 'saw' },
    { fromCandidateId: idP02, toHolder: 'P04', fragment: 'M66', basis: '合成：看见 P02 抬手', channel: 'saw' },
    { fromCandidateId: idP01, toHolder: 'P03', fragment: 'M66', basis: '合成：看见 P01 抬手', channel: 'saw' },
    { fromCandidateId: idP01, toHolder: 'P04', fragment: 'M66', basis: '合成：看见 P01 抬手', channel: 'saw' },
  ];
  const validated = validateDeliveries(opened.scene, picked.beat, deliveries);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  assert.deepEqual(validated.perceptions.map(item => [item.holder, item.channel, item.sourceId]), [
    ['P03', 'saw', idP02],
    ['P04', 'saw', idP02],
    ['P03', 'saw', idP01],
    ['P04', 'saw', idP01],
  ]);

  // 本人 did：044b 既有 outwardForDeliveries 只从“已选用且实际用于转送”的候选给出本人外显。
  const ownOutward = outwardForDeliveries(picked.beat, deliveries);
  assert.deepEqual(ownOutward, [
    { holder: 'P02', kind: 'act', text: 'M66' },
    { holder: 'P01', kind: 'act', text: 'M66' },
  ]);
  // 只投给 P04 时，本人外显仍是 P02/P01；不会把收件人 P04 写成发出者。
  assert.deepEqual(outwardForDeliveries(picked.beat, [deliveries[1], deliveries[3]]), [
    { holder: 'P02', kind: 'act', text: 'M66' },
    { holder: 'P01', kind: 'act', text: 'M66' },
  ]);
  // 只转送了一个候选时，另一个已选用但未转送的候选不出现在本人外显里。
  assert.deepEqual(outwardForDeliveries(picked.beat, [deliveries[0]]), [
    { holder: 'P02', kind: 'act', text: 'M66' },
  ]);

  // 主体不相交：did 里只有发出动作的人，saw 里只有接收的人；两者不是同一事实。
  const didHolders = new Set(ownOutward.map(item => item.holder));
  const sawHolders = new Set(validated.perceptions.map(item => item.holder));
  assert.deepEqual([...didHolders].sort(), ['P01', 'P02']);
  assert.deepEqual([...sawHolders].sort(), ['P03', 'P04']);
  assert.equal([...sawHolders].some(name => didHolders.has(name)), false);

  // 来源事实用合成 prior（与 StageSpeechRequestFact 同形）：只核唯一完全匹配。
  const prior = [
    { actor: 'P01', status: 'candidate', requestVerified: true, candidateId: idP01, perceived: [] },
    { actor: 'P02', status: 'candidate', requestVerified: true, candidateId: idP02, perceived: [] },
  ];
  const result = selectActionSources(picked.beat, prior, validated.perceptions);
  assert.deepEqual(result, [
    { selectedIndex: 0, form: 'act', origin: 'verified', viewIndexes: [0, 1] },
    { selectedIndex: 1, form: 'act', origin: 'verified', viewIndexes: [2, 3] },
  ]);
  // 同字不同来源：两个动作条目各归各的候选 ID；输出不回显原文、人物或候选 ID。
  assert.equal(result.length, 2);
  assert.equal(JSON.stringify(result).includes('M66'), false);
  for (const name of ['P01', 'P02', 'P03', 'P04', idP01, idP02]) {
    assert.equal(JSON.stringify(result).includes(name), false);
  }
  // 同一接收人看到同一动作两次 → 两个 view 下标；本人外显仍只记一次“做过”。
  assert.equal(validated.perceptions.filter(item => item.sourceId === idP02).length, 2);
  assert.equal(ownOutward.filter(item => item.holder === 'P02').length, 1);
  // 原拍对象未被上述函数改写（本线只读既有函数，不做修改）。
  assert.deepEqual(picked.beat.selected, [idP02, idP01]);
  assert.deepEqual(picked.beat.rows.map(row => row.actor), ['P01', 'P02', 'P03', 'P04']);
  assert.equal(picked.beat.withdrawn, false);
});
