/**
 * D｜在身的事：按 promiseId 从正式 storyRecords 里核出承诺/待办链。
 *
 * 全部用合成编号材料：先造原始 v4 项目索引，JSON round-trip 后交给真实的
 * parseProjectIndex，再从 ../dist 引入真实 traceReturnObligation 调用。
 * 不直接读任何编号示例附件、不读源码文本、不伪造回包。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProjectIndex } from '../dist/domain/project.js';
import { traceReturnObligation } from '../dist/domain/return-obligation.js';

/** 每章一个合法且互不相同的 sha256 修订号（只为合成夹具，不涉及真实正文）。 */
const REV = {
  M1: `sha256:${'1'.repeat(64)}`,
  M2: `sha256:${'2'.repeat(64)}`,
  M3: `sha256:${'3'.repeat(64)}`,
  M4: `sha256:${'4'.repeat(64)}`,
  M5: `sha256:${'5'.repeat(64)}`,
  N1: `sha256:${'a'.repeat(64)}`,
  N2: `sha256:${'b'.repeat(64)}`,
};

const BRANCHES = [
  { id: 'M', title: '主线', dir: 'm' },
  { id: 'N', title: '支线', dir: 'n' },
];

function chapter(branchId, id, order) {
  return {
    id,
    branchId,
    order,
    title: `第${String(order)}章`,
    file: `${branchId === 'M' ? 'm' : 'n'}/${id}.md`,
    revisionId: REV[id],
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00Z',
  };
}

const CHAPTERS = [
  chapter('M', 'M1', 1),
  chapter('M', 'M2', 2),
  chapter('M', 'M3', 3),
  chapter('M', 'M4', 4),
  chapter('M', 'M5', 5),
  chapter('N', 'N1', 1),
  chapter('N', 'N2', 2),
];

/** 一条合成的 promise 原始记录；branchId 传 null 表示故意不加 branchId 的旧式行。 */
function promise(recordId, options = {}) {
  const {
    branchId = 'M',
    promiseId = 'D-1',
    promiseKind = 'promise',
    promisor = 'P01',
    promisee = 'P02',
    status = 'open',
    chapterId = 'M1',
    revisionId,
    previousRecordId,
    content = '约定的事',
    terms,
    note,
    doneBy,
  } = options;
  const record = {
    recordId,
    kind: 'promise',
    branchId,
    promiseId,
    promiseKind,
    promisor,
    promisee,
    content,
    status,
    basis: {
      chapterId,
      revisionId: revisionId ?? REV[chapterId] ?? REV.M1,
      quote: '依据句',
    },
  };
  if (previousRecordId !== undefined) record.previousRecordId = previousRecordId;
  if (terms !== undefined) record.terms = terms;
  if (note !== undefined) record.note = note;
  if (doneBy !== undefined) record.doneBy = doneBy;
  if (branchId === null) delete record.branchId;
  return record;
}

/** 一条合成的 holding 原始记录；只用来占 storyRecords 的原下标。 */
function holding(recordId, options = {}) {
  const { branchId = 'M', chapterId = 'M1', subject = '物件', holdingId = 'H-1' } = options;
  const record = {
    recordId,
    kind: 'holding',
    holdingId,
    branchId,
    subject,
    subjectKind: 'item',
    changes: { state: '在原处' },
    basis: { chapterId, revisionId: REV[chapterId] ?? REV.M1, quote: '物件依据' },
  };
  if (branchId === null) delete record.branchId;
  return record;
}

function rawIndex(storyRecords, options = {}) {
  return {
    version: 4,
    projectId: 'P13-D-SYN',
    title: '并行13 D 线合成作品',
    branches: options.branches ?? BRANCHES,
    chapters: options.chapters ?? CHAPTERS,
    storyRecords,
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
}

/** 走真实路径：JSON round-trip → parseProjectIndex → 断言解析成功。 */
function parsedIndex(storyRecords, options = {}) {
  const raw = JSON.parse(JSON.stringify(rawIndex(storyRecords, options)));
  const parsed = parseProjectIndex(raw);
  assert.equal(
    parsed.ok,
    true,
    `夹具必须能被真实 parseProjectIndex 接受：${parsed.ok ? '' : JSON.stringify(parsed.errors)}`,
  );
  return parsed.index;
}

const BASE_REQUEST = { branchId: 'M', throughOrder: 4, actor: 'P01', promiseId: 'D-1' };

/** 组装精确五键请求并调用真实函数；顺带断言输入未被修改。 */
function ask(storyRecords, request = {}, options = {}) {
  const index = parsedIndex(storyRecords, options);
  const input = { index, ...BASE_REQUEST, ...request };
  const before = JSON.stringify(input);
  const result = traceReturnObligation(input);
  assert.equal(JSON.stringify(input), before, '调用不得修改输入对象');
  return result;
}

function expectOk(result, expected) {
  assert.equal(result.ok, true, `期望成功，实际 ${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['chain', 'ok', 'promiseKind', 'role', 'status']);
  assert.ok(Array.isArray(result.chain), 'chain 必须是数组');
  assert.deepEqual(result, { ok: true, ...expected });
}

function expectFail(result, code) {
  assert.equal(result.ok, false, `期望失败 ${code}，实际 ${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  assert.equal(result.code, code);
  assert.deepEqual(result, { ok: false, code });
}

test('D01 单条待办：promise 类型、许诺方/受诺方角色准确、非两端 scope、精确形状', () => {
  const records = [
    promise('D0', { promiseKind: 'promise', promisor: 'P01', promisee: 'P02', status: 'open', chapterId: 'M2' }),
  ];
  const asPromisor = ask(records, { throughOrder: 2, actor: 'P01' });
  expectOk(asPromisor, { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  for (const hidden of ['content', 'terms', 'note', 'doneBy', 'promiseId', 'actor', 'recordId']) {
    assert.equal(Object.hasOwn(asPromisor, hidden), false, `成功结果不得带出 ${hidden}`);
  }
  expectOk(ask(records, { throughOrder: 2, actor: 'P02' }), {
    chain: [0], promiseKind: 'promise', role: 'promisee', status: 'open',
  });
  expectFail(ask(records, { throughOrder: 2, actor: 'P03' }), 'scope');
  // 人名按精确字符串比对：大小写不同不算同一人。
  expectFail(ask(records, { throughOrder: 2, actor: 'p01' }), 'scope');
});

test('D02 已结清如实列出：fulfilled/broken/waived 取链末项，promiseKind 取起点（含 assignment）', () => {
  for (const status of ['fulfilled', 'broken', 'waived']) {
    for (const promiseKind of ['promise', 'assignment']) {
      const records = [
        promise('D0', { chapterId: 'M1', promiseKind, status: 'open', promisor: 'P01', promisee: 'P02' }),
        promise('D1', {
          chapterId: 'M3', promiseKind, status, promisor: 'P01', promisee: 'P02',
          previousRecordId: 'D0', doneBy: 'P03',
        }),
      ];
      expectOk(ask(records, { throughOrder: 3, actor: 'P02' }), {
        chain: [0, 1], promiseKind, role: 'promisee', status,
      });
      expectOk(ask(records, { throughOrder: 3, actor: 'P01' }), {
        chain: [0, 1], promiseKind, role: 'promisor', status,
      });
    }
  }
  // 没有后续时不得自行判成结清：单条 open 就是 open。
  expectOk(ask([promise('D0', { chapterId: 'M1', status: 'open' })], { throughOrder: 1, actor: 'P01' }), {
    chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open',
  });
});

test('D03 第三人代办：doneBy 不算角色，actor 是 doneBy 时 scope，成功不返回 doneBy', () => {
  const records = [
    promise('D0', { chapterId: 'M1', promisor: 'P01', promisee: 'P02', status: 'open' }),
    promise('D1', {
      chapterId: 'M2', promisor: 'P01', promisee: 'P02', status: 'fulfilled',
      previousRecordId: 'D0', doneBy: 'P03', note: '第三人办好',
    }),
  ];
  expectOk(ask(records, { throughOrder: 2, actor: 'P01' }), {
    chain: [0, 1], promiseKind: 'promise', role: 'promisor', status: 'fulfilled',
  });
  expectOk(ask(records, { throughOrder: 2, actor: 'P02' }), {
    chain: [0, 1], promiseKind: 'promise', role: 'promisee', status: 'fulfilled',
  });
  const doneByOnly = ask(records, { throughOrder: 2, actor: 'P03' });
  expectFail(doneByOnly, 'scope');
  assert.equal(Object.hasOwn(doneByOnly, 'chain'), false);
});

test('D04 夹杂物件记录：chain 用整个 storyRecords 的原下标，holding 占位且同名 recordId 不干扰，不读 storyState', () => {
  const records = [
    // 第 0 项是 holding，且它的 recordId 恰好等于请求的 promiseId；不得当成 promise。
    holding('D-1', { chapterId: 'M1' }),
    promise('D0', { promiseKind: 'assignment', chapterId: 'M1', status: 'open' }),
    holding('H2', { chapterId: 'M2' }),
    holding('H3', { chapterId: 'M2' }),
    promise('D1', {
      promiseKind: 'assignment', chapterId: 'M3', status: 'fulfilled',
      previousRecordId: 'D0', doneBy: 'P03',
    }),
    holding('H5', { chapterId: 'M3' }),
  ];
  const index = parsedIndex(records);
  const plain = traceReturnObligation({ index, branchId: 'M', throughOrder: 3, actor: 'P01', promiseId: 'D-1' });
  expectOk(plain, { chain: [1, 4], promiseKind: 'assignment', role: 'promisor', status: 'fulfilled' });
  // 旧投影即使被改成与链矛盾，也不能左右结果：本函数只读 storyRecords。
  const tampered = {
    ...index,
    storyState: [{ key: 'D-1', value: '不应被读取', basis: { chapterId: 'M2', revisionId: REV.M2, quote: 'x' } }],
  };
  const withState = traceReturnObligation({ index: tampered, branchId: 'M', throughOrder: 3, actor: 'P01', promiseId: 'D-1' });
  assert.deepEqual(withState, plain);
  // 物件链同样不参与：以 holding 行开头的请求号不是 promise 号 → 无范围 scope。
  expectFail(ask(records, { promiseId: 'H2', throughOrder: 3 }), 'scope');
});

test('D05 截止后才完成：先排除可定位的截止后事件，再核范围内修订与链；范围为空 scope', () => {
  // 截止 order=3：M4 的结清行先被排除，哪怕它的修订不符、链接线也故意写坏。
  const later = [
    promise('D0', { chapterId: 'M1', status: 'open', promisor: 'P01', promisee: 'P02' }),
    promise('D1', {
      chapterId: 'M4', revisionId: `sha256:${'f'.repeat(64)}`, status: 'fulfilled',
      promisor: 'P01', promisee: 'P02', previousRecordId: 'GHOST',
    }),
  ];
  expectOk(ask(later, { throughOrder: 3, actor: 'P01' }), {
    chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open',
  });
  // 截止 order=4 时，同一结清行进入范围：修订与链都对上才得到 fulfilled。
  const proper = [
    promise('D0', { chapterId: 'M1', status: 'open' }),
    promise('D1', { chapterId: 'M4', status: 'fulfilled', previousRecordId: 'D0', doneBy: 'P03' }),
  ];
  expectOk(ask(proper, { throughOrder: 4, actor: 'P01' }), {
    chain: [0, 1], promiseKind: 'promise', role: 'promisor', status: 'fulfilled',
  });
  // 只有截止之后的行（且链接线、修订都坏）：先排除后无范围内行 → scope。
  const onlyAfter = [
    promise('D1', {
      chapterId: 'M4', status: 'fulfilled', previousRecordId: 'GHOST',
      revisionId: `sha256:${'e'.repeat(64)}`,
    }),
  ];
  expectFail(ask(onlyAfter, { throughOrder: 3, actor: 'P01' }), 'scope');
});

test('D06 单链上限 32：32 项成功，33 项 limit 且不截断', () => {
  const build = (count) => Array.from({ length: count }, (_, at) => promise(`D${String(at)}`, {
    chapterId: 'M1',
    status: at === count - 1 ? 'fulfilled' : 'open',
    ...(at === 0 ? {} : { previousRecordId: `D${String(at - 1)}` }),
  }));
  expectOk(ask(build(32), { throughOrder: 1, actor: 'P01' }), {
    chain: Array.from({ length: 32 }, (_, at) => at),
    promiseKind: 'promise', role: 'promisor', status: 'fulfilled',
  });
  const at33 = ask(build(33), { throughOrder: 1, actor: 'P02' });
  expectFail(at33, 'limit');
  assert.equal(Object.hasOwn(at33, 'chain'), false, '超上限不得截断返回部分链');
});

test('D07 断链 stale：缺前驱、跨号/跨支/向物件借前驱、向已排除的截止后行借前驱', () => {
  // (a) 缺前驱：D2 的 previous 指向根本不存在的 D9。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'D0' }),
    promise('D2', { chapterId: 'M3', previousRecordId: 'D9' }),
  ], { throughOrder: 3 }), 'stale');

  // (b) 跨业务号借前驱：D-2 的 X1 存在，但 D-1 的 D1 不能拿它当 previous。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('X1', { chapterId: 'M1', promiseId: 'D-2' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'X1' }),
  ], { throughOrder: 2 }), 'stale');

  // (c) 跨支线借前驱：N0 在 N 支线，不是 M 支线的链成员。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('N0', { chapterId: 'N1', branchId: 'N' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'N0' }),
  ], { throughOrder: 2 }), 'stale');

  // (d) 向 holding 行的 recordId 借前驱。
  expectFail(ask([
    holding('OBJ-0', { chapterId: 'M1' }),
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'OBJ-0' }),
  ], { throughOrder: 2 }), 'stale');

  // (e) 前驱是截止之后、已被排除的 D1：范围内 D2 的 previous 悬空 → stale。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M4', status: 'fulfilled', previousRecordId: 'D0' }),
    promise('D2', { chapterId: 'M3', previousRecordId: 'D1' }),
  ], { throughOrder: 3 }), 'stale');
});

test('D08 自环、多起点、分叉、孤环、纯环：均 stale', () => {
  // 自环（唯一一项，没有起点）。
  expectFail(ask([promise('D0', { chapterId: 'M1', previousRecordId: 'D0' })], { throughOrder: 1 }), 'stale');
  // 起点旁挂着一个自环项，未连通。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'D1' }),
  ], { throughOrder: 2 }), 'stale');
  // 多起点：两项都没有 previous。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2' }),
  ], { throughOrder: 2 }), 'stale');
  // 分叉：D1 与 D2 都接在 D0 后面。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'D0' }),
    promise('D2', { chapterId: 'M2', previousRecordId: 'D0' }),
  ], { throughOrder: 2 }), 'stale');
  // 孤环：D0 是起点，D1↔D2 互指，整环未连通到起点。
  expectFail(ask([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'D2' }),
    promise('D2', { chapterId: 'M2', previousRecordId: 'D1' }),
  ], { throughOrder: 2 }), 'stale');
  // 纯环：没有无 previous 的起点。
  expectFail(ask([
    promise('D0', { chapterId: 'M1', previousRecordId: 'D1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'D0' }),
  ], { throughOrder: 2 }), 'stale');
});

test('D09 沿链章序不得倒退；同章多次允许；链序按 previous 不用行号；向前跳章允许', () => {
  // 倒退：D0 在 M2，D1 却回到 M1。
  expectFail(ask([
    promise('D0', { chapterId: 'M2' }),
    promise('D1', { chapterId: 'M1', previousRecordId: 'D0' }),
  ], { throughOrder: 2 }), 'stale');
  // 同章两次更新（M2、M2）允许，status 取链末项。
  expectOk(ask([
    promise('D0', { chapterId: 'M2', status: 'open' }),
    promise('D1', { chapterId: 'M2', status: 'waived', previousRecordId: 'D0' }),
  ], { throughOrder: 2 }), { chain: [0, 1], promiseKind: 'promise', role: 'promisor', status: 'waived' });
  // 数组里 D1 在前、D0 在后：仍按 previous 串成 [1,0]，章序 M1→M3 不倒退。
  expectOk(ask([
    promise('D1', { chapterId: 'M3', status: 'broken', previousRecordId: 'D0' }),
    promise('D0', { chapterId: 'M1', status: 'open' }),
  ], { throughOrder: 3 }), { chain: [1, 0], promiseKind: 'promise', role: 'promisor', status: 'broken' });
  // 向前跳章允许：M1 → M4。
  expectOk(ask([
    promise('D0', { chapterId: 'M1', status: 'open' }),
    promise('D1', { chapterId: 'M4', status: 'fulfilled', previousRecordId: 'D0' }),
  ], { throughOrder: 4 }), { chain: [0, 1], promiseKind: 'promise', role: 'promisor', status: 'fulfilled' });
});

test('D10 链成员身份变更 stale；不先按人筛（actor 是起点本人也挡不住中段换人）', () => {
  const base = [promise('D0', { chapterId: 'M1', promisor: 'P01', promisee: 'P02', promiseKind: 'promise' })];
  // promisor 变更：actor=P01 正是起点本人；若先按人筛掉 D1 就会误报成功。
  expectFail(ask([
    ...base,
    promise('D1', { chapterId: 'M2', promisor: 'P03', promisee: 'P02', previousRecordId: 'D0' }),
  ], { throughOrder: 2, actor: 'P01' }), 'stale');
  // promisee 变更。
  expectFail(ask([
    ...base,
    promise('D1', { chapterId: 'M2', promisor: 'P01', promisee: 'P04', previousRecordId: 'D0' }),
  ], { throughOrder: 2, actor: 'P01' }), 'stale');
  // promiseKind 变更：promise → assignment。
  expectFail(ask([
    ...base,
    promise('D1', { chapterId: 'M2', promiseKind: 'assignment', previousRecordId: 'D0' }),
  ], { throughOrder: 2, actor: 'P01' }), 'stale');
  // 中段换成另一对人，actor 完全不是任何一端：仍先报身份变更 stale，不是 scope。
  expectFail(ask([
    promise('D0', { chapterId: 'M1', promisor: 'P01', promisee: 'P02' }),
    promise('D1', { chapterId: 'M2', promisor: 'P05', promisee: 'P06', previousRecordId: 'D0' }),
  ], { throughOrder: 2, actor: 'P09' }), 'stale');
  // 只变 status/note/terms/doneBy 不算身份变更：链条仍成立。
  expectOk(ask([
    promise('D0', { chapterId: 'M1', promisor: 'P01', promisee: 'P02' }),
    promise('D1', {
      chapterId: 'M2', promisor: 'P01', promisee: 'P02', status: 'fulfilled',
      note: '已办', terms: '期限', doneBy: 'P03', previousRecordId: 'D0',
    }),
  ], { throughOrder: 2, actor: 'P01' }), {
    chain: [0, 1], promiseKind: 'promise', role: 'promisor', status: 'fulfilled',
  });
});

test('D11 范围内依据章节或修订对不上：缺章、错支章、修订不符、非法修订 id 均 stale', () => {
  // 修订逐字不符：M1 章的修订是 REV.M1，事件却写了 REV.M2。
  expectFail(ask([
    promise('D0', { chapterId: 'M1', revisionId: REV.M2 }),
  ], { throughOrder: 1 }), 'stale');
  // 章不存在（basis.chapterId 找不到任何正式章）。
  expectFail(ask([
    promise('D0', { chapterId: 'ZZ', revisionId: REV.M1 }),
  ], { throughOrder: 1 }), 'stale');
  // 章存在但属于另一支线：不进“截止后排除”，而是进范围后判 stale。
  expectFail(ask([
    promise('D0', { chapterId: 'N2', revisionId: REV.N2 }),
  ], { throughOrder: 1 }), 'stale');
  // 修订 id 不是旧 isRevisionId 接受的形式（在已解析索引上做防御性改坏）。
  const parsed = parsedIndex([promise('D0', { chapterId: 'M1' })]);
  const badRevision = {
    ...parsed,
    storyRecords: parsed.storyRecords.map((record) => ({
      ...record,
      basis: { ...record.basis, revisionId: 'sha256:not-a-hash' },
    })),
  };
  expectFail(traceReturnObligation({
    index: badRevision, branchId: 'M', throughOrder: 1, actor: 'P01', promiseId: 'D-1',
  }), 'stale');
  // 章存在、属支线、order>截止：那一行先被排除；剩余范围内 D0 成功。
  expectOk(ask([
    promise('D0', { chapterId: 'M1', status: 'open' }),
    promise('D1', { chapterId: 'M2', revisionId: REV.M1, previousRecordId: 'GHOST' }),
  ], { throughOrder: 1 }), { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  // 同一个 M2 行若截止 order=2 就进入范围：修订不符、前驱悬空 → stale。
  expectFail(ask([
    promise('D0', { chapterId: 'M1', status: 'open' }),
    promise('D1', { chapterId: 'M2', revisionId: REV.M1, previousRecordId: 'GHOST' }),
  ], { throughOrder: 2 }), 'stale');
});

test('D12 scope：无此支线/无截止章/无范围内行/错支/号码不在本支线/旧行不补；不同支线独立', () => {
  const mChain = [
    promise('D0', { chapterId: 'M1', status: 'open' }),
    promise('D1', { chapterId: 'M2', status: 'fulfilled', previousRecordId: 'D0' }),
  ];
  // 支线不存在。
  expectFail(ask(mChain, { branchId: 'X', throughOrder: 2 }), 'scope');
  // 支线 N 存在，但 N 没有 order=3 的章；不能拿 M3 当 N 的截止章。
  expectFail(ask(mChain, { branchId: 'N', throughOrder: 3 }), 'scope');
  // M 支线没有 order=9 的章。
  expectFail(ask(mChain, { throughOrder: 9 }), 'scope');

  // 请求 M 支线，但同号 D-1 只存在于 N 支线。
  expectFail(ask([
    promise('N0', { branchId: 'N', chapterId: 'N1', status: 'open' }),
  ], { branchId: 'M', throughOrder: 2 }), 'scope');

  // 不同支线各自成链、互不并入：同号 D-1 在 M、N 各有链，交错排列。
  const mixed = [
    promise('M0', { branchId: 'M', chapterId: 'M1', status: 'open' }),
    promise('N0', { branchId: 'N', chapterId: 'N1', promiseKind: 'assignment', promisor: 'P05', promisee: 'P06', status: 'open' }),
    promise('M1', { branchId: 'M', chapterId: 'M2', status: 'fulfilled', previousRecordId: 'M0' }),
    promise('N1', {
      branchId: 'N', chapterId: 'N2', promiseKind: 'assignment', promisor: 'P05', promisee: 'P06',
      status: 'waived', previousRecordId: 'N0',
    }),
  ];
  expectOk(ask(mixed, { branchId: 'N', throughOrder: 2, actor: 'P05' }), {
    chain: [1, 3], promiseKind: 'assignment', role: 'promisor', status: 'waived',
  });
  expectOk(ask(mixed, { branchId: 'M', throughOrder: 2, actor: 'P01' }), {
    chain: [0, 2], promiseKind: 'promise', role: 'promisor', status: 'fulfilled',
  });

  // 无 branchId 的旧行不能补进任何支线：只有它时 → scope。
  expectFail(ask([
    promise('L0', { branchId: null, promiseId: 'D-9', chapterId: 'M1', status: 'open' }),
  ], { promiseId: 'D-9', throughOrder: 2 }), 'scope');
  // 有 branchId 的 M 行 + 无 branchId 的同号旧行：旧行不进范围，M 行单链成功。
  expectOk(ask([
    promise('L0', { branchId: null, promiseId: 'D-9', chapterId: 'M1', status: 'open' }),
    promise('M0', { promiseId: 'D-9', chapterId: 'M2', status: 'open' }),
  ], { promiseId: 'D-9', throughOrder: 2 }), {
    chain: [1], promiseKind: 'promise', role: 'promisor', status: 'open',
  });
  // 旧行不能当本支线的前驱。
  expectFail(ask([
    promise('L0', { branchId: null, promiseId: 'D-9', chapterId: 'M1', status: 'open' }),
    promise('M0', { promiseId: 'D-9', chapterId: 'M2', previousRecordId: 'L0', status: 'open' }),
  ], { promiseId: 'D-9', throughOrder: 2 }), 'stale');
});

test('D13 本人两端同为本人 stale；两陌生人 scope；链与身份错误先于本人判定', () => {
  // 本人既是 promisor 又是 promisee → 方向不明 stale。
  expectFail(ask([
    promise('D0', { promisor: 'P01', promisee: 'P01', chapterId: 'M1' }),
  ], { throughOrder: 1, actor: 'P01' }), 'stale');
  // 两端同为别人，actor 哪头都不是 → scope。
  expectFail(ask([
    promise('D0', { promisor: 'P02', promisee: 'P02', chapterId: 'M1' }),
  ], { throughOrder: 1, actor: 'P01' }), 'scope');
  // 整条链都是别人 → scope。
  expectFail(ask([
    promise('D0', { promisor: 'P02', promisee: 'P03', chapterId: 'M1' }),
    promise('D1', { promisor: 'P02', promisee: 'P03', chapterId: 'M2', previousRecordId: 'D0' }),
  ], { throughOrder: 2, actor: 'P01' }), 'scope');
  // 非本人 + 坏链：先报 stale（不能因为 actor 不是两端就先 scope）。
  expectFail(ask([
    promise('D0', { promisor: 'P02', promisee: 'P03', chapterId: 'M1' }),
    promise('D1', { promisor: 'P02', promisee: 'P03', chapterId: 'M2', previousRecordId: 'GHOST' }),
  ], { throughOrder: 2, actor: 'P01' }), 'stale');
  // 非本人 + 修订不符：stale。
  expectFail(ask([
    promise('D0', { promisor: 'P02', promisee: 'P03', chapterId: 'M1', revisionId: REV.M2 }),
  ], { throughOrder: 1, actor: 'P09' }), 'stale');
  // 本人两端 + 链坏：仍是 stale。
  expectFail(ask([
    promise('D0', { promisor: 'P01', promisee: 'P01', chapterId: 'M1' }),
    promise('D1', { promisor: 'P01', promisee: 'P01', chapterId: 'M2', previousRecordId: 'D0' }),
  ], { throughOrder: 2, actor: 'P01' }), 'stale');
});

test('D14 不认 recordId 替代 promiseId；范围内 recordId 重复 stale；重复只在范围内才算', () => {
  // 请求号 D-1 恰好是某条记录的 recordId，但它不是任何记录的 promiseId → scope。
  expectFail(ask([
    promise('D-1', { promiseId: 'D-OTHER', chapterId: 'M1', status: 'open' }),
  ], { promiseId: 'D-1', throughOrder: 1 }), 'scope');

  const parsed = parsedIndex([
    promise('D0', { chapterId: 'M1' }),
    promise('D1', { chapterId: 'M2', previousRecordId: 'D0' }),
  ]);
  // 解析器本身拒绝重复 recordId；在已解析索引上做防御性改坏，再喂给真实函数。
  const duplicate = {
    ...parsed,
    storyRecords: parsed.storyRecords.map((record, at) => (at === 1 ? { ...record, recordId: 'D0' } : record)),
  };
  expectFail(traceReturnObligation({
    index: duplicate, branchId: 'M', throughOrder: 2, actor: 'P01', promiseId: 'D-1',
  }), 'stale');
  // 重复只影响“范围内”：把第二条改到截止之后会被先排除，范围内只剩 D0 成功。
  const duplicateAfter = {
    ...parsed,
    storyRecords: parsed.storyRecords.map((record, at) => (
      at === 1
        ? { ...record, recordId: 'D0', basis: { ...record.basis, chapterId: 'M3', revisionId: REV.M3 } }
        : record
    )),
  };
  expectOk(traceReturnObligation({
    index: duplicateAfter, branchId: 'M', throughOrder: 2, actor: 'P01', promiseId: 'D-1',
  }), { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
});

test('D15 请求格式 invalid：非普通对象、缺键/多键、符号键/隐藏键/访问器/显式 undefined/数组输入', () => {
  const index = parsedIndex([promise('D0', { chapterId: 'M1' })]);
  const good = { index, branchId: 'M', throughOrder: 1, actor: 'P01', promiseId: 'D-1' };
  expectOk(traceReturnObligation(good), {
    chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open',
  });

  for (const bad of [null, undefined, 0, 1, 'D', true, false, [], [good], () => good, new Date(), new Map(), new Set()]) {
    expectFail(traceReturnObligation(bad), 'invalid');
  }
  // 缺任一键。
  for (const key of Object.keys(good)) {
    const clone = { ...good };
    delete clone[key];
    expectFail(traceReturnObligation(clone), 'invalid');
  }
  // 多一个可枚举键。
  expectFail(traceReturnObligation({ ...good, extra: 1 }), 'invalid');
  // 符号键。
  expectFail(traceReturnObligation({ ...good, [Symbol('extra')]: 1 }), 'invalid');
  // 不可枚举的自有键（隐藏键）。
  const hidden = { ...good };
  Object.defineProperty(hidden, 'hidden', { value: 1, enumerable: false });
  expectFail(traceReturnObligation(hidden), 'invalid');
  // 访问器：必须直接拒绝且不得调用 getter。
  let getterCalls = 0;
  const accessor = { ...good };
  Object.defineProperty(accessor, 'promiseId', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return 'D-1';
    },
  });
  expectFail(traceReturnObligation(accessor), 'invalid');
  assert.equal(getterCalls, 0, '不得调用请求对象上的 getter');
  // 显式 undefined（哪怕其余字段都对）。
  for (const key of Object.keys(good)) {
    expectFail(traceReturnObligation({ ...good, [key]: undefined }), 'invalid');
  }
  // 原型不是 Object.prototype / null 的对象（继承体、类实例）。
  const inherited = Object.create({ inherited: true });
  Object.assign(inherited, good);
  expectFail(traceReturnObligation(inherited), 'invalid');
  class RequestLike {
    constructor() {
      Object.assign(this, good);
    }
  }
  expectFail(traceReturnObligation(new RequestLike()), 'invalid');
  // 数组附键：把五个键挂在数组上仍是数组，不是普通对象。
  const arrayLike = [];
  Object.assign(arrayLike, good);
  expectFail(traceReturnObligation(arrayLike), 'invalid');
});

test('D16 字段类型与边界 invalid：throughOrder 非正安全整数；标识/人名长度、空白、控制字符与代理项', () => {
  const index = parsedIndex([promise('D0', { chapterId: 'M1' })]);
  const base = { index, branchId: 'M', throughOrder: 1, actor: 'P01', promiseId: 'D-1' };

  for (const throughOrder of [
    0, -1, 2.5, 1.0000001, '1', null, NaN, Infinity, -Infinity,
    Number.MAX_SAFE_INTEGER + 1, 2 ** 53, true, [1], {},
  ]) {
    expectFail(traceReturnObligation({ ...base, throughOrder }), 'invalid');
  }

  const badStrings = [
    '', ' ', ' P01', 'P01 ', '\tP01', '\n', '\u0000P01', 'P\u000701', 'P\u007f01',
    'P\u008501', 'P\u009f01', 'P\u202801', 'P\u202901', 'P\uD800', 'P\uDC00', 'P\uD800\uD800',
    'x'.repeat(201),
  ];
  for (const field of ['branchId', 'actor', 'promiseId']) {
    for (const value of [1, null, true, {}, [], Symbol('x'), () => 'P01']) {
      expectFail(traceReturnObligation({ ...base, [field]: value }), 'invalid');
    }
    for (const value of badStrings) {
      expectFail(traceReturnObligation({ ...base, [field]: value }), 'invalid');
    }
  }

  // 200 个 JS 单元本身可接受（边界值正例）。
  const name200 = 'a'.repeat(200);
  const index200 = parsedIndex([promise('D0', { chapterId: 'M1', promisor: name200, promisee: 'P02' })]);
  expectOk(traceReturnObligation({
    index: index200, branchId: 'M', throughOrder: 1, actor: name200, promiseId: 'D-1',
  }), { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  // 合法代理对（emoji）与中文可作人名，须逐字匹配；截断成半个名字不算同一人。
  const indexUni = parsedIndex([
    promise('D0', { chapterId: 'M1', promisor: '林🙂', promisee: '受诺人' }),
  ]);
  expectOk(traceReturnObligation({
    index: indexUni, branchId: 'M', throughOrder: 1, actor: '林🙂', promiseId: 'D-1',
  }), { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  expectFail(traceReturnObligation({
    index: indexUni, branchId: 'M', throughOrder: 1, actor: '林', promiseId: 'D-1',
  }), 'scope');
  // 尾部有普通空白（NBSP）的人名是格式错 invalid，不是没匹配到。
  expectFail(traceReturnObligation({
    index: indexUni, branchId: 'M', throughOrder: 1, actor: '林🙂\u00a0', promiseId: 'D-1',
  }), 'invalid');
});

test('D17 业务号与支线标识按精确字符串匹配：大小写、Unicode 规范化与 emoji 都不折叠', () => {
  // 请求号大小写不同 → 只是没匹配到，scope（不是 invalid）。
  expectFail(ask([promise('D0', { promiseId: 'd-1', chapterId: 'M1' })], {
    promiseId: 'D-1', throughOrder: 1,
  }), 'scope');
  // 组合字符不归一化：é（U+00E9）与 e + U+0301 是不同号。
  expectFail(ask([promise('D0', { promiseId: 'e\u0301', chapterId: 'M1' })], {
    promiseId: '\u00e9', throughOrder: 1,
  }), 'scope');
  expectOk(ask([promise('D0', { promiseId: 'e\u0301', chapterId: 'M1' })], {
    promiseId: 'e\u0301', throughOrder: 1,
  }), { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  // 含 emoji 的 promiseId 可用。
  expectOk(ask([promise('D0', { promiseId: '诺-🙂', chapterId: 'M1' })], {
    promiseId: '诺-🙂', throughOrder: 1,
  }), { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  // 支线 id 用 Unicode 也可用。
  const branches = [{ id: '支线🙂', title: '支线', dir: 'u' }];
  const chapters = [{
    id: 'U1', branchId: '支线🙂', order: 1, title: 'U1', file: 'u/1.md',
    revisionId: REV.M1, origin: 'existing', adoptedAt: '2026-01-01T00:00:00Z',
  }];
  const records = [promise('D0', { branchId: '支线🙂', chapterId: 'U1', status: 'open' })];
  expectOk(ask(records, { branchId: '支线🙂', throughOrder: 1 }, { branches, chapters }), {
    chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open',
  });
  // 请求支线少了 emoji → 支线不存在 → scope。
  expectFail(ask(records, { branchId: '支线', throughOrder: 1 }, { branches, chapters }), 'scope');
});

test('D18 index 结构异常 invalid：缺数组、数组洞/附键、索引访问器；冻结输入不改且结果不共享', () => {
  const index = parsedIndex([promise('D0', { chapterId: 'M1' })]);
  const good = { index, branchId: 'M', throughOrder: 1, actor: 'P01', promiseId: 'D-1' };

  for (const badIndex of [
    null, undefined, 1, 'x', [], {},
    { branches: [], chapters: [], storyRecords: 'x' },
    { branches: index.branches, chapters: index.chapters },
    { branches: index.branches, chapters: index.chapters, storyRecords: null },
  ]) {
    expectFail(traceReturnObligation({ ...good, index: badIndex }), 'invalid');
  }
  // storyRecords 有洞。
  const holes = index.storyRecords.slice();
  holes.length = 2;
  delete holes[0];
  expectFail(traceReturnObligation({ ...good, index: { ...index, storyRecords: holes } }), 'invalid');
  // storyRecords 有附键。
  const attached = index.storyRecords.slice();
  attached.note = 'extra';
  expectFail(traceReturnObligation({ ...good, index: { ...index, storyRecords: attached } }), 'invalid');
  // chapters 上有符号附键。
  const symbolChapters = index.chapters.slice();
  symbolChapters[Symbol('extra')] = true;
  expectFail(traceReturnObligation({ ...good, index: { ...index, chapters: symbolChapters } }), 'invalid');
  // branches 有洞。
  const sparseBranches = index.branches.slice();
  sparseBranches.length = 3;
  expectFail(traceReturnObligation({ ...good, index: { ...index, branches: sparseBranches } }), 'invalid');
  // index 上的访问器不被调用，直接 invalid。
  let indexGetterCalls = 0;
  const accessorIndex = { ...index };
  Object.defineProperty(accessorIndex, 'storyRecords', {
    enumerable: true,
    get() {
      indexGetterCalls += 1;
      return index.storyRecords;
    },
  });
  expectFail(traceReturnObligation({ ...good, index: accessorIndex }), 'invalid');
  assert.equal(indexGetterCalls, 0, '不得调用索引上的 getter');

  // 空原型请求、冻结请求与冻结索引：应成功；调用前后输入不变，结果不共享可变数组。
  const deepFreeze = (value) => {
    if (value === null || typeof value !== 'object') return value;
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
    return Object.freeze(value);
  };
  const frozenIndex = deepFreeze(JSON.parse(JSON.stringify(index)));
  const frozenRequest = Object.freeze({ ...good, index: frozenIndex });
  const before = JSON.stringify(frozenRequest);
  const first = traceReturnObligation(frozenRequest);
  const second = traceReturnObligation(frozenRequest);
  expectOk(first, { chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open' });
  assert.deepEqual(second, first);
  assert.notEqual(first.chain, second.chain, '两次调用不得共享 chain 数组');
  first.chain.push(99);
  assert.deepEqual(traceReturnObligation(frozenRequest).chain, [0], '改动上次结果不得污染后续结果');
  assert.equal(JSON.stringify(frozenRequest), before, '输入不得被修改');

  const nullProto = Object.assign(Object.create(null), good);
  expectOk(traceReturnObligation(nullProto), {
    chain: [0], promiseKind: 'promise', role: 'promisor', status: 'open',
  });
});

test('D19 进入截止范围后拒绝带分隔符的承诺事件号', () => {
  const records = [promise('D0'), promise('D\u2028X', { chapterId: 'M2', previousRecordId: 'D0' })];
  assert.equal(ask(records, { throughOrder: 1 }).ok, true);
  expectFail(ask(records), 'invalid');
});

test('D20 请求者匹配也不能跳过另一端姓名的核对', () => {
  expectFail(ask([promise('D0', { promisee: 'P\t02' })]), 'invalid');
  expectFail(ask([promise('D0', { promisor: 'P\ud800' })], { actor: 'P02' }), 'invalid');
});

test('D21 指定章号与索引相等但超过身份长度上限仍拒绝', () => {
  const chapterId = 'Q'.repeat(201);
  const chapters = CHAPTERS.map(item => item.id === 'M1' ? { ...item, id: chapterId } : item);
  expectFail(ask([promise('D0', { chapterId, revisionId: REV.M1 })], {}, { chapters }), 'invalid');
});
