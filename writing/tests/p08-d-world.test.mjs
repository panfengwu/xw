/**
 * D｜物件交接与履约：traceWorldFollowup 的独立纯函数测试（并行 08，开发分支）。
 *
 * 只从 ../dist/domain/world-followup.js 调真实导出；正式形状的记录全部由
 * ../dist/domain/story-records.js 的 applyStoryChanges 实调生成并用 parseStoryRecord 复核。
 * 不读任务目录、源码、日志或其它组的文件来推导预期，也不访问真实作品、模型或网络；
 * 所有编号、正文与引句都是本文件自造的合成短串。
 *
 * 覆盖：正例（同句兑现 → same_passage）、倒序/乱序、同句换版（stale）、仅前缀等位与
 * 同文异章/异偏移（different_passages）、引句 trim、同名不同物、持有人未变只改归属、
 * 承诺侧与物件侧坏中段、他人代为履行、open/fulfilled/broken/waived 与末条状态优先、
 * 链身份一致性、断链/跨对象/重号/多根/分叉/环/不可达、缺任一侧、跨支与无 branchId
 * 旧行、版本门禁与 promiseId 形状、坏结构/上限、冻结输入与无缓存、无回显与白名单、
 * __proto__ 等普通标识、异常安全。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceWorldFollowup } from '../dist/domain/world-followup.js';
import * as worldFollowupModule from '../dist/domain/world-followup.js';
import { applyStoryChanges, parseStoryRecord } from '../dist/domain/story-records.js';
import { traceHoldingTrail } from '../dist/domain/holding-trail.js';

/* ------------------------------------------------------------------ */
/* 合成材料：章、修订与建链辅助                                        */
/* ------------------------------------------------------------------ */

const REV_A = `sha256:${'a'.repeat(64)}`;
const REV_B = `sha256:${'b'.repeat(64)}`;
const REV_C = `sha256:${'c'.repeat(64)}`;

// H1：TAKE (0,1)、HAND (5,2)、STILL (10,3)
const H1 = 'TAKE\nHAND\nSTILL';
// H2：FUL1 (0,1)、FUL2 (5,2)、BROKEN (10,3)、WAIVED (17,4)
const H2 = 'FUL1\nFUL2\nBROKEN\nWAIVED';
// H3：AB (0,1)、CD (3,2)、AB\nCD (0,1)
const H3 = 'AB\nCD';

const CORE_KEYS = ['comparison', 'holding', 'ok', 'promise'];
const HOLDING_KEYS = ['holderAt', 'state', 'steps'];
const PROMISE_KEYS = ['state', 'status', 'statusAt', 'steps'];
const STEP_KEYS = ['check', 'index', 'point'];
const POINT_KEYS = ['line', 'offset'];
const FAILURE_KEYS = ['code', 'ok'];
const CHECK_VALUES = ['unavailable', 'stale', 'unique', 'multiple', 'missing'];
const STATUS_VALUES = ['open', 'fulfilled', 'broken', 'waived'];
const COMPARISON_VALUES = ['same_passage', 'different_passages', 'not_comparable'];

/** 期望：核心正式场景（p1 idx0、h1 idx1、h2 idx2、p2 idx3）。 */
const CORE_EXPECTED = deepFreeze({
  ok: true,
  holding: {
    state: 'located',
    steps: [
      { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
    ],
    holderAt: 2,
  },
  promise: {
    state: 'located',
    steps: [
      { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
    ],
    status: 'fulfilled',
    statusAt: 3,
  },
  comparison: 'same_passage',
});

const UNKNOWN_HOLDING = { state: 'unknown', steps: [], holderAt: null };
const UNKNOWN_PROMISE = { state: 'unknown', steps: [], status: null, statusAt: null };

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/** 一次章切片；默认用 H1。 */
function chap(chapterId = 'H1', revisionId = REV_A, text = H1) {
  return { chapterId, revisionId, text };
}

/** 生成可预期的 holding/promise 记录号；prefix 用来区分别支或别场景。 */
function idMaker(prefix = '') {
  let n = 0;
  return kind => `${prefix}${kind === 'holding' ? 'H' : 'W'}-${String(++n)}`;
}

/** 实调 applyStoryChanges 追加正式形状记录；失败即刻报出，不静默。 */
function applyFormal(baseRecords, proposals, chapterId, revisionId, branchId, nextId) {
  assert.equal(Array.isArray(proposals) && proposals.length > 0, true, '夹具必须有提案');
  const result = applyStoryChanges(
    baseRecords,
    proposals,
    { chapterId, revisionId, quote: proposals[0].basisQuote },
    branchId,
    nextId,
  );
  assert.equal(result.ok, true, `applyStoryChanges 应成功（${result.ok ? '' : result.code}）`);
  return result.records;
}

/** 逐条用旧解析器复核夹具：applyStoryChanges 产出的记录必须是正式形状。 */
function assertFormal(records, label = '正式夹具') {
  for (const [index, record] of records.entries()) {
    const parsed = parseStoryRecord(record, `records[${String(index)}]`);
    assert.equal(parsed.ok, true, `${label} records[${String(index)}] 应通过 parseStoryRecord`);
  }
}

/** 用 applyStoryChanges 单独造一条合法记录（用于非目标、对照或重号夹具）。 */
function formalRecord(proposals, chapterId, revisionId, branchId, id) {
  return applyFormal([], proposals, chapterId, revisionId, branchId, () => id)[0];
}

/**
 * 核心场景（全部由 applyStoryChanges 实调生成）：
 * - idx0 承诺 open，依据 H1/TAKE；
 * - idx1 物件首次有据持有 P1（TAKE）；
 * - idx2 交接给 P2（HAND）；
 * - idx3 承诺 fulfilled，依据同为 H1/HAND。
 */
function buildCore() {
  const nextId = idMaker();
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '核心场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 物件与承诺分处不同章：物件在 H1，承诺在 H2；两边互不借位。 */
function buildSplit() {
  const nextId = idMaker('SP-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'FUL1',
  }], 'H2', REV_B, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'FUL2',
  }], 'H2', REV_B, 'S1', nextId);

  assertFormal(records, '分章场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 前缀与同偏移对照：H3 里 "AB" 与 "AB\nCD" 同在 offset 0，只有引句不同。 */
function buildPrefix() {
  const nextId = idMaker('PF-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'CD',
  }], 'H3', REV_C, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'AB',
  }], 'H3', REV_C, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'AB\nCD',
  }], 'H3', REV_C, 'S1', nextId);

  assertFormal(records, '前缀场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H3', REV_C, H3)],
  };
}

/** 同文异章：H1 与 H2 正文逐字相同但章与修订不同。 */
function buildSameTextTwoChapters() {
  const nextId = idMaker('ST-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H2', REV_B, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H2', REV_B, 'S1', nextId);

  assertFormal(records, '同文异章场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H1)],
  };
}

/** 同章同版但异偏移：交接依据 HAND (5,2)，兑现依据 STILL (10,3)。 */
function buildOffset() {
  const nextId = idMaker('OF-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'STILL',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '异偏移场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1)],
  };
}

/** 同一支线两件同名 O1：第一件在 H1、由 P1 持有；第二件在 H2、由 P9 持有。 */
function buildSameName() {
  const nextId = idMaker('SN-');
  let records = applyFormal([], [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'first O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[1];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', newIdentity: true, holder: 'P9', state: 'second O1 at P9', basisQuote: 'FUL2',
  }], 'H2', REV_B, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '同名不同物场景');
  return {
    records,
    holdingIdFirst: records[0].holdingId,
    holdingIdSecond: records[2].holdingId,
    promiseId: records[1].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 持有人未变、只改归属：root 明确 holder=P1，次条只改 owner=P3 并在 STILL 处有据。 */
function buildOwnerChange() {
  const nextId = idMaker('OW-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O2', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O2', subjectKind: 'item', holder: 'P1', state: 'O2 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O2', owner: 'P3', state: 'O2 owned by P3', basisQuote: 'STILL',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '只改归属场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1)],
  };
}

/** 承诺侧坏中段：open(TAKE) → 重申 open(H2/FUL1) → fulfilled(H1/HAND)。 */
function buildPromiseMiddle() {
  const nextId = idMaker('PM-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'open', basisQuote: 'FUL1',
  }], 'H2', REV_B, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '承诺坏中段场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 物件侧坏中段：root(TAKE) → 中间交接(H2/FUL1) → 末次交接(H1/STILL)；承诺 fulfilled(HAND)。 */
function buildHoldingMiddle() {
  const nextId = idMaker('HM-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'FUL1',
  }], 'H2', REV_B, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P3', state: 'O1 handed to P3', basisQuote: 'STILL',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '物件坏中段场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 他人代为履行：许诺人 P1、受诺人 P2，实际做成的是 P3；依据可落在任一章。 */
function buildThirdParty(settlementBasis = 'HAND', chapterId = 'H1', revisionId = REV_A) {
  const nextId = idMaker('TP-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', doneBy: 'P3', basisQuote: settlementBasis,
  }], chapterId, revisionId, 'S1', nextId);

  assertFormal(records, '代为履行场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 一条承诺链到指定结局：open 不追加；其余追加一条同章同句的结清事件。 */
function buildSettlement(status) {
  const nextId = idMaker('SE-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  if (status !== 'open') {
    records = applyFormal(records, [{
      kind: 'promise', recordId: p1.promiseId, status, basisQuote: 'HAND',
    }], 'H1', REV_A, 'S1', nextId);
  }

  assertFormal(records, `承诺结局 ${status}`);
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  };
}

/** 单条已兑现链：只有一条 fulfilled 记录（根即末条），用于核 statusAt=0 仍能比较。 */
function buildSingleFulfilled(settlementBasis = 'HAND') {
  const nextId = idMaker('SF-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1',
    status: 'fulfilled', doneBy: 'P3', basisQuote: settlementBasis,
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '单条已兑现场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1)],
  };
}

/** 末条状态优先：open → fulfilled → open（后文又记回未结清）。 */
function buildReopened() {
  const nextId = idMaker('RO-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'open', basisQuote: 'STILL',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '末条状态优先场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1)],
  };
}

/** 承诺是别人交代的待办（assignment），链身份四字段一致。 */
function buildAssignment() {
  const nextId = idMaker('AS-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'assignment', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], 'H1', REV_A, 'S1', nextId);

  assertFormal(records, '待办场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    chapters: [chap('H1', REV_A, H1)],
  };
}

/** 别支 S2 的独立正式链：承诺 open(FUL1)、物件在 P7(FUL2)；记录号带 S2- 前缀。 */
function buildS2() {
  const nextId = idMaker('S2-');
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P7', promisee: 'P8', content: 'other task', basisQuote: 'FUL1',
  }], 'H2', REV_B, 'S2', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'O2', subjectKind: 'item', holder: 'P7', state: 'O2 at P7', basisQuote: 'FUL2',
  }], 'H2', REV_B, 'S2', nextId);

  assertFormal(records, '别支场景');
  return {
    records,
    promiseId: records[0].promiseId,
    holdingId: records[1].holdingId,
  };
}

/** 全字段带金丝雀标记的正式链：用于核“结果不回显任何输入内容”。 */
function buildCanary() {
  const nextId = idMaker('CANARY-');
  const chapter = { chapterId: 'CHAPTER-CANARY', revisionId: REV_A, text: 'QUOTE-CANARY\nQUOTE2-CANARY' };
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'PROMISOR-CANARY', promisee: 'PROMISEE-CANARY',
    content: 'CONTENT-CANARY', basisQuote: 'QUOTE-CANARY',
  }], 'CHAPTER-CANARY', REV_A, 'BRANCH-CANARY', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: 'SUBJ-CANARY', subjectKind: 'item', holder: 'HOLDER-CANARY',
    state: 'STATE-CANARY', basisQuote: 'QUOTE-CANARY',
  }], 'CHAPTER-CANARY', REV_A, 'BRANCH-CANARY', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: 'SUBJ-CANARY', holder: 'HOLDER2-CANARY', state: 'STATE2-CANARY', basisQuote: 'QUOTE2-CANARY',
  }], 'CHAPTER-CANARY', REV_A, 'BRANCH-CANARY', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', doneBy: 'DONE-CANARY', note: 'NOTE-CANARY',
    basisQuote: 'QUOTE2-CANARY',
  }], 'CHAPTER-CANARY', REV_A, 'BRANCH-CANARY', nextId);

  for (const record of records) record.comment = 'COMMENT-CANARY';
  assertFormal(records, '金丝雀场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    branchId: 'BRANCH-CANARY',
    chapters: [chapter],
  };
}

/** __proto__ / constructor / toString 等普通字符串标识（不当作对象键）。 */
function buildSpecial() {
  let n = 0;
  const nextId = kind => {
    n += 1;
    if (kind === 'promise') return n === 1 ? 'toString' : 'constructor';
    return n === 2 ? '__proto__' : 'hasOwnProperty';
  };
  let records = applyFormal([], [{
    kind: 'promise', promiseKind: 'promise', promisor: '__proto__', promisee: 'valueOf',
    content: 'deliver O1', basisQuote: 'TAKE',
  }], '__proto__', REV_A, 'constructor', nextId);
  const p1 = records[0];

  records = applyFormal(records, [{
    kind: 'holding', subject: '__proto__', subjectKind: 'item', holder: 'valueOf', state: 'X1', basisQuote: 'TAKE',
  }], '__proto__', REV_A, 'constructor', nextId);

  records = applyFormal(records, [{
    kind: 'holding', subject: '__proto__', holder: 'constructor', state: 'X2', basisQuote: 'HAND',
  }], '__proto__', REV_A, 'constructor', nextId);

  records = applyFormal(records, [{
    kind: 'promise', recordId: p1.promiseId, status: 'fulfilled', doneBy: 'hasOwnProperty', basisQuote: 'HAND',
  }], '__proto__', REV_A, 'constructor', nextId);

  assertFormal(records, '特殊标识场景');
  return {
    records,
    holdingId: records[1].holdingId,
    promiseId: records[0].promiseId,
    branchId: 'constructor',
    chapters: [chap('__proto__', REV_A, H1)],
  };
}

/* ------------------------------------------------------------------ */
/* 断言辅助                                                            */
/* ------------------------------------------------------------------ */

/** 输入构造：默认 V1/V1、支线 S1。 */
function coreInput(built, overrides = {}) {
  return {
    versionId: 'V1',
    expectedVersionId: 'V1',
    chapters: built.chapters,
    branchId: built.branchId ?? 'S1',
    holdingId: built.holdingId,
    promiseId: built.promiseId,
    records: built.records,
    ...overrides,
  };
}

/** 冻结输入、调用真实实现、核对输入未被改写。 */
function run(input) {
  const snapshot = structuredClone(input);
  deepFreeze(input);
  const result = traceWorldFollowup(input);
  assert.deepEqual(input, snapshot, 'traceWorldFollowup 不得修改输入');
  return result;
}

/** 直接调用一次，确认不抛原生异常。 */
function attempt(input) {
  let result;
  assert.doesNotThrow(() => { result = traceWorldFollowup(input); }, 'traceWorldFollowup 不得抛原生异常');
  return result;
}

function assertFailure(result, code, label = '') {
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, `${label}：失败只给 ok/code`);
  assert.deepEqual(result, { ok: false, code }, label);
}

function expectFailure(input, code, label = '') {
  const result = attempt(input);
  assertFailure(result, code, label);
  return result;
}

function assertNoEcho(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label}结果不应回显 ${JSON.stringify(token)}`);
  }
}

/** 成功结果严格白名单与内部一致性。 */
function assertSuccessShape(result) {
  assert.deepEqual(Object.keys(result).sort(), CORE_KEYS, '顶层键白名单');
  assert.equal(result.ok, true);
  assert.equal(COMPARISON_VALUES.includes(result.comparison), true, `未知 comparison：${String(result.comparison)}`);

  assert.deepEqual(Object.keys(result.holding).sort(), HOLDING_KEYS);
  assert.equal(['located', 'pending', 'unknown'].includes(result.holding.state), true);
  assert.equal(Array.isArray(result.holding.steps), true);
  assert.equal(result.holding.holderAt === null || Number.isInteger(result.holding.holderAt), true);
  if (result.holding.state !== 'located') assert.equal(result.holding.holderAt, null, '非 located 的 holderAt 必须为 null');
  if (result.holding.state === 'unknown') assert.deepEqual(result.holding.steps, [], 'unknown 不带 steps');

  assert.deepEqual(Object.keys(result.promise).sort(), PROMISE_KEYS);
  assert.equal(['located', 'pending', 'unknown'].includes(result.promise.state), true);
  assert.equal(Array.isArray(result.promise.steps), true);
  if (result.promise.state !== 'located') {
    assert.equal(result.promise.status, null, '非 located 的 status 必须为 null');
    assert.equal(result.promise.statusAt, null, '非 located 的 statusAt 必须为 null');
  } else {
    assert.equal(STATUS_VALUES.includes(result.promise.status), true);
    assert.equal(Number.isInteger(result.promise.statusAt), true);
    assert.equal(result.promise.steps.length > 0, true, 'located 必须给出 steps');
  }
  if (result.promise.state === 'unknown') assert.deepEqual(result.promise.steps, [], 'unknown 不带 steps');

  for (const step of [...result.holding.steps, ...result.promise.steps]) {
    assert.deepEqual(Object.keys(step).sort(), STEP_KEYS);
    assert.equal(Number.isInteger(step.index) && step.index >= 0, true);
    assert.equal(CHECK_VALUES.includes(step.check), true, `未知 check：${String(step.check)}`);
    if (step.point === null) {
      assert.notEqual(step.check, 'unique', 'unique 必须给 point');
      continue;
    }
    assert.equal(step.check, 'unique', '只有 unique 才给 point');
    assert.deepEqual(Object.keys(step.point).sort(), POINT_KEYS);
    assert.equal(Number.isInteger(step.point.offset) && step.point.offset >= 0, true);
    assert.equal(Number.isInteger(step.point.line) && step.point.line >= 1, true);
  }

  const comparable = result.holding.state === 'located' && result.holding.holderAt !== null
    && result.promise.state === 'located' && result.promise.status === 'fulfilled';
  if (comparable) {
    assert.equal(result.comparison === 'not_comparable', false, '两边条件齐备时必须给出可比较类别');
  } else {
    assert.equal(result.comparison, 'not_comparable', '条件不齐时必须 not_comparable');
  }
}

/* ------------------------------------------------------------------ */
/* D01 正例：同句兑现与最后交接同章同版同偏移同句                      */
/* ------------------------------------------------------------------ */

test('D01 正例：applyStoryChanges 造正式记录；交接与兑现同章同版同偏移同句 → same_passage', () => {
  const core = buildCore();
  // 夹具前提：applyStoryChanges 产出的正式链（不通过被测实现反推）。
  assert.equal(core.records.length, 4);
  assert.deepEqual(core.records.map(record => record.kind), ['promise', 'holding', 'holding', 'promise']);
  assert.equal(core.records[0].status, 'open');
  assert.equal(core.records[3].status, 'fulfilled');
  assert.equal(core.records[1].holdingId, core.records[2].holdingId);
  assert.equal(core.records[2].previousRecordId, core.records[1].recordId);
  assert.equal(core.records[0].promiseId, core.records[3].promiseId);
  assert.equal(core.records[3].previousRecordId, core.records[0].recordId);
  assert.equal(core.records[1].basis.quote, 'TAKE');
  assert.equal(core.records[2].basis.quote, 'HAND');
  assert.equal(core.records[3].basis.quote, 'HAND');
  assert.equal(core.records[3].basis.chapterId, core.records[2].basis.chapterId);
  assert.equal(core.records[3].basis.revisionId, core.records[2].basis.revisionId);

  const input = coreInput(core);
  const result = run(input);
  assertSuccessShape(result);
  assert.deepEqual(result, CORE_EXPECTED);

  // 07 旧入口在冻结原输入上仍给出原结果：holding 恰为 07 成功结果去掉 ok。
  assert.deepEqual(traceHoldingTrail(input), { ok: true, ...result.holding });

  assert.deepEqual(Object.keys(worldFollowupModule), ['traceWorldFollowup'], '只允许一个运行时导出');
  assertNoEcho(result, ['O1', 'P1', 'P2', 'TAKE', 'HAND', 'STILL', 'H1', 'H2', 'S1', 'deliver', 'W-1', 'W-4', 'H-2', 'H-3', 'sha256']);
});

/* ------------------------------------------------------------------ */
/* D02 倒序与乱序：链序只来自 previousRecordId                         */
/* ------------------------------------------------------------------ */

test('D02 倒序与乱序：链序只来自 previousRecordId，index 保持 records 原下标', () => {
  const core = buildCore();

  // 完全倒序：[p2, h2, h1, p1] → p2 idx0、h2 idx1、h1 idx2、p1 idx3。
  const reversed = run(coreInput(core, { records: [...core.records].reverse() }));
  assertSuccessShape(reversed);
  assert.deepEqual(reversed, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 1, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 1,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 3, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 0, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 0,
    },
    comparison: 'same_passage',
  }, '倒序不改链序，只改原始下标');

  // 另一乱序：[h2, p1, p2, h1] → h2 idx0、p1 idx1、p2 idx2、h1 idx3。
  const shuffledRecords = [core.records[2], core.records[0], core.records[3], core.records[1]];
  const shuffled = run(coreInput(core, { records: shuffledRecords }));
  assertSuccessShape(shuffled);
  assert.deepEqual(shuffled, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 3, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 0, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 0,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 2,
    },
    comparison: 'same_passage',
  }, '乱序不按数组顺序取链');
});

/* ------------------------------------------------------------------ */
/* D03 同句换版：正文逐字相同但修订/章变了就是 stale                   */
/* ------------------------------------------------------------------ */

test('D03 同句换版：同文改修订即 stale；仅一侧换版时另一侧仍 located 但 comparison 为 not_comparable', () => {
  // 1) 整章同文换修订：H1 原文不变但修订从 REV_A 换成 REV_B → 两侧步骤全 stale。
  const core = buildCore();
  const allStale = run(coreInput(core, {
    chapters: [chap('H1', REV_B, H1), chap('H2', REV_B, H2)],
  }));
  assertSuccessShape(allStale);
  assert.deepEqual(allStale, {
    ok: true,
    holding: {
      state: 'pending',
      steps: [
        { index: 1, check: 'stale', point: null },
        { index: 2, check: 'stale', point: null },
      ],
      holderAt: null,
    },
    promise: {
      state: 'pending',
      steps: [
        { index: 0, check: 'stale', point: null },
        { index: 3, check: 'stale', point: null },
      ],
      status: null,
      statusAt: null,
    },
    comparison: 'not_comparable',
  }, '同文不同修订不得按同文转移定位');

  // 2) 分章：物件在 H1、承诺在 H2；正常时两边各自 located，但依据不在同一章 → different_passages。
  const split = buildSplit();
  const splitOk = run(coreInput(split));
  assertSuccessShape(splitOk);
  assert.deepEqual(splitOk, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'different_passages',
  }, 'H1 的 HAND 与 H2 的 FUL2 同偏移但不同章');

  // 3) 只换物件侧章版本：holding pending、holderAt null；承诺仍在原版 located 且 fulfilled → not_comparable。
  const splitStale = run(coreInput(split, {
    chapters: [chap('H1', REV_C, H1), chap('H2', REV_B, H2)],
  }));
  assertSuccessShape(splitStale);
  assert.deepEqual(splitStale, {
    ok: true,
    holding: {
      state: 'pending',
      steps: [
        { index: 1, check: 'stale', point: null },
        { index: 2, check: 'stale', point: null },
      ],
      holderAt: null,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'not_comparable',
  }, '物件侧 pending 时即使承诺 fulfilled 也不比较');
});

/* ------------------------------------------------------------------ */
/* D04 比较口径：前缀等位、同文异章、同章异偏移、引句 trim            */
/* ------------------------------------------------------------------ */

test('D04 比较口径：同章同版同偏移但引句不同（仅前缀等位）、同文异章、同章异偏移都 different_passages；引句只按 trim 后比较', () => {
  // 1) 仅前缀等位：holding 依据 H3 "AB" (0,1)，兑现依据 H3 "AB\nCD" 同在 (0,1)；同章同版同偏移，但引句不同。
  const prefix = run(coreInput(buildPrefix()));
  assertSuccessShape(prefix);
  assert.deepEqual(prefix, {
    ok: true,
    holding: {
      state: 'located',
      steps: [{ index: 1, check: 'unique', point: { offset: 0, line: 1 } }],
      holderAt: 1,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 3, line: 2 } },
        { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
      ],
      status: 'fulfilled',
      statusAt: 2,
    },
    comparison: 'different_passages',
  }, '同章同版同偏移但一为前缀：引句不同即不同处');

  // 2) 同文异章：H1 与 H2 正文逐字相同，依据都在 HAND (5,2)，但章与修订不同。
  const twoChapters = run(coreInput(buildSameTextTwoChapters()));
  assertSuccessShape(twoChapters);
  assert.deepEqual(twoChapters, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'different_passages',
  }, '同一句同偏移但落在不同章：不同处');

  // 3) 同章同版不同偏移：交接依据 HAND (5,2)，兑现依据 STILL (10,3)。
  const offset = run(coreInput(buildOffset()));
  assertSuccessShape(offset);
  assert.deepEqual(offset, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 10, line: 3 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'different_passages',
  }, '同章同版但偏移不同：不同处');

  // 4) 引句仅首尾留白不同：记录原句 "  HAND  " 与 "HAND" 按旧口径 trim 后同一句，仍 same_passage。
  const core = buildCore();
  const padded = structuredClone(core.records);
  padded[3] = { ...padded[3], basis: { ...padded[3].basis, quote: '  HAND  ' } };
  assert.equal(parseStoryRecord(padded[3]).ok, true, '带首尾留白的依据仍是合法正式记录');
  const paddedResult = run(coreInput(core, { records: padded }));
  assertSuccessShape(paddedResult);
  assert.deepEqual(paddedResult, CORE_EXPECTED, '同一 trim 后引句与同偏移同版同章仍 same_passage');
});

/* ------------------------------------------------------------------ */
/* D05 同名不同物：只按显式 holdingId 取件                             */
/* ------------------------------------------------------------------ */

test('D05 同名不同物：同一支线两件同名 O1 各按显式 holdingId 成链，互不串链', () => {
  const built = buildSameName();
  assert.equal(built.records[0].subject, 'O1');
  assert.equal(built.records[2].subject, 'O1');
  assert.notEqual(built.holdingIdFirst, built.holdingIdSecond, '同名两件应有不同 holdingId');
  assert.equal(built.records[2].changes.holder, 'P9');

  const first = run(coreInput(built, { holdingId: built.holdingIdFirst }));
  assertSuccessShape(first);
  assert.deepEqual(first, {
    ok: true,
    holding: {
      state: 'located',
      steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
      holderAt: 0,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'different_passages',
  }, '第一件 O1 只取 H1 那一事件，不串入第二件的 H2 依据');

  const second = run(coreInput(built, { holdingId: built.holdingIdSecond }));
  assertSuccessShape(second);
  assert.deepEqual(second, {
    ok: true,
    holding: {
      state: 'located',
      steps: [{ index: 2, check: 'unique', point: { offset: 5, line: 2 } }],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'different_passages',
  }, '第二件同名 O1 另成一条链：H2/FUL2 与 H1/HAND 不同章');

  assert.notEqual(first.holding.holderAt, second.holding.holderAt, '同名两件的持有人下标不得混淆');
  assert.equal(first.promise.statusAt, 3);
  assert.equal(second.promise.statusAt, 3);
});

/* ------------------------------------------------------------------ */
/* D06 持有人未变只改归属：仍取最后明确 holder 记录                    */
/* ------------------------------------------------------------------ */

test('D06 持有人未变只改归属：holderAt 仍指最后明确 changes.holder 的记录，比较用该记录依据而非末事件', () => {
  const built = buildOwnerChange();
  const h1 = built.records[1];
  const h2 = built.records[2];
  assert.equal(h1.changes.holder, 'P1');
  assert.equal(h1.changes.owner, undefined);
  assert.equal(h2.changes.holder, undefined, '夹具前提：次条只改归属，不给 holder');
  assert.equal(h2.changes.owner, 'P3');
  assert.equal(h2.previousRecordId, h1.recordId);

  const result = run(coreInput(built));
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 10, line: 3 } },
      ],
      holderAt: 1,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 0, line: 1 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'same_passage',
  }, '比较的是 holderAt=1 的 TAKE 依据，而不是末事件 STILL；故为 same_passage');
});

/* ------------------------------------------------------------------ */
/* D07 承诺侧坏中段：pending 保留 steps，status/statusAt 不给          */
/* ------------------------------------------------------------------ */

test('D07 承诺侧坏中段：中间依据 unavailable/stale/missing/multiple 均 pending 并保留 steps，status/statusAt 为 null', () => {
  const built = buildPromiseMiddle();
  assert.deepEqual(built.records.map(record => record.kind), ['promise', 'holding', 'holding', 'promise', 'promise']);
  assert.equal(built.records[3].status, 'open');
  assert.equal(built.records[4].status, 'fulfilled');

  // 基线：三处依据都在 → located，末条 fulfilled 与交接 HAND 同处 → same_passage。
  const base = run(coreInput(built));
  assertSuccessShape(base);
  assert.deepEqual(base, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 4, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 4,
    },
    comparison: 'same_passage',
  });

  const variants = [
    ['unavailable', [chap('H1', REV_A, H1)], 'unavailable'],
    ['stale', [chap('H1', REV_A, H1), chap('H2', REV_C, H2)], 'stale'],
    ['missing', [chap('H1', REV_A, H1), chap('H2', REV_B, 'ZZZ\nZZZ')], 'missing'],
    ['multiple', [chap('H1', REV_A, H1), chap('H2', REV_B, 'FUL1\nFUL1')], 'multiple'],
  ];
  for (const [label, chapters, check] of variants) {
    const result = run(coreInput(built, { chapters }));
    assertSuccessShape(result);
    assert.deepEqual(result, {
      ok: true,
      holding: {
        state: 'located',
        steps: [
          { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
        ],
        holderAt: 2,
      },
      promise: {
        state: 'pending',
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 3, check, point: null },
          { index: 4, check: 'unique', point: { offset: 5, line: 2 } },
        ],
        status: null,
        statusAt: null,
      },
      comparison: 'not_comparable',
    }, `承诺坏中段（${label}）：保留逐项结果但不给状态、不比较`);
  }
});

/* ------------------------------------------------------------------ */
/* D08 物件侧坏中段：07 给 pending；承诺 fulfilled 也不比较            */
/* ------------------------------------------------------------------ */

test('D08 物件侧坏中段：holding pending/holderAt null，即使承诺 located fulfilled 也 not_comparable', () => {
  const built = buildHoldingMiddle();
  assert.deepEqual(built.records.map(record => record.kind), ['promise', 'holding', 'holding', 'holding', 'promise']);

  // 基线：三处依据都在 → holding located（最后 holder=P3 在 STILL），承诺 fulfilled 在 HAND → different_passages。
  const base = run(coreInput(built));
  assertSuccessShape(base);
  assert.deepEqual(base, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 10, line: 3 } },
      ],
      holderAt: 3,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 4, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 4,
    },
    comparison: 'different_passages',
  });

  const variants = [
    ['unavailable', [chap('H1', REV_A, H1)], 'unavailable'],
    ['stale', [chap('H1', REV_A, H1), chap('H2', REV_C, H2)], 'stale'],
    ['missing', [chap('H1', REV_A, H1), chap('H2', REV_B, 'ZZZ\nZZZ')], 'missing'],
    ['multiple', [chap('H1', REV_A, H1), chap('H2', REV_B, 'FUL1\nFUL1')], 'multiple'],
  ];
  for (const [label, chapters, check] of variants) {
    const result = run(coreInput(built, { chapters }));
    assertSuccessShape(result);
    assert.deepEqual(result, {
      ok: true,
      holding: {
        state: 'pending',
        steps: [
          { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 2, check, point: null },
          { index: 3, check: 'unique', point: { offset: 10, line: 3 } },
        ],
        holderAt: null,
      },
      promise: {
        state: 'located',
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 4, check: 'unique', point: { offset: 5, line: 2 } },
        ],
        status: 'fulfilled',
        statusAt: 4,
      },
      comparison: 'not_comparable',
    }, `物件坏中段（${label}）：holderAt 必为 null，故不比较`);
  }
});

/* ------------------------------------------------------------------ */
/* D09 其他人代为履行：doneBy 不必是 promisor                          */
/* ------------------------------------------------------------------ */

test('D09 其他人代为履行：doneBy=P3 不等于 promisor=P1 仍成链、仍能 fulfilled；不同章依据给不同比较', () => {
  // 1) 兑现依据与交接同句（H1/HAND）：same_passage，且链身份只看四字段。
  const same = buildThirdParty('HAND', 'H1', REV_A);
  const p2 = same.records[3];
  assert.equal(p2.status, 'fulfilled');
  assert.equal(p2.doneBy, 'P3');
  assert.equal(p2.promisor, 'P1');
  assert.equal(p2.promisee, 'P2');
  const sameResult = run(coreInput(same));
  assertSuccessShape(sameResult);
  assert.deepEqual(sameResult, CORE_EXPECTED, '代为履行不影响链成立与比较');
  assertNoEcho(sameResult, ['P3', 'doneBy', 'O1', 'P1', 'P2']);

  // 2) 兑现依据落在 H2/FUL2：仍 located 且 fulfilled，但与 H1/HAND 不同章 → different_passages。
  const other = buildThirdParty('FUL2', 'H2', REV_B);
  assert.equal(other.records[3].doneBy, 'P3');
  assert.equal(other.records[3].basis.chapterId, 'H2');
  const otherResult = run(coreInput(other));
  assertSuccessShape(otherResult);
  assert.deepEqual(otherResult, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'different_passages',
  }, '他人代为履行且依据在别章：仍只按原文比较');
});

/* ------------------------------------------------------------------ */
/* D10 承诺结局：open / fulfilled / broken / waived 与末条优先         */
/* ------------------------------------------------------------------ */

test('D10 承诺结局：open 不自动结清、只有 fulfilled 才比较；broken/waived 不比较；末条状态优先', () => {
  const locatedHolding = {
    state: 'located',
    steps: [
      { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
    ],
    holderAt: 2,
  };
  const twoSteps = [
    { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
    { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
  ];
  const oneStep = [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }];

  const cases = [
    ['open', 'open', 0, 'not_comparable', 3, oneStep],
    ['fulfilled', 'fulfilled', 3, 'same_passage', 4, twoSteps],
    ['broken', 'broken', 3, 'not_comparable', 4, twoSteps],
    ['waived', 'waived', 3, 'not_comparable', 4, twoSteps],
  ];
  for (const [label, status, statusAt, comparison, recordCount, steps] of cases) {
    const built = buildSettlement(status);
    assert.equal(built.records.length, recordCount, `${label} 夹具记录数`);
    assert.equal(built.records[0].status, 'open');
    if (status !== 'open') assert.equal(built.records[3].status, status);
    const result = run(coreInput(built));
    assertSuccessShape(result);
    assert.deepEqual(result, {
      ok: true,
      holding: locatedHolding,
      promise: { state: 'located', steps, status, statusAt },
      comparison,
    }, `${label}：${status === 'fulfilled' ? '已兑现才比较' : '未结清/毁约/免除不比较'}`);
  }

  // open 不按后文没提自动结清：H2 正文与后续章节都在，链上只有 open 一条，status 仍是 open。
  const openBuilt = buildSettlement('open');
  assert.equal(openBuilt.records.length, 3);
  assert.equal(openBuilt.records.filter(record => record.kind === 'promise').length, 1);
  const openResult = run(coreInput(openBuilt, {
    chapters: [chap('H1', REV_A, H1), chap('H2', REV_B, H2)],
  }));
  assert.equal(openResult.promise.status, 'open');
  assert.equal(openResult.comparison, 'not_comparable');

  // 末条状态优先：open → fulfilled → open，最后一条仍是 open，故 status=open、statusAt=末条下标，不比较。
  const reopened = buildReopened();
  assert.equal(reopened.records[3].status, 'fulfilled');
  assert.equal(reopened.records[4].status, 'open');
  const reopenedResult = run(coreInput(reopened));
  assertSuccessShape(reopenedResult);
  assert.deepEqual(reopenedResult, {
    ok: true,
    holding: locatedHolding,
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
        { index: 4, check: 'unique', point: { offset: 10, line: 3 } },
      ],
      status: 'open',
      statusAt: 4,
    },
    comparison: 'not_comparable',
  }, 'status 取链末条真实状态，statusAt 为末条原下标');
});

/* ------------------------------------------------------------------ */
/* D11 链身份一致性：promiseKind/promisor/promisee/content            */
/* ------------------------------------------------------------------ */

test('D11 链身份一致性：同链 promiseKind/promisor/promisee/content 任一不同 → chain；assignment 一致可通过', () => {
  const core = buildCore();
  assert.deepEqual(run(coreInput(core)), CORE_EXPECTED, '基线链应 located');

  const patches = [
    ['promiseKind', { promiseKind: 'assignment' }],
    ['promisor', { promisor: 'P9' }],
    ['promisee', { promisee: 'P9' }],
    ['content', { content: 'other content' }],
  ];
  for (const [label, patch] of patches) {
    const mutated = structuredClone(core.records);
    mutated[3] = { ...mutated[3], ...patch };
    assert.equal(parseStoryRecord(mutated[3]).ok, true, `${label} 变体本身仍是合法记录`);
    const result = run(coreInput(core, { records: mutated }));
    assertFailure(result, 'chain', `同链 ${label} 不同`);
    assert.equal('holding' in result, false, 'chain 失败不输出半截 holding');
    assert.equal('promise' in result, false, 'chain 失败不输出半截 promise');
    assertNoEcho(result, ['P9', 'other content', 'O1', 'P1'], `同链 ${label} 失败`);
  }

  // 一致的 assignment 链：双方 promiseKind 都是 assignment，链成立。
  const assignment = buildAssignment();
  assert.equal(assignment.records[0].promiseKind, 'assignment');
  assert.equal(assignment.records[3].promiseKind, 'assignment');
  assert.equal(assignment.records[3].promiseId, assignment.records[0].promiseId);
  const assignmentResult = run(coreInput(assignment));
  assertSuccessShape(assignmentResult);
  assert.deepEqual(assignmentResult, CORE_EXPECTED, '待办与承诺同用四字段链身份，assignment 链可 located');
});

/* ------------------------------------------------------------------ */
/* D12 坏链：断链/跨对象/重号/多根/分叉/环/不可达 → chain             */
/* ------------------------------------------------------------------ */

test('D12 坏链：承诺与物件两侧的断链、跨对象引用、重号、多根、分叉、环、不可达都整份 chain', () => {
  const core = buildCore();
  const base = core.records;
  const p1 = base[0];
  const h1 = base[1];
  const h2 = base[2];
  const p2 = base[3];
  const clone = () => structuredClone(base);

  const cases = [];

  // 承诺侧：前驱缺失（断链）。
  {
    const records = clone();
    records[3].previousRecordId = 'W-GHOST';
    cases.push(['promise-prev-missing', records]);
  }
  // 承诺侧：前驱指向 holding 记录（跨对象引用）。
  {
    const records = clone();
    records[3].previousRecordId = h2.recordId;
    cases.push(['promise-prev-to-holding', records]);
  }
  // 承诺侧：前驱指向别条非目标承诺（跨对象引用）。
  {
    const records = clone();
    records.push(formalRecord([{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'unrelated', basisQuote: 'TAKE',
    }], 'H1', REV_A, 'S1', 'NT-1'));
    records[3].previousRecordId = 'NT-1';
    cases.push(['promise-prev-to-other-promise', records]);
  }
  // 承诺侧：两个目标事件重号。
  {
    const records = clone();
    records[3].recordId = p1.recordId;
    cases.push(['duplicate-target-record-id', records]);
  }
  // 承诺侧：目标 recordId 与别件 holding 重号。
  {
    const records = clone();
    records.push(formalRecord([{
      kind: 'holding', subject: 'O2', subjectKind: 'item', holder: 'P7', state: 'other', basisQuote: 'STILL',
    }], 'H1', REV_A, 'S1', 'OH-1'));
    records[3].recordId = 'OH-1';
    cases.push(['target-collides-with-other-holding', records]);
  }
  // 承诺侧：目标 recordId 与别支非目标承诺重号。
  {
    const records = clone();
    records.push(formalRecord([{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'other', basisQuote: 'TAKE',
    }], 'H1', REV_A, 'S2', p2.recordId));
    cases.push(['target-collides-with-other-promise', records]);
  }
  // 承诺侧：两个根（末条删去前驱）。
  {
    const records = clone();
    delete records[3].previousRecordId;
    cases.push(['two-roots', records]);
  }
  // 承诺侧：分叉（末条与新增目标事件都指向 p1）。
  {
    const records = clone();
    records.push({
      ...structuredClone(p2),
      recordId: 'W-ALT',
      previousRecordId: p1.recordId,
    });
    cases.push(['branching', records]);
  }
  // 承诺侧：自环。
  {
    const records = clone();
    records[3].previousRecordId = records[3].recordId;
    cases.push(['self-loop', records]);
  }
  // 承诺侧：双节点环且没有根。
  {
    const records = clone();
    records[0].previousRecordId = p2.recordId;
    records[3].previousRecordId = p1.recordId;
    cases.push(['cycle-no-root', records]);
  }
  // 承诺侧：根之外还有一个不可达的环。
  {
    const records = clone();
    const alt = { ...structuredClone(p2), recordId: 'W-CYC' };
    records.push(alt);
    records[3].previousRecordId = 'W-CYC';
    alt.previousRecordId = p2.recordId;
    cases.push(['unreachable-cycle', records]);
  }
  // 物件侧：断链（由 07 判 chain 并原样投影）。
  {
    const records = clone();
    records[2].previousRecordId = 'H-GHOST';
    cases.push(['holding-prev-missing', records]);
  }
  // 物件侧：前驱指向承诺记录（跨对象引用）。
  {
    const records = clone();
    records[2].previousRecordId = p1.recordId;
    cases.push(['holding-prev-to-promise', records]);
  }
  // 物件侧：目标 recordId 与承诺重号。
  {
    const records = clone();
    records[2].recordId = p2.recordId;
    cases.push(['holding-collides-with-promise', records]);
  }
  // 物件侧：分叉。
  {
    const records = clone();
    records.push({
      ...structuredClone(h2),
      recordId: 'H-ALT',
      previousRecordId: h1.recordId,
    });
    cases.push(['holding-branching', records]);
  }

  for (const [label, records] of cases) {
    assertFormal(records, `${label} 夹具`);
    const result = run(coreInput(core, { records }));
    assertFailure(result, 'chain', label);
    assert.equal('holderAt' in result || 'promise' in result || 'holding' in result, false, `${label}：失败不输出半截链`);
    assertNoEcho(result, ['W-GHOST', 'H-GHOST', 'W-ALT', 'H-ALT', 'W-CYC', 'NT-1', 'OH-1', 'W-1', 'W-4', 'H-2', 'H-3', 'O1', 'P1'], `${label}：`);
  }

  // 对照：非目标之间的重号不牵连目标链（与 07 同口径）。
  const dupPromises = [
    formalRecord([{
      kind: 'promise', promiseKind: 'promise', promisor: 'P9', promisee: 'P9', content: 'dup one', basisQuote: 'TAKE',
    }], 'H1', REV_A, 'S1', 'DUP-W'),
    formalRecord([{
      kind: 'promise', promiseKind: 'promise', promisor: 'P8', promisee: 'P8', content: 'dup two', basisQuote: 'HAND',
    }], 'H1', REV_A, 'S2', 'DUP-W'),
  ];
  const dupHoldings = [
    formalRecord([{
      kind: 'holding', subject: 'O9', subjectKind: 'item', holder: 'P9', state: 'dup one', basisQuote: 'TAKE',
    }], 'H1', REV_A, 'S1', 'DUP-H'),
    formalRecord([{
      kind: 'holding', subject: 'O8', subjectKind: 'item', holder: 'P8', state: 'dup two', basisQuote: 'HAND',
    }], 'H1', REV_A, 'S2', 'DUP-H'),
  ];
  const withNonTargetDuplicates = [...clone(), ...dupHoldings, ...dupPromises];
  assertFormal(withNonTargetDuplicates, '非目标重号对照');
  const control = run(coreInput(core, { records: withNonTargetDuplicates }));
  assertSuccessShape(control);
  assert.deepEqual(control, CORE_EXPECTED, '非目标重号不牵连目标链，目标原下标不变');
});

/* ------------------------------------------------------------------ */
/* D13 缺任一侧与跨支身份                                              */
/* ------------------------------------------------------------------ */

test('D13 缺任一侧与跨支身份：缺物件/缺承诺/双缺、别支同号不借位、无 branchId 旧行、跨支前驱与重号', () => {
  const core = buildCore();
  const input = coreInput(core);

  // 1) 缺物件侧：holding unknown，承诺照常 located fulfilled，但无 holderAt 可比较。
  const missingHolding = run({ ...input, holdingId: 'NOPE-O' });
  assertSuccessShape(missingHolding);
  assert.deepEqual(missingHolding, {
    ok: true,
    holding: UNKNOWN_HOLDING,
    promise: CORE_EXPECTED.promise,
    comparison: 'not_comparable',
  });

  // 2) 缺承诺侧：承诺 unknown（不向同文/旧支借位），物件照常 located，但不比较。
  const missingPromise = run({ ...input, promiseId: 'NOPE-W' });
  assertSuccessShape(missingPromise);
  assert.deepEqual(missingPromise, {
    ok: true,
    holding: CORE_EXPECTED.holding,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  });

  // 3) 双侧都缺。
  const bothMissing = run({ ...input, holdingId: 'NOPE-O', promiseId: 'NOPE-W' });
  assertSuccessShape(bothMissing);
  assert.deepEqual(bothMissing, {
    ok: true,
    holding: UNKNOWN_HOLDING,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  });

  // 4) 空 records：双侧 unknown，只有固定形状。
  const emptyResult = run({
    versionId: 'V1', expectedVersionId: 'V1', chapters: [], branchId: 'S1',
    holdingId: 'O1', promiseId: 'W1', records: [],
  });
  assertSuccessShape(emptyResult);
  assert.deepEqual(emptyResult, {
    ok: true,
    holding: UNKNOWN_HOLDING,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  });

  // 5) 别支同号：S2 的记录被改成与 S1 相同的 holdingId/promiseId（记录号仍不同）；
  //    两边都只取本人支线，互不借位、互不串链，原下标按整表计。
  const s2 = buildS2();
  const s2SameIds = structuredClone(s2.records);
  s2SameIds[0].promiseId = core.promiseId;
  s2SameIds[1].holdingId = core.holdingId;
  assertFormal(s2SameIds, '同号别支');
  const combined = [...core.records, ...s2SameIds];

  const s1Result = run(coreInput(core, { records: combined }));
  assertSuccessShape(s1Result);
  assert.deepEqual(s1Result, CORE_EXPECTED, 'S1 只取 S1 链，别支同号不串入');

  const s2Result = run(coreInput(core, { branchId: 'S2', records: combined }));
  assertSuccessShape(s2Result);
  assert.deepEqual(s2Result, {
    ok: true,
    holding: {
      state: 'located',
      steps: [{ index: 5, check: 'unique', point: { offset: 5, line: 2 } }],
      holderAt: 5,
    },
    promise: {
      state: 'located',
      steps: [{ index: 4, check: 'unique', point: { offset: 0, line: 1 } }],
      status: 'open',
      statusAt: 4,
    },
    comparison: 'not_comparable',
  }, 'S2 只取 S2 记录，与 S1 的同号身份互不借位');

  // 6) 第三条支线 S3：两条链都不在，双侧 unknown。
  const s3Result = run(coreInput(core, { branchId: 'S3', records: combined }));
  assertSuccessShape(s3Result);
  assert.deepEqual(s3Result, {
    ok: true,
    holding: UNKNOWN_HOLDING,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  });

  // 7) 无 branchId 的旧行不借位：删掉 branchId 后，旧记录不再属于任何显式支线。
  const legacy = structuredClone(core.records).map(record => {
    const copy = { ...record };
    delete copy.branchId;
    return copy;
  });
  assertFormal(legacy, '无 branchId 旧行');
  const legacyResult = run(coreInput(core, { records: legacy }));
  assertSuccessShape(legacyResult);
  assert.deepEqual(legacyResult, {
    ok: true,
    holding: UNKNOWN_HOLDING,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  }, '旧行缺 branchId 不得被显式支线借用');

  // 8) 跨支前驱：S1 目标事件的前驱指向 S2 记录 → 整份 chain。
  const s2Plain = buildS2();
  const crossPromiseRecords = [...structuredClone(core.records), ...structuredClone(s2Plain.records)];
  crossPromiseRecords[3].previousRecordId = crossPromiseRecords[4].recordId; // S2 承诺记录
  assertFormal(crossPromiseRecords, '跨支前驱（承诺）');
  const crossPromise = run(coreInput(core, { records: crossPromiseRecords }));
  assertFailure(crossPromise, 'chain', '承诺前驱跨支');

  const crossHoldingRecords = [...structuredClone(core.records), ...structuredClone(s2Plain.records)];
  crossHoldingRecords[2].previousRecordId = crossHoldingRecords[5].recordId; // S2 物件记录
  assertFormal(crossHoldingRecords, '跨支前驱（物件）');
  const crossHolding = run(coreInput(core, { records: crossHoldingRecords }));
  assertFailure(crossHolding, 'chain', '物件前驱跨支');

  // 9) 跨支重号：别支记录与目标事件 recordId 相同 → 目标 recordId 在全表不唯一 → chain。
  const s2Dup = structuredClone(s2Plain.records);
  s2Dup[0].recordId = core.records[0].recordId;
  assertFormal(s2Dup, '跨支重号');
  const dupRecords = [...structuredClone(core.records), ...s2Dup];
  const dupResult = run(coreInput(core, { records: dupRecords }));
  assertFailure(dupResult, 'chain', '目标 recordId 跨支重号');
});

/* ------------------------------------------------------------------ */
/* D14 版本门禁、promiseId 形状与根对象                                */
/* ------------------------------------------------------------------ */

test('D14 版本门禁、promiseId 形状与根对象：先双键再 promiseId，异版优先，不裁边、长串可过', () => {
  const core = buildCore();
  const base = () => coreInput(core);

  // 异版优先：即使 promiseId/记录/章都坏，合法双键不同先返回 version。
  expectFailure({ ...base(), versionId: 'V2' }, 'version', '异版');
  expectFailure({ ...base(), versionId: 'V2', promiseId: '  ', records: [{ kind: 'nope' }] }, 'version', '异版且余下坏');
  expectFailure({ ...base(), expectedVersionId: 'V2', chapters: null }, 'version', '异版且章坏');
  expectFailure({ ...base(), versionId: 'v1' }, 'version', '大小写不同即异版');

  // 坏版本键：空白/控制/非字符串一律 invalid（不 trim）；两键同为坏也是 invalid。
  for (const patch of [
    { versionId: '' }, { versionId: '  ' }, { versionId: ' V1' }, { versionId: 'V1 ' }, { versionId: 'V1\t' },
    { versionId: 'V\u20281' }, { versionId: 'V\u20291' }, { versionId: null }, { versionId: 1 }, { versionId: {} },
    { expectedVersionId: 'V1 ' }, { expectedVersionId: '' }, { expectedVersionId: null },
    { versionId: 'V1 ', expectedVersionId: 'V1 ' },
  ]) {
    expectFailure({ ...base(), ...patch }, 'invalid', `坏版本键 ${JSON.stringify(patch)}`);
  }
  expectFailure({ ...base(), versionId: new String('V1'), expectedVersionId: 'V1' }, 'invalid', 'String 对象版本键');

  // 长版本串逐字相同可通过；不裁边，带首尾空白即 invalid，合法但不同即 version。
  const longVersion = `V-${'x'.repeat(4096)}`;
  const longResult = run({ ...base(), versionId: longVersion, expectedVersionId: longVersion });
  assert.deepEqual(longResult, CORE_EXPECTED, '长版本串逐字相同可通过');
  expectFailure({ ...base(), versionId: `${longVersion} ` }, 'invalid', '长版本串带尾空白');
  expectFailure({ ...base(), versionId: ` ${longVersion}` }, 'invalid', '长版本串带首空白');
  expectFailure({ ...base(), versionId: `${longVersion.slice(0, -1)}y` }, 'version', '长版本串仅末字符不同');

  // 坏 promiseId：缺键、空白、首尾空白、控制字符、行分隔符、非字符串一律 invalid。
  for (const value of [undefined, null, 1, true, '', ' ', ' W-1', 'W-1 ', '\t', 'W\u0000', 'W\u20281', 'W\u20291', {}, [], new String('W-1')]) {
    expectFailure({ ...base(), promiseId: value }, 'invalid', `坏 promiseId ${String(value)}`);
  }
  // 坏 branchId / holdingId：同样严格。
  for (const key of ['branchId', 'holdingId']) {
    for (const value of ['', ' ', ' S1', 'S1 ', 'S\u0000', 'S\u20281', null, 42, {}]) {
      expectFailure({ ...base(), [key]: value }, 'invalid', `坏 ${key} ${String(value)}`);
    }
  }

  // 基础键缺失。
  for (const [label, patch] of [
    ['missing chapters', { chapters: undefined }],
    ['missing records', { records: undefined }],
    ['missing branchId', { branchId: undefined }],
    ['missing holdingId', { holdingId: undefined }],
    ['missing promiseId', { promiseId: undefined }],
  ]) {
    expectFailure({ ...base(), ...patch }, 'invalid', label);
  }

  // promiseId 形状检查先于两条链：承诺链或物件链坏时，坏 promiseId 仍报 invalid 而非 chain。
  const brokenPromiseChain = structuredClone(core.records);
  brokenPromiseChain[3].previousRecordId = 'W-GHOST';
  expectFailure({ ...base(), records: brokenPromiseChain, promiseId: ' NOPE ' }, 'invalid', 'promiseId 形状先于承诺链');
  const brokenHoldingChain = structuredClone(core.records);
  brokenHoldingChain[2].previousRecordId = 'H-GHOST';
  expectFailure({ ...base(), records: brokenHoldingChain, promiseId: ' NOPE ' }, 'invalid', 'promiseId 形状先于物件链');

  // 非目标承诺的坏链不牵连目标：换成另一个合法 promiseId 后只给 unknown，物件仍 located。
  const unrelatedBroken = structuredClone(core.records);
  unrelatedBroken[3].previousRecordId = 'W-GHOST';
  const unrelated = run({ ...base(), records: unrelatedBroken, promiseId: 'W-OTHER' });
  assertSuccessShape(unrelated);
  assert.deepEqual(unrelated, {
    ok: true,
    holding: CORE_EXPECTED.holding,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  }, '非目标承诺的坏链不牵连；目标缺失只给 unknown');

  // 根必须是普通对象；空原型对象可用。
  for (const [label, value] of [
    ['undefined', undefined],
    ['null', null],
    ['array', []],
    ['string', 'V1'],
    ['number', 1],
    ['boolean', true],
    ['function', () => base()],
    ['Date', Object.assign(new Date(0), base())],
    ['Map', Object.assign(new Map(), base())],
    ['class instance', new (class Input { constructor() { Object.assign(this, base()); } })()],
  ]) {
    expectFailure(value, 'invalid', `非普通对象根：${label}`);
  }

  const nullProto = Object.assign(Object.create(null), base());
  const nullProtoResult = attempt(nullProto);
  assertSuccessShape(nullProtoResult);
  assert.deepEqual(nullProtoResult, CORE_EXPECTED, '空原型普通对象根可用');
});

/* ------------------------------------------------------------------ */
/* D15 结构与上限：坏记录/坏章 invalid；256 章 / 4096 条边界            */
/* ------------------------------------------------------------------ */

test('D15 结构与上限：坏记录、坏章与 promise 可选字段错误整份 invalid；256 章与 4096 条可接受，超限 invalid', () => {
  const core = buildCore();
  const base = () => coreInput(core);
  const badRecords = (records, label) => expectFailure({ ...base(), records }, 'invalid', label);

  // 坏 records 容器与元素。
  const sparseRecords = structuredClone(core.records);
  delete sparseRecords[1];
  for (const [label, records] of [
    ['missing', undefined],
    ['null', null],
    ['object', {}],
    ['string', 'records'],
    ['sparse', sparseRecords],
    ['null element', [null]],
    ['array element', [[]]],
    ['string element', ['R1']],
    ['bad kind', [{ ...structuredClone(core.records[0]), kind: 'note' }]],
    ['bad holding holder', (() => {
      const records = structuredClone(core.records);
      records[1] = { ...records[1], changes: { ...records[1].changes, holder: 42 } };
      return records;
    })()],
    ['bad holding subjectKind', (() => {
      const records = structuredClone(core.records);
      records[1] = { ...records[1], subjectKind: 'thing' };
      return records;
    })()],
  ]) {
    badRecords(records, `坏 records：${label}`);
  }

  // promise 可选字段与标识的严格性（07 解析器会静默放过的也要 invalid）。
  const promiseBadPatches = [
    ['doneBy 类型', { doneBy: 42 }],
    ['doneBy 带空白', { doneBy: ' P3' }],
    ['note 空白', { note: '  ' }],
    ['terms 类型', { terms: 42 }],
    ['promisor 带首空白', { promisor: ' P1' }],
    ['promisee 带尾空白', { promisee: 'P2 ' }],
    ['promiseId 带首空白', { promiseId: ' W-1' }],
    ['previousRecordId 类型', { previousRecordId: 42 }],
    ['previousRecordId 带尾空白', { previousRecordId: 'W-1 ' }],
    ['branchId 类型', { branchId: 42 }],
    ['basis 修订坏', { basis: { chapterId: 'H1', revisionId: 'bad', quote: 'HAND' } }],
    ['basis 引句空白', { basis: { chapterId: 'H1', revisionId: REV_A, quote: '  ' } }],
    ['basis 章号带空白', { basis: { chapterId: ' H1', revisionId: REV_A, quote: 'HAND' } }],
    ['status 非法', { status: 'done' }],
    ['promiseKind 非法', { promiseKind: 'task' }],
  ];
  for (const [label, patch] of promiseBadPatches) {
    const records = structuredClone(core.records);
    records[3] = { ...records[3], ...patch };
    badRecords(records, `坏承诺字段：${label}`);
  }

  // 非目标记录上的坏可选字段同样整份 invalid，不因目标合法而放行。
  const nonTargetBad = [...structuredClone(core.records), {
    ...structuredClone(core.records[0]),
    recordId: 'X-1',
    promiseId: 'X-1',
    doneBy: 42,
  }];
  badRecords(nonTargetBad, '非目标坏承诺字段');

  // 坏章。
  const sparseChapters = [chap('H1', REV_A, H1)];
  sparseChapters[2] = chap('H2', REV_B, H2);
  for (const [label, chapters] of [
    ['missing', undefined],
    ['null', null],
    ['object', {}],
    ['sparse', sparseChapters],
    ['null element', [null]],
    ['string element', ['H1']],
    ['bad revision', [chap('H1', 'bad', H1)]],
    ['uppercase revision', [chap('H1', `sha256:${'A'.repeat(64)}`, H1)]],
    ['duplicate chapterId', [chap('H1', REV_A, H1), chap('H1', REV_B, H2)]],
    ['text not string', [chap('H1', REV_A, null)]],
    ['padded chapterId', [chap(' H1', REV_A, H1)]],
    ['control chapterId', [chap('H1\u0000', REV_A, H1)]],
  ]) {
    expectFailure({ ...base(), chapters }, 'invalid', `坏章：${label}`);
  }

  // 256 章边界可接受；257 章超限 invalid。
  const maxChapters = Array.from({ length: 256 }, (_, index) =>
    chap(index === 0 ? 'H1' : `H${String(index + 1)}`, REV_A, index === 0 ? H1 : ''));
  const maxChaptersResult = run({ ...base(), chapters: maxChapters });
  assertSuccessShape(maxChaptersResult);
  assert.deepEqual(maxChaptersResult, CORE_EXPECTED, '256 章边界可用');
  expectFailure({ ...base(), chapters: [...maxChapters, chap('H257', REV_A, '')] }, 'invalid', '257 章超限');

  // 4096 条边界可接受（目标下标不变）；4097 条超限 invalid。
  const template = core.records[0];
  const fillers = count => Array.from({ length: count }, (_, index) => ({
    ...structuredClone(template),
    recordId: `F-${String(index)}`,
    promiseId: `F-${String(index)}`,
    content: 'other task',
  }));
  const maxRecords = [...core.records, ...fillers(4092)];
  assert.equal(maxRecords.length, 4096);
  const maxRecordsResult = run({ ...base(), records: maxRecords });
  assertSuccessShape(maxRecordsResult);
  assert.deepEqual(maxRecordsResult, CORE_EXPECTED, '4096 条边界可用，目标原下标不变');
  expectFailure({ ...base(), records: [...core.records, ...fillers(4093)] }, 'invalid', '4097 条超限');

  // 章与记录上的未规定额外字段不解读、不复制、不影响结果。
  const extraRecords = structuredClone(core.records);
  extraRecords[1] = { ...extraRecords[1], createdAt: 'T-OLD', extraField: { note: 'IGNORE' } };
  extraRecords[3] = { ...extraRecords[3], fakeStatus: 'broken', fakeDoneBy: 'P9' };
  const extraResult = run({
    ...base(),
    records: extraRecords,
    chapters: [{ ...chap('H1', REV_A, H1), order: 9, note: 'IGNORE-CH' }, { ...chap('H2', REV_B, H2), order: 2 }],
  });
  assertSuccessShape(extraResult);
  assert.deepEqual(extraResult, CORE_EXPECTED, '额外字段不能覆盖真实字段或链身份');
  assertNoEcho(extraResult, ['IGNORE', 'Fake', 'fake', 'T-OLD', 'P9', 'O1', 'P1', 'TAKE', 'HAND']);
});

/* ------------------------------------------------------------------ */
/* D16 冻结输入不变、无缓存、不返回输入引用、07 旧入口不变             */
/* ------------------------------------------------------------------ */

test('D16 冻结输入不可变、无缓存、不返回输入引用；投毒式额外字段与备注不解读；07 旧入口结果不变', () => {
  const core = buildCore();
  const records = structuredClone(core.records);
  records[1].createdAt = 'IGNORE-TIME';
  records[1].comment = 'IGNORE-COMMENT';
  records[3].note = 'NOTE-IGNORE';
  records[3].fakeStatus = 'broken';
  // 追加一条同支但别 promiseId 的“投毒”承诺记录：只应被校验，不应影响目标。
  records.push({
    ...structuredClone(core.records[0]),
    recordId: 'POISON-W',
    promiseId: 'POISON-W',
    content: 'IGNORE-CONTENT',
    note: 'IGNORE-POISON-NOTE',
    extra: 'IGNORE-EXTRA',
  });
  const chapters = [
    { ...chap('H1', REV_A, H1), order: 9, extra: ['IGNORE-CH'] },
    { ...chap('H2', REV_B, H2), note: 'IGNORE-CH-NOTE' },
  ];
  const input = coreInput(core, {
    chapters,
    records,
    // 与结果同名或易混淆的额外字段：一律不解读、不覆盖结果。
    note: 'IGNORE-ROOT-NOTE',
    comparison: 'different_passages',
    status: 'broken',
    state: 'unknown',
    holderAt: 99,
    statusAt: 98,
    extra: { nested: 'IGNORE-NESTED' },
  });
  const snapshot = structuredClone(input);
  deepFreeze(input);

  // 07 旧入口在调用前后结果一致：holding 恰为其成功结果去掉 ok。
  const sevenBefore = traceHoldingTrail(input);
  assert.deepEqual(sevenBefore, { ok: true, ...CORE_EXPECTED.holding });

  const first = traceWorldFollowup(input);
  assert.deepEqual(input, snapshot, '冻结输入（含嵌套）不得被修改');
  assertSuccessShape(first);
  assert.deepEqual(first, CORE_EXPECTED, '投毒额外字段与备注不得改变真实结果');
  assertNoEcho(first, [
    'IGNORE', 'POISON', 'NOTE', 'T-OLD', 'fakeStatus', 'fake',
    'H1', 'H2', 'S1', 'O1', 'P1', 'P2', 'TAKE', 'HAND', 'STILL', 'deliver',
    'W-1', 'W-4', 'H-2', 'H-3', 'POISON-W', 'sha256',
  ]);

  const sevenAfter = traceHoldingTrail(input);
  assert.deepEqual(sevenAfter, sevenBefore, '调用 traceWorldFollowup 前后 07 旧入口结果一致');
  assert.deepEqual(input, snapshot, '两次旧入口调用后输入仍不变');

  // 重复调用：结果相等但不共享可变引用，也不跨调用记忆。
  const second = traceWorldFollowup(input);
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
  assert.notEqual(second.holding, first.holding);
  assert.notEqual(second.holding.steps, first.holding.steps);
  assert.notEqual(second.holding.steps[0], first.holding.steps[0]);
  assert.notEqual(second.holding.steps[0].point, first.holding.steps[0].point);
  assert.notEqual(second.promise, first.promise);
  assert.notEqual(second.promise.steps, first.promise.steps);
  assert.notEqual(second.promise.steps[1].point, first.promise.steps[1].point);
  assert.notEqual(first.holding.steps, input.records, '不得返回输入数组引用');
  assert.notEqual(first.promise.steps, input.records);
  assert.notEqual(first.holding.steps[0], input.records[1]);

  // 改动第一次返回结果，不得污染后续调用。
  first.holding.steps[0].point.offset = 999;
  first.holding.steps[0].point.line = 777;
  first.holding.steps[0].check = 'missing';
  first.holding.steps.push({ index: 99, check: 'unique', point: { offset: 0, line: 1 } });
  first.holding.state = 'pending';
  first.holding.holderAt = 77;
  first.promise.state = 'pending';
  first.promise.steps = [];
  first.promise.status = 'broken';
  first.promise.statusAt = 88;
  first.comparison = 'not_comparable';
  const third = traceWorldFollowup(input);
  assert.deepEqual(third, second, '返回结果被改动后，新调用必须重新计算且不受影响');
  assert.deepEqual(input, snapshot, '多次调用后输入仍不变');
});

/* ------------------------------------------------------------------ */
/* D17 无回显与严格白名单                                              */
/* ------------------------------------------------------------------ */

test('D17 无回显与严格白名单：成功与失败都不回显任何输入内容；模块只导出一个运行时函数', () => {
  const canary = buildCanary();
  const input = {
    versionId: 'V-CANARY',
    expectedVersionId: 'V-CANARY',
    chapters: canary.chapters,
    branchId: canary.branchId,
    holdingId: canary.holdingId,
    promiseId: canary.promiseId,
    records: canary.records,
  };

  assert.deepEqual(Object.keys(worldFollowupModule), ['traceWorldFollowup'], '只允许一个运行时导出');

  const result = run(input);
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 13, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 13, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'same_passage',
  });
  assertNoEcho(result, [
    'CANARY', 'BRANCH', 'HOLDER', 'PROMISOR', 'PROMISEE', 'CONTENT', 'QUOTE', 'CHAPTER',
    'COMMENT', 'NOTE', 'DONE', 'STATE', 'SUBJ', 'sha256', 'aaaa',
  ]);

  // 失败只给固定 code，不附名字、原句、解析器文案或上游对象；异常文本也不回显。
  const versionBad = attempt({ ...input, versionId: 'V-OTHER-CANARY' });
  assertFailure(versionBad, 'version', '异版失败');
  assertNoEcho(versionBad, ['CANARY', 'V-OTHER', 'V-CANARY', 'BRANCH', 'HOLDER']);

  const invalidRecords = structuredClone(canary.records);
  invalidRecords[3] = { ...invalidRecords[3], doneBy: 42 };
  const invalid = attempt({ ...input, records: invalidRecords });
  assertFailure(invalid, 'invalid', '结构非法');
  assertNoEcho(invalid, ['CANARY', 'DONE', 'BRANCH', 'HOLDER', 'PROMISOR', 'PROMISEE', 'QUOTE', 'CHAPTER']);

  const chainRecords = structuredClone(canary.records);
  chainRecords[3] = { ...chainRecords[3], previousRecordId: 'GHOST-CANARY' };
  const chain = attempt({ ...input, records: chainRecords });
  assertFailure(chain, 'chain', '坏链失败');
  assertNoEcho(chain, ['CANARY', 'GHOST', 'BRANCH', 'HOLDER', 'PROMISOR', 'PROMISEE', 'QUOTE', 'CHAPTER']);

  const missingPromise = attempt({ ...input, promiseId: 'NOPE-CANARY' });
  assertSuccessShape(missingPromise);
  assert.deepEqual(missingPromise, {
    ok: true,
    holding: result.holding,
    promise: UNKNOWN_PROMISE,
    comparison: 'not_comparable',
  });
  assertNoEcho(missingPromise, ['CANARY', 'NOPE', 'BRANCH', 'HOLDER', 'PROMISOR', 'PROMISEE', 'QUOTE', 'CHAPTER']);
});

/* ------------------------------------------------------------------ */
/* D18 特殊标识与异常安全                                              */
/* ------------------------------------------------------------------ */

test('D18 特殊标识与异常安全：__proto__/constructor 等按普通字符串处理；抛错 getter 与撤销代理不越界', () => {
  const prototypeKeysBefore = Object.getOwnPropertyNames(Object.prototype).sort();

  // __proto__/constructor/toString/hasOwnProperty 作为支线、物件、承诺、章号与记录号都按普通字符串走 Map。
  const special = buildSpecial();
  assert.equal(special.records[0].recordId, 'toString');
  assert.equal(special.records[1].holdingId, '__proto__');
  assert.equal(special.records[2].previousRecordId, '__proto__');
  assert.equal(special.records[2].recordId, 'hasOwnProperty');
  assert.equal(special.records[3].recordId, 'constructor');
  assert.equal(special.records[3].previousRecordId, 'toString');

  const specialResult = run(coreInput(special));
  assertSuccessShape(specialResult);
  assert.deepEqual(specialResult, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 3, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 3,
    },
    comparison: 'same_passage',
  });
  assertNoEcho(specialResult, [
    '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'TAKE', 'HAND', 'TAKE\nHAND',
  ]);
  assert.equal(({}).holderAt, undefined, '不得把结果写到普通对象原型上');
  assert.equal(({}).constructor, Object, '普通对象的 constructor 不应被编号污染');
  assert.equal(Object.getPrototypeOf({}), Object.prototype, '普通对象原型不应被编号改指');
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), prototypeKeysBefore);

  // 异常安全：抛错 getter 与撤销代理只返回固定 invalid（或先验的 version），不抛原生异常、不回显异常文本。
  const core = buildCore();
  const base = () => coreInput(core);

  const throwingVersion = base();
  Object.defineProperty(throwingVersion, 'versionId', {
    enumerable: true,
    get() { throw new Error('CANARY-VERSION'); },
  });
  const versionGetter = attempt(throwingVersion);
  assertFailure(versionGetter, 'invalid', 'versionId getter 抛错');
  assertNoEcho(versionGetter, ['CANARY']);

  const throwingPromiseId = base();
  Object.defineProperty(throwingPromiseId, 'promiseId', {
    enumerable: true,
    get() { throw new Error('CANARY-PID'); },
  });
  const pidGetter = attempt(throwingPromiseId);
  assertFailure(pidGetter, 'invalid', 'promiseId getter 抛错');
  assertNoEcho(pidGetter, ['CANARY']);

  // 异版优先于 promiseId getter：不读取 promiseId，直接 version。
  const versionFirst = base();
  versionFirst.versionId = 'V2';
  Object.defineProperty(versionFirst, 'promiseId', {
    enumerable: true,
    get() { throw new Error('CANARY-PID2'); },
  });
  const versionFirstResult = attempt(versionFirst);
  assertFailure(versionFirstResult, 'version', '异版先于 promiseId getter');
  assertNoEcho(versionFirstResult, ['CANARY', 'V2']);

  const throwingChapters = base();
  Object.defineProperty(throwingChapters, 'chapters', {
    enumerable: true,
    get() { throw new Error('CANARY-CHAPTERS'); },
  });
  const chaptersGetter = attempt(throwingChapters);
  assertFailure(chaptersGetter, 'invalid', 'chapters getter 抛错');
  assertNoEcho(chaptersGetter, ['CANARY']);

  const throwingRecords = base();
  Object.defineProperty(throwingRecords, 'records', {
    enumerable: true,
    get() { throw new Error('CANARY-RECORDS'); },
  });
  const recordsGetter = attempt(throwingRecords);
  assertFailure(recordsGetter, 'invalid', 'records getter 抛错');
  assertNoEcho(recordsGetter, ['CANARY']);

  const recordsWithGetter = structuredClone(core.records);
  const targetRecord = { ...recordsWithGetter[3] };
  Object.defineProperty(targetRecord, 'content', {
    enumerable: true,
    get() { throw new Error('CANARY-CONTENT'); },
  });
  recordsWithGetter[3] = targetRecord;
  const contentGetter = attempt({ ...base(), records: recordsWithGetter });
  assertFailure(contentGetter, 'invalid', '记录字段 getter 抛错');
  assertNoEcho(contentGetter, ['CANARY']);

  const throwingProxy = new Proxy({}, {
    get() { throw new Error('CANARY-PROXY'); },
  });
  const proxyResult = attempt(throwingProxy);
  assertFailure(proxyResult, 'invalid', '抛错 Proxy 根');
  assertNoEcho(proxyResult, ['CANARY']);

  const revocable = Proxy.revocable({ ...base() }, {});
  revocable.revoke();
  const revokedResult = attempt(revocable.proxy);
  assertFailure(revokedResult, 'invalid', '已撤销 Proxy 根');
  assertNoEcho(revokedResult, ['CANARY']);
});

/* ------------------------------------------------------------------ */
/* D19 公开编号示例：与编号示例.json 的 D 输入/输出逐项一致            */
/* ------------------------------------------------------------------ */

test('D19 编号示例：公开输入给出 located 的 holding/promise、open 状态与 not_comparable', () => {
  // 与任务材料《编号示例.json》的 D 输入/输出逐项对应；散列仅代表身份，全部为合成编号。
  const revisionId = 'sha256:df5079624847c8056807f8d937bf729dd925014ca196a127714b54c4ab2f4608';
  const input = {
    expectedVersionId: 'V8',
    versionId: 'V8',
    chapters: [{ chapterId: 'H1', revisionId, text: 'X1\nQ7 S5\nX2' }],
    branchId: 'M1',
    holdingId: 'O1',
    promiseId: 'W1',
    records: [
      {
        kind: 'promise', recordId: 'W1', branchId: 'M1', promiseId: 'W1', promiseKind: 'promise',
        promisor: 'P1', promisee: 'P2', content: 'Z6', status: 'open',
        basis: { chapterId: 'H1', revisionId, quote: 'X1' },
      },
      {
        kind: 'holding', branchId: 'M1', recordId: 'R1', holdingId: 'O1',
        changes: { state: 'X1', holder: 'P2' }, subject: 'T1', subjectKind: 'item',
        basis: { chapterId: 'H1', revisionId, quote: 'Q7 S5' },
      },
    ],
  };
  const result = run(input);
  assertSuccessShape(result);
  assert.deepEqual(result, {
    ok: true,
    holding: {
      state: 'located',
      steps: [{ index: 1, check: 'unique', point: { offset: 3, line: 2 } }],
      holderAt: 1,
    },
    promise: {
      state: 'located',
      steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
      status: 'open',
      statusAt: 0,
    },
    comparison: 'not_comparable',
  });
  assertNoEcho(result, ['X1', 'Q7 S5', 'X2', 'W1', 'R1', 'O1', 'P1', 'P2', 'T1', 'Z6', 'M1', 'H1']);
});

/* ------------------------------------------------------------------ */
/* D20 单条已兑现链：statusAt=0 不是缺失，仍可比较                     */
/* ------------------------------------------------------------------ */

test('D20 单条已兑现链：根即末条且 statusAt=0 时仍以 fulfilled 比较；同句 same_passage、异句 different_passages', () => {
  // 1) 单条 fulfilled 记录（doneBy=P3）依据 HAND，与最后交接 HAND 同处 → same_passage。
  const handled = buildSingleFulfilled('HAND');
  assert.equal(handled.records.length, 3);
  assert.equal(handled.records[0].kind, 'promise');
  assert.equal(handled.records[0].status, 'fulfilled');
  assert.equal(handled.records[0].previousRecordId, undefined, '单条链的根即末条');
  assert.equal(handled.records[0].doneBy, 'P3');
  const same = run(coreInput(handled));
  assertSuccessShape(same);
  assert.deepEqual(same, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [{ index: 0, check: 'unique', point: { offset: 5, line: 2 } }],
      status: 'fulfilled',
      statusAt: 0,
    },
    comparison: 'same_passage',
  }, 'statusAt=0 仍按 fulfilled 与最后明确持有记录比较');

  // 2) 单条 fulfilled 依据 TAKE，与最后交接 HAND 不同偏移 → different_passages。
  const other = buildSingleFulfilled('TAKE');
  assert.equal(other.records[0].status, 'fulfilled');
  const different = run(coreInput(other));
  assertSuccessShape(different);
  assert.deepEqual(different, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 2, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      holderAt: 2,
    },
    promise: {
      state: 'located',
      steps: [{ index: 0, check: 'unique', point: { offset: 0, line: 1 } }],
      status: 'fulfilled',
      statusAt: 0,
    },
    comparison: 'different_passages',
  }, '单条 fulfilled 与交接不在同一处时仍给出 different_passages');
});

test('D21 两侧核实同一份记录，不能因二次取值把另一份承诺拼给第一份物件', () => {
  const data = coreInput(buildCore());
  const first = data.records;
  const other = first.filter(row => row.kind === 'holding');
  let reads = 0;
  Object.defineProperty(data, 'records', { get() { return ++reads === 1 ? first : other; } });
  assert.deepEqual(traceWorldFollowup(data), CORE_EXPECTED);
  assert.equal(reads, 1);
});

test('D22 不能把继承的依据或状态当作本人记录的自身字段', () => {
  for (const key of ['basis', 'changes']) {
    const input = structuredClone(coreInput(buildCore()));
    const holder = input.records.find(row => row.kind === 'holding');
    holder[key] = Object.create(holder[key]);
    assertFailure(traceWorldFollowup(input), 'invalid', key);
  }
});
