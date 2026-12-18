/**
 * 并行 11｜R 单向关系预检：collectRelationTouches 的独立测试。
 *
 * 只从 ../dist/domain/revision-relations.js 调真实实现；关系记录全部由真实
 * ../dist/domain/relationships.js 的 applyRelationshipChanges 生成，索引用真实
 * ../dist/domain/project.js 的 parseProjectIndex 解析。章节、正文、人名、原因与
 * 引文均为本文件自造的合成材料，不读取任务附件、真实作品、会话、日志或其它组文件。
 *
 * 覆盖：双向两条、后来才知、knownByTarget 三值、直接与间接冲突、继承原因不重复、
 * 异支同号与异支目标依据、缺支线、截止边界与截止后改变、目标章/目标前/目标后身份
 * 冲突、无初次记录时的基准与不追 previousRecordId 图、旧修订仍保留、间接候选的
 * 悬空/别支依据、直接命中的悬空后续、无关关系缺章、早于目标章初次记录、空命中、
 * 真实章序与乱序注册、128/129 项上限、64/65 后续上限、不泄露私下原因与不读无关表、
 * 输入只读与结果数组独立、范围错误、结构非法、人物名与编号边界、仅运行时导出。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as relationsModule from '../dist/domain/revision-relations.js';
import { collectRelationTouches } from '../dist/domain/revision-relations.js';
import { applyRelationshipChanges } from '../dist/domain/relationships.js';
import { parseProjectIndex } from '../dist/domain/project.js';

const TOUCH_KINDS = ['attitude', 'awareness_update', 'cause_link'];
const OLD_REVISION = `sha256:${'0'.repeat(64)}`;
const BRANCHES = [
  { id: 'main', title: '主线', dir: 'main' },
  { id: 'side', title: '副线', dir: 'side' },
];

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const bodyRevision = id => sha(`合成正文:${id}`);

/* ------------------------------------------------------------------ */
/* 合成夹具与通用断言                                                  */
/* ------------------------------------------------------------------ */

function chapterRow(id, order, branchId = 'main') {
  return {
    id,
    branchId,
    order,
    title: `第${order}章`,
    file: `${branchId}/${id}.md`,
    revisionId: bodyRevision(id),
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00.000Z',
  };
}

function defaultChapterRows() {
  return [
    chapterRow('h1', 1),
    chapterRow('h2', 2),
    chapterRow('h3', 3),
    chapterRow('h4', 4),
    chapterRow('h5', 5),
    chapterRow('h6', 6),
    chapterRow('h7', 7),
    chapterRow('s1', 1, 'side'),
    chapterRow('s2', 2, 'side'),
    chapterRow('s3', 3, 'side'),
    chapterRow('s4', 4, 'side'),
  ];
}

/** 用真实 parseProjectIndex 解析合成索引；关系记录先由真实 applyRelationshipChanges 生成。 */
function makeIndex(records = [], options = {}) {
  const chapters = options.chapters ?? defaultChapterRows();
  const branches = options.branches ?? BRANCHES;
  const parsed = parseProjectIndex({
    version: 4,
    projectId: options.projectId ?? 'P11R',
    title: '并行11 R 线合成作品',
    branches,
    chapters,
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: records,
  });
  assert.equal(parsed.ok, true, `夹具索引必须通过 parseProjectIndex：${parsed.ok ? '' : parsed.errors.join('；')}`);
  return parsed.index;
}

function scopeOf(index, overrides = {}) {
  return {
    index,
    ledger: null,
    branchId: 'main',
    chapterId: 'h2',
    throughOrder: 4,
    ...overrides,
  };
}

function makeIdGen(prefix = 'rel') {
  let next = 0;
  return () => `${prefix}${++next}`;
}

function newRelation(overrides = {}) {
  return {
    holder: '甲',
    target: '乙',
    aspect: 'trust',
    change: '开始信任',
    cause: '合成原因',
    knownByTarget: 'unknown',
    basisQuote: '合成依据',
    ...overrides,
  };
}

function appendRelation(relationshipId, overrides = {}) {
  return {
    relationshipId,
    basisQuote: '后续依据',
    ...overrides,
  };
}

/** 真实 applyRelationshipChanges 追加一条正式记录；失败立即报出，不静默。 */
function applyRelation(records, proposal, chapterId, options = {}) {
  const { branchId = 'main', nextId, revisionId } = options;
  assert.equal(typeof nextId, 'function', '夹具必须共享 nextId，避免记录号冲突');
  const result = applyRelationshipChanges(records, [proposal], {
    chapterId,
    revisionId: revisionId ?? bodyRevision(chapterId),
    quote: proposal.basisQuote,
  }, branchId, nextId);
  assert.equal(result.ok, true, `applyRelationshipChanges 应成功：${result.ok ? '' : `${result.code} ${result.message}`}`);
  return result;
}

function sparseArray(length = 1) {
  const list = [];
  list.length = length;
  return list;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

function assertSuccess(result, label = '') {
  assert.deepEqual(Object.keys(result).sort(), ['items', 'ok'], `${label}：成功结果只能有 ok/items`);
  assert.equal(result.ok, true, `${label}：ok 须为 true`);
  assert.ok(Array.isArray(result.items), `${label}：items 须为数组`);
  assert.ok(result.items.length <= 128, `${label}：items 不得超过 128`);
  let previousAt = -1;
  for (const item of result.items) {
    assert.deepEqual(Object.keys(item).sort(), ['at', 'kind', 'laterOrders'], `${label}：item 只能有 kind/at/laterOrders`);
    assert.ok(TOUCH_KINDS.includes(item.kind), `${label}：kind 非法`);
    assert.ok(Number.isSafeInteger(item.at) && item.at >= 0, `${label}：at 须为原表下标`);
    assert.ok(item.at > previousAt, `${label}：items 须按原下标升序且不重复`);
    previousAt = item.at;
    assert.ok(Array.isArray(item.laterOrders), `${label}：laterOrders 须为数组`);
    assert.ok(item.laterOrders.length <= 64, `${label}：laterOrders 不得超过 64`);
    let previousOrder = 0;
    for (const order of item.laterOrders) {
      assert.ok(Number.isSafeInteger(order) && order > 0, `${label}：laterOrders 须为正整数`);
      assert.ok(order > previousOrder, `${label}：laterOrders 须去重升序`);
      previousOrder = order;
    }
  }
  return result;
}

function assertFailure(result, code, label = '') {
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}：失败结果只能有 ok/code`);
  assert.deepEqual(result, { ok: false, code }, `${label}：失败码不符`);
}

/* ------------------------------------------------------------------ */
/* 正例：直接命中、双向与获知阶段                                      */
/* ------------------------------------------------------------------ */

test('双向两条关系各记各的方向与后续章位，不互认，旧修订的目标依据仍保留', () => {
  const nextId = makeIdGen('rel');
  const r1 = applyRelation([], newRelation({
    holder: '甲',
    target: '乙',
    aspect: 'trust',
    change: '甲开始信任乙',
    cause: '甲见乙守诺',
    knownByTarget: 'no',
    basisQuote: '甲开始信任乙',
  }), 'h2', { nextId, revisionId: OLD_REVISION });
  const r1Id = r1.records[0].relationshipId;
  // 反向另记一条：乙对甲的怨，不因为甲→乙已有记录就被代为登记。
  const r2 = applyRelation(r1.records, newRelation({
    holder: '乙',
    target: '甲',
    aspect: 'resentment',
    change: '乙开始怨甲',
    cause: '乙记恨旧事',
    knownByTarget: 'unknown',
    basisQuote: '乙开始怨甲',
  }), 'h2', { nextId });
  const r2Id = r2.records[1].relationshipId;
  // 甲→乙后来才知道；目标章仍是 h2，h4 只进 laterOrders。
  const r1Append = applyRelation(r2.records, appendRelation(r1Id, {
    knownByTarget: 'yes',
    targetKnown: '乙得知甲信任自己',
    targetPerception: '信任',
    basisQuote: '甲对乙说信任',
  }), 'h4', { nextId });
  const r2Append = applyRelation(r1Append.records, appendRelation(r2Id, {
    knownByTarget: 'no',
    basisQuote: '乙仍未说破',
  }), 'h3', { nextId });

  const index = makeIndex(r2Append.records);
  assert.equal(index.chapters.find(chapter => chapter.id === 'h2').revisionId === OLD_REVISION, false, '目标章真实修订与依据旧修订不同');

  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [
    { kind: 'attitude', at: 0, laterOrders: [4] },
    { kind: 'attitude', at: 1, laterOrders: [3] },
  ]);
});

test('后来才知：attitude 与 awareness_update 按 previousRecordId 区分', () => {
  const nextId = makeIdGen('t');
  const first = applyRelation([], newRelation({ knownByTarget: 'no', basisQuote: '起初无人知' }), 'h2', { nextId });
  const relationshipId = first.records[0].relationshipId;
  const second = applyRelation(first.records, appendRelation(relationshipId, {
    knownByTarget: 'yes',
    targetKnown: '目标后来知道了',
    targetPerception: '知道了',
    basisQuote: '后来目标知道了',
  }), 'h4', { nextId });
  const index = makeIndex(second.records);

  const atTarget = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(atTarget);
  assert.deepEqual(atTarget.items, [{ kind: 'attitude', at: 0, laterOrders: [4] }]);

  const atLater = collectRelationTouches(scopeOf(index, { chapterId: 'h4', throughOrder: 4 }));
  assertSuccess(atLater);
  assert.deepEqual(atLater.items, [{ kind: 'awareness_update', at: 1, laterOrders: [] }]);
});

test('knownByTarget 为 yes/no/unknown 都照收，不推断目标知道原因', () => {
  const nextId = makeIdGen('k');
  const yes = applyRelation([], newRelation({
    knownByTarget: 'yes',
    targetKnown: '秘密知情片段',
    targetPerception: '知情',
    basisQuote: '甲对乙说知情',
  }), 'h2', { nextId });
  const no = applyRelation(yes.records, newRelation({
    holder: '丙',
    target: '丁',
    aspect: 'respect',
    change: '丙敬重丁',
    cause: '丙见丁担责',
    knownByTarget: 'no',
    basisQuote: '丙不提敬重',
  }), 'h2', { nextId });
  const unknown = applyRelation(no.records, newRelation({
    holder: '戊',
    target: '己',
    aspect: 'fear',
    change: '戊畏惧己',
    cause: '戊见己发怒',
    knownByTarget: 'unknown',
    basisQuote: '戊暗自畏惧',
  }), 'h2', { nextId });
  const index = makeIndex(unknown.records);

  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(result);
  assert.deepEqual(result.items.map(item => item.kind), ['attitude', 'attitude', 'attitude']);
  assert.deepEqual(result.items.map(item => item.at), [0, 1, 2]);
  assert.deepEqual(result.items.map(item => [...item.laterOrders]), [[], [], []]);
});

test('有目标章直接事件时完全省略该关系的间接 cause_link', () => {
  const nextId = makeIdGen('d');
  // 初次记录在 h4、原因指向目标章 h2：若没有直接事件，本会构成间接候选。
  const root = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: '后章原因' }), 'h4', { nextId });
  const relationshipId = root.records[0].relationshipId;
  const appended = applyRelation(root.records, appendRelation(relationshipId, {
    knownByTarget: 'no',
    basisQuote: '目标章再提',
  }), 'h2', { nextId });
  const index = makeIndex(appended.records);

  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [{ kind: 'awareness_update', at: 1, laterOrders: [4] }]);
});

test('反方向的直接事件不替另一条关系命中，也不压掉它自己的间接原因链接', () => {
  const nextId = makeIdGen('v');
  // 甲→乙在目标章 h2 有直接态度。
  const direct = applyRelation([], newRelation({
    holder: '甲',
    target: '乙',
    aspect: 'trust',
    change: '甲信任乙',
    cause: '甲见乙守诺',
    basisQuote: '甲信任乙',
  }), 'h2', { nextId });
  // 乙→甲是另一条关系：初次原因章指向 h2，依据在 h3，没有目标章直接事件。
  const reverse = applyRelation(direct.records, newRelation({
    holder: '乙',
    target: '甲',
    aspect: 'resentment',
    change: '乙怨甲',
    cause: '乙记恨旧事',
    causeChapterId: 'h2',
    basisQuote: '乙怨甲',
  }), 'h3', { nextId });
  // 给反向关系加一条后续，确认它自己的后续章位照常列出。
  const reverseId = reverse.records[1].relationshipId;
  const reverseAppend = applyRelation(reverse.records, appendRelation(reverseId, { basisQuote: '乙仍怨甲' }), 'h4', { nextId });

  const index = makeIndex(reverseAppend.records);
  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [
    { kind: 'attitude', at: 0, laterOrders: [] },
    { kind: 'cause_link', at: 1, laterOrders: [3, 4] },
  ]);
});

/* ------------------------------------------------------------------ */
/* 间接 cause_link                                                      */
/* ------------------------------------------------------------------ */

test('间接 cause_link：只在初次记录位置发一项，laterOrders 含初次依据章自身与其他后续章位', () => {
  const nextId = makeIdGen('i');
  const root = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: '原因在目标章' }), 'h4', { nextId });
  const relationshipId = root.records[0].relationshipId;
  const firstAppend = applyRelation(root.records, appendRelation(relationshipId, { basisQuote: '后续一' }), 'h5', { nextId });
  const secondAppend = applyRelation(firstAppend.records, appendRelation(relationshipId, { basisQuote: '后续二' }), 'h6', { nextId });

  // 真实 apply 会把 causeChapterId 继承给追加记录；本线只在初次位置发一次。
  assert.equal(secondAppend.records[1].causeChapterId, 'h2', '追加记录应继承原因章');
  assert.equal(secondAppend.records[2].causeChapterId, 'h2', '追加记录应继承原因章');

  const index = makeIndex(secondAppend.records);
  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 5 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [{ kind: 'cause_link', at: 0, laterOrders: [4, 5] }]);
});

test('符合间接候选但初次依据章不明或属别支：整线 stale', () => {
  const missing = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: '悬空原因' }), 'ghost', { nextId: makeIdGen('a') });
  assertFailure(collectRelationTouches(scopeOf(makeIndex(missing.records), { throughOrder: 4 })), 'stale', '初次依据章缺失');

  const foreign = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: '别支原因' }), 's3', { nextId: makeIdGen('b') });
  assertFailure(collectRelationTouches(scopeOf(makeIndex(foreign.records), { throughOrder: 4 })), 'stale', '初次依据章属别支');

  const nextId = makeIdGen('c');
  const candidate = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: '候选' }), 'h4', { nextId });
  const relationshipId = candidate.records[0].relationshipId;
  const dangling = applyRelation(candidate.records, appendRelation(relationshipId, { basisQuote: '候选后续悬空' }), 'ghost', { nextId });
  assertFailure(collectRelationTouches(scopeOf(makeIndex(dangling.records), { throughOrder: 4 })), 'stale', '候选的后续依据章缺失');
});

test('直接命中时后续依据章缺失或指向别支整线 stale；无关关系缺章、早于目标章的初次记录与空命中不影响', () => {
  const empty = collectRelationTouches(scopeOf(makeIndex([]), { throughOrder: 4 }));
  assert.deepEqual(empty, { ok: true, items: [] });

  let nextId = makeIdGen('a');
  const root = applyRelation([], newRelation({ basisQuote: '目标' }), 'h2', { nextId });
  const id = root.records[0].relationshipId;
  const dangling = applyRelation(root.records, appendRelation(id, { basisQuote: '缺章后续' }), 'ghost', { nextId });
  assertFailure(collectRelationTouches(scopeOf(makeIndex(dangling.records), { throughOrder: 4 })), 'stale', '直接命中后续缺章');

  nextId = makeIdGen('b');
  const root2 = applyRelation([], newRelation({ basisQuote: '目标二' }), 'h2', { nextId });
  const id2 = root2.records[0].relationshipId;
  const foreign = applyRelation(root2.records, appendRelation(id2, { basisQuote: '别支后续' }), 's4', { nextId });
  assertFailure(collectRelationTouches(scopeOf(makeIndex(foreign.records), { throughOrder: 4 })), 'stale', '直接命中后续指向别支');

  // 无关关系：原因章不是目标章，且没有直接命中；它的缺章不触发 stale。
  const unrelated = applyRelation([], newRelation({ causeChapterId: 'h5', basisQuote: '无关关系' }), 'ghost', { nextId: makeIdGen('u') });
  assert.deepEqual(collectRelationTouches(scopeOf(makeIndex(unrelated.records), { throughOrder: 4 })), { ok: true, items: [] });

  // 原因章碰巧等于目标章，但初次依据早于目标章：不作间接命中；其悬空追加也不影响。
  nextId = makeIdGen('e');
  const early = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: '早于目标' }), 'h1', { nextId });
  const earlyId = early.records[0].relationshipId;
  const earlyDangling = applyRelation(early.records, appendRelation(earlyId, { basisQuote: '悬空追加' }), 'ghost', { nextId });
  assert.deepEqual(collectRelationTouches(scopeOf(makeIndex(earlyDangling.records), { throughOrder: 4 })), { ok: true, items: [] });
});

/* ------------------------------------------------------------------ */
/* 异支、缺支线与截止                                                  */
/* ------------------------------------------------------------------ */

test('异支同号与异支目标依据都不借：别支记录不进主线 laterOrders，也不冒充目标章直接事件', () => {
  const nextId = makeIdGen('x');
  const mainRoot = applyRelation([], newRelation({ basisQuote: '主线目标' }), 'h2', { nextId });
  const mainId = mainRoot.records[0].relationshipId;
  // 别支关系：同方向同 aspect，但属别支；原因章碰巧写主线目标章编号。
  const sideRoot = applyRelation(mainRoot.records, newRelation({ causeChapterId: 'h2', basisQuote: '别支原因' }), 's3', { branchId: 'side', nextId });
  const sideId = sideRoot.records[1].relationshipId;
  const mainAppend = applyRelation(sideRoot.records, appendRelation(mainId, { basisQuote: '主线后续' }), 'h4', { nextId });
  // 别支追加记录的依据写成主线目标章 h2：仍因显式 branchId 是 side 而不借。
  const sideAppend = applyRelation(mainAppend.records, appendRelation(sideId, { basisQuote: '别支目标' }), 'h2', { branchId: 'side', nextId });
  // 把两条别支记录的 relationshipId 改成主线号，验证同号异支也不借。
  const records = sideAppend.records.map(record => record.branchId === 'side' ? { ...record, relationshipId: mainId } : record);

  const index = makeIndex(records);
  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [{ kind: 'attitude', at: 0, laterOrders: [4] }]);
});

test('截止边界：只列截止内后续章位，截止后的方向/aspect 改变不触发 stale，目标章等于截止也成立', () => {
  const nextId = makeIdGen('c');
  const root = applyRelation([], newRelation({ basisQuote: '目标章态度' }), 'h2', { nextId });
  const relationshipId = root.records[0].relationshipId;
  const three = applyRelation(root.records, appendRelation(relationshipId, { basisQuote: '三章' }), 'h3', { nextId });
  const four = applyRelation(three.records, appendRelation(relationshipId, { basisQuote: '四章' }), 'h4', { nextId });
  const six = applyRelation(four.records, appendRelation(relationshipId, { basisQuote: '六章' }), 'h6', { nextId });
  // 截止后（h6）aspect 改变：不参与目标后至截止内的一致性检查。
  const mutated = six.records.map((record, index) => index === 3 ? { ...record, aspect: 'fear' } : record);
  const index = makeIndex(mutated);

  const atH2 = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(atH2);
  assert.deepEqual(atH2.items, [{ kind: 'attitude', at: 0, laterOrders: [3, 4] }]);

  // 目标章就是截止章：只看目标章的直接记录，laterOrders 为空。
  const atH4 = collectRelationTouches(scopeOf(index, { chapterId: 'h4', throughOrder: 4 }));
  assertSuccess(atH4);
  assert.deepEqual(atH4.items, [{ kind: 'awareness_update', at: 2, laterOrders: [] }]);
});

test('laterOrders 取索引真实章序：乱序章节、乱序登记、目标前依据与目标后截止都按章序处理', () => {
  const rows = [
    chapterRow('t', 3),
    chapterRow('p', 1),
    chapterRow('q', 7),
    chapterRow('r', 5),
    chapterRow('u', 9),
    chapterRow('v', 10),
  ];
  const nextId = makeIdGen('g');
  const root = applyRelation([], newRelation({ basisQuote: '目标' }), 't', { nextId });
  const relationshipId = root.records[0].relationshipId;
  let records = root.records;
  // 登记顺序故意打乱：q(7)、r(5)、u(9)、v(10)、p(1)。
  for (const chapterId of ['q', 'r', 'u', 'v', 'p']) {
    records = applyRelation(records, appendRelation(relationshipId, { basisQuote: `后续-${chapterId}` }), chapterId, { nextId }).records;
  }
  const index = makeIndex(records, { chapters: rows });

  const result = collectRelationTouches(scopeOf(index, { chapterId: 't', throughOrder: 9 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [{ kind: 'attitude', at: 0, laterOrders: [5, 7, 9] }]);

  const atCutoff = collectRelationTouches(scopeOf(index, { chapterId: 't', throughOrder: 3 }));
  assertSuccess(atCutoff);
  assert.deepEqual(atCutoff.items, [{ kind: 'attitude', at: 0, laterOrders: [] }]);
});

/* ------------------------------------------------------------------ */
/* 身份一致性                                                          */
/* ------------------------------------------------------------------ */

test('方向或 aspect 改变：目标前、目标章直接记录、目标后且截止内都整线 stale', () => {
  // 目标后（h4）改变方向或 aspect。
  let nextId = makeIdGen('s');
  const root = applyRelation([], newRelation({ basisQuote: '目标态度' }), 'h2', { nextId });
  const rootId = root.records[0].relationshipId;
  const after = applyRelation(root.records, appendRelation(rootId, { basisQuote: '后章' }), 'h4', { nextId });
  for (const [label, mutate] of [
    ['目标后 aspect 改变', record => ({ ...record, aspect: 'fear' })],
    ['目标后方向改变', record => ({ ...record, holder: '丙' })],
  ]) {
    const mutated = after.records.map((record, index) => index === 1 ? mutate(record) : record);
    assertFailure(collectRelationTouches(scopeOf(makeIndex(mutated), { throughOrder: 4 })), 'stale', label);
  }

  // 目标前（h2）改变 aspect，目标章 h3 直接记录本身仍与基准一致。
  nextId = makeIdGen('p');
  const earlyRoot = applyRelation([], newRelation({ basisQuote: '早章' }), 'h1', { nextId });
  const earlyId = earlyRoot.records[0].relationshipId;
  const middle = applyRelation(earlyRoot.records, appendRelation(earlyId, { basisQuote: '中章' }), 'h2', { nextId });
  const target = applyRelation(middle.records, appendRelation(earlyId, { basisQuote: '目标章' }), 'h3', { nextId });
  const beforeMutated = target.records.map((record, index) => index === 1 ? { ...record, aspect: 'fear' } : record);
  assertFailure(collectRelationTouches(scopeOf(makeIndex(beforeMutated), { chapterId: 'h3', throughOrder: 4 })), 'stale', '目标前 aspect 改变');

  // 目标章直接记录与初次记录不一致。
  nextId = makeIdGen('q');
  const directRoot = applyRelation([], newRelation({ basisQuote: '早章二' }), 'h1', { nextId });
  const directId = directRoot.records[0].relationshipId;
  const directTarget = applyRelation(directRoot.records, appendRelation(directId, { basisQuote: '目标章二' }), 'h2', { nextId });
  const directMutated = directTarget.records.map((record, index) => index === 1 ? { ...record, aspect: 'fear' } : record);
  assertFailure(collectRelationTouches(scopeOf(makeIndex(directMutated), { chapterId: 'h2', throughOrder: 4 })), 'stale', '目标章直接记录改变');
});

test('没有无 previousRecordId 的记录时以最先出现记录为身份基准，且不追 previousRecordId 图', () => {
  let nextId = makeIdGen('n');
  const root = applyRelation([], newRelation({ basisQuote: '起点' }), 'h2', { nextId });
  const relationshipId = root.records[0].relationshipId;
  const appended = applyRelation(root.records, appendRelation(relationshipId, { basisQuote: '后续' }), 'h4', { nextId });
  // 把首条也改成“追加”，两条都带 previousRecordId（首条前驱悬空）；本线不验证整条前驱图。
  const detached = appended.records.map((record, index) => index === 0 ? { ...record, previousRecordId: 'ghostPrev' } : record);

  const okResult = collectRelationTouches(scopeOf(makeIndex(detached), { throughOrder: 4 }));
  assertSuccess(okResult);
  assert.deepEqual(okResult.items, [{ kind: 'awareness_update', at: 0, laterOrders: [4] }]);

  // 基准是最先出现的记录；后续与基准 aspect 不同则 stale。
  const conflict = detached.map((record, index) => index === 1 ? { ...record, aspect: 'fear' } : record);
  assertFailure(collectRelationTouches(scopeOf(makeIndex(conflict), { throughOrder: 4 })), 'stale');
});

test('全部命中按 relationshipRecords 原下标排列，at 为原表下标', () => {
  const nextId = makeIdGen('o');
  const r1 = applyRelation([], newRelation({ basisQuote: '一' }), 'h2', { nextId });
  const id1 = r1.records[0].relationshipId;
  const r2 = applyRelation(r1.records, newRelation({
    holder: '丙',
    target: '丁',
    aspect: 'respect',
    change: '丙敬重丁',
    cause: '因',
    basisQuote: '二',
  }), 'h2', { nextId });
  const r1Again = applyRelation(r2.records, appendRelation(id1, { basisQuote: '三' }), 'h2', { nextId });
  const index = makeIndex(r1Again.records);

  const result = collectRelationTouches(scopeOf(index, { chapterId: 'h2', throughOrder: 4 }));
  assertSuccess(result);
  assert.deepEqual(result.items, [
    { kind: 'attitude', at: 0, laterOrders: [] },
    { kind: 'attitude', at: 1, laterOrders: [] },
    { kind: 'awareness_update', at: 2, laterOrders: [] },
  ]);
});

/* ------------------------------------------------------------------ */
/* 不泄露、不读无关字段、输入只读                                      */
/* ------------------------------------------------------------------ */

test('不泄露私下原因、引文、人物与编号；不读无关记录表、台账和记录私有字段', () => {
  const nextId = makeIdGen('leak');
  const secretCause = 'SECRET-CAUSE-7';
  const secretChange = 'SECRET-CHANGE-8';
  const secretTargetKnown = 'SECRET-TARGET-KNOWN-9';
  const secretPerception = 'SECRET-PERCEPTION-10';
  const secretQuote = 'SECRET-QUOTE-11';
  const root = applyRelation([], newRelation({
    holder: '私甲',
    target: '私乙',
    aspect: 'trust',
    change: secretChange,
    cause: secretCause,
    knownByTarget: 'yes',
    targetKnown: secretTargetKnown,
    targetPerception: secretPerception,
    basisQuote: `${secretQuote} ${secretPerception}`,
  }), 'h2', { nextId });
  const relationshipId = root.records[0].relationshipId;
  const appended = applyRelation(root.records, appendRelation(relationshipId, {
    knownByTarget: 'yes',
    targetKnown: secretTargetKnown,
    targetPerception: secretPerception,
    basisQuote: `${secretQuote} ${secretPerception}`,
  }), 'h4', { nextId });
  const baseIndex = makeIndex(appended.records);

  // 用访问器陷阱证明本线不读这些私有字段；若读取，函数会落到 invalid 而使断言失败。
  const guardedRecords = baseIndex.relationshipRecords.map(record => {
    const clone = { ...record, basis: { ...record.basis } };
    for (const key of ['recordId', 'kind', 'change', 'cause', 'knownByTarget', 'targetKnown', 'targetPerception']) {
      Object.defineProperty(clone, key, {
        enumerable: true,
        configurable: true,
        get() { throw new Error(`READ ${key}`); },
      });
    }
    for (const key of ['revisionId', 'quote']) {
      Object.defineProperty(clone.basis, key, {
        enumerable: true,
        configurable: true,
        get() { throw new Error(`READ basis.${key}`); },
      });
    }
    return clone;
  });
  const guardedIndex = { ...baseIndex, relationshipRecords: guardedRecords };
  for (const key of ['projectId', 'title', 'storyRecords', 'knowledgeRecords', 'storyState', 'version']) {
    Object.defineProperty(guardedIndex, key, {
      enumerable: true,
      configurable: true,
      get() { throw new Error(`READ index.${key}`); },
    });
  }
  const ledgerCanary = {};
  Object.defineProperty(ledgerCanary, 'lines', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('READ ledger.lines'); },
  });

  const result = collectRelationTouches({
    index: guardedIndex,
    ledger: ledgerCanary,
    branchId: 'main',
    chapterId: 'h2',
    throughOrder: 4,
  });
  assertSuccess(result);
  assert.deepEqual(result.items, [{ kind: 'attitude', at: 0, laterOrders: [4] }]);

  const output = JSON.stringify(result);
  for (const secret of [secretCause, secretChange, secretTargetKnown, secretPerception, secretQuote, '私甲', '私乙', relationshipId, 'h2', 'h4']) {
    assert.equal(output.includes(secret), false, `输出不得包含 ${secret}`);
  }
});

test('输入只读且不被改写，结果不共享可变数组', () => {
  const nextId = makeIdGen('f');
  const root = applyRelation([], newRelation({ basisQuote: '目标' }), 'h2', { nextId });
  const relationshipId = root.records[0].relationshipId;
  const sameChapter = applyRelation(root.records, appendRelation(relationshipId, { basisQuote: '同章再次' }), 'h2', { nextId });
  const later = applyRelation(sameChapter.records, appendRelation(relationshipId, { basisQuote: '后章' }), 'h4', { nextId });
  const index = makeIndex(later.records);
  const scope = scopeOf(index, { throughOrder: 4 });
  const snapshot = structuredClone(scope);
  deepFreeze(scope);

  const result = collectRelationTouches(scope);
  assertSuccess(result);
  assert.deepEqual(scope, snapshot, '不得修改输入');
  assert.deepEqual(result.items, [
    { kind: 'attitude', at: 0, laterOrders: [4] },
    { kind: 'awareness_update', at: 1, laterOrders: [4] },
  ]);
  assert.notStrictEqual(result.items[0], result.items[1]);
  assert.notStrictEqual(result.items[0].laterOrders, result.items[1].laterOrders);

  // 改动返回值不能污染下一次调用或输入。
  result.items[0].laterOrders.push(99);
  result.items.push({ kind: 'attitude', at: 99, laterOrders: [99] });
  const again = collectRelationTouches(scope);
  assertSuccess(again);
  assert.deepEqual(again.items, [
    { kind: 'attitude', at: 0, laterOrders: [4] },
    { kind: 'awareness_update', at: 1, laterOrders: [4] },
  ]);
  assert.deepEqual(scope, snapshot);
});

/* ------------------------------------------------------------------ */
/* 上限                                                                */
/* ------------------------------------------------------------------ */

function buildManyDirect(count) {
  const nextId = makeIdGen('m');
  const records = [];
  for (let index = 0; index < count; index += 1) {
    const result = applyRelation([], newRelation({ basisQuote: `目标-${index}` }), 'h2', { nextId });
    records.push(...result.records);
  }
  return makeIndex(records);
}

test('每线最多 128 项：128 项成功，129 项 limit', () => {
  const okResult = collectRelationTouches(scopeOf(buildManyDirect(128), { throughOrder: 4 }));
  assertSuccess(okResult);
  assert.equal(okResult.items.length, 128);
  assert.equal(okResult.items[0].at, 0);
  assert.equal(okResult.items[127].at, 127);
  assert.equal(okResult.items.every(item => item.kind === 'attitude' && item.laterOrders.length === 0), true);

  const overResult = collectRelationTouches(scopeOf(buildManyDirect(129), { throughOrder: 4 }));
  assertFailure(overResult, 'limit');
});

function buildLongLine(laterCount) {
  const rows = [];
  for (let order = 1; order <= laterCount + 1; order += 1) rows.push(chapterRow(`c${order}`, order));
  const nextId = makeIdGen('l');
  let result = applyRelation([], newRelation({ basisQuote: '起点' }), 'c1', { nextId });
  let records = result.records;
  const relationshipId = records[0].relationshipId;
  for (let order = 2; order <= laterCount + 1; order += 1) {
    result = applyRelation(records, appendRelation(relationshipId, { basisQuote: `后续${order}` }), `c${order}`, { nextId });
    records = result.records;
  }
  return { index: makeIndex(records, { chapters: rows }), throughOrder: laterCount + 1 };
}

test('每条最多 64 个不同 laterOrders：64 个成功，65 个 limit', () => {
  const okBook = buildLongLine(64);
  const okResult = collectRelationTouches(scopeOf(okBook.index, { chapterId: 'c1', throughOrder: okBook.throughOrder }));
  assertSuccess(okResult);
  assert.equal(okResult.items.length, 1);
  assert.equal(okResult.items[0].kind, 'attitude');
  assert.equal(okResult.items[0].laterOrders.length, 64);
  assert.equal(okResult.items[0].laterOrders[0], 2);
  assert.equal(okResult.items[0].laterOrders[63], 65);

  const overBook = buildLongLine(65);
  const overResult = collectRelationTouches(scopeOf(overBook.index, { chapterId: 'c1', throughOrder: overBook.throughOrder }));
  assertFailure(overResult, 'limit');
});

/* ------------------------------------------------------------------ */
/* 范围与结构错误                                                      */
/* ------------------------------------------------------------------ */

test('范围 scope：支线/目标章/截止章缺失、异支、目标不唯一或截止早于目标', () => {
  const index = makeIndex([]);
  const failScope = (scope, label) => assertFailure(collectRelationTouches(scope), 'scope', label);

  failScope(scopeOf(index, { branchId: 'nope' }), '支线不存在');
  failScope(scopeOf(index, { branchId: 'b'.repeat(200) }), '200 单元编号合法但支线不存在');
  failScope(scopeOf(index, { chapterId: 'h99' }), '目标章不存在');
  failScope(scopeOf(index, { chapterId: 's2' }), '目标章属别支');
  failScope(scopeOf(index, { throughOrder: 99 }), '截止章序在本支不存在');
  failScope(scopeOf(index, { chapterId: 'h4', throughOrder: 2 }), '截止早于目标');

  const h2Row = index.chapters.find(chapter => chapter.id === 'h2');
  assert.notEqual(h2Row, undefined, '夹具应包含 h2');
  const duplicateTarget = { ...index, chapters: [...index.chapters, { ...h2Row, order: 8 }] };
  failScope(scopeOf(duplicateTarget, { throughOrder: 4 }), '目标章 id 重复');
  const duplicateInSide = { ...index, chapters: [...index.chapters, { ...h2Row, branchId: 'side', order: 8, file: 'side/h2.md' }] };
  failScope(scopeOf(duplicateInSide, { throughOrder: 4 }), '目标章 id 也出现在别支');

  const gapRows = [
    chapterRow('a1', 1),
    chapterRow('a2', 2),
    chapterRow('a4', 4),
    chapterRow('b3', 3, 'side'),
  ];
  const gapIndex = makeIndex([], { chapters: gapRows });
  failScope(scopeOf(gapIndex, { chapterId: 'a2', throughOrder: 3 }), '截止章序只在别支存在');
});

test('结构非法 invalid：scope 形状、访问器/symbol/继承/非枚举、编号、章序、ledger 与 index 数组', () => {
  const index = makeIndex([]);
  const base = scopeOf(index);
  assert.deepEqual(collectRelationTouches(base), { ok: true, items: [] }, '有效 scope 应命中空列表');
  const invalid = (scope, label) => assertFailure(collectRelationTouches(scope), 'invalid', label);

  invalid(null, 'null');
  invalid(undefined, 'undefined');
  invalid('scope', '字符串');
  invalid(4, '数字');
  invalid([], '数组');
  invalid({ index: base.index, ledger: null, branchId: 'main', chapterId: 'h2' }, '缺 throughOrder');
  invalid({ ...base, extra: 1 }, '多余键');
  invalid({ ...base, [Symbol('extra')]: 1 }, 'symbol 键');
  invalid(Object.create(base), '继承来的控制键');
  invalid(Object.assign(Object.create({}), base), '自定义原型');
  const accessor = { ...base };
  Object.defineProperty(accessor, 'branchId', { enumerable: true, configurable: true, get() { return 'main'; } });
  invalid(accessor, '访问器');
  const nonEnumerable = { ...base };
  Object.defineProperty(nonEnumerable, 'throughOrder', { enumerable: false });
  invalid(nonEnumerable, '非枚举键');

  for (const branchId of ['', ' main', 'main ', 'ma\u0000in', 'ma\u2028in', 'b'.repeat(201)]) {
    invalid({ ...base, branchId }, `branchId 非法：${JSON.stringify(branchId)}`);
  }
  for (const chapterId of ['', ' h2', 'h2 ', 'h\u00002', 'c'.repeat(201)]) {
    invalid({ ...base, chapterId }, `chapterId 非法：${JSON.stringify(chapterId)}`);
  }
  for (const throughOrder of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '4', null]) {
    invalid({ ...base, throughOrder }, `throughOrder 非法：${String(throughOrder)}`);
  }
  invalid({ ...base, ledger: undefined }, 'ledger 缺失值');
  invalid({ ...base, ledger: 'x' }, 'ledger 非对象');
  invalid({ ...base, ledger: [] }, 'ledger 数组');

  invalid({ ...base, index: null }, 'index null');
  invalid({ ...base, index: [] }, 'index 数组');
  invalid({ ...base, index: { ...base.index, relationshipRecords: undefined } }, '缺关系记录表');
  invalid({ ...base, index: { ...base.index, chapters: 'x' } }, '章节不是数组');
  invalid({ ...base, index: { ...base.index, branches: 'x' } }, '支线不是数组');
  invalid({ ...base, index: { ...base.index, relationshipRecords: sparseArray() } }, '关系记录稀疏数组');
  invalid({ ...base, index: { ...base.index, chapters: sparseArray() } }, '章节稀疏数组');
  invalid({ ...base, index: { ...base.index, branches: sparseArray() } }, '支线稀疏数组');
  invalid({ ...base, index: { ...base.index, relationshipRecords: [null] } }, '关系记录元素不是对象');
  invalid({
    ...base,
    index: {
      ...base.index,
      chapters: base.index.chapters.map((chapter, position) => position === 0 ? { ...chapter, order: 0 } : chapter),
    },
  }, '章节章序不是正安全整数');

  // 空原型对象是合法 scope。
  const nullPrototype = Object.assign(Object.create(null), base);
  assert.deepEqual(collectRelationTouches(nullPrototype), { ok: true, items: [] }, '空原型 scope 应合法');
});

test('记录结构：人物名 80/81 边界、关系所用编号与控制字符、坏记录不借入，异支坏记录不连带主线', () => {
  const holder80 = '人'.repeat(80);
  const okRoot = applyRelation([], newRelation({ holder: holder80, target: '乙', basisQuote: '长名' }), 'h2', { nextId: makeIdGen('p') });
  const okResult = collectRelationTouches(scopeOf(makeIndex(okRoot.records), { throughOrder: 4 }));
  assertSuccess(okResult);
  assert.deepEqual(okResult.items, [{ kind: 'attitude', at: 0, laterOrders: [] }]);

  const holder81 = '人'.repeat(81);
  const longRoot = applyRelation([], newRelation({ holder: holder81, target: '乙', basisQuote: '超长名' }), 'h2', { nextId: makeIdGen('q') });
  assertFailure(collectRelationTouches(scopeOf(makeIndex(longRoot.records), { throughOrder: 4 })), 'invalid', '人物名 81');

  const simple = applyRelation([], newRelation({ basisQuote: '简' }), 'h2', { nextId: makeIdGen('s') });
  const simpleIndex = makeIndex(simple.records);
  const simpleRecord = simpleIndex.relationshipRecords[0];
  assert.notEqual(simpleRecord, undefined, '夹具应有一条关系记录');
  const replaceRecord = (record) => ({ ...simpleIndex, relationshipRecords: [record] });
  const invalidRecord = (record, label) => assertFailure(collectRelationTouches(scopeOf(replaceRecord(record), { throughOrder: 4 })), 'invalid', label);

  invalidRecord({ ...simpleRecord, relationshipId: 'r'.repeat(201) }, '关系号 201 单元');
  invalidRecord({ ...simpleRecord, holder: ' 甲 ' }, '人物名首尾空白');
  invalidRecord({ ...simpleRecord, basis: { ...simpleRecord.basis, chapterId: '' } }, '依据章号为空');
  invalidRecord({ ...simpleRecord, previousRecordId: null }, 'previousRecordId 非法');
  invalidRecord({ ...simpleRecord, causeChapterId: 'h2 ' }, 'causeChapterId 带空白');
  invalidRecord({ ...simpleRecord, aspect: 7 }, 'aspect 非文本');

  // 别支里即使有人物名超限的坏记录，也不借入主线、不连带主线判定。
  const nextId = makeIdGen('w');
  const mainRoot = applyRelation([], newRelation({ basisQuote: '主线' }), 'h2', { nextId });
  const sideBad = applyRelation(mainRoot.records, newRelation({ holder: '人'.repeat(81), target: '乙', basisQuote: '别支' }), 's3', { branchId: 'side', nextId });
  const mixed = collectRelationTouches(scopeOf(makeIndex(sideBad.records), { throughOrder: 4 }));
  assertSuccess(mixed);
  assert.deepEqual(mixed.items, [{ kind: 'attitude', at: 0, laterOrders: [] }]);

  // 缺 branchId 的记录不借入主线。
  const orphan = applyRelation([], newRelation({ basisQuote: '缺支线' }), 'h2', { nextId: makeIdGen('o') });
  const stripped = orphan.records.map(({ branchId, ...rest }) => rest);
  const strippedResult = collectRelationTouches(scopeOf(makeIndex(stripped), { throughOrder: 4 }));
  assert.deepEqual(strippedResult, { ok: true, items: [] });
});

test('模块仅运行时导出 collectRelationTouches', () => {
  assert.deepEqual(Object.keys(relationsModule), ['collectRelationTouches']);
  assert.equal(typeof relationsModule.collectRelationTouches, 'function');
});

test('截止后初次记录不能作为范围内追加记录的方向基准', () => {
  const nextId = makeIdGen('cut');
  const first = applyRelation([], newRelation({ basisQuote: 'R4' }), 'h4', { nextId });
  const pair = applyRelation(first.records, appendRelation(first.records[0].relationshipId,
    { basisQuote: 'R2' }), 'h2', { nextId });
  const [late, current] = pair.records;
  const other = { ...late, holder: '乙', target: '甲' };
  for (const records of [[other, current], [current, other]]) {
    const index = makeIndex(records);
    assert.deepEqual(collectRelationTouches(scopeOf(index, { throughOrder: 3 })), {
      ok: true, items: [{ kind: 'awareness_update', at: records.indexOf(current), laterOrders: [] }],
    });
    assertFailure(collectRelationTouches(scopeOf(index)), 'stale');
  }
});

test('原因章间接命中：截止外起点不能遮掉截止内唯一候选，范围内双起点不猜', () => {
  const nextId = makeIdGen('link');
  const event = applyRelation([], newRelation({ causeChapterId: 'h2', basisQuote: 'R3' }), 'h3', { nextId }).records[0];
  const other = { ...event, recordId: 'r4', causeChapterId: 'h1',
    basis: { chapterId: 'h4', revisionId: bodyRevision('h4'), quote: 'R4' } };
  for (const records of [[other, event], [event, other]]) {
    const index = makeIndex(records);
    assert.deepEqual(collectRelationTouches(scopeOf(index, { throughOrder: 3 })), {
      ok: true, items: [{ kind: 'cause_link', at: records.indexOf(event), laterOrders: [3] }],
    });
    assertFailure(collectRelationTouches(scopeOf(index)), 'stale');
  }
});

test('同号另一初次记录所指的原因章待核，不能被无关首行盖住', () => {
  const nextId = makeIdGen('unknown');
  const event = applyRelation([], newRelation({ causeChapterId: 'h1' }), 'h3', { nextId }).records[0];
  const orphan = { ...event, recordId: 'orphan', causeChapterId: 'h2',
    basis: { ...event.basis, chapterId: 'not-indexed' } };
  assertFailure(collectRelationTouches(scopeOf(makeIndex([event, orphan]))), 'stale');
});
