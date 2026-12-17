/**
 * B｜提案边界：哪些是本次要回看的声明
 *
 * 离线自测：只导入已编译 dist/domain/preview-claims.js 的 selectPreviewClaims，
 * 以及既有测试辅助 tests/support/b-decision-trace.mjs 的 probeBeat。
 * 全部使用合成编号 P01/P02/P03 与自造短句；不读写作品文件、不访问网络、
 * 不调用真实模型或演员，不把测试文本当小说正文。
 *
 * 本文件只证明计划字段如何被选为待核对声明；被选中不等于程序证实听见或兑现，
 * probeBeat 的收件差异也不能反过来改变或证明计划选择。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectPreviewClaims } from '../dist/domain/preview-claims.js';
import * as previewClaimsModule from '../dist/domain/preview-claims.js';
import { probeBeat } from './support/b-decision-trace.mjs';

const P01 = 'P01';
const P02 = 'P02';
const P03 = 'P03';
const REV = `sha256:${'b'.repeat(64)}`;

/** 合成采用计划；只填 B 关心的两类数组，其余字段保持 PreviewPlan 完整形状。 */
function planOf({ knowledgeChanges = [], stateChanges = [], relationshipChanges = [] } = {}) {
  return {
    chapterTitle: '示例',
    predecessorChapterId: 'ch-p02-001',
    predecessorRevisionId: REV,
    stateChanges,
    knowledgeChanges,
    relationshipChanges,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function expectedOf(heard, fulfilled, omittedHeard = 0, omittedFulfilled = 0) {
  return { scope: 'plan_only', heard, fulfilled, omittedHeard, omittedFulfilled };
}

/** 调用前后逐字节比对；冻结计划上的任何写入都会在严格模式下直接抛错。 */
function selectFrozen(plan) {
  const before = JSON.stringify(plan);
  const result = selectPreviewClaims(plan);
  assert.equal(JSON.stringify(plan), before, 'selectPreviewClaims 不得改写传入计划或其数组');
  return result;
}

/* ------------------------------------------------------------------ */
/* B01 入口形状与混合数组原下标                                       */
/* ------------------------------------------------------------------ */

test('B01 混合数组：只选 heard 新听闻与 fulfilled 承诺，保留原始数组下标', () => {
  assert.equal(typeof selectPreviewClaims, 'function', '必须命名导出 selectPreviewClaims');
  assert.deepEqual(Object.keys(previewClaimsModule).sort(), ['selectPreviewClaims'], '运行时只导出 selectPreviewClaims');
  assert.equal(Object.hasOwn(previewClaimsModule, 'default'), false, '不得有默认导出');

  const knowledgeChanges = [
    { holder: P02, acquisition: 'told', content: 'Q81', perceivedText: 'Q81', basisQuote: 'B01-00' },
    { holder: P02, acquisition: 'heard', content: 'Q81', perceivedText: 'Q81', basisQuote: 'B01-01' },
    { holder: P01, acquisition: 'witnessed', content: 'Q81', basisQuote: 'B01-02' },
    { recordId: 'R-B01-01', holder: P02, acquisition: 'heard', content: 'Q81', basisQuote: 'B01-03' },
    { holder: P02, acquisition: 'heard', content: 'Q82', basisQuote: 'B01-04' },
    { knowledgeId: 'K-B01-01', holder: P02, acquisition: 'heard', basisQuote: 'B01-05' },
    { holder: P03, acquisition: 'heard', content: 'Q83', perceivedText: 'Q83', basisQuote: 'B01-06' },
  ];
  const stateChanges = [
    { kind: 'holding', subjectKind: 'item', subject: 'K81', state: '已接过', basisQuote: 'B01-10' },
    { kind: 'promise', promiseKind: 'promise', promisor: P01, promisee: P02, content: 'C81', basisQuote: 'B01-11' },
    { kind: 'promise', promiseKind: 'promise', promisor: P01, promisee: P02, content: 'C81', basisQuote: 'B01-12', status: 'fulfilled' },
    { kind: 'promise', promiseKind: 'assignment', promisor: P01, promisee: P02, content: 'C82', basisQuote: 'B01-13', status: 'fulfilled' },
    { kind: 'promise', promiseKind: 'promise', promisor: P01, promisee: P02, content: 'C83', basisQuote: 'B01-14', status: 'broken' },
    { recordId: 'S-B01-01', kind: 'promise', status: 'fulfilled', basisQuote: 'B01-15' },
    { kind: 'holding', subject: 'K82', state: '已归还', basisQuote: 'B01-16', status: 'fulfilled' },
  ];
  const plan = deepFreeze(planOf({ knowledgeChanges, stateChanges }));
  const result = selectFrozen(plan);

  assert.deepEqual(result, expectedOf([1, 4, 6], [2, 3, 5]), '两类分别按原数组下标返回，按扫描顺序排列');
  assert.deepEqual(
    Object.keys(result).sort(),
    ['fulfilled', 'heard', 'omittedFulfilled', 'omittedHeard', 'scope'],
    '结果只含契约列出的五个字段',
  );
  assert.equal(result.scope, 'plan_only');
  assert.deepEqual(
    [...result.heard, ...result.fulfilled].every(index => Number.isSafeInteger(index) && index >= 0),
    true,
    '下标必须是原数组的非负整数',
  );

  // 原下标指向原数组：1 是新听闻（有 perceivedText），4 是缺 perceivedText 的新听闻，6 是另一人的新听闻。
  assert.equal(plan.knowledgeChanges[1].acquisition, 'heard');
  assert.equal(plan.knowledgeChanges[4].acquisition, 'heard');
  assert.equal(Object.hasOwn(plan.knowledgeChanges[4], 'perceivedText'), false);
  assert.equal(plan.knowledgeChanges[6].acquisition, 'heard');
  // 旧认知更新（recordId / knowledgeId）不在这里入选。
  assert.equal(plan.knowledgeChanges[3].recordId, 'R-B01-01');
  assert.equal(plan.knowledgeChanges[5].knowledgeId, 'K-B01-01');
  for (const index of [0, 2, 3, 5]) {
    assert.equal(result.heard.includes(index), false, `knowledgeChanges[${index}] 不应入选 heard`);
  }
  // 2 是 fulfilled；3 是 fulfilled 的 assignment；5 是带 recordId 的 fulfilled 更新（可比性交 D）。
  assert.equal(plan.stateChanges[2].status, 'fulfilled');
  assert.equal(plan.stateChanges[3].promiseKind, 'assignment');
  assert.equal(plan.stateChanges[3].status, 'fulfilled');
  assert.equal(plan.stateChanges[5].recordId, 'S-B01-01');
  assert.equal(plan.stateChanges[5].status, 'fulfilled');
  for (const index of [0, 1, 4, 6]) {
    assert.equal(result.fulfilled.includes(index), false, `stateChanges[${index}] 不应入选 fulfilled`);
  }
  // 源数组保持原样，未被筛选或重排。
  assert.equal(plan.knowledgeChanges.length, 7);
  assert.equal(plan.stateChanges.length, 7);
});

/* ------------------------------------------------------------------ */
/* B02 旧认知更新、空白 ID 与缺 perceivedText                         */
/* ------------------------------------------------------------------ */

test('B02 旧认知更新：recordId/knowledgeId 任一有效即不选；纯空白或空串按未给；缺 perceivedText 仍入选', () => {
  const knowledgeChanges = [
    { recordId: 'R-B02-01', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-00' },
    { knowledgeId: 'K-B02-01', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-01' },
    { recordId: ' \t ', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-02' },
    { knowledgeId: '\n ', holder: P02, acquisition: 'heard', content: 'Q84', perceivedText: ' ', basisQuote: 'B02-03' },
    { recordId: '', knowledgeId: '', holder: P02, acquisition: 'heard', content: 'Q84', perceivedText: 'Q84', basisQuote: 'B02-04' },
    { recordId: ' R-B02-02 ', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-05' },
    { knowledgeId: ' K-B02-02 ', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-06' },
    { recordId: 'R-B02-03', knowledgeId: '   ', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-07' },
    { recordId: '   ', knowledgeId: 'K-B02-03', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-08' },
    { recordId: ' R-B02-04 ', knowledgeId: ' K-B02-04 ', holder: P02, acquisition: 'heard', content: 'Q84', basisQuote: 'B02-09' },
    { holder: P02, acquisition: 'heard', content: 'Q85', basisQuote: 'B02-10' },
    { holder: P02, acquisition: 'told', content: 'Q85', basisQuote: 'B02-11' },
  ];

  // 夹具核对：2 与 10 确实没有 perceivedText，不能靠测试代填。
  assert.equal(Object.hasOwn(knowledgeChanges[2], 'perceivedText'), false);
  assert.equal(Object.hasOwn(knowledgeChanges[10], 'perceivedText'), false);
  assert.equal(knowledgeChanges[2].recordId.trim(), '');
  assert.equal(knowledgeChanges[3].knowledgeId.trim(), '');
  assert.equal(knowledgeChanges[4].recordId, '');
  assert.equal(knowledgeChanges[4].knowledgeId, '');
  assert.ok(knowledgeChanges[5].recordId.trim().length > 0);
  assert.ok(knowledgeChanges[9].recordId.trim().length > 0);
  assert.ok(knowledgeChanges[9].knowledgeId.trim().length > 0);

  const plan = deepFreeze(planOf({ knowledgeChanges }));
  const result = selectFrozen(plan);

  assert.deepEqual(result, expectedOf([2, 3, 4, 10], []), '有效 ID 排除旧认知更新；纯空白 ID 视为未给；缺 perceivedText 不影响入选');
  for (const index of [0, 1, 5, 6, 7, 8, 9, 11]) {
    assert.equal(result.heard.includes(index), false, `knowledgeChanges[${index}] 不应入选 heard`);
  }
  assert.equal(result.fulfilled.length, 0, '没有 stateChanges 时 fulfilled 为空');
  assert.equal(result.omittedHeard, 0, '未超过 4 条时省略数为 0');
  assert.equal(result.omittedFulfilled, 0);
});

/* ------------------------------------------------------------------ */
/* B03 同字多条                                                       */
/* ------------------------------------------------------------------ */

test('B03 同字多条：相同内容与同一依据句逐条保留，不按文本去重、不重排下标', () => {
  const sameHeard = { holder: P02, acquisition: 'heard', content: 'Q86', perceivedText: 'Q86', basisQuote: 'B03-同句' };
  const knowledgeChanges = [
    { ...sameHeard },
    { ...sameHeard },
    { holder: P02, acquisition: 'told', content: 'Q86', basisQuote: 'B03-同句' },
    { ...sameHeard },
    { holder: P03, acquisition: 'heard', content: 'Q87', basisQuote: 'B03-异句' },
  ];
  const sameFulfilled = {
    kind: 'promise',
    promiseKind: 'promise',
    promisor: P01,
    promisee: P02,
    content: 'C86',
    basisQuote: 'B03-同句',
    status: 'fulfilled',
  };
  const stateChanges = [
    { ...sameFulfilled },
    { ...sameFulfilled, status: 'open' },
    { ...sameFulfilled },
    { ...sameFulfilled, promiseKind: 'assignment' },
    { ...sameFulfilled, basisQuote: 'B03-异句' },
  ];
  const plan = deepFreeze(planOf({ knowledgeChanges, stateChanges }));

  // 夹具核对：确实存在完全相同的多条。
  assert.deepEqual(plan.knowledgeChanges[0], plan.knowledgeChanges[1]);
  assert.deepEqual(plan.knowledgeChanges[1], plan.knowledgeChanges[3]);
  assert.deepEqual(plan.stateChanges[0], plan.stateChanges[2]);

  const result = selectFrozen(plan);
  assert.deepEqual(result, expectedOf([0, 1, 3, 4], [0, 2, 3, 4]), '同字多条各自保留原下标，不合并为一条');
  assert.equal(result.omittedHeard, 0);
  assert.equal(result.omittedFulfilled, 0);

  assert.equal(
    result.heard.filter(index => plan.knowledgeChanges[index].content === 'Q86').length,
    3,
    '三条同字新听闻全部保留',
  );
  assert.equal(
    result.fulfilled.filter(index => plan.stateChanges[index].content === 'C86').length,
    4,
    '四条同字已兑现承诺/待办全部保留（含 assignment 与不同依据句）',
  );
  assert.equal(result.heard.includes(2), false, '同字的 told 不因内容相同混入');
  assert.equal(result.fulfilled.includes(1), false, '同字的 open 不因内容相同混入');
});

/* ------------------------------------------------------------------ */
/* B04 两类各自超限、源数组不截断、冻结输入无改写                     */
/* ------------------------------------------------------------------ */

test('B04 两类各自超限：各留前 4 个原下标并分别计省略数；源数组不截断、冻结输入无改写', () => {
  const knowledgeChanges = [
    { holder: P02, acquisition: 'heard', content: 'Q91', basisQuote: 'B04-00' },
    { holder: P02, acquisition: 'told', content: 'Q91', basisQuote: 'B04-01' },
    { holder: P02, acquisition: 'heard', content: 'Q92', basisQuote: 'B04-02' },
    { recordId: 'R-B04-01', holder: P02, acquisition: 'heard', content: 'Q93', basisQuote: 'B04-03' },
    { holder: P02, acquisition: 'heard', content: 'Q94', basisQuote: 'B04-04' },
    { holder: P03, acquisition: 'heard', content: 'Q95', basisQuote: 'B04-05' },
    { holder: P02, acquisition: 'witnessed', content: 'Q96', basisQuote: 'B04-06' },
    { holder: P02, acquisition: 'heard', content: 'Q97', basisQuote: 'B04-07' },
    { holder: P03, acquisition: 'heard', content: 'Q98', basisQuote: 'B04-08' },
  ];
  const promiseBase = {
    kind: 'promise',
    promiseKind: 'promise',
    promisor: P01,
    promisee: P02,
    content: 'C91',
    basisQuote: 'B04-10',
  };
  const stateChanges = [
    { kind: 'holding', subjectKind: 'item', subject: 'K91', state: '已接过', basisQuote: 'B04-09' },
    { ...promiseBase, status: 'fulfilled' },
    { ...promiseBase, status: 'open' },
    { ...promiseBase, promiseKind: 'assignment', status: 'fulfilled', basisQuote: 'B04-12' },
    { recordId: 'S-B04-01', kind: 'promise', status: 'fulfilled', basisQuote: 'B04-13' },
    { ...promiseBase, status: 'broken' },
    { ...promiseBase, status: 'fulfilled', basisQuote: 'B04-15' },
    { ...promiseBase, status: 'waived' },
    { ...promiseBase, status: 'fulfilled', basisQuote: 'B04-17' },
    { ...promiseBase, status: 'fulfilled', basisQuote: 'B04-18' },
    { kind: 'promise', status: 'fulfilled', basisQuote: 'B04-19' },
  ];

  const plan = deepFreeze(planOf({ knowledgeChanges, stateChanges }));
  const before = JSON.stringify(plan);
  assert.equal(Object.isFrozen(plan), true);
  assert.equal(Object.isFrozen(plan.knowledgeChanges), true);
  assert.equal(Object.isFrozen(plan.stateChanges), true);
  assert.equal(Object.isFrozen(plan.knowledgeChanges[0]), true);
  assert.equal(Object.isFrozen(plan.stateChanges[1]), true);

  const first = selectPreviewClaims(plan);
  const second = selectPreviewClaims(plan);

  assert.equal(JSON.stringify(plan), before, '冻结计划不得被改写（任何写入都会抛错）');
  assert.deepEqual(first, expectedOf([0, 2, 4, 5], [1, 3, 4, 6], 2, 3), '两类各留前 4 项，省略数分别计算');
  assert.deepEqual(second, first, '重复调用结果相同（纯函数）');
  assert.notEqual(first, second, '每次调用返回新的结果对象');
  assert.notEqual(first.heard, second.heard, '每次调用返回新的 heard 数组');
  assert.notEqual(first.fulfilled, second.fulfilled, '每次调用返回新的 fulfilled 数组');

  // 源数组不截断：全部匹配项仍在原处（heard 共 6 项、fulfilled 共 7 项）。
  assert.equal(plan.knowledgeChanges.length, 9);
  assert.equal(plan.stateChanges.length, 11);
  assert.deepEqual(
    plan.knowledgeChanges
      .map((change, index) => (change.acquisition === 'heard' && !change.recordId && !change.knowledgeId ? index : null))
      .filter(index => index !== null),
    [0, 2, 4, 5, 7, 8],
    '源数组仍保留全部 6 个 heard 匹配项',
  );
  assert.deepEqual(
    plan.stateChanges
      .map((change, index) => (change.kind === 'promise' && change.status === 'fulfilled' ? index : null))
      .filter(index => index !== null),
    [1, 3, 4, 6, 8, 9, 10],
    '源数组仍保留全部 7 个 fulfilled 匹配项',
  );
  assert.equal(plan.knowledgeChanges[7].acquisition, 'heard', '第 5 个 heard 仍在源数组原位');
  assert.equal(plan.knowledgeChanges[8].acquisition, 'heard', '第 6 个 heard 仍在源数组原位');
  assert.equal(plan.stateChanges[8].status, 'fulfilled', '第 5 个 fulfilled 仍在源数组原位');
  assert.equal(plan.stateChanges[9].status, 'fulfilled', '第 6 个 fulfilled 仍在源数组原位');
  assert.equal(plan.stateChanges[10].status, 'fulfilled', '第 7 个 fulfilled 仍在源数组原位');

  // 改写返回值不影响下一次调用或冻结源计划。
  first.heard.push(99);
  first.fulfilled.length = 0;
  assert.deepEqual(
    selectPreviewClaims(plan),
    expectedOf([0, 2, 4, 5], [1, 3, 4, 6], 2, 3),
    '改写返回值不得影响下一次调用或源计划',
  );
  assert.equal(JSON.stringify(plan), before, '改写返回值后源计划仍逐字节不变');

  console.log('OBS', JSON.stringify({
    case: 'B04',
    scope: first.scope,
    selectedHeard: second.heard,
    selectedFulfilled: second.fulfilled,
    omittedHeard: second.omittedHeard,
    omittedFulfilled: second.omittedFulfilled,
    sourceKnowledgeLength: plan.knowledgeChanges.length,
    sourceStateLength: plan.stateChanges.length,
    inputMutated: false,
  }));
});

/* ------------------------------------------------------------------ */
/* B05 普通场反证                                                     */
/* ------------------------------------------------------------------ */

test('B05 普通场反证：told/guessed/witnessed/misbelieved/unknown 与 holding/open/broken/waived 等不入选', () => {
  const knowledgeChanges = [
    { holder: P02, acquisition: 'told', content: 'Q95', basisQuote: 'B05-00' },
    { holder: P02, acquisition: 'guessed', content: 'Q95', basisQuote: 'B05-01' },
    { holder: P02, acquisition: 'witnessed', content: 'Q95', basisQuote: 'B05-02' },
    { holder: P02, acquisition: 'misbelieved', content: 'Q95', basisQuote: 'B05-03' },
    { holder: P02, acquisition: 'unknown', content: 'Q95', basisQuote: 'B05-04' },
    { holder: P02, content: 'Q95', basisQuote: 'B05-05' },
    { holder: P02, acquisition: 'listened', content: 'Q95', basisQuote: 'B05-06' },
    { recordId: 'R-B05-01', holder: P02, acquisition: 'heard', content: 'Q95', basisQuote: 'B05-07' },
    { knowledgeId: 'K-B05-01', holder: P02, acquisition: 'heard', content: 'Q95', basisQuote: 'B05-08' },
    { holder: P02, acquisition: 'heard', content: 'Q96', basisQuote: 'B05-09' },
  ];
  const promiseBase = {
    kind: 'promise',
    promiseKind: 'promise',
    promisor: P01,
    promisee: P02,
    content: 'C95',
    basisQuote: 'B05-10',
  };
  const stateChanges = [
    { kind: 'holding', subjectKind: 'item', subject: 'K95', state: '已兑现', basisQuote: 'B05-10' },
    { ...promiseBase, status: 'open', basisQuote: 'B05-11' },
    { ...promiseBase, status: 'broken', basisQuote: 'B05-12' },
    { ...promiseBase, status: 'waived', basisQuote: 'B05-13' },
    { kind: 'promise', promiseKind: 'promise', promisor: P01, promisee: P02, content: 'C96', basisQuote: 'B05-14' },
    { key: 'K95', value: '已兑现', basisQuote: 'B05-15' },
    { kind: 'promise', promiseKind: 'assignment', promisor: P01, promisee: P02, content: 'C97', basisQuote: 'B05-16', status: 'open' },
    { kind: 'assignment', status: 'fulfilled', basisQuote: 'B05-17' },
    { kind: 'holding', subject: 'K96', state: '已归还', basisQuote: 'B05-18', status: 'fulfilled' },
    { ...promiseBase, status: 'fulfilled', basisQuote: 'B05-19' },
    { ...promiseBase, promiseKind: 'assignment', status: 'fulfilled', basisQuote: 'B05-20' },
    { recordId: 'S-B05-01', kind: 'promise', status: 'fulfilled', basisQuote: 'B05-21' },
  ];

  const plan = deepFreeze(planOf({ knowledgeChanges, stateChanges }));
  const result = selectFrozen(plan);

  assert.deepEqual(result, expectedOf([9], [9, 10, 11]), '只有显式 heard 新听闻与 kind=promise/status=fulfilled 入选');
  assert.equal(result.omittedHeard, 0);
  assert.equal(result.omittedFulfilled, 0);

  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    assert.equal(result.heard.includes(index), false, `knowledgeChanges[${index}] 不应入选 heard`);
  }
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    assert.equal(result.fulfilled.includes(index), false, `stateChanges[${index}] 不应入选 fulfilled`);
  }

  // 普通条目即便文字或状态说明写得像“已兑现/已归还”，也只看 kind 与 status。
  assert.equal(plan.stateChanges[0].kind, 'holding');
  assert.equal(plan.stateChanges[0].state, '已兑现');
  assert.equal(plan.stateChanges[8].kind, 'holding');
  assert.equal(plan.stateChanges[8].status, 'fulfilled');
  // assignment 未结清不选；已兑现的 assignment 入选（是否可比交 D）。
  assert.equal(plan.stateChanges[6].promiseKind, 'assignment');
  assert.equal(plan.stateChanges[6].status, 'open');
  assert.equal(plan.stateChanges[10].promiseKind, 'assignment');
  assert.equal(plan.stateChanges[10].status, 'fulfilled');
  // 带 recordId 的已兑现更新入选（recordId 不在这里排除）。
  assert.equal(plan.stateChanges[11].recordId, 'S-B05-01');
  assert.equal(plan.stateChanges[11].status, 'fulfilled');
  // 旧版 {key,value} 与缺失/非法字段都不猜。
  assert.equal(plan.stateChanges[5].kind, undefined);
  assert.equal(plan.stateChanges[4].status, undefined);
  assert.equal(plan.stateChanges[7].kind, 'assignment');
});

/* ------------------------------------------------------------------ */
/* B06 两类都空                                                       */
/* ------------------------------------------------------------------ */

test('B06 两类都空：仍返回完整结构，字段齐全且省略数为 0', () => {
  const emptyPlan = deepFreeze(planOf({ knowledgeChanges: [], stateChanges: [] }));
  const empty = selectFrozen(emptyPlan);
  assert.deepEqual(
    empty,
    { scope: 'plan_only', heard: [], fulfilled: [], omittedHeard: 0, omittedFulfilled: 0 },
    '空计划也必须返回完整五字段结构',
  );
  assert.deepEqual(
    Object.keys(empty).sort(),
    ['fulfilled', 'heard', 'omittedFulfilled', 'omittedHeard', 'scope'],
    '空结果也保留全部契约字段',
  );
  assert.equal(empty.scope, 'plan_only');

  // 只有普通条目、没有任何目标项时，同样返回完整空结构。
  const nonTarget = deepFreeze(planOf({
    knowledgeChanges: [
      { holder: P02, acquisition: 'witnessed', content: 'Q99', basisQuote: 'B06-00' },
      { recordId: 'R-B06-01', holder: P02, acquisition: 'heard', content: 'Q99', basisQuote: 'B06-01' },
    ],
    stateChanges: [
      { kind: 'holding', subject: 'K99', state: '在手', basisQuote: 'B06-02' },
      { kind: 'promise', promiseKind: 'promise', promisor: P01, promisee: P02, content: 'C99', basisQuote: 'B06-03', status: 'open' },
      { kind: 'promise', promiseKind: 'promise', promisor: P01, promisee: P02, content: 'C99', basisQuote: 'B06-04', status: 'waived' },
    ],
  }));
  const none = selectFrozen(nonTarget);
  assert.deepEqual(none, { scope: 'plan_only', heard: [], fulfilled: [], omittedHeard: 0, omittedFulfilled: 0 });
  assert.notEqual(none.heard, empty.heard, '每次调用返回独立数组');
  assert.notEqual(none.fulfilled, empty.fulfilled, '每次调用返回独立数组');
});

/* ------------------------------------------------------------------ */
/* B07 只看显式字段，不按中文关键词或固定编号预测                     */
/* ------------------------------------------------------------------ */

test('B07 只看显式字段：中文关键词、否定句与固定编号都不参与预测', () => {
  const knowledgeChanges = [
    { holder: P02, acquisition: 'told', content: '亲耳听见Q91', perceivedText: '亲耳听见Q91', basisQuote: 'P01亲耳听见Q91' },
    { holder: P02, acquisition: 'heard', content: 'Q92', perceivedText: 'Q92', basisQuote: 'P01没有开口Q92' },
    { holder: P02, acquisition: 'unknown', content: 'Q93', basisQuote: 'P01已亲口告知Q93' },
    { holder: 'H01', acquisition: 'heard', content: 'X01', basisQuote: 'X02' },
  ];
  const stateChanges = [
    { kind: 'holding', subject: 'K91', state: '已经兑现', basisQuote: 'P01已经兑现K91' },
    {
      kind: 'promise',
      promiseKind: 'promise',
      promisor: P01,
      promisee: P02,
      content: 'C91',
      basisQuote: 'P01并未履行C91',
      status: 'fulfilled',
    },
    {
      kind: 'promise',
      promiseKind: 'promise',
      promisor: P01,
      promisee: P02,
      content: 'C92',
      basisQuote: 'P01承诺明天兑现C92',
      status: 'open',
    },
    {
      kind: 'promise',
      promiseKind: 'promise',
      promisor: 'H01',
      promisee: 'H02',
      content: 'X03',
      basisQuote: 'X04',
      status: 'fulfilled',
    },
  ];

  const plan = deepFreeze(planOf({ knowledgeChanges, stateChanges }));
  const result = selectFrozen(plan);

  assert.deepEqual(result, expectedOf([1, 3], [1, 3]), '只由 acquisition/kind/status 与有效 ID 决定');
  assert.equal(result.omittedHeard, 0);
  assert.equal(result.omittedFulfilled, 0);

  // told 的正文写了“亲耳听见”也不选；heard 的正文写“没有开口”仍按计划声明入选，程序不裁定语义。
  assert.equal(plan.knowledgeChanges[0].acquisition, 'told');
  assert.equal(plan.knowledgeChanges[0].content.includes('亲耳听见'), true);
  assert.equal(plan.knowledgeChanges[1].acquisition, 'heard');
  assert.equal(plan.knowledgeChanges[1].basisQuote.includes('没有开口'), true);
  // holding 的说明写了“已经兑现”也不选；fulfilled 的正文写“并未履行”仍按 status 入选。
  assert.equal(plan.stateChanges[0].kind, 'holding');
  assert.equal(plan.stateChanges[0].state, '已经兑现');
  assert.equal(plan.stateChanges[1].status, 'fulfilled');
  assert.equal(plan.stateChanges[1].basisQuote.includes('并未履行'), true);
  // 不依赖 P01/P02 等固定编号，也不要求依据句出现某些词。
  assert.equal(plan.knowledgeChanges[3].holder, 'H01');
  assert.equal(plan.stateChanges[3].promisor, 'H01');
  assert.equal(plan.stateChanges[3].promisee, 'H02');
  // 返回值只含下标、数量与 scope，不带正文、内容或依据句。
  assert.deepEqual(Object.keys(result).sort(), ['fulfilled', 'heard', 'omittedFulfilled', 'omittedHeard', 'scope']);
  assert.equal(JSON.stringify(result).includes('Q91'), false);
  assert.equal(JSON.stringify(result).includes('X01'), false);
  assert.equal(JSON.stringify(result).includes('C91'), false);
});

/* ------------------------------------------------------------------ */
/* B08 真实调用 probeBeat：同一计划在不同转送下仍是同一 plan_only     */
/* ------------------------------------------------------------------ */

test('B08 probeBeat 对照：只选未送/只选/实际转送三种收件下，同一计划仍返回同一 plan_only', async () => {
  const LINE = 'Q81改放三号格';
  const PLAN = deepFreeze(planOf({
    knowledgeChanges: [
      {
        holder: P02,
        acquisition: 'heard',
        content: 'Q81改放三号格',
        perceivedText: '三号格',
        basisQuote: 'P01说Q81改放三号格',
      },
      {
        recordId: 'R-B08-01',
        holder: P02,
        acquisition: 'heard',
        content: 'Q81改放三号格',
        basisQuote: 'P01说Q81改放三号格',
      },
    ],
    stateChanges: [
      {
        kind: 'promise',
        promiseKind: 'promise',
        promisor: P01,
        promisee: P02,
        content: '交付K81',
        basisQuote: 'P01答应交付K81',
        status: 'fulfilled',
      },
      {
        kind: 'promise',
        promiseKind: 'promise',
        promisor: P01,
        promisee: P02,
        content: '交付K82',
        basisQuote: 'P01答应交付K82',
        status: 'open',
      },
    ],
  }));
  const planBefore = JSON.stringify(PLAN);
  const expected = expectedOf([0], [0]);

  // 同一计划在探针前后与每次探针之后送入都得到同一 plan_only 结果。
  assert.deepEqual(selectPreviewClaims(PLAN), expected, '探针前：同一计划只按字段选出 heard[0] 与 fulfilled[0]');

  // 1) 只派发、不选用：P02 首拍为主动沉默，没有后续收件请求。
  const none = await probeBeat({ line: LINE, relay: 'none' });
  assert.deepEqual(none, { firstStatus: 'silent', selected: false, received: false, receivedFragment: null, calls: 2 });
  assert.deepEqual(selectPreviewClaims(PLAN), expected, '未选用、未转送时，计划选择不变');
  assert.equal(JSON.stringify(PLAN), planBefore, '探针不得改写计划');

  // 2) 只选不送：真实选用成功，但没有第二拍请求，因此没有收件。
  const selected = await probeBeat({ line: LINE, relay: 'selected' });
  assert.deepEqual(selected, { firstStatus: 'silent', selected: true, received: false, receivedFragment: null, calls: 2 });
  assert.deepEqual(selectPreviewClaims(PLAN), expected, '只选不送时，计划选择不变');
  assert.equal(JSON.stringify(PLAN), planBefore, '探针不得改写计划');

  // 3) 实际转送全句：多出一次到 P02 的后续请求，当前感知中出现该句。
  const heard = await probeBeat({ line: LINE, relay: 'heard' });
  assert.deepEqual(heard, { firstStatus: 'silent', selected: true, received: true, receivedFragment: LINE, calls: 3 });
  const after = selectPreviewClaims(PLAN);
  assert.deepEqual(after, expected, '实际转送后，同一计划仍只返回同一 plan_only 结果');
  assert.equal(after.scope, 'plan_only');
  assert.equal(JSON.stringify(PLAN), planBefore, '探针与选择函数都不得改写计划');
  assert.equal(PLAN.knowledgeChanges.length, 2, '源数组不被截断');
  assert.equal(PLAN.stateChanges.length, 2, '源数组不被截断');

  // 调用数与收件差异：none 与 selected 都是 2 次请求且未收件；heard 是 3 次请求且 P02 确实收到。
  assert.equal(none.calls, 2);
  assert.equal(selected.calls, 2);
  assert.equal(heard.calls, 3);
  assert.equal(heard.calls - none.calls, 1, '只有实际转送多出一次请求');
  assert.deepEqual([none.received, selected.received, heard.received], [false, false, true], '只有 heard 有收件');
  assert.equal(none.receivedFragment, null);
  assert.equal(selected.receivedFragment, null);
  assert.equal(heard.receivedFragment, LINE);

  // 不反推角色收件：计划选择在三种转送下完全相同，且结果不含任何正文或收件字段。
  assert.deepEqual(Object.keys(after).sort(), ['fulfilled', 'heard', 'omittedFulfilled', 'omittedHeard', 'scope']);
  assert.equal(Object.hasOwn(after, 'received'), false, '结果不包含收件状态');
  assert.equal(Object.hasOwn(after, 'selected'), false, '结果不包含选用状态');

  console.log('OBS', JSON.stringify({
    case: 'B08',
    entry: 'tests/support/b-decision-trace.mjs#probeBeat ×3 + dist/domain/preview-claims.js#selectPreviewClaims',
    probe: {
      none: { selected: none.selected, received: none.received, receivedFragmentIsNull: none.receivedFragment === null, calls: none.calls },
      selected: { selected: selected.selected, received: selected.received, receivedFragmentIsNull: selected.receivedFragment === null, calls: selected.calls },
      heard: { selected: heard.selected, received: heard.received, receivedFragmentIsLine: heard.receivedFragment === LINE, calls: heard.calls },
    },
    callsDeltaHeardMinusNone: heard.calls - none.calls,
    received: { none: none.received, selected: selected.received, heard: heard.received },
    planResult: {
      scope: after.scope,
      heard: after.heard,
      fulfilled: after.fulfilled,
      omittedHeard: after.omittedHeard,
      omittedFulfilled: after.omittedFulfilled,
    },
    planResultIdenticalAcrossRelays: true,
    planMutated: false,
    humanOnly: true,
    humanOnlyNote: '请求数与收件差异由既有确定性假运行端观察，只证明本次材料是否进入下一拍请求；计划选择只按计划字段得出，不能反推角色实际听见、相信或是否兑现。',
  }));
});
