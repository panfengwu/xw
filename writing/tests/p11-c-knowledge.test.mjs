/**
 * 并行 11｜C 人物所知预检。
 *
 * 用真实旧解析器 parseProjectIndex、真实 applyKnowledgeChanges 与自建的临时合成
 * 作品（测试内临时目录/文件 + 合成编号），核对 collectKnowledgeTouches 的
 * 获知/更新、同章两次、忘记与未定状态、同文异人、同号换人、异支同号、截止、
 * 旧修订、无关缺章、空命中、超限、不泄露、不改输入与结构/范围负例。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { applyKnowledgeChanges } from '../dist/domain/knowledge.js';
import { parseProjectIndex, revisionId } from '../dist/domain/project.js';
import { collectKnowledgeTouches } from '../dist/domain/revision-knowledge.js';

const tempRoots = [];
after(async () => {
  await Promise.all(tempRoots.map(root => rm(root, { recursive: true, force: true })));
});

const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
const revisionOf = text => revisionId(digest(text));

function chapter(id, order, text, branchId = 'M') {
  return { id, branchId, order, text };
}

function mainChapters() {
  return [
    chapter('H1', 1, '第一章正文。'),
    chapter('H2', 2, '第二章正文。'),
    chapter('H3', 3, '第三章正文。'),
    chapter('H4', 4, '第四章正文。'),
  ];
}

/** 构造一条与真实章文本相符的旧依据；也可显式传入旧修订。 */
function basisAt(chapters, chapterId, revision) {
  const found = chapters.find(item => item.id === chapterId);
  return {
    chapterId,
    revisionId: revision ?? (found === undefined ? revisionOf(`missing:${chapterId}`) : revisionOf(found.text)),
    quote: `依据-${chapterId}`,
  };
}

function rawKnowledge({
  recordId,
  knowledgeId = recordId,
  branchId = 'M',
  holder = '甲',
  content = '同一件事',
  acquisition = 'heard',
  belief = 'unknown',
  memory = 'remembers',
  basisChapter,
  basisRevision,
  basisQuote,
  previousRecordId,
}) {
  const record = {
    kind: 'knowledge',
    recordId,
    knowledgeId,
    holder,
    content,
    acquisition,
    belief,
    memory,
    topics: [],
    basis: {
      chapterId: basisChapter,
      revisionId: basisRevision,
      quote: basisQuote ?? `依据-${basisChapter}`,
    },
  };
  // branchId: null 表示这条旧记录显式缺支线（省略字段，不写 null）。
  if (branchId !== undefined && branchId !== null) record.branchId = branchId;
  if (previousRecordId !== undefined) record.previousRecordId = previousRecordId;
  return record;
}

function fillBasisRevision(record, chapterRevision) {
  const basis = record.basis;
  if (basis === undefined || basis === null || typeof basis !== 'object' || Array.isArray(basis)) return record;
  if (basis.revisionId !== undefined) return record;
  return {
    ...record,
    basis: {
      ...basis,
      revisionId: chapterRevision.get(basis.chapterId) ?? revisionOf(`missing:${String(basis.chapterId)}`),
    },
  };
}

/** 在临时目录写一本合成作品，读回 project.json 并走真实 parseProjectIndex。 */
async function createProject({ branches = [{ id: 'M', title: '主线' }], chapters, knowledgeRecords = [] }) {
  const root = await mkdtemp(join(tmpdir(), 'p11-c-knowledge-'));
  tempRoots.push(root);
  const chapterRevision = new Map(chapters.map(item => [item.id, revisionOf(item.text)]));
  const rawBranches = branches.map(item => ({ id: item.id, title: item.title ?? item.id, dir: `book/${item.id}` }));
  const rawChapters = chapters.map(item => ({
    id: item.id,
    branchId: item.branchId,
    order: item.order,
    title: `第${item.order}章`,
    file: `book/${item.branchId}/${String(item.order).padStart(3, '0')}.md`,
    revisionId: chapterRevision.get(item.id),
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00Z',
  }));
  for (const item of chapters) {
    const file = join(root, 'book', item.branchId, `${String(item.order).padStart(3, '0')}.md`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, item.text, 'utf8');
  }
  const records = knowledgeRecords.map(record => fillBasisRevision(record, chapterRevision));
  const raw = {
    version: 4,
    projectId: 'P11',
    title: 'Book11',
    branches: rawBranches,
    chapters: rawChapters,
    storyRecords: [],
    knowledgeRecords: records,
    relationshipRecords: [],
    storyState: [],
  };
  await mkdir(join(root, '.writing'), { recursive: true });
  await writeFile(join(root, '.writing', 'project.json'), `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  const text = await readFile(join(root, '.writing', 'project.json'), 'utf8');
  const parsed = parseProjectIndex(JSON.parse(text));
  assert.equal(parsed.ok, true, JSON.stringify(parsed.errors));
  return { root, raw: JSON.parse(text), index: parsed.index };
}

function scopeFor(project, options = {}) {
  const {
    index = project.index,
    branchId = 'M',
    chapterId = 'H2',
    throughOrder = 4,
    ledger = null,
  } = options;
  return { index, ledger, branchId, chapterId, throughOrder };
}

function replaceAt(list, position, patch) {
  return list.map((item, index) => (index === position ? patch(item) : item));
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

test('C01 获知与后续更新：真实 applyKnowledgeChanges 的 H2 获知与 H4 忘记都保留', async () => {
  const chapters = mainChapters();
  const acquired = applyKnowledgeChanges([], [{
    holder: '甲', content: '井里有钥匙', acquisition: 'heard', belief: 'believes', memory: 'remembers',
    basisQuote: '第二章正文。',
  }], basisAt(chapters, 'H2'), 'M', () => 'K1');
  assert.equal(acquired.ok, true, JSON.stringify(acquired));
  const updated = applyKnowledgeChanges(acquired.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '第四章正文。',
  }], basisAt(chapters, 'H4'), 'M', () => 'K2');
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.equal(updated.records[0].basis.chapterId, 'H2');
  assert.equal(updated.records[1].basis.chapterId, 'H4');
  assert.equal(updated.records[1].previousRecordId, 'K1');
  assert.equal(updated.records[1].memory, 'forgot');
  const project = await createProject({ chapters, knowledgeRecords: updated.records });

  assert.deepEqual(collectKnowledgeTouches(scopeFor(project)), {
    ok: true,
    items: [{ kind: 'acquired', at: 0, laterOrders: [4] }],
  });
  assert.deepEqual(collectKnowledgeTouches(scopeFor(project, { chapterId: 'H4' })), {
    ok: true,
    items: [{ kind: 'knowledge_update', at: 1, laterOrders: [] }],
  });
});

test('C02 同章两次：H2 获知与 H2 更新分别成项，不合并也不重排', async () => {
  const chapters = mainChapters();
  const acquired = applyKnowledgeChanges([], [{
    holder: '甲', content: '门没锁', acquisition: 'heard', basisQuote: '第二章正文。',
  }], basisAt(chapters, 'H2'), 'M', () => 'K1');
  assert.equal(acquired.ok, true, JSON.stringify(acquired));
  const updated = applyKnowledgeChanges(acquired.records, [{
    knowledgeId: 'K1', belief: 'doubts', memory: 'uncertain', basisQuote: '第二章正文。',
  }], basisAt(chapters, 'H2'), 'M', () => 'K1u');
  assert.equal(updated.ok, true, JSON.stringify(updated));
  const later = applyKnowledgeChanges(updated.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '第四章正文。',
  }], basisAt(chapters, 'H4'), 'M', () => 'K1v');
  assert.equal(later.ok, true, JSON.stringify(later));
  assert.equal(later.records[1].basis.chapterId, 'H2');
  assert.equal(later.records[1].previousRecordId, 'K1');
  const project = await createProject({ chapters, knowledgeRecords: later.records });

  assert.deepEqual(collectKnowledgeTouches(scopeFor(project)), {
    ok: true,
    items: [
      { kind: 'acquired', at: 0, laterOrders: [4] },
      { kind: 'knowledge_update', at: 1, laterOrders: [4] },
    ],
  });
});

test('C03 忘记、半听、未知、误信都有文字依据，不因状态被滤掉', async () => {
  const chapters = mainChapters();
  const proposals = [
    { holder: '甲', content: '甲误信的说法', acquisition: 'misbelieved', belief: 'rejects', memory: 'forgot', basisQuote: '第二章正文。' },
    { holder: '乙', content: '乙只知大概', acquisition: 'unknown', belief: 'unknown', memory: 'uncertain', basisQuote: '第二章正文。' },
    { holder: '丙', content: '丙只听见半句', acquisition: 'heard', belief: 'unknown', memory: 'remembers', basisQuote: '第二章正文。' },
  ];
  let sequence = 0;
  const nextId = () => `K${++sequence}`;
  const created = applyKnowledgeChanges([], proposals, basisAt(chapters, 'H2'), 'M', nextId);
  assert.equal(created.ok, true, JSON.stringify(created));
  const followed = applyKnowledgeChanges(created.records, [{
    knowledgeId: 'K3', memory: 'forgot', basisQuote: '第四章正文。',
  }], basisAt(chapters, 'H4'), 'M', nextId);
  assert.equal(followed.ok, true, JSON.stringify(followed));
  const project = await createProject({ chapters, knowledgeRecords: followed.records });

  assert.deepEqual(collectKnowledgeTouches(scopeFor(project)), {
    ok: true,
    items: [
      { kind: 'acquired', at: 0, laterOrders: [] },
      { kind: 'acquired', at: 1, laterOrders: [] },
      { kind: 'acquired', at: 2, laterOrders: [4] },
    ],
  });
});

test('C04 同文异人：内容相同但 knowledgeId 不同，分列且后续章位各自计算', async () => {
  const chapters = mainChapters();
  let sequence = 0;
  const nextId = () => `K${++sequence}`;
  const created = applyKnowledgeChanges([], [
    { holder: '甲', content: '宝物在井里', acquisition: 'heard', basisQuote: '第二章正文。' },
    { holder: '乙', content: '宝物在井里', acquisition: 'heard', basisQuote: '第二章正文。' },
  ], basisAt(chapters, 'H2'), 'M', nextId);
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.records[0].knowledgeId, 'K1');
  assert.equal(created.records[1].knowledgeId, 'K2');
  assert.equal(created.records[0].content, created.records[1].content);
  assert.notEqual(created.records[0].holder, created.records[1].holder);
  const first = applyKnowledgeChanges(created.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '第三章正文。',
  }], basisAt(chapters, 'H3'), 'M', nextId);
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = applyKnowledgeChanges(first.records, [{
    knowledgeId: 'K2', memory: 'uncertain', basisQuote: '第四章正文。',
  }], basisAt(chapters, 'H4'), 'M', nextId);
  assert.equal(second.ok, true, JSON.stringify(second));
  const project = await createProject({ chapters, knowledgeRecords: second.records });

  assert.deepEqual(collectKnowledgeTouches(scopeFor(project)), {
    ok: true,
    items: [
      { kind: 'acquired', at: 0, laterOrders: [3] },
      { kind: 'acquired', at: 1, laterOrders: [4] },
    ],
  });
});

test('C05 同号换人：范围内 holder 变化整线 stale；截止外不追溯', async () => {
  const chapters = mainChapters();
  const records = [
    rawKnowledge({ recordId: 'K1', knowledgeId: 'K1', holder: '甲', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K2', knowledgeId: 'K1', holder: '乙', basisChapter: 'H3', previousRecordId: 'K1' }),
    rawKnowledge({ recordId: 'K3', knowledgeId: 'K1', holder: '乙', basisChapter: 'H4', previousRecordId: 'K2' }),
  ];
  const project = await createProject({ chapters, knowledgeRecords: records });

  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 })),
    { ok: false, code: 'stale' },
  );
  // 目标落在后一条 holder 上，范围内前一条已换人，同样整线 stale。
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H3', throughOrder: 4 })),
    { ok: false, code: 'stale' },
  );
  // 截止只到 H2：H3/H4 的换人不在范围内，不追溯，也不进入后续章位。
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 2 })),
    { ok: true, items: [{ kind: 'acquired', at: 0, laterOrders: [] }] },
  );
});

test('C06 异支同号：别支同号与别支持有人不借、不合并、不触发 stale', async () => {
  const chapters = [
    ...mainChapters(),
    chapter('B1', 1, '别支第一章。', 'B'),
    chapter('B2', 2, '别支第二章。', 'B'),
  ];
  const records = [
    rawKnowledge({ recordId: 'M1', knowledgeId: 'K1', holder: '甲', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'M2', knowledgeId: 'K1', holder: '甲', basisChapter: 'H3', previousRecordId: 'M1' }),
    rawKnowledge({ recordId: 'B1r', knowledgeId: 'K1', holder: '乙', branchId: 'B', basisChapter: 'B1' }),
    rawKnowledge({ recordId: 'B2r', knowledgeId: 'K1', holder: '丙', branchId: 'B', basisChapter: 'B2', previousRecordId: 'B1r' }),
  ];
  const project = await createProject({
    branches: [{ id: 'M', title: '主线' }, { id: 'B', title: '别支' }],
    chapters,
    knowledgeRecords: records,
  });

  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 })),
    { ok: true, items: [{ kind: 'acquired', at: 0, laterOrders: [3] }] },
  );
  // 别支自身的同号换人只影响别支，不与本支合并。
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { branchId: 'B', chapterId: 'B1', throughOrder: 2 })),
    { ok: false, code: 'stale' },
  );
});

test('C07 截止后：只计严格晚于目标且不晚于截止的章位，截止外换人不算冲突', async () => {
  const chapters = [...mainChapters(), chapter('H5', 5, '第五章正文。')];
  const records = [
    rawKnowledge({ recordId: 'K1', holder: '甲', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K2', holder: '乙', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K3', holder: '甲', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K1b', knowledgeId: 'K1', holder: '甲', basisChapter: 'H3', previousRecordId: 'K1' }),
    rawKnowledge({ recordId: 'K1c', knowledgeId: 'K1', holder: '甲', basisChapter: 'H4', previousRecordId: 'K1b' }),
    rawKnowledge({ recordId: 'K2b', knowledgeId: 'K2', holder: '丙', basisChapter: 'H4', previousRecordId: 'K2' }),
    rawKnowledge({ recordId: 'K3b', knowledgeId: 'K3', holder: '甲', basisChapter: 'H5', previousRecordId: 'K3' }),
  ];
  const project = await createProject({ chapters, knowledgeRecords: records });

  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 3 })),
    {
      ok: true,
      items: [
        { kind: 'acquired', at: 0, laterOrders: [3] },
        { kind: 'acquired', at: 1, laterOrders: [] },
        { kind: 'acquired', at: 2, laterOrders: [] },
      ],
    },
  );
});

test('C08 带旧修订：目标与后续的依据 revisionId 过期仍保留', async () => {
  const chapters = mainChapters();
  const oldH2 = { chapterId: 'H2', revisionId: revisionOf('旧版第二章'), quote: '第二章正文。' };
  const oldH3 = { chapterId: 'H3', revisionId: revisionOf('旧版第三章'), quote: '第三章正文。' };
  const acquired = applyKnowledgeChanges([], [{
    holder: '甲', content: '旧修订下的所知', acquisition: 'heard', basisQuote: '第二章正文。',
  }], oldH2, 'M', () => 'K1');
  assert.equal(acquired.ok, true, JSON.stringify(acquired));
  const updated = applyKnowledgeChanges(acquired.records, [{
    knowledgeId: 'K1', belief: 'doubts', basisQuote: '第三章正文。',
  }], oldH3, 'M', () => 'K2');
  assert.equal(updated.ok, true, JSON.stringify(updated));
  const project = await createProject({ chapters, knowledgeRecords: updated.records });
  assert.notEqual(project.index.chapters[1].revisionId, oldH2.revisionId);
  assert.equal(project.index.knowledgeRecords[0].basis.revisionId, oldH2.revisionId);
  assert.equal(project.index.knowledgeRecords[1].basis.revisionId, oldH3.revisionId);

  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 })),
    { ok: true, items: [{ kind: 'acquired', at: 0, laterOrders: [3] }] },
  );
});

test('C09 无关缺章与缺支线：无关身份缺依据章不影响；缺 branchId 不借', async () => {
  const chapters = mainChapters();
  const records = [
    rawKnowledge({ recordId: 'K1', holder: '甲', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K9', holder: '乙', content: '无关的事', basisChapter: 'H-missing' }),
    rawKnowledge({
      recordId: 'K1-legacy', knowledgeId: 'K1', holder: '甲', branchId: null,
      basisChapter: 'H4', previousRecordId: 'K1',
    }),
    // 缺支线的记录即使依据章就是目标章，也不借进本支的清单。
    rawKnowledge({
      recordId: 'K2-legacy', knowledgeId: 'K2', holder: '乙', branchId: null,
      basisChapter: 'H2',
    }),
  ];
  const project = await createProject({ chapters, knowledgeRecords: records });
  assert.equal(project.index.knowledgeRecords[2].branchId, undefined);

  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 })),
    { ok: true, items: [{ kind: 'acquired', at: 0, laterOrders: [] }] },
  );
});

test('C10 后续依据缺章或指向别支：目标身份线整条 stale；无关身份不受影响', async () => {
  const chapters = [
    ...mainChapters(),
    chapter('B1', 1, '别支第一章。', 'B'),
    chapter('B2', 2, '别支第二章。', 'B'),
  ];
  const branches = [{ id: 'M', title: '主线' }, { id: 'B', title: '别支' }];

  // 同支后续记录的依据章缺失。
  const acquired = applyKnowledgeChanges([], [{
    holder: '甲', content: '依据会缺', acquisition: 'heard', basisQuote: '第二章正文。',
  }], basisAt(chapters, 'H2'), 'M', () => 'K1');
  assert.equal(acquired.ok, true, JSON.stringify(acquired));
  const missingBasis = applyKnowledgeChanges(acquired.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '找不到的章。',
  }], { chapterId: 'H-missing', revisionId: revisionOf('缺章'), quote: '找不到的章。' }, 'M', () => 'K2');
  assert.equal(missingBasis.ok, true, JSON.stringify(missingBasis));
  const projectMissing = await createProject({ branches, chapters, knowledgeRecords: missingBasis.records });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(projectMissing, { chapterId: 'H2', throughOrder: 4 })),
    { ok: false, code: 'stale' },
  );

  // 同支后续记录的依据章指向别支。
  const crossBasis = applyKnowledgeChanges(acquired.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '别支第一章。',
  }], { chapterId: 'B1', revisionId: revisionOf('别支第一章。'), quote: '别支第一章。' }, 'M', () => 'K2');
  assert.equal(crossBasis.ok, true, JSON.stringify(crossBasis));
  const projectCross = await createProject({ branches, chapters, knowledgeRecords: crossBasis.records });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(projectCross, { chapterId: 'H2', throughOrder: 4 })),
    { ok: false, code: 'stale' },
  );

  // 无关身份的缺章不影响目标线。
  const unrelated = applyKnowledgeChanges([], [{
    holder: '乙', content: '无关', acquisition: 'heard', basisQuote: '找不到。',
  }], { chapterId: 'H-missing', revisionId: revisionOf('缺章'), quote: '找不到。' }, 'M', () => 'K9');
  assert.equal(unrelated.ok, true, JSON.stringify(unrelated));
  const target = applyKnowledgeChanges(unrelated.records, [{
    holder: '甲', content: '目标', acquisition: 'heard', basisQuote: '第二章正文。',
  }], basisAt(chapters, 'H2'), 'M', () => 'K1');
  assert.equal(target.ok, true, JSON.stringify(target));
  const followed = applyKnowledgeChanges(target.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '第三章正文。',
  }], basisAt(chapters, 'H3'), 'M', () => 'K2');
  assert.equal(followed.ok, true, JSON.stringify(followed));
  const projectMixed = await createProject({ branches, chapters, knowledgeRecords: followed.records });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(projectMixed, { chapterId: 'H2', throughOrder: 4 })),
    { ok: true, items: [{ kind: 'acquired', at: 1, laterOrders: [3] }] },
  );
});

test('C11 空命中：目标章缺少依据记录时返回空表；无任何记录也成功', async () => {
  const chapters = mainChapters();
  const records = [
    rawKnowledge({ recordId: 'K1', holder: '甲', basisChapter: 'H1' }),
    rawKnowledge({ recordId: 'K2', knowledgeId: 'K1', holder: '甲', basisChapter: 'H3', previousRecordId: 'K1' }),
  ];
  const project = await createProject({ chapters, knowledgeRecords: records });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 })),
    { ok: true, items: [] },
  );
  const empty = await createProject({ chapters });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(empty, { chapterId: 'H2', throughOrder: 4 })),
    { ok: true, items: [] },
  );
});

test('C12 超限：129 条目标记录 limit，128 条整', async () => {
  const chapters = [
    chapter('H1', 1, '第一章正文。'),
    chapter('H2', 2, '第二章正文。'),
    chapter('H3', 3, '第三章正文。'),
  ];
  const make = count => Array.from({ length: count }, (_, index) => rawKnowledge({
    recordId: `K${index}`, holder: `甲${index}`, content: `第${index}件事`, basisChapter: 'H2',
  }));

  const full = await createProject({ chapters, knowledgeRecords: make(128) });
  const fullResult = collectKnowledgeTouches(scopeFor(full, { chapterId: 'H2', throughOrder: 3 }));
  assert.equal(fullResult.ok, true, JSON.stringify(fullResult).slice(0, 200));
  assert.equal(fullResult.items.length, 128);
  assert.equal(fullResult.items[0].at, 0);
  assert.equal(fullResult.items[127].at, 127);

  const over = await createProject({ chapters, knowledgeRecords: make(129) });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(over, { chapterId: 'H2', throughOrder: 3 })),
    { ok: false, code: 'limit' },
  );
});

test('C13 超限：一条线 65 个后续章位 limit，64 个整', async () => {
  const chapters = Array.from({ length: 66 }, (_, index) => chapter(`H${index + 1}`, index + 1, `第${index + 1}章正文。`));
  let sequence = 0;
  const nextId = () => `K${++sequence}`;
  let applied = applyKnowledgeChanges([], [{
    holder: '甲', content: '一条很长的线', acquisition: 'heard', basisQuote: '第1章正文。',
  }], basisAt(chapters, 'H1'), 'M', nextId);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  for (let order = 2; order <= 65; order += 1) {
    applied = applyKnowledgeChanges(applied.records, [{
      knowledgeId: 'K1',
      memory: order % 2 === 0 ? 'uncertain' : 'remembers',
      basisQuote: `第${order}章正文。`,
    }], basisAt(chapters, `H${order}`), 'M', nextId);
    assert.equal(applied.ok, true, JSON.stringify(applied));
  }
  const at64 = await createProject({ chapters, knowledgeRecords: applied.records });
  const result64 = collectKnowledgeTouches(scopeFor(at64, { chapterId: 'H1', throughOrder: 65 }));
  assert.equal(result64.ok, true, JSON.stringify(result64).slice(0, 200));
  assert.deepEqual(result64.items, [{
    kind: 'acquired',
    at: 0,
    laterOrders: Array.from({ length: 64 }, (_, index) => index + 2),
  }]);

  const extra = applyKnowledgeChanges(applied.records, [{
    knowledgeId: 'K1', memory: 'forgot', basisQuote: '第66章正文。',
  }], basisAt(chapters, 'H66'), 'M', nextId);
  assert.equal(extra.ok, true, JSON.stringify(extra));
  const at65 = await createProject({ chapters, knowledgeRecords: extra.records });
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(at65, { chapterId: 'H1', throughOrder: 66 })),
    { ok: false, code: 'limit' },
  );
});

test('C14 范围不符 scope：支线、目标、截止章序必须真实存在且同支', async () => {
  const chapters = [
    ...mainChapters(),
    chapter('B1', 1, '别支第一章。', 'B'),
    chapter('B5', 5, '别支第五章。', 'B'),
  ];
  const branches = [{ id: 'M', title: '主线' }, { id: 'B', title: '别支' }];
  const project = await createProject({ branches, chapters });

  assert.deepEqual(collectKnowledgeTouches(scopeFor(project, { branchId: 'ghost' })), { ok: false, code: 'scope' });
  assert.deepEqual(collectKnowledgeTouches(scopeFor(project, { chapterId: 'H-missing' })), { ok: false, code: 'scope' });
  assert.deepEqual(collectKnowledgeTouches(scopeFor(project, { chapterId: 'B1' })), { ok: false, code: 'scope' });
  // 截止章序 5 只在别支存在，本支不存在。
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 5 })),
    { ok: false, code: 'scope' },
  );
  // 截止早于目标。
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 1 })),
    { ok: false, code: 'scope' },
  );
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H4', throughOrder: 3 })),
    { ok: false, code: 'scope' },
  );
  // 目标章 id 重复：目标不唯一。
  const duplicateTarget = {
    ...project.index,
    chapters: [
      ...project.index.chapters,
      { ...project.index.chapters[1], id: 'H2', order: 9, file: 'book/M/009.md' },
    ],
  };
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { index: duplicateTarget })),
    { ok: false, code: 'scope' },
  );
  // 截止章序在本支重号：截止边界不唯一。
  const duplicateCutoff = {
    ...project.index,
    chapters: [
      ...project.index.chapters,
      { ...project.index.chapters[3], id: 'H4b', order: 4, file: 'book/M/004b.md' },
    ],
  };
  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { index: duplicateCutoff })),
    { ok: false, code: 'scope' },
  );
});

test('C15 结构非法 invalid：scope 形状、键、原型、访问器、符号与字段类型', async () => {
  const chapters = mainChapters();
  const project = await createProject({
    chapters,
    knowledgeRecords: [rawKnowledge({ recordId: 'K1', holder: '甲', basisChapter: 'H2' })],
  });
  const good = scopeFor(project);

  const missingLedger = { index: good.index, branchId: 'M', chapterId: 'H2', throughOrder: 4 };
  const extraKey = { ...good, extra: 1 };
  const symbolKey = { ...good, [Symbol('extra')]: 1 };
  const customProto = Object.assign(Object.create({ extra: 1 }), { ...good });
  const hiddenExtra = { ...good };
  Object.defineProperty(hiddenExtra, 'hidden', { value: 1, enumerable: false });
  const getterScope = {};
  Object.defineProperties(getterScope, {
    index: { value: good.index, enumerable: true },
    ledger: { value: null, enumerable: true },
    branchId: { get() { throw new Error('访问器不应被调用'); }, enumerable: true },
    chapterId: { value: 'H2', enumerable: true },
    throughOrder: { value: 4, enumerable: true },
  });

  const badShapes = [
    ['null', null], ['undefined', undefined], ['数字', 1], ['字符串', 'x'], ['布尔', true],
    ['数组', []], ['函数', () => {}], ['缺键', missingLedger], ['多余键', extraKey],
    ['symbol 键', symbolKey], ['自定义原型', customProto], ['非枚举多余键', hiddenExtra],
    ['访问器', getterScope],
  ];
  for (const [label, value] of badShapes) {
    assert.deepEqual(collectKnowledgeTouches(value), { ok: false, code: 'invalid' }, label);
  }

  const badFields = [
    ['支线前空白', { ...good, branchId: ' M' }],
    ['支线换行', { ...good, branchId: 'M\n' }],
    ['支线行分隔', { ...good, branchId: 'M\u2028' }],
    ['支线过长', { ...good, branchId: 'M'.repeat(201) }],
    ['支线空', { ...good, branchId: '' }],
    ['支线类型', { ...good, branchId: 7 }],
    ['目标后空白', { ...good, chapterId: 'H2 ' }],
    ['目标控制字符', { ...good, chapterId: 'H\u0000' }],
    ['目标过长', { ...good, chapterId: 'H'.repeat(201) }],
    ['目标类型', { ...good, chapterId: null }],
    ['截止为零', { ...good, throughOrder: 0 }],
    ['截止为负', { ...good, throughOrder: -1 }],
    ['截止小数', { ...good, throughOrder: 1.5 }],
    ['截止 NaN', { ...good, throughOrder: Number.NaN }],
    ['截止无穷', { ...good, throughOrder: Number.POSITIVE_INFINITY }],
    ['截止字符串', { ...good, throughOrder: '2' }],
    ['index 为 null', { ...good, index: null }],
    ['index 为数组', { ...good, index: [] }],
    ['index 为字符串', { ...good, index: 'index' }],
    ['index 空对象', { ...good, index: Object.create(null) }],
    ['ledger 为 undefined', { ...good, ledger: undefined }],
    ['ledger 为数组', { ...good, ledger: [] }],
    ['ledger 为字符串', { ...good, ledger: 'ledger' }],
  ];
  for (const [label, value] of badFields) {
    assert.deepEqual(collectKnowledgeTouches(value), { ok: false, code: 'invalid' }, label);
  }

  // 坏读取（抛异常）也只给固定码，不把异常文本透出。
  const throwingProxy = new Proxy(good, {
    ownKeys() { throw new Error('boom-proxy'); },
  });
  const proxyResult = collectKnowledgeTouches(throwingProxy);
  assert.deepEqual(proxyResult, { ok: false, code: 'invalid' });
  assert.equal(JSON.stringify(proxyResult).includes('boom'), false);

  const indexWithGetter = { ...good.index };
  Object.defineProperty(indexWithGetter, 'chapters', {
    get() { throw new Error('boom-chapters'); }, enumerable: true, configurable: true,
  });
  const getterResult = collectKnowledgeTouches({ ...good, index: indexWithGetter });
  assert.deepEqual(getterResult, { ok: false, code: 'invalid' });
  assert.equal(JSON.stringify(getterResult).includes('boom'), false);

  // C 不读台账内部：ledger 内带抛异常访问器也不影响本线。
  const spookyLedger = {};
  Object.defineProperty(spookyLedger, 'lines', {
    get() { throw new Error('ledger 不应被读取'); }, enumerable: true,
  });
  assert.deepEqual(collectKnowledgeTouches({ ...good, ledger: spookyLedger }), {
    ok: true,
    items: [{ kind: 'acquired', at: 0, laterOrders: [] }],
  });
});

test('C16 结构非法 invalid：索引数组空洞、章/支线/记录字段', async () => {
  const chapters = mainChapters();
  const project = await createProject({
    chapters,
    knowledgeRecords: [
      rawKnowledge({ recordId: 'K1', holder: '甲', basisChapter: 'H2' }),
      rawKnowledge({ recordId: 'K2', knowledgeId: 'K1', holder: '甲', basisChapter: 'H3', previousRecordId: 'K1' }),
    ],
  });
  const good = scopeFor(project);
  const index = project.index;
  const records = index.knowledgeRecords;

  const holeyChapters = index.chapters.slice();
  delete holeyChapters[1];
  const holeyRecords = records.slice();
  delete holeyRecords[0];

  const badIndexes = [
    // 章与支线数组
    { ...index, chapters: {} },
    { ...index, chapters: undefined },
    { ...index, chapters: holeyChapters },
    { ...index, chapters: index.chapters.map((item, position) => (position === 0 ? { ...item, order: 0 } : item)) },
    { ...index, chapters: index.chapters.map((item, position) => (position === 0 ? { ...item, order: '1' } : item)) },
    { ...index, chapters: index.chapters.map((item, position) => (position === 0 ? { ...item, id: ' H1' } : item)) },
    { ...index, chapters: index.chapters.map((item, position) => (position === 0 ? { ...item, id: 'H'.repeat(201) } : item)) },
    { ...index, chapters: index.chapters.map((item, position) => (position === 0 ? { ...item, branchId: '' } : item)) },
    { ...index, chapters: [...index.chapters, null] },
    { ...index, branches: undefined },
    { ...index, branches: [{ ...index.branches[0], id: ' M' }] },
    { ...index, branches: [{ ...index.branches[0], id: 'B'.repeat(201) }] },
    { ...index, branches: [null] },
    // 知识记录数组与字段
    { ...index, knowledgeRecords: undefined },
    { ...index, knowledgeRecords: holeyRecords },
    { ...index, knowledgeRecords: [null] },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, knowledgeId: '' })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, knowledgeId: ' K1' })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, knowledgeId: 'K'.repeat(201) })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, holder: '甲'.repeat(81) })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, holder: '甲\n' })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, branchId: ' M' })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, branchId: null })) },
    {
      ...index,
      knowledgeRecords: replaceAt(records, 0, item => {
        const { basis, ...rest } = item;
        return rest;
      }),
    },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, basis: [] })) },
    { ...index, knowledgeRecords: replaceAt(records, 0, item => ({ ...item, basis: { ...item.basis, chapterId: '' } })) },
    { ...index, knowledgeRecords: replaceAt(records, 1, item => ({ ...item, previousRecordId: ' K1' })) },
    { ...index, knowledgeRecords: replaceAt(records, 1, item => ({ ...item, previousRecordId: '' })) },
    { ...index, knowledgeRecords: replaceAt(records, 1, item => ({ ...item, previousRecordId: 'P'.repeat(201) })) },
    {
      ...index,
      knowledgeRecords: replaceAt(records, 0, item => {
        const copy = { ...item };
        Object.defineProperty(copy, 'knowledgeId', {
          get() { throw new Error('boom-knowledge'); }, enumerable: true,
        });
        return copy;
      }),
    },
    {
      ...index,
      knowledgeRecords: replaceAt(records, 0, item => {
        const basisCopy = { ...item.basis };
        Object.defineProperty(basisCopy, 'chapterId', {
          get() { throw new Error('boom-basis'); }, enumerable: true,
        });
        return { ...item, basis: basisCopy };
      }),
    },
  ];
  for (const badIndex of badIndexes) {
    const result = collectKnowledgeTouches({ ...good, index: badIndex });
    assert.deepEqual(result, { ok: false, code: 'invalid' });
    assert.equal(JSON.stringify(result).includes('boom'), false);
  }
});

test('C17 不泄露：成功仅三键、失败仅固定码，不回显正文、人名、编号或引句', async () => {
  const chapters = mainChapters();
  const project = await createProject({
    chapters,
    knowledgeRecords: [
      rawKnowledge({
        recordId: 'R-秘密-1', knowledgeId: 'K-秘密-2', holder: '甲-秘密',
        content: '内容-秘密', basisChapter: 'H2', basisQuote: '引句-秘密',
      }),
      rawKnowledge({
        recordId: 'R-秘密-3', knowledgeId: 'K-秘密-2', holder: '甲-秘密',
        content: '内容-秘密', basisChapter: 'H4', basisQuote: '引句-秘密', previousRecordId: 'R-秘密-1',
      }),
    ],
  });
  const result = collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 }));
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result), ['ok', 'items']);
  assert.equal(result.items.length, 1);
  assert.deepEqual(Object.keys(result.items[0]), ['kind', 'at', 'laterOrders']);
  assert.deepEqual(result, { ok: true, items: [{ kind: 'acquired', at: 0, laterOrders: [4] }] });
  const text = JSON.stringify(result);
  for (const secret of ['秘密', 'R-', 'K-', '甲-', '内容', '引句', 'H2', 'H4']) {
    assert.equal(text.includes(secret), false, `结果不应回显 ${secret}`);
  }

  const staleProject = await createProject({
    chapters,
    knowledgeRecords: [
      rawKnowledge({ recordId: 'R-秘密-1', knowledgeId: 'K-秘密-2', holder: '甲-秘密', basisChapter: 'H2' }),
      rawKnowledge({
        recordId: 'R-秘密-3', knowledgeId: 'K-秘密-2', holder: '乙-秘密',
        basisChapter: 'H3', previousRecordId: 'R-秘密-1',
      }),
    ],
  });
  const stale = collectKnowledgeTouches(scopeFor(staleProject, { chapterId: 'H2', throughOrder: 4 }));
  assert.deepEqual(stale, { ok: false, code: 'stale' });
  assert.deepEqual(Object.keys(stale), ['ok', 'code']);
  assert.equal(JSON.stringify(stale).includes('秘密'), false);

  const wrong = collectKnowledgeTouches(scopeFor(project, { chapterId: 'H-秘密-9', throughOrder: 4 }));
  assert.deepEqual(wrong, { ok: false, code: 'scope' });
  assert.deepEqual(Object.keys(wrong), ['ok', 'code']);
  assert.equal(JSON.stringify(wrong).includes('秘密'), false);
});

test('C18 不改输入、结果数组互不共享：冻结输入可调用，逐项数组独立', async () => {
  const chapters = mainChapters();
  const records = [
    rawKnowledge({ recordId: 'K1', holder: '甲', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K1u', knowledgeId: 'K1', holder: '甲', basisChapter: 'H2', previousRecordId: 'K1' }),
    rawKnowledge({ recordId: 'K1v', knowledgeId: 'K1', holder: '甲', basisChapter: 'H4', previousRecordId: 'K1u' }),
  ];
  const project = await createProject({ chapters, knowledgeRecords: records });
  const rawSnapshot = JSON.stringify(project.raw);
  const ledger = { version: 1, projectId: 'P11', lines: [] };
  const scope = deepFreeze(scopeFor(project, { ledger }));
  const scopeSnapshot = JSON.stringify(scope);

  const result = collectKnowledgeTouches(scope);
  assert.deepEqual(result, {
    ok: true,
    items: [
      { kind: 'acquired', at: 0, laterOrders: [4] },
      { kind: 'knowledge_update', at: 1, laterOrders: [4] },
    ],
  });
  assert.notEqual(result.items[0].laterOrders, result.items[1].laterOrders);
  result.items[0].laterOrders.push(99);
  assert.deepEqual(result.items[1].laterOrders, [4]);
  assert.equal(JSON.stringify(scope), scopeSnapshot);
  assert.equal(JSON.stringify(project.raw), rawSnapshot);

  const again = collectKnowledgeTouches(scope);
  assert.deepEqual(again, {
    ok: true,
    items: [
      { kind: 'acquired', at: 0, laterOrders: [4] },
      { kind: 'knowledge_update', at: 1, laterOrders: [4] },
    ],
  });
  assert.notEqual(again.items, result.items);
  assert.notEqual(again.items[0].laterOrders, result.items[0].laterOrders);
  assert.equal(JSON.stringify(scope), scopeSnapshot);
  assert.equal(JSON.stringify(project.raw), rawSnapshot);
});

test('C19 原表下标与真实章序：章节乱序仍按 order，后续章位去重升序，记录按原序输出', async () => {
  const chapters = [
    chapter('H4', 4, '第四章正文。'),
    chapter('H2', 2, '第二章正文。'),
    chapter('H3', 3, '第三章正文。'),
  ];
  const records = [
    rawKnowledge({ recordId: 'K2', holder: '乙', content: '乙的事', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K1x', knowledgeId: 'K1', holder: '甲', content: '甲的事', basisChapter: 'H4' }),
    rawKnowledge({ recordId: 'K1', knowledgeId: 'K1', holder: '甲', content: '甲的事', basisChapter: 'H2' }),
    rawKnowledge({ recordId: 'K2b', knowledgeId: 'K2', holder: '乙', content: '乙的事', basisChapter: 'H4', previousRecordId: 'K2' }),
    rawKnowledge({ recordId: 'K1a', knowledgeId: 'K1', holder: '甲', content: '甲的事', basisChapter: 'H3', previousRecordId: 'K1' }),
    rawKnowledge({ recordId: 'K1b', knowledgeId: 'K1', holder: '甲', content: '甲的事', basisChapter: 'H3', previousRecordId: 'K1a' }),
    rawKnowledge({ recordId: 'K1c', knowledgeId: 'K1', holder: '甲', content: '甲的事', basisChapter: 'H4', previousRecordId: 'K1b' }),
  ];
  const project = await createProject({ chapters, knowledgeRecords: records });

  assert.deepEqual(
    collectKnowledgeTouches(scopeFor(project, { chapterId: 'H2', throughOrder: 4 })),
    {
      ok: true,
      items: [
        { kind: 'acquired', at: 0, laterOrders: [4] },
        { kind: 'acquired', at: 2, laterOrders: [3, 4] },
      ],
    },
  );
});
