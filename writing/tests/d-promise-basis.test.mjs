/**
 * D｜承诺履行：一条承诺凭什么从待办里消失？
 *
 * 只走已编译 dist 的真实入口：planAdoption 规划、projectPromises 投影、
 * 只读 WritingService.queryStoryRecords 查询。全部用独立 v4 内存起点与
 * 只读内存工作区；不调用正式采用、不写磁盘、不碰正式作品。
 *
 * 结清状态只说明“索引里记了 fulfilled 且本次核到了所引原句”，
 * 不代表程序理解了“真的兑现”；是否只能由人判断的问题逐条记在 OBS 里。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  WritingService,
  finalizeChapterText,
  planAdoption,
  projectPromises,
} from '../dist/index.js';
import { probePromise } from './support/d-promise-basis.mjs';

const BRANCH = { id: 'main', title: '主线', dir: '正文' };
const BASE_CHAPTER_ID = 'ch-d-001';
const BASE_CHAPTER_TITLE = '起点';
const BASE_CHAPTER_TEXT = 'P01在码头等P02。\nP02把货单收好。';
const BASE_FILE = '正文/第001章-起点.md';
const BASE_AT = '2026-01-01T00:00:00.000Z';
const PLAN_AT = '2026-01-02T00:00:00.000Z';

const CONTENT = '交付Z17样卡';
const OPEN_TEXT = 'P01答应P02：“我把Z17样卡交给你。”';
const INTENT_TEXT = 'P01说：“要是明天得空，我就把Z17样卡交给你。”P02没有接话。';
const DONE_TEXT = 'P01答应P02：“我把Z17样卡交给你。”\n\nP01递出了Z17样卡，P02接过。';
const OPEN_QUOTE = '我把Z17样卡交给你。';
const DELIVERY_QUOTE = 'P01递出了Z17样卡，P02接过。';
const MISSING_DELIVERY_QUOTE = 'P01把Z17样卡交给了P02。';

const ENTRIES = {
  planAdoption: 'dist/domain/project.js#planAdoption',
  projectPromises: 'dist/domain/story-records.js#projectPromises',
  history: 'dist/application/writing-service.js#WritingService.queryStoryRecords(scope:history)',
  pending: 'dist/application/writing-service.js#WritingService.queryStoryRecords(scope:pending)',
  probe: 'tests/support/d-promise-basis.mjs#probePromise',
};
const PRODUCT_ENTRIES = [
  ENTRIES.planAdoption,
  ENTRIES.projectPromises,
  ENTRIES.history,
  ENTRIES.pending,
];
const ALL_ENTRIES = [...PRODUCT_ENTRIES, ENTRIES.probe];

function sha256Revision(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function chapterRevisionOf(text) {
  return sha256Revision(finalizeChapterText(text));
}

/** 独立 v4 内存起点：一条已登记前章、零故事记录。 */
function makeBaseIndex() {
  return {
    version: 4,
    projectId: 'd-promise-basis-test-fixture',
    title: 'D线合成作品',
    branches: [{ ...BRANCH }],
    chapters: [{
      id: BASE_CHAPTER_ID,
      branchId: BRANCH.id,
      order: 1,
      title: BASE_CHAPTER_TITLE,
      file: BASE_FILE,
      revisionId: chapterRevisionOf(BASE_CHAPTER_TEXT),
      origin: 'existing',
      adoptedAt: BASE_AT,
    }],
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
}

/** 只读内存工作区：只给读取，不提供写入/删除/修改方法。 */
function createReadOnlyWorkspace(files) {
  const contents = new Map(Object.entries(files));
  return Object.freeze({
    rootDisplay: 'memory://d-promise-basis-test',
    async readText(relPath) {
      if (!contents.has(relPath)) {
        return { ok: false, code: 'not_found', message: `${relPath} 不存在` };
      }
      return { ok: true, text: contents.get(relPath), version: 'memory:1' };
    },
  });
}

function createReadService() {
  const notUsed = async () => {
    throw new Error('只读查询不应请求作者决定');
  };
  return new WritingService({
    author: { choosePredecessor: notUsed, confirmAdoption: notUsed },
    clock: { nowIso: () => PLAN_AT },
    ids: { next: prefix => `${prefix}-d-test` },
    hasher: {
      async sha256(text) {
        return sha256Revision(text);
      },
    },
  });
}

/** 直接走一次只读查询；index 与章文件都只存在于内存。 */
async function queryStory(index, chapterFiles, input) {
  const workspace = createReadOnlyWorkspace({
    '.writing/project.json': JSON.stringify(index),
    ...chapterFiles,
  });
  return createReadService().queryStoryRecords(
    { sessionId: 'd-promise-basis-test-readonly', workspace },
    input,
  );
}

/** 直接规划下一章：前章取索引当前接点，章节版本号按 finalizeChapterText 实算。 */
function planNext(index, { chapterId, title, text, stateChanges }) {
  return planAdoption(index, {
    branchId: BRANCH.id,
    predecessorChapterId: index.chapters.at(-1).id,
    chapterId,
    chapterTitle: title,
    draftText: text,
    chapterRevisionId: chapterRevisionOf(text),
    nowIso: PLAN_AT,
    stateChanges,
  });
}

function openProposal(quote = OPEN_QUOTE) {
  return {
    kind: 'promise',
    promiseKind: 'promise',
    promisor: 'P01',
    promisee: 'P02',
    content: CONTENT,
    basisQuote: quote,
  };
}

function settledProposal(quote) {
  return {
    kind: 'promise',
    promiseKind: 'promise',
    promisor: 'P01',
    promisee: 'P02',
    content: CONTENT,
    status: 'fulfilled',
    basisQuote: quote,
  };
}

/** 安全摘要：只记编号、真实入口、观察值与是否只能由人判定，不输出材料原文。 */
function emitObs(id, entries, observed, humanOnly, humanOnlyReasons) {
  console.log('OBS', JSON.stringify({ id, entries, observed, humanOnly, humanOnlyReasons }));
}

const safeLength = result => (result !== null && result !== undefined && result.ok === true ? result.promises.length : null);

test('D01 有条件意向未提交变化时不自行产生记录；编号 open 只提交许诺且待办可查', async () => {
  // 两段正文都只是“话”：一段有条件意向，一段是明确许诺措辞。都不提交 stateChanges。
  const unsubmitted = [];
  for (const [label, text] of [['intent', INTENT_TEXT], ['openWording', OPEN_TEXT]]) {
    const plan = planNext(makeBaseIndex(), {
      chapterId: 'ch-d-002',
      title: '未提交',
      text,
      stateChanges: [],
    });
    const chapterFiles = plan.ok ? { [plan.chapterFile.path]: plan.chapterFile.text } : {};
    const history = plan.ok ? await queryStory(plan.nextIndex, chapterFiles, { scope: 'history' }) : null;
    const pending = plan.ok ? await queryStory(plan.nextIndex, chapterFiles, { scope: 'pending' }) : null;
    unsubmitted.push({
      label,
      planOk: plan.ok,
      code: plan.ok ? null : plan.code,
      storyRecords: plan.ok ? plan.nextIndex.storyRecords.length : null,
      projectedPromises: plan.ok ? projectPromises(plan.nextIndex.storyRecords).length : null,
      historyPromises: safeLength(history),
      pendingPromises: safeLength(pending),
    });
  }
  const unsubmittedIntent = unsubmitted[0];
  const unsubmittedOpenWording = unsubmitted[1];

  const input = Object.freeze({ text: OPEN_TEXT, content: CONTENT, opened: OPEN_QUOTE });
  const inputBefore = JSON.stringify(input);
  const opened = await probePromise(input);
  const inputUnchanged = JSON.stringify(input) === inputBefore;

  emitObs('D01', ALL_ENTRIES, {
    unsubmittedIntent,
    unsubmittedOpenWording,
    submittedOpen: {
      planOk: opened.planOk,
      code: opened.code,
      status: opened.status,
      latestBasisMatchesOpened: opened.latestBasis === OPEN_QUOTE,
      sourceStatus: opened.sourceStatus,
      statusReview: opened.statusReview,
      pending: opened.pending,
    },
    fixtureIntentContainsOpenQuote: INTENT_TEXT.includes(OPEN_QUOTE),
    fixtureOpenTextContainsOpenQuote: OPEN_TEXT.includes(OPEN_QUOTE),
    inputUnchanged,
  }, true, [
    '意向句与许诺句是否算同一类承诺，程序不读语义；它只反映是否提交了 stateChange 和记录能否查到',
    '程序只核到所引原句存在且来源版本一致，是否已经构成可登记的承诺仍由主笔判断',
  ]);

  for (const item of unsubmitted) {
    assert.equal(item.planOk, true, `${item.label} 未提交变化时计划应可成功`);
    assert.equal(item.code, null);
    assert.equal(item.storyRecords, 0, `${item.label} 正文不得自行产生故事记录`);
    assert.equal(item.projectedPromises, 0);
    assert.equal(item.historyPromises, 0);
    assert.equal(item.pendingPromises, 0);
  }
  assert.equal(INTENT_TEXT.includes(OPEN_QUOTE), false, '夹具前提：意向句不包含许诺原句');
  assert.equal(OPEN_TEXT.includes(OPEN_QUOTE), true, '夹具前提：许诺句包含所引原句');

  assert.equal(inputUnchanged, true, 'probePromise 不得修改输入对象');
  assert.equal(opened.planOk, true);
  assert.equal(opened.code, null);
  assert.equal(opened.status, 'open', '只提交许诺时应仍是 open');
  assert.equal(opened.pending, 1, '只提交许诺时确认待办可查');
  assert.equal(opened.latestBasis, OPEN_QUOTE);
  assert.equal(opened.sourceStatus, 'verified');
  assert.equal(opened.statusReview, 'verified');
});

test('D02 只有许诺时手工把同一依据再报 fulfilled：核当前处理，不把两个事件数当两次实际发生', async () => {
  const input = Object.freeze({
    text: OPEN_TEXT,
    content: CONTENT,
    opened: OPEN_QUOTE,
    settled: OPEN_QUOTE,
  });
  const inputBefore = JSON.stringify(input);
  const observed = await probePromise(input);
  const inputUnchanged = JSON.stringify(input) === inputBefore;

  // 直接观察同一计划的产品投影：open 与 fulfilled 是否落在同一条承诺上、依据是否同一句。
  const directPlan = planNext(makeBaseIndex(), {
    chapterId: 'ch-d-002',
    title: '提前结清',
    text: OPEN_TEXT,
    stateChanges: [openProposal(), settledProposal(OPEN_QUOTE)],
  });
  let direct = {
    planOk: directPlan.ok,
    code: directPlan.ok ? null : directPlan.code,
    promises: null,
    events: null,
    samePromise: null,
    eventStatuses: null,
    allBasisQuotesMatchOpened: null,
    historyPromises: null,
    historyCount: null,
    historyStatuses: null,
    historyStatus: null,
    historyStatusReview: null,
    historyStatusSinceSource: null,
    pendingPromises: null,
  };
  if (directPlan.ok) {
    const projected = projectPromises(directPlan.nextIndex.storyRecords);
    const chapterFiles = { [directPlan.chapterFile.path]: directPlan.chapterFile.text };
    const history = await queryStory(directPlan.nextIndex, chapterFiles, { scope: 'history', matters: [CONTENT] });
    const pending = await queryStory(directPlan.nextIndex, chapterFiles, { scope: 'pending', matters: [CONTENT] });
    const view = history.ok ? history.promises[0] : undefined;
    direct = {
      planOk: true,
      code: null,
      promises: projected.length,
      events: projected[0]?.events.length ?? null,
      samePromise: projected.length === 1 && projected[0].events.length === 2,
      eventStatuses: projected[0]?.events.map(event => event.status) ?? null,
      allBasisQuotesMatchOpened: projected[0]?.events.every(event => event.basis.quote === OPEN_QUOTE) ?? null,
      historyPromises: history.ok ? history.promises.length : null,
      historyCount: view?.historyCount ?? null,
      historyStatuses: view?.history?.map(event => event.status) ?? null,
      historyStatus: view?.status ?? null,
      historyStatusReview: view?.statusReview ?? null,
      historyStatusSinceSource: view?.statusSince.sourceStatus ?? null,
      pendingPromises: pending.ok ? pending.promises.length : null,
    };
  }

  emitObs('D02', ALL_ENTRIES, {
    probe: {
      planOk: observed.planOk,
      code: observed.code,
      status: observed.status,
      latestBasisMatchesOpened: observed.latestBasis === OPEN_QUOTE,
      sourceStatus: observed.sourceStatus,
      statusReview: observed.statusReview,
      pending: observed.pending,
    },
    direct,
    inputUnchanged,
  }, true, [
    '程序只核到结清事件引用的原句确实在章内、来源版本一致；它不判断这句是否真的表示交付',
    '同一句许诺原句被同时用作 open 与 fulfilled 的依据；事件数为 2 不代表发生了两次交付，待办为 0 也不证明已经兑现',
  ]);

  assert.equal(inputUnchanged, true, 'probePromise 不得修改输入对象');
  assert.equal(observed.planOk, direct.planOk, 'probePromise 与直接规划应看到同一产品结果');

  if (observed.planOk) {
    // 当前实现接受以许诺原句提前结清；这是现状观察，不写成未来必须维持的契约。
    assert.equal(observed.code, null);
    assert.equal(observed.status, 'fulfilled');
    assert.equal(observed.pending, 0);
    assert.equal(observed.statusReview, 'verified');
    assert.equal(observed.sourceStatus, 'verified');
    assert.equal(observed.latestBasis, OPEN_QUOTE, 'latestBasis 取查询投影的结清依据原句');

    assert.equal(direct.planOk, true);
    assert.equal(direct.promises, 1, '同一事项的计划只投影为一条承诺');
    assert.equal(direct.events, 2, '当前实现把 fulfilled 追加为同一承诺的第二条事件');
    assert.equal(direct.samePromise, true);
    assert.deepEqual(direct.eventStatuses, ['open', 'fulfilled']);
    assert.equal(direct.allBasisQuotesMatchOpened, true, '两条事件复用了同一许诺原句');
    assert.equal(direct.historyPromises, 1);
    assert.equal(direct.historyCount, 2);
    assert.deepEqual(direct.historyStatuses, ['open', 'fulfilled']);
    assert.equal(direct.historyStatus, 'fulfilled');
    assert.equal(direct.historyStatusReview, 'verified');
    assert.equal(direct.historyStatusSinceSource, 'verified');
    assert.equal(direct.pendingPromises, 0, '当前实现接受提前结清后待办清零');
  } else {
    // 若未来产品拒绝以许诺原句结清：保留真实拒绝码供复验，且错误时没有下游结果。
    assert.equal(observed.planOk, false);
    assert.equal(typeof observed.code, 'string');
    assert.ok(observed.code.length > 0);
    assert.equal(observed.status, null);
    assert.equal(observed.latestBasis, null);
    assert.equal(observed.sourceStatus, null);
    assert.equal(observed.statusReview, null);
    assert.equal(observed.pending, null);
    assert.equal(direct.planOk, false);
    assert.equal(observed.code, direct.code, '拒绝码必须来自真实产品结果');
  }
});

test('D03 后段确有交付再以交付动作申请结清：依据来自交付句而非参数复写，与提前结清对照', async () => {
  // 给 settled 前后留白：产品按原句 trim 后写入依据、查询再投影回来；
  // 若 latestBasis 只是参数复写，就会带回这些空白。
  const rawSettled = `  ${DELIVERY_QUOTE}  `;
  const input = Object.freeze({
    text: DONE_TEXT,
    content: CONTENT,
    opened: OPEN_QUOTE,
    settled: rawSettled,
  });
  const inputBefore = JSON.stringify(input);
  const observed = await probePromise(input);
  const inputUnchanged = JSON.stringify(input) === inputBefore;

  const directPlan = planNext(makeBaseIndex(), {
    chapterId: 'ch-d-002',
    title: '交付',
    text: DONE_TEXT,
    stateChanges: [openProposal(), settledProposal(rawSettled)],
  });
  let direct = {
    planOk: directPlan.ok,
    code: directPlan.ok ? null : directPlan.code,
    promises: null,
    events: null,
    samePromise: null,
    eventStatuses: null,
    firstBasisMatchesOpened: null,
    secondBasisMatchesDelivery: null,
    historyPromises: null,
    historyCount: null,
    historyStatuses: null,
    historyStatus: null,
    historyStatusReview: null,
    historyStatusSinceSource: null,
    latestBasisMatchesDelivery: null,
    latestBasisMatchesRawSettledParam: null,
    pendingPromises: null,
  };
  if (directPlan.ok) {
    const projected = projectPromises(directPlan.nextIndex.storyRecords);
    const chapterFiles = { [directPlan.chapterFile.path]: directPlan.chapterFile.text };
    const history = await queryStory(directPlan.nextIndex, chapterFiles, { scope: 'history', matters: [CONTENT] });
    const pending = await queryStory(directPlan.nextIndex, chapterFiles, { scope: 'pending', matters: [CONTENT] });
    const view = history.ok ? history.promises[0] : undefined;
    direct = {
      planOk: true,
      code: null,
      promises: projected.length,
      events: projected[0]?.events.length ?? null,
      samePromise: projected.length === 1 && projected[0].events.length === 2,
      eventStatuses: projected[0]?.events.map(event => event.status) ?? null,
      firstBasisMatchesOpened: projected[0]?.events[0]?.basis.quote === OPEN_QUOTE,
      secondBasisMatchesDelivery: projected[0]?.events[1]?.basis.quote === DELIVERY_QUOTE,
      historyPromises: history.ok ? history.promises.length : null,
      historyCount: view?.historyCount ?? null,
      historyStatuses: view?.history?.map(event => event.status) ?? null,
      historyStatus: view?.status ?? null,
      historyStatusReview: view?.statusReview ?? null,
      historyStatusSinceSource: view?.statusSince.sourceStatus ?? null,
      latestBasisMatchesDelivery: view?.statusSince.quote === DELIVERY_QUOTE,
      latestBasisMatchesRawSettledParam: view?.statusSince.quote === rawSettled,
      pendingPromises: pending.ok ? pending.promises.length : null,
    };
  }

  emitObs('D03', ALL_ENTRIES, {
    probe: {
      planOk: observed.planOk,
      code: observed.code,
      status: observed.status,
      latestBasisMatchesDelivery: observed.latestBasis === DELIVERY_QUOTE,
      latestBasisEqualsRawSettledParam: observed.latestBasis === rawSettled,
      latestBasisMatchesOpened: observed.latestBasis === OPEN_QUOTE,
      sourceStatus: observed.sourceStatus,
      statusReview: observed.statusReview,
      pending: observed.pending,
    },
    direct,
    fixtureDeliveryQuotePresent: DONE_TEXT.includes(DELIVERY_QUOTE),
    inputUnchanged,
  }, true, [
    '程序只核到交付原句确实在章内并成为结清依据；该句是否足以兑现承诺只能由主笔判断',
    '与 D02 的提前结清可能同为 fulfilled、待办同为 0；状态相同不能推出事实相同，必须回看 latestBasis 与原文',
  ]);

  assert.equal(inputUnchanged, true, 'probePromise 不得修改输入对象');
  assert.equal(DONE_TEXT.includes(DELIVERY_QUOTE), true, '夹具前提：后段确有交付原句');
  assert.equal(observed.planOk, true);
  assert.equal(observed.code, null);
  assert.equal(observed.status, 'fulfilled');
  assert.equal(observed.pending, 0);
  assert.equal(observed.statusReview, 'verified');
  assert.equal(observed.sourceStatus, 'verified');
  assert.equal(observed.latestBasis, DELIVERY_QUOTE, 'latestBasis 应取查询投影的交付原句');
  assert.notEqual(observed.latestBasis, rawSettled, 'latestBasis 不能是带留白的参数复写');
  assert.notEqual(observed.latestBasis, OPEN_QUOTE, '结清依据不能仍是许诺原句');

  assert.equal(direct.planOk, true);
  assert.equal(direct.promises, 1);
  assert.equal(direct.events, 2);
  assert.equal(direct.samePromise, true);
  assert.deepEqual(direct.eventStatuses, ['open', 'fulfilled']);
  assert.equal(direct.firstBasisMatchesOpened, true);
  assert.equal(direct.secondBasisMatchesDelivery, true);
  assert.equal(direct.historyPromises, 1);
  assert.equal(direct.historyCount, 2);
  assert.deepEqual(direct.historyStatuses, ['open', 'fulfilled']);
  assert.equal(direct.historyStatus, 'fulfilled');
  assert.equal(direct.historyStatusReview, 'verified');
  assert.equal(direct.historyStatusSinceSource, 'verified');
  assert.equal(direct.latestBasisMatchesDelivery, true);
  assert.equal(direct.latestBasisMatchesRawSettledParam, false);
  assert.equal(direct.pendingPromises, 0);
});

test('D04 只给前段却引用不存在的交付句：拒绝且不生成可查询结果', async () => {
  assert.equal(OPEN_TEXT.includes(MISSING_DELIVERY_QUOTE), false, '夹具前提：前段里没有这句交付句');
  const input = Object.freeze({
    text: OPEN_TEXT,
    content: CONTENT,
    opened: OPEN_QUOTE,
    settled: MISSING_DELIVERY_QUOTE,
  });
  const inputBefore = JSON.stringify(input);
  const observed = await probePromise(input);
  const inputUnchanged = JSON.stringify(input) === inputBefore;

  const base = makeBaseIndex();
  const baseBefore = JSON.stringify(base);
  const directPlan = planNext(base, {
    chapterId: 'ch-d-002',
    title: '缺句',
    text: OPEN_TEXT,
    stateChanges: [openProposal(), settledProposal(MISSING_DELIVERY_QUOTE)],
  });
  // 拒绝只能核对未变的起点；不能把失败的入口当成后续查询结果。
  const basePending = await queryStory(base, {}, { scope: 'pending', matters: [CONTENT] });
  const baseHistory = await queryStory(base, {}, { scope: 'history', matters: [CONTENT] });
  const baseUnchanged = JSON.stringify(base) === baseBefore;

  emitObs('D04', ALL_ENTRIES, {
    probe: {
      planOk: observed.planOk,
      code: observed.code,
      status: observed.status,
      latestBasis: observed.latestBasis,
      sourceStatus: observed.sourceStatus,
      statusReview: observed.statusReview,
      pending: observed.pending,
    },
    direct: {
      planOk: directPlan.ok,
      code: directPlan.ok ? null : directPlan.code,
      hasNextIndex: Object.hasOwn(directPlan, 'nextIndex'),
    },
    codesMatch: !directPlan.ok && observed.code === directPlan.code,
    basePendingPromises: safeLength(basePending),
    baseHistoryPromises: safeLength(baseHistory),
    fixtureTextContainsMissingQuote: OPEN_TEXT.includes(MISSING_DELIVERY_QUOTE),
    baseUnchanged,
    inputUnchanged,
  }, false, [
    '拒绝码与起点无记录可由程序核出；原文是否需要改写、是否漏写交付句不在本观察范围',
  ]);

  assert.equal(inputUnchanged, true, 'probePromise 不得修改输入对象');
  assert.equal(OPEN_TEXT.includes(MISSING_DELIVERY_QUOTE), false);
  assert.equal(observed.planOk, false);
  assert.equal(observed.code, 'state_basis_missing');
  assert.equal(observed.status, null);
  assert.equal(observed.latestBasis, null);
  assert.equal(observed.sourceStatus, null);
  assert.equal(observed.statusReview, null);
  assert.equal(observed.pending, null);

  assert.equal(directPlan.ok, false);
  assert.equal(directPlan.code, 'state_basis_missing');
  assert.equal(observed.code, directPlan.code, '拒绝码必须来自真实产品结果');
  assert.equal(Object.hasOwn(directPlan, 'nextIndex'), false, '拒绝时不能给出可查询的下一索引');
  assert.equal(baseUnchanged, true, '被拒绝的规划不得改动输入索引');

  assert.equal(basePending.ok, true);
  assert.equal(baseHistory.ok, true);
  assert.equal(basePending.promises.length, 0, '未变起点里不能出现假待办');
  assert.equal(baseHistory.promises.length, 0, '未变起点里不能出现假历史');
});

test('D05 同一承诺 ID 改承诺人被身份拒绝；未给 ID 时当前另记新承诺而非同一身份校验', async () => {
  // 先正常登记一条 open 承诺，取得真实查询返回的承诺 ID。
  const step1 = planNext(makeBaseIndex(), {
    chapterId: 'ch-d-002',
    title: '许诺',
    text: OPEN_TEXT,
    stateChanges: [openProposal()],
  });
  assert.equal(step1.ok, true, JSON.stringify({ ok: step1.ok, code: step1.code }));
  const step1Chapters = { [step1.chapterFile.path]: step1.chapterFile.text };
  const beforeHistory = await queryStory(step1.nextIndex, step1Chapters, { scope: 'history', matters: [CONTENT] });
  const beforePending = await queryStory(step1.nextIndex, step1Chapters, { scope: 'pending', matters: [CONTENT] });
  assert.equal(beforeHistory.ok, true);
  assert.equal(beforePending.ok, true);
  assert.equal(beforeHistory.promises.length, 1);
  assert.equal(beforePending.promises.length, 1);
  const beforeView = beforeHistory.promises[0];
  const promiseId = beforeView.promiseId;
  const projectedBefore = projectPromises(step1.nextIndex.storyRecords);
  assert.equal(projectedBefore.length, 1);
  assert.equal(projectedBefore[0].promiseId, promiseId);
  assert.equal(beforeView.recordId, promiseId, '只有 open 事件时查询返回的 recordId 即承诺 ID');
  assert.equal(beforeView.status, 'open');

  // 1) 确有同一承诺 ID：故意把承诺人从 P01 改成 P03，其余字段保持，核身份拒绝。
  const withId = planNext(step1.nextIndex, {
    chapterId: 'ch-d-003',
    title: '改承诺人',
    text: DELIVERY_QUOTE,
    stateChanges: [{
      kind: 'promise',
      recordId: promiseId,
      status: 'fulfilled',
      promisor: 'P03',
      promisee: 'P02',
      content: CONTENT,
      basisQuote: DELIVERY_QUOTE,
    }],
  });
  const afterRejectHistory = await queryStory(step1.nextIndex, step1Chapters, { scope: 'history', matters: [CONTENT] });
  const afterRejectPending = await queryStory(step1.nextIndex, step1Chapters, { scope: 'pending', matters: [CONTENT] });
  const oldAfterReject = afterRejectHistory.ok
    ? afterRejectHistory.promises.find(promise => promise.promiseId === promiseId)
    : undefined;

  // 2) 没给 ID：保持同一事项内容，但承诺人改成 P03，看产品是否把它当作新记录。
  const withoutId = planNext(step1.nextIndex, {
    chapterId: 'ch-d-003',
    title: '无号新记',
    text: DELIVERY_QUOTE,
    stateChanges: [{
      kind: 'promise',
      promiseKind: 'promise',
      promisor: 'P03',
      promisee: 'P02',
      content: CONTENT,
      status: 'fulfilled',
      basisQuote: DELIVERY_QUOTE,
    }],
  });
  let withoutIdObs;
  if (withoutId.ok) {
    const chapters = {
      [step1.chapterFile.path]: step1.chapterFile.text,
      [withoutId.chapterFile.path]: withoutId.chapterFile.text,
    };
    const projected = projectPromises(withoutId.nextIndex.storyRecords);
    const oldPromise = projected.find(promise => promise.promiseId === promiseId);
    const newPromises = projected.filter(promise => promise.promiseId !== promiseId);
    const history = await queryStory(withoutId.nextIndex, chapters, { scope: 'history', matters: [CONTENT] });
    const pending = await queryStory(withoutId.nextIndex, chapters, { scope: 'pending', matters: [CONTENT] });
    const oldView = history.ok ? history.promises.find(promise => promise.promiseId === promiseId) : undefined;
    const newView = history.ok ? history.promises.find(promise => promise.promiseId !== promiseId) : undefined;
    withoutIdObs = {
      planOk: true,
      code: null,
      oldStatus: oldPromise?.status ?? null,
      oldEvents: oldPromise?.events.length ?? null,
      oldPending: pending.ok ? pending.promises.some(promise => promise.promiseId === promiseId) : null,
      separatePromiseCreated: newPromises.length === 1,
      newPromisor: newPromises[0]?.promisor ?? null,
      newStatus: newPromises[0]?.status ?? null,
      historyPromises: history.ok ? history.promises.length : null,
      historyOldStatus: oldView?.status ?? null,
      historyNewStatus: newView?.status ?? null,
      pendingPromises: pending.ok ? pending.promises.length : null,
    };
  } else {
    // 若未来产品拒绝未给 ID 的改承诺人提交，保留真实拒绝码供复验。
    const history = await queryStory(step1.nextIndex, step1Chapters, { scope: 'history', matters: [CONTENT] });
    const pending = await queryStory(step1.nextIndex, step1Chapters, { scope: 'pending', matters: [CONTENT] });
    const oldView = history.ok ? history.promises.find(promise => promise.promiseId === promiseId) : undefined;
    withoutIdObs = {
      planOk: false,
      code: withoutId.code,
      oldStatus: oldView?.status ?? null,
      oldEvents: oldView?.historyCount ?? null,
      oldPending: pending.ok ? pending.promises.some(promise => promise.promiseId === promiseId) : null,
      separatePromiseCreated: false,
      newPromisor: null,
      newStatus: null,
      historyPromises: history.ok ? history.promises.length : null,
      historyOldStatus: oldView?.status ?? null,
      historyNewStatus: null,
      pendingPromises: pending.ok ? pending.promises.length : null,
    };
  }

  emitObs('D05', PRODUCT_ENTRIES, {
    promiseIdFromQuery: typeof promiseId === 'string',
    withId: {
      planOk: withId.ok,
      code: withId.ok ? null : withId.code,
      oldStatusAfterReject: oldAfterReject?.status ?? null,
      oldPendingAfterReject: afterRejectPending.ok
        ? afterRejectPending.promises.some(promise => promise.promiseId === promiseId)
        : null,
    },
    withoutId: withoutIdObs,
  }, true, [
    '带同一承诺 ID 却改承诺人时，身份冲突可由程序拒绝',
    '未给 ID 时，提交人是否想更新旧承诺、产品应拒绝还是另记新承诺，需要主笔/产品决策；当前结果只是现状观察',
  ]);

  // 带 ID 的身份拒绝：真实拒绝码、错误时无下一索引。
  assert.equal(withId.ok, false);
  assert.equal(withId.code, 'story_record_identity_mismatch');
  assert.equal(Object.hasOwn(withId, 'nextIndex'), false);
  assert.equal(afterRejectHistory.ok, true);
  assert.equal(afterRejectPending.ok, true);
  assert.equal(afterRejectHistory.promises.length, 1);
  assert.equal(oldAfterReject?.promiseId, promiseId);
  assert.equal(oldAfterReject?.status, 'open', '身份拒绝后旧承诺保持 open');
  assert.equal(oldAfterReject?.historyCount, 1, '身份拒绝后旧承诺不得多出结清事件');
  assert.equal(afterRejectPending.promises.length, 1);

  // 未给 ID：无论当前接受还是未来拒绝，旧承诺都不得被悄悄结清。
  assert.equal(withoutIdObs.oldStatus, 'open', '未给 ID 的提交不得把旧承诺改成已结清');
  assert.equal(withoutIdObs.oldEvents, 1, '未给 ID 的提交不得改动旧承诺的事件数');
  assert.equal(withoutIdObs.oldPending, true, '旧承诺仍应在待办中可查');
  if (withoutIdObs.planOk) {
    assert.equal(withoutIdObs.separatePromiseCreated, true, '当前实现把未给 ID 的 fulfilled 另记为一条新承诺');
    assert.equal(withoutIdObs.newPromisor, 'P03');
    assert.equal(withoutIdObs.newStatus, 'fulfilled');
    assert.equal(withoutIdObs.historyPromises, 2, '旧 open 与新 fulfilled 两条承诺同事项并存');
    assert.equal(withoutIdObs.pendingPromises, 1, '待办里只剩旧承诺那条');
  } else {
    assert.equal(withoutIdObs.planOk, false);
    assert.equal(typeof withoutIdObs.code, 'string');
    assert.ok(withoutIdObs.code.length > 0);
    assert.equal(withoutIdObs.separatePromiseCreated, false);
    assert.equal(withoutIdObs.historyPromises, 1, '拒绝后不得生成可查询的新承诺');
  }
});

test('D06 交付结清后查询端章文件变化：标待核并回待办，状态不回 open、索引版本不被改写', async () => {
  const normalInput = Object.freeze({
    text: DONE_TEXT,
    content: CONTENT,
    opened: OPEN_QUOTE,
    settled: DELIVERY_QUOTE,
  });
  const driftedInput = Object.freeze({ ...normalInput, drift: true });
  const normal = await probePromise(normalInput);
  const drifted = await probePromise(driftedInput);
  // 再跑一次正常输入：drift 只影响它自己的内存副本，没有全局缓存或残留状态。
  const normalAgain = await probePromise(normalInput);

  // 直接观察查询端漂移：索引仍是计划返回的 nextIndex，只改内存章文件副本。
  const plan = planNext(makeBaseIndex(), {
    chapterId: 'ch-d-002',
    title: '交付',
    text: DONE_TEXT,
    stateChanges: [openProposal(), settledProposal(DELIVERY_QUOTE)],
  });
  let direct = {
    planOk: plan.ok,
    code: plan.ok ? null : plan.code,
  };
  let indexRevisionUnchanged = null;
  let driftedFileHashDiffers = null;
  if (plan.ok) {
    const indexBefore = JSON.stringify(plan.nextIndex);
    const normalChapterFiles = { [plan.chapterFile.path]: plan.chapterFile.text };
    // 只让内存章文件副本变化：去掉交付原句，索引对象与 revisionId 保持计划返回值。
    const driftedChapterText = plan.chapterFile.text.split(DELIVERY_QUOTE).join('');
    assert.notEqual(driftedChapterText, plan.chapterFile.text, '夹具前提：查询端章文件副本确有变化');
    const driftedChapterFiles = { [plan.chapterFile.path]: driftedChapterText };

    const normalPending = await queryStory(plan.nextIndex, normalChapterFiles, { scope: 'pending', matters: [CONTENT] });
    const normalHistory = await queryStory(plan.nextIndex, normalChapterFiles, { scope: 'history', matters: [CONTENT] });
    const driftPending = await queryStory(plan.nextIndex, driftedChapterFiles, { scope: 'pending', matters: [CONTENT] });
    const driftHistory = await queryStory(plan.nextIndex, driftedChapterFiles, { scope: 'history', matters: [CONTENT] });

    const normalView = normalHistory.ok ? normalHistory.promises[0] : undefined;
    const driftView = driftHistory.ok ? driftHistory.promises[0] : undefined;
    const indexChapter = plan.nextIndex.chapters.at(-1);
    indexRevisionUnchanged = indexChapter?.revisionId === chapterRevisionOf(DONE_TEXT)
      && JSON.stringify(plan.nextIndex) === indexBefore;
    driftedFileHashDiffers = indexChapter?.revisionId !== sha256Revision(driftedChapterText);

    direct = {
      planOk: true,
      code: null,
      normalPendingPromises: normalPending.ok ? normalPending.promises.length : null,
      normalHistoryPromises: normalHistory.ok ? normalHistory.promises.length : null,
      normalStatus: normalView?.status ?? null,
      normalStatusReview: normalView?.statusReview ?? null,
      normalStatusSinceSource: normalView?.statusSince.sourceStatus ?? null,
      normalStatusSinceRevisionMatches: normalView?.statusSince.revisionMatches ?? null,
      normalHistoryStatuses: normalView?.history?.map(event => event.status) ?? null,
      driftPendingPromises: driftPending.ok ? driftPending.promises.length : null,
      driftHistoryPromises: driftHistory.ok ? driftHistory.promises.length : null,
      driftStatus: driftView?.status ?? null,
      driftStatusReview: driftView?.statusReview ?? null,
      driftStatusSinceSource: driftView?.statusSince.sourceStatus ?? null,
      driftStatusSinceRevisionMatches: driftView?.statusSince.revisionMatches ?? null,
      driftHistoryStatuses: driftView?.history?.map(event => event.status) ?? null,
      driftLatestBasisStillDelivery: driftView?.statusSince.quote === DELIVERY_QUOTE,
    };
  }

  emitObs('D06', ALL_ENTRIES, {
    normal: {
      planOk: normal.planOk,
      code: normal.code,
      status: normal.status,
      latestBasisMatchesDelivery: normal.latestBasis === DELIVERY_QUOTE,
      sourceStatus: normal.sourceStatus,
      statusReview: normal.statusReview,
      pending: normal.pending,
    },
    drifted: {
      planOk: drifted.planOk,
      code: drifted.code,
      status: drifted.status,
      latestBasisMatchesDelivery: drifted.latestBasis === DELIVERY_QUOTE,
      sourceStatus: drifted.sourceStatus,
      statusReview: drifted.statusReview,
      pending: drifted.pending,
    },
    normalAgain: {
      planOk: normalAgain.planOk,
      status: normalAgain.status,
      sourceStatus: normalAgain.sourceStatus,
      statusReview: normalAgain.statusReview,
      pending: normalAgain.pending,
    },
    direct,
    indexRevisionUnchanged,
    driftedFileHashDiffers,
  }, true, [
    '查询端章文件变化后是否还算兑现，须由主笔重读原文判断；程序只保留索引里的 fulfilled 并把来源标成待核',
    '程序不得擅自把状态改回 open，也不得改写索引版本号；这里只能核到它没有这样做',
  ]);

  assert.equal(normal.planOk, true);
  assert.equal(normal.code, null);
  assert.equal(normal.status, 'fulfilled');
  assert.equal(normal.latestBasis, DELIVERY_QUOTE);
  assert.equal(normal.sourceStatus, 'verified');
  assert.equal(normal.statusReview, 'verified');
  assert.equal(normal.pending, 0);

  assert.equal(drifted.planOk, true);
  assert.equal(drifted.code, null);
  assert.equal(drifted.status, 'fulfilled', '来源失效不得擅自把状态改回 open');
  assert.equal(drifted.latestBasis, DELIVERY_QUOTE, '历史依据仍由查询投影返回');
  assert.equal(drifted.sourceStatus, 'file_changed', 'statusSince.sourceStatus 应指出处章文件已变');
  assert.equal(drifted.statusReview, 'needs_review');
  assert.equal(drifted.pending, 1, '结清待核应重新出现在待办里');

  assert.equal(normalAgain.planOk, true);
  assert.equal(normalAgain.status, 'fulfilled');
  assert.equal(normalAgain.sourceStatus, 'verified', '重跑应回到正常来源，不依赖上一次 drift 的缓存或文件');
  assert.equal(normalAgain.statusReview, 'verified');
  assert.equal(normalAgain.pending, 0);

  assert.equal(direct.planOk, true);
  assert.equal(direct.normalPendingPromises, 0);
  assert.equal(direct.normalHistoryPromises, 1);
  assert.equal(direct.normalStatus, 'fulfilled');
  assert.equal(direct.normalStatusReview, 'verified');
  assert.equal(direct.normalStatusSinceSource, 'verified');
  assert.equal(direct.normalStatusSinceRevisionMatches, true);
  assert.deepEqual(direct.normalHistoryStatuses, ['open', 'fulfilled']);

  assert.equal(direct.driftPendingPromises, 1);
  assert.equal(direct.driftHistoryPromises, 1);
  assert.equal(direct.driftStatus, 'fulfilled', '历史查询里的状态仍是 fulfilled，不改回 open');
  assert.equal(direct.driftStatusReview, 'needs_review');
  assert.equal(direct.driftStatusSinceSource, 'file_changed');
  // revisionMatches 只比较“索引登记版本”与“记录依据版本”；两者仍一致、而副本哈希不同，
  // 说明改写只发生在内存章文件副本，索引版本号没有被重写。
  assert.equal(direct.driftStatusSinceRevisionMatches, true, '索引章节版本与记录依据版本仍一致，未随内存副本改写');
  assert.deepEqual(direct.driftHistoryStatuses, ['open', 'fulfilled'], '历史事件状态保持原样');
  assert.equal(direct.driftLatestBasisStillDelivery, true);

  assert.equal(indexRevisionUnchanged, true, '查询不得改写计划返回的索引对象');
  assert.equal(driftedFileHashDiffers, true, '内存章文件副本与索引登记的版本号确实不同');
});

test('D07 LF、CRLF 和 CR 冻结后同一履约依据不得误报来源变化，真实漂移仍待核', async () => {
  const sample = { content: CONTENT, opened: OPEN_QUOTE, settled: DELIVERY_QUOTE };
  for (const nl of ['\n', '\r\n', '\r']) {
    const text = DONE_TEXT.replaceAll('\n', nl);
    const healthy = await probePromise(Object.freeze({ ...sample, text }));
    assert.deepEqual(healthy, {
      planOk: true, code: null, status: 'fulfilled', latestBasis: DELIVERY_QUOTE,
      sourceStatus: 'verified', statusReview: 'verified', pending: 0,
    });
    const drift = await probePromise(Object.freeze({ ...sample, text, drift: true }));
    assert.deepEqual(drift, {
      ...healthy, sourceStatus: 'file_changed', statusReview: 'needs_review', pending: 1,
    });
  }
  emitObs('D07', ['normalizeDraftText', ...ALL_ENTRIES],
    { frozenForms: 3, verified: 3, driftChecks: 3 }, false, []);
});
