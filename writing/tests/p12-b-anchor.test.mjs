/**
 * 并行 12｜B：从已选试读卡锁定可试改正式旧章的真实行为测试。
 *
 * 只使用本文件自造的短串与临时工程：真实 WritingService（stageTrialOnly）走
 * begin → freezeDraft → reviewDraft → previewDraft → bindStageTrialPreviewSource 造真实绑定，
 * 再通过 ../dist/application/revision-anchor.js 的 readRevisionAnchor 验证行为。
 * 不读取任务附件、真实作品、会话、凭据、其它工作树或验收材料。
 *
 * 覆盖：正常锁章/无说听、同一稿多卡与同文同版换卡、无关正文与台账零读、成功不泄漏、
 * 嵌套 projectDir/支线、projectDir 等价、错方向、截止接点、章序空洞与异支线不退回、
 * 改旧章不改索引、只改 mtime、目标丢失/IO/异常、超长 limit、索引/接点漂移、
 * 控制目录大小写变体与越界路径、会话/工作区/根漂移、异步改输入、非法输入与坏依赖零读、
 * 服务与哈希异常只回固定码、stamp 覆盖与稳定、跨调用不缓存。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';
import { WritingService } from '../dist/application/writing-service.js';
import { readRevisionAnchor } from '../dist/application/revision-anchor.js';

const INDEX_REL = '.writing/project.json';
const SESSION = 'anchor-session';
const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const pathIn = (root, rel) => join(root, ...rel.split('/'));

async function writeText(root, rel, text) {
  const file = pathIn(root, rel);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

async function readJson(root, rel) {
  return JSON.parse(await readFile(pathIn(root, rel), 'utf8'));
}

async function writeJson(root, rel, value) {
  await writeText(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

async function rewriteIndex(root, mutate) {
  const rel = pathIn(root, INDEX_REL);
  const index = JSON.parse(await readFile(rel, 'utf8'));
  await mutate(index);
  await writeFile(rel, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
}

function assertFailure(result, code) {
  assert.deepEqual(result, { ok: false, code }, `实际：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result), ['ok', 'code'], '失败只能有 ok/code 两键');
}

/* ------------------------------------------------------------------ */
/* 真实夹具与绑定                                                       */
/* ------------------------------------------------------------------ */

function makeAuthor(state) {
  return {
    async choosePredecessor(request) {
      const candidate = request.candidates[0];
      assert.ok(candidate, '夹具必须有可选前章');
      return { kind: 'chosen', chapterId: candidate.chapterId };
    },
    async chooseTrialPreview() {
      return { kind: 'declined', reason: 'unused' };
    },
    async chooseTrialPreviewBind(request) {
      state.asked.push(request);
      const wanted = state.pick;
      let chosen;
      if (wanted === undefined) {
        chosen = request.candidates[0];
      } else {
        chosen = request.candidates.find(item => {
          try {
            return JSON.parse(item.candidateKey)[4] === wanted;
          } catch {
            return false;
          }
        });
      }
      assert.ok(chosen, `绑定选卡找不到：${String(wanted)}`);
      return { kind: 'chosen', candidateKey: chosen.candidateKey };
    },
  };
}

function createStage(fixture) {
  const state = { pick: undefined, asked: [] };
  const service = new WritingService({
    author: makeAuthor(state),
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  return { service, state, ctx: { sessionId: SESSION, workspace: fixture.backend.workspace } };
}

async function rootProject(t, {
  chapters = { '1.md': 'ONE-ANCHOR\n', '2.md': 'TWO-MIDDLE\n', '3.md': 'THREE-PREDECESSOR\n' },
  branchDir = 'book',
  branchId = 'main',
  title = '合成旧章作品',
} = {}) {
  const fixture = await createFixture({
    title,
    branches: [{ id: branchId, title: '主线', dir: branchDir, chapters }],
  });
  t.after(() => fixture.cleanup());
  return { fixture, ...createStage(fixture) };
}

async function addCards(env, text, { previews = 1, projectDir } = {}) {
  const suffix = projectDir === undefined ? {} : { projectDir };
  const begun = await env.service.begin(env.ctx, suffix);
  assert.equal(begun.ok, true, `起稿失败：${JSON.stringify(begun)}`);
  const frozen = await env.service.freezeDraft(env.ctx, {
    continuationId: begun.continuationId, text, ...suffix,
  });
  assert.equal(frozen.ok, true, `冻结失败：${JSON.stringify(frozen)}`);
  const reviewed = await env.service.reviewDraft(env.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '同版通过。', findings: [], ...suffix,
  });
  assert.equal(reviewed.ok, true, `审核失败：${JSON.stringify(reviewed)}`);
  const previewIds = [];
  for (let index = 0; index < previews; index += 1) {
    const previewed = await env.service.previewDraft(env.ctx, {
      continuationId: begun.continuationId, draftId: frozen.draftId, ...suffix,
    });
    assert.equal(previewed.ok, true, `试读失败：${JSON.stringify(previewed)}`);
    previewIds.push(previewed.previewId);
  }
  return {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    reviewId: reviewed.reviewId,
    previewIds,
    textSha256: frozen.textSha256,
  };
}

async function bindCard(env, previewId, { callId = 'bind-call-1', projectDir } = {}) {
  env.state.pick = previewId;
  const bound = await env.service.bindStageTrialPreviewSource(env.ctx, {
    callId, ...(projectDir === undefined ? {} : { projectDir }),
  });
  assert.equal(bound.ok, true, `绑定失败：${JSON.stringify(bound)}`);
  return bound;
}

async function setupBound(t, options = {}) {
  const project = await rootProject(t, options.project);
  const draftText = options.draftText ?? 'DRAFT-ONLY-BODY\n\nSECOND-DRAFT-LINE\n';
  const cards = await addCards(project, draftText, {
    previews: options.previews ?? 1,
    projectDir: options.projectDir,
  });
  const previewIndex = options.bindPreviewIndex ?? cards.previewIds.length - 1;
  const previewId = cards.previewIds[previewIndex] ?? cards.previewIds[0];
  const bound = await bindCard(project, previewId, {
    callId: options.callId ?? 'bind-call-1',
    projectDir: options.projectDir,
  });
  return { ...project, cards, bound, previewId, draftText };
}

function argsFor(bound, chapterOrder, extra = {}) {
  return { trialTaskId: bound.trialTaskId, chapterOrder, ...extra };
}

/* ------------------------------------------------------------------ */
/* 可观测的 workspace / hasher / service 包装（仍调用真实实现）          */
/* ------------------------------------------------------------------ */

function instrumentWorkspace(inner, hooks = {}) {
  const state = { calls: [] };
  const workspace = {
    rootDisplay: inner.rootDisplay,
    async readText(relPath) {
      assert.equal(this, workspace, 'workspace.readText 必须保留 this');
      state.calls.push(relPath);
      if (hooks.beforeRead) await hooks.beforeRead(relPath, state.calls.length, workspace);
      if (hooks.read) {
        const replaced = await hooks.read(relPath, state.calls.length, workspace);
        if (replaced !== undefined) return replaced;
      }
      const result = await inner.readText(relPath);
      if (hooks.afterRead) await hooks.afterRead(relPath, result, state.calls.length, workspace);
      return result;
    },
  };
  return { workspace, state };
}

function instrumentHasher(inner, hooks = {}) {
  const state = { texts: [] };
  const hasher = {
    async sha256(text) {
      assert.equal(this, hasher, 'hasher.sha256 必须保留 this');
      state.texts.push(text);
      if (hooks.before) await hooks.before(text, state.texts.length);
      const result = await inner.sha256(text);
      if (hooks.after) await hooks.after(result, text, state.texts.length);
      return result;
    },
  };
  return { hasher, state };
}

function instrumentService(inner, hooks = {}) {
  const state = { calls: 0, inputs: [], contexts: [] };
  const service = {
    async readStageTrialBind(ctx, input) {
      assert.equal(this, service, 'service.readStageTrialBind 必须保留 this');
      state.calls += 1;
      state.contexts.push(ctx);
      state.inputs.push(input);
      if (hooks.before) await hooks.before(ctx, input);
      let result;
      try {
        result = await inner.readStageTrialBind(ctx, input);
      } catch (error) {
        if (hooks.afterThrow) await hooks.afterThrow(error, ctx, input);
        throw error;
      }
      if (hooks.map) result = await hooks.map(result, ctx, input);
      if (hooks.after) await hooks.after(result, ctx, input);
      return result;
    },
  };
  return { service, state };
}

/* ------------------------------------------------------------------ */
/* B01 正常锁章                                                         */
/* ------------------------------------------------------------------ */

test('B01 正常锁定：真实绑定后的字段、LF 原文与 stamp 精确；无说听也能读，this 保持', async t => {
  const env = await setupBound(t);
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 };
  const snapshot = { ...input };
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const svc = instrumentService(env.service);
  const ctx = { sessionId: SESSION, workspace: ws.workspace };

  const result = await readRevisionAnchor({ service: svc.service, hasher: hasher.hasher }, ctx, input);

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(result), ['ok', 'anchor']);
  assert.deepEqual(Object.keys(result.anchor), [
    'projectId', 'projectDir', 'branchId', 'chapterId', 'revisionId', 'order', 'throughOrder', 'text', 'stamp',
  ]);
  const index = await readJson(env.fixture.root, INDEX_REL);
  const target = index.chapters.find(chapter => chapter.branchId === 'main' && chapter.order === 1);
  assert.ok(target);
  assert.equal(result.anchor.projectId, index.projectId);
  assert.equal(result.anchor.projectDir, '.');
  assert.equal(result.anchor.branchId, 'main');
  assert.equal(result.anchor.chapterId, target.id);
  assert.equal(result.anchor.revisionId, target.revisionId);
  assert.equal(result.anchor.order, 1);
  assert.equal(result.anchor.throughOrder, 3);
  assert.equal(result.anchor.text, 'ONE-ANCHOR\n');
  assert.match(result.anchor.stamp, /^sha256:[0-9a-f]{64}$/u);

  assert.equal(svc.state.calls, 1, 'readStageTrialBind 只调一次');
  assert.equal(svc.state.inputs[0].trialTaskId, env.bound.trialTaskId);
  assert.equal(svc.state.inputs[0].projectDir, '.');
  assert.deepEqual(hasher.state.texts.length, 2, '原 hasher 只算目标摘要与 stamp');
  assert.equal(ws.state.calls.filter(p => p === 'book/1.md').length, 1, 'B 仅另读一次目标章');
  assert.equal(ws.state.calls.includes('book/2.md'), false, '无关正文零读');
  assert.equal(ws.state.calls.includes('book/3.md'), true, '原服务只读前章');
  assert.deepEqual(input, snapshot, '输入不被修改');

  // 无说听记录：本夹具的冻结稿/试读卡没有 stageSpeech。
  const work = await readJson(env.fixture.root, `.writing/work/${env.cards.continuationId}.json`);
  assert.equal(work.previews.every(preview => preview.stageSpeech === undefined), true);
  assert.equal(work.drafts.every(draft => draft.stageSpeechPending === undefined), true);
  assert.equal(work.previews.length, 1);

  // 成功只交目标章原文，不回传前章正文或绑定稿。
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('THREE-PREDECESSOR'), false);
  assert.equal(serialized.includes(env.draftText), false);
});

/* ------------------------------------------------------------------ */
/* B02 同一稿多卡                                                       */
/* ------------------------------------------------------------------ */

test('B02 同一稿多卡：绑定实际点选的旧卡；同文同版换卡后 stamp 必变', async t => {
  const env = await setupBound(t, { previews: 2, bindPreviewIndex: 0 });
  const [oldCard, newCard] = env.cards.previewIds;
  assert.ok(oldCard && newCard && oldCard !== newCard);
  assert.equal(env.bound.source.previewId, oldCard, '绑定必须是实际点选的旧卡，不是最新卡');
  assert.equal(env.bound.card.previewId, oldCard);

  const deps = { service: env.service, hasher: env.fixture.backend.hasher };
  const ctx = { sessionId: SESSION, workspace: env.fixture.backend.workspace };
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 };
  const first = await readRevisionAnchor(deps, ctx, input);
  assert.equal(first.ok, true, JSON.stringify(first));

  // 将同一绑定文件改投同稿同版的另一张卡：versionId/任务/稿/审/前章都不变，只换实际卡。
  const work = await readJson(env.fixture.root, `.writing/work/${env.cards.continuationId}.json`);
  const other = work.previews.find(preview => preview.previewId === newCard);
  assert.ok(other);
  assert.equal(work.previews.find(preview => preview.previewId === oldCard).trialSource.versionId,
    other.trialSource.versionId, '两张卡应同版');
  const record = await readJson(env.fixture.root, env.bound.bindingFile);
  record.source.previewId = newCard;
  record.card = { previewId: newCard, sessionId: other.sessionId, deliveredAt: other.deliveredAt };
  await writeJson(env.fixture.root, env.bound.bindingFile, record);

  const second = await readRevisionAnchor(deps, ctx, input);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.anchor.text, first.anchor.text);
  assert.equal(second.anchor.revisionId, first.anchor.revisionId);
  assert.equal(second.anchor.chapterId, first.anchor.chapterId);
  assert.notEqual(second.anchor.stamp, first.anchor.stamp, '同文同版替换卡不能沿用旧 stamp');
});

/* ------------------------------------------------------------------ */
/* B03 无关正文零读与不泄漏                                              */
/* ------------------------------------------------------------------ */

test('B03 无关正文、台账、演员快照零读；成功不带出前章、绑定稿或秘密标记', async t => {
  const env = await setupBound(t, {
    project: {
      chapters: {
        '1.md': 'TARGET-ANCHOR-1\n',
        '2.md': 'UNRELATED-CHAPTER-2\n',
        '3.md': 'PREDECESSOR-ONLY-3\n',
      },
    },
    draftText: 'DRAFT-ONLY-SECRET\n',
  });
  const decoys = [
    'book/unindexed-decoy.md',
    '.writing/plotline-ledger.json',
    '.writing/work/actor-snapshot.json',
  ];
  await writeText(env.fixture.root, decoys[0], 'UNINDEXED-DECOY\n');
  await writeText(env.fixture.root, decoys[1], '{"secret":"LEDGER-SECRET"}\n');
  await writeText(env.fixture.root, decoys[2], '{"secret":"ACTOR-SECRET"}\n');

  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const result = await readRevisionAnchor(
    { service: env.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: ws.workspace },
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  for (const decoy of decoys) assert.equal(ws.state.calls.includes(decoy), false, `不得读取 ${decoy}`);
  assert.equal(ws.state.calls.includes('book/2.md'), false, '索引里的无关章也不读');
  assert.equal(ws.state.calls.filter(rel => rel === 'book/1.md').length, 1, '目标章只另读一次');
  assert.equal(result.anchor.text, 'TARGET-ANCHOR-1\n');

  const serialized = JSON.stringify(result);
  for (const marker of ['PREDECESSOR-ONLY-3', 'DRAFT-ONLY-SECRET', 'LEDGER-SECRET', 'ACTOR-SECRET', 'UNINDEXED-DECOY', 'UNRELATED-CHAPTER-2']) {
    assert.equal(serialized.includes(marker), false, `成功结果不得带出 ${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* B04 嵌套目录                                                         */
/* ------------------------------------------------------------------ */

test('B04 嵌套 projectDir 与嵌套支线：只读嵌套索引和目标章，不读根项目同号正文', async t => {
  const env = await rootProject(t, { chapters: { '1.md': 'ROOT-ONLY\n' } });
  const nestedChapters = {
    '1.md': 'NEST-ONE\n',
    '2.md': 'NEST-TWO\n',
    '3.md': 'NEST-THREE\n',
  };
  for (const [name, text] of Object.entries(nestedChapters)) {
    await writeText(env.fixture.root, `nest/deep/books/part/${name}`, text);
  }
  const init = await env.service.initProject(env.ctx, {
    projectDir: 'nest/deep',
    title: '嵌套旧章作品',
    branches: [{ id: 'nested', title: '嵌套支线', dir: 'books/part' }],
  });
  assert.equal(init.ok, true, JSON.stringify(init));

  const projectDir = 'nest/deep';
  const cards = await addCards(env, 'NEST-DRAFT\n', { projectDir });
  const bound = await bindCard(env, cards.previewIds[0], { callId: 'nest-bind', projectDir });
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const result = await readRevisionAnchor(
    { service: env.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: ws.workspace },
    { trialTaskId: bound.trialTaskId, chapterOrder: 1, projectDir },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.anchor.projectDir, projectDir);
  assert.equal(result.anchor.branchId, 'nested');
  assert.equal(result.anchor.chapterId, 'ch-nested-001');
  assert.equal(result.anchor.order, 1);
  assert.equal(result.anchor.throughOrder, 3);
  assert.equal(result.anchor.text, 'NEST-ONE\n');
  assert.equal(result.anchor.revisionId, sha('NEST-ONE\n'));
  assert.equal(ws.state.calls.includes('nest/deep/books/part/1.md'), true);
  assert.equal(ws.state.calls.includes('nest/deep/.writing/project.json'), true);
  assert.equal(ws.state.calls.includes('book/1.md'), false, '根项目同号正文不读');
  assert.equal(ws.state.calls.includes('.writing/project.json'), false, '根项目索引不读');
});

/* ------------------------------------------------------------------ */
/* B05 projectDir 等价与显式 undefined                                   */
/* ------------------------------------------------------------------ */

test('B05 projectDir 省略、空串、点等价且 stamp 相同；显式 undefined 为 invalid 零读', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const deps = { service: env.service, hasher: hasher.hasher };
  const ctx = { sessionId: SESSION, workspace: ws.workspace };

  const omitted = await readRevisionAnchor(deps, ctx, { trialTaskId: env.bound.trialTaskId, chapterOrder: 2 });
  const empty = await readRevisionAnchor(deps, ctx, { trialTaskId: env.bound.trialTaskId, chapterOrder: 2, projectDir: '' });
  const dot = await readRevisionAnchor(deps, ctx, { trialTaskId: env.bound.trialTaskId, chapterOrder: 2, projectDir: '.' });
  for (const result of [omitted, empty, dot]) assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(omitted.anchor.projectDir, '.');
  assert.equal(omitted.anchor.text, 'TWO-MIDDLE\n');
  assert.deepEqual(empty, omitted);
  assert.deepEqual(dot, omitted);

  const before = ws.state.calls.length;
  const explicit = await readRevisionAnchor(deps, ctx, {
    trialTaskId: env.bound.trialTaskId, chapterOrder: 2, projectDir: undefined,
  });
  assertFailure(explicit, 'invalid');
  assert.equal(ws.state.calls.length, before, '显式 undefined 必须零读取');
  assert.equal(hasher.state.texts.length, 6, '只有三次成功调用各两次哈希');
});

/* ------------------------------------------------------------------ */
/* B06 错方向                                                           */
/* ------------------------------------------------------------------ */

test('B06 错方向：目标章序超过冻结前章 → scope，不另读索引/目标章，不哈希', async t => {
  const env = await setupBound(t, {
    project: { chapters: { '1.md': 'ONE\n', '2.md': 'TWO\n', '3.md': 'THREE\n', '4.md': 'FOUR\n' } },
  });
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  let readsAtBind = 0;
  const wrapped = instrumentService(env.service, {
    after: () => { readsAtBind = ws.state.calls.length; },
  });
  const result = await readRevisionAnchor(
    { service: wrapped.service, hasher: hasher.hasher },
    { sessionId: SESSION, workspace: ws.workspace },
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 5 },
  );
  assertFailure(result, 'scope');
  assert.equal(wrapped.state.calls, 1);
  assert.ok(readsAtBind > 0);
  assert.equal(ws.state.calls.length, readsAtBind, 'scope 后不得另读索引或目标章');
  assert.equal(ws.state.calls.includes('book/4.md'), true, '原服务只读前章');
  assert.equal(ws.state.calls.includes('book/5.md'), false);
  assert.equal(hasher.state.texts.length, 0);
});

/* ------------------------------------------------------------------ */
/* B07 截止（目标恰为前章接点）                                          */
/* ------------------------------------------------------------------ */

test('B07 截止：目标恰为前章接点也另读重核；CRLF 规范为 LF 后与索引修订相符', async t => {
  const env = await setupBound(t, {
    project: { chapters: { '1.md': 'ONE\n', '2.md': 'TWO\n', '3.md': 'THREE-L1\r\nTHREE-L2\r\n' } },
  });
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const result = await readRevisionAnchor(
    { service: env.service, hasher: hasher.hasher },
    { sessionId: SESSION, workspace: ws.workspace },
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 3 },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.anchor.order, 3);
  assert.equal(result.anchor.throughOrder, 3);
  assert.equal(result.anchor.chapterId, env.bound.source.predecessor.chapterId);
  assert.equal(result.anchor.revisionId, sha('THREE-L1\nTHREE-L2\n'));
  assert.equal(result.anchor.text, 'THREE-L1\nTHREE-L2\n');
  assert.equal(ws.state.calls.filter(rel => rel === 'book/3.md').length, 2, '原服务核前章一次 + B 另读一次');
  assert.equal(hasher.state.texts.length, 2);
  assert.equal(hasher.state.texts[0], 'THREE-L1\nTHREE-L2\n', '第一次哈希内容是 LF 目标章');
});

/* ------------------------------------------------------------------ */
/* B08 章序空洞与异支线不退回                                            */
/* ------------------------------------------------------------------ */

test('B08 章序空洞且异支线有同序章：仍 scope、不读异支线；较低已有章可锁定', async t => {
  const env = await setupBound(t);
  await writeText(env.fixture.root, 'other-book/2.md', 'OTHER-BRANCH-2\n');
  await rewriteIndex(env.fixture.root, index => {
    index.chapters = index.chapters.filter(chapter => chapter.order !== 2);
    index.chapters.push({
      id: 'ch-other-002',
      branchId: 'other',
      order: 2,
      title: '异支线第二章',
      file: 'other-book/2.md',
      revisionId: sha('OTHER-BRANCH-2\n'),
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00.000Z',
    });
    index.branches.push({ id: 'other', title: '别的支线', dir: 'other-book' });
  });

  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const deps = { service: env.service, hasher: env.fixture.backend.hasher };
  const ctx = { sessionId: SESSION, workspace: ws.workspace };
  const gap = await readRevisionAnchor(deps, ctx, { trialTaskId: env.bound.trialTaskId, chapterOrder: 2 });
  assertFailure(gap, 'scope');
  assert.equal(ws.state.calls.includes('book/2.md'), false, '空洞章位文件不得读取');
  assert.equal(ws.state.calls.includes('other-book/2.md'), false, '不得自动退回其它支线');

  const lower = await readRevisionAnchor(deps, ctx, { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 });
  assert.equal(lower.ok, true, JSON.stringify(lower));
  assert.equal(lower.anchor.chapterId, 'ch-main-001');
  assert.equal(lower.anchor.branchId, 'main');
  assert.equal(lower.anchor.text, 'ONE-ANCHOR\n');
});

/* ------------------------------------------------------------------ */
/* B09 改旧章不改索引                                                    */
/* ------------------------------------------------------------------ */

test('B09 改旧章不改索引：摘要不符 → stale，只算一次目标哈希且不算 stamp', async t => {
  const env = await setupBound(t);
  await writeText(env.fixture.root, 'book/1.md', 'EDITED-WITHOUT-INDEX\n');
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const result = await readRevisionAnchor(
    { service: env.service, hasher: hasher.hasher },
    { sessionId: SESSION, workspace: env.fixture.backend.workspace },
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assertFailure(result, 'stale');
  assert.equal(hasher.state.texts.length, 1, '只算了目标摘要，未算 stamp');
  assert.equal(hasher.state.texts[0], 'EDITED-WITHOUT-INDEX\n');
});

/* ------------------------------------------------------------------ */
/* B10 只改文件时间 / 两次调用稳定                                        */
/* ------------------------------------------------------------------ */

test('B10 只改 mtime 不改变锚；两次相同调用 stamp 稳定且每次返回新对象', async t => {
  const env = await setupBound(t);
  const deps = { service: env.service, hasher: env.fixture.backend.hasher };
  const ctx = { sessionId: SESSION, workspace: env.fixture.backend.workspace };
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 2 };

  const first = await readRevisionAnchor(deps, ctx, input);
  const second = await readRevisionAnchor(deps, ctx, input);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second, first, '两次相同调用 stamp 与锚必须稳定');
  assert.notEqual(second, first, '不共享顶层结果对象');
  assert.notEqual(second.anchor, first.anchor, '不共享 anchor 对象');

  const file = pathIn(env.fixture.root, 'book/2.md');
  const future = new Date(Date.now() + 60_000);
  await utimes(file, future, future);
  const third = await readRevisionAnchor(deps, ctx, input);
  assert.equal(third.ok, true, JSON.stringify(third));
  assert.deepEqual(third, first, '只改文件时间不能变成另一锚');
});

/* ------------------------------------------------------------------ */
/* B11 目标消失 / IO / 读取抛错                                           */
/* ------------------------------------------------------------------ */

test('B11 目标章消失 stale；目标读返回 io 或抛错 read；错误不回显', async t => {
  {
    const env = await setupBound(t);
    await unlink(pathIn(env.fixture.root, 'book/1.md'));
    const result = await readRevisionAnchor(
      { service: env.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'stale');
  }
  {
    const env = await setupBound(t);
    const ws = instrumentWorkspace(env.fixture.backend.workspace, {
      read: relPath => relPath === 'book/1.md'
        ? { ok: false, code: 'io', message: 'SECRET-IO-MESSAGE /private/path' }
        : undefined,
    });
    const result = await readRevisionAnchor(
      { service: env.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: ws.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'read');
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
  }
  {
    const env = await setupBound(t);
    const ws = instrumentWorkspace(env.fixture.backend.workspace, {
      beforeRead: relPath => {
        if (relPath === 'book/1.md') throw new Error('SECRET-THROW-MESSAGE /private/path');
      },
    });
    const result = await readRevisionAnchor(
      { service: env.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: ws.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'read');
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
  }
});

/* ------------------------------------------------------------------ */
/* B12 正文上限                                                          */
/* ------------------------------------------------------------------ */

test('B12 目标正文超 100 万 JS 单元 limit；恰好 100 万仍可锁定', async t => {
  {
    const big = 'a'.repeat(1_000_001);
    const env = await setupBound(t, {
      project: { chapters: { '1.md': 'SHORT\n', '2.md': big, '3.md': 'PRE\n' } },
    });
    const hasher = instrumentHasher(env.fixture.backend.hasher);
    const result = await readRevisionAnchor(
      { service: env.service, hasher: hasher.hasher },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 2 },
    );
    assertFailure(result, 'limit');
    assert.equal(hasher.state.texts.length, 0, '超限必须在哈希前拒绝');
  }
  {
    const exact = 'b'.repeat(1_000_000);
    const env = await setupBound(t, {
      project: { chapters: { '1.md': 'SHORT\n', '2.md': exact, '3.md': 'PRE\n' } },
    });
    const result = await readRevisionAnchor(
      { service: env.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 2 },
    );
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.anchor.text.length, 1_000_000);
    assert.equal(result.anchor.revisionId, sha(exact));
  }
});

/* ------------------------------------------------------------------ */
/* B13 绑定核过后索引被改                                                */
/* ------------------------------------------------------------------ */

test('B13 绑定核过后索引被改：接点/索引缺失 stale，项目/支线/章位范围外 scope', async t => {
  async function run(mutate, expected, { targetRead = false } = {}) {
    const env = await setupBound(t);
    const ws = instrumentWorkspace(env.fixture.backend.workspace);
    let readsAtBind = 0;
    const wrapped = instrumentService(env.service, {
      after: async () => {
        readsAtBind = ws.state.calls.length;
        await mutate(env.fixture.root);
      },
    });
    const result = await readRevisionAnchor(
      { service: wrapped.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: ws.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, expected);
    assert.equal(wrapped.state.calls, 1);
    assert.equal(
      ws.state.calls.filter(rel => rel === 'book/1.md').length,
      targetRead ? 1 : 0,
      targetRead ? '目标修订不符需先读目标章再 stale' : '失败前不得读目标章正文',
    );
    return { ws, readsAtBind };
  }

  await run(async root => {
    const index = await readJson(root, INDEX_REL);
    const predecessor = index.chapters.find(chapter => chapter.order === 3);
    predecessor.revisionId = sha('A-DIFFERENT-PREDECESSOR\n');
    await writeJson(root, INDEX_REL, index);
  }, 'stale');

  await run(async root => {
    await unlink(pathIn(root, INDEX_REL));
  }, 'stale');

  await run(async root => {
    const index = await readJson(root, INDEX_REL);
    index.projectId = 'another-project';
    await writeJson(root, INDEX_REL, index);
  }, 'scope');

  await run(async root => {
    const index = await readJson(root, INDEX_REL);
    index.branches = [{ id: 'other', title: '别的支线', dir: 'other-book' }];
    index.chapters = [];
    await writeJson(root, INDEX_REL, index);
  }, 'scope');

  await run(async root => {
    const index = await readJson(root, INDEX_REL);
    index.chapters = index.chapters.filter(chapter => chapter.order !== 1);
    await writeJson(root, INDEX_REL, index);
  }, 'scope');

  await run(async root => {
    const index = await readJson(root, INDEX_REL);
    const target = index.chapters.find(chapter => chapter.order === 1);
    target.revisionId = sha('A-DIFFERENT-TARGET\n');
    await writeJson(root, INDEX_REL, index);
  }, 'stale', { targetRead: true });
});

/* ------------------------------------------------------------------ */
/* B14 路径边界                                                          */
/* ------------------------------------------------------------------ */

test('B14 路径边界：控制目录大小写变体、越出支线目录 scope 且零读；projectDir 控制变体零读 scope', async t => {
  {
    const env = await setupBound(t);
    await writeText(env.fixture.root, 'book/.WRITING/secret.md', 'SECRET-CONTROL-DIR\n');
    await rewriteIndex(env.fixture.root, index => {
      const target = index.chapters.find(chapter => chapter.order === 1);
      target.file = 'book/.WRITING/secret.md';
      target.revisionId = sha('SECRET-CONTROL-DIR\n');
    });
    const ws = instrumentWorkspace(env.fixture.backend.workspace);
    const result = await readRevisionAnchor(
      { service: env.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: ws.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'scope');
    assert.equal(ws.state.calls.includes('book/.WRITING/secret.md'), false, '不得读取控制目录大小写变体');
  }
  {
    const env = await setupBound(t);
    await writeText(env.fixture.root, 'other/1.md', 'OUTSIDE-BRANCH\n');
    await rewriteIndex(env.fixture.root, index => {
      const target = index.chapters.find(chapter => chapter.order === 1);
      target.file = 'other/1.md';
      target.revisionId = sha('OUTSIDE-BRANCH\n');
    });
    const ws = instrumentWorkspace(env.fixture.backend.workspace);
    const result = await readRevisionAnchor(
      { service: env.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: ws.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'scope');
    assert.equal(ws.state.calls.includes('other/1.md'), false, '不得读取支线目录外的文件');
  }
  {
    const env = await setupBound(t);
    const ws = instrumentWorkspace(env.fixture.backend.workspace);
    const svc = instrumentService(env.service);
    const result = await readRevisionAnchor(
      { service: svc.service, hasher: env.fixture.backend.hasher },
      { sessionId: SESSION, workspace: ws.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1, projectDir: '.WrItInG' },
    );
    assertFailure(result, 'scope');
    assert.equal(svc.state.calls, 0, '控制目录 projectDir 不应触碰服务');
    assert.equal(ws.state.calls.length, 0, '控制目录 projectDir 不应读盘');
  }
});

/* ------------------------------------------------------------------ */
/* B15–B18 ctx 漂移（取消由 A 守；B 单线测会话/工作区对象/根）             */
/* ------------------------------------------------------------------ */

test('B15 绑定返回后会话漂移 → stale，不另读索引/目标，不哈希', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const ctx = { sessionId: SESSION, workspace: ws.workspace };
  let readsAtBind = 0;
  const wrapped = instrumentService(env.service, {
    after: () => {
      readsAtBind = ws.state.calls.length;
      ctx.sessionId = 'another-session';
    },
  });
  const result = await readRevisionAnchor(
    { service: wrapped.service, hasher: hasher.hasher },
    ctx,
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assertFailure(result, 'stale');
  assert.equal(ws.state.calls.length, readsAtBind, '漂移后不得再读下一项');
  assert.equal(ws.state.calls.includes('book/1.md'), false);
  assert.equal(hasher.state.texts.length, 0);
});

test('B16 B 读索引时被换工作区对象或改根 → stale，不再读目标章；未哈希', async t => {
  async function run(mutate) {
    const env = await setupBound(t);
    const ctx = { sessionId: SESSION, workspace: undefined };
    let armed = false;
    let ws;
    ws = instrumentWorkspace(env.fixture.backend.workspace, {
      beforeRead(relPath) {
        if (armed && relPath === INDEX_REL) {
          armed = false;
          mutate(ctx, ws.workspace, env);
        }
      },
    });
    ctx.workspace = ws.workspace;
    const hasher = instrumentHasher(env.fixture.backend.hasher);
    const wrapped = instrumentService(env.service, { after: () => { armed = true; } });
    const result = await readRevisionAnchor(
      { service: wrapped.service, hasher: hasher.hasher },
      ctx,
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'stale');
    assert.equal(ws.state.calls.includes('book/1.md'), false, '根/工作区变化后不得读目标章');
    assert.equal(hasher.state.texts.length, 0);
  }
  await run((ctx, workspace) => { workspace.rootDisplay = 'switched-root'; });
  await run((ctx, workspace, env) => {
    ctx.workspace = instrumentWorkspace(env.fixture.backend.workspace).workspace;
  });
});

test('B17 B 读目标章后会话变化 → stale，不再哈希', async t => {
  const env = await setupBound(t);
  const ctx = { sessionId: SESSION, workspace: undefined };
  let armed = false;
  let ws;
  ws = instrumentWorkspace(env.fixture.backend.workspace, {
    beforeRead(relPath) {
      if (armed && relPath === 'book/1.md') {
        armed = false;
        ctx.sessionId = 'another-session';
      }
    },
  });
  ctx.workspace = ws.workspace;
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const wrapped = instrumentService(env.service, { after: () => { armed = true; } });
  const result = await readRevisionAnchor(
    { service: wrapped.service, hasher: hasher.hasher },
    ctx,
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assertFailure(result, 'stale');
  assert.equal(ws.state.calls.filter(rel => rel === 'book/1.md').length, 1);
  assert.equal(hasher.state.texts.length, 0, '目标读返回后先核现场，未进入哈希');
});

test('B18 目标摘要返回时会话变化 → stale，不再计算 stamp', async t => {
  const env = await setupBound(t);
  const ctx = { sessionId: SESSION, workspace: env.fixture.backend.workspace };
  const hasher = instrumentHasher(env.fixture.backend.hasher, {
    after: (_digest, _text, count) => {
      if (count === 1) ctx.sessionId = 'another-session';
    },
  });
  const result = await readRevisionAnchor(
    { service: env.service, hasher: hasher.hasher },
    ctx,
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assertFailure(result, 'stale');
  assert.equal(hasher.state.texts.length, 1, '目标摘要后必须停止，不再算 stamp');
});

/* ------------------------------------------------------------------ */
/* B19 异步改输入                                                        */
/* ------------------------------------------------------------------ */

test('B19 读取期间异步改输入：已固定请求不受影响；冻结输入可用', async t => {
  const env = await setupBound(t);
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 };
  let armed = false;
  let ws;
  ws = instrumentWorkspace(env.fixture.backend.workspace, {
    beforeRead() {
      if (armed) {
        armed = false;
        input.chapterOrder = 3;
        input.trialTaskId = `trialbind-${'0'.repeat(24)}`;
        input.projectDir = 'nowhere';
      }
    },
  });
  const wrapped = instrumentService(env.service, { after: () => { armed = true; } });
  const result = await readRevisionAnchor(
    { service: wrapped.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: ws.workspace },
    input,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.anchor.order, 1);
  assert.equal(result.anchor.chapterId, 'ch-main-001');
  assert.equal(input.chapterOrder, 3, '夹具确实在等待中改了输入');
  assert.equal(input.projectDir, 'nowhere');
  assert.equal(input.trialTaskId, `trialbind-${'0'.repeat(24)}`);

  const frozen = Object.freeze({ trialTaskId: env.bound.trialTaskId, chapterOrder: 1, projectDir: '.' });
  const again = await readRevisionAnchor(
    { service: env.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: env.fixture.backend.workspace },
    frozen,
  );
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.anchor.stamp, result.anchor.stamp);
});

/* ------------------------------------------------------------------ */
/* B20 非法输入零读                                                      */
/* ------------------------------------------------------------------ */

test('B20 非法输入结构/编号/章序/目录：invalid 且零读；访问器不触发；空原型合法', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const svc = instrumentService(env.service);
  const deps = { service: svc.service, hasher: hasher.hasher };
  const ctx = { sessionId: SESSION, workspace: ws.workspace };
  const base = { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 };

  let getterCalls = 0;
  const accessor = { trialTaskId: env.bound.trialTaskId };
  Object.defineProperty(accessor, 'chapterOrder', {
    enumerable: true,
    get() { getterCalls += 1; throw new Error('getter must not run'); },
  });
  const hidden = { ...base };
  Object.defineProperty(hidden, 'chapterOrder', { value: 1, enumerable: false });
  const hiddenExtra = { ...base };
  Object.defineProperty(hiddenExtra, 'extra', { value: 1, enumerable: false });
  const throwingProxy = new Proxy({ ...base }, {
    ownKeys() { throw new Error('SECRET-PROXY-TRAP'); },
  });

  const cases = [
    ['null', null],
    ['undefined', undefined],
    ['数组', []],
    ['日期', new Date(0)],
    ['字符串', 'input'],
    ['数字', 5],
    ['Map', new Map()],
    ['继承根', Object.create(base)],
    ['缺 trialTaskId', { chapterOrder: 1 }],
    ['缺 chapterOrder', { trialTaskId: env.bound.trialTaskId }],
    ['空对象', {}],
    ['多余键', { ...base, extra: 1 }],
    ['多余 branchId', { ...base, branchId: 'main' }],
    ['多余 undefined 键', { ...base, extra: undefined }],
    ['symbol 键', { ...base, [Symbol('extra')]: 1 }],
    ['非枚举必需键', hidden],
    ['非枚举多余键', hiddenExtra],
    ['访问器', accessor],
    ['显式 undefined trialTaskId', { trialTaskId: undefined, chapterOrder: 1 }],
    ['显式 undefined chapterOrder', { trialTaskId: env.bound.trialTaskId, chapterOrder: undefined }],
    ['显式 undefined projectDir', { ...base, projectDir: undefined }],
    ['绑定号大写', { ...base, trialTaskId: `trialbind-${'A'.repeat(24)}` }],
    ['绑定号短', { ...base, trialTaskId: `trialbind-${'a'.repeat(23)}` }],
    ['绑定号长', { ...base, trialTaskId: `trialbind-${'a'.repeat(25)}` }],
    ['绑定号前缀错', { ...base, trialTaskId: `trialBind-${'a'.repeat(24)}` }],
    ['绑定号尾空白', { ...base, trialTaskId: `${env.bound.trialTaskId} ` }],
    ['绑定号换行', { ...base, trialTaskId: `${env.bound.trialTaskId}\n` }],
    ['绑定号非串', { ...base, trialTaskId: 5 }],
    ['章序 0', { ...base, chapterOrder: 0 }],
    ['章序负', { ...base, chapterOrder: -1 }],
    ['章序小数', { ...base, chapterOrder: 1.5 }],
    ['章序字符串', { ...base, chapterOrder: '1' }],
    ['章序 NaN', { ...base, chapterOrder: Number.NaN }],
    ['章序 Infinity', { ...base, chapterOrder: Number.POSITIVE_INFINITY }],
    ['章序超安全整数', { ...base, chapterOrder: Number.MAX_SAFE_INTEGER + 1 }],
    ['章序 bigint', { ...base, chapterOrder: 1n }],
    ['章序 null', { ...base, chapterOrder: null }],
    ['目录 null', { ...base, projectDir: null }],
    ['目录数字', { ...base, projectDir: 5 }],
    ['目录反斜杠', { ...base, projectDir: 'a\\b' }],
    ['目录绝对', { ...base, projectDir: '/abs' }],
    ['目录上跳', { ...base, projectDir: 'a/../b' }],
    ['目录尾斜杠', { ...base, projectDir: 'a/' }],
    ['目录点段', { ...base, projectDir: './a' }],
    ['目录空段', { ...base, projectDir: 'a//b' }],
    ['代理抛出', throwingProxy],
  ];

  for (const [label, value] of cases) {
    svc.state.calls = 0;
    ws.state.calls.length = 0;
    hasher.state.texts.length = 0;
    const result = await readRevisionAnchor(deps, ctx, value);
    assertFailure(result, 'invalid');
    assert.equal(svc.state.calls, 0, `${label}：不得调服务`);
    assert.equal(ws.state.calls.length, 0, `${label}：不得读盘`);
    assert.equal(hasher.state.texts.length, 0, `${label}：不得哈希`);
    assert.equal(JSON.stringify(result).includes('SECRET'), false, `${label}：不回显`);
  }
  assert.equal(getterCalls, 0, '访问器 getter 绝不能被触发');

  const nullProto = Object.create(null);
  nullProto.trialTaskId = env.bound.trialTaskId;
  nullProto.chapterOrder = 1;
  const ok = await readRevisionAnchor(deps, ctx, nullProto);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.anchor.chapterId, 'ch-main-001');
  assert.equal(svc.state.calls, 1);
});

/* ------------------------------------------------------------------ */
/* B21 坏依赖 / ctx 形状零读                                             */
/* ------------------------------------------------------------------ */

test('B21 缺依赖方法、坏 ctx 形状：invalid 零读；依赖 getter 抛错不外泄', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const svc = instrumentService(env.service);
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 };
  const goodCtx = { sessionId: SESSION, workspace: ws.workspace };
  const goodDeps = { service: svc.service, hasher: hasher.hasher };

  const throwingDeps = {};
  Object.defineProperty(throwingDeps, 'service', {
    enumerable: true,
    get() { throw new Error('SECRET-DEPS-GETTER'); },
  });
  const throwingCtx = {};
  Object.defineProperty(throwingCtx, 'sessionId', {
    enumerable: true,
    get() { throw new Error('SECRET-CTX-GETTER'); },
  });

  const cases = [
    ['deps null', null, goodCtx],
    ['deps undefined', undefined, goodCtx],
    ['deps 空对象', {}, goodCtx],
    ['service null', { service: null, hasher: hasher.hasher }, goodCtx],
    ['service 缺方法', { service: {}, hasher: hasher.hasher }, goodCtx],
    ['service 方法非函数', { service: { readStageTrialBind: 1 }, hasher: hasher.hasher }, goodCtx],
    ['hasher null', { service: svc.service, hasher: null }, goodCtx],
    ['hasher 缺方法', { service: svc.service, hasher: {} }, goodCtx],
    ['hasher 方法非函数', { service: svc.service, hasher: { sha256: 1 } }, goodCtx],
    ['deps getter 抛错', throwingDeps, goodCtx],
    ['ctx null', goodDeps, null],
    ['ctx undefined', goodDeps, undefined],
    ['ctx 空对象', goodDeps, {}],
    ['ctx 缺 workspace', goodDeps, { sessionId: SESSION }],
    ['sessionId 空', goodDeps, { sessionId: '', workspace: ws.workspace }],
    ['sessionId 空白', goodDeps, { sessionId: ' ', workspace: ws.workspace }],
    ['sessionId 首空白', goodDeps, { sessionId: ' anchor', workspace: ws.workspace }],
    ['sessionId 控制符', goodDeps, { sessionId: 'a\u0000b', workspace: ws.workspace }],
    ['sessionId 非串', goodDeps, { sessionId: 5, workspace: ws.workspace }],
    ['workspace null', goodDeps, { sessionId: SESSION, workspace: null }],
    ['workspace 缺 readText', goodDeps, { sessionId: SESSION, workspace: { rootDisplay: 'root' } }],
    ['workspace rootDisplay 空', goodDeps, { sessionId: SESSION, workspace: { rootDisplay: '', readText: ws.workspace.readText } }],
    ['workspace rootDisplay 非串', goodDeps, { sessionId: SESSION, workspace: { rootDisplay: 5, readText: ws.workspace.readText } }],
    ['ctx getter 抛错', goodDeps, throwingCtx],
  ];

  for (const [label, deps, ctx] of cases) {
    svc.state.calls = 0;
    ws.state.calls.length = 0;
    hasher.state.texts.length = 0;
    const result = await readRevisionAnchor(deps, ctx, input);
    assertFailure(result, 'invalid');
    assert.equal(svc.state.calls, 0, `${label}：不得调服务`);
    assert.equal(ws.state.calls.length, 0, `${label}：不得读盘`);
    assert.equal(hasher.state.texts.length, 0, `${label}：不得哈希`);
    assert.equal(JSON.stringify(result).includes('SECRET'), false, `${label}：不回显`);
  }
});

/* ------------------------------------------------------------------ */
/* B22 服务异常 / 失败码 / 坏视图                                        */
/* ------------------------------------------------------------------ */

test('B22 服务抛错或 stage_trial_bind_io → read；无绑定/坏视图 → scope；错误只两键不回显', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const goodCtx = { sessionId: SESSION, workspace: ws.workspace };
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 };

  // 服务抛错：read，秘密不回显。
  const thrower = {
    async readStageTrialBind() { throw new Error('SECRET-SERVICE-THROW /private/path'); },
  };
  const thrown = await readRevisionAnchor(
    { service: thrower, hasher: env.fixture.backend.hasher },
    goodCtx,
    input,
  );
  assertFailure(thrown, 'read');
  assert.equal(JSON.stringify(thrown).includes('SECRET'), false);
  assert.equal(ws.state.calls.length, 0);

  // 原服务失败码：not_found/invalid 等 → scope；io → read。
  const failureService = code => ({ async readStageTrialBind() { return { ok: false, code, message: 'SECRET-UPSTREAM /private' }; } });
  for (const code of ['stage_trial_bind_not_found', 'stage_trial_bind_invalid', 'stage_trial_bind_stale', 'stage_trial_bind_snapshot_mismatch']) {
    const result = await readRevisionAnchor(
      { service: failureService(code), hasher: env.fixture.backend.hasher }, goodCtx, input,
    );
    assertFailure(result, 'scope');
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
  }
  for (const code of ['stage_trial_bind_io', 'io', 'stage_trial_source_io']) {
    const result = await readRevisionAnchor(
      { service: failureService(code), hasher: env.fixture.backend.hasher }, goodCtx, input,
    );
    assertFailure(result, 'read');
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
  }

  // 非对象依赖返回 → read；对象但非成功/坏成功视图 → scope。
  const nonObject = { async readStageTrialBind() { return null; } };
  assertFailure(await readRevisionAnchor({ service: nonObject, hasher: env.fixture.backend.hasher }, goodCtx, input), 'read');

  // 用真实成功视图篡改关键字段：全部 scope，且不进入 B 的索引/目标读取。
  const tampers = [
    ['readOnly false', result => ({ ...result, readOnly: false })],
    ['绑定号不同', result => ({ ...result, trialTaskId: `trialbind-${'0'.repeat(24)}` })],
    ['目录不同', result => ({ ...result, projectDir: 'elsewhere' })],
    ['绑定文件空', result => ({ ...result, bindingFile: '' })],
    ['卡号不同', result => ({ ...result, card: { ...result.card, previewId: 'preview-other' } })],
    ['卡会话空', result => ({ ...result, card: { ...result.card, sessionId: '' } })],
    ['卡时间空', result => ({ ...result, card: { ...result.card, deliveredAt: '' } })],
    ['前章章序不同', result => ({ ...result, predecessorOrder: result.predecessorOrder + 1 })],
    ['稿摘要不同', result => ({ ...result, textSha256: `sha256:${'0'.repeat(64)}` })],
    ['稿计数非法', result => ({ ...result, charCount: -1 })],
    ['source 卡号不同', result => ({ ...result, source: { ...result.source, previewId: 'preview-other' } })],
    ['source 版本身份错', result => ({ ...result, source: { ...result.source, versionId: 'stage-trial-v1:[]' } })],
    ['source 前章修订非法', result => ({ ...result, source: { ...result.source, predecessor: { ...result.source.predecessor, revisionId: 'not-a-revision' } } })],
    ['缺 source', result => ({ ...result, source: undefined })],
    ['缺 card', result => ({ ...result, card: undefined })],
  ];
  for (const [label, mutate] of tampers) {
    const before = ws.state.calls.length;
    let readsAtReturn = 0;
    const counted = instrumentService(env.service, {
      map: mutate,
      after: () => { readsAtReturn = ws.state.calls.length; },
    });
    const result = await readRevisionAnchor(
      { service: counted.service, hasher: env.fixture.backend.hasher }, goodCtx, input,
    );
    assertFailure(result, 'scope');
    assert.equal(counted.state.calls, 1, `${label}：只调一次服务`);
    assert.equal(ws.state.calls.length, readsAtReturn, `${label}：坏视图后不得再读索引/目标`);
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
    assert.ok(ws.state.calls.length >= before);
  }
});

/* ------------------------------------------------------------------ */
/* B23 hasher 异常与坏摘要                                               */
/* ------------------------------------------------------------------ */

test('B23 目标哈希或 stamp 哈希抛错/返回坏格式 → read；不外泄异常消息', async t => {
  {
    const env = await setupBound(t);
    const hasher = instrumentHasher(env.fixture.backend.hasher, {
      before: (_text, count) => { if (count === 1) throw new Error('SECRET-HASH-TARGET'); },
    });
    const result = await readRevisionAnchor(
      { service: env.service, hasher: hasher.hasher },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'read');
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
    assert.equal(hasher.state.texts.length, 1);
  }
  {
    const env = await setupBound(t);
    const hasher = instrumentHasher(env.fixture.backend.hasher, {
      before: (_text, count) => { if (count === 2) throw new Error('SECRET-HASH-STAMP'); },
    });
    const result = await readRevisionAnchor(
      { service: env.service, hasher: hasher.hasher },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'read');
    assert.equal(JSON.stringify(result).includes('SECRET'), false);
    assert.equal(hasher.state.texts.length, 2, '目标摘要成功后、stamp 哈希时失败');
  }
  {
    const env = await setupBound(t);
    let calls = 0;
    const badTarget = { async sha256() { calls += 1; return 'not-a-digest'; } };
    const result = await readRevisionAnchor(
      { service: env.service, hasher: badTarget },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'read');
    assert.equal(calls, 1);
  }
  {
    const env = await setupBound(t);
    let calls = 0;
    const real = env.fixture.backend.hasher;
    const badStamp = {
      async sha256(text) {
        calls += 1;
        return calls === 1 ? real.sha256(text) : 'sha256:xyz';
      },
    };
    const result = await readRevisionAnchor(
      { service: env.service, hasher: badStamp },
      { sessionId: SESSION, workspace: env.fixture.backend.workspace },
      { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
    );
    assertFailure(result, 'read');
    assert.equal(calls, 2, '目标摘要成功、stamp 返回坏格式');
  }
});

/* ------------------------------------------------------------------ */
/* B24 stamp 覆盖与跨调用不缓存                                          */
/* ------------------------------------------------------------------ */

test('B24 stamp 覆盖会话/根/索引原文/绑定号/旧章修订；相同调用稳定且不缓存', async t => {
  const env = await setupBound(t);
  const input = { trialTaskId: env.bound.trialTaskId, chapterOrder: 2 };
  const makeWs = rootDisplay => {
    const wrapped = instrumentWorkspace(env.fixture.backend.workspace);
    wrapped.workspace.rootDisplay = rootDisplay;
    return wrapped.workspace;
  };
  const deps = { service: env.service, hasher: env.fixture.backend.hasher };

  const a = await readRevisionAnchor(deps, { sessionId: 'session-a', workspace: makeWs('ROOT-A') }, input);
  const same = await readRevisionAnchor(deps, { sessionId: 'session-a', workspace: makeWs('ROOT-A') }, input);
  const rootB = await readRevisionAnchor(deps, { sessionId: 'session-a', workspace: makeWs('ROOT-B') }, input);
  const sessionB = await readRevisionAnchor(deps, { sessionId: 'session-b', workspace: makeWs('ROOT-A') }, input);
  for (const result of [a, same, rootB, sessionB]) assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(same.anchor.stamp, a.anchor.stamp, '同现场同参数 stamp 稳定');
  assert.notEqual(rootB.anchor.stamp, a.anchor.stamp, '根目录必须进 stamp');
  assert.notEqual(sessionB.anchor.stamp, a.anchor.stamp, '会话必须进 stamp');

  // 索引原始字符串必须进 stamp：仅改排版（语义相同）也要换 stamp。
  const ws = makeWs('ROOT-A');
  const ctx = { sessionId: 'session-a', workspace: ws };
  const beforeFormat = await readRevisionAnchor(deps, ctx, input);
  assert.equal(beforeFormat.ok, true, JSON.stringify(beforeFormat));
  const index = await readJson(env.fixture.root, INDEX_REL);
  await writeText(env.fixture.root, INDEX_REL, `${JSON.stringify(index, null, 4)}\n`);
  const afterFormat = await readRevisionAnchor(deps, ctx, input);
  assert.equal(afterFormat.ok, true, JSON.stringify(afterFormat));
  assert.equal(afterFormat.anchor.chapterId, beforeFormat.anchor.chapterId);
  assert.equal(afterFormat.anchor.revisionId, beforeFormat.anchor.revisionId);
  assert.equal(afterFormat.anchor.text, beforeFormat.anchor.text);
  assert.notEqual(afterFormat.anchor.stamp, beforeFormat.anchor.stamp, '索引原始字符串必须进 stamp');

  // 绑定号必须进 stamp：同一卡、同一稿、同现场，换一个绑定任务也要换 stamp。
  env.state.pick = env.bound.source.previewId;
  const secondBind = await env.service.bindStageTrialPreviewSource(env.ctx, { callId: 'bind-call-2' });
  assert.equal(secondBind.ok, true, JSON.stringify(secondBind));
  assert.notEqual(secondBind.trialTaskId, env.bound.trialTaskId);
  const otherBind = await readRevisionAnchor(
    deps,
    { sessionId: 'session-a', workspace: makeWs('ROOT-A') },
    { trialTaskId: secondBind.trialTaskId, chapterOrder: 2 },
  );
  const thisBind = await readRevisionAnchor(
    deps,
    { sessionId: 'session-a', workspace: makeWs('ROOT-A') },
    input,
  );
  assert.equal(otherBind.ok, true, JSON.stringify(otherBind));
  assert.equal(thisBind.ok, true, JSON.stringify(thisBind));
  assert.equal(otherBind.anchor.text, thisBind.anchor.text);
  assert.notEqual(otherBind.anchor.stamp, thisBind.anchor.stamp, '绑定号必须进 stamp');

  // 旧章修订与正文必须进 stamp，且第二次调用不读缓存：改正文并同步改索引后返回新锚。
  await writeText(env.fixture.root, 'book/2.md', 'TWO-NEW-VERSION\n');
  await rewriteIndex(env.fixture.root, current => {
    const target = current.chapters.find(chapter => chapter.order === 2);
    target.revisionId = sha('TWO-NEW-VERSION\n');
  });
  const updated = await readRevisionAnchor(deps, ctx, input);
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.equal(updated.anchor.revisionId, sha('TWO-NEW-VERSION\n'));
  assert.equal(updated.anchor.text, 'TWO-NEW-VERSION\n');
  assert.notEqual(updated.anchor.stamp, afterFormat.anchor.stamp, '旧章修订变化必须改变 stamp');
});

/* ------------------------------------------------------------------ */
/* B25 固定方法与 this                                                   */
/* ------------------------------------------------------------------ */

test('B25 等待期间替换 workspace.readText / hasher.sha256 属性，B 仍用开场绑定的原方法', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace);
  const hasher = instrumentHasher(env.fixture.backend.hasher);
  const wrapped = instrumentService(env.service, {
    after: () => {
      // 首处等待返回后把原对象上的方法属性换掉；已绑定方法必须保持不变。
      ws.workspace.readText = () => { throw new Error('SECRET-REPLACED-READ'); };
      hasher.hasher.sha256 = () => { throw new Error('SECRET-REPLACED-HASH'); };
    },
  });
  const result = await readRevisionAnchor(
    { service: wrapped.service, hasher: hasher.hasher },
    { sessionId: SESSION, workspace: ws.workspace },
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.anchor.text, 'ONE-ANCHOR\n');
  assert.equal(ws.state.calls.includes('book/1.md'), true, '仍由开场绑定的 readText 读取');
  assert.equal(hasher.state.texts.length, 2, '仍由开场绑定的 sha256 计算');
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
});

/* ------------------------------------------------------------------ */
/* B26 换行规范只换行                                                    */
/* ------------------------------------------------------------------ */

test('B26 目标正文只把 CRLF/单 CR 换成 LF，保留首尾空白，不做 Unicode 归一', async t => {
  const rawTarget = '  C\u0327-ONE  \r\n\r\nLINE2\rLINE3\r\n\r\n  ';
  const expected = '  C\u0327-ONE  \n\nLINE2\nLINE3\n\n  ';
  assert.notEqual(expected.normalize('NFC'), expected, '夹具必须含可区分的组合字符');
  const env = await setupBound(t, {
    project: { chapters: { '1.md': rawTarget, '2.md': 'TWO\n', '3.md': 'THREE\n' } },
  });
  const result = await readRevisionAnchor(
    { service: env.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: env.fixture.backend.workspace },
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.anchor.text, expected);
  assert.equal(result.anchor.revisionId, sha(expected));
  assert.equal(result.anchor.text.includes('\r'), false);
  assert.equal(result.anchor.text.includes('\u0327'), true, '组合字符必须原样保留');
  assert.notEqual(result.anchor.text, result.anchor.text.normalize('NFC'));
  assert.equal(result.anchor.text.startsWith('  '), true, '不得裁掉首部空白');
  assert.equal(result.anchor.text.endsWith('  '), true, '不得裁掉尾部空白');
});

test('B27 绑定冷读中的第一次文件读取切换会话，不能继续查来源', async t => {
  const env = await setupBound(t);
  const ctx = { sessionId: SESSION };
  const ws = instrumentWorkspace(env.fixture.backend.workspace, {
    afterRead() { ctx.sessionId = 'changed'; },
  });
  ctx.workspace = ws.workspace;
  const result = await readRevisionAnchor({ service: env.service, hasher: env.fixture.backend.hasher }, ctx,
    { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 });
  assertFailure(result, 'stale');
  assert.equal(ws.state.calls.length, 1);
});

test('B28 真实绑定的索引读取异常不是作品不在范围内', async t => {
  const env = await setupBound(t);
  const ws = instrumentWorkspace(env.fixture.backend.workspace, {
    read: path => path === INDEX_REL ? { ok: false, code: 'io', message: 'NOT_FOR_REPORT' } : undefined,
  });
  const result = await readRevisionAnchor({ service: env.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: ws.workspace }, { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 });
  assertFailure(result, 'read');
});

test('B29 LF 后恰为一百万单元的旧章换成 CRLF，仍按同一修订读取', async t => {
  const text = 'K\n' + 'x'.repeat(999_998);
  const env = await setupBound(t, { project: { chapters: { '1.md': text, '2.md': 'END\n' } } });
  await writeText(env.fixture.root, 'book/1.md', text.replace('\n', '\r\n'));
  const result = await readRevisionAnchor({ service: env.service, hasher: env.fixture.backend.hasher },
    { sessionId: SESSION, workspace: env.fixture.backend.workspace }, { trialTaskId: env.bound.trialTaskId, chapterOrder: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.anchor.text, text);
});
