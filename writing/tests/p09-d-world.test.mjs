/**
 * D｜试读主笔案头（世界线）：readDeskWorld 的独立测试（并行 09）。
 *
 * 只从 ../dist/application/trial-desk-world.js 调真实导出；正式记录全部由真实
 * ../dist/domain/story-records.js 的 applyStoryChanges 实调生成，索引用真实
 * parseProjectIndex 解析，试读来源用真实 stageTrialPreviewVersionId +
 * parseStageTrialPreviewSource 生成。全部是临时合成编号与短串，不读取任务目录、
 * 源码、日志或其它组文件来推导预期，不访问真实作品、模型、网络或真实文件系统。
 *
 * 覆盖：正例与早期/中段 recordId 追后续、08 对照、物主更新不替持有人、同句/前缀、
 * 未履行/食言/免除/他人代履行/末条优先、未来章不读不计与越界、异支同号不借、断链/
 * 上游别链/原表目标 recordId 重复 chain、错修订与缺引句保留 pending、端口不可用/
 * 真实哈希不符/身份不符/文件改动 stale 与端口异常 read、同支同目标缺依据章 stale、
 * scope 绑定失败、输入非法与 200 单元边界、成功白名单/无回显/不写世界记忆、
 * 未读无关章、超长全书只读两章、4096 目标与 256 相关章上限。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readDeskWorld } from '../dist/application/trial-desk-world.js';
import * as worldDeskModule from '../dist/application/trial-desk-world.js';
import { applyStoryChanges, parseStoryRecord } from '../dist/domain/story-records.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { parseStageTrialPreviewSource, stageTrialPreviewVersionId } from '../dist/domain/continuation.js';
import { traceWorldFollowup } from '../dist/domain/world-followup.js';

/* ------------------------------------------------------------------ */
/* 合成材料与通用夹具                                                  */
/* ------------------------------------------------------------------ */

const REV = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const OTHER_REV = `sha256:${'e'.repeat(64)}`;

/** 标准合成正文；H1/H2/H3 里 HAND 同在 offset 5、line 2，用来区分“同句异章”。 */
const H1_TEXT = 'TAKE\nHAND\nSTILL\n'; // TAKE(0,1) HAND(5,2) STILL(10,3)
const H2_TEXT = 'FUL1\nHAND\nDONE\n'; // FUL1(0,1) HAND(5,2) DONE(10,3)
const H3_TEXT = 'FUT1\nHAND\nFUT2\n'; // FUT1(0,1) HAND(5,2) FUT2(10,3)

const MAIN_BRANCH = { id: 'main', title: '主线', dir: 'main' };
const SIDE_BRANCH = { id: 'side', title: '别支', dir: 'side' };

/** 深冻结；只用于普通数据（不含 getter/函数）。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

function idMaker(prefix = '') {
  let n = 0;
  return () => `${prefix}${++n}`;
}

function basisOf(row, quote) {
  return { chapterId: row.id, revisionId: row.revisionId, quote };
}

/** 真实 applyStoryChanges 追加正式记录；失败立即报出，不静默。 */
function append(records, proposals, basis, nextId, branchId = 'main') {
  const result = applyStoryChanges(
    records,
    proposals,
    { chapterId: basis.chapterId, revisionId: basis.revisionId, quote: basis.quote ?? proposals[0].basisQuote },
    branchId,
    nextId,
  );
  assert.equal(result.ok, true, `applyStoryChanges 应成功：${result.ok ? '' : `${result.code} ${result.message}`}`);
  return result.records;
}

function assertFormal(records, label = '夹具') {
  records.forEach((record, index) => {
    const parsed = parseStoryRecord(record, `${label}[${String(index)}]`);
    assert.equal(parsed.ok, true, `${label}[${String(index)}] 应通过 parseStoryRecord`);
  });
}

/** 合成作品：章行、正文切片与真实哈希；每章只登记一次。 */
function createBook({ projectId = 'P09', branches = [MAIN_BRANCH] } = {}) {
  const chapters = [];
  const chunks = new Map();
  return {
    projectId,
    branches,
    chapters,
    chunks,
    add(id, order, text, branchId = 'main') {
      assert.equal(chapters.some(chapter => chapter.id === id), false, `重复章号 ${id}`);
      const row = {
        id,
        branchId,
        order,
        title: `第${order}章`,
        file: `${branchId}/${id}.md`,
        revisionId: REV(text),
        origin: 'existing',
        adoptedAt: '2026-01-01T00:00:00.000Z',
      };
      chapters.push(row);
      chunks.set(id, { chapterId: id, revisionId: row.revisionId, text });
      return row;
    },
  };
}

/** 用真实 parseProjectIndex 解析索引；after 只用于在解析后追加“原表重复”等对抗夹具。 */
function buildIndex(book, records, after) {
  const raw = {
    version: 4,
    projectId: book.projectId,
    title: '并行09 D 线合成作品',
    branches: book.branches,
    chapters: book.chapters,
    storyRecords: records,
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, parsed.ok ? '' : parsed.errors.join('；'));
  return after === undefined ? parsed.index : after(parsed.index);
}

/** 真实 stage 试读来源：versionId 由真实函数导出，再经真实解析器校验。 */
function makeSource(index, predecessorId, options = {}) {
  const branchId = options.branchId ?? 'main';
  const projectId = options.projectId ?? index.projectId;
  const predecessor = options.predecessor ?? (() => {
    const row = index.chapters.find(chapter => chapter.id === predecessorId);
    assert.ok(row, `predecessor 章不存在：${String(predecessorId)}`);
    return { chapterId: row.id, revisionId: row.revisionId, order: row.order };
  })();
  const identity = {
    projectId,
    projectDir: options.projectDir ?? '.',
    branchId,
    predecessor,
    sourceContinuationId: options.sourceContinuationId ?? 'cont-d-world',
    draftId: options.draftId ?? 'draft-d-world',
    draftTextSha256: REV(options.draftText ?? 'DRAFT-D-WORLD'),
    reviewId: options.reviewId ?? 'review-d-world',
  };
  const versionId = options.versionId ?? stageTrialPreviewVersionId(identity);
  const source = parseStageTrialPreviewSource({
    kind: 'stage-trial-preview',
    version: 1,
    versionId,
    previewId: options.previewId ?? 'preview-d-world',
    ...identity,
  });
  assert.ok(source, 'source 必须能由现有 parseStageTrialPreviewSource 解析');
  return source;
}

/**
 * 主控 scope 的最小合成：真实 source/index、真实 node:crypto 哈希、可计数的 chapter 端口。
 * ctx.workspace、service.readDraft、ledger 一旦被触碰就抛错，用来证明本线不读它们、不写世界/记忆。
 */
function makeScope(index, book, source, options = {}) {
  const reads = [];
  const scope = {
    source,
    index,
    ctx: {
      sessionId: 'd-world-session',
      get workspace() { throw new Error('WORKSPACE-CANARY-TOUCHED'); },
    },
    hasher: options.hasher ?? { sha256: async text => REV(text) },
    service: { readDraft: async () => { throw new Error('SERVICE-CANARY-TOUCHED'); } },
    ledger: async () => { throw new Error('LEDGER-CANARY-TOUCHED'); },
    chapter: async chapterId => {
      reads.push(chapterId);
      const slice = book.chunks.get(chapterId);
      if (options.chapter !== undefined) return options.chapter(chapterId, slice);
      // A 的约定：不在索引/异支/越界返回 null；本线只会请求已核在范围内的索引章。
      if (slice === undefined) return null;
      return { chapterId: slice.chapterId, revisionId: slice.revisionId, text: slice.text };
    },
  };
  return { scope, reads };
}

/** 冻结输入与 source/index、调用真实导出，并核对调用前后未被改写。 */
async function call(scope, input, options = {}) {
  const before = {
    input: JSON.stringify(input),
    source: JSON.stringify(scope.source),
    index: JSON.stringify(scope.index),
  };
  if (options.freeze !== false) {
    deepFreeze(input);
    deepFreeze(scope.source);
    deepFreeze(scope.index);
  }
  const result = await readDeskWorld(scope, input);
  assert.equal(JSON.stringify(input), before.input, 'readDeskWorld 不得修改 input');
  assert.equal(JSON.stringify(scope.source), before.source, 'readDeskWorld 不得修改 source');
  assert.equal(JSON.stringify(scope.index), before.index, 'readDeskWorld 不得修改 index');
  return result;
}

const FAILURE_KEYS = ['code', 'ok'];
const SUCCESS_KEYS = ['action', 'comparison', 'holding', 'ok', 'promise'];
const HOLDING_KEYS = ['at', 'state'];
const PROMISE_KEYS = ['at', 'state', 'status'];
const AT_KEYS = ['line', 'order'];
const STATE_VALUES = ['located', 'pending', 'unknown'];
const STATUS_VALUES = ['open', 'fulfilled', 'broken', 'waived'];
const COMPARISON_VALUES = ['same_passage', 'different_passages', 'not_comparable'];
const ALLOWED_STRINGS = new Set(['world', ...STATE_VALUES, ...STATUS_VALUES, ...COMPARISON_VALUES]);

function assertFailure(result, code, label = '') {
  assert.equal(result?.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label} 错误码：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), FAILURE_KEYS, `${label} 失败只给 ok/code`);
  assert.deepEqual(result, { ok: false, code }, label);
}

function assertNoTokens(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label} 不得回显 ${JSON.stringify(token)}（${serialized}）`);
  }
}

/** 成功结果严格白名单、枚举与内部一致：两处分别看；不可比条件齐备时必给可比类别。 */
function assertSuccessShape(result, label = '') {
  assert.equal(result?.ok, true, `${label} 应成功：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), SUCCESS_KEYS, `${label} 顶层键白名单`);
  assert.equal(result.action, 'world', `${label} action`);
  assert.equal(COMPARISON_VALUES.includes(result.comparison), true, `${label} comparison 枚举`);

  assert.deepEqual(Object.keys(result.holding).sort(), HOLDING_KEYS, `${label} holding 键白名单`);
  assert.equal(STATE_VALUES.includes(result.holding.state), true, `${label} holding.state 枚举`);
  if (result.holding.at !== null) {
    assert.deepEqual(Object.keys(result.holding.at).sort(), AT_KEYS, `${label} holding.at 键白名单`);
    assert.equal(Number.isInteger(result.holding.at.order) && result.holding.at.order >= 1, true, `${label} holding.at.order`);
    assert.equal(Number.isInteger(result.holding.at.line) && result.holding.at.line >= 1, true, `${label} holding.at.line`);
  }
  if (result.holding.state !== 'located') assert.equal(result.holding.at, null, `${label} holding 非 located 时 at 必须为 null`);

  assert.deepEqual(Object.keys(result.promise).sort(), PROMISE_KEYS, `${label} promise 键白名单`);
  assert.equal(STATE_VALUES.includes(result.promise.state), true, `${label} promise.state 枚举`);
  if (result.promise.at !== null) {
    assert.deepEqual(Object.keys(result.promise.at).sort(), AT_KEYS, `${label} promise.at 键白名单`);
    assert.equal(Number.isInteger(result.promise.at.order) && result.promise.at.order >= 1, true, `${label} promise.at.order`);
    assert.equal(Number.isInteger(result.promise.at.line) && result.promise.at.line >= 1, true, `${label} promise.at.line`);
  }
  if (result.promise.state !== 'located') {
    assert.equal(result.promise.status, null, `${label} promise 非 located 时 status 必须为 null`);
    assert.equal(result.promise.at, null, `${label} promise 非 located 时 at 必须为 null`);
  } else {
    assert.equal(STATUS_VALUES.includes(result.promise.status), true, `${label} promise.status 枚举`);
    assert.notEqual(result.promise.at, null, `${label} promise located 时 at 不应为 null`);
  }

  const comparable = result.holding.state === 'located' && result.holding.at !== null
    && result.promise.state === 'located' && result.promise.status === 'fulfilled';
  if (comparable) {
    assert.notEqual(result.comparison, 'not_comparable', `${label} 两边条件齐备应给可比类别`);
  } else {
    assert.equal(result.comparison, 'not_comparable', `${label} 条件不齐时必须 not_comparable`);
  }
}

/** 成功结果里的每个字符串都只能是 08/本组枚举，数字/布尔/null 以外不留别的内容。 */
function assertWhitelistedStrings(value, path = '$') {
  if (typeof value === 'string') {
    assert.equal(ALLOWED_STRINGS.has(value), true, `${path} 出现白名单外字符串 ${JSON.stringify(value)}`);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return;
  assert.equal(typeof value, 'object', `${path} 类型意外`);
  for (const key of Object.keys(value)) assertWhitelistedStrings(value[key], `${path}.${key}`);
}

/* ---- 常用小场景 ---- */

/** H1 上的完整“持有 + 承诺”：物件持有人 P1→P2，承诺 open→fulfilled（同一处 HAND）。 */
function buildSimpleCore(book, h1) {
  const nextId = idMaker('V-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  return { records, root, holdingId };
}

/**
 * 标准多场景夹具（含未来 H3 事件与别支 S1 章）：
 * - B-1 W-root open H1/TAKE；B-2 H-root holder P1 H1/TAKE；B-3 H-hand holder P2 H1/HAND；
 * - B-4 W-settle fulfilled H1/HAND；B-5 同 promiseId 的未来 fulfilled H3/FUT1；
 * - B-6 同 holdingId 的未来 holder P9 H3/FUT2；B-7 仅未来出现的物件 O2（newIdentity）。
 */
function buildScopeFixture() {
  const book = createBook({ branches: [MAIN_BRANCH, SIDE_BRANCH] });
  const h1 = book.add('H1', 1, H1_TEXT);
  const h2 = book.add('H2', 2, H2_TEXT);
  const h3 = book.add('H3', 3, H3_TEXT);
  const side = book.add('S1', 1, 'SIDE1\nSIDE2\n', 'side');
  const nextId = idMaker('B-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingRoot = records[1];
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'broken', basisQuote: 'FUT1',
  }], basisOf(h3, 'FUT1'), nextId);
  const futurePromise = records.at(-1);
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P9', state: 'future handoff', basisQuote: 'FUT2',
  }], basisOf(h3, 'FUT2'), nextId);
  records = append(records, [{
    kind: 'holding', subject: 'O2', subjectKind: 'item', newIdentity: true, holder: 'P9', state: 'O2 future', basisQuote: 'FUT2',
  }], basisOf(h3, 'FUT2'), nextId);
  const futureOnlyHolding = records.at(-1);
  return { book, h1, h2, h3, side, records, root, holdingRoot, futurePromise, futureOnlyHolding };
}

/* ------------------------------------------------------------------ */
/* D01 正例：真实 applyStoryChanges；早期/中段 recordId 追后续；08 对照  */
/* ------------------------------------------------------------------ */

test('D01 正例与早期/中段 recordId 追后续：整条目标链收全、原相对次序交 08、at 回查原下标', async () => {
  const book = createBook();
  const h1 = book.add('H1', 1, H1_TEXT);
  const h2 = book.add('H2', 2, H2_TEXT);
  book.add('H3', 3, H3_TEXT); // 未来章，不应被读
  const nextId = idMaker('E-');
  // E-1 承诺 open（早期 recordId）→ E-4 重申 open → E-5 在 H2 兑现（后续）。
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'open', basisQuote: 'STILL',
  }], basisOf(h1, 'STILL'), nextId);
  const mid = records[3];
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', doneBy: 'P3', basisQuote: 'HAND',
  }], basisOf(h2, 'HAND'), nextId);
  const settle = records[4];

  assertFormal(records, 'D01 夹具');
  assert.equal(records.length, 5);
  assert.equal(records[0].kind, 'promise');
  assert.equal(records[1].holdingId, holdingId);
  assert.equal(records[2].holdingId, holdingId);
  assert.equal(records[2].previousRecordId, records[1].recordId);
  assert.equal(records[3].previousRecordId, records[0].recordId);
  assert.equal(records[4].previousRecordId, records[3].recordId);
  assert.equal(records[4].promiseId, root.promiseId);
  assert.equal(records[4].status, 'fulfilled');
  assert.equal(records[4].doneBy, 'P3');

  const index = buildIndex(book, records);
  const source = makeSource(index, 'H2'); // 接点 H2（order 2）

  /* 08 直接对照：给 08 的应为完整目标两条链（5 条全在范围内、按原次序）。 */
  const direct = traceWorldFollowup({
    versionId: source.versionId,
    expectedVersionId: source.versionId,
    chapters: [
      { chapterId: 'H1', revisionId: h1.revisionId, text: H1_TEXT },
      { chapterId: 'H2', revisionId: h2.revisionId, text: H2_TEXT },
    ],
    branchId: 'main',
    holdingId,
    promiseId: root.promiseId,
    records,
  });
  assert.deepEqual(direct, {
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
        { index: 4, check: 'unique', point: { offset: 5, line: 2 } },
      ],
      status: 'fulfilled',
      statusAt: 4,
    },
    comparison: 'different_passages',
  }, '08 直接结果：持有在 H1/HAND，兑现在 H2/HAND（异章同偏移）');

  const expected = {
    ok: true,
    action: 'world',
    holding: { state: 'located', at: { order: 1, line: 2 } },
    promise: { state: 'located', status: 'fulfilled', at: { order: 2, line: 2 } },
    comparison: 'different_passages',
  };
  const tokens = [
    holdingId, root.recordId, mid.recordId, settle.recordId, 'O1', 'P1', 'P2', 'P3',
    'deliver', 'TAKE', 'HAND', 'STILL', 'H1', 'H2', 'H3', 'sha256',
  ];

  // 指向早期 root、中段 mid、末条 settle：都应看到完整的“截止时”后续。
  for (const [label, pointed] of [['早期', root.recordId], ['中段', mid.recordId], ['末条', settle.recordId]]) {
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: pointed });
    assertSuccessShape(result, `D01 ${label}`);
    assert.deepEqual(result, expected, `D01 指向${label} recordId 应得到同一截止状态`);
    assert.deepEqual(reads, ['H1', 'H2'], `D01 ${label} 只读用到的两章，不读未来 H3`);
  }

  assert.deepEqual(Object.keys(worldDeskModule), ['readDeskWorld'], '只允许一个运行时导出');
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
  assertNoTokens(result, tokens, 'D01 成功结果');
  assert.deepEqual(reads, ['H1', 'H2']);
});

/* ------------------------------------------------------------------ */
/* D02 物主更新不替持有人                                              */
/* ------------------------------------------------------------------ */

test('D02 物主更新不替持有人：holderAt 仍指最后明确 holder，比较用该记录依据而非末事件', async () => {
  const book = createBook();
  const h1 = book.add('H1', 1, H1_TEXT);
  book.add('H2', 2, H2_TEXT); // 接点 H2，但目标都在 H1；H2 不应被读
  const nextId = idMaker('O-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  // 次条只改 owner，不给 holder；其依据故意与承诺兑现依据同句（STILL），用来验 holderAt 不被末事件顶替。
  records = append(records, [{
    kind: 'holding', subject: 'O1', owner: 'P3', state: 'O1 owned by P3', basisQuote: 'STILL',
  }], basisOf(h1, 'STILL'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'STILL',
  }], basisOf(h1, 'STILL'), nextId);

  assertFormal(records, 'D02 夹具');
  assert.equal(records[1].changes.holder, 'P1');
  assert.equal(records[2].changes.holder, undefined, 'D02 前提：次条只改归属，不给 holder');
  assert.equal(records[2].changes.owner, 'P3');
  assert.equal(records[3].status, 'fulfilled');

  const index = buildIndex(book, records);
  const source = makeSource(index, 'H2');
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });

  assertSuccessShape(result, 'D02');
  assert.deepEqual(result, {
    ok: true,
    action: 'world',
    holding: { state: 'located', at: { order: 1, line: 1 } }, // 取 holder 记录（H1/TAKE），不是 owner 末事件（H1/STILL）
    promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 3 } },
    comparison: 'different_passages', // TAKE 与 STILL 不同处；若误用 owner 末事件会错成 same_passage
  }, '物主更新不替持有人');
  assert.deepEqual(reads, ['H1'], '只读用到的 H1；接点 H2 无关不读');
  assertNoTokens(result, [holdingId, root.recordId, 'O1', 'P1', 'P3', 'TAKE', 'STILL', 'H1'], 'D02');
});

/* ------------------------------------------------------------------ */
/* D03 同句 same_passage 与仅前缀 different_passages                  */
/* ------------------------------------------------------------------ */

test('D03 同句与前缀：同章同版同偏移同句 → same_passage；仅前缀等位 → different_passages', async () => {
  // (a) 同句：H3 的 B2 既是最后明确持有依据也是兑现依据。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, 'A1\nB2\nC3\n'); // A1(0,1) B2(3,2) C3(6,3)
    book.add('H2', 2, 'Z1\nZ2\n'); // 无关前章间章，不读
    const h3 = book.add('H3', 3, 'X1\nB2\nY3\n'); // B2(3,2)
    const nextId = idMaker('P-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'A1',
    }], basisOf(h1, 'A1'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'B2',
    }], basisOf(h3, 'B2'), nextId);
    records = append(records, [{
      kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'B2',
    }], basisOf(h3, 'B2'), nextId);
    const holdingId = records[1].holdingId;
    assertFormal(records, 'D03a 夹具');

    const index = buildIndex(book, records);
    const source = makeSource(index, 'H3');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertSuccessShape(result, 'D03a');
    assert.deepEqual(result, {
      ok: true,
      action: 'world',
      holding: { state: 'located', at: { order: 3, line: 2 } },
      promise: { state: 'located', status: 'fulfilled', at: { order: 3, line: 2 } },
      comparison: 'same_passage',
    }, '同章同版同偏移同句 → same_passage');
    assert.deepEqual(reads, ['H1', 'H3'], '只读用到的 H1/H3；无关 H2 不读');
  }

  // (b) 仅前缀：同章同版同偏移（0,1），持有依据 AB、兑现依据 AB\nCD，引句不同 → different_passages。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, 'AB\nCD\n'); // AB(0,1) CD(3,2)
    const nextId = idMaker('Q-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'AB',
    }], basisOf(h1, 'AB'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'AB',
    }], basisOf(h1, 'AB'), nextId);
    const holdingId = records[1].holdingId;
    records = append(records, [{
      kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'AB\nCD',
    }], basisOf(h1, 'AB\nCD'), nextId);
    assertFormal(records, 'D03b 夹具');

    const index = buildIndex(book, records);
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertSuccessShape(result, 'D03b');
    assert.deepEqual(result, {
      ok: true,
      action: 'world',
      holding: { state: 'located', at: { order: 1, line: 1 } },
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 1 } },
      comparison: 'different_passages',
    }, '仅前缀等位、引句不同 → different_passages');
    assert.deepEqual(reads, ['H1']);
  }
});

/* ------------------------------------------------------------------ */
/* D04 未履行 / 食言 / 免除 / 他人代履行 / 末条状态优先                */
/* ------------------------------------------------------------------ */

async function settlementCase(settlements) {
  const book = createBook();
  const h1 = book.add('H1', 1, 'TAKE\nHAND\nSTILL\n');
  const nextId = idMaker('S-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  for (const step of settlements) {
    records = append(records, [{
      kind: 'promise',
      recordId: root.promiseId,
      status: step.status,
      ...(step.doneBy === undefined ? {} : { doneBy: step.doneBy }),
      basisQuote: step.quote,
    }], basisOf(h1, step.quote), nextId);
  }
  assertFormal(records, `D04 ${settlements.map(step => step.status).join('/') || 'open'} 夹具`);
  const index = buildIndex(book, records);
  const source = makeSource(index, 'H1');
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
  return { result, reads, records, root };
}

test('D04 未履行、食言、免除、他人代履行与末条状态优先：状态照 08，只有 fulfilled 且持有有据才比较', async () => {
  const locatedHolding = { state: 'located', at: { order: 1, line: 2 } };

  // (a) 未履行：一直是 open，不按后文没提自动结清；不比较。
  {
    const { result, reads, records } = await settlementCase([]);
    assertSuccessShape(result, 'D04 open');
    assert.deepEqual(result, {
      ok: true, action: 'world', holding: locatedHolding,
      promise: { state: 'located', status: 'open', at: { order: 1, line: 1 } },
      comparison: 'not_comparable',
    }, 'open 不自动结清');
    assert.equal(records.length, 3);
    assert.deepEqual(reads, ['H1']);
  }

  // (b) 食言：末条 broken；不比较。
  {
    const { result } = await settlementCase([{ status: 'broken', quote: 'HAND' }]);
    assertSuccessShape(result, 'D04 broken');
    assert.deepEqual(result, {
      ok: true, action: 'world', holding: locatedHolding,
      promise: { state: 'located', status: 'broken', at: { order: 1, line: 2 } },
      comparison: 'not_comparable',
    }, 'broken 不比较');
  }

  // (c) 免除：末条 waived；不比较。
  {
    const { result } = await settlementCase([{ status: 'waived', quote: 'STILL' }]);
    assertSuccessShape(result, 'D04 waived');
    assert.deepEqual(result, {
      ok: true, action: 'world', holding: locatedHolding,
      promise: { state: 'located', status: 'waived', at: { order: 1, line: 3 } },
      comparison: 'not_comparable',
    }, 'waived 不比较');
  }

  // (d) 他人代履行：doneBy=P3 不等于 promisor=P1，仍成链、仍 fulfilled；与交接同句 → same_passage。
  {
    const { result, records } = await settlementCase([{ status: 'fulfilled', doneBy: 'P3', quote: 'HAND' }]);
    assert.equal(records[3].doneBy, 'P3');
    assert.equal(records[3].promisor, 'P1');
    assertSuccessShape(result, 'D04 doneBy');
    assert.deepEqual(result, {
      ok: true, action: 'world', holding: locatedHolding,
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
      comparison: 'same_passage',
    }, '他人代履行不影响链身份与比较');
    assertNoTokens(result, ['P3', 'doneBy', 'O1', 'P1', 'P2'], 'D04 doneBy');
  }

  // (e) fulfilled 但依据不同处：不比较真假，只报不同处。
  {
    const { result } = await settlementCase([{ status: 'fulfilled', quote: 'STILL' }]);
    assertSuccessShape(result, 'D04 different');
    assert.deepEqual(result, {
      ok: true, action: 'world', holding: locatedHolding,
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 3 } },
      comparison: 'different_passages',
    }, 'fulfilled 但依据不同处');
  }

  // (f) 末条状态优先：fulfilled 后又记回 open，status=open、at 指末条、不比较。
  {
    const { result, records } = await settlementCase([
      { status: 'fulfilled', quote: 'HAND' },
      { status: 'open', quote: 'STILL' },
    ]);
    assert.equal(records[3].status, 'fulfilled');
    assert.equal(records[4].status, 'open');
    assertSuccessShape(result, 'D04 reopened');
    assert.deepEqual(result, {
      ok: true, action: 'world', holding: locatedHolding,
      promise: { state: 'located', status: 'open', at: { order: 1, line: 3 } },
      comparison: 'not_comparable',
    }, '末条 open 优先，不借早期 fulfilled');
  }
});

/* ------------------------------------------------------------------ */
/* D05 未来章不读不计、越界与仅未来物件 scope                           */
/* ------------------------------------------------------------------ */

test('D05 未来章不读不计：接点后的同目标事件不借、不读；所点越界或物件仅未来 → scope', async () => {
  const fx = buildScopeFixture();
  const { book, records, root, holdingRoot, futurePromise, futureOnlyHolding } = fx;
  assert.equal(records.length, 7);
  assert.equal(records[4].basis.chapterId, 'H3', 'D05 前提：同 promiseId 的未来事件在 H3');
  assert.equal(records[5].basis.chapterId, 'H3', 'D05 前提：同 holdingId 的未来交接在 H3');
  assert.equal(records[6].basis.chapterId, 'H3', 'D05 前提：仅未来的物件在 H3');

  const index = buildIndex(book, records);
  const source = makeSource(index, 'H2'); // 接点 order 2；H3 在接点之后
  const holdingId = holdingRoot.holdingId;

  // 基线：未来 fulfilled/broken 与未来持有人 P9 都不计入；H3 不读。
  {
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertSuccessShape(result, 'D05 基线');
    assert.deepEqual(result, {
      ok: true,
      action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } }, // H1/HAND 的 P2，不是 H3 的 P9
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } }, // H1/HAND，不是 H3 的 broken
      comparison: 'same_passage',
    }, '未来事件不读不计入');
    assert.deepEqual(reads, ['H1'], 'H2（接点但未用）与未来 H3 都不读');
  }

  // 所点承诺事件越界（H3 order 3 > throughOrder 2）→ scope，零读。
  {
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: futurePromise.recordId });
    assertFailure(result, 'scope', 'D05 所点越界');
    assert.deepEqual(reads, [], '越界定位在读章之前失败');
  }

  // 物件只出现在接点之后 → 没有范围内显式 holdingId → scope，零读。
  {
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId: futureOnlyHolding.holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'scope', 'D05 物件仅未来');
    assert.deepEqual(reads, [], '越界物件在读章之前失败');
  }

  // 接点恰是 H2 时，H2 本身在范围内但未被任何目标依据使用，也不读。
  assert.equal(fx.h2.order, 2);
  assert.deepEqual(buildIndex(book, records).chapters.filter(chapter => chapter.branchId === 'side').map(chapter => chapter.id), ['S1']);
});

/* ------------------------------------------------------------------ */
/* D06 异支同号不借                                                    */
/* ------------------------------------------------------------------ */

test('D06 异支同号不借：别支同 promiseId/holdingId/recordId 不串链、不替代；异支所点 → scope', async () => {
  const book = createBook({ branches: [MAIN_BRANCH, SIDE_BRANCH] });
  const h1 = book.add('H1', 1, H1_TEXT);
  book.add('H2', 2, H2_TEXT);
  const s1 = book.add('S1', 1, 'SIDE1\nSIDE2\n', 'side');

  const mainNext = idMaker('M-');
  let mainRecords = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), mainNext);
  const mainRoot = mainRecords[0];
  mainRecords = append(mainRecords, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), mainNext);
  const mainHoldingId = mainRecords[1].holdingId;
  mainRecords = append(mainRecords, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), mainNext);

  // 别支独立造数后，把 promiseId / holdingId 改成与主线同号（recordId 仍不同）。
  const sideNext = idMaker('S-');
  let sideRecords = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P7', promisee: 'P8', content: 'other task', status: 'fulfilled', basisQuote: 'SIDE1',
  }], basisOf(s1, 'SIDE1'), sideNext, 'side');
  const sidePromise = sideRecords[0];
  sideRecords = append(sideRecords, [{
    kind: 'holding', subject: 'O9', subjectKind: 'item', holder: 'P9', state: 'O9 at P9', basisQuote: 'SIDE1',
  }], basisOf(s1, 'SIDE1'), sideNext, 'side');
  const sideHolding = sideRecords[1];
  const sidePromiseSameId = { ...sidePromise, promiseId: mainRoot.promiseId };
  const sideHoldingSameId = { ...sideHolding, holdingId: mainHoldingId };
  assertFormal(mainRecords, 'D06 主线夹具');
  assertFormal([sidePromiseSameId, sideHoldingSameId], 'D06 别支夹具');
  assert.notEqual(sidePromise.recordId, mainRoot.recordId);
  assert.equal(sidePromiseSameId.promiseId, mainRoot.promiseId);
  assert.equal(sideHoldingSameId.holdingId, mainHoldingId);

  const records = [...mainRecords, sidePromiseSameId, sideHoldingSameId];
  const index = buildIndex(book, records);
  const source = makeSource(index, 'H2');

  // 基线：别支的 fulfilled 与 P9 持有都不借；只读 H1。
  {
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId: mainHoldingId, promiseRecordId: mainRoot.recordId });
    assertSuccessShape(result, 'D06 基线');
    assert.deepEqual(result, {
      ok: true,
      action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } },
      promise: { state: 'located', status: 'open', at: { order: 1, line: 1 } },
      comparison: 'not_comparable',
    }, '异支同 promiseId 的 fulfilled 与同 holdingId 的 P9 都不借');
    assert.deepEqual(reads, ['H1'], '别支 S1 不读');
  }

  // 只存在于别支的 recordId：不借，定位失败 → scope，零读。
  {
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId: mainHoldingId, promiseRecordId: sidePromise.recordId });
    assertFailure(result, 'scope', 'D06 所点在别支');
    assert.deepEqual(reads, [], '异支所点不读盘');
  }

  // 别支出现与所点主线承诺同 recordId：定位只看同支、不借异支；选定主线那条后，
  // 全表目标 recordId 重号按 chain 报（不静默），且零读。
  {
    const sideDup = { ...sidePromiseSameId, recordId: mainRoot.recordId };
    const dupIndex = buildIndex(book, records, parsed => ({
      ...parsed,
      storyRecords: [...parsed.storyRecords, sideDup],
    }));
    const dupSource = makeSource(dupIndex, 'H2');
    const { scope, reads } = makeScope(dupIndex, book, dupSource);
    const result = await call(scope, { holdingId: mainHoldingId, promiseRecordId: mainRoot.recordId });
    assertFailure(result, 'chain', 'D06 异支同号：定位不借、全表重号 chain');
    assert.deepEqual(reads, [], '全表重号在 D 侧先于读章拦截');
  }
});

/* ------------------------------------------------------------------ */
/* D07 断链、上游指向别链、原表目标 recordId 重复 → chain              */
/* ------------------------------------------------------------------ */

function patchPrev(records, recordId, previousRecordId) {
  return records.map(record => (record.recordId === recordId ? { ...record, previousRecordId } : record));
}

test('D07 断链、上游指向别链、原表目标 recordId 重复都按 chain，不用同文补齐', async () => {
  // (a) 承诺链断链：child 的 previousRecordId 指向不存在的记录。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    const nextId = idMaker('C-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    records = append(records, [{
      kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
    }], basisOf(h1, 'HAND'), nextId);
    records = append(records, [{
      kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'HAND',
    }], basisOf(h1, 'HAND'), nextId);
    const childId = records[3].recordId;
    records = patchPrev(records, childId, 'MISSING-PREV');
    assertFormal(records, 'D07a 夹具');

    const index = buildIndex(book, records);
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'chain', 'D07a 断链');
    assert.deepEqual(reads, ['H1'], '目标链章已读，chain 由 08 判定');
  }

  // (b) 上游指向别链：物件交接的 previousRecordId 指向另一条 promise 链的事件；别链被排除后即断。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    const nextId = idMaker('X-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    records = append(records, [{
      kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
    }], basisOf(h1, 'HAND'), nextId);
    records = append(records, [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P5', promisee: 'P6', content: 'other task', status: 'open', basisQuote: 'STILL',
    }], basisOf(h1, 'STILL'), nextId);
    const otherId = records[3].recordId;
    const handoffId = records[2].recordId;
    records = patchPrev(records, handoffId, otherId);
    assertFormal(records, 'D07b 夹具');
    assert.notEqual(otherId, root.recordId);

    const index = buildIndex(book, records);
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'chain', 'D07b 上游指向别链');
    assert.deepEqual(reads, ['H1']);
  }

  // (c) 原表中目标 recordId 重复（重复件不是目标、会被过滤掉）：D 仍在原表查出并 chain，且零读。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    const { records, root, holdingId } = buildSimpleCore(book, h1);
    const targetHoldingId = records[1].recordId;

    // 先把原表一切正常：D 成功。
    const cleanIndex = buildIndex(book, records);
    const cleanSource = makeSource(cleanIndex, 'H1');
    {
      const { scope, reads } = makeScope(cleanIndex, book, cleanSource);
      const ok = await call(scope, { holdingId, promiseRecordId: root.recordId });
      assertSuccessShape(ok, 'D07c 对照');
      assert.deepEqual(ok, {
        ok: true, action: 'world',
        holding: { state: 'located', at: { order: 1, line: 2 } },
        promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
        comparison: 'same_passage',
      });
      assert.deepEqual(reads, ['H1']);
    }

    const index = buildIndex(book, records, parsed => {
      const target = parsed.storyRecords.find(record => record.recordId === targetHoldingId);
      assert.ok(target && target.kind === 'holding');
      // 同名目标的 recordId 重号，但 holdingId 不同 → 不是目标，会被 D 过滤；若只看目标集，08 不会发现。
      const clone = {
        ...target,
        holdingId: 'OTHER-HOLDING',
        subject: 'O-OTHER',
        changes: { ...target.changes, holder: 'P9' },
      };
      return { ...parsed, storyRecords: [...parsed.storyRecords, clone] };
    });
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'chain', 'D07c 原表目标 recordId 重复（非目标克隆）');
    assert.deepEqual(reads, [], '原表重号在 D 侧先于读章拦截');
  }

  // (d) 目标链里后续承诺事件的 recordId 与原表别链重号 → chain（同样先于读章）。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    const { records, root, holdingId } = buildSimpleCore(book, h1);
    const settleId = records[3].recordId;
    const index = buildIndex(book, records, parsed => {
      const settle = parsed.storyRecords.find(record => record.recordId === settleId);
      assert.ok(settle && settle.kind === 'promise');
      const clone = { ...settle, promiseId: 'OTHER-PROMISE', content: 'other task' };
      return { ...parsed, storyRecords: [...parsed.storyRecords, clone] };
    });
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'chain', 'D07d 目标链后续事件 recordId 重号');
    assert.deepEqual(reads, [], '原表重号在 D 侧先于读章拦截');
  }

  // (e) 被点承诺的 recordId 只与同支范围内另一类记录（holding）重号：定位只看 promise，
  // 仍能唯一选定所点事件；随后全表目标 recordId 重号 → chain（不是 scope），零读。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    const { records, root, holdingId } = buildSimpleCore(book, h1);
    const index = buildIndex(book, records, parsed => {
      const holdingRoot = parsed.storyRecords.find(record => record.recordId === records[1].recordId);
      assert.ok(holdingRoot && holdingRoot.kind === 'holding');
      // 与所点承诺同 recordId，但是另一件 holding（不是目标物件），只在全表留下重号。
      const clone = { ...holdingRoot, recordId: root.recordId, holdingId: 'OTHER-HOLDING', subject: 'O-OTHER' };
      return { ...parsed, storyRecords: [...parsed.storyRecords, clone] };
    });
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'chain', 'D07e 被点承诺与同支 holding 同号');
    assert.deepEqual(reads, [], '全表重号在 D 侧先于读章拦截');
  }

  // (f) 被点承诺的 recordId 在接点之后（同支未来章）也有同号：定位只看接点内，选中所点那条；
  // 随后全表目标 recordId 重号 → chain（不是 scope），且不读未来章。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    const h2 = book.add('H2', 2, H2_TEXT);
    const h3 = book.add('H3', 3, H3_TEXT);
    const nextId = idMaker('F-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    records = append(records, [{
      kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
    }], basisOf(h1, 'HAND'), nextId);
    records = append(records, [{
      kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'HAND',
    }], basisOf(h2, 'HAND'), nextId);
    // 未来同号克隆（同支、同 promiseId、basis 在 H3）；parse 不允许重号，故解析后再追加。
    const index = buildIndex(book, records, parsed => {
      const targetRoot = parsed.storyRecords.find(record => record.recordId === root.recordId);
      assert.ok(targetRoot && targetRoot.kind === 'promise');
      const futureClone = {
        ...targetRoot,
        basis: { ...targetRoot.basis, chapterId: 'H3', revisionId: h3.revisionId },
        status: 'open',
      };
      return { ...parsed, storyRecords: [...parsed.storyRecords, futureClone] };
    });
    const source = makeSource(index, 'H2');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'chain', 'D07f 被点承诺与未来同号');
    assert.deepEqual(reads, [], '全表重号在 D 侧先于读章拦截；未来章不读');
  }
});

/* ------------------------------------------------------------------ */
/* D08 错修订/缺引句保留 08 的 pending，不当作 D 的 stale              */
/* ------------------------------------------------------------------ */

async function pendingCase({ handRevision, handQuote = 'HAND', fulfillRevision, fulfillQuote = 'HAND' } = {}) {
  const book = createBook();
  const h1 = book.add('H1', 1, H1_TEXT);
  const nextId = idMaker('T-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: handQuote,
  }], {
    chapterId: 'H1',
    revisionId: handRevision ?? h1.revisionId,
    quote: handQuote,
  }, nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: fulfillQuote,
  }], {
    chapterId: 'H1',
    revisionId: fulfillRevision ?? h1.revisionId,
    quote: fulfillQuote,
  }, nextId);
  assertFormal(records, 'D08 夹具');
  const index = buildIndex(book, records);
  const source = makeSource(index, 'H1');
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
  return { result, reads, records };
}

test('D08 错修订与缺引句：有效切片保留 08 的 pending 与 at=null，不误报 D 的 stale', async () => {
  // 基线：全部同版同句 → 成功。
  {
    const { result } = await pendingCase();
    assertSuccessShape(result, 'D08 基线');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } },
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
      comparison: 'same_passage',
    });
  }

  // (a) 持有依据引用旧修订（basis.revisionId 与索引章当前修订不符），文件本身没问题 → 08 pending。
  {
    const { result, reads } = await pendingCase({ handRevision: OTHER_REV });
    assertSuccessShape(result, 'D08a 持有旧修订');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'pending', at: null },
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
      comparison: 'not_comparable',
    }, '持有旧修订保留 pending，不误报 stale');
    assert.deepEqual(reads, ['H1'], '仍只读有效切片 H1');
  }

  // (b) 持有依据的原句在章里找不到（文件与修订都有效）→ 08 missing → pending。
  {
    const { result } = await pendingCase({ handQuote: 'NOPE' });
    assertSuccessShape(result, 'D08b 缺引句');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'pending', at: null },
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
      comparison: 'not_comparable',
    }, '缺引句保留 pending');
  }

  // (c) 承诺兑现依据引用旧修订 → 承诺 pending，status/at 一律 null。
  {
    const { result } = await pendingCase({ fulfillRevision: OTHER_REV });
    assertSuccessShape(result, 'D08c 承诺旧修订');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } },
      promise: { state: 'pending', status: null, at: null },
      comparison: 'not_comparable',
    }, '承诺旧修订保留 pending');
  }

  // (d) 承诺兑现依据缺引句 → 承诺 pending。
  {
    const { result } = await pendingCase({ fulfillQuote: 'NOPE' });
    assertSuccessShape(result, 'D08d 承诺缺引句');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } },
      promise: { state: 'pending', status: null, at: null },
      comparison: 'not_comparable',
    }, '承诺缺引句保留 pending');
  }
});

/* ------------------------------------------------------------------ */
/* D09 端口不可用/真实哈希不符/身份不符 → stale；端口异常 → read       */
/* ------------------------------------------------------------------ */

async function portCase(scopeOptions) {
  const book = createBook();
  const h1 = book.add('H1', 1, H1_TEXT);
  const { records, root, holdingId } = buildSimpleCore(book, h1);
  const index = buildIndex(book, records);
  const source = makeSource(index, 'H1');
  const { scope, reads } = makeScope(index, book, source, scopeOptions);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
  return { result, reads };
}

test('D09 端口不可用/哈希不符/身份不符整份 stale；端口异常 read；文件实际改动不当 pending', async () => {
  // 基线：同版同句成功。
  {
    const { result, reads } = await portCase({});
    assertSuccessShape(result, 'D09 基线');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } },
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
      comparison: 'same_passage',
    });
    assert.deepEqual(reads, ['H1']);
  }

  // 索引有章但端口给不出（null）：整份 stale，不当“没发生”。
  {
    const { result, reads } = await portCase({ chapter: () => null });
    assertFailure(result, 'stale', 'D09 端口 null');
    assert.deepEqual(reads, ['H1']);
  }

  // A 约定：范围内索引章文件缺失/不可读/哈希不符抛 .code='stale'。
  {
    const { result, reads } = await portCase({ chapter: () => { throw Object.assign(new Error('FILE-CANARY'), { code: 'stale' }); } });
    assertFailure(result, 'stale', 'D09 抛 stale');
    assertNoTokens(result, ['FILE-CANARY'], 'D09 抛 stale');
    assert.deepEqual(reads, ['H1']);
  }

  // 端口 I/O 异常：A 抛 .code='read'，映射 read。
  {
    const { result, reads } = await portCase({ chapter: () => { throw Object.assign(new Error('IO-CANARY'), { code: 'read' }); } });
    assertFailure(result, 'read', 'D09 抛 read');
    assertNoTokens(result, ['IO-CANARY'], 'D09 抛 read');
    assert.deepEqual(reads, ['H1']);
  }

  // 无法识别的抛错（普通 Error / 非对象抛错）：按 read，不吞成 stale。
  for (const [label, thrown] of [
    ['普通 Error', new Error('PLAIN-CANARY')],
    ['字符串', 'STALE-CANARY'],
    ['数字', 42],
  ]) {
    const { result, reads } = await portCase({ chapter: () => { throw thrown; } });
    assertFailure(result, 'read', `D09 抛 ${label}`);
    assertNoTokens(result, ['PLAIN-CANARY', 'STALE-CANARY'], `D09 抛 ${label}`);
    assert.deepEqual(reads, ['H1']);
  }

  // 文件实际改动：端口回传的正文哈希与索引修订不符。引句仍在，也不能当 pending/成功。
  {
    const { result, reads } = await portCase({
      chapter: (chapterId, slice) => ({
        chapterId,
        revisionId: slice.revisionId,
        text: `${slice.text}CHANGED\n`,
      }),
    });
    assertFailure(result, 'stale', 'D09 文件改动（引句仍在）');
    assert.deepEqual(reads, ['H1']);
  }

  // 返回身份不符：chapterId 不同 / revisionId 不同 → stale。
  {
    const { result, reads } = await portCase({
      chapter: (chapterId, slice) => ({ chapterId: 'H2', revisionId: slice.revisionId, text: slice.text }),
    });
    assertFailure(result, 'stale', 'D09 返回错 chapterId');
    assert.deepEqual(reads, ['H1']);
  }
  {
    const { result, reads } = await portCase({
      chapter: (chapterId, slice) => ({ chapterId, revisionId: OTHER_REV, text: slice.text }),
    });
    assertFailure(result, 'stale', 'D09 返回错 revisionId');
    assert.deepEqual(reads, ['H1']);
  }

  // 端口返回形状坏（非对象 / 缺 text）→ read。
  for (const [label, returned] of [
    ['字符串', 'not-an-object'],
    ['缺 text', { chapterId: 'H1', revisionId: 'sha256:' + 'a'.repeat(64) }],
    ['text 非字符串', { chapterId: 'H1', revisionId: 'sha256:' + 'a'.repeat(64), text: 42 }],
  ]) {
    const { result, reads } = await portCase({ chapter: () => returned });
    assertFailure(result, 'read', `D09 返回形状坏（${label}）`);
    assert.deepEqual(reads, ['H1']);
  }

  // 真实哈希不符：hasher 回传与索引/端口都不同的摘要 → stale；hasher 抛错 → 按码（read）。
  {
    const { result } = await portCase({ hasher: { sha256: async () => OTHER_REV } });
    assertFailure(result, 'stale', 'D09 真实哈希不符');
  }
  {
    const { result } = await portCase({ hasher: { sha256: async () => { throw Object.assign(new Error('HASH-CANARY'), { code: 'read' }); } } });
    assertFailure(result, 'read', 'D09 哈希端口异常');
    assertNoTokens(result, ['HASH-CANARY'], 'D09 哈希端口异常');
  }
});

/* ------------------------------------------------------------------ */
/* D10 同支同目标缺依据章或章属别支 → stale（不静默丢事件）            */
/* ------------------------------------------------------------------ */

test('D10 同支同目标查不到依据章/章属别支：整份 stale，不静默丢事件、不读章', async () => {
  // (a) 所点承诺自身的依据章不在索引 → stale。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    book.add('H2', 2, H2_TEXT);
    const nextId = idMaker('G-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'G1',
    }], { chapterId: 'H-GONE', revisionId: REV('GONE'), quote: 'G1' }, nextId);
    const goneRoot = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    const index = buildIndex(book, records);
    const source = makeSource(index, 'H2');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: goneRoot.recordId });
    assertFailure(result, 'stale', 'D10a 所点缺依据章');
    assert.deepEqual(reads, [], '依据章不在索引时零读');
  }

  // (b) 同 promiseId 的后续事件缺依据章：不能丢掉它、只报早期 open。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    book.add('H2', 2, H2_TEXT);
    const nextId = idMaker('G-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    records = append(records, [{
      kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'G2',
    }], { chapterId: 'H-GONE', revisionId: REV('GONE'), quote: 'G2' }, nextId);
    assert.equal(records[2].promiseId, root.promiseId);
    const index = buildIndex(book, records);
    const source = makeSource(index, 'H2');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'stale', 'D10b 承诺链后续缺依据章');
    assert.deepEqual(reads, [], '缺依据章在收集阶段失败，零读');
  }

  // (c) 同 holdingId 的后续交接缺依据章：不能丢掉它、只报早期持有人。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, H1_TEXT);
    book.add('H2', 2, H2_TEXT);
    const nextId = idMaker('G-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    records = append(records, [{
      kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'G3',
    }], { chapterId: 'H-GONE', revisionId: REV('GONE'), quote: 'G3' }, nextId);
    assert.equal(records[2].holdingId, holdingId);
    const index = buildIndex(book, records);
    const source = makeSource(index, 'H2');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'stale', 'D10c 物件链后续缺依据章');
    assert.deepEqual(reads, [], '缺依据章在收集阶段失败，零读');
  }

  // (d) 同支同目标的依据章存在但属别支：无法归入本支范围，按 stale，不静默丢。
  {
    const book = createBook({ branches: [MAIN_BRANCH, SIDE_BRANCH] });
    const h1 = book.add('H1', 1, H1_TEXT);
    book.add('H2', 2, H2_TEXT);
    const s1 = book.add('S1', 1, 'SIDE1\nSIDE2\n', 'side');
    const nextId = idMaker('G-');
    let records = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const root = records[0];
    records = append(records, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(h1, 'TAKE'), nextId);
    const holdingId = records[1].holdingId;
    // 记录标 main（branchId=main），依据章却落在别支 S1。
    records = append(records, [{
      kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'SIDE1',
    }], basisOf(s1, 'SIDE1'), nextId, 'main');
    assert.equal(records[2].branchId, 'main');
    assert.equal(records[2].basis.chapterId, 'S1');
    const index = buildIndex(book, records);
    const source = makeSource(index, 'H2');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'stale', 'D10d 依据章属别支');
    assert.deepEqual(reads, [], '别支依据章在收集阶段失败，零读');
  }
});

/* ------------------------------------------------------------------ */
/* D11 scope 绑定失败：无/非承诺/越界/不唯一/缺支线/缺物件/前章不符    */
/* ------------------------------------------------------------------ */

async function scopeCase({ book, records, predecessorId = 'H2', sourceOptions, after, branchId = 'main' } = {}) {
  const index = buildIndex(book, records, after);
  const source = makeSource(index, predecessorId, { branchId, ...(sourceOptions ?? {}) });
  const { scope, reads } = makeScope(index, book, source);
  return { index, source, scope, reads };
}

test('D11 scope 失败：缺目标/非承诺/越界/不唯一/缺显式支线/缺显式物件/绑定与前章不符统一 scope', async () => {
  const fx = buildScopeFixture();
  const { book, records, root, holdingRoot, futurePromise, futureOnlyHolding } = fx;
  const holdingId = holdingRoot.holdingId;

  // 基线：合法绑定成功。
  {
    const { scope, reads } = await scopeCase({ book, records });
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertSuccessShape(result, 'D11 基线');
    assert.deepEqual(reads, ['H1']);
  }

  // 缺所点承诺事件 → scope，零读。
  {
    const { scope, reads } = await scopeCase({ book, records });
    assertFailure(await call(scope, { holdingId, promiseRecordId: 'NO-SUCH-PROMISE' }), 'scope', 'D11 缺承诺');
    assert.deepEqual(reads, []);
  }

  // 所点 recordId 是物件而非承诺 → scope，零读。
  {
    const { scope, reads } = await scopeCase({ book, records });
    assertFailure(await call(scope, { holdingId, promiseRecordId: holdingRoot.recordId }), 'scope', 'D11 所点非承诺');
    assert.deepEqual(reads, []);
  }

  // 所点承诺在接点之后 → scope（D05 已验，此处再并入统一 scope 口径）。
  {
    const { scope, reads } = await scopeCase({ book, records });
    assertFailure(await call(scope, { holdingId, promiseRecordId: futurePromise.recordId }), 'scope', 'D11 所点越界');
    assert.deepEqual(reads, []);
  }

  // 所点承诺在索引中记录号重复（不唯一）→ scope，零读。
  {
    const { scope, reads } = await scopeCase({
      book,
      records,
      after: parsed => ({ ...parsed, storyRecords: [...parsed.storyRecords, { ...root }] }),
    });
    assertFailure(await call(scope, { holdingId, promiseRecordId: root.recordId }), 'scope', 'D11 记录号不唯一');
    assert.deepEqual(reads, []);
  }

  // 所点承诺缺显式支线（branchId 缺失）→ scope，零读。
  {
    const { scope, reads } = await scopeCase({
      book,
      records,
      after: parsed => ({
        ...parsed,
        storyRecords: parsed.storyRecords.map(record => {
          if (record.recordId !== root.recordId) return record;
          const { branchId: _omit, ...rest } = record;
          return rest;
        }),
      }),
    });
    assertFailure(await call(scope, { holdingId, promiseRecordId: root.recordId }), 'scope', 'D11 缺明确支线');
    assert.deepEqual(reads, []);
  }

  // 物件不存在（范围内没有该 holdingId）→ scope，零读。
  {
    const { scope, reads } = await scopeCase({ book, records });
    assertFailure(await call(scope, { holdingId: 'NO-SUCH-HOLDING', promiseRecordId: root.recordId }), 'scope', 'D11 物件不存在');
    assert.deepEqual(reads, []);
  }

  // 物件仅以未来事件出现（接点后）→ 范围内没有显式 holdingId → scope，零读。
  {
    const { scope, reads } = await scopeCase({ book, records });
    assertFailure(
      await call(scope, { holdingId: futureOnlyHolding.holdingId, promiseRecordId: root.recordId }),
      'scope',
      'D11 物件仅未来',
    );
    assert.deepEqual(reads, []);
  }

  // 物件记录缺显式 holdingId（只剩同名/同 recordId，不能借）→ scope，零读。
  {
    const targetHoldingId = holdingId;
    const { scope, reads } = await scopeCase({
      book,
      records,
      after: parsed => ({
        ...parsed,
        storyRecords: parsed.storyRecords.map(record => {
          if (record.kind !== 'holding' || record.holdingId !== targetHoldingId) return record;
          const { holdingId: _omit, ...rest } = record;
          return rest;
        }),
      }),
    });
    assertFailure(await call(scope, { holdingId: targetHoldingId, promiseRecordId: root.recordId }), 'scope', 'D11 物件缺显式 holdingId');
    assert.deepEqual(reads, []);
  }

  // 物件只在别支出现（同 holdingId 不借）→ scope，零读。
  {
    const otherBook = createBook({ branches: [MAIN_BRANCH, SIDE_BRANCH] });
    const oh1 = otherBook.add('H1', 1, H1_TEXT);
    otherBook.add('H2', 2, H2_TEXT);
    const os1 = otherBook.add('S1', 1, 'SIDE1\nSIDE2\n', 'side');
    const mainNext = idMaker('M-');
    let otherRecords = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(oh1, 'TAKE'), mainNext);
    const otherRoot = otherRecords[0];
    const sideNext = idMaker('S-');
    otherRecords = append(otherRecords, [{
      kind: 'holding', subject: 'O9', subjectKind: 'item', holder: 'P9', state: 'O9 at P9', basisQuote: 'SIDE1',
    }], basisOf(os1, 'SIDE1'), sideNext, 'side');
    const sideHoldingId = otherRecords[1].holdingId;
    const { scope, reads } = await scopeCase({ book: otherBook, records: otherRecords });
    assertFailure(
      await call(scope, { holdingId: sideHoldingId, promiseRecordId: otherRoot.recordId }),
      'scope',
      'D11 物件仅别支',
    );
    assert.deepEqual(reads, []);
  }

  // 绑定身份：project 不同 / 源支线不存在 / 前章章号不存在 / 修订不符 / 章序不符 / 前章属别支。
  const bindCases = [
    ['project 不同', { sourceOptions: { projectId: 'P-OTHER' } }],
    ['源支线不存在', { sourceOptions: { branchId: 'ghost', predecessor: { chapterId: 'H2', revisionId: fx.h2.revisionId, order: 2 } } }],
    ['前章不存在', { sourceOptions: { predecessor: { chapterId: 'H-GONE', revisionId: REV('GONE'), order: 2 } } }],
    ['前章修订不符', { sourceOptions: { predecessor: { chapterId: 'H2', revisionId: OTHER_REV, order: 2 } } }],
    ['前章章序不符', { sourceOptions: { predecessor: { chapterId: 'H2', revisionId: fx.h2.revisionId, order: 7 } } }],
    ['前章属别支', { sourceOptions: { predecessor: { chapterId: 'S1', revisionId: fx.side.revisionId, order: 1 } } }],
  ];
  for (const [label, options] of bindCases) {
    const { scope, reads } = await scopeCase({ book, records, ...options });
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'scope', `D11 ${label}`);
    assert.deepEqual(reads, [], `D11 ${label} 零读`);
  }

  // scope 结构/端口坏：scope 非对象、source/index 坏 → scope；缺 hasher/chapter → read。
  {
    const { scope, reads } = await scopeCase({ book, records });
    const input = { holdingId, promiseRecordId: root.recordId };
    assertFailure(await readDeskWorld(null, input), 'scope', 'D11 scope=null');
    assertFailure(await readDeskWorld([], input), 'scope', 'D11 scope=[]');
    assertFailure(await readDeskWorld({ ...scope, source: { ...scope.source, versionId: 'BAD-VERSION' } }, input), 'scope', 'D11 source 坏');
    assertFailure(await readDeskWorld({ ...scope, source: undefined }, input), 'scope', 'D11 source 缺');
    assertFailure(await readDeskWorld({ ...scope, index: { ...scope.index, chapters: 'not-array' } }, input), 'scope', 'D11 index.chapters 坏');
    const noHasher = { ...scope };
    delete noHasher.hasher;
    assertFailure(await readDeskWorld(noHasher, input), 'read', 'D11 缺 hasher');
    const noChapter = { ...scope };
    delete noChapter.chapter;
    assertFailure(await readDeskWorld(noChapter, input), 'read', 'D11 缺 chapter');
    assertFailure(await readDeskWorld({ ...scope, hasher: {} }, input), 'read', 'D11 hasher 无 sha256');
    assert.deepEqual(reads, [], '结构与端口失败均零读');
  }
});

/* ------------------------------------------------------------------ */
/* D12 输入非法：固定两键、编号规范、200 单元边界、普通对象            */
/* ------------------------------------------------------------------ */

test('D12 输入非法：只接受普通对象上的两个干净编号；200 JS 单元内可、201 拒；零读', async () => {
  const book = createBook();
  const h1 = book.add('H1', 1, H1_TEXT);
  const { records } = buildSimpleCore(book, h1);
  const index = buildIndex(book, records);
  const source = makeSource(index, 'H1');
  const { scope, reads } = makeScope(index, book, source);

  const invalidInputs = [
    ['undefined', undefined],
    ['null', null],
    ['array', []],
    ['string', 'H1'],
    ['number', 1],
    ['boolean', true],
    ['Date', new Date()],
    ['类实例', new (class Input { constructor() { this.holdingId = 'H1'; this.promiseRecordId = 'W1'; } })()],
    ['空对象', {}],
    ['缺 promiseRecordId', { holdingId: 'H1' }],
    ['缺 holdingId', { promiseRecordId: 'W1' }],
    ['额外空字段', { holdingId: 'H1', promiseRecordId: 'W1', extra: '' }],
    ['额外 versionId', { holdingId: 'H1', promiseRecordId: 'W1', versionId: 'V1' }],
    ['额外符号键', { holdingId: 'H1', promiseRecordId: 'W1', [Symbol('x')]: 1 }],
    ['仅继承属性', Object.create({ holdingId: 'H1', promiseRecordId: 'W1' })],
    ['holdingId 数字', { holdingId: 1, promiseRecordId: 'W1' }],
    ['promiseRecordId null', { holdingId: 'H1', promiseRecordId: null }],
    ['String 对象', { holdingId: new String('H1'), promiseRecordId: 'W1' }],
    ['holdingId 数组', { holdingId: ['H1'], promiseRecordId: 'W1' }],
    ['空 holdingId', { holdingId: '', promiseRecordId: 'W1' }],
    ['纯空白 holdingId', { holdingId: '   ', promiseRecordId: 'W1' }],
    ['holdingId 前导空白', { holdingId: ' H1', promiseRecordId: 'W1' }],
    ['holdingId 尾随空格', { holdingId: 'H1 ', promiseRecordId: 'W1' }],
    ['holdingId 制表符', { holdingId: 'H1\t', promiseRecordId: 'W1' }],
    ['holdingId 换行', { holdingId: 'H1\n', promiseRecordId: 'W1' }],
    ['holdingId NUL', { holdingId: 'H1\u0000', promiseRecordId: 'W1' }],
    ['holdingId C1', { holdingId: 'H1\u0085', promiseRecordId: 'W1' }],
    ['holdingId U+2028', { holdingId: 'H1\u2028', promiseRecordId: 'W1' }],
    ['holdingId U+2029', { holdingId: '\u2029H1', promiseRecordId: 'W1' }],
    ['holdingId 201 ASCII', { holdingId: 'A'.repeat(201), promiseRecordId: 'W1' }],
    ['holdingId 201 汉字', { holdingId: '号'.repeat(201), promiseRecordId: 'W1' }],
    ['holdingId 101 emoji（202 单元）', { holdingId: '😀'.repeat(101), promiseRecordId: 'W1' }],
    ['promiseRecordId 尾随空格', { holdingId: 'H1', promiseRecordId: 'W1 ' }],
    ['promiseRecordId 控制符', { holdingId: 'H1', promiseRecordId: 'W\u0001' }],
    ['promiseRecordId U+2029', { holdingId: 'H1', promiseRecordId: 'W1\u2029' }],
    ['promiseRecordId 201', { holdingId: 'H1', promiseRecordId: 'W'.repeat(201) }],
    ['promiseRecordId 空', { holdingId: 'H1', promiseRecordId: '' }],
  ];
  for (const [label, input] of invalidInputs) {
    const result = await readDeskWorld(scope, input);
    assertFailure(result, 'invalid', `D12 ${label}`);
  }
  assert.deepEqual(reads, [], '非法输入在第一处 await 前拒绝，零读');

  // 抛错 getter / 代理：不抛原生异常、不读盘。
  for (const [label, input] of [
    ['抛错 getter', { get holdingId() { throw new Error('GETTER-CANARY'); }, promiseRecordId: 'W1' }],
    ['ownKeys 抛错代理', new Proxy({ holdingId: 'H1', promiseRecordId: 'W1' }, { ownKeys() { throw new Error('OWNKEYS-CANARY'); } })],
    ['getPrototypeOf 抛错代理', new Proxy({ holdingId: 'H1', promiseRecordId: 'W1' }, { getPrototypeOf() { throw new Error('PROTO-CANARY'); } })],
  ]) {
    let result;
    assert.doesNotThrow(() => { result = readDeskWorld(scope, input); }, `D12 ${label} 不得同步抛出`);
    assertFailure(await result, 'invalid', `D12 ${label}`);
    assertNoTokens(await result, ['GETTER-CANARY', 'OWNKEYS-CANARY', 'PROTO-CANARY'], `D12 ${label}`);
  }
  assert.deepEqual(reads, [], '对抗输入零读');

  // 空原型对象可接受；两个编号合法但目标不存在时应是 scope 而不是 invalid。
  {
    const nullProto = Object.assign(Object.create(null), { holdingId: 'NO-SUCH-HOLDING', promiseRecordId: 'NO-SUCH-PROMISE' });
    const result = await readDeskWorld(scope, nullProto);
    assertFailure(result, 'scope', 'D12 null 原型输入');
    assert.deepEqual(reads, []);
  }

  // 200 JS 单元边界：真实目标编号恰为 200 单元时成功；101 emoji=202 单元拒绝。
  {
    const longBook = createBook();
    const lh1 = longBook.add('H1', 1, H1_TEXT);
    const promiseRootId = `W${'1'.repeat(199)}`;
    const holdingRootId = `H${'2'.repeat(199)}`;
    const holdingHandId = `G${'3'.repeat(199)}`;
    const promiseSettleId = `S${'4'.repeat(199)}`;
    assert.equal(promiseRootId.length, 200);
    assert.equal(holdingRootId.length, 200);
    const sequence = [promiseRootId, holdingRootId, holdingHandId, promiseSettleId];
    const longNext = () => {
      const id = sequence.shift();
      assert.ok(id, '长编号序列不应耗尽');
      return id;
    };
    let longRecords = append([], [{
      kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
    }], basisOf(lh1, 'TAKE'), longNext);
    const longRoot = longRecords[0];
    longRecords = append(longRecords, [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
    }], basisOf(lh1, 'TAKE'), longNext);
    const longHoldingId = longRecords[1].holdingId;
    longRecords = append(longRecords, [{
      kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
    }], basisOf(lh1, 'HAND'), longNext);
    longRecords = append(longRecords, [{
      kind: 'promise', recordId: longRoot.promiseId, status: 'fulfilled', basisQuote: 'HAND',
    }], basisOf(lh1, 'HAND'), longNext);
    assert.equal(longRoot.recordId, promiseRootId);
    assert.equal(longHoldingId, holdingRootId);
    assert.equal(longRecords[2].recordId, holdingHandId);
    assert.equal(longRecords[3].recordId, promiseSettleId);

    const longIndex = buildIndex(longBook, longRecords);
    const longSource = makeSource(longIndex, 'H1');
    const longScope = makeScope(longIndex, longBook, longSource);
    const result = await call(longScope.scope, { holdingId: longHoldingId, promiseRecordId: longRoot.recordId });
    assertSuccessShape(result, 'D12 200 单元');
    assert.deepEqual(result, {
      ok: true, action: 'world',
      holding: { state: 'located', at: { order: 1, line: 2 } },
      promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
      comparison: 'same_passage',
    });
    assert.deepEqual(longScope.reads, ['H1']);

    // 201 单元：拒绝且零读。
    const overScope = makeScope(longIndex, longBook, longSource);
    assertFailure(await readDeskWorld(overScope.scope, { holdingId: `${longHoldingId}X`, promiseRecordId: longRoot.recordId }), 'invalid', 'D12 201 持有号');
    assertFailure(await readDeskWorld(overScope.scope, { holdingId: longHoldingId, promiseRecordId: `${longRoot.recordId}X` }), 'invalid', 'D12 201 承诺号');
    assert.deepEqual(overScope.reads, []);
  }
});

/* ------------------------------------------------------------------ */
/* D13 成功白名单、无回显、无写世界/记忆                               */
/* ------------------------------------------------------------------ */

test('D13 成功严格白名单、无回显、不写世界/记忆：结果只有枚举与位置，不触 service/ledger/workspace', async () => {
  const book = createBook({
    projectId: 'CANARY-PROJECT',
    branches: [{ id: 'CANARY-BRANCH', title: 'CANARY-BRANCH-TITLE', dir: 'canary' }],
  });
  const h = book.add('CANARY-CH', 1, 'Q-CANARY-ONE\nQ-CANARY-TWO\n', 'CANARY-BRANCH');
  const nextId = idMaker('CANARY-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'PERSON-CANARY-1', promisee: 'PERSON-CANARY-2',
    content: 'CONTENT-CANARY', basisQuote: 'Q-CANARY-ONE',
  }], basisOf(h, 'Q-CANARY-ONE'), nextId, 'CANARY-BRANCH');
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'SUBJECT-CANARY', subjectKind: 'item', holder: 'HOLDER-CANARY-1',
    owner: 'OWNER-CANARY', state: 'STATE-CANARY', basisQuote: 'Q-CANARY-ONE',
  }], basisOf(h, 'Q-CANARY-ONE'), nextId, 'CANARY-BRANCH');
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'SUBJECT-CANARY', holder: 'HOLDER-CANARY-2', state: 'STATE2-CANARY', basisQuote: 'Q-CANARY-TWO',
  }], basisOf(h, 'Q-CANARY-TWO'), nextId, 'CANARY-BRANCH');
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', doneBy: 'DONEBY-CANARY', note: 'NOTE-CANARY',
    basisQuote: 'Q-CANARY-TWO',
  }], basisOf(h, 'Q-CANARY-TWO'), nextId, 'CANARY-BRANCH');
  assertFormal(records, 'D13 夹具');

  const index = buildIndex(book, records);
  const source = makeSource(index, 'CANARY-CH', {
    branchId: 'CANARY-BRANCH',
    sourceContinuationId: 'CONT-CANARY',
    draftId: 'DRAFT-CANARY',
    draftText: 'DRAFT-CANARY-TEXT',
    reviewId: 'REVIEW-CANARY',
    previewId: 'PREVIEW-CANARY',
  });
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });

  assertSuccessShape(result, 'D13');
  assert.deepEqual(result, {
    ok: true,
    action: 'world',
    holding: { state: 'located', at: { order: 1, line: 2 } },
    promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
    comparison: 'same_passage',
  });
  assert.deepEqual(reads, ['CANARY-CH']);
  assertWhitelistedStrings(result, 'D13');
  const canaryTokens = [
    'CANARY', 'PERSON', 'CONTENT', 'SUBJECT', 'HOLDER', 'OWNER', 'STATE', 'DONE', 'NOTE',
    'REVIEW', 'PREVIEW', 'DRAFT', 'CONT', 'Q-', 'sha256', 'main', 'located', 'world',
  ];
  // 枚举词除外；其余金丝雀一个都不得出现。
  const serialized = JSON.stringify(result);
  for (const token of canaryTokens.filter(token => !ALLOWED_STRINGS.has(token))) {
    assert.equal(serialized.includes(token), false, `D13 不得回显 ${token}`);
  }

  // 失败路径也不回显：invalid / scope / stale / read / chain。
  {
    const badInput = { holdingId: ' CANARY-HOLDING ', promiseRecordId: root.recordId };
    const invalid = await readDeskWorld(scope, badInput);
    assertFailure(invalid, 'invalid', 'D13 失败 invalid');
    assertNoTokens(invalid, ['CANARY', 'CANARY-HOLDING'], 'D13 invalid');
  }
  {
    const { scope: s, reads: r } = makeScope(index, book, source);
    const missing = await readDeskWorld(s, { holdingId: 'MISSING-CANARY', promiseRecordId: 'MISSING-CANARY-2' });
    assertFailure(missing, 'scope', 'D13 失败 scope');
    assertNoTokens(missing, ['CANARY'], 'D13 scope');
    assert.deepEqual(r, []);
  }
  {
    const { scope: s, reads: r } = makeScope(index, book, source, {
      chapter: () => { throw Object.assign(new Error('CANARY-STALE-ERR'), { code: 'stale' }); },
    });
    const stale = await readDeskWorld(s, { holdingId, promiseRecordId: root.recordId });
    assertFailure(stale, 'stale', 'D13 失败 stale');
    assertNoTokens(stale, ['CANARY', 'STALE-ERR'], 'D13 stale');
    assert.deepEqual(r, ['CANARY-CH']);
  }
  {
    const { scope: s } = makeScope(index, book, source, {
      chapter: () => { throw Object.assign(new Error('CANARY-READ-ERR'), { code: 'read' }); },
    });
    const read = await readDeskWorld(s, { holdingId, promiseRecordId: root.recordId });
    assertFailure(read, 'read', 'D13 失败 read');
    assertNoTokens(read, ['CANARY', 'READ-ERR'], 'D13 read');
  }
  {
    const chainIndex = buildIndex(book, records, parsed => {
      const target = parsed.storyRecords.find(record => record.recordId === records[1].recordId);
      assert.ok(target && target.kind === 'holding');
      return {
        ...parsed,
        storyRecords: [...parsed.storyRecords, { ...target, holdingId: 'OTHER-CANARY-HOLD', subject: 'OTHER-CANARY-SUBJECT' }],
      };
    });
    const chainSource = makeSource(chainIndex, 'CANARY-CH', {
      branchId: 'CANARY-BRANCH',
      sourceContinuationId: 'CONT-CANARY',
      draftId: 'DRAFT-CANARY',
      draftText: 'DRAFT-CANARY-TEXT',
      reviewId: 'REVIEW-CANARY',
      previewId: 'PREVIEW-CANARY',
    });
    const { scope: s, reads: r } = makeScope(chainIndex, book, chainSource);
    const chain = await readDeskWorld(s, { holdingId, promiseRecordId: root.recordId });
    assertFailure(chain, 'chain', 'D13 失败 chain');
    assertNoTokens(chain, ['CANARY', 'OTHER-CANARY'], 'D13 chain');
    assert.deepEqual(r, []);
  }
  // 本测试里 ctx.workspace / service.readDraft / ledger 若被调用会抛错；成功与失败路径都未触发。
});

/* ------------------------------------------------------------------ */
/* D14 未读无关章：未来、异支、未用前章都不读                          */
/* ------------------------------------------------------------------ */

test('D14 未读无关章：只读目标引到的两章；未用前章、未来章、别支章都不进读口', async () => {
  const book = createBook({ branches: [MAIN_BRANCH, SIDE_BRANCH] });
  const h1 = book.add('H1', 1, H1_TEXT);
  const h2 = book.add('H2', 2, H2_TEXT);
  book.add('H3', 3, H3_TEXT); // 接点，但目标都不引它 → 不读
  book.add('H4', 4, 'ZZ1\nZZ2\n'); // 未来
  book.add('H5', 5, 'YY1\nYY2\n'); // 未来
  book.add('S1', 1, 'SIDE1\nSIDE2\n', 'side'); // 别支
  book.add('S2', 2, 'SIDE3\nSIDE4\n', 'side'); // 别支

  const nextId = idMaker('N-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], basisOf(h2, 'HAND'), nextId);

  const index = buildIndex(book, records);
  const source = makeSource(index, 'H3'); // 接点 H3（order 3）；H4/H5 是未来，S1/S2 是别支
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });

  assertSuccessShape(result, 'D14');
  assert.deepEqual(result, {
    ok: true,
    action: 'world',
    holding: { state: 'located', at: { order: 1, line: 2 } }, // H1/HAND
    promise: { state: 'located', status: 'fulfilled', at: { order: 2, line: 2 } }, // H2/HAND
    comparison: 'different_passages', // 同偏移同句但异章
  });
  assert.deepEqual(reads, ['H1', 'H2'], '只读用到的 H1/H2；H3/H4/H5/S1/S2 都不读');
  assert.equal(reads.includes('H3'), false, '接点章未被引用也不读');
  assert.equal(reads.includes('S1'), false);
  assert.equal(reads.includes('S2'), false);
});

/* ------------------------------------------------------------------ */
/* D15 超长全书只读两章：1000 章书只读目标两章，不把整书章数当上限    */
/* ------------------------------------------------------------------ */

test('D15 超长全书只读两章：1000 章作品、相关章仅 2 章仍成功且只读这两章', async () => {
  const book = createBook();
  const h1 = book.add('H1', 1, H1_TEXT);
  const h2 = book.add('H2', 2, H2_TEXT);
  for (let order = 3; order <= 1000; order += 1) book.add(`H${order}`, order, `CH-${order}\n`);
  assert.equal(book.chapters.length, 1000);

  const nextId = idMaker('L-');
  let records = append([], [{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const root = records[0];
  records = append(records, [{
    kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'TAKE',
  }], basisOf(h1, 'TAKE'), nextId);
  const holdingId = records[1].holdingId;
  records = append(records, [{
    kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 handed to P2', basisQuote: 'HAND',
  }], basisOf(h1, 'HAND'), nextId);
  records = append(records, [{
    kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'HAND',
  }], basisOf(h2, 'HAND'), nextId);

  const index = buildIndex(book, records);
  const source = makeSource(index, 'H1000'); // 接点在第 1000 章；目标两章远在接点之前
  const { scope, reads } = makeScope(index, book, source);
  const result = await call(scope, { holdingId, promiseRecordId: root.recordId });

  assertSuccessShape(result, 'D15');
  assert.deepEqual(result, {
    ok: true,
    action: 'world',
    holding: { state: 'located', at: { order: 1, line: 2 } },
    promise: { state: 'located', status: 'fulfilled', at: { order: 2, line: 2 } },
    comparison: 'different_passages',
  });
  assert.deepEqual(reads, ['H1', 'H2'], '1000 章全书只读目标两章（相关章 2 ≤ 256；不拿全书章数当上限）');
});

/* ------------------------------------------------------------------ */
/* D16 上限：目标记录 4096、相关章 256                                 */
/* ------------------------------------------------------------------ */

test('D16 上限：目标记录 4096 条可接受、4097 条 limit；相关章 257 超 256 limit；超限均不读章', async () => {
  // (a) 1 条 holding + 4095 条同链 promise = 4096 条目标记录。
  {
    const book = createBook();
    const h1 = book.add('H1', 1, 'Q1\n');
    let n = 0;
    const nextId = () => `r-${++n}`;
    let records = append([], [{
      kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'Q1',
    }], basisOf(h1, 'Q1'), nextId); // r-1
    const base = n;
    assert.equal(base, 1);
    const proposals = [];
    for (let j = 0; j < 4095; j += 1) {
      if (j === 0) {
        proposals.push({
          kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', status: 'open', basisQuote: 'Q1',
        });
      } else {
        proposals.push({ kind: 'promise', recordId: `r-${base + j}`, status: 'open', basisQuote: 'Q1' });
      }
    }
    records = append(records, proposals, basisOf(h1, 'Q1'), nextId);
    assert.equal(records.length, 4096);
    assert.equal(records[0].kind, 'holding');
    assert.equal(records[1].recordId, `r-${base + 1}`); // r-2
    assert.equal(records[4095].recordId, `r-${base + 4095}`); // r-4096
    const root = records[1];
    const holdingId = records[0].holdingId;

    const index = buildIndex(book, records);
    const source = makeSource(index, 'H1');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertSuccessShape(result, 'D16 4096');
    assert.deepEqual(result, {
      ok: true,
      action: 'world',
      holding: { state: 'located', at: { order: 1, line: 1 } },
      promise: { state: 'located', status: 'open', at: { order: 1, line: 1 } },
      comparison: 'not_comparable',
    }, '4096 条目标记录在 08 上限内，应成功');
    assert.deepEqual(reads, ['H1']);

    // 再追加 1 条同链承诺 → 4097 条目标记录 → limit，且不读章。
    const lastId = records[4095].recordId;
    records = append(records, [{
      kind: 'promise', recordId: lastId, status: 'open', basisQuote: 'Q1',
    }], basisOf(h1, 'Q1'), nextId);
    assert.equal(records.length, 4097);
    assert.equal(records[4096].recordId, 'r-4097');
    const overIndex = buildIndex(book, records);
    const overSource = makeSource(overIndex, 'H1');
    const over = makeScope(overIndex, book, overSource);
    const overResult = await call(over.scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(overResult, 'limit', 'D16 4097 目标记录');
    assert.deepEqual(over.reads, [], '超目标记录上限不读章');
  }

  // (b) 257 条相关章：1 条 holding（H1）+ 256 条同链 promise 各落一章 = 257 章 → limit，零读。
  {
    const book = createBook();
    const rows = [];
    for (let order = 1; order <= 257; order += 1) rows.push(book.add(`H${order}`, order, `C${order}\nQ${order}\n`));
    let n = 0;
    const nextId = () => `r-${++n}`;
    let records = append([], [
      {
        kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'Q1',
      },
      {
        kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', status: 'open', basisQuote: 'Q1',
      },
    ], basisOf(rows[0], 'Q1'), nextId);
    const root = records[1];
    const holdingId = records[0].holdingId;
    let lastPromiseId = root.recordId;
    for (let order = 2; order <= 257; order += 1) {
      const row = rows[order - 1];
      const quote = `Q${order}`;
      records = append(records, [{
        kind: 'promise', recordId: lastPromiseId, status: 'open', basisQuote: quote,
      }], basisOf(row, quote), nextId);
      lastPromiseId = records.at(-1).recordId;
    }
    assert.equal(records.length, 258);
    assert.equal(new Set(records.map(record => record.basis.chapterId)).size, 257);
    assert.equal(records.filter(record => record.kind === 'holding').length, 1);

    const index = buildIndex(book, records);
    const source = makeSource(index, 'H257');
    const { scope, reads } = makeScope(index, book, source);
    const result = await call(scope, { holdingId, promiseRecordId: root.recordId });
    assertFailure(result, 'limit', 'D16 257 相关章');
    assert.deepEqual(reads, [], '超相关章上限不读章');
  }
});
