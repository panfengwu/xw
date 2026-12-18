/**
 * 并行 11｜D 物件与承诺线：collectWorldTouches 的独立行为测试。
 *
 * 只从 ../dist/domain/revision-world.js 调真实导出；索引由真实 parseProjectIndex 解析，
 * 正式记录由真实 applyStoryChanges 实调生成，全部是自造的短串、临时章节与合成编号。
 * 不读取任务目录、任务附件、源码字样、真实作品、真实会话或其它工作树，不联网、不安装。
 *
 * 覆盖：正例与四种 kind、同处引句的交付与承诺、持有人与所有者、同名不同号、两种 ID 同字、
 * 代履行与结清、承诺身份冲突、截止前后、后续缺依据章与指向别支、无关身份缺章、空命中、
 * 不借投影 storyState、目标缺稳定编号、顺序与去重、128/64 上限、scope/结构非法、异支与缺支线、
 * 输入只读与结果不共享可变数组、不读其它记录表与台账、不泄露、旧修订仍保留。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { collectWorldTouches } from '../dist/domain/revision-world.js';
import * as worldModule from '../dist/domain/revision-world.js';
import { applyStoryChanges } from '../dist/domain/story-records.js';
import { parseProjectIndex } from '../dist/domain/project.js';

/* ------------------------------------------------------------------ */
/* 合成材料与通用夹具                                                  */
/* ------------------------------------------------------------------ */

const REV = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const OLD_REV = `sha256:${'e'.repeat(64)}`;
const MAIN = { id: 'M', title: '主线', dir: 'main' };
const SIDE = { id: 'S', title: '别支', dir: 'side' };
const KINDS = ['holder', 'holding_state', 'promise_start', 'promise_update'];
const FAILURE_CODES = ['invalid', 'scope', 'stale', 'limit'];

/** 合成章节表：每项 [id, order, branchId='M', text=id]；revisionId 是正文的真实 SHA-256。 */
function createBook(specs, branches = [MAIN]) {
  const chapters = specs.map(([id, order, branchId = 'M', text = id]) => {
    const body = `${text}\n`;
    return {
      id,
      branchId,
      order,
      title: `第${String(order)}章`,
      file: `${branchId}/${id}.md`,
      revisionId: REV(body),
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00.000Z',
    };
  });
  return { projectId: 'P11D', branches, chapters };
}

function chapterOf(book, id) {
  const chapter = book.chapters.find(item => item.id === id);
  assert.ok(chapter, `合成章节不存在：${String(id)}`);
  return chapter;
}

function makeNext(prefix) {
  let n = 0;
  return () => `${prefix}${String((n += 1))}`;
}

/** 真实 applyStoryChanges 追加正式记录；失败立即报出，不静默。 */
function applyAt(records, proposals, chapter, next, options = {}) {
  const result = applyStoryChanges(
    records,
    proposals,
    { chapterId: chapter.id, revisionId: options.revisionId ?? chapter.revisionId, quote: '' },
    options.branchId ?? chapter.branchId,
    next,
  );
  assert.equal(result.ok, true, `applyStoryChanges 应成功：${result.ok ? '' : `${result.code} ${result.message}`}`);
  return result.records;
}

/** 真实 parseProjectIndex 解析索引；after 只在解析后做对抗夹具或改投影，不参与正常建数。 */
function buildIndex(book, records, after) {
  const raw = {
    version: 4,
    projectId: book.projectId,
    title: '并行11 D 线合成作品',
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

/** scope 五键齐全的合成对象；ledger 常为 null，D 不应读它。 */
function scopeFor(index, options = {}) {
  return {
    index,
    ledger: options.ledger === undefined ? null : options.ledger,
    branchId: options.branchId ?? 'M',
    chapterId: options.chapterId ?? 'H2',
    throughOrder: options.throughOrder ?? 2,
  };
}

/** 深冻结；只走数据属性，不触发访问器。 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor !== undefined && 'value' in descriptor) deepFreeze(descriptor.value);
  }
  return value;
}

/** 冻结输入、调用真实导出、核对调用前后输入逐字不变。 */
function runFrozen(scope, label = '') {
  const before = JSON.stringify(scope);
  deepFreeze(scope);
  const result = collectWorldTouches(scope);
  assert.equal(JSON.stringify(scope), before, `${label}：不得修改输入`);
  return result;
}

function assertFailure(result, code, label = '') {
  assert.equal(result?.ok, false, `${label}：应失败 ${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label}：错误码 ${JSON.stringify(result)}`);
  assert.equal(FAILURE_CODES.includes(result.code), true, `${label}：失败码不在白名单`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}：失败只给 ok/code`);
  assert.deepEqual(result, { ok: false, code }, label);
}

/** 成功结果严格白名单：顶层 ok/items，每条 Touch 恰为 kind/at/laterOrders。 */
function assertSuccessShape(result, label = '') {
  assert.equal(result?.ok, true, `${label}：应成功 ${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['items', 'ok'], `${label}：成功顶层键`);
  assert.equal(Array.isArray(result.items), true, `${label}：items 必须是数组`);
  result.items.forEach((item, position) => {
    assert.equal(typeof item, 'object', `${label}：Touch 必须是对象`);
    assert.notEqual(item, null, `${label}：Touch 不能是 null`);
    assert.deepEqual(Object.keys(item).sort(), ['at', 'kind', 'laterOrders'], `${label}：Touch 第${String(position)}项键白名单`);
    assert.equal(KINDS.includes(item.kind), true, `${label}：未知 kind ${JSON.stringify(item.kind)}`);
    assert.equal(Number.isSafeInteger(item.at) && item.at >= 0, true, `${label}：at 必须是非负下标`);
    assert.equal(Array.isArray(item.laterOrders), true, `${label}：laterOrders 必须是数组`);
    for (let i = 0; i < item.laterOrders.length; i += 1) {
      assert.equal(Object.hasOwn(item.laterOrders, i), true, `${label}：laterOrders 不得有空洞`);
      const order = item.laterOrders[i];
      assert.equal(Number.isSafeInteger(order) && order >= 1, true, `${label}：laterOrders 必须是正章序`);
      if (i > 0) assert.equal(item.laterOrders[i - 1] < order, true, `${label}：laterOrders 必须去重升序`);
    }
  });
}

function expectItems(result, expected, label = '') {
  assertSuccessShape(result, label);
  assert.deepEqual(result, { ok: true, items: expected }, label);
  return result;
}

function assertNoTokens(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label}：不得回显 ${JSON.stringify(token)}（${serialized}）`);
  }
}

function mapRecords(index, mapper) {
  return { ...index, storyRecords: index.storyRecords.map(mapper) };
}

function patchRecord(index, at, patch) {
  return mapRecords(index, (record, position) => (position === at ? { ...record, ...patch } : record));
}

function patchChanges(index, at, patch) {
  return mapRecords(index, (record, position) => (position === at ? { ...record, changes: { ...record.changes, ...patch } } : record));
}

function patchBasis(index, at, patch) {
  return mapRecords(index, (record, position) => (position === at ? { ...record, basis: { ...record.basis, ...patch } } : record));
}

function deleteRecordField(index, at, field) {
  return mapRecords(index, (record, position) => {
    if (position !== at) return record;
    const clone = { ...record };
    delete clone[field];
    return clone;
  });
}

/* ------------------------------------------------------------------ */
/* D01 正例：四种 kind、同处引句、顺序与去重、截止后不计              */
/* ------------------------------------------------------------------ */

test('D01 正例：同处引句的交付与承诺、四种 kind、原下标、去重升序、截止后不计', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4], ['H5', 5]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const h5 = chapterOf(book, 'H5');
  const next = makeNext('D01-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 at P1', basisQuote: 'Q-H1-O1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q-H1-W1' },
    { kind: 'holding', subject: 'O2', subjectKind: 'item', holder: 'P1', state: 'O2 at P1', basisQuote: 'Q-H1-O2' },
  ], h1, next);
  const rootO1 = records[0];
  const rootW1 = records[1];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 hand', basisQuote: 'SAME-QUOTE' },
    { kind: 'promise', recordId: rootW1.promiseId, status: 'fulfilled', doneBy: 'P3', basisQuote: 'SAME-QUOTE' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'watch O2', basisQuote: 'Q-H2-W2' },
    { kind: 'holding', subject: 'O2', owner: 'P2', state: 'O2 owner', basisQuote: 'Q-H2-O2' },
  ], h2, next);
  const targetHolding = records[3];
  const targetPromiseUpdate = records[4];
  const targetW2 = records[5];
  const targetO2 = records[6];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', owner: 'P3', state: 'O1 owner', basisQuote: 'Q-H3-O1a' },
    { kind: 'holding', subject: 'O1', holder: 'P4', state: 'O1 hand 2', basisQuote: 'Q-H3-O1b' },
    { kind: 'promise', recordId: rootW1.promiseId, status: 'broken', basisQuote: 'Q-H3-W1' },
    { kind: 'holding', subject: 'O2', holder: 'P5', state: 'O2 hand', basisQuote: 'Q-H3-O2' },
    { kind: 'promise', recordId: targetW2.promiseId, status: 'open', doneBy: 'P3', basisQuote: 'Q-H3-W2' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', usable: 'no', state: 'O1 unusable', basisQuote: 'Q-H4-O1' },
    { kind: 'promise', recordId: rootW1.promiseId, status: 'waived', basisQuote: 'Q-H4-W1' },
    { kind: 'holding', subject: 'O2', usable: 'conditional', state: 'O2 cond', basisQuote: 'Q-H4-O2' },
    { kind: 'promise', recordId: targetW2.promiseId, status: 'fulfilled', doneBy: 'P4', basisQuote: 'Q-H4-W2' },
  ], h4, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P9', state: 'O1 future', basisQuote: 'Q-H5-O1' },
    { kind: 'promise', recordId: rootW1.promiseId, status: 'fulfilled', basisQuote: 'Q-H5-W1' },
    { kind: 'holding', subject: 'O2', holder: 'P9', state: 'O2 future', basisQuote: 'Q-H5-O2' },
    { kind: 'promise', recordId: targetW2.promiseId, status: 'waived', basisQuote: 'Q-H5-W2' },
  ], h5, next);

  assert.equal(records.length, 20, 'D01 夹具条数');
  assert.equal(records[3].basis.quote, 'SAME-QUOTE');
  assert.equal(records[4].basis.quote, 'SAME-QUOTE', '承诺更新与交付同处引句');
  assert.equal(records[3].changes.holder, 'P2');
  assert.equal(records[4].previousRecordId, rootW1.recordId, '目标承诺更新有 previousRecordId');
  assert.equal(records[5].previousRecordId, undefined, '目标承诺开始没有 previousRecordId');
  assert.equal(records[6].changes.holder, undefined, '目标 O2 只有 owner 改动');
  assert.equal(records[6].changes.owner, 'P2');
  assert.equal(records[7].basis.chapterId, 'H3');
  assert.equal(records[7].changes.holder, undefined, 'H3 只改 O1 owner');
  assert.equal(records[8].changes.holder, 'P4');
  assert.equal(records[12].changes.usable, 'no');
  assert.equal(records[16].basis.chapterId, 'H5');

  const index = buildIndex(book, records);
  const scope = scopeFor(index, { throughOrder: 4 });
  const expected = [
    { kind: 'holder', at: 3, laterOrders: [3, 4] },
    { kind: 'promise_update', at: 4, laterOrders: [3, 4] },
    { kind: 'promise_start', at: 5, laterOrders: [3, 4] },
    { kind: 'holding_state', at: 6, laterOrders: [3, 4] },
  ];
  const result = runFrozen(scope, 'D01');
  expectItems(result, expected, 'D01');

  assertNoTokens(result, [
    rootO1.holdingId, rootO1.recordId, rootW1.promiseId, rootW1.recordId,
    targetHolding.recordId, targetPromiseUpdate.recordId, targetW2.promiseId, targetO2.recordId,
    'P1', 'P2', 'P3', 'P4', 'P5', 'P9', 'O1', 'O2', 'W1', 'W2',
    'SAME-QUOTE', 'Q-H1-O1', 'Q-H1-O2', 'Q-H1-W1', 'Q-H2-W2', 'Q-H2-O2',
    'deliver O1', 'watch O2', 'sha256', 'main/', 'H1', 'H2', 'H3', 'H4', 'H5',
  ], 'D01');
});

/* ------------------------------------------------------------------ */
/* D02 持有人与所有者                                                  */
/* ------------------------------------------------------------------ */

test('D02 持有人与所有者：仅 owner/usable 改动是 holding_state，自有空 holder 也不算持有人已换', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const next = makeNext('D02-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 root', basisQuote: 'Q1' },
    { kind: 'holding', subject: 'O2', subjectKind: 'item', holder: 'P1', state: 'O2 root', basisQuote: 'Q2' },
    { kind: 'holding', subject: 'O3', subjectKind: 'item', holder: 'P1', state: 'O3 root', basisQuote: 'Q3' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', owner: 'P2', state: 'O1 owner only', basisQuote: 'Q4' },
    { kind: 'holding', subject: 'O2', usable: 'no', state: 'O2 usable only', basisQuote: 'Q5' },
    { kind: 'holding', subject: 'O3', owner: 'P2', holder: 'P3', state: 'O3 owner and holder', basisQuote: 'Q6' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P4', state: 'O1 later hand', basisQuote: 'Q7' },
    { kind: 'holding', subject: 'O2', owner: 'P3', state: 'O2 later owner', basisQuote: 'Q8' },
    { kind: 'holding', subject: 'O3', usable: 'conditional', state: 'O3 later usable', basisQuote: 'Q9' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', usable: 'yes', state: 'O1 later usable', basisQuote: 'Q10' },
    { kind: 'holding', subject: 'O2', holder: 'P5', state: 'O2 later hand', basisQuote: 'Q11' },
    { kind: 'holding', subject: 'O3', owner: 'P4', state: 'O3 later owner', basisQuote: 'Q12' },
  ], h4, next);

  assert.equal(records[3].changes.owner, 'P2');
  assert.equal(records[3].changes.holder, undefined, 'O1 目标只改 owner');
  assert.equal(records[4].changes.usable, 'no');
  assert.equal(records[4].changes.holder, undefined, 'O2 目标只改 usable');
  assert.equal(records[5].changes.holder, 'P3');
  assert.equal(records[5].changes.owner, 'P2');

  const index = buildIndex(book, records);
  const expected = [
    { kind: 'holding_state', at: 3, laterOrders: [3, 4] },
    { kind: 'holding_state', at: 4, laterOrders: [3, 4] },
    { kind: 'holder', at: 5, laterOrders: [3, 4] },
  ];
  expectItems(runFrozen(scopeFor(index, { throughOrder: 4 }), 'D02'), expected, 'D02');

  // 自有 holder 为空串、空白串或显式 undefined：都不算“自有非空 holder”。
  for (const [label, holder] of [['空串', ''], ['空白串', '   '], ['undefined', undefined]]) {
    const patched = buildIndex(book, records, parsed => patchChanges(parsed, 3, { holder }));
    const result = runFrozen(scopeFor(patched, { throughOrder: 4 }), `D02 ${label}`);
    expectItems(result, [
      { kind: 'holding_state', at: 3, laterOrders: [3, 4] },
      { kind: 'holding_state', at: 4, laterOrders: [3, 4] },
      { kind: 'holder', at: 5, laterOrders: [3, 4] },
    ], `D02 ${label}`);
  }
});

/* ------------------------------------------------------------------ */
/* D03 同名不同号                                                      */
/* ------------------------------------------------------------------ */

test('D03 同名不同号：同 subject 两物件按 holdingId 分开，holder/owner 不当身份', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const next = makeNext('D03-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'A root', basisQuote: 'QA1' },
    { kind: 'holding', newIdentity: true, subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'B root', basisQuote: 'QB1' },
  ], h1, next);
  const rootA = records[0];
  const rootB = records[1];
  records = applyAt(records, [
    { kind: 'holding', recordId: rootA.recordId, holder: 'P2', state: 'A target hand', basisQuote: 'QA2' },
    { kind: 'holding', recordId: rootB.recordId, owner: 'P3', state: 'B target owner', basisQuote: 'QB2' },
  ], h2, next);
  const targetA = records[2];
  const targetB = records[3];
  records = applyAt(records, [
    { kind: 'holding', recordId: targetA.recordId, holder: 'P9', state: 'A later hand', basisQuote: 'QA3' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'holding', recordId: targetB.recordId, holder: 'P8', state: 'B later hand', basisQuote: 'QB4' },
  ], h4, next);

  assert.equal(records[0].subject, 'O1');
  assert.equal(records[1].subject, 'O1', '同名物件');
  assert.equal(records[0].changes.holder, 'P1');
  assert.equal(records[1].changes.holder, 'P1', '同名且同持有人');
  assert.notEqual(records[0].holdingId, records[1].holdingId, '同名不同号');
  assert.equal(targetA.holdingId, rootA.holdingId);
  assert.equal(targetB.holdingId, rootB.holdingId);
  assert.notEqual(targetA.holdingId, targetB.holdingId);
  assert.equal(records[3].changes.holder, undefined, 'B 目标只改 owner');
  assert.equal(records[3].changes.owner, 'P3');

  const index = buildIndex(book, records);
  const result = runFrozen(scopeFor(index, { throughOrder: 4 }), 'D03');
  expectItems(result, [
    { kind: 'holder', at: 2, laterOrders: [3] },
    { kind: 'holding_state', at: 3, laterOrders: [4] },
  ], 'D03');
});

/* ------------------------------------------------------------------ */
/* D04 两种 ID 同字也隔离                                              */
/* ------------------------------------------------------------------ */

test('D04 两种 ID 同字：holdingId 与 promiseId 同为 SHARED-ID 也不互串', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const next = makeNext('D04-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q2' },
  ], h1, next);
  const rootPromiseId = records[1].promiseId;
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target hand', basisQuote: 'Q3' },
    { kind: 'promise', recordId: rootPromiseId, status: 'fulfilled', basisQuote: 'Q4' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'later hand', basisQuote: 'Q5' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'promise', recordId: rootPromiseId, status: 'broken', basisQuote: 'Q6' },
  ], h4, next);

  const index = buildIndex(book, records, parsed => mapRecords(parsed, record => (
    record.kind === 'holding'
      ? { ...record, holdingId: 'SHARED-ID' }
      : { ...record, promiseId: 'SHARED-ID' }
  )));
  assert.equal(index.storyRecords[2].holdingId, 'SHARED-ID');
  assert.equal(index.storyRecords[3].promiseId, 'SHARED-ID');
  assert.equal(index.storyRecords[2].holdingId, index.storyRecords[3].promiseId, '两种 ID 同字');
  assert.equal(index.storyRecords[4].holdingId, 'SHARED-ID');
  assert.equal(index.storyRecords[5].promiseId, 'SHARED-ID');

  const result = runFrozen(scopeFor(index, { throughOrder: 4 }), 'D04');
  expectItems(result, [
    { kind: 'holder', at: 2, laterOrders: [3] },
    { kind: 'promise_update', at: 3, laterOrders: [4] },
  ], 'D04');
});

/* ------------------------------------------------------------------ */
/* D05 代履行与结清                                                    */
/* ------------------------------------------------------------------ */

test('D05 代履行与结清：doneBy 与 fulfilled/waived/broken 不改身份，也不据此判已知或完成', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const next = makeNext('D05-');
  let records = [];
  records = applyAt(records, [
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q1' },
  ], h1, next);
  const w1 = records[0];
  records = applyAt(records, [
    { kind: 'promise', recordId: w1.promiseId, status: 'fulfilled', doneBy: 'P3', basisQuote: 'Q2' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'watch O1', basisQuote: 'Q3' },
  ], h2, next);
  const w2 = records[2];
  records = applyAt(records, [
    { kind: 'promise', recordId: w1.promiseId, status: 'broken', doneBy: 'P4', basisQuote: 'Q4' },
    { kind: 'promise', recordId: w2.promiseId, status: 'fulfilled', doneBy: 'P3', basisQuote: 'Q5' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'promise', recordId: w1.promiseId, status: 'waived', doneBy: 'P5', basisQuote: 'Q6' },
    { kind: 'promise', recordId: w2.promiseId, status: 'waived', doneBy: 'P6', basisQuote: 'Q7' },
  ], h4, next);

  assert.equal(records[1].previousRecordId, w1.recordId);
  assert.equal(records[1].promisor, 'P1');
  assert.equal(records[1].doneBy, 'P3', '目标由他人代履行');
  assert.equal(records[2].previousRecordId, undefined);
  assert.equal(records[3].doneBy, 'P4');
  assert.equal(records[4].doneBy, 'P3');
  assert.equal(records[5].doneBy, 'P5');
  assert.equal(records[6].promisor, 'P1');
  assert.equal(records[6].doneBy, 'P6');

  const index = buildIndex(book, records);
  const result = runFrozen(scopeFor(index, { throughOrder: 4 }), 'D05');
  expectItems(result, [
    { kind: 'promise_update', at: 1, laterOrders: [3, 4] },
    { kind: 'promise_start', at: 2, laterOrders: [3, 4] },
  ], 'D05');
  assertNoTokens(result, ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'doneBy', 'deliver O1', 'watch O1', 'fulfilled', 'broken', 'waived', 'known', 'completed'], 'D05');
});

/* ------------------------------------------------------------------ */
/* D06 承诺身份冲突                                                    */
/* ------------------------------------------------------------------ */

test('D06 承诺身份冲突：promisor/promisee/promiseKind 不符才 stale；doneBy/content/terms 不参与', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D06-');
  let records = [];
  records = applyAt(records, [
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q1' },
  ], h1, next);
  const root = records[0];
  records = applyAt(records, [
    { kind: 'promise', recordId: root.promiseId, status: 'fulfilled', doneBy: 'P3', basisQuote: 'Q2' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'promise', recordId: root.promiseId, status: 'broken', doneBy: 'P4', basisQuote: 'Q3' },
  ], h3, next);

  const expected = [{ kind: 'promise_update', at: 1, laterOrders: [3] }];
  const baseIndex = buildIndex(book, records);
  const baseline = runFrozen(scopeFor(baseIndex, { throughOrder: 3 }), 'D06 基线');
  expectItems(baseline, expected, 'D06 基线');
  assertNoTokens(baseline, ['P1', 'P2', 'P3', 'P4', 'deliver O1', 'doneBy', 'fulfilled', 'broken'], 'D06 基线');

  const cases = [
    ['后续 promisor 不符', parsed => mapRecords(parsed, (record, at) => (at === 2 ? { ...record, promisor: 'P9' } : record)), 'stale'],
    ['后续 promisee 不符', parsed => mapRecords(parsed, (record, at) => (at === 2 ? { ...record, promisee: 'P9' } : record)), 'stale'],
    ['后续 promiseKind 不符', parsed => mapRecords(parsed, (record, at) => (at === 2 ? { ...record, promiseKind: 'assignment' } : record)), 'stale'],
    ['后续 doneBy 不同', parsed => mapRecords(parsed, (record, at) => (at === 2 ? { ...record, doneBy: 'P9' } : record)), 'ok'],
    ['后续 content/terms 不同', parsed => mapRecords(parsed, (record, at) => (at === 2 ? { ...record, content: 'other task', terms: 'by dawn' } : record)), 'ok'],
    ['此前 promisor 不符', parsed => mapRecords(parsed, (record, at) => (at === 0 ? { ...record, promisor: 'P9' } : record)), 'stale'],
    ['目标 promisor 不符', parsed => mapRecords(parsed, (record, at) => (at === 1 ? { ...record, promisor: 'P9' } : record)), 'stale'],
    ['目标 doneBy 不同', parsed => mapRecords(parsed, (record, at) => (at === 1 ? { ...record, doneBy: 'P9' } : record)), 'ok'],
  ];
  for (const [label, after, expectedCode] of cases) {
    const index = buildIndex(book, records, after);
    const scope = scopeFor(index, { throughOrder: 3 });
    if (expectedCode === 'ok') {
      expectItems(runFrozen(scope, `D06 ${label}`), expected, `D06 ${label}`);
    } else {
      assertFailure(runFrozen(scope, `D06 ${label}`), expectedCode, `D06 ${label}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* D07 截止后不参与                                                    */
/* ------------------------------------------------------------------ */

test('D07 截止后不参与：严格 目标<order<=截止；截止后同号冲突不参与', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4], ['H5', 5]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const h5 = chapterOf(book, 'H5');
  const next = makeNext('D07-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q2' },
  ], h1, next);
  const root = records[1];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target hand', basisQuote: 'Q3' },
    { kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'Q4' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'H3 hand', basisQuote: 'Q5' },
    { kind: 'promise', recordId: root.promiseId, status: 'broken', basisQuote: 'Q6' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P4', state: 'H4 hand', basisQuote: 'Q7' },
    { kind: 'promise', recordId: root.promiseId, status: 'waived', basisQuote: 'Q8' },
  ], h4, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P5', state: 'H5 hand', basisQuote: 'Q9' },
    { kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'Q10' },
  ], h5, next);

  const expected = orders => [
    { kind: 'holder', at: 2, laterOrders: orders },
    { kind: 'promise_update', at: 3, laterOrders: orders },
  ];
  const baseIndex = buildIndex(book, records);
  expectItems(runFrozen(scopeFor(baseIndex, { throughOrder: 2 }), 'D07 截止=目标'), expected([]), 'D07 截止=目标');
  expectItems(runFrozen(scopeFor(baseIndex, { throughOrder: 3 }), 'D07 截止3'), expected([3]), 'D07 截止3');
  expectItems(runFrozen(scopeFor(baseIndex, { throughOrder: 4 }), 'D07 截止4'), expected([3, 4]), 'D07 截止4');
  expectItems(runFrozen(scopeFor(baseIndex, { throughOrder: 5 }), 'D07 截止5'), expected([3, 4, 5]), 'D07 截止5');

  // H4 承诺改成另一个 promisor：截止 3 时它不参与；截止 4 时它在范围内，整线 stale。
  const conflictIndex = buildIndex(book, records, parsed => mapRecords(parsed, (record, at) => (
    at === 7 ? { ...record, promisor: 'P9' } : record
  )));
  assert.equal(conflictIndex.storyRecords[7].basis.chapterId, 'H4');
  expectItems(runFrozen(scopeFor(conflictIndex, { throughOrder: 3 }), 'D07 截止后冲突'), expected([3]), 'D07 截止后冲突');
  assertFailure(runFrozen(scopeFor(conflictIndex, { throughOrder: 4 }), 'D07 截止内冲突'), 'stale', 'D07 截止内冲突');
});

/* ------------------------------------------------------------------ */
/* D08 后续缺依据章 / 指向别支                                         */
/* ------------------------------------------------------------------ */

test('D08 后续缺依据章或指向别支：同支同身份的后续事件不可定位即整线 stale', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['S1', 1, 'S']], [MAIN, SIDE]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D08-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q2' },
  ], h1, next);
  const root = records[1];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target hand', basisQuote: 'Q3' },
    { kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'Q4' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'later hand', basisQuote: 'Q5' },
    { kind: 'promise', recordId: root.promiseId, status: 'broken', basisQuote: 'Q6' },
  ], h3, next);

  const expected = [
    { kind: 'holder', at: 2, laterOrders: [3] },
    { kind: 'promise_update', at: 3, laterOrders: [3] },
  ];
  const baseIndex = buildIndex(book, records);
  expectItems(runFrozen(scopeFor(baseIndex, { throughOrder: 3 }), 'D08 基线'), expected, 'D08 基线');

  const cases = [
    ['holding 后续章找不到', parsed => patchBasis(parsed, 4, { chapterId: 'GONE' })],
    ['holding 后续 basis 缺失', parsed => patchRecord(parsed, 4, { basis: undefined })],
    ['holding 后续 basis.chapterId 缺失', parsed => patchBasis(parsed, 4, { chapterId: undefined })],
    ['holding 后续指向别支', parsed => patchBasis(parsed, 4, { chapterId: 'S1' })],
    ['promise 后续章找不到', parsed => patchBasis(parsed, 5, { chapterId: 'GONE' })],
    ['promise 后续 basis 缺失', parsed => patchRecord(parsed, 5, { basis: undefined })],
    ['promise 后续 basis.chapterId 缺失', parsed => patchBasis(parsed, 5, { chapterId: undefined })],
    ['promise 后续指向别支', parsed => patchBasis(parsed, 5, { chapterId: 'S1' })],
  ];
  for (const [label, after] of cases) {
    const index = buildIndex(book, records, after);
    assertFailure(runFrozen(scopeFor(index, { throughOrder: 3 }), `D08 ${label}`), 'stale', `D08 ${label}`);
  }
});

/* ------------------------------------------------------------------ */
/* D09 无关身份缺章不影响                                              */
/* ------------------------------------------------------------------ */

test('D09 无关身份缺章不影响：不同 holdingId/promiseId 的坏依据不拦目标线', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D09-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'O1 root', basisQuote: 'Q1' },
    { kind: 'holding', subject: 'O2', subjectKind: 'item', holder: 'P1', state: 'O2 root', basisQuote: 'Q2' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q3' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O2', basisQuote: 'Q4' },
  ], h1, next);
  const w1 = records[2];
  const w2 = records[3];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'O1 target', basisQuote: 'Q5' },
    { kind: 'promise', recordId: w1.promiseId, status: 'fulfilled', basisQuote: 'Q6' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'O1 later', basisQuote: 'Q7' },
    { kind: 'promise', recordId: w1.promiseId, status: 'broken', basisQuote: 'Q8' },
    { kind: 'holding', subject: 'O2', holder: 'P4', state: 'O2 later', basisQuote: 'Q9' },
    { kind: 'promise', recordId: w2.promiseId, status: 'open', basisQuote: 'Q10' },
  ], h3, next);
  assert.equal(records.length, 10);
  assert.equal(records[8].kind, 'holding');
  assert.equal(records[9].kind, 'promise');

  const index = buildIndex(book, records, parsed => mapRecords(parsed, (record, at) => {
    if (at === 8) {
      return { ...record, subject: 'O1', basis: { ...record.basis, chapterId: 'GONE' } };
    }
    if (at === 9) return { ...record, basis: { ...record.basis, chapterId: 'GONE' } };
    return record;
  }));
  assert.equal(index.storyRecords[8].subject, 'O1', '无关物件故意同名');
  assert.notEqual(index.storyRecords[8].holdingId, index.storyRecords[4].holdingId, '不同 holdingId');
  assert.notEqual(index.storyRecords[9].promiseId, index.storyRecords[5].promiseId, '不同 promiseId');
  assert.equal(index.storyRecords[8].basis.chapterId, 'GONE');
  assert.equal(index.storyRecords[9].basis.chapterId, 'GONE');

  const result = runFrozen(scopeFor(index, { throughOrder: 3 }), 'D09');
  expectItems(result, [
    { kind: 'holder', at: 4, laterOrders: [3] },
    { kind: 'promise_update', at: 5, laterOrders: [3] },
  ], 'D09');
});

/* ------------------------------------------------------------------ */
/* D10 空命中与不借投影                                                */
/* ------------------------------------------------------------------ */

test('D10 空命中与不借投影：只认 storyRecords，不借 storyState、异支或缺失支线记录', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['S1', 1, 'S'], ['S2', 2, 'S']], [MAIN, SIDE]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D10-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'later', basisQuote: 'Q2' },
  ], h3, next);
  const sideAtTarget = {
    recordId: 'D10-SIDE',
    kind: 'holding',
    branchId: 'S',
    holdingId: 'SIDE-HID',
    subject: 'O9',
    subjectKind: 'item',
    changes: { state: 'side', holder: 'P9' },
    basis: { chapterId: 'H2', revisionId: h2.revisionId, quote: 'Q3' },
  };
  const noBranchAtTarget = {
    recordId: 'D10-NB',
    kind: 'holding',
    holdingId: 'NB-HID',
    subject: 'O8',
    subjectKind: 'item',
    changes: { state: 'nb', holder: 'P8' },
    basis: { chapterId: 'H2', revisionId: h2.revisionId, quote: 'Q4' },
  };
  const index = buildIndex(book, [...records, sideAtTarget, noBranchAtTarget], parsed => ({
    ...parsed,
    storyState: [{ key: 'O1', value: '投影里假装 H2 有状态', basis: { chapterId: 'H2', revisionId: h2.revisionId, quote: 'Q-PROJ' } }],
  }));
  assert.equal(index.storyRecords.length, 4);
  assert.equal(index.storyState.length, 1, '投影里有 H2 条目');
  assert.equal(index.storyRecords[2].branchId, 'S');
  assert.equal(index.storyRecords[3].branchId, undefined);

  const result = runFrozen(scopeFor(index, { throughOrder: 3 }), 'D10');
  expectItems(result, [], 'D10 空命中');
});

/* ------------------------------------------------------------------ */
/* D11 目标记录缺稳定编号                                              */
/* ------------------------------------------------------------------ */

test('D11 目标记录缺稳定编号：缺 holdingId/promiseId 一律 stale，不按同名或旧链补齐', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');

  const nextH = makeNext('D11H-');
  let holdingRecords = [];
  holdingRecords = applyAt(holdingRecords, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, nextH);
  holdingRecords = applyAt(holdingRecords, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target hand', basisQuote: 'Q2' },
  ], h2, nextH);
  holdingRecords = applyAt(holdingRecords, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'later hand', basisQuote: 'Q3' },
  ], h3, nextH);
  assert.equal(holdingRecords[0].holdingId, holdingRecords[2].holdingId, 'H1/H3 同物件稳定号');

  const nextP = makeNext('D11P-');
  let promiseRecords = [];
  promiseRecords = applyAt(promiseRecords, [
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q4' },
  ], h1, nextP);
  const rootPromise = promiseRecords[0];
  promiseRecords = applyAt(promiseRecords, [
    { kind: 'promise', recordId: rootPromise.promiseId, status: 'fulfilled', basisQuote: 'Q5' },
  ], h2, nextP);
  promiseRecords = applyAt(promiseRecords, [
    { kind: 'promise', recordId: rootPromise.promiseId, status: 'broken', basisQuote: 'Q6' },
  ], h3, nextP);
  assert.equal(promiseRecords[0].promiseId, promiseRecords[2].promiseId);

  expectItems(runFrozen(scopeFor(buildIndex(book, holdingRecords), { throughOrder: 3 }), 'D11 holding 基线'), [
    { kind: 'holder', at: 1, laterOrders: [3] },
  ], 'D11 holding 基线');
  expectItems(runFrozen(scopeFor(buildIndex(book, promiseRecords), { throughOrder: 3 }), 'D11 promise 基线'), [
    { kind: 'promise_update', at: 1, laterOrders: [3] },
  ], 'D11 promise 基线');

  for (const [label, after] of [
    ['删除 holdingId', parsed => deleteRecordField(parsed, 1, 'holdingId')],
    ['holdingId 空串', parsed => patchRecord(parsed, 1, { holdingId: '' })],
    ['holdingId 空白串', parsed => patchRecord(parsed, 1, { holdingId: '   ' })],
  ]) {
    const index = buildIndex(book, holdingRecords, after);
    assert.equal(index.storyRecords[1].subject, 'O1', '同名物件仍在');
    assert.equal(index.storyRecords[1].previousRecordId, index.storyRecords[0].recordId, '旧链仍指向有号记录');
    assertFailure(runFrozen(scopeFor(index, { throughOrder: 3 }), `D11 ${label}`), 'stale', `D11 ${label}`);
  }
  for (const [label, after] of [
    ['删除 promiseId', parsed => deleteRecordField(parsed, 1, 'promiseId')],
    ['promiseId 空串', parsed => patchRecord(parsed, 1, { promiseId: '' })],
    ['promiseId 空白串', parsed => patchRecord(parsed, 1, { promiseId: '   ' })],
  ]) {
    const index = buildIndex(book, promiseRecords, after);
    assert.equal(index.storyRecords[1].content, 'deliver O1', '同文承诺仍在');
    assert.equal(index.storyRecords[1].previousRecordId, index.storyRecords[0].recordId, '旧链仍指向有号记录');
    assertFailure(runFrozen(scopeFor(index, { throughOrder: 3 }), `D11 ${label}`), 'stale', `D11 ${label}`);
  }

  // 后续事件缺稳定编号：不能按同名/同文接到目标，只是不列它的章位；目标本身仍成功。
  const laterHoldingMissing = buildIndex(book, holdingRecords, parsed => deleteRecordField(parsed, 2, 'holdingId'));
  expectItems(runFrozen(scopeFor(laterHoldingMissing, { throughOrder: 3 }), 'D11 后续缺 holdingId'), [
    { kind: 'holder', at: 1, laterOrders: [] },
  ], 'D11 后续缺 holdingId');
  const laterPromiseMissing = buildIndex(book, promiseRecords, parsed => deleteRecordField(parsed, 2, 'promiseId'));
  expectItems(runFrozen(scopeFor(laterPromiseMissing, { throughOrder: 3 }), 'D11 后续缺 promiseId'), [
    { kind: 'promise_update', at: 1, laterOrders: [] },
  ], 'D11 后续缺 promiseId');
});

/* ------------------------------------------------------------------ */
/* D12 顺序与去重                                                      */
/* ------------------------------------------------------------------ */

test('D12 顺序与去重：at 为原下标、按表原序，laterOrders 去重升序且不看数组先后', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const h4 = chapterOf(book, 'H4');
  const next = makeNext('D12-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'H3 before target in array', basisQuote: 'Q2' },
  ], h3, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'H2 target one', basisQuote: 'Q3' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P4', state: 'H4 after target', basisQuote: 'Q4' },
  ], h4, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', owner: 'P5', state: 'H2 target two owner only', basisQuote: 'Q5' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', owner: 'P6', state: 'H3 second event', basisQuote: 'Q6' },
  ], h3, next);

  assert.equal(records.length, 6);
  assert.equal(records[1].basis.chapterId, 'H3', '后续事件在数组里早于目标');
  assert.equal(records[2].basis.chapterId, 'H2', '第一个目标');
  assert.equal(records[4].basis.chapterId, 'H2', '第二个目标');
  assert.equal(records[4].changes.holder, undefined);
  assert.equal(records[5].basis.chapterId, 'H3');

  const index = buildIndex(book, records);
  const result = runFrozen(scopeFor(index, { throughOrder: 4 }), 'D12');
  expectItems(result, [
    { kind: 'holder', at: 2, laterOrders: [3, 4] },
    { kind: 'holding_state', at: 4, laterOrders: [3, 4] },
  ], 'D12');
});

/* ------------------------------------------------------------------ */
/* D13 Touch 上限                                                      */
/* ------------------------------------------------------------------ */

test('D13 Touch 上限：128 条成功，129 条 limit', () => {
  const book = createBook([['H1', 1], ['H2', 2]]);
  const h2 = chapterOf(book, 'H2');
  const makeTargets = count => {
    const proposals = Array.from({ length: count }, (_, i) => ({
      kind: 'holding',
      subject: `O${String(i)}`,
      subjectKind: 'item',
      holder: 'P1',
      state: `state ${String(i)}`,
      basisQuote: 'Q',
    }));
    return applyAt([], proposals, h2, makeNext('D13-'));
  };

  const records128 = makeTargets(128);
  const result = runFrozen(scopeFor(buildIndex(book, records128), { throughOrder: 2 }), 'D13 128');
  assertSuccessShape(result, 'D13 128');
  assert.equal(result.items.length, 128);
  for (let i = 0; i < 128; i += 1) {
    assert.deepEqual(result.items[i], { kind: 'holder', at: i, laterOrders: [] }, `D13 第${String(i)}条`);
  }

  const records129 = makeTargets(129);
  assertFailure(runFrozen(scopeFor(buildIndex(book, records129), { throughOrder: 2 }), 'D13 129'), 'limit', 'D13 129');
});

/* ------------------------------------------------------------------ */
/* D14 laterOrders 上限                                                */
/* ------------------------------------------------------------------ */

test('D14 laterOrders 上限：64 个后续章位成功，65 个 limit', () => {
  const specs = Array.from({ length: 67 }, (_, i) => [`H${String(i + 1)}`, i + 1]);
  const book = createBook(specs);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const next = makeNext('D14-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target', basisQuote: 'Q2' },
  ], h2, next);
  for (let order = 3; order <= 67; order += 1) {
    records = applyAt(records, [
      { kind: 'holding', subject: 'O1', holder: `P${String(order)}`, state: `hand ${String(order)}`, basisQuote: `Q${String(order)}` },
    ], chapterOf(book, `H${String(order)}`), next);
  }
  assert.equal(records.length, 67);
  assert.equal(records[1].basis.chapterId, 'H2');
  assert.equal(records[66].basis.chapterId, 'H67');

  const index = buildIndex(book, records);
  const sixtyFour = Array.from({ length: 64 }, (_, i) => i + 3);
  expectItems(runFrozen(scopeFor(index, { throughOrder: 66 }), 'D14 64'), [
    { kind: 'holder', at: 1, laterOrders: sixtyFour },
  ], 'D14 64');
  assertFailure(runFrozen(scopeFor(index, { throughOrder: 67 }), 'D14 65'), 'limit', 'D14 65');
});

/* ------------------------------------------------------------------ */
/* D15 scope 结构非法                                                  */
/* ------------------------------------------------------------------ */

test('D15 scope 结构非法 invalid：形状、控制键、访问器、ID、章序与索引数组', () => {
  const book = createBook([['H1', 1], ['H2', 2]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const next = makeNext('D15-');
  let records = applyAt([], [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target', basisQuote: 'Q2' },
  ], h2, next);
  const baseIndex = buildIndex(book, records);
  const expected = [{ kind: 'holder', at: 1, laterOrders: [] }];
  const valid = () => ({ index: baseIndex, ledger: null, branchId: 'M', chapterId: 'H2', throughOrder: 2 });
  expectItems(collectWorldTouches(valid()), expected, 'D15 基线');

  const bad = (label, value) => assertFailure(collectWorldTouches(value), 'invalid', label);

  bad('null', null);
  bad('undefined', undefined);
  bad('数组', []);
  bad('字符串', 'scope');
  bad('数字', 7);
  bad('布尔', true);
  for (const key of ['index', 'ledger', 'branchId', 'chapterId', 'throughOrder']) {
    const scope = valid();
    delete scope[key];
    bad(`缺 ${key}`, scope);
  }
  for (const ledger of ['ledger', 7, true, undefined, [], ['ledger']]) {
    bad(`ledger=${JSON.stringify(ledger)}`, { ...valid(), ledger });
  }
  bad('多一个键', { ...valid(), extra: 1 });
  bad('symbol 键', { ...valid(), [Symbol('extra')]: 1 });
  {
    const scope = valid();
    Object.defineProperty(scope, 'hidden', { value: 1, enumerable: false });
    bad('不可枚举多余键', scope);
  }
  class ScopeClass {
    constructor() { Object.assign(this, valid()); }
  }
  bad('类实例', new ScopeClass());
  bad('原型不是普通对象', Object.assign(Object.create({ inherited: 1 }), valid()));
  bad('继承字段', Object.create(valid()));

  {
    let called = 0;
    const scope = valid();
    Object.defineProperty(scope, 'index', {
      configurable: true,
      enumerable: true,
      get() { called += 1; throw new Error('INDEX-GETTER'); },
    });
    bad('index 访问器', scope);
    assert.equal(called, 0, '访问器不得被触发');
  }
  {
    let called = 0;
    const scope = valid();
    Object.defineProperty(scope, 'throughOrder', {
      configurable: true,
      enumerable: true,
      get() { called += 1; return 2; },
    });
    bad('throughOrder 访问器', scope);
    assert.equal(called, 0, '访问器不得被触发');
  }

  for (const branchId of ['', ' M', 'M ', 'M\n', 'M\u2028', 'M\u0000', 'M'.repeat(201), 7, null, undefined, ['M']]) {
    bad(`branchId=${JSON.stringify(branchId)}`, { ...valid(), branchId });
  }
  for (const chapterId of ['', ' H2', 'H2 ', 'H2\n', 'H2\u2029', 'H2'.repeat(101), 7, null, undefined, ['H2']]) {
    bad(`chapterId=${JSON.stringify(chapterId)}`, { ...valid(), chapterId });
  }
  for (const throughOrder of [0, -1, 1.5, '2', NaN, Infinity, 2 ** 53, null, undefined]) {
    bad(`throughOrder=${String(throughOrder)}`, { ...valid(), throughOrder });
  }

  const sparseRecords = [];
  sparseRecords.length = baseIndex.storyRecords.length;
  sparseRecords[0] = baseIndex.storyRecords[0];
  const sparseChapters = [];
  sparseChapters.length = baseIndex.chapters.length;
  sparseChapters[0] = baseIndex.chapters[0];
  const sparseBranches = [];
  sparseBranches.length = baseIndex.branches.length + 1;
  sparseBranches[0] = baseIndex.branches[0];
  const missingStoryRecords = { ...baseIndex };
  delete missingStoryRecords.storyRecords;
  const missingChapters = { ...baseIndex };
  delete missingChapters.chapters;
  const missingBranches = { ...baseIndex };
  delete missingBranches.branches;
  for (const [label, index] of [
    ['index=null', null],
    ['index=数组', []],
    ['index=字符串', 'index'],
    ['index=空对象', {}],
    ['index 缺 storyRecords', missingStoryRecords],
    ['index 缺 chapters', missingChapters],
    ['index 缺 branches', missingBranches],
    ['index.storyRecords=对象', { ...baseIndex, storyRecords: {} }],
    ['index.chapters=null', { ...baseIndex, chapters: null }],
    ['index.branches=null', { ...baseIndex, branches: null }],
    ['storyRecords 稀疏', { ...baseIndex, storyRecords: sparseRecords }],
    ['chapters 稀疏', { ...baseIndex, chapters: sparseChapters }],
    ['branches 稀疏', { ...baseIndex, branches: sparseBranches }],
  ]) {
    bad(label, { ...valid(), index });
  }

  // 普通对象经冻结、或空原型对象，都仍是合法 scope。
  expectItems(collectWorldTouches(Object.freeze(valid())), expected, 'D15 冻结 scope');
  const nullProto = Object.assign(Object.create(null), valid());
  expectItems(collectWorldTouches(nullProto), expected, 'D15 空原型 scope');
});

/* ------------------------------------------------------------------ */
/* D16 记录与索引结构非法                                              */
/* ------------------------------------------------------------------ */

test('D16 记录与索引结构非法 invalid：坏 kind、坏字段、坏 ID、坏章节/支线与稀疏数组', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D16-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q2' },
  ], h1, next);
  const root = records[1];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target', basisQuote: 'Q3' },
    { kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'Q4' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'later', basisQuote: 'Q5' },
    { kind: 'promise', recordId: root.promiseId, status: 'broken', basisQuote: 'Q6' },
  ], h3, next);

  const baseIndex = buildIndex(book, records);
  expectItems(collectWorldTouches(scopeFor(baseIndex, { throughOrder: 3 })), [
    { kind: 'holder', at: 2, laterOrders: [3] },
    { kind: 'promise_update', at: 3, laterOrders: [3] },
  ], 'D16 基线');

  const replaceChapters = mapper => ({ ...baseIndex, chapters: baseIndex.chapters.map(mapper) });
  const replaceBranches = mapper => ({ ...baseIndex, branches: baseIndex.branches.map(mapper) });
  const sparseBranches = [];
  sparseBranches.length = baseIndex.branches.length;
  const sparseChapters = [];
  sparseChapters.length = baseIndex.chapters.length;
  const cases = [
    ['记录为 null', () => mapRecords(baseIndex, (record, at) => (at === 2 ? null : record))],
    ['记录为数字', () => mapRecords(baseIndex, (record, at) => (at === 2 ? 7 : record))],
    ['记录为数组', () => mapRecords(baseIndex, (record, at) => (at === 2 ? [] : record))],
    ['record branchId 非字符串', () => patchRecord(baseIndex, 0, { branchId: 5 })],
    ['record branchId 空串', () => patchRecord(baseIndex, 0, { branchId: '' })],
    ['record branchId 首空白', () => patchRecord(baseIndex, 0, { branchId: ' M' })],
    ['record branchId 过长', () => patchRecord(baseIndex, 0, { branchId: 'M'.repeat(201) })],
    ['record kind 非法', () => patchRecord(baseIndex, 0, { kind: 'note' })],
    ['目标 holding changes 缺失', () => patchRecord(baseIndex, 2, { changes: undefined })],
    ['目标 holding changes=null', () => patchRecord(baseIndex, 2, { changes: null })],
    ['目标 holding changes=数组', () => patchRecord(baseIndex, 2, { changes: [] })],
    ['目标 holding holder 非字符串', () => patchChanges(baseIndex, 2, { holder: 5 })],
    ['目标 holding holder=null', () => patchChanges(baseIndex, 2, { holder: null })],
    ['目标 holding holder 过长', () => patchChanges(baseIndex, 2, { holder: 'P'.repeat(81) })],
    ['目标 holding holder 首空白', () => patchChanges(baseIndex, 2, { holder: ' P2' })],
    ['目标 holding holdingId 过长', () => patchRecord(baseIndex, 2, { holdingId: 'X'.repeat(201) })],
    ['目标 holding holdingId 首空白', () => patchRecord(baseIndex, 2, { holdingId: ' O1' })],
    ['目标 holding holdingId 数字', () => patchRecord(baseIndex, 2, { holdingId: 5 })],
    ['目标 promise promisor 缺失', () => deleteRecordField(baseIndex, 3, 'promisor')],
    ['目标 promise promisor 过长', () => patchRecord(baseIndex, 3, { promisor: 'P'.repeat(81) })],
    ['目标 promise promisor 首空白', () => patchRecord(baseIndex, 3, { promisor: ' P1' })],
    ['目标 promise promisee 缺失', () => deleteRecordField(baseIndex, 3, 'promisee')],
    ['目标 promise promiseKind 非法', () => patchRecord(baseIndex, 3, { promiseKind: 'other' })],
    ['目标 promise previousRecordId 空串', () => patchRecord(baseIndex, 3, { previousRecordId: '' })],
    ['目标 promise previousRecordId 首空白', () => patchRecord(baseIndex, 3, { previousRecordId: ' X' })],
    ['目标 promise previousRecordId 数字', () => patchRecord(baseIndex, 3, { previousRecordId: 5 })],
    ['目标 promise promiseId 过长', () => patchRecord(baseIndex, 3, { promiseId: 'X'.repeat(201) })],
    ['目标 promise promiseId 首空白', () => patchRecord(baseIndex, 3, { promiseId: ' P1' })],
    ['目标 promise promiseId 数字', () => patchRecord(baseIndex, 3, { promiseId: 5 })],
    ['后续 holdingId 空串', () => patchRecord(baseIndex, 4, { holdingId: '' })],
    ['后续 holdingId 首空白', () => patchRecord(baseIndex, 4, { holdingId: ' X' })],
    ['后续 promiseId 空串', () => patchRecord(baseIndex, 5, { promiseId: '' })],
    ['后续 branchId 非字符串', () => patchRecord(baseIndex, 4, { branchId: 5 })],
    ['章节 order=0', () => replaceChapters((chapter, at) => (at === 0 ? { ...chapter, order: 0 } : chapter))],
    ['章节 order=字符串', () => replaceChapters((chapter, at) => (at === 0 ? { ...chapter, order: '3' } : chapter))],
    ['章节 id 空串', () => replaceChapters((chapter, at) => (at === 0 ? { ...chapter, id: '' } : chapter))],
    ['章节 branchId 非字符串', () => replaceChapters((chapter, at) => (at === 0 ? { ...chapter, branchId: 5 } : chapter))],
    ['章节条目 null', () => ({ ...baseIndex, chapters: [null, ...baseIndex.chapters.slice(1)] })],
    ['章节数组稀疏', () => ({ ...baseIndex, chapters: sparseChapters })],
    ['支线 id 非字符串', () => replaceBranches((branch, at) => (at === 0 ? { ...branch, id: 5 } : branch))],
    ['支线条目 null', () => ({ ...baseIndex, branches: [null] })],
    ['支线数组稀疏', () => ({ ...baseIndex, branches: sparseBranches })],
  ];
  for (const [label, make] of cases) {
    assertFailure(collectWorldTouches(scopeFor(make(), { throughOrder: 3 })), 'invalid', label);
  }
});

/* ------------------------------------------------------------------ */
/* D17 异支同号与缺支线                                                */
/* ------------------------------------------------------------------ */

test('D17 异支同号与缺支线：别支同号、同文、坏依据与缺 branchId 记录都不借', () => {
  const book = createBook([
    ['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4],
    ['S1', 1, 'S'], ['S2', 2, 'S'], ['S4', 4, 'S'],
  ], [MAIN, SIDE]);
  const nextMain = makeNext('M17-');
  let mainRecords = [];
  mainRecords = applyAt(mainRecords, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'main root', basisQuote: 'QM1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'QM2' },
  ], chapterOf(book, 'H1'), nextMain);
  const mainPromise = mainRecords[1];
  mainRecords = applyAt(mainRecords, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'main target', basisQuote: 'QM3' },
    { kind: 'promise', recordId: mainPromise.promiseId, status: 'fulfilled', basisQuote: 'QM4' },
  ], chapterOf(book, 'H2'), nextMain);
  mainRecords = applyAt(mainRecords, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'main later', basisQuote: 'QM5' },
    { kind: 'promise', recordId: mainPromise.promiseId, status: 'broken', basisQuote: 'QM6' },
  ], chapterOf(book, 'H3'), nextMain);
  const mainHoldingId = mainRecords[0].holdingId;
  const mainPromiseId = mainRecords[1].promiseId;

  const nextSide = makeNext('S17-');
  let sideRecords = [];
  sideRecords = applyAt(sideRecords, [
    { kind: 'holding', subject: 'O9', subjectKind: 'item', holder: 'P7', state: 'side root', basisQuote: 'QS1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P7', promisee: 'P8', content: 'side task', basisQuote: 'QS2' },
  ], chapterOf(book, 'S1'), nextSide);
  const sidePromise = sideRecords[1];
  sideRecords = applyAt(sideRecords, [
    { kind: 'holding', subject: 'O9', holder: 'P8', state: 'side target', basisQuote: 'QS3' },
    { kind: 'promise', recordId: sidePromise.promiseId, status: 'fulfilled', basisQuote: 'QS4' },
  ], chapterOf(book, 'S2'), nextSide);
  sideRecords = applyAt(sideRecords, [
    { kind: 'holding', subject: 'O9', holder: 'P9', state: 'side later', basisQuote: 'QS5' },
    { kind: 'promise', recordId: sidePromise.promiseId, status: 'broken', basisQuote: 'QS6' },
  ], chapterOf(book, 'S4'), nextSide);
  const patchedSide = sideRecords.map(record => (record.kind === 'holding'
    ? { ...record, holdingId: mainHoldingId }
    : { ...record, promiseId: mainPromiseId }));

  const sideAtTarget = {
    recordId: 'S17-AT-H2',
    kind: 'holding',
    branchId: 'S',
    holdingId: mainHoldingId,
    subject: 'O9',
    subjectKind: 'item',
    changes: { state: 'side at H2', holder: 'P7' },
    basis: { chapterId: 'H2', revisionId: chapterOf(book, 'H2').revisionId, quote: 'QS7' },
  };
  const noBranchHolding = {
    recordId: 'NB17-H',
    kind: 'holding',
    holdingId: mainHoldingId,
    subject: 'O-NB',
    subjectKind: 'item',
    changes: { state: 'nb', holder: 'P1' },
    basis: { chapterId: 'GONE', revisionId: chapterOf(book, 'H3').revisionId, quote: 'QNB1' },
  };
  const noBranchPromise = {
    recordId: 'NB17-P',
    kind: 'promise',
    promiseId: mainPromiseId,
    promiseKind: 'promise',
    promisor: 'P1',
    promisee: 'P2',
    content: 'nb task',
    status: 'open',
    basis: { chapterId: 'GONE', revisionId: chapterOf(book, 'H3').revisionId, quote: 'QNB2' },
  };
  const allRecords = [...mainRecords, ...patchedSide, sideAtTarget, noBranchHolding, noBranchPromise];
  const index = buildIndex(book, allRecords, parsed => mapRecords(parsed, (record, at) => (
    at === 10 || at === 11 ? { ...record, basis: { ...record.basis, chapterId: 'GONE' } } : record
  )));

  assert.equal(index.storyRecords.length, 15);
  assert.equal(index.storyRecords[6].branchId, 'S');
  assert.equal(index.storyRecords[6].holdingId, mainHoldingId, '别支同 holdingId');
  assert.equal(index.storyRecords[7].promiseId, mainPromiseId, '别支同 promiseId');
  assert.equal(index.storyRecords[7].promisor, 'P7', '别支同号但 promisor 不同');
  assert.equal(index.storyRecords[8].basis.chapterId, 'S2');
  assert.equal(index.storyRecords[10].basis.chapterId, 'GONE', '别支依据坏不参与');
  assert.equal(index.storyRecords[11].basis.chapterId, 'GONE', '别支依据坏不参与');
  assert.equal(index.storyRecords[12].branchId, 'S');
  assert.equal(index.storyRecords[12].basis.chapterId, 'H2', '别支记录指向目标章');
  assert.equal(index.storyRecords[12].holdingId, mainHoldingId);
  assert.equal(index.storyRecords[13].branchId, undefined, '缺支线记录');
  assert.equal(index.storyRecords[13].holdingId, mainHoldingId);
  assert.equal(index.storyRecords[14].branchId, undefined, '缺支线记录');
  assert.equal(index.storyRecords[14].promiseId, mainPromiseId);

  const result = runFrozen(scopeFor(index, { throughOrder: 4 }), 'D17');
  expectItems(result, [
    { kind: 'holder', at: 2, laterOrders: [3] },
    { kind: 'promise_update', at: 3, laterOrders: [3] },
  ], 'D17');
});

/* ------------------------------------------------------------------ */
/* D18 输入只读与结果不共享可变数组                                    */
/* ------------------------------------------------------------------ */

test('D18 输入只读与结果不共享可变数组：两次调用互不影响，同身份两项也各有数组', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D18-');
  let records = applyAt([], [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target one', basisQuote: 'Q2' },
    { kind: 'holding', subject: 'O1', owner: 'P3', state: 'target two', basisQuote: 'Q3' },
  ], h2, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P4', state: 'later', basisQuote: 'Q4' },
  ], h3, next);

  const expected = [
    { kind: 'holder', at: 1, laterOrders: [3] },
    { kind: 'holding_state', at: 2, laterOrders: [3] },
  ];
  const index = buildIndex(book, records);
  const scope = scopeFor(index, { throughOrder: 3 });
  const first = runFrozen(scope, 'D18 第一次');
  expectItems(first, expected, 'D18 第一次');
  assert.equal(first.items.length, 2);
  assert.notEqual(first.items[0], first.items[1], '两项目标对象不共用');
  assert.notEqual(first.items[0].laterOrders, first.items[1].laterOrders, '同身份的 laterOrders 数组也不共用');

  first.items[0].laterOrders.push(99);
  first.items[1].laterOrders.push(77);
  first.items[0].kind = 'promise_start';
  first.items[0].at = 999;
  first.items.push({ kind: 'holder', at: 0, laterOrders: [] });

  const second = runFrozen(scope, 'D18 第二次');
  expectItems(second, expected, 'D18 第二次');
  assert.equal(second.items.length, 2);
  assert.deepEqual(second.items[0].laterOrders, [3]);
  assert.deepEqual(second.items[1].laterOrders, [3]);
  assert.notEqual(first.items[0].laterOrders, second.items[0].laterOrders, '多次调用不共享数组');
});

/* ------------------------------------------------------------------ */
/* D19 只认 storyRecords、不读其它表与台账、导出唯一、不泄露            */
/* ------------------------------------------------------------------ */

test('D19 只认 storyRecords：不读 storyState/所知/关系/台账，导出唯一且不泄露', () => {
  const book = createBook([['H1', 1], ['H2', 2]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const next = makeNext('D19-');
  let records = applyAt([], [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target', basisQuote: 'Q2' },
  ], h2, next);

  const index = buildIndex(book, records);
  const beforeRecords = JSON.stringify(index.storyRecords);
  let storyStateReads = 0;
  let knowledgeReads = 0;
  let relationReads = 0;
  let ledgerReads = 0;
  Object.defineProperty(index, 'storyState', {
    configurable: true,
    enumerable: true,
    get() { storyStateReads += 1; throw new Error('STORYSTATE-CANARY'); },
  });
  Object.defineProperty(index, 'knowledgeRecords', {
    configurable: true,
    enumerable: true,
    get() { knowledgeReads += 1; throw new Error('KNOWLEDGE-CANARY'); },
  });
  Object.defineProperty(index, 'relationshipRecords', {
    configurable: true,
    enumerable: true,
    get() { relationReads += 1; throw new Error('RELATION-CANARY'); },
  });
  const ledger = new Proxy({}, {
    get() { ledgerReads += 1; throw new Error('LEDGER-CANARY'); },
    ownKeys() { ledgerReads += 1; throw new Error('LEDGER-CANARY'); },
    getOwnPropertyDescriptor() { ledgerReads += 1; throw new Error('LEDGER-CANARY'); },
  });
  const scope = { index, ledger, branchId: 'M', chapterId: 'H2', throughOrder: 2 };
  const result = collectWorldTouches(scope);
  expectItems(result, [{ kind: 'holder', at: 1, laterOrders: [] }], 'D19');
  assert.equal(storyStateReads, 0, '不得读 storyState 投影');
  assert.equal(knowledgeReads, 0, '不得读人物所知');
  assert.equal(relationReads, 0, '不得读关系记录');
  assert.equal(ledgerReads, 0, 'D 线不得读台账');
  assert.equal(JSON.stringify(index.storyRecords), beforeRecords, '不得改 storyRecords');
  assert.deepEqual(Object.keys(worldModule).sort(), ['collectWorldTouches'], '只允许一个运行时导出');
  assert.equal(typeof worldModule.collectWorldTouches, 'function');
  assertNoTokens(result, ['P1', 'P2', 'O1', 'Q1', 'Q2', 'sha256', 'main/', 'H1', 'H2', 'recordId', 'holdingId', 'storyState', 'ledger'], 'D19');
});

/* ------------------------------------------------------------------ */
/* D20 旧修订仍保留                                                    */
/* ------------------------------------------------------------------ */

test('D20 旧修订仍保留：目标与后续依据 revisionId 过期也不由 D 线滤掉', () => {
  const book = createBook([['H1', 1], ['H2', 2], ['H3', 3]]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const h3 = chapterOf(book, 'H3');
  const next = makeNext('D20-');
  let records = [];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
    { kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2', content: 'deliver O1', basisQuote: 'Q2' },
  ], h1, next);
  const root = records[1];
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target', basisQuote: 'Q3' },
    { kind: 'promise', recordId: root.promiseId, status: 'fulfilled', basisQuote: 'Q4' },
  ], h2, next, { revisionId: OLD_REV });
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P3', state: 'later', basisQuote: 'Q5' },
    { kind: 'promise', recordId: root.promiseId, status: 'broken', basisQuote: 'Q6' },
  ], h3, next, { revisionId: OLD_REV });

  assert.equal(records.length, 6);
  assert.equal(records[2].basis.chapterId, 'H2');
  assert.equal(records[2].basis.revisionId, OLD_REV, '目标 holding 依据是过期修订');
  assert.notEqual(records[2].basis.revisionId, h2.revisionId);
  assert.equal(records[3].basis.revisionId, OLD_REV, '目标 promise 依据是过期修订');
  assert.equal(records[4].basis.revisionId, OLD_REV);
  assert.equal(records[5].basis.revisionId, OLD_REV);

  const index = buildIndex(book, records);
  const result = runFrozen(scopeFor(index, { throughOrder: 3 }), 'D20');
  expectItems(result, [
    { kind: 'holder', at: 2, laterOrders: [3] },
    { kind: 'promise_update', at: 3, laterOrders: [3] },
  ], 'D20');
});

/* ------------------------------------------------------------------ */
/* D21 范围 scope                                                      */
/* ------------------------------------------------------------------ */

test('D21 范围 scope：支线不存在、目标缺失/不唯一/别支、截止缺失或早于目标', () => {
  const book = createBook([
    ['H1', 1], ['H2', 2], ['H3', 3], ['H4', 4],
    ['S1', 1, 'S'], ['S2', 2, 'S'], ['S3', 3, 'S'], ['S9', 9, 'S'],
  ], [MAIN, SIDE]);
  const h1 = chapterOf(book, 'H1');
  const h2 = chapterOf(book, 'H2');
  const next = makeNext('D21-');
  let records = applyAt([], [
    { kind: 'holding', subject: 'O1', subjectKind: 'item', holder: 'P1', state: 'root', basisQuote: 'Q1' },
  ], h1, next);
  records = applyAt(records, [
    { kind: 'holding', subject: 'O1', holder: 'P2', state: 'target', basisQuote: 'Q2' },
  ], h2, next);

  const index = buildIndex(book, records);
  const expected = [{ kind: 'holder', at: 1, laterOrders: [] }];
  expectItems(runFrozen(scopeFor(index, { throughOrder: 2 }), 'D21 基线'), expected, 'D21 基线');
  assert.equal(index.chapters.some(chapter => chapter.branchId === 'M' && chapter.order === 9), false, '本支没有章序 9');

  const scopeFailures = [
    ['支线不存在', { branchId: 'NOPE', chapterId: 'H2', throughOrder: 2 }],
    ['目标章不存在', { branchId: 'M', chapterId: 'H9', throughOrder: 2 }],
    ['目标章属于别支', { branchId: 'M', chapterId: 'S2', throughOrder: 2 }],
    ['目标章在别支而指定本支', { branchId: 'S', chapterId: 'H2', throughOrder: 2 }],
    ['截止章序只在别支', { branchId: 'M', chapterId: 'H2', throughOrder: 9 }],
    ['截止章序不存在', { branchId: 'M', chapterId: 'H2', throughOrder: 5 }],
    ['截止章序早于目标', { branchId: 'M', chapterId: 'H2', throughOrder: 1 }],
  ];
  for (const [label, options] of scopeFailures) {
    assertFailure(runFrozen(scopeFor(index, options), `D21 ${label}`), 'scope', `D21 ${label}`);
  }

  // 目标章 id 重号（同支两条）：目标不唯一 → scope。
  const duplicateTarget = buildIndex(book, records, parsed => {
    const target = parsed.chapters.find(chapter => chapter.id === 'H2');
    assert.ok(target, '合成目标章应在索引里');
    return { ...parsed, chapters: [...parsed.chapters, { ...target, order: 4 }] };
  });
  assertFailure(runFrozen(scopeFor(duplicateTarget, { throughOrder: 2 }), 'D21 目标不唯一'), 'scope', 'D21 目标不唯一');

  // 支线表里没有本支（章节仍声称属于它）→ 支线不存在 scope。
  const missingBranch = buildIndex(book, records, parsed => ({
    ...parsed,
    branches: parsed.branches.filter(branch => branch.id !== 'M'),
  }));
  assertFailure(runFrozen(scopeFor(missingBranch, { throughOrder: 2 }), 'D21 支线表缺 M'), 'scope', 'D21 支线表缺 M');

  // 截止章恰为目标章本身：合法；目标后的章位不计。
  expectItems(runFrozen(scopeFor(index, { throughOrder: 2 }), 'D21 截止=目标'), expected, 'D21 截止=目标');
});
