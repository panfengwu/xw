/**
 * 并行 11｜A 主控：previewRevisionImpact 的真实行为测试。
 *
 * 使用测试内临时 createFixture 建立真实作品、真实 Node 文件读取与真实 SHA-256，
 * 调用真实 parseProjectIndex / parsePlotlineLedger / locatePreviewBasis 与 C/R/D/L
 * 四条领域线。章节正文、记录、台账、人名与引句均为本文件自造的合成材料；不读取
 * 任务附件、真实作品、真实会话、凭据、其它工作树或验收材料。
 *
 * 覆盖：同一章四组同句不同出处、6 次 readText、状态 prior_unverified / removed /
 * repeated / unique_again / linked、cause_link 不定位后章、changed=false、CRLF、
 * 输入中途变更、末次读取换根/会话/工作区变化、索引/台账/正文第二遍漂移与缺失、
 * 坏 JSON、范围与修订错误、台账坏内容/超长/异项目、非法输入零读取、projectDir
 * 省略/空串/嵌套、错误 storyState 投影、257 章无关章、合并 257 项与 1088 个
 * laterOrders 超限、读取与哈希端口异常、结果不泄露、工程数据不被改写。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';
import { previewRevisionImpact } from '../dist/application/revision-preview.js';

const INDEX_REL = '.writing/project.json';
const LEDGER_REL = '.writing/plotline-ledger.json';
const OLD_REV = `sha256:${'0'.repeat(64)}`;

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

function pathIn(root, rel) {
  return join(root, ...rel.split('/'));
}

async function readTextFile(root, rel) {
  return readFile(pathIn(root, rel), 'utf8');
}

async function readJson(root, rel) {
  return JSON.parse(await readTextFile(root, rel));
}

async function writeText(root, rel, text) {
  const file = pathIn(root, rel);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

async function writeJson(root, rel, value) {
  await writeText(root, rel, JSON.stringify(value));
}

function chapterOf(index, branchId, order) {
  const chapter = index.chapters.find(item => item.branchId === branchId && item.order === order);
  assert.ok(chapter, `缺少章节 ${branchId}#${order}`);
  return chapter;
}

function basisOf(chapter, quote, revisionId = chapter.revisionId) {
  return { chapterId: chapter.id, revisionId, quote };
}

function knowledge({ recordId, knowledgeId = recordId, basis, branchId = 'M', holder = 'P1', content = 'c',
  acquisition = 'heard', belief = 'unknown', memory = 'remembers', previousRecordId }) {
  return {
    branchId,
    kind: 'knowledge',
    recordId,
    knowledgeId,
    holder,
    content,
    acquisition,
    belief,
    memory,
    topics: [],
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function relationship({ recordId, relationshipId = recordId, basis, branchId = 'M', holder = 'P1', target = 'P2',
  aspect = 'trust', change = 'c', cause = 'x', knownByTarget = 'unknown', causeChapterId, previousRecordId }) {
  return {
    branchId,
    kind: 'relationship',
    recordId,
    relationshipId,
    holder,
    target,
    aspect,
    change,
    cause,
    ...(causeChapterId === undefined ? {} : { causeChapterId }),
    knownByTarget,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function holding({ recordId, holdingId = recordId, basis, branchId = 'M', subject = 'T', holder, owner, usable,
  state = 'S', previousRecordId }) {
  const changes = { state };
  if (owner !== undefined) changes.owner = owner;
  if (holder !== undefined) changes.holder = holder;
  if (usable !== undefined) changes.usable = usable;
  return {
    branchId,
    kind: 'holding',
    recordId,
    holdingId,
    subject,
    subjectKind: 'item',
    changes,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function promise({ recordId, promiseId = recordId, basis, branchId = 'M', promiseKind = 'promise', promisor = 'P1',
  promisee = 'P2', content = 'q', status = 'open', previousRecordId, doneBy }) {
  return {
    branchId,
    kind: 'promise',
    recordId,
    promiseId,
    promiseKind,
    promisor,
    promisee,
    content,
    status,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
    ...(doneBy === undefined ? {} : { doneBy }),
  };
}

async function createBook(t, branches) {
  const f = await createFixture({ title: 'P11-A 合成作品', branches });
  t.after(() => f.cleanup());
  const index = await readJson(f.root, INDEX_REL);
  return { f, index, deps: { hasher: f.backend.hasher } };
}

async function fixtureWithChapters(t, chapters) {
  return createBook(t, [{ id: 'M', title: 'Main', dir: 'book', chapters }]);
}

/** 简单单章项目：目标章 1 的正文为 A，含一条依据 A 的所知记录。 */
async function simpleProject(t) {
  const { f, index, deps } = await fixtureWithChapters(t, { '1.md': 'A\n' });
  const c1 = chapterOf(index, 'M', 1);
  index.knowledgeRecords = [knowledge({ recordId: 'k1', basis: basisOf(c1, 'A') })];
  await writeJson(f.root, INDEX_REL, index);
  return { f, index, deps, c1 };
}

/** 四组在同一章、同一句 ALPHA 上各有一条不同出处的直接依据。 */
async function mainProject(t) {
  const { f, index, deps } = await fixtureWithChapters(t, {
    '1.md': 'OPEN\n',
    '2.md': 'ALPHA\nBRAVO\nCHARLIE\nDELTA\n',
    '3.md': 'ECHO\n',
    '4.md': 'FOXTROT\n',
  });
  const c1 = chapterOf(index, 'M', 1);
  const c2 = chapterOf(index, 'M', 2);
  const c3 = chapterOf(index, 'M', 3);
  const c4 = chapterOf(index, 'M', 4);

  index.knowledgeRecords = [
    knowledge({ recordId: 'k1', knowledgeId: 'k1', basis: basisOf(c2, 'ALPHA') }),
    knowledge({ recordId: 'k2', knowledgeId: 'k1', basis: basisOf(c4, 'FOXTROT'), previousRecordId: 'k1' }),
  ];
  index.relationshipRecords = [
    relationship({ recordId: 'r1', relationshipId: 'r1', basis: basisOf(c2, 'ALPHA') }),
    relationship({
      recordId: 'r3',
      relationshipId: 'r3',
      holder: 'P3',
      target: 'P4',
      aspect: 'fear',
      causeChapterId: c2.id,
      basis: basisOf(c3, 'ECHO'),
    }),
  ];
  index.storyRecords = [
    holding({ recordId: 'd1', holdingId: 'd1', holder: 'P1', basis: basisOf(c2, 'ALPHA') }),
    holding({
      recordId: 'd2',
      holdingId: 'd1',
      holder: 'P2',
      basis: basisOf(c3, 'ECHO'),
      previousRecordId: 'd1',
    }),
    promise({ recordId: 'w1', promiseId: 'w1', basis: basisOf(c2, 'CHARLIE') }),
    holding({ recordId: 'd3', holdingId: 'd3', subject: 'U', basis: basisOf(c2, 'DELTA') }),
  ];
  index.storyState = [];
  await writeJson(f.root, INDEX_REL, index);
  await writeJson(f.root, LEDGER_REL, {
    version: 1,
    projectId: index.projectId,
    lines: [{
      id: 'L1',
      title: 'Line',
      checkpoints: [
        { branchId: 'M', chapterOrder: 2, basis: basisOf(c2, 'ALPHA'), progress: 'p', pending: null },
        { branchId: 'M', chapterOrder: 4, basis: basisOf(c4, 'FOXTROT'), progress: 'p', pending: null },
      ],
    }],
  });
  return { f, index, deps, c1, c2, c3, c4 };
}

function inputFor(index, chapter, throughOrder, proposedText, overrides = {}) {
  return {
    projectId: index.projectId,
    branchId: chapter.branchId,
    chapterId: chapter.id,
    revisionId: chapter.revisionId,
    throughOrder,
    proposedText,
    ...overrides,
  };
}

function readLog(inner, onRead) {
  const calls = [];
  const workspace = {
    rootDisplay: inner.rootDisplay,
    async readText(relPath) {
      const result = await inner.readText(relPath);
      calls.push(relPath);
      if (onRead !== undefined) await onRead(relPath, calls.length);
      return result;
    },
  };
  return { workspace, calls };
}

async function snapshot(root) {
  const map = {};
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) await walk(absolute, rel);
      else if (entry.isFile()) map[rel] = createHash('sha256').update(await readFile(absolute)).digest('hex');
    }
  }
  await walk(root, '');
  return map;
}

function assertFailure(result, code) {
  assert.deepEqual(result, { ok: false, code });
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
}

/* ------------------------------------------------------------------ */
/* A01 四组同章同句、精确回包与 6 次读取                                */
/* ------------------------------------------------------------------ */

test('A01 同一章四组同句不同出处：状态、顺序、6 次读、无 at、cause_link 不搜后章、工程不变', async (t) => {
  const { f, index, deps, c2 } = await mainProject(t);
  const log = readLog(f.backend.workspace);
  const ctx = { sessionId: f.ctx.sessionId, workspace: log.workspace };
  const input = inputFor(index, c2, 4, 'HEAD\nALPHA\nECHO\nECHO\nCHARLIE\nCHARLIE\n');
  const inputCopy = structuredClone(input);
  const before = await snapshot(f.root);

  const result = await previewRevisionImpact(deps, ctx, input);

  assert.deepEqual(result, {
    ok: true,
    order: 2,
    changed: true,
    ledger: 'present',
    items: [
      { kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [4] },
      { kind: 'attitude', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [] },
      { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] },
      { kind: 'holder', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [3] },
      { kind: 'promise_start', state: 'repeated', beforeLine: 3, afterLine: null, laterOrders: [] },
      { kind: 'holding_state', state: 'removed', beforeLine: 4, afterLine: null, laterOrders: [] },
      { kind: 'checkpoint', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [4] },
    ],
  });
  assert.deepEqual(Object.keys(result), ['ok', 'order', 'changed', 'ledger', 'items']);
  for (const item of result.items) {
    assert.deepEqual(Object.keys(item).sort(), ['afterLine', 'beforeLine', 'kind', 'laterOrders', 'state']);
    assert.equal('at' in item, false, '对外项不得输出 at');
  }
  assert.deepEqual(result.items[0].laterOrders, [4], '结果不并入 at 或其它内部字段');
  assert.deepEqual(log.calls, [
    INDEX_REL, 'book/2.md', LEDGER_REL,
    INDEX_REL, 'book/2.md', LEDGER_REL,
  ]);
  assert.deepEqual(await snapshot(f.root), before, '预检不得改写任何工程数据');
  assert.deepEqual(input, inputCopy, '预检不得改写输入对象');
});

/* ------------------------------------------------------------------ */
/* A02 旧依据不成立                                                     */
/* ------------------------------------------------------------------ */

test('A02 旧依据修订不符、旧文缺句或多处命中：prior_unverified 且两行号皆 null', async (t) => {
  const { f, index, deps } = await fixtureWithChapters(t, {
    '1.md': 'OPEN\n',
    '2.md': 'AAA\nBBB\nBBB\n',
    '3.md': 'END\n',
  });
  const c2 = chapterOf(index, 'M', 2);
  index.knowledgeRecords = [
    knowledge({ recordId: 'kGood', basis: basisOf(c2, 'AAA') }),
    knowledge({ recordId: 'kBadRev', basis: basisOf(c2, 'AAA', OLD_REV) }),
    knowledge({ recordId: 'kMissing', basis: basisOf(c2, 'ZZZ') }),
    knowledge({ recordId: 'kDup', basis: basisOf(c2, 'BBB') }),
  ];
  await writeJson(f.root, INDEX_REL, index);

  const result = await previewRevisionImpact(deps, f.ctx, inputFor(index, c2, 3, 'AAA\n'));

  assert.deepEqual(result, {
    ok: true,
    order: 2,
    changed: true,
    ledger: 'absent',
    items: [
      { kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [] },
      { kind: 'acquired', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [] },
      { kind: 'acquired', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [] },
      { kind: 'acquired', state: 'prior_unverified', beforeLine: null, afterLine: null, laterOrders: [] },
    ],
  });
});

/* ------------------------------------------------------------------ */
/* A03 原文未改仍列待核项                                               */
/* ------------------------------------------------------------------ */

test('A03 拟稿与旧文逐字相同：changed=false 仍列旧依据与待核项，仍恰好 6 次读', async (t) => {
  const { f, index, deps, c2 } = await mainProject(t);
  const log = readLog(f.backend.workspace);
  const ctx = { sessionId: f.ctx.sessionId, workspace: log.workspace };
  const result = await previewRevisionImpact(deps, ctx, inputFor(index, c2, 4, 'ALPHA\nBRAVO\nCHARLIE\nDELTA\n'));

  assert.equal(result.ok, true);
  assert.equal(result.order, 2);
  assert.equal(result.changed, false);
  assert.equal(result.ledger, 'present');
  assert.deepEqual(result.items, [
    { kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [4] },
    { kind: 'attitude', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [] },
    { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] },
    { kind: 'holder', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [3] },
    { kind: 'promise_start', state: 'unique_again', beforeLine: 3, afterLine: 3, laterOrders: [] },
    { kind: 'holding_state', state: 'unique_again', beforeLine: 4, afterLine: 4, laterOrders: [] },
    { kind: 'checkpoint', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [4] },
  ]);
  assert.equal(log.calls.length, 6);
});

/* ------------------------------------------------------------------ */
/* A04 CRLF 与台账缺失                                                 */
/* ------------------------------------------------------------------ */

test('A04 CRLF 正文与拟稿按 LF 规范化；台账缺失为 absent 且含缺失复查共 6 次读', async (t) => {
  const { f, index, deps } = await fixtureWithChapters(t, { '1.md': 'LINE1\r\nLINE2\r\n' });
  const c1 = chapterOf(index, 'M', 1);
  index.knowledgeRecords = [knowledge({ recordId: 'k1', basis: basisOf(c1, 'LINE2') })];
  await writeJson(f.root, INDEX_REL, index);

  const log = readLog(f.backend.workspace);
  const ctx = { sessionId: f.ctx.sessionId, workspace: log.workspace };
  const result = await previewRevisionImpact(deps, ctx, inputFor(index, c1, 1, 'X\r\nLINE2\r\n'));

  assert.deepEqual(result, {
    ok: true,
    order: 1,
    changed: true,
    ledger: 'absent',
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: 2, afterLine: 2, laterOrders: [] }],
  });
  assert.deepEqual(log.calls, [
    INDEX_REL, 'book/1.md', LEDGER_REL,
    INDEX_REL, 'book/1.md', LEDGER_REL,
  ]);
});

/* ------------------------------------------------------------------ */
/* A05 拟稿参数中途变更                                                 */
/* ------------------------------------------------------------------ */

test('A05 读取期间改动输入对象：已固定的请求与路径不受影响', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B\nA\n');
  const log = readLog(f.backend.workspace, (relPath, count) => {
    if (count !== 1) return;
    input.proposedText = 'MUTATED\n';
    input.projectDir = 'nowhere';
    input.throughOrder = 999;
    input.revisionId = OLD_REV;
  });
  const ctx = { sessionId: f.ctx.sessionId, workspace: log.workspace };

  const result = await previewRevisionImpact(deps, ctx, input);

  assert.deepEqual(result, {
    ok: true,
    order: 1,
    changed: true,
    ledger: 'absent',
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [] }],
  });
  assert.equal(input.proposedText, 'MUTATED\n');
  assert.equal(input.projectDir, 'nowhere');
  assert.equal(input.throughOrder, 999);
  assert.equal(input.revisionId, OLD_REV);
  assert.equal(log.calls.includes('nowhere/.writing/project.json'), false);
});

/* ------------------------------------------------------------------ */
/* A06 末次异步之后检查会话/根/工作区变化                               */
/* ------------------------------------------------------------------ */

test('A06 第六次读取后换根、换会话或换工作区对象：整份 stale', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B\nA\n');

  async function callMutating(mutate) {
    let ctx;
    const log = readLog(f.backend.workspace, (relPath, count) => {
      if (count === 6) mutate(log.workspace, ctx);
    });
    ctx = { sessionId: f.ctx.sessionId, workspace: log.workspace };
    return previewRevisionImpact(deps, ctx, input);
  }

  assertFailure(await callMutating(workspace => { workspace.rootDisplay = 'MUTATED-ROOT'; }), 'stale');
  assertFailure(await callMutating((workspace, ctx) => { ctx.sessionId = 'other-session'; }), 'stale');
  assertFailure(await callMutating((workspace, ctx) => { ctx.workspace = {}; }), 'stale');
});

/* ------------------------------------------------------------------ */
/* A07 索引第二遍漂移/缺失                                              */
/* ------------------------------------------------------------------ */

test('A07 第二遍索引漂移或缺失：整份 stale', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const indexText = await readTextFile(f.root, INDEX_REL);
  const input = inputFor(index, c1, 1, 'B\nA\n');

  function altering(mode) {
    let seen = 0;
    const workspace = {
      rootDisplay: f.backend.workspace.rootDisplay,
      async readText(relPath) {
        if (relPath === INDEX_REL) {
          seen += 1;
          if (seen === 2) {
            return mode === 'drift'
              ? { ok: true, text: `${indexText} ` }
              : { ok: false, code: 'not_found', message: 'gone' };
          }
        }
        return f.backend.workspace.readText(relPath);
      },
    };
    return workspace;
  }

  assertFailure(await previewRevisionImpact(deps, { sessionId: f.ctx.sessionId, workspace: altering('drift') }, input), 'stale');
  assertFailure(await previewRevisionImpact(deps, { sessionId: f.ctx.sessionId, workspace: altering('missing') }, input), 'stale');
});

/* ------------------------------------------------------------------ */
/* A08 台账第二遍漂移/缺失、缺失后出现                                  */
/* ------------------------------------------------------------------ */

test('A08 第二遍台账漂移、缺失或缺失后出现：整份 stale', async (t) => {
  const { f, index, deps } = await fixtureWithChapters(t, { '1.md': 'A\n' });
  const c1 = chapterOf(index, 'M', 1);
  const ledgerText = JSON.stringify({
    version: 1,
    projectId: index.projectId,
    lines: [{
      id: 'L1',
      title: 'Line',
      checkpoints: [{ branchId: 'M', chapterOrder: 1, basis: basisOf(c1, 'A'), progress: 'p', pending: null }],
    }],
  });
  await writeText(f.root, LEDGER_REL, ledgerText);
  const input = inputFor(index, c1, 1, 'A\n');

  function altering(inner, onSecond) {
    let seen = 0;
    const workspace = {
      rootDisplay: inner.rootDisplay,
      async readText(relPath) {
        if (relPath === LEDGER_REL) {
          seen += 1;
          if (seen === 2) return onSecond();
        }
        return inner.readText(relPath);
      },
    };
    return workspace;
  }

  assertFailure(await previewRevisionImpact(deps, {
    sessionId: f.ctx.sessionId,
    workspace: altering(f.backend.workspace, () => ({ ok: true, text: `${ledgerText} ` })),
  }, input), 'stale');
  assertFailure(await previewRevisionImpact(deps, {
    sessionId: f.ctx.sessionId,
    workspace: altering(f.backend.workspace, () => ({ ok: false, code: 'not_found', message: 'gone' })),
  }, input), 'stale');

  const absent = await simpleProject(t);
  const absentInput = inputFor(absent.index, absent.c1, 1, 'B\nA\n');
  assertFailure(await previewRevisionImpact(absent.deps, {
    sessionId: absent.f.ctx.sessionId,
    workspace: altering(absent.f.backend.workspace, () => ({ ok: true, text: '{}' })),
  }, absentInput), 'stale');
});

/* ------------------------------------------------------------------ */
/* A09 正文第二遍漂移/缺失                                              */
/* ------------------------------------------------------------------ */

test('A09 第二遍正文漂移或缺失：整份 stale', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B\nA\n');

  function altering(onSecond) {
    let seen = 0;
    const workspace = {
      rootDisplay: f.backend.workspace.rootDisplay,
      async readText(relPath) {
        if (relPath === 'book/1.md') {
          seen += 1;
          if (seen === 2) return onSecond();
        }
        return f.backend.workspace.readText(relPath);
      },
    };
    return workspace;
  }

  assertFailure(await previewRevisionImpact(deps, {
    sessionId: f.ctx.sessionId,
    workspace: altering(() => ({ ok: true, text: 'A\nEXTRA\n' })),
  }, input), 'stale');
  assertFailure(await previewRevisionImpact(deps, {
    sessionId: f.ctx.sessionId,
    workspace: altering(() => ({ ok: false, code: 'not_found', message: 'gone' })),
  }, input), 'stale');
});

/* ------------------------------------------------------------------ */
/* A10 初始缺失与坏 JSON                                               */
/* ------------------------------------------------------------------ */

test('A10 索引缺失 scope、坏 JSON/坏索引 invalid、正文缺失 stale', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const originalIndex = await readTextFile(f.root, INDEX_REL);
  const originalChapter = await readTextFile(f.root, 'book/1.md');
  const input = inputFor(index, c1, 1, 'B\nA\n');

  await rm(pathIn(f.root, INDEX_REL));
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'scope');
  await writeText(f.root, INDEX_REL, originalIndex);

  await writeText(f.root, INDEX_REL, '{');
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'invalid');
  await writeText(f.root, INDEX_REL, originalIndex);

  const wrongVersion = JSON.parse(originalIndex);
  wrongVersion.version = 99;
  await writeJson(f.root, INDEX_REL, wrongVersion);
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'invalid');
  await writeText(f.root, INDEX_REL, originalIndex);

  await rm(pathIn(f.root, 'book/1.md'));
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'stale');
  await writeText(f.root, 'book/1.md', originalChapter);
});

/* ------------------------------------------------------------------ */
/* A11 台账坏内容、超长与异项目                                        */
/* ------------------------------------------------------------------ */

test('A11 台账坏 JSON/null invalid、超长 limit、异项目 scope', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B\nA\n');

  await writeText(f.root, LEDGER_REL, '{');
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'invalid');

  await writeText(f.root, LEDGER_REL, 'null');
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'invalid');

  const wrongProject = {
    version: 1,
    projectId: 'OTHER',
    lines: [{
      id: 'L1',
      title: 'Line',
      checkpoints: [{ branchId: 'M', chapterOrder: 1, basis: basisOf(c1, 'A'), progress: 'p', pending: null }],
    }],
  };
  await writeJson(f.root, LEDGER_REL, wrongProject);
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'scope');

  await writeText(f.root, LEDGER_REL, ' '.repeat(400_001));
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'limit');
});

/* ------------------------------------------------------------------ */
/* A12 范围与目标修订                                                  */
/* ------------------------------------------------------------------ */

test('A12 项目/支线/目标/截止范围不符 scope；目标修订不符 stale；越界控制路径不外读', async (t) => {
  const { f, index, deps } = await fixtureWithChapters(t, { '1.md': 'ONE\n', '2.md': 'TWO\n' });
  const c2 = chapterOf(index, 'M', 2);
  const base = inputFor(index, c2, 2, 'CHANGED\n');

  assertFailure(await previewRevisionImpact(deps, f.ctx, { ...base, projectId: 'OTHER' }), 'scope');
  assertFailure(await previewRevisionImpact(deps, f.ctx, { ...base, branchId: 'X' }), 'scope');
  assertFailure(await previewRevisionImpact(deps, f.ctx, { ...base, chapterId: 'NOPE' }), 'scope');
  assertFailure(await previewRevisionImpact(deps, f.ctx, { ...base, throughOrder: 9 }), 'scope');
  assertFailure(await previewRevisionImpact(deps, f.ctx, { ...base, throughOrder: 1 }), 'scope');
  assertFailure(await previewRevisionImpact(deps, f.ctx, { ...base, revisionId: OLD_REV }), 'stale');

  const unsafe = JSON.parse(await readTextFile(f.root, INDEX_REL));
  const unsafeTarget = unsafe.chapters.find(item => item.id === c2.id);
  unsafeTarget.file = '.writing/project.json';
  await writeJson(f.root, INDEX_REL, unsafe);
  assertFailure(await previewRevisionImpact(deps, f.ctx, base), 'scope');
});

/* ------------------------------------------------------------------ */
/* A13 非法输入零读取                                                  */
/* ------------------------------------------------------------------ */

test('A13 非法输入结构、编号、章序、目录与拟稿：invalid/limit 且零读取；空原型合法', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const log = readLog(f.backend.workspace);
  const ctx = { sessionId: f.ctx.sessionId, workspace: log.workspace };
  const base = inputFor(index, c1, 1, 'A\n');

  const cases = [];
  cases.push(['null', null, 'invalid']);
  cases.push(['数组', [], 'invalid']);
  cases.push(['日期', new Date(0), 'invalid']);
  cases.push(['继承根', Object.create(base), 'invalid']);

  const missing = { ...base };
  delete missing.proposedText;
  cases.push(['缺 proposedText', missing, 'invalid']);

  cases.push(['多余键', { ...base, extra: 1 }, 'invalid']);
  cases.push(['symbol 键', { ...base, [Symbol('extra')]: 1 }, 'invalid']);

  const hidden = { ...base };
  Object.defineProperty(hidden, 'proposedText', { value: base.proposedText, enumerable: false });
  cases.push(['非枚举键', hidden, 'invalid']);

  const accessor = { ...base };
  Object.defineProperty(accessor, 'projectId', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('must not read'); },
  });
  cases.push(['访问器', accessor, 'invalid']);

  cases.push(['项目号前空白', { ...base, projectId: ' P' }, 'invalid']);
  cases.push(['项目号换行', { ...base, projectId: 'P\n' }, 'invalid']);
  cases.push(['项目号超长', { ...base, projectId: 'P'.repeat(201) }, 'invalid']);
  cases.push(['项目号分隔符', { ...base, projectId: 'P\u2028' }, 'invalid']);
  cases.push(['支线号空', { ...base, branchId: '' }, 'invalid']);
  cases.push(['章节号控制符', { ...base, chapterId: 'H\u0000' }, 'invalid']);
  cases.push(['修订格式错', { ...base, revisionId: 'sha256:xyz' }, 'invalid']);
  cases.push(['章序 0', { ...base, throughOrder: 0 }, 'invalid']);
  cases.push(['章序小数', { ...base, throughOrder: 1.5 }, 'invalid']);
  cases.push(['章序字符串', { ...base, throughOrder: '1' }, 'invalid']);
  cases.push(['章序超安全整数', { ...base, throughOrder: Number.MAX_SAFE_INTEGER + 1 }, 'invalid']);
  cases.push(['目录数字', { ...base, projectDir: 5 }, 'invalid']);
  cases.push(['目录反斜杠', { ...base, projectDir: 'a\\b' }, 'invalid']);
  cases.push(['目录绝对', { ...base, projectDir: '/abs' }, 'invalid']);
  cases.push(['目录越界', { ...base, projectDir: 'a/../b' }, 'invalid']);
  cases.push(['目录 null', { ...base, projectDir: null }, 'invalid']);
  cases.push(['拟稿空', { ...base, proposedText: '' }, 'invalid']);
  cases.push(['拟稿纯空白', { ...base, proposedText: ' \t\n' }, 'invalid']);
  cases.push(['拟稿高代理项', { ...base, proposedText: '\ud800' }, 'invalid']);
  cases.push(['拟稿低代理项', { ...base, proposedText: '\udc00' }, 'invalid']);
  cases.push(['拟稿超长', { ...base, proposedText: 'a'.repeat(1_000_001) }, 'limit']);

  for (const [label, value, code] of cases) {
    log.calls.length = 0;
    const result = await previewRevisionImpact(deps, ctx, value);
    assertFailure(result, code);
    assert.equal(log.calls.length, 0, `${label}：非法输入必须零读取`);
  }

  const nullPrototype = Object.create(null);
  Object.assign(nullPrototype, base);
  log.calls.length = 0;
  const okResult = await previewRevisionImpact(deps, ctx, nullPrototype);
  assert.deepEqual(okResult, {
    ok: true,
    order: 1,
    changed: false,
    ledger: 'absent',
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [] }],
  });
  assert.equal(log.calls.length, 6, '空原型合法输入应正常 6 次读');
});

/* ------------------------------------------------------------------ */
/* A14 projectDir 省略与空串                                           */
/* ------------------------------------------------------------------ */

test('A14 projectDir 省略或精确空串都指向工作区根', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const base = inputFor(index, c1, 1, 'B\nA\n');
  const expected = {
    ok: true,
    order: 1,
    changed: true,
    ledger: 'absent',
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [] }],
  };

  const firstLog = readLog(f.backend.workspace);
  const first = await previewRevisionImpact(deps, { sessionId: f.ctx.sessionId, workspace: firstLog.workspace }, base);
  assert.deepEqual(first, expected);
  assert.deepEqual(firstLog.calls, [
    INDEX_REL, 'book/1.md', LEDGER_REL,
    INDEX_REL, 'book/1.md', LEDGER_REL,
  ]);

  const secondLog = readLog(f.backend.workspace);
  const second = await previewRevisionImpact(deps, { sessionId: f.ctx.sessionId, workspace: secondLog.workspace }, { ...base, projectDir: '' });
  assert.deepEqual(second, expected);
  assert.deepEqual(secondLog.calls, firstLog.calls);
});

/* ------------------------------------------------------------------ */
/* A15 嵌套 projectDir                                                 */
/* ------------------------------------------------------------------ */

test('A15 嵌套 projectDir：只读项目内索引、目标章与台账，不读根项目', async (t) => {
  const { f, deps } = await fixtureWithChapters(t, { 'seed.md': 'SEED\n' });
  const revision = sha('NEST\n');
  const nestedIndex = {
    version: 4,
    projectId: 'PN',
    title: 'Nested',
    branches: [{ id: 'M', title: 'Main', dir: 'book' }],
    chapters: [{
      id: 'N2',
      branchId: 'M',
      order: 2,
      title: 'N2',
      file: 'book/2.md',
      revisionId: revision,
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00Z',
    }],
    storyRecords: [],
    knowledgeRecords: [knowledge({ recordId: 'kn', basis: { chapterId: 'N2', revisionId: revision, quote: 'NEST' } })],
    relationshipRecords: [],
    storyState: [],
  };
  await writeText(f.root, 'proj/book/2.md', 'NEST\n');
  await writeJson(f.root, 'proj/.writing/project.json', nestedIndex);

  const log = readLog(f.backend.workspace);
  const input = {
    projectId: 'PN',
    branchId: 'M',
    chapterId: 'N2',
    revisionId: revision,
    throughOrder: 2,
    proposedText: 'X\nNEST\n',
    projectDir: 'proj',
  };
  const result = await previewRevisionImpact(deps, { sessionId: f.ctx.sessionId, workspace: log.workspace }, input);

  assert.deepEqual(result, {
    ok: true,
    order: 2,
    changed: true,
    ledger: 'absent',
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [] }],
  });
  assert.deepEqual(log.calls, [
    'proj/.writing/project.json', 'proj/book/2.md', 'proj/.writing/plotline-ledger.json',
    'proj/.writing/project.json', 'proj/book/2.md', 'proj/.writing/plotline-ledger.json',
  ]);
});

/* ------------------------------------------------------------------ */
/* A16 错误 storyState 投影                                            */
/* ------------------------------------------------------------------ */

test('A16 错误 storyState 投影不参与：只按解析后的 storyRecords 判定', async (t) => {
  const { f, index, deps } = await fixtureWithChapters(t, { '1.md': 'ALPHA\nBRAVO\n' });
  const c1 = chapterOf(index, 'M', 1);
  index.storyRecords = [holding({ recordId: 'd1', holdingId: 'd1', holder: 'P1', basis: basisOf(c1, 'ALPHA') })];
  index.storyState = [{ key: 'OTHER', value: 'x', basis: basisOf(c1, 'BRAVO') }];
  await writeJson(f.root, INDEX_REL, index);

  const result = await previewRevisionImpact(deps, f.ctx, inputFor(index, c1, 1, 'BRAVO\nALPHA\n'));

  assert.deepEqual(result, {
    ok: true,
    order: 1,
    changed: true,
    ledger: 'absent',
    items: [{ kind: 'holder', state: 'unique_again', beforeLine: 1, afterLine: 2, laterOrders: [] }],
  });
});

/* ------------------------------------------------------------------ */
/* A17 257 章项目只读目标章                                            */
/* ------------------------------------------------------------------ */

test('A17 257 章项目：正例仍固定 6 次读，只读目标章，不扫描全书', async (t) => {
  const chapters = {};
  for (let order = 1; order <= 257; order += 1) {
    chapters[`${String(order).padStart(3, '0')}.md`] = `C${order}\n`;
  }
  const { f, index, deps } = await fixtureWithChapters(t, chapters);
  const c2 = chapterOf(index, 'M', 2);
  const c257 = chapterOf(index, 'M', 257);
  index.knowledgeRecords = [
    knowledge({ recordId: 'k1', knowledgeId: 'k1', basis: basisOf(c2, 'C2') }),
    knowledge({ recordId: 'k2', knowledgeId: 'k1', basis: basisOf(c257, 'C257'), previousRecordId: 'k1' }),
  ];
  await writeJson(f.root, INDEX_REL, index);

  const log = readLog(f.backend.workspace);
  const result = await previewRevisionImpact(deps, { sessionId: f.ctx.sessionId, workspace: log.workspace }, inputFor(index, c2, 257, 'C2\n'));

  assert.deepEqual(result, {
    ok: true,
    order: 2,
    changed: false,
    ledger: 'absent',
    items: [{ kind: 'acquired', state: 'unique_again', beforeLine: 1, afterLine: 1, laterOrders: [257] }],
  });
  assert.deepEqual(log.calls, [
    INDEX_REL, 'book/002.md', LEDGER_REL,
    INDEX_REL, 'book/002.md', LEDGER_REL,
  ]);
});

/* ------------------------------------------------------------------ */
/* A18 合并 256 项上限                                                 */
/* ------------------------------------------------------------------ */

test('A18 合并超过 256 项：C 128 + R 128 + D 1 整份 limit', async (t) => {
  const { f, index, deps } = await fixtureWithChapters(t, { '1.md': 'OPEN\n', '2.md': 'TARGET\n' });
  const c2 = chapterOf(index, 'M', 2);
  index.knowledgeRecords = Array.from({ length: 128 }, (_, position) => knowledge({
    recordId: `k${position}`,
    knowledgeId: `k${position}`,
    basis: basisOf(c2, 'TARGET'),
  }));
  index.relationshipRecords = Array.from({ length: 128 }, (_, position) => relationship({
    recordId: `r${position}`,
    relationshipId: `r${position}`,
    basis: basisOf(c2, 'TARGET'),
  }));
  index.storyRecords = [holding({ recordId: 'd0', holdingId: 'd0', holder: 'P1', basis: basisOf(c2, 'TARGET') })];
  await writeJson(f.root, INDEX_REL, index);

  const result = await previewRevisionImpact(deps, f.ctx, inputFor(index, c2, 2, 'CHANGED\nTARGET\n'));

  assertFailure(result, 'limit');
});

/* ------------------------------------------------------------------ */
/* A19 合并 laterOrders 1024 上限                                      */
/* ------------------------------------------------------------------ */

test('A19 合计 laterOrders 超过 1024：17 线各 64 个整份 limit', async (t) => {
  const chapters = {};
  for (let order = 1; order <= 66; order += 1) {
    chapters[`${String(order).padStart(3, '0')}.md`] = `Q${order}\n`;
  }
  const { f, index, deps } = await fixtureWithChapters(t, chapters);
  const c2 = chapterOf(index, 'M', 2);
  const lines = [];
  for (let lineIndex = 0; lineIndex < 17; lineIndex += 1) {
    const checkpoints = [];
    for (let order = 2; order <= 66; order += 1) {
      const chapter = chapterOf(index, 'M', order);
      checkpoints.push({
        branchId: 'M',
        chapterOrder: order,
        basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote: `Q${order}` },
        progress: 'p',
        pending: null,
      });
    }
    lines.push({ id: `L${lineIndex}`, title: `Line${lineIndex}`, checkpoints });
  }
  const ledger = { version: 1, projectId: index.projectId, lines };
  const ledgerText = JSON.stringify(ledger);
  assert.ok(ledgerText.length < 400_000, '夹具台账应在长度上限内，才能测到合并 laterOrders 上限');
  await writeText(f.root, LEDGER_REL, ledgerText);

  const result = await previewRevisionImpact(deps, f.ctx, inputFor(index, c2, 66, 'Q2\n'));

  assertFailure(result, 'limit');
});

/* ------------------------------------------------------------------ */
/* A20 读取与哈希端口异常                                              */
/* ------------------------------------------------------------------ */

test('A20 读取抛出、读取返回 io、哈希抛出或返回坏格式：固定 read', async (t) => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B\nA\n');
  const sessionId = f.ctx.sessionId;

  const throwingRead = {
    rootDisplay: f.backend.workspace.rootDisplay,
    async readText() { throw new Error('read-boom'); },
  };
  assertFailure(await previewRevisionImpact(deps, { sessionId, workspace: throwingRead }, input), 'read');

  const ioRead = {
    rootDisplay: f.backend.workspace.rootDisplay,
    async readText() { return { ok: false, code: 'io', message: 'io-boom' }; },
  };
  assertFailure(await previewRevisionImpact(deps, { sessionId, workspace: ioRead }, input), 'read');

  const throwingHash = { hasher: { async sha256() { throw new Error('hash-boom'); } } };
  assertFailure(await previewRevisionImpact(throwingHash, f.ctx, input), 'read');

  const badHash = { hasher: { async sha256() { return 'not-a-revision'; } } };
  assertFailure(await previewRevisionImpact(badHash, f.ctx, input), 'read');
});

test('A21 核对原始身份，不能靠裁边换支、合并两条所知或连到另一件物品', async t => {
  const { f, index, deps, c2 } = await mainProject(t);
  const input = inputFor(index, c2, 4, 'B');
  for (const edit of [
    raw => { raw.knowledgeRecords[1].knowledgeId = ' k1'; },
    raw => { raw.knowledgeRecords[0].holder = 'P1 '; },
    raw => { raw.relationshipRecords[1].causeChapterId = ' ' + c2.id; },
    raw => { raw.relationshipRecords[0].branchId = 'M '; },
    raw => { raw.storyRecords[1].holdingId = 'd1 '; },
    raw => { raw.storyRecords[2].promiseId = ' w1'; },
  ]) {
    const raw = structuredClone(index);
    edit(raw);
    await writeJson(f.root, INDEX_REL, raw);
    assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'invalid');
  }
});

test('A22 只有旧状态投影时不回造正式关联，显式空事件表仍优先', async t => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B');
  index.storyState = [{ key: 'T', value: 'S', basis: basisOf(c1, 'A') }];
  delete index.storyRecords;
  await writeJson(f.root, INDEX_REL, index);
  assertFailure(await previewRevisionImpact(deps, f.ctx, input), 'invalid');
  index.storyRecords = [];
  await writeJson(f.root, INDEX_REL, index);
  const result = await previewRevisionImpact(deps, f.ctx, input);
  assert.equal(result.ok, true);
  assert.deepEqual(result.items.map(item => item.kind), ['acquired']);
});

test('A23 第一次读取后换会话即停，不能等第二次读取时换回来', async t => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const input = inputFor(index, c1, 1, 'B');
  const log = readLog(f.backend.workspace, (_, count) => {
    if (count === 1) ctx.sessionId = 'new-session';
    if (count === 2) ctx.sessionId = f.ctx.sessionId;
  });
  const ctx = { ...f.ctx, workspace: log.workspace };
  assertFailure(await previewRevisionImpact(deps, ctx, input), 'stale');
  assert.deepEqual(log.calls, [INDEX_REL]);
});

test('A24 首次摘要返回时换根，在读台账前停止', async t => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const initial = f.backend.workspace.rootDisplay;
  const log = readLog(f.backend.workspace, (_, count) => {
    if (count === 3) log.workspace.rootDisplay = initial;
  });
  let n = 0;
  const hasher = { async sha256(text) {
    if (++n === 1) log.workspace.rootDisplay = 'other-root';
    return deps.hasher.sha256(text);
  } };
  const ctx = { ...f.ctx, workspace: log.workspace };
  assertFailure(await previewRevisionImpact({ hasher }, ctx, inputFor(index, c1, 1, 'B')), 'stale');
  assert.equal(log.calls.length, 2);
});

test('A25 无工作区或会话身份不得读取', async t => {
  const { f, index, deps, c1 } = await simpleProject(t);
  const log = readLog(f.backend.workspace);
  const input = inputFor(index, c1, 1, 'B');
  assertFailure(await previewRevisionImpact(deps, { sessionId: '', workspace: log.workspace }, input), 'invalid');
  log.workspace.rootDisplay = '';
  assertFailure(await previewRevisionImpact(deps, { ...f.ctx, workspace: log.workspace }, input), 'invalid');
  assert.equal(log.calls.length, 0);
});

test('A26 索引把大小写变体的控制目录列作章节时不读正文', async t => {
  const { f, index, deps, c1 } = await simpleProject(t);
  c1.file = 'book/.WRITING/project.json';
  await writeJson(f.root, INDEX_REL, index);
  const log = readLog(f.backend.workspace);
  const input = inputFor(index, c1, 1, 'B');
  assertFailure(await previewRevisionImpact(deps, { ...f.ctx, workspace: log.workspace }, input), 'scope');
  assert.deepEqual(log.calls, [INDEX_REL]);
});
