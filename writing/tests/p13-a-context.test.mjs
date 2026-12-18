/**
 * 并行 13｜A 主控：readReturnContext 的真实行为测试。
 *
 * 每个用例都在 Node 内建临时目录里建立真实章文件与 project.json，经真实
 * workspace.readText、真实 SHA-256、真实 parseProjectIndex 与真实 I/K/R/D
 * 四条领域线调用；不读任务附件、真实作品、真实会话、其它工作树或验收材料。
 *
 * 覆盖：四线同章与分章、截止 3/4 的起点与末项、未请求栏、同一人多条入口、
 * 关系单向与不同面向、承诺结清与 doneBy 第三人、过期依据与断链、missing/
 * multiple/重叠、结构非法零读取、getter 不触发、请求突变、冻结输入、调用中
 * 切根/会话/工作区、固定方法 this、索引第二次读取漂移、端口异常、坏索引、
 * 缺失旧表与旧投影、链长 32/33、不同章 64/65、1,000,000 单元边界、257 章
 * 真实章文件工程、projectDir 省略/空串/嵌套、原始记录裁边与忽略无关内容、
 * 路径安全、零写回、结果独立与不缓存。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { readReturnContext } from '../dist/application/return-context.js';

const INDEX_REL = '.writing/project.json';
const OLD_REV = `sha256:${'0'.repeat(64)}`;

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const pathIn = (root, rel) => join(root, ...rel.split('/'));

async function writeText(root, rel, text) {
  const file = pathIn(root, rel);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

async function listFiles(root, base = '') {
  const out = [];
  const entries = await readdir(pathIn(root, base), { withFileTypes: true });
  for (const entry of entries) {
    const rel = base === '' ? entry.name : `${base}/${entry.name}`;
    if (entry.isDirectory()) out.push(...await listFiles(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

async function hashTree(root) {
  const result = {};
  for (const rel of await listFiles(root)) {
    result[rel] = `sha256:${createHash('sha256').update(await readFile(pathIn(root, rel))).digest('hex')}`;
  }
  return result;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function makeHarness(root, options = {}) {
  const reads = [];
  const calls = { read: 0, hash: 0 };
  const api = { root, reads, calls, workspace: null, deps: null, ctx: null };
  const workspace = {
    rootDisplay: root,
    marker: 'ws-original',
    async readText(relPath) {
      if (this === undefined || this === null || this.marker !== 'ws-original') throw new Error('readText lost this');
      calls.read += 1;
      reads.push(relPath);
      if (options.onRead) {
        const custom = await options.onRead(relPath, calls, api);
        if (custom !== undefined) return custom;
      }
      try {
        const text = await readFile(pathIn(this.rootDisplay, relPath), 'utf8');
        return { ok: true, text };
      } catch (error) {
        if (error && error.code === 'ENOENT') return { ok: false, code: 'not_found', message: 'missing' };
        if (error && error.code === 'EISDIR') return { ok: false, code: 'not_a_file', message: 'directory' };
        return { ok: false, code: 'io', message: 'io' };
      }
    },
  };
  const hasher = {
    marker: 'hasher-original',
    async sha256(text) {
      if (this === undefined || this === null || this.marker !== 'hasher-original') throw new Error('sha256 lost this');
      calls.hash += 1;
      if (options.onHash) {
        const custom = await options.onHash(text, calls, api);
        if (custom !== undefined) return custom;
      }
      return sha(text);
    },
  };
  api.workspace = workspace;
  api.deps = { hasher };
  api.ctx = { sessionId: 'session-p13', workspace };
  return api;
}

function chapterSpecs(texts, { branchId = 'M', dir = 'book', idPrefix = 'H', orderStart = 1 } = {}) {
  return texts.map((text, index) => {
    const order = orderStart + index;
    return { id: `${idPrefix}${order}`, branchId, order, file: `${dir}/${order}.md`, text };
  });
}

async function createProject(t, options = {}) {
  const wsRoot = await mkdtemp(join(tmpdir(), 'p13-a-'));
  t.after(() => rm(wsRoot, { recursive: true, force: true }));
  const projectDir = options.projectDir ?? '.';
  const prefix = projectDir === '.' ? '' : `${projectDir}/`;
  const branches = options.branches ?? [{ id: 'M', title: 'Main', dir: 'book' }];
  const index = {
    version: 4,
    projectId: options.projectId ?? 'P13',
    title: 'S13',
    branches,
    chapters: [],
    storyState: options.storyState ?? [],
  };
  for (const spec of options.chapters ?? []) {
    await writeText(wsRoot, `${prefix}${spec.file}`, spec.text);
    index.chapters.push({
      id: spec.id,
      branchId: spec.branchId,
      order: spec.order,
      title: spec.title ?? spec.id,
      file: spec.file,
      revisionId: spec.revisionId ?? sha(spec.text),
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00Z',
    });
  }
  for (const [rel, text] of Object.entries(options.files ?? {})) {
    await writeText(wsRoot, `${prefix}${rel}`, text);
  }
  if (typeof options.records === 'function') Object.assign(index, options.records(index));
  else if (options.records !== undefined) Object.assign(index, options.records);
  for (const key of options.omit ?? []) delete index[key];
  if (options.patch) options.patch(index);
  await writeText(wsRoot, `${prefix}${INDEX_REL}`, options.indexText ?? JSON.stringify(index, null, 2));
  const harness = makeHarness(wsRoot, options.harness);
  return { wsRoot, prefix, index, chapters: index.chapters, harness };
}

function chapterByOrder(index, order, branchId = 'M') {
  const chapter = index.chapters.find(candidate => candidate.branchId === branchId && candidate.order === order);
  assert.ok(chapter, `缺少合成章节 ${branchId}#${order}`);
  return chapter;
}

function signalRec(index, { kind = 'feeling', order = 1, quote, actor = 'P01', branchId = 'M' } = {}) {
  const chapter = chapterByOrder(index, order, branchId);
  return {
    kind,
    actor,
    branchId,
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
  };
}

function knowledgeRec(index, {
  recordId,
  knowledgeId = recordId,
  order = 2,
  quote,
  holder = 'P01',
  acquisition = 'told',
  belief = 'unknown',
  memory = 'remembers',
  previousRecordId,
  branchId = 'M',
  content = '合成认知',
} = {}) {
  const chapter = chapterByOrder(index, order, branchId);
  return {
    branchId,
    recordId,
    kind: 'knowledge',
    knowledgeId,
    holder,
    content,
    acquisition,
    belief,
    memory,
    topics: [],
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function relationshipRec(index, {
  recordId,
  relationshipId = recordId,
  order = 2,
  quote,
  holder = 'P01',
  target = 'P02',
  aspect = 'affection',
  change = '合成变化',
  cause = '合成原因',
  knownByTarget = 'unknown',
  targetKnown,
  causeChapterId,
  previousRecordId,
  branchId = 'M',
} = {}) {
  const chapter = chapterByOrder(index, order, branchId);
  return {
    branchId,
    recordId,
    kind: 'relationship',
    relationshipId,
    holder,
    target,
    aspect,
    change,
    cause,
    ...(causeChapterId === undefined ? {} : { causeChapterId }),
    knownByTarget,
    ...(targetKnown === undefined ? {} : { targetKnown }),
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function promiseRec(index, {
  recordId,
  promiseId = recordId,
  order = 2,
  quote,
  promiseKind = 'assignment',
  promisor = 'P01',
  promisee = 'P02',
  content = '合成待办',
  status = 'open',
  doneBy,
  previousRecordId,
  branchId = 'M',
} = {}) {
  const chapter = chapterByOrder(index, order, branchId);
  return {
    branchId,
    recordId,
    kind: 'promise',
    promiseId,
    promiseKind,
    promisor,
    promisee,
    content,
    status,
    ...(doneBy === undefined ? {} : { doneBy }),
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function holdingRec(index, { recordId, order = 1, quote = '第一行', subject = '合成物件', branchId = 'M' } = {}) {
  const chapter = chapterByOrder(index, order, branchId);
  return {
    branchId,
    recordId,
    kind: 'holding',
    holdingId: recordId,
    subject,
    subjectKind: 'item',
    changes: { state: '合成状态' },
    basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
  };
}

/** 四线共用的合成工程：H1 两句、H2 起点、H3 无关、H4 更新、H5 截止后无关。 */
async function canonicalProject(t) {
  const chapters = chapterSpecs([
    '第一行\nSIG-I\nSIG-F\n',
    '第二行\nKN\nRE\nOB\n',
    '第三行\nRE3\nKN3\nOB3\n',
    '第四行\nKN4\nRE4\nOB4\n',
    '第五行\nFUT\n',
  ]);
  return createProject(t, {
    chapters,
    records: index => ({
      knowledgeRecords: [
        knowledgeRec(index, { recordId: 'k1', knowledgeId: 'K-13', order: 4, quote: 'KN4', previousRecordId: 'k0', belief: 'rejects', memory: 'forgot' }),
        knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-13', order: 2, quote: 'KN', belief: 'doubts', memory: 'remembers' }),
        knowledgeRec(index, { recordId: 'kx', knowledgeId: 'K-14', order: 2, quote: '第二行', memory: 'uncertain' }),
      ],
      relationshipRecords: [
        relationshipRec(index, { recordId: 'rr', relationshipId: 'R-99', order: 2, quote: 'RE', holder: 'P02', target: 'P01' }),
        relationshipRec(index, { recordId: 'r0', relationshipId: 'R-13', order: 2, quote: 'RE' }),
        relationshipRec(index, { recordId: 'r1', relationshipId: 'R-13', order: 4, quote: 'RE4', previousRecordId: 'r0', knownByTarget: 'yes', targetKnown: '知道了一点' }),
        relationshipRec(index, { recordId: 'ra', relationshipId: 'R-14', order: 2, quote: '第二行', aspect: 'trust' }),
      ],
      storyRecords: [
        holdingRec(index, { recordId: 'hold0', order: 1, quote: '第一行' }),
        promiseRec(index, { recordId: 'd0', promiseId: 'D-13', order: 2, quote: 'OB' }),
        holdingRec(index, { recordId: 'hold1', order: 3, quote: '第三行' }),
        promiseRec(index, { recordId: 'd1', promiseId: 'D-13', order: 4, quote: 'OB4', previousRecordId: 'd0', status: 'fulfilled', doneBy: 'P03' }),
        promiseRec(index, { recordId: 'dx', promiseId: 'D-14', order: 2, quote: '第二行', promisee: 'P01', status: 'waived' }),
      ],
    }),
  });
}

function canonicalSignals(index) {
  return [
    signalRec(index, { kind: 'feeling', order: 1, quote: 'SIG-F' }),
    signalRec(index, { kind: 'intention', order: 1, quote: 'SIG-I' }),
  ];
}

function canonicalInput(index, throughOrder) {
  return {
    projectId: 'P13',
    branchId: 'M',
    throughOrder,
    actor: 'P01',
    signals: canonicalSignals(index),
    knowledgeId: 'K-13',
    relationshipId: 'R-13',
    promiseId: 'D-13',
  };
}

function expectedAt(throughOrder) {
  const signals = [
    { kind: 'feeling', at: { order: 1, line: 3 } },
    { kind: 'intention', at: { order: 1, line: 2 } },
  ];
  if (throughOrder === 3) {
    return {
      ok: true,
      throughOrder: 3,
      signals,
      knowledge: { acquisition: 'told', belief: 'doubts', memory: 'remembers', first: { order: 2, line: 2 }, latest: { order: 2, line: 2 } },
      relationship: { aspect: 'affection', knownByTarget: 'unknown', first: { order: 2, line: 3 }, latest: { order: 2, line: 3 } },
      obligation: { promiseKind: 'assignment', role: 'promisor', status: 'open', first: { order: 2, line: 4 }, latest: { order: 2, line: 4 } },
    };
  }
  return {
    ok: true,
    throughOrder: 4,
    signals,
    knowledge: { acquisition: 'told', belief: 'rejects', memory: 'forgot', first: { order: 2, line: 2 }, latest: { order: 4, line: 2 } },
    relationship: { aspect: 'affection', knownByTarget: 'yes', first: { order: 2, line: 3 }, latest: { order: 4, line: 3 } },
    obligation: { promiseKind: 'assignment', role: 'promisor', status: 'fulfilled', first: { order: 2, line: 4 }, latest: { order: 4, line: 4 } },
  };
}

test('A：四线同章与分章汇合，截止 3 的精确输出，读数=2+命中不同章数', async t => {
  const project = await canonicalProject(t);
  const result = await readReturnContext(project.harness.deps, project.harness.ctx, canonicalInput(project.index, 3));
  assert.deepEqual(result, expectedAt(3));
  assert.deepEqual(Object.keys(result), ['ok', 'throughOrder', 'signals', 'knowledge', 'relationship', 'obligation']);
  assert.deepEqual(project.harness.reads, [INDEX_REL, 'book/1.md', 'book/2.md', INDEX_REL]);
  assert.equal(project.harness.calls.hash, 2);
});

test('A：截止 4 回看旧章起点与链末项，后来状态不改写起点，公共章只读一次', async t => {
  const project = await canonicalProject(t);
  const result = await readReturnContext(project.harness.deps, project.harness.ctx, canonicalInput(project.index, 4));
  assert.deepEqual(result, expectedAt(4));
  assert.deepEqual(project.harness.reads, [INDEX_REL, 'book/1.md', 'book/2.md', 'book/4.md', INDEX_REL]);
  assert.equal(project.harness.calls.hash, 3);
});

test('A：只请求 I 时未请求栏为 []/null；缺旧事件表不影响只标打算与感受的请求', async t => {
  const chapters = chapterSpecs(['甲\n乙\n', '丙\n']);
  const project = await createProject(t, { chapters });
  const input = {
    projectId: 'P13',
    branchId: 'M',
    throughOrder: 2,
    actor: 'P01',
    signals: [signalRec(project.index, { kind: 'intention', order: 1, quote: '乙' })],
  };
  const result = await readReturnContext(project.harness.deps, project.harness.ctx, input);
  assert.deepEqual(result, {
    ok: true,
    throughOrder: 2,
    signals: [{ kind: 'intention', at: { order: 1, line: 2 } }],
    knowledge: null,
    relationship: null,
    obligation: null,
  });
  assert.deepEqual(project.harness.reads, [INDEX_REL, 'book/1.md', INDEX_REL]);
});

test('A：同一人多条入口只回报所请求一条；反向关系与同一对人不同面向都不拼入', async t => {
  const project = await canonicalProject(t);
  const { deps, ctx, reads } = project.harness;
  const base = { projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01' };

  const k13 = await readReturnContext(deps, ctx, { ...base, knowledgeId: 'K-13' });
  assert.deepEqual(k13, {
    ok: true,
    throughOrder: 3,
    signals: [],
    knowledge: { acquisition: 'told', belief: 'doubts', memory: 'remembers', first: { order: 2, line: 2 }, latest: { order: 2, line: 2 } },
    relationship: null,
    obligation: null,
  });

  const k14 = await readReturnContext(deps, ctx, { ...base, knowledgeId: 'K-14' });
  assert.deepEqual(k14.knowledge, { acquisition: 'told', belief: 'unknown', memory: 'uncertain', first: { order: 2, line: 1 }, latest: { order: 2, line: 1 } });

  const r13 = await readReturnContext(deps, ctx, { ...base, relationshipId: 'R-13' });
  assert.deepEqual(r13, {
    ok: true,
    throughOrder: 3,
    signals: [],
    knowledge: null,
    relationship: { aspect: 'affection', knownByTarget: 'unknown', first: { order: 2, line: 3 }, latest: { order: 2, line: 3 } },
    obligation: null,
  });

  const r14 = await readReturnContext(deps, ctx, { ...base, relationshipId: 'R-14' });
  assert.deepEqual(r14.relationship, { aspect: 'trust', knownByTarget: 'unknown', first: { order: 2, line: 1 }, latest: { order: 2, line: 1 } });

  const before = reads.length;
  const r99 = await readReturnContext(deps, ctx, { ...base, relationshipId: 'R-99' });
  assert.deepEqual(r99, { ok: false, code: 'scope' });
  assert.equal(reads.length - before, 1, '非本人方向：只读索引即 scope');
});

test('A：承诺结清、受诺方角色、第三人 doneBy 不算、两端同为本人 stale', async t => {
  const project = await canonicalProject(t);
  const { deps, ctx, reads } = project.harness;
  const base = { projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01' };

  const at3 = await readReturnContext(deps, ctx, { ...base, promiseId: 'D-13' });
  assert.deepEqual(at3.obligation, { promiseKind: 'assignment', role: 'promisor', status: 'open', first: { order: 2, line: 4 }, latest: { order: 2, line: 4 } });

  const at4 = await readReturnContext(deps, ctx, { ...base, throughOrder: 4, promiseId: 'D-13' });
  assert.deepEqual(at4.obligation, { promiseKind: 'assignment', role: 'promisor', status: 'fulfilled', first: { order: 2, line: 4 }, latest: { order: 4, line: 4 } });

  const asPromisee = await readReturnContext(deps, ctx, { ...base, actor: 'P02', promiseId: 'D-13' });
  assert.deepEqual(asPromisee.obligation, { promiseKind: 'assignment', role: 'promisee', status: 'open', first: { order: 2, line: 4 }, latest: { order: 2, line: 4 } });

  const before = reads.length;
  const third = await readReturnContext(deps, ctx, { ...base, actor: 'P03', promiseId: 'D-13' });
  assert.deepEqual(third, { ok: false, code: 'scope' });
  assert.equal(reads.length - before, 1, '第三人 doneBy 不算角色：只读索引即 scope');

  const both = await readReturnContext(deps, ctx, { ...base, promiseId: 'D-14' });
  assert.deepEqual(both, { ok: false, code: 'stale' });

  const waived = await readReturnContext(deps, ctx, { ...base, actor: 'P02', promiseId: 'D-14' });
  assert.deepEqual(waived, { ok: false, code: 'scope' });
});

test('A：过期依据（哈希不符/旧修订/错支）与断链 stale，不返回部分结果', async t => {
  // a) 索引与依据仍在，但正文章文件已被改写：LF 实算摘要不符。
  const fileChanged = await canonicalProject(t);
  await writeText(fileChanged.wsRoot, 'book/2.md', '第二行\nKN\nRE\nOB\n改写\n');
  const r1 = await readReturnContext(fileChanged.harness.deps, fileChanged.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01', knowledgeId: 'K-13',
  });
  assert.deepEqual(r1, { ok: false, code: 'stale' });
  assert.deepEqual(fileChanged.harness.reads, [INDEX_REL, 'book/2.md']);

  // b) 记录自身 basis.revisionId 是旧修订：K 线在读取正文前即 stale，读数只有索引。
  const staleRevision = await createProject(t, {
    chapters: chapterSpecs(['甲\n', '乙\n']),
    records: index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.basis.revisionId = OLD_REV;
      return { knowledgeRecords: [record] };
    },
  });
  const r2 = await readReturnContext(staleRevision.harness.deps, staleRevision.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01', knowledgeId: 'K-1',
  });
  assert.deepEqual(r2, { ok: false, code: 'stale' });
  assert.equal(staleRevision.harness.reads.length, 1);

  // c) 记录支线是 M，但 basis 章实际属于 N：错支 stale，且 A 不读该章。
  const branches = [
    { id: 'M', title: 'Main', dir: 'book' },
    { id: 'N', title: 'Side', dir: 'other' },
  ];
  const chapters = [
    ...chapterSpecs(['甲\n', '乙\n'], { branchId: 'M', dir: 'book', idPrefix: 'H' }),
    ...chapterSpecs(['丙\n'], { branchId: 'N', dir: 'other', idPrefix: 'N' }),
  ];
  const wrongBranch = await createProject(t, {
    branches,
    chapters,
    records: index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      const side = chapterByOrder(index, 1, 'N');
      record.basis = { chapterId: side.id, revisionId: side.revisionId, quote: '丙' };
      return { knowledgeRecords: [record] };
    },
  });
  const r3 = await readReturnContext(wrongBranch.harness.deps, wrongBranch.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01', knowledgeId: 'K-1',
  });
  assert.deepEqual(r3, { ok: false, code: 'stale' });
  assert.equal(wrongBranch.harness.reads.length, 1);

  // d) 断链：previousRecordId 指向不存在的记录。
  const broken = await createProject(t, {
    chapters: chapterSpecs(['甲\n', '乙\n', '丙\n']),
    records: index => ({
      knowledgeRecords: [
        knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' }),
        knowledgeRec(index, { recordId: 'k1', knowledgeId: 'K-1', order: 3, quote: '丙', previousRecordId: 'missing' }),
      ],
    }),
  });
  const r4 = await readReturnContext(broken.harness.deps, broken.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01', knowledgeId: 'K-1',
  });
  assert.deepEqual(r4, { ok: false, code: 'stale' });
  assert.equal(broken.harness.reads.length, 1);
});

test('A：依据重复/重叠→multiple，找不到→missing，不选首个命中；唯一才回报位置', async t => {
  const chapters = chapterSpecs(['ALPHA\nALPHA\n', 'BETA\n', 'AAAA\n']);
  const project = await createProject(t, { chapters });
  const { deps, ctx, reads } = project.harness;
  const base = { projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01' };
  const sig = (order, quote, kind = 'feeling') => ({
    kind,
    actor: 'P01',
    branchId: 'M',
    basis: {
      chapterId: chapterByOrder(project.index, order).id,
      revisionId: chapterByOrder(project.index, order).revisionId,
      quote,
    },
  });

  let before = reads.length;
  const repeated = await readReturnContext(deps, ctx, { ...base, signals: [sig(1, 'ALPHA')] });
  assert.deepEqual(repeated, { ok: false, code: 'multiple' });
  assert.equal(reads.length - before, 2, '索引 + 命中章；失败不重读索引');
  assert.deepEqual(project.harness.reads.slice(before), [INDEX_REL, 'book/1.md']);

  before = reads.length;
  const absent = await readReturnContext(deps, ctx, { ...base, signals: [sig(2, 'GONE')] });
  assert.deepEqual(absent, { ok: false, code: 'missing' });
  assert.equal(reads.length - before, 2);

  before = reads.length;
  const overlapping = await readReturnContext(deps, ctx, { ...base, signals: [sig(3, 'AAA')] });
  assert.deepEqual(overlapping, { ok: false, code: 'multiple' });
  assert.equal(reads.length - before, 2);

  before = reads.length;
  const unique = await readReturnContext(deps, ctx, { ...base, signals: [sig(2, 'BETA', 'intention')] });
  assert.deepEqual(unique, {
    ok: true,
    throughOrder: 3,
    signals: [{ kind: 'intention', at: { order: 2, line: 1 } }],
    knowledge: null,
    relationship: null,
    obligation: null,
  });
  assert.equal(reads.length - before, 3, '成功：索引 + 命中章 + 复核索引');
});

test('A：结构非法、符号/隐藏键、访问器、显式 undefined、额外键与越界一律 invalid 且零读取', async t => {
  const project = await canonicalProject(t);
  const { deps, ctx, reads } = project.harness;
  const valid = canonicalInput(project.index, 3);
  let getterCalls = 0;

  const withSymbol = { ...valid, [Symbol('hidden')]: 'x' };
  const withHidden = { ...valid };
  Object.defineProperty(withHidden, 'hidden', { value: 1, enumerable: false });
  const withGetter = { ...valid };
  Object.defineProperty(withGetter, 'projectId', {
    enumerable: true,
    configurable: true,
    get() { getterCalls += 1; return 'P13'; },
  });
  const withBasisGetter = { ...valid, signals: [{ ...valid.signals[0], basis: { ...valid.signals[0].basis } }] };
  Object.defineProperty(withBasisGetter.signals[0].basis, 'quote', {
    enumerable: true,
    configurable: true,
    get() { getterCalls += 1; return 'SIG-F'; },
  });
  const sparseSignals = new Array(2);
  sparseSignals[0] = valid.signals[0];
  const arrayWithExtra = [valid.signals[0]];
  arrayWithExtra.extra = 1;
  const noOptions = { projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01' };

  const cases = [
    ['null', null],
    ['字符串', 'x'],
    ['数字', 42],
    ['数组', []],
    ['日期', new Date()],
    ['空对象', {}],
    ['缺 projectId', { ...valid, projectId: undefined }],
    ['缺 actor', (({ actor, ...rest }) => rest)(valid)],
    ['无任何选项', noOptions],
    ['额外正文键', { ...valid, text: '正文' }],
    ['未知备注键', { ...valid, note: 'x' }],
    ['符号键', withSymbol],
    ['隐藏键', withHidden],
    ['根访问器', withGetter],
    ['依据访问器', withBasisGetter],
    ['projectDir 显式 undefined', { ...valid, projectDir: undefined }],
    ['knowledgeId 显式 undefined', { ...valid, knowledgeId: undefined }],
    ['throughOrder 0', { ...valid, throughOrder: 0 }],
    ['throughOrder 负数', { ...valid, throughOrder: -1 }],
    ['throughOrder 小数', { ...valid, throughOrder: 1.5 }],
    ['throughOrder 字符串', { ...valid, throughOrder: '3' }],
    ['throughOrder 不安全整数', { ...valid, throughOrder: 2 ** 53 }],
    ['projectId 首空白', { ...valid, projectId: ' P13' }],
    ['actor 尾空白', { ...valid, actor: 'P01 ' }],
    ['actor 控制符', { ...valid, actor: 'P\u000101' }],
    ['branchId 行分隔符', { ...valid, branchId: 'M\u2028' }],
    ['branchId 超 200 单元', { ...valid, branchId: 'M'.repeat(201) }],
    ['projectDir 非字符串', { ...valid, projectDir: 7 }],
    ['projectDir 点写作大小写', { ...valid, projectDir: '.Writing' }],
    ['projectDir 段内写作大小写', { ...valid, projectDir: 'a/.WRITING/b' }],
    ['projectDir 上级越界', { ...valid, projectDir: '../x' }],
    ['knowledgeId 空串', { ...valid, knowledgeId: '' }],
    ['relationshipId 首空白', { ...valid, relationshipId: ' R-13' }],
    ['promiseId 超 200 单元', { ...valid, promiseId: 'D'.repeat(201) }],
    ['signals 为空数组', { ...valid, signals: [] }],
    ['signals 三项', { ...valid, signals: [valid.signals[0], valid.signals[1], valid.signals[0]] }],
    ['signals 字符串', { ...valid, signals: 'x' }],
    ['signals 稀疏洞', { ...valid, signals: sparseSignals }],
    ['signals 数组附键', { ...valid, signals: arrayWithExtra }],
    ['重复类别', { ...valid, signals: [{ ...valid.signals[0] }, { ...valid.signals[0] }] }],
    ['信号额外键', { ...valid, signals: [{ ...valid.signals[0], extra: 1 }] }],
    ['依据额外键', { ...valid, signals: [{ ...valid.signals[0], basis: { ...valid.signals[0].basis, extra: 1 } }] }],
    ['kind 非法', { ...valid, signals: [{ ...valid.signals[0], kind: 'wish' }] }],
    ['signal actor 越界', { ...valid, signals: [{ ...valid.signals[0], actor: 'P01\n' }] }],
    ['signal branch 越界', { ...valid, signals: [{ ...valid.signals[0], branchId: ' M' }] }],
    ['basis revision 非法', { ...valid, signals: [{ ...valid.signals[0], basis: { ...valid.signals[0].basis, revisionId: 'sha256:xyz' } }] }],
  ];

  for (const [label, value] of cases) {
    const before = reads.length;
    const result = await readReturnContext(deps, ctx, value);
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
    assert.equal(reads.length, before, `${label}：结构错误零读取`);
  }
  assert.equal(getterCalls, 0, '访问器 getter 不得被调用');
  assert.equal(reads.length, 0);
});

test('A：信号 quote 边界（1/600/601、CRLF/CR、tab/换行、其它控制符、行分隔符、孤立代理项）', async t => {
  const project = await canonicalProject(t);
  const { deps, ctx, reads } = project.harness;
  const valid = canonicalInput(project.index, 3);
  const withQuote = quote => ({
    ...valid,
    signals: [{ ...valid.signals[0], basis: { ...valid.signals[0].basis, quote } }],
  });
  const badQuotes = [
    ['空引文', ''],
    ['首空白', ' SIG-F'],
    ['尾空白', 'SIG-F '],
    ['首换行', '\nSIG-F'],
    ['601 单元', 'A'.repeat(601)],
    ['NUL 控制符', 'A\u0000B'],
    ['BEL 控制符', 'A\u0007B'],
    ['垂直制表', 'A\u000bB'],
    ['DEL 控制符', 'A\u007fB'],
    ['C1 控制符', 'A\u0085B'],
    ['行分隔符', 'A\u2028B'],
    ['段分隔符', 'A\u2029B'],
    ['孤立高代理', 'A\ud800B'],
    ['孤立低代理', 'A\udc00B'],
  ];
  for (const [label, quote] of badQuotes) {
    const before = reads.length;
    const result = await readReturnContext(deps, ctx, withQuote(quote));
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
    assert.equal(reads.length, before, `${label}：零读取`);
  }

  // 600 单元、内部 tab 与 CRLF/CR：结构合法；按 LF 规范化后定位到同一章。
  const text = '头\nAA\tBB\r\nCC\n尾\n';
  const chapters = chapterSpecs([text]);
  const quoteProject = await createProject(t, { chapters });
  const chapter = chapterByOrder(quoteProject.index, 1);
  const lfNormalized = text.replace(/\r\n?/gu, '\n');
  // 用真实文件（含 LF）的修订：章节登记的 revision 是原始 text 的哈希；A 按 LF 实算，
  // 因此这里让登记修订等于 LF 文本的哈希，与真实采用口径一致。
  quoteProject.index.chapters[0].revisionId = sha(lfNormalized);
  await writeText(quoteProject.wsRoot, INDEX_REL, JSON.stringify(quoteProject.index, null, 2));
  const longQuote = 'A'.repeat(590) + '\t\n' + 'B'.repeat(8);
  assert.equal(longQuote.length, 600);
  const notPresent = await readReturnContext(quoteProject.harness.deps, quoteProject.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01',
    signals: [{ kind: 'feeling', actor: 'P01', branchId: 'M', basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote: longQuote } }],
  });
  assert.deepEqual(notPresent, { ok: false, code: 'missing' }, '600 单元结构合法，原句不在正文才 missing');

  const normalized = await readReturnContext(quoteProject.harness.deps, quoteProject.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01',
    signals: [{ kind: 'feeling', actor: 'P01', branchId: 'M', basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote: 'AA\tBB\r\nCC' } }],
  });
  assert.deepEqual(normalized, {
    ok: true,
    throughOrder: 1,
    signals: [{ kind: 'feeling', at: { order: 1, line: 2 } }],
    knowledge: null,
    relationship: null,
    obligation: null,
  });
});

test('A：请求突变不影响已固定输入；冻结与空原型输入可读；结果独立且不缓存', async t => {
  const project = await canonicalProject(t);
  const input = canonicalInput(project.index, 3);
  let mutatedInRead = false;
  const harness = makeHarness(project.wsRoot, {
    onRead(_relPath, calls) {
      if (calls.read === 1) {
        mutatedInRead = true;
        input.actor = 'P99';
        input.branchId = 'N';
        input.throughOrder = 99;
        input.knowledgeId = 'K-999';
        input.relationshipId = 'R-999';
        input.promiseId = 'D-999';
        input.signals[0].kind = 'intention';
        input.signals[0].basis.quote = '不存在的原话';
        input.signals.push({ ...input.signals[1] });
      }
    },
  });
  const first = await readReturnContext(harness.deps, harness.ctx, input);
  assert.equal(mutatedInRead, true);
  assert.deepEqual(first, expectedAt(3));
  assert.deepEqual(harness.reads, [INDEX_REL, 'book/1.md', 'book/2.md', INDEX_REL]);

  const frozen = deepFreeze(canonicalInput(project.index, 3));
  const second = await readReturnContext(harness.deps, harness.ctx, frozen);
  assert.deepEqual(second, expectedAt(3));
  assert.equal(harness.reads.length, 8, '两次调用各自重读，不缓存');

  const nullProto = Object.create(null);
  Object.assign(nullProto, canonicalInput(project.index, 3));
  const third = await readReturnContext(harness.deps, harness.ctx, nullProto);
  assert.deepEqual(third, expectedAt(3));
  assert.equal(harness.reads.length, 12);

  assert.notEqual(first, second);
  assert.notEqual(first.signals, second.signals);
  assert.notEqual(first.signals[0], second.signals[0]);
  assert.notEqual(first.knowledge, second.knowledge);
  first.signals[0].at.line = 99;
  first.knowledge.latest.line = 99;
  first.obligation.first.order = 99;
  assert.equal(second.signals[0].at.line, 3);
  assert.equal(second.knowledge.latest.line, 2);
  assert.equal(second.obligation.first.order, 2);
});

test('A：调用中切根/切会话/换工作区对象均在 await 后 stale 并停止继续读取', async t => {
  const project = await canonicalProject(t);
  const input = canonicalInput(project.index, 3);

  // 1) 索引读取期间改 rootDisplay
  const rootSwitch = makeHarness(project.wsRoot, {
    onRead(_rel, calls, api) {
      if (calls.read === 1) api.ctx.workspace.rootDisplay = '/另一个根';
    },
  });
  const r1 = await readReturnContext(rootSwitch.deps, rootSwitch.ctx, input);
  assert.deepEqual(r1, { ok: false, code: 'stale' });
  assert.equal(rootSwitch.reads.length, 1, '切根后不再取下一份');

  // 2) 首章哈希期间切 sessionId
  const sessionSwitch = makeHarness(project.wsRoot, {
    onHash(_text, calls, api) {
      if (calls.hash === 1) api.ctx.sessionId = 'session-other';
    },
  });
  const r2 = await readReturnContext(sessionSwitch.deps, sessionSwitch.ctx, input);
  assert.deepEqual(r2, { ok: false, code: 'stale' });
  assert.equal(sessionSwitch.reads.length, 2, '只发生索引与首章读取');
  assert.equal(sessionSwitch.calls.hash, 1);

  // 3) 首章读取期间换工作区对象
  const workspaceSwitch = makeHarness(project.wsRoot, {
    onRead(_rel, calls, api) {
      if (calls.read === 2) {
        api.ctx.workspace = { rootDisplay: project.wsRoot, readText: api.workspace.readText };
      }
    },
  });
  const r3 = await readReturnContext(workspaceSwitch.deps, workspaceSwitch.ctx, input);
  assert.deepEqual(r3, { ok: false, code: 'stale' });
  assert.equal(workspaceSwitch.reads.length, 2);

  // 4) 章节读取期间改 rootDisplay（在正文被读出前发生）
  const rootDuringChapter = makeHarness(project.wsRoot, {
    onRead(_rel, calls, api) {
      if (calls.read === 2) api.ctx.workspace.rootDisplay = '/第三个根';
    },
  });
  const r4 = await readReturnContext(rootDuringChapter.deps, rootDuringChapter.ctx, input);
  assert.deepEqual(r4, { ok: false, code: 'stale' });
  assert.equal(rootDuringChapter.reads.length, 2);
  assert.equal(rootDuringChapter.calls.hash, 0, '上下文已变，不再哈希或读下一章');
});

test('A：固定 readText 与 sha256 的 this；调用中替换方法属性不影响本次已捕获调用', async t => {
  const project = await canonicalProject(t);
  let replaced = false;
  const harness = makeHarness(project.wsRoot, {
    onRead(_rel, calls, api) {
      if (calls.read === 1) {
        replaced = true;
        api.ctx.workspace.readText = async () => { throw new Error('被替换的 readText'); };
        api.deps.hasher.sha256 = async () => { throw new Error('被替换的 sha256'); };
        // 固定的是 this 绑定的原方法；workspace 对象/rootDisplay 未变，不算切现场。
        api.ctx.workspace.extraField = 'allowed';
      }
    },
  });
  const result = await readReturnContext(harness.deps, harness.ctx, canonicalInput(project.index, 3));
  assert.equal(replaced, true);
  assert.deepEqual(result, expectedAt(3));
  assert.equal(harness.reads.length, 4);
  assert.equal(harness.calls.hash, 2);
});

test('A：成功前重读同一索引；索引原字符串变化/消失→stale，索引读取异常→read', async t => {
  const project = await canonicalProject(t);
  const input = canonicalInput(project.index, 3);
  const changedText = await readFile(pathIn(project.wsRoot, INDEX_REL), 'utf8');

  // 1) 第二次读到的索引字符串多了一个换行
  const changed = makeHarness(project.wsRoot, {
    async onRead(relPath, calls) {
      if (calls.read === 4) return { ok: true, text: `${changedText}\n` };
      return undefined;
    },
  });
  const r1 = await readReturnContext(changed.deps, changed.ctx, input);
  assert.deepEqual(r1, { ok: false, code: 'stale' });
  assert.equal(changed.reads.length, 4);
  assert.equal(changed.reads[3], INDEX_REL);

  // 2) 第二次读时索引消失
  const gone = makeHarness(project.wsRoot, {
    onRead(_relPath, calls) {
      if (calls.read === 4) return { ok: false, code: 'not_found', message: 'gone' };
      return undefined;
    },
  });
  const r2 = await readReturnContext(gone.deps, gone.ctx, input);
  assert.deepEqual(r2, { ok: false, code: 'stale' });
  assert.equal(gone.reads.length, 4);

  // 3) 第二次读取返回 io
  const io = makeHarness(project.wsRoot, {
    onRead(_relPath, calls) {
      if (calls.read === 4) return { ok: false, code: 'io', message: 'io' };
      return undefined;
    },
  });
  const r3 = await readReturnContext(io.deps, io.ctx, input);
  assert.deepEqual(r3, { ok: false, code: 'read' });
  assert.equal(io.reads.length, 4);

  // 4) 第二次读取抛异常
  const thrown = makeHarness(project.wsRoot, {
    onRead(_relPath, calls) {
      if (calls.read === 4) throw new Error('boom');
      return undefined;
    },
  });
  const r4 = await readReturnContext(thrown.deps, thrown.ctx, input);
  assert.deepEqual(r4, { ok: false, code: 'read' });
  assert.equal(thrown.reads.length, 4);
});

test('A：读取端口异常/坏回包→read，章节缺失→stale，只回 {ok:false,code}', async t => {
  const project = await createProject(t, {
    chapters: chapterSpecs(['甲\n乙\n', '丙\n']),
    records: index => ({ knowledgeRecords: [knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '丙' })] }),
  });
  const input = { projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01', knowledgeId: 'K-1' };

  const cases = [
    ['索引 io', { onRead: (_rel, calls) => calls.read === 1 ? { ok: false, code: 'io', message: 'x' } : undefined }, 1],
    ['索引抛异常', { onRead: (_rel, calls) => { if (calls.read === 1) throw new Error('boom'); } }, 1],
    ['索引回包非对象', { onRead: (_rel, calls) => calls.read === 1 ? 5 : undefined }, 1],
    ['索引成功但 text 非字符串', { onRead: (_rel, calls) => calls.read === 1 ? { ok: true, text: 7 } : undefined }, 1],
    ['索引未知 ok', { onRead: (_rel, calls) => calls.read === 1 ? { ok: 'yes' } : undefined }, 1],
    ['章节 io', { onRead: (rel, calls) => rel === 'book/2.md' ? { ok: false, code: 'io', message: 'x' } : undefined }, 2],
    ['章节成功但 text 非字符串', { onRead: (rel) => rel === 'book/2.md' ? { ok: true } : undefined }, 2],
    ['哈希抛异常', { onHash: () => { throw new Error('boom'); } }, 2],
    ['哈希返回非字符串', { onHash: () => 42 }, 2],
    ['哈希返回坏版本号', { onHash: () => 'sha256:nothex' }, 2],
    ['哈希返回大写版本号', { onHash: () => `sha256:${'A'.repeat(64)}` }, 2],
  ];
  for (const [label, options, expectedReads] of cases) {
    const harness = makeHarness(project.wsRoot, options);
    const result = await readReturnContext(harness.deps, harness.ctx, input);
    assert.deepEqual(result, { ok: false, code: 'read' }, label);
    assert.deepEqual(Object.keys(result), ['ok', 'code'], `${label}：只有 ok/code`);
    assert.equal(harness.reads.length, expectedReads, label);
  }

  // 章节文件缺失：not_found → stale（不是 read）。
  const missingChapter = await createProject(t, {
    chapters: chapterSpecs(['甲\n乙\n', '丙\n']),
    records: index => ({ knowledgeRecords: [knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '丙' })] }),
  });
  await rm(pathIn(missingChapter.wsRoot, 'book/2.md'));
  const rMissing = await readReturnContext(missingChapter.harness.deps, missingChapter.harness.ctx, input);
  assert.deepEqual(rMissing, { ok: false, code: 'stale' });
  assert.deepEqual(missingChapter.harness.reads, [INDEX_REL, 'book/2.md']);

  // deps/ctx 形状不可用：invalid，零读取。
  const readCount = missingChapter.harness.reads.length;
  assert.deepEqual(await readReturnContext(null, missingChapter.harness.ctx, input), { ok: false, code: 'invalid' });
  assert.deepEqual(await readReturnContext({ hasher: {} }, missingChapter.harness.ctx, input), { ok: false, code: 'invalid' });
  assert.deepEqual(await readReturnContext(missingChapter.harness.deps, {}, input), { ok: false, code: 'invalid' });
  assert.equal(missingChapter.harness.reads.length, readCount);
});

test('A：缺索引→scope；坏 JSON/解析失败→invalid；缺项目/支线/截止章→scope', async t => {
  // 缺索引
  const missing = await createProject(t, { chapters: chapterSpecs(['甲\n']) });
  await rm(pathIn(missing.wsRoot, INDEX_REL));
  const input = { projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01', signals: [signalRec(missing.index, { order: 1, quote: '甲' })] };
  assert.deepEqual(await readReturnContext(missing.harness.deps, missing.harness.ctx, input), { ok: false, code: 'scope' });
  assert.equal(missing.harness.reads.length, 1);

  // 坏 JSON
  const badJson = await createProject(t, { chapters: chapterSpecs(['甲\n']), indexText: '{not json' });
  assert.deepEqual(await readReturnContext(badJson.harness.deps, badJson.harness.ctx, input), { ok: false, code: 'invalid' });
  assert.equal(badJson.harness.reads.length, 1);

  // parseProjectIndex 失败
  const badIndex = await createProject(t, { chapters: chapterSpecs(['甲\n']), patch: index => { index.version = 99; } });
  assert.deepEqual(await readReturnContext(badIndex.harness.deps, badIndex.harness.ctx, input), { ok: false, code: 'invalid' });
  assert.equal(badIndex.harness.reads.length, 1);

  // 正常索引下的 scope：项目不符 / 支线不符 / 截止章不存在 / 截止章属于别的支线
  const branches = [
    { id: 'M', title: 'Main', dir: 'book' },
    { id: 'N', title: 'Side', dir: 'other' },
  ];
  const scopeProject = await createProject(t, {
    branches,
    chapters: [
      ...chapterSpecs(['甲\n', '乙\n'], { branchId: 'M', dir: 'book', idPrefix: 'H' }),
      ...chapterSpecs(['丙\n'], { branchId: 'N', dir: 'other', idPrefix: 'N' }),
    ],
    records: index => ({
      knowledgeRecords: [
        knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 1, quote: '甲' }),
        knowledgeRec(index, { recordId: 'k1', knowledgeId: 'K-1', order: 2, quote: '乙', previousRecordId: 'k0' }),
      ],
    }),
  });
  const sig = signalRec(scopeProject.index, { order: 1, quote: '甲' });
  const base = { projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01', signals: [sig] };
  const checks = [
    ['项目不符', { ...base, projectId: 'P99' }],
    ['支线不符', { ...base, branchId: 'Z' }],
    ['截止章不存在', { ...base, throughOrder: 9 }],
    ['截止章只在别支', { projectId: 'P13', branchId: 'N', throughOrder: 2, actor: 'P01', knowledgeId: 'K-1' }],
    ['本人不符', { projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P09', knowledgeId: 'K-1' }],
  ];
  for (const [label, value] of checks) {
    const before = scopeProject.harness.reads.length;
    const result = await readReturnContext(scopeProject.harness.deps, scopeProject.harness.ctx, value);
    assert.deepEqual(result, { ok: false, code: 'scope' }, label);
    assert.equal(scopeProject.harness.reads.length - before, 1, `${label}：只读索引`);
  }
});

test('A：缺失原生事件表→scope，不以 storyState 旧投影补齐；只标信号仍可成功', async t => {
  const rev2 = sha('丙\n');
  const project = await createProject(t, {
    chapters: chapterSpecs(['甲\n乙\n', '丙\n']),
    storyState: [{ key: '旧物件', value: '旧状态', basis: { chapterId: 'H2', revisionId: rev2, quote: '丙' } }],
  });
  const { deps, ctx, reads } = project.harness;
  const base = { projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01' };

  // 只标信号：不需要旧表，成功。
  let before = reads.length;
  const onlyI = await readReturnContext(deps, ctx, { ...base, signals: [signalRec(project.index, { order: 1, quote: '乙' })] });
  assert.deepEqual(onlyI, {
    ok: true,
    throughOrder: 2,
    signals: [{ kind: 'feeling', at: { order: 1, line: 2 } }],
    knowledge: null,
    relationship: null,
    obligation: null,
  });
  assert.equal(reads.length - before, 3);

  // 三张原生表都缺失：分别请求 K/R/D 均 scope（各只读一次索引），不采用 storyState 迁移出的行。
  for (const [label, extra] of [
    ['K', { knowledgeId: 'K-1' }],
    ['R', { relationshipId: 'R-1' }],
    ['D', { promiseId: 'D-1' }],
  ]) {
    before = reads.length;
    const result = await readReturnContext(deps, ctx, { ...base, ...extra });
    assert.deepEqual(result, { ok: false, code: 'scope' }, label);
    assert.equal(reads.length - before, 1, `${label}：缺失旧表只读索引`);
  }
});

test('A：单链 32 项成功、33 项 limit，不截断', async t => {
  const texts = Array.from({ length: 33 }, (_, index) => `Q${index + 1}\n`);
  const project = await createProject(t, {
    chapters: chapterSpecs(texts),
    records: index => ({
      knowledgeRecords: Array.from({ length: 33 }, (_, i) => knowledgeRec(index, {
        recordId: `k${i}`,
        knowledgeId: 'K-33',
        order: i + 1,
        quote: `Q${i + 1}`,
        ...(i === 0 ? {} : { previousRecordId: `k${i - 1}` }),
        belief: i === 31 ? 'rejects' : 'doubts',
        memory: i === 31 ? 'uncertain' : i === 32 ? 'forgot' : 'remembers',
      })),
    }),
  });
  const { deps, ctx, reads } = project.harness;
  const base = { projectId: 'P13', branchId: 'M', actor: 'P01', knowledgeId: 'K-33' };

  let before = reads.length;
  const tooLong = await readReturnContext(deps, ctx, { ...base, throughOrder: 33 });
  assert.deepEqual(tooLong, { ok: false, code: 'limit' });
  assert.equal(reads.length - before, 1, '33 项在读取正文前整份 limit');

  before = reads.length;
  const at32 = await readReturnContext(deps, ctx, { ...base, throughOrder: 32 });
  assert.deepEqual(at32, {
    ok: true,
    throughOrder: 32,
    signals: [],
    knowledge: { acquisition: 'told', belief: 'rejects', memory: 'uncertain', first: { order: 1, line: 1 }, latest: { order: 32, line: 1 } },
    relationship: null,
    obligation: null,
  });
  assert.equal(reads.length - before, 34, '索引 + 32 个不同章 + 复核索引');
  assert.equal(project.harness.calls.hash, 32);
});

test('A：不同章合计 64 可成功、65 整份 limit；公共章复用不重复读', async t => {
  // 64 个不同章：2 个信号 + 31 项所知链 + 31 项关系链。
  const texts64 = Array.from({ length: 65 }, (_, index) => `Q${index + 1}\n`);
  const at64 = await createProject(t, {
    chapters: chapterSpecs(texts64),
    records: index => ({
      knowledgeRecords: Array.from({ length: 31 }, (_, i) => knowledgeRec(index, {
        recordId: `k${i}`,
        knowledgeId: 'KL',
        order: 3 + i,
        quote: `Q${3 + i}`,
        ...(i === 0 ? {} : { previousRecordId: `k${i - 1}` }),
        belief: 'doubts',
        memory: i === 30 ? 'uncertain' : 'remembers',
      })),
      relationshipRecords: Array.from({ length: 31 }, (_, i) => relationshipRec(index, {
        recordId: `r${i}`,
        relationshipId: 'RL',
        order: 35 + i,
        quote: `Q${35 + i}`,
        aspect: 'trust',
        ...(i === 0 ? {} : { previousRecordId: `r${i - 1}` }),
        knownByTarget: i === 30 ? 'yes' : 'unknown',
        ...(i === 30 ? { targetKnown: '知道一点' } : {}),
      })),
    }),
  });
  let before = at64.harness.reads.length;
  const result64 = await readReturnContext(at64.harness.deps, at64.harness.ctx, {
    projectId: 'P13',
    branchId: 'M',
    throughOrder: 65,
    actor: 'P01',
    signals: [
      signalRec(at64.index, { kind: 'feeling', order: 1, quote: 'Q1' }),
      signalRec(at64.index, { kind: 'intention', order: 2, quote: 'Q2' }),
    ],
    knowledgeId: 'KL',
    relationshipId: 'RL',
  });
  assert.deepEqual(result64, {
    ok: true,
    throughOrder: 65,
    signals: [
      { kind: 'feeling', at: { order: 1, line: 1 } },
      { kind: 'intention', at: { order: 2, line: 1 } },
    ],
    knowledge: { acquisition: 'told', belief: 'doubts', memory: 'uncertain', first: { order: 3, line: 1 }, latest: { order: 33, line: 1 } },
    relationship: { aspect: 'trust', knownByTarget: 'yes', first: { order: 35, line: 1 }, latest: { order: 65, line: 1 } },
    obligation: null,
  });
  assert.equal(at64.harness.reads.length - before, 66, '2 + 64 个不同章');
  assert.equal(at64.harness.calls.hash, 64);
  const chapterReads = at64.harness.reads.filter(rel => rel !== INDEX_REL);
  assert.equal(new Set(chapterReads).size, 64);

  // 65 个不同章：2 个信号 + 32 项所知链 + 31 项关系链 → 读取正文前 limit。
  const texts65 = Array.from({ length: 66 }, (_, index) => `Q${index + 1}\n`);
  const at65 = await createProject(t, {
    chapters: chapterSpecs(texts65),
    records: index => ({
      knowledgeRecords: Array.from({ length: 32 }, (_, i) => knowledgeRec(index, {
        recordId: `k${i}`,
        knowledgeId: 'KL',
        order: 3 + i,
        quote: `Q${3 + i}`,
        ...(i === 0 ? {} : { previousRecordId: `k${i - 1}` }),
      })),
      relationshipRecords: Array.from({ length: 31 }, (_, i) => relationshipRec(index, {
        recordId: `r${i}`,
        relationshipId: 'RL',
        order: 36 + i,
        quote: `Q${36 + i}`,
        ...(i === 0 ? {} : { previousRecordId: `r${i - 1}` }),
      })),
    }),
  });
  const over = await readReturnContext(at65.harness.deps, at65.harness.ctx, {
    projectId: 'P13',
    branchId: 'M',
    throughOrder: 66,
    actor: 'P01',
    signals: [
      signalRec(at65.index, { kind: 'feeling', order: 1, quote: 'Q1' }),
      signalRec(at65.index, { kind: 'intention', order: 2, quote: 'Q2' }),
    ],
    knowledgeId: 'KL',
    relationshipId: 'RL',
  });
  assert.deepEqual(over, { ok: false, code: 'limit' });
  assert.equal(at65.harness.reads.length, 1, '65 个不同章在读取正文前 limit');
});

test('A：每章 LF 后 1,000,000 单元可成功、1,000,002 单元 limit（CRLF 按 LF 计）', async t => {
  const exact = `${'A'.repeat(999_999)}Z`;
  assert.equal(exact.length, 1_000_000);
  const rawCrlf = 'A\r\n'.repeat(500_001);
  const lfCrlf = rawCrlf.replace(/\r\n?/gu, '\n');
  assert.equal(lfCrlf.length, 1_000_002);
  const chapters = [
    { id: 'H1', branchId: 'M', order: 1, file: 'book/1.md', text: exact, revisionId: sha(exact) },
    { id: 'H2', branchId: 'M', order: 2, file: 'book/2.md', text: rawCrlf, revisionId: sha(lfCrlf) },
  ];
  const project = await createProject(t, { chapters });
  const { deps, ctx, reads } = project.harness;

  // 恰好 1,000,000：信号引文唯一，成功返回位置。
  const okResult = await readReturnContext(deps, ctx, {
    projectId: 'P13',
    branchId: 'M',
    throughOrder: 1,
    actor: 'P01',
    signals: [signalRec(project.index, { kind: 'feeling', order: 1, quote: 'Z' })],
  });
  assert.deepEqual(okResult, {
    ok: true,
    throughOrder: 1,
    signals: [{ kind: 'feeling', at: { order: 1, line: 1 } }],
    knowledge: null,
    relationship: null,
    obligation: null,
  });
  assert.equal(reads.length, 3);
  assert.equal(project.harness.calls.hash, 1);

  // 1,000,002（CRLF 规范化后）：读取正文后、定位前 limit。
  const before = reads.length;
  const overResult = await readReturnContext(deps, ctx, {
    projectId: 'P13',
    branchId: 'M',
    throughOrder: 2,
    actor: 'P01',
    signals: [signalRec(project.index, { kind: 'feeling', order: 2, quote: 'A' })],
  });
  assert.deepEqual(overResult, { ok: false, code: 'limit' });
  assert.equal(reads.length - before, 2, '索引 + 超长章；不重读索引');
  assert.equal(reads[reads.length - 1], 'book/2.md');
});

test('A：257 个真实章文件工程，记录入场前后文件哈希、命中章与总读数', async t => {
  const total = 257;
  const texts = Array.from({ length: total }, (_, index) => `章${index + 1}\nQ${index + 1}\n`);
  const project = await createProject(t, {
    chapters: chapterSpecs(texts),
    records: index => ({
      knowledgeRecords: [
        knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-257', order: 100, quote: 'Q100', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }),
        knowledgeRec(index, { recordId: 'k1', knowledgeId: 'K-257', order: 200, quote: 'Q200', previousRecordId: 'k0', acquisition: 'witnessed', belief: 'doubts', memory: 'remembers' }),
      ],
      relationshipRecords: [
        relationshipRec(index, { recordId: 'r0', relationshipId: 'R-257', order: 150, quote: 'Q150', aspect: 'trust', knownByTarget: 'unknown' }),
      ],
      storyRecords: [
        promiseRec(index, { recordId: 'd0', promiseId: 'D-257', order: 230, quote: 'Q230', promiseKind: 'promise', status: 'open' }),
        promiseRec(index, { recordId: 'd1', promiseId: 'D-257', order: 250, quote: 'Q250', previousRecordId: 'd0', promiseKind: 'promise', status: 'fulfilled' }),
      ],
    }),
  });
  const input = {
    projectId: 'P13',
    branchId: 'M',
    throughOrder: 257,
    actor: 'P01',
    signals: [
      signalRec(project.index, { kind: 'feeling', order: 1, quote: 'Q1' }),
      signalRec(project.index, { kind: 'intention', order: 257, quote: 'Q257' }),
    ],
    knowledgeId: 'K-257',
    relationshipId: 'R-257',
    promiseId: 'D-257',
  };
  const before = await hashTree(project.wsRoot);
  assert.equal(Object.keys(before).length, 258, '257 个真实章文件 + 索引');
  const result = await readReturnContext(project.harness.deps, project.harness.ctx, input);
  const after = await hashTree(project.wsRoot);
  assert.deepEqual(after, before, '入场前后全部文件哈希一致（零写回）');
  const beforeDigest = sha(JSON.stringify(before));
  const afterDigest = sha(JSON.stringify(after));
  assert.equal(afterDigest, beforeDigest);

  const hitOrders = [1, 257, 100, 200, 150, 230, 250];
  assert.deepEqual(
    [...project.harness.reads].sort(),
    [INDEX_REL, INDEX_REL, ...hitOrders.map(order => `book/${order}.md`)].sort(),
  );
  assert.equal(project.harness.reads.length, 2 + hitOrders.length, '总读数 = 2 + 命中不同章数');
  assert.equal(project.harness.reads.filter(rel => rel === INDEX_REL).length, 2);
  assert.equal(project.harness.calls.hash, hitOrders.length);

  assert.deepEqual(result, {
    ok: true,
    throughOrder: 257,
    signals: [
      { kind: 'feeling', at: { order: 1, line: 2 } },
      { kind: 'intention', at: { order: 257, line: 2 } },
    ],
    knowledge: { acquisition: 'witnessed', belief: 'doubts', memory: 'remembers', first: { order: 100, line: 2 }, latest: { order: 200, line: 2 } },
    relationship: { aspect: 'trust', knownByTarget: 'unknown', first: { order: 150, line: 2 }, latest: { order: 150, line: 2 } },
    obligation: { promiseKind: 'promise', role: 'promisor', status: 'fulfilled', first: { order: 230, line: 2 }, latest: { order: 250, line: 2 } },
  });
  t.diagnostic(`257 章真实工程：文件 ${Object.keys(before).length} 件，命中章 ${hitOrders.length} 个（${hitOrders.join(',')}），总读数 ${project.harness.reads.length}；入场树哈希 ${beforeDigest}；出场树哈希 ${afterDigest}`);
});

test('A：projectDir 省略/空串/"."等价、嵌套目录与空原型请求', async t => {
  const rootProject = await createProject(t, { chapters: chapterSpecs(['甲\n乙\n']) });
  const sig = signalRec(rootProject.index, { order: 1, quote: '乙' });
  const base = { projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01', signals: [sig] };
  const expected = {
    ok: true,
    throughOrder: 1,
    signals: [{ kind: 'feeling', at: { order: 1, line: 2 } }],
    knowledge: null,
    relationship: null,
    obligation: null,
  };
  for (const [label, extra] of [['省略', {}], ['空串', { projectDir: '' }], ['点', { projectDir: '.' }]]) {
    const before = rootProject.harness.reads.length;
    const result = await readReturnContext(rootProject.harness.deps, rootProject.harness.ctx, { ...base, ...extra });
    assert.deepEqual(result, expected, label);
    assert.equal(rootProject.harness.reads.length - before, 3, label);
  }

  const nested = await createProject(t, { projectDir: '嵌套/proj', chapters: chapterSpecs(['甲\n乙\n']) });
  const nestedSig = signalRec(nested.index, { order: 1, quote: '乙' });
  const nestedInput = { projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01', signals: [nestedSig], projectDir: '嵌套/proj' };
  const nestedResult = await readReturnContext(nested.harness.deps, nested.harness.ctx, nestedInput);
  assert.deepEqual(nestedResult, expected);
  assert.deepEqual(nested.harness.reads, ['嵌套/proj/.writing/project.json', '嵌套/proj/book/1.md', '嵌套/proj/.writing/project.json']);

  const wrongRoot = await readReturnContext(nested.harness.deps, nested.harness.ctx, { ...nestedInput, projectDir: undefined });
  // 显式 undefined 是 invalid；省略 projectDir 才按工作区根找索引。
  assert.deepEqual(wrongRoot, { ok: false, code: 'invalid' });
  const { projectDir: _omit, ...withoutDir } = nestedInput;
  const atRoot = await readReturnContext(nested.harness.deps, nested.harness.ctx, withoutDir);
  assert.deepEqual(atRoot, { ok: false, code: 'scope' }, '省略目录时去根找索引，缺失即 scope');
});

test('A：原始记录被旧解析器裁边后能错接的身份字段一律 invalid；无关脏记录忽略', async t => {
  const texts = ['甲\n', '乙\n', '丙\n'];
  const chapters = chapterSpecs(texts);

  const rawCases = [
    ['holder 首空白', index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.holder = ' P01 ';
      return [record];
    }],
    ['recordId 尾空白', index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.recordId = 'k0 ';
      return [record];
    }],
    ['knowledgeId 尾空白', index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.knowledgeId = 'K-1 ';
      return [record];
    }],
    ['branchId 首空白', index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.branchId = ' M';
      return [record];
    }],
    ['basis.chapterId 尾空白', index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.basis.chapterId = `${record.basis.chapterId} `;
      return [record];
    }],
    ['basis.quote 首空白', index => {
      const record = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      record.basis.quote = ' 乙';
      return [record];
    }],
    ['previousRecordId 尾空白', index => [
      knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' }),
      (() => {
        const record = knowledgeRec(index, { recordId: 'k1', knowledgeId: 'K-1', order: 3, quote: '丙', previousRecordId: 'k0' });
        record.previousRecordId = 'k0 ';
        return record;
      })(),
    ]],
  ];
  for (const [label, build] of rawCases) {
    const project = await createProject(t, {
      chapters,
      records: index => ({ knowledgeRecords: build(index) }),
    });
    const result = await readReturnContext(project.harness.deps, project.harness.ctx, {
      projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01', knowledgeId: 'K-1',
    });
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
    assert.equal(project.harness.reads.length, 1, `${label}：只读索引，不接裁边后的链`);
  }

  // 无关的同支其它号记录即使字段带空白（旧解析器会 trim），也不影响所请求的 K-1 链。
  const unrelated = await createProject(t, {
    chapters,
    records: index => {
      const clean = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
      const dirty = knowledgeRec(index, { recordId: 'kx', knowledgeId: 'K-2', order: 3, quote: '丙' });
      dirty.holder = ' P02 ';
      dirty.basis.quote = ' 丙';
      return { knowledgeRecords: [clean, dirty] };
    },
  });
  const ok = await readReturnContext(unrelated.harness.deps, unrelated.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 3, actor: 'P01', knowledgeId: 'K-1',
  });
  assert.deepEqual(ok, {
    ok: true,
    throughOrder: 3,
    signals: [],
    knowledge: { acquisition: 'told', belief: 'unknown', memory: 'remembers', first: { order: 2, line: 1 }, latest: { order: 2, line: 1 } },
    relationship: null,
    obligation: null,
  });
  assert.deepEqual(unrelated.harness.reads, [INDEX_REL, 'book/2.md', INDEX_REL]);

  // 承诺记录里可选的第三人 doneBy 同样是人名：只有解析器裁边后才对上的同样不接入。
  const paddedDoneBy = await createProject(t, {
    chapters,
    records: index => {
      const record = promiseRec(index, { recordId: 'd0', promiseId: 'D-1', order: 2, quote: '乙' });
      record.doneBy = 'P03 ';
      return { storyRecords: [record] };
    },
  });
  const doneByResult = await readReturnContext(paddedDoneBy.harness.deps, paddedDoneBy.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01', promiseId: 'D-1',
  });
  assert.deepEqual(doneByResult, { ok: false, code: 'invalid' });
  assert.equal(paddedDoneBy.harness.reads.length, 1, 'doneBy 裁边：只读索引，不接错');
});

test('A：截止后的原始字段不参与本次核验；只有进入范围才因裁边错接 invalid', async t => {
  const chapters = chapterSpecs(['甲\n', '乙\n', '丙\n']);
  const call = async (throughOrder, dirty) => {
    const project = await createProject(t, {
      chapters,
      records: index => {
        const k0 = knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 2, quote: '乙' });
        const k1 = knowledgeRec(index, { recordId: 'k1', knowledgeId: 'K-1', order: 3, quote: '丙', previousRecordId: 'k0' });
        if (dirty) k1.holder = ' P01 ';
        return { knowledgeRecords: [k0, k1] };
      },
    });
    return readReturnContext(project.harness.deps, project.harness.ctx, {
      projectId: 'P13', branchId: 'M', throughOrder, actor: 'P01', knowledgeId: 'K-1',
    });
  };
  // 截止 2：order3 的 k1 先被排除；raw holder 带空白也不影响，因为它不接入本次结果。
  const at2 = await call(2, true);
  assert.deepEqual(at2, {
    ok: true,
    throughOrder: 2,
    signals: [],
    knowledge: { acquisition: 'told', belief: 'unknown', memory: 'remembers', first: { order: 2, line: 1 }, latest: { order: 2, line: 1 } },
    relationship: null,
    obligation: null,
  });
  // 截止 3：k1 进入范围且 raw 与 parsed 不一致 → invalid，不拿裁边后的人名接链。
  const at3 = await call(3, true);
  assert.deepEqual(at3, { ok: false, code: 'invalid' });
});

test('A：索引章节路径不在支线目录内或含控制目录大小写变体→scope，不读正文', async t => {
  const outside = await createProject(t, {
    chapters: [{ id: 'H1', branchId: 'M', order: 1, file: 'other/1.md', text: '甲\n' }],
    records: index => ({ knowledgeRecords: [knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 1, quote: '甲' })] }),
  });
  const r1 = await readReturnContext(outside.harness.deps, outside.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01', knowledgeId: 'K-1',
  });
  assert.deepEqual(r1, { ok: false, code: 'scope' });
  assert.equal(outside.harness.reads.length, 1, '路径不在支线目录内：不读正文');

  const control = await createProject(t, {
    chapters: [{ id: 'H1', branchId: 'M', order: 1, file: 'book/.WrItInG/1.md', text: '甲\n' }],
    records: index => ({ knowledgeRecords: [knowledgeRec(index, { recordId: 'k0', knowledgeId: 'K-1', order: 1, quote: '甲' })] }),
  });
  const r2 = await readReturnContext(control.harness.deps, control.harness.ctx, {
    projectId: 'P13', branchId: 'M', throughOrder: 1, actor: 'P01', knowledgeId: 'K-1',
  });
  assert.deepEqual(r2, { ok: false, code: 'scope' });
  assert.equal(control.harness.reads.length, 1, '控制目录大小写变体：不读正文');
});

test('A：零写回（工作区无任何写方法、全部文件哈希不变），结果不共享且不带正文/引文/路径', async t => {
  const project = await canonicalProject(t);
  assert.equal(project.harness.workspace.createFile, undefined);
  assert.equal(project.harness.workspace.replaceFile, undefined);
  assert.equal(project.harness.workspace.deleteFile, undefined);
  const input = canonicalInput(project.index, 3);
  const inputSnapshot = JSON.stringify(input);
  const before = await hashTree(project.wsRoot);
  const result = await readReturnContext(project.harness.deps, project.harness.ctx, input);
  const after = await hashTree(project.wsRoot);
  assert.deepEqual(after, before);
  assert.equal(JSON.stringify(input), inputSnapshot, '输入不被修改');

  const serialized = JSON.stringify(result);
  for (const forbidden of ['SIG-F', 'SIG-I', 'KN4', 'RE4', 'OB4', '第二行', 'book/', '.writing', 'sha256:', 'K-13', 'R-13', 'D-13', 'P01', 'k0', 'r0', 'd0']) {
    assert.equal(serialized.includes(forbidden), false, `输出不得含 ${forbidden}`);
  }
  const positions = [result.signals[0].at, result.signals[1].at, result.knowledge.first, result.knowledge.latest, result.relationship.first, result.relationship.latest, result.obligation.first, result.obligation.latest];
  for (const position of positions) {
    assert.deepEqual(Object.keys(position), ['order', 'line']);
    assert.equal(Number.isSafeInteger(position.order) && position.order >= 1, true);
    assert.equal(Number.isSafeInteger(position.line) && position.line >= 1, true);
  }
});

for (const [tag, field, id, key, make] of [
  ['K', 'knowledgeRecords', 'knowledgeId', 'knowledge', knowledgeRec],
  ['R', 'relationshipRecords', 'relationshipId', 'relationship', relationshipRec],
  ['D', 'storyRecords', 'promiseId', 'obligation', promiseRec],
]) {
  test(`A：${tag} 正式跨行引文仅统一换行，单处与重复要区分`, async t => {
    for (const sep of ['\r\n', '\r']) {
      for (const repeated of [false, true]) {
        const project = await createProject(t, {
          chapters: chapterSpecs(['M0\n', `M1\nAB\nCD\n${repeated ? 'AB\nCD\n' : ''}`]),
          records: index => ({ [field]: [make(index, { recordId: 'E1', [id]: 'X1', order: 2, quote: `AB${sep}CD` })] }),
        });
        const before = await hashTree(project.wsRoot);
        const result = await readReturnContext(project.harness.deps, project.harness.ctx,
          { projectId: 'P13', branchId: 'M', throughOrder: 2, actor: 'P01', [id]: 'X1' });
        if (repeated) assert.deepEqual(result, { ok: false, code: 'multiple' });
        else {
          assert.equal(result.ok, true);
          assert.deepEqual(result[key].first, { order: 2, line: 2 });
          assert.deepEqual(result[key].latest, result[key].first);
        }
        assert.deepEqual(await hashTree(project.wsRoot), before);
      }
    }
  });
}
