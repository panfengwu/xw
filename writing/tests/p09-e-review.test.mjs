/**
 * 并行 09｜E 回读已选稿与直接前章：readDeskReview 的独立行为测试。
 *
 * 只从 ../dist/application/trial-desk-review.js 调真实实现；全部用自造合成编号与短串，
 * 不读取任务附件、真实作品、会话或凭据，不联网、不调用真实模型。
 * 真实项目用例使用真实临时 WritingService（stage 试读模式）与真实 SHA-256：
 * 先经 0.2.47 的起稿、冻结、同版通过审核、试读、绑定流程取得真实 source，
 * 再按 A 主控锁定的 scope 运行时契约调用 readDeskReview。
 *
 * 覆盖：编号示例、前章多命中与本稿唯一、支持反向同文、后一处才有的反例、UTF-16 与 160 单元、
 * 跨文件不拼接、同号异任务同文、不选其它最新稿、改稿摘要失效、异步等待参数变化、
 * 输入校验、scope 绑定范围、前章/哈希端口失败、读稿失败与失败无正文、零写回。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as reviewModule from '../dist/application/trial-desk-review.js';
import { readDeskReview } from '../dist/application/trial-desk-review.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { parseStageTrialPreviewSource, stageTrialPreviewVersionId } from '../dist/domain/continuation.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { createFixedClock, createFixture, writeChapters } from './support/fixtures.mjs';

/* ------------------------------------------------------------------ */
/* 合成工具与独立核对                                                  */
/* ------------------------------------------------------------------ */

const STAGE_SESSION = 'p09-e-review-session';
const lf = text => text.replace(/\r\n?/gu, '\n');
const sha256Hex = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/** 期望的 Spot 字面量：points 传 [offset, line] 对；不依赖被测实现计算期望。 */
const spot = (match, points, more = false) => ({
  match,
  points: points.map(([offset, line]) => ({ offset, line })),
  more,
});

const SUCCESS_KEYS = ['action', 'ok', 'rows'];
const ROW_KEYS = ['draft', 'previous', 'side'];
const SPOT_KEYS = ['match', 'more', 'points'];
const POINT_KEYS = ['line', 'offset'];
const SPOT_MATCHES = ['missing', 'unique', 'multiple'];

function assertSpotShape(value, label = '') {
  assert.deepEqual(Object.keys(value).sort(), SPOT_KEYS, `${label}：Spot 只能有 match/points/more`);
  assert.equal(SPOT_MATCHES.includes(value.match), true, `${label}：match 非法：${String(value.match)}`);
  assert.equal(typeof value.more, 'boolean', `${label}：more 须为布尔`);
  assert.equal(Array.isArray(value.points), true, `${label}：points 须为数组`);
  for (const point of value.points) {
    assert.deepEqual(Object.keys(point).sort(), POINT_KEYS, `${label}：point 只能有 offset/line`);
    assert.equal(Number.isSafeInteger(point.offset) && point.offset >= 0, true, `${label}：offset 须为 0 起整数`);
    assert.equal(Number.isSafeInteger(point.line) && point.line >= 1, true, `${label}：line 须为 1 起整数`);
  }
  if (value.match === 'missing') assert.deepEqual(value.points, [], `${label}：missing 不得给点`);
  if (value.match === 'unique') assert.equal(value.points.length, 1, `${label}：unique 须恰给 1 点`);
  if (value.match === 'multiple') {
    assert.equal(value.points.length >= 1 && value.points.length <= 3, true, `${label}：multiple 给 1–3 点`);
  }
  if (value.more) assert.equal(value.points.length, 3, `${label}：more 为真须已给满前三处`);
}

/** 成功结果严格白名单：只有 ok/action/rows；行只有 side/previous/draft；不回显正文/引文/结论。 */
function assertReviewShape(result, { counter = false } = {}) {
  assert.notEqual(result, null, '成功结果不能是 null');
  assert.deepEqual(Object.keys(result).sort(), SUCCESS_KEYS, '成功结果只能有 ok/action/rows');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'review');
  assert.equal(Array.isArray(result.rows), true, 'rows 须为数组');
  const sides = counter ? ['support', 'counter'] : ['support'];
  assert.equal(result.rows.length, sides.length, '方向行数须与给定方向一致，先支持后反向');
  for (const [rowIndex, row] of result.rows.entries()) {
    assert.deepEqual(Object.keys(row).sort(), ROW_KEYS, 'row 只能有 side/previous/draft');
    assert.equal(row.side, sides[rowIndex], '行方向顺序');
    assertSpotShape(row.previous, `row${rowIndex}.previous`);
    assertSpotShape(row.draft, `row${rowIndex}.draft`);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, '结果须为普通 JSON 数据');
}

function assertFailure(result, code, label = '') {
  assert.notEqual(result, null, `${label}：失败结果不能是 null`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label}：失败只能有 ok/code 两键`);
  assert.equal(result.ok, false, `${label}：ok 须为 false`);
  assert.equal(result.code, code, `${label}：失败码应为 ${code}`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}：失败结果须为普通 JSON 数据`);
}

function assertNoLeak(result, tokens, label = '') {
  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${label}：结果不应回显 ${JSON.stringify(token)}`);
  }
}

async function snapshotTree(root) {
  const snapshot = {};
  async function walk(dirRel) {
    const absolute = dirRel === '' ? root : join(root, ...dirRel.split('/'));
    const entries = await readdir(absolute, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const childRel = dirRel === '' ? entry.name : `${dirRel}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(childRel);
      } else if (entry.isFile()) {
        snapshot[childRel] = createHash('sha256').update(await readFile(join(root, ...childRel.split('/')))).digest('hex');
      } else {
        snapshot[childRel] = 'other';
      }
    }
  }
  await walk('');
  return snapshot;
}

/* ------------------------------------------------------------------ */
/* 真实临时工程与真实绑定                                              */
/* ------------------------------------------------------------------ */

/** stage 服务与可脚本化作者：起稿接点与绑定选卡都由确定性测试控制。 */
function makeStage(fixture) {
  const state = { predecessorBranch: undefined, bindSelector: request => request.candidates[0] };
  const author = {
    async choosePredecessor(request) {
      const candidate = state.predecessorBranch === undefined
        ? request.candidates[0]
        : request.candidates.find(item => item.branchId === state.predecessorBranch);
      assert.ok(candidate, `没有匹配的前章候选：${JSON.stringify(request.candidates)}`);
      return { kind: 'chosen', chapterId: candidate.chapterId };
    },
    async chooseTrialPreview() {
      return { kind: 'declined', reason: 'unused' };
    },
    async chooseTrialPreviewBind(request) {
      return state.bindSelector(request);
    },
  };
  const service = new WritingService(
    { author, clock: fixture.backend.clock, ids: fixture.backend.ids, hasher: fixture.backend.hasher },
    { stageTrialOnly: true },
  );
  const ctx = { sessionId: STAGE_SESSION, workspace: fixture.backend.workspace };
  return { service, ctx, state };
}

async function freezeReviewedPreview(stage, continuationId, text) {
  const frozen = await stage.service.freezeDraft(stage.ctx, { continuationId, text });
  assert.equal(frozen.ok, true, `冻结失败：${JSON.stringify(frozen)}`);
  const reviewed = await stage.service.reviewDraft(stage.ctx, {
    continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版通过。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, `审核失败：${JSON.stringify(reviewed)}`);
  const previewed = await stage.service.previewDraft(stage.ctx, { continuationId, draftId: frozen.draftId });
  assert.equal(previewed.ok, true, `试读失败：${JSON.stringify(previewed)}`);
  return {
    continuationId,
    draftId: frozen.draftId,
    version: frozen.version,
    textSha256: frozen.textSha256,
    reviewId: reviewed.reviewId,
    previewId: previewed.previewId,
  };
}

async function createTask(stage, text) {
  const begun = await stage.service.begin(stage.ctx, {});
  assert.equal(begun.ok, true, `起稿失败：${JSON.stringify(begun)}`);
  const version = await freezeReviewedPreview(stage, begun.continuationId, text);
  return { continuationId: begun.continuationId, ...version };
}

async function bindTask(stage, callId = 'review-bind') {
  const bound = await stage.service.bindStageTrialPreviewSource(stage.ctx, { callId });
  assert.equal(bound.ok, true, `绑定失败：${JSON.stringify(bound)}`);
  return bound;
}

async function readIndex(fixture) {
  const parsed = parseProjectIndex(JSON.parse(await fixture.readText('.writing/project.json')));
  assert.equal(parsed.ok, true, `索引解析失败：${JSON.stringify(parsed)}`);
  return parsed.index;
}

async function readWork(fixture, continuationId) {
  return JSON.parse(await readFile(join(fixture.root, '.writing', 'work', `${continuationId}.json`), 'utf8'));
}

async function writeWork(fixture, continuationId, work) {
  await writeFile(
    join(fixture.root, '.writing', 'work', `${continuationId}.json`),
    `${JSON.stringify(work, null, 2)}\n`,
    'utf8',
  );
}

/**
 * 与 A 锁定的 scope.chapter 同口径：索引里不存在/异支/超接点返回 null 且不读文件；
 * 范围内读取真实文件、LF 归一、重算真实摘要；哈希不符抛 code='stale'，I/O 抛 code='read'。
 */
function makeChapterPort(fixture, index, source, stats = { reads: 0 }) {
  const branchId = source.branchId;
  const limit = source.predecessor.order;
  const projectDir = source.projectDir;
  return async function chapter(chapterId) {
    stats.reads = (stats.reads ?? 0) + 1;
    const record = index.chapters.find(item => item.id === chapterId);
    if (record === undefined || record.branchId !== branchId || record.order > limit) return null;
    let raw;
    try {
      raw = await readFile(
        join(fixture.root, ...(projectDir === '.' ? [] : projectDir.split('/')), ...record.file.split('/')),
        'utf8',
      );
    } catch {
      const error = new Error('chapter_io');
      error.code = 'read';
      throw error;
    }
    const text = lf(raw);
    if (sha256Hex(text) !== record.revisionId) {
      const error = new Error('chapter_stale');
      error.code = 'stale';
      throw error;
    }
    return { chapterId: record.id, revisionId: record.revisionId, text };
  };
}

function makeScope({ fixture, index, source, ctx, service, hasher, chapter, chapterStats }) {
  const stats = chapterStats ?? { reads: 0 };
  return {
    source,
    index,
    ctx: ctx ?? fixture.ctx,
    hasher: hasher ?? fixture.backend.hasher,
    service: service ?? fixture.service,
    chapter: chapter ?? makeChapterPort(fixture, index, source, stats),
    ledger: async () => null,
  };
}

/** 真实 readDraft 外包一层调用记录；被调用时仍走真实临时 WritingService。 */
function spyService(realService) {
  const calls = { readDraft: 0, args: [], ctxs: [] };
  const service = {
    async readDraft(ctx, input) {
      calls.readDraft += 1;
      calls.ctxs.push(ctx);
      calls.args.push(input);
      return realService.readDraft(ctx, input);
    },
  };
  return { service, calls };
}

/** 真实 HasherPort 外包一层调用记录。 */
function spyHasher(realHasher) {
  const calls = [];
  const hasher = {
    async sha256(text) {
      calls.push(text);
      return realHasher.sha256(text);
    },
  };
  return { hasher, calls };
}

/** 记录三个端口是否被触碰；用于证明坏输入/坏绑定零读取。 */
function tripwireScope({ fixture, index, source, stage }) {
  const calls = { chapter: 0, hashes: 0, readDraft: 0 };
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    chapter: async () => {
      calls.chapter += 1;
      const error = new Error('tripwire-chapter');
      error.code = 'read';
      throw error;
    },
    hasher: {
      async sha256() {
        calls.hashes += 1;
        throw new Error('tripwire-hasher');
      },
    },
    service: {
      async readDraft() {
        calls.readDraft += 1;
        throw new Error('tripwire-service');
      },
    },
  });
  return { scope, calls };
}

/** 单支线、单前章、单稿的真实临时工程；绑定后返回真实 source 与已解析索引。 */
async function setupSingle(t, { previousText, draftText, title = '回读案头·合成' }) {
  const fixture = await createFixture({
    title,
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-起点.md': previousText } }],
  });
  t.after(() => fixture.cleanup());
  const stage = makeStage(fixture);
  const begun = await stage.service.begin(stage.ctx, {});
  assert.equal(begun.ok, true, `起稿失败：${JSON.stringify(begun)}`);
  const version = await freezeReviewedPreview(stage, begun.continuationId, draftText);
  const bound = await bindTask(stage, 'review-bind');
  const index = await readIndex(fixture);
  return {
    fixture,
    stage,
    index,
    source: bound.source,
    binding: bound,
    version,
    continuationId: begun.continuationId,
  };
}

/** 只改受信 source 的字段并按真实身份算法重算 versionId；用来覆盖各层绑定核对。 */
function withSourcePatch(source, patch) {
  const next = {
    ...source,
    ...patch,
    predecessor: { ...source.predecessor, ...(patch.predecessor ?? {}) },
  };
  next.versionId = stageTrialPreviewVersionId({
    projectId: next.projectId,
    projectDir: next.projectDir,
    branchId: next.branchId,
    predecessor: next.predecessor,
    sourceContinuationId: next.sourceContinuationId,
    draftId: next.draftId,
    draftTextSha256: next.draftTextSha256,
    reviewId: next.reviewId,
  });
  return next;
}

/* ------------------------------------------------------------------ */
/* E01 编号示例（真实摘要）                                            */
/* ------------------------------------------------------------------ */

test('E01 编号示例（真实临时服务与真实摘要）：同稿本稿命中、@draft 不借前章，位置与示例一致且零写回', async t => {
  assert.deepEqual(Object.keys(reviewModule).sort(), ['readDeskReview'], '运行时只导出 readDeskReview');

  const { fixture, stage, index, source, binding, version } = await setupSingle(t, {
    previousText: 'A1\nB2\nC3',
    draftText: 'A1\nD4\nB2',
  });
  assert.equal(parseStageTrialPreviewSource(source) !== undefined, true, '真实绑定必须能通过原 source 身份校验');
  assert.equal(source.projectDir, '.');
  assert.equal(source.draftId, 'draft-v1');
  assert.equal(source.draftTextSha256, version.textSha256);
  assert.equal(version.textSha256, sha256Hex('A1\nD4\nB2'), '夹具使用真实摘要，与编号示例的 draftTextSha256 一致');

  const service = spyService(stage.service);
  const hasher = spyHasher(fixture.backend.hasher);
  const chapterStats = { reads: 0 };
  const chapter = makeChapterPort(fixture, index, source, chapterStats);
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: service.service,
    hasher: hasher.hasher,
    chapter,
  });

  const before = await snapshotTree(fixture.root);
  const result = await readDeskReview(scope, { support: 'B2', counter: 'D4' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      {
        side: 'support',
        previous: spot('unique', [[3, 2]]),
        draft: spot('unique', [[6, 3]]),
      },
      {
        side: 'counter',
        previous: spot('missing', []),
        draft: spot('unique', [[3, 2]]),
      },
    ],
  });
  assertReviewShape(result, { counter: true });

  // 只读直接前章一次；真实 readDraft 仅一次，只传目录/任务/稿号三键，ctx 原样传入。
  assert.equal(chapterStats.reads, 1, '只读直接前章一章一次');
  assert.equal(service.calls.readDraft, 1, '真实 readDraft 仅一次');
  assert.deepEqual(service.calls.args[0], {
    continuationId: source.sourceContinuationId,
    draftId: 'draft-v1',
    projectDir: '.',
  });
  assert.deepEqual(Object.keys(service.calls.args[0]).sort(), ['continuationId', 'draftId', 'projectDir']);
  assert.equal(service.calls.ctxs[0], stage.ctx, 'ctx 原样交给读口');
  assert.equal(service.calls.args[0].continuationId, source.sourceContinuationId);
  assert.notEqual(service.calls.args[0].continuationId, binding.trialTaskId, '不能拿试读任务号读稿');
  assert.equal(hasher.calls.includes('A1\nD4\nB2'), true, '真实哈希处理过冻结稿');
  assert.equal(hasher.calls.includes('A1\nB2\nC3'), true, '真实哈希处理过直接前章');

  // 成功白名单：不回显正文、引文、身份、路径、保留章号或试读任务号。
  assertNoLeak(result, [
    'A1', 'B2', 'C3', 'D4',
    source.versionId, source.sourceContinuationId, source.draftId, source.draftTextSha256,
    source.predecessor.chapterId, source.predecessor.revisionId,
    binding.trialTaskId, '@draft', 'ch-main', 'sha256:',
  ]);

  // 回读只读：调用前后文件清单与每件哈希完全一致。
  const after = await snapshotTree(fixture.root);
  assert.deepEqual(after, before, '回读前后文件清单与哈希必须完全一致：零写回');
});

/* ------------------------------------------------------------------ */
/* E02 前章多命中不盖住本稿                                            */
/* ------------------------------------------------------------------ */

test('E02 前章四处命中与本稿唯一：basisAt 分开定位，前三处与第 4 处 more 独立保留', async t => {
  const previousText = 'Q7。Q7。Q7。Q7。\nR8。R8。R8。';
  const draftText = '开头。\nQ7。';
  assert.equal(previousText.split('Q7').length - 1, 4, '前章确有 4 处 Q7');
  assert.equal(previousText.split('R8').length - 1, 3, '前章恰有 3 处 R8');
  assert.equal(draftText.split('Q7').length - 1, 1, '本稿恰有 1 处 Q7');

  const { fixture, stage, index, source } = await setupSingle(t, { previousText, draftText });
  const chapterStats = { reads: 0 };
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: stage.service,
    chapter: makeChapterPort(fixture, index, source, chapterStats),
  });

  const result = await readDeskReview(scope, { support: 'Q7', counter: 'R8' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      {
        side: 'support',
        previous: spot('multiple', [[0, 1], [3, 1], [6, 1]], true),
        draft: spot('unique', [[4, 2]]),
      },
      {
        side: 'counter',
        previous: spot('multiple', [[13, 2], [16, 2], [19, 2]], false),
        draft: spot('missing', []),
      },
    ],
  });
  assertReviewShape(result, { counter: true });
  assert.equal(chapterStats.reads, 1);

  // 前章第 4 处只用于 more；本稿唯一命中独立保留，不被前章 4 处盖住。
  assert.equal(result.rows[0].previous.points.length, 3);
  assert.equal(result.rows[0].previous.more, true);
  assert.equal(result.rows[0].draft.match, 'unique');
  assert.equal(result.rows[0].draft.points.length, 1);
  // 恰好 3 处时 more 必须为 false：不能因给满 3 点就报“还有第 4 处”。
  assert.equal(result.rows[1].previous.points.length, 3);
  assert.equal(result.rows[1].previous.more, false);
  assertNoLeak(result, ['Q7', 'R8', '开头', source.predecessor.chapterId, '@draft', source.versionId]);
});

/* ------------------------------------------------------------------ */
/* E03 支持/反向同文                                                   */
/* ------------------------------------------------------------------ */

test('E03 支持与反向同文仍分列：两行独立、同位置、不合并也不判真假', async t => {
  const { fixture, stage, index, source } = await setupSingle(t, {
    previousText: '前章Q7。\n尾。',
    draftText: '本稿Q7。\n尾。',
  });
  const service = spyService(stage.service);
  const chapterStats = { reads: 0 };
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: service.service,
    chapter: makeChapterPort(fixture, index, source, chapterStats),
  });

  const result = await readDeskReview(scope, { support: 'Q7', counter: 'Q7' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
      { side: 'counter', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
    ],
  });
  assertReviewShape(result, { counter: true });

  // 同一引文同时作为支持与反向：仍分列两行；行内对象不共享引用，不合并、不比较条数、不裁真假。
  assert.notEqual(result.rows[0].previous, result.rows[1].previous);
  assert.notEqual(result.rows[0].draft, result.rows[1].draft);
  assert.equal(result.rows[0].previous.match, result.rows[1].previous.match);
  // 两个方向共用一次真实读稿与前章读取，不因方向翻倍。
  assert.equal(service.calls.readDraft, 1);
  assert.equal(chapterStats.reads, 1);
  for (const token of ['verdict', 'truth', 'score', 'claimId', 'quote', 'note', 'status', 'pass', 'blocked', 'reviewed']) {
    assert.equal(JSON.stringify(result).includes(token), false, `结果不应含 ${token}`);
  }
});

/* ------------------------------------------------------------------ */
/* E04 后一处才有反例                                                  */
/* ------------------------------------------------------------------ */

test('E04 后一处才有反例：支持在旧章出现，反向只在本稿后面出现', async t => {
  const previousText = '第一行。\n旧章只提到Q7。\n尾。';
  const draftText = '新稿第一行。\n这里没有旧提法。\n后来出现R8。\n结尾。';
  assert.equal(previousText.indexOf('Q7'), 10, '旧章 Q7 的 0 起偏移独立计算');
  assert.equal(draftText.indexOf('R8'), 20, '本稿 R8 的 0 起偏移独立计算');
  assert.equal(previousText.includes('R8'), false, '旧章没有 R8');
  assert.equal(draftText.includes('Q7'), false, '本稿没有 Q7');

  const { fixture, stage, index, source } = await setupSingle(t, { previousText, draftText });
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: stage.service,
    chapter: makeChapterPort(fixture, index, source),
  });

  const result = await readDeskReview(scope, { support: 'Q7', counter: 'R8' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[10, 2]]), draft: spot('missing', []) },
      { side: 'counter', previous: spot('missing', []), draft: spot('unique', [[20, 3]]) },
    ],
  });
  assertReviewShape(result, { counter: true });
  // 未命中的一侧是 missing 而不是 unavailable/stale，也不从另一处借用位置。
  assert.equal(result.rows[1].previous.match, 'missing');
  assert.deepEqual(result.rows[1].previous.points, []);
  assertNoLeak(result, ['Q7', 'R8', '旧章', '新稿', '第一行', source.predecessor.chapterId, '@draft']);
});

/* ------------------------------------------------------------------ */
/* E05 同号异任务同文                                                  */
/* ------------------------------------------------------------------ */

test('E05 同号异任务同文：按 sourceContinuationId 精确读本任务 draft-v1，不串另一任务', async t => {
  const fixture = await createFixture({
    title: '同号异任务·合成',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-起点.md': '前章Q7。\n尾。' } }],
  });
  t.after(() => fixture.cleanup());
  const stage = makeStage(fixture);

  // 两个不同任务都有同号 draft-v1，且初版正文逐字相同（同文）。
  const A = await createTask(stage, '同文Q7。\n尾。');
  const B = await createTask(stage, '同文Q7。\n尾。');
  assert.equal(A.draftId, 'draft-v1');
  assert.equal(B.draftId, 'draft-v1', '两个任务都有同号 draft-v1');
  assert.equal(A.textSha256, B.textSha256, '两个任务的同号稿同文同摘要');
  assert.notEqual(A.continuationId, B.continuationId);

  // 同文候选靠“来源尾/卡尾”区分；明确选 B 的卡。
  stage.state.bindSelector = request => {
    const chosen = request.candidates.find(candidate => candidate.label.includes(`来源尾${B.continuationId.slice(-6)}`));
    assert.ok(chosen, `没有 B 的候选：${JSON.stringify(request.candidates)}`);
    return { kind: 'chosen', candidateKey: chosen.candidateKey };
  };
  const bound = await bindTask(stage, 'same-text-bind');
  assert.equal(bound.source.sourceContinuationId, B.continuationId, '绑定的是 B 的来源任务');
  assert.equal(bound.source.draftId, 'draft-v1');

  // 绑定后把 A 的同号稿改成别的内容：若误读 A，支持会缺失/反向会变化或整份 stale。
  const workA = await readWork(fixture, A.continuationId);
  const draftA = workA.drafts.find(item => item.draftId === 'draft-v1');
  assert.ok(draftA, 'A 的 draft-v1 存在');
  draftA.text = '任务甲改成别的。\n无此句。';
  await writeWork(fixture, A.continuationId, workA);

  const index = await readIndex(fixture);
  const service = spyService(stage.service);
  const chapterStats = { reads: 0 };
  const scope = makeScope({
    fixture,
    index,
    source: bound.source,
    ctx: stage.ctx,
    service: service.service,
    chapter: makeChapterPort(fixture, index, bound.source, chapterStats),
  });

  const result = await readDeskReview(scope, { support: '同文Q7', counter: '无此句' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('missing', []), draft: spot('unique', [[0, 1]]) },
      { side: 'counter', previous: spot('missing', []), draft: spot('missing', []) },
    ],
  });
  assertReviewShape(result, { counter: true });

  // 真实读稿一次，只按 B 的 sourceContinuationId + draft-v1 读取；不是 trialTaskId，也不是 A 的任务。
  assert.equal(service.calls.readDraft, 1);
  assert.deepEqual(service.calls.args[0], {
    continuationId: B.continuationId,
    draftId: 'draft-v1',
    projectDir: '.',
  });
  assert.notEqual(service.calls.args[0].continuationId, A.continuationId);
  assert.notEqual(service.calls.args[0].continuationId, bound.trialTaskId);
  assert.equal(chapterStats.reads, 1);
  assertNoLeak(result, ['同文', '任务甲', '无此句', 'Q7', A.continuationId, B.continuationId, bound.trialTaskId, 'draft-v1']);
});

/* ------------------------------------------------------------------ */
/* E06 不选其它最新稿                                                  */
/* ------------------------------------------------------------------ */

test('E06 不选其它最新稿：绑定 draft-v1 后新冻结 draft-v2，仍按受信 source 精确读 v1', async t => {
  const fixture = await createFixture({
    title: '最新稿诱饵·合成',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-起点.md': '前章Q7。\n尾。' } }],
  });
  t.after(() => fixture.cleanup());
  const stage = makeStage(fixture);
  const begun = await stage.service.begin(stage.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const v1 = await freezeReviewedPreview(stage, begun.continuationId, '旧稿Q7。\n尾。');
  const bound = await bindTask(stage, 'bind-before-v2');
  assert.equal(bound.source.draftId, 'draft-v1');
  assert.equal(bound.source.draftTextSha256, v1.textSha256);

  // 绑定后再冻结 v2：当前最新稿是 draft-v2，但本稿身份仍只取受信 source 的 draft-v1。
  const v2 = await stage.service.freezeDraft(stage.ctx, { continuationId: begun.continuationId, text: '新稿Q8。\n尾。' });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  assert.equal(v2.draftId, 'draft-v2');
  assert.equal(v2.version, 2);
  // 真实绑定仍有效，且主控冷读得到的 source 仍指向 v1，不随最新稿漂移。
  const reread = await stage.service.readStageTrialBind(stage.ctx, { trialTaskId: bound.trialTaskId });
  assert.equal(reread.ok, true, JSON.stringify(reread));
  assert.equal(reread.source.draftId, 'draft-v1');

  const index = await readIndex(fixture);
  const service = spyService(stage.service);
  const scope = makeScope({
    fixture,
    index,
    source: bound.source,
    ctx: stage.ctx,
    service: service.service,
    chapter: makeChapterPort(fixture, index, bound.source),
  });

  // 支持句只在 v1；反向句只在 v2。若误选最新 v2，本题会显示 Q8 或整份 stale。
  const result = await readDeskReview(scope, { support: 'Q7', counter: 'Q8' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
      { side: 'counter', previous: spot('missing', []), draft: spot('missing', []) },
    ],
  });
  assertReviewShape(result, { counter: true });
  assert.equal(service.calls.readDraft, 1);
  assert.deepEqual(service.calls.args[0], {
    continuationId: bound.source.sourceContinuationId,
    draftId: 'draft-v1',
    projectDir: '.',
  });
  assert.equal(service.calls.args[0].draftId !== 'draft-v2', true);
  assertNoLeak(result, ['旧稿', '新稿', 'Q7', 'Q8', 'draft-v1', 'draft-v2', bound.trialTaskId, '@draft']);
});

/* ------------------------------------------------------------------ */
/* E07 改稿摘要失效                                                    */
/* ------------------------------------------------------------------ */

test('E07 改稿摘要失效：真实哈希重核发现本稿摘要不符，整份 stale 且不交位置、不再写回', async t => {
  const { fixture, stage, index, source } = await setupSingle(t, {
    previousText: '前章Q7。',
    draftText: '本稿Q7。',
  });
  const work = await readWork(fixture, source.sourceContinuationId);
  const draft = work.drafts.find(item => item.draftId === 'draft-v1');
  assert.ok(draft, '工作记录里有冻结稿 draft-v1');
  assert.equal(draft.text, '本稿Q7。');
  assert.equal(draft.textSha256, source.draftTextSha256);

  // 改一个同长度字：真实读回的正文变了，记录里的旧摘要与字数仍自洽；只有重算真实摘要才能发现。
  draft.text = '本稿Q8。';
  await writeWork(fixture, source.sourceContinuationId, work);

  const service = spyService(stage.service);
  const hasher = spyHasher(fixture.backend.hasher);
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: service.service,
    hasher: hasher.hasher,
    chapter: makeChapterPort(fixture, index, source),
  });

  const before = await snapshotTree(fixture.root);
  const result = await readDeskReview(scope, { support: 'Q7' });
  assertFailure(result, 'stale');
  assert.equal(service.calls.readDraft, 1, '真实读稿一次后才发现摘要不符，不先读一遍取版本');
  assert.equal(hasher.calls.includes('本稿Q8。'), true, '必须对真实读到的改稿重算摘要');
  assert.equal(hasher.calls.includes('本稿Q7。'), false, '不得把 source 里的旧摘要当正文');
  assertNoLeak(result, [
    '本稿', 'Q8', '前章', 'Q7',
    source.sourceContinuationId, source.draftId, source.draftTextSha256,
    source.predecessor.chapterId, '@draft', source.versionId,
  ]);
  const after = await snapshotTree(fixture.root);
  assert.deepEqual(after, before, '真实改稿由测试写入；E 调用前后不得再写任何文件');
});

/* ------------------------------------------------------------------ */
/* E08 UTF-16 与 160 单元边界                                          */
/* ------------------------------------------------------------------ */

test('E08 UTF-16 与 160 单元边界：偏移/行号按 JS 单元，80 个表情与 160 字引文可查，超长 invalid', async t => {
  const emoji80 = '😀'.repeat(80);
  const long160 = '长'.repeat(160);
  assert.equal(emoji80.length, 160, '80 个表情在 JS 里占 160 个 UTF-16 单元');
  assert.equal([...emoji80].length, 80, '按码点数只有 80，不能当 UTF-16 长度');
  assert.equal(long160.length, 160);
  assert.equal((emoji80 + '😀').length, 162);

  const { fixture, stage, index, source } = await setupSingle(t, {
    previousText: `${emoji80}\n${long160}A`,
    draftText: `B\n${emoji80}\n${long160}。`,
  });
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: stage.service,
    chapter: makeChapterPort(fixture, index, source),
  });

  const result = await readDeskReview(scope, { support: emoji80, counter: long160 });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[0, 1]]), draft: spot('unique', [[2, 2]]) },
      { side: 'counter', previous: spot('unique', [[161, 2]]), draft: spot('unique', [[163, 3]]) },
    ],
  });
  assertReviewShape(result, { counter: true });

  // 超过 160 JS 单元：161/162 单元一律 invalid，即使前章含 161 字连串也不接受。
  for (const [label, quote] of [
    ['81 个表情（162 单元）', emoji80 + '😀'],
    ['161 个汉字', long160 + '长'],
    ['161 个 ASCII', 'a'.repeat(161)],
  ]) {
    assertFailure(await readDeskReview(scope, { support: quote }), 'invalid', label);
  }
  // 160 单元 ASCII 合法，只是此处无命中：应为 missing，不是 invalid。
  const missing = await readDeskReview(scope, { support: 'a'.repeat(160) });
  assertReviewShape(missing);
  assert.deepEqual(missing.rows, [
    { side: 'support', previous: spot('missing', []), draft: spot('missing', []) },
  ]);
});

/* ------------------------------------------------------------------ */
/* E09 跨文件不拼接                                                    */
/* ------------------------------------------------------------------ */

test('E09 跨文件不拼接：前章末尾与稿开头相邻字不组成命中', async t => {
  const previousText = '开头。\n旧章尾巴甲乙';
  const draftText = '丙丁本稿开头。\n收尾。';
  assert.equal(previousText.endsWith('甲乙'), true);
  assert.equal(draftText.startsWith('丙丁'), true);
  assert.equal((previousText + draftText).includes('乙丙'), true, '若把前章与本稿拼接，“乙丙”本可命中');
  assert.equal(previousText.includes('乙丙'), false, '前章自身没有乙丙');
  assert.equal(draftText.includes('乙丙'), false, '本稿自身没有乙丙');

  const { fixture, stage, index, source } = await setupSingle(t, { previousText, draftText });
  const scope = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: stage.service,
    chapter: makeChapterPort(fixture, index, source),
  });

  const result = await readDeskReview(scope, { support: '乙丙', counter: '甲乙' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('missing', []), draft: spot('missing', []) },
      { side: 'counter', previous: spot('unique', [[8, 2]]), draft: spot('missing', []) },
    ],
  });
  assertReviewShape(result, { counter: true });
  // 两章各自独立定位：跨文件相邻字不产生点，各自的真实命中仍保留。
  assert.equal(result.rows[0].previous.match, 'missing');
  assert.equal(result.rows[0].draft.match, 'missing');
  assert.equal(result.rows[1].previous.match, 'unique');
  assert.deepEqual(result.rows[1].previous.points, [{ offset: 8, line: 2 }]);
  assert.equal(result.rows[1].draft.match, 'missing');
});

/* ------------------------------------------------------------------ */
/* E10 异步等待参数变化                                                */
/* ------------------------------------------------------------------ */

test('E10 异步等待参数变化：读前章与读稿等待期间改写输入/scope，仍按调用时副本', async t => {
  const expected = {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
      { side: 'counter', previous: spot('unique', [[0, 1]]), draft: spot('missing', []) },
    ],
  };

  // A) chapter 尚未返回时改写 input、source、index、ctx 与各端口属性：仍按首个 await 前的副本。
  {
    const { fixture, stage, index, source } = await setupSingle(t, {
      previousText: '旧章Q7。',
      draftText: '本稿Q7。',
    });
    const original = {
      continuationId: source.sourceContinuationId,
      draftId: source.draftId,
      projectDir: source.projectDir,
      chapterId: source.predecessor.chapterId,
    };
    const service = spyService(stage.service);
    const hasher = spyHasher(fixture.backend.hasher);
    let releaseChapter;
    let markChapterStarted;
    const chapterStarted = new Promise(resolve => { markChapterStarted = resolve; });
    const chapterGate = new Promise(resolve => { releaseChapter = resolve; });
    const chapterCalls = [];
    const realChapter = makeChapterPort(fixture, index, source);
    const chapter = async chapterId => {
      chapterCalls.push(chapterId);
      markChapterStarted();
      await chapterGate;
      return realChapter(chapterId);
    };
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service: service.service,
      hasher: hasher.hasher,
      chapter,
    });
    const input = { support: 'Q7', counter: '旧章' };
    const pending = readDeskReview(scope, input);
    await chapterStarted;

    // 等待期间改写所有可变请求与依赖属性（含尝试加未知字段）。
    input.support = 'MUTATED-SUPPORT';
    input.counter = 'MUTATED-COUNTER';
    input.draftId = 'draft-v9';
    input.extra = 'MUTATED-EXTRA';
    source.projectId = 'MUTATED-PROJECT';
    source.branchId = 'MUTATED-BRANCH';
    source.draftId = 'draft-v9';
    source.draftTextSha256 = sha256Hex('MUTATED');
    source.sourceContinuationId = 'cont-mutated';
    source.predecessor.chapterId = 'MUTATED-CHAPTER';
    source.predecessor.revisionId = sha256Hex('MUTATED');
    source.predecessor.order = 99;
    source.versionId = 'MUTATED-VERSION';
    scope.source = { ...source };
    scope.index = { projectId: 'MUTATED', branches: [], chapters: [] };
    scope.ctx = { sessionId: 'MUTATED-CTX', workspace: fixture.backend.workspace };
    scope.service = { async readDraft() { throw new Error('MUTATED-SERVICE'); } };
    scope.hasher = { async sha256() { throw new Error('MUTATED-HASHER'); } };
    scope.chapter = async () => { throw new Error('MUTATED-CHAPTER-FN'); };
    releaseChapter();

    const result = await pending;
    assert.deepEqual(result, expected);
    assertReviewShape(result, { counter: true });
    assert.equal(service.calls.readDraft, 1);
    assert.deepEqual(service.calls.args[0], {
      continuationId: original.continuationId,
      draftId: original.draftId,
      projectDir: original.projectDir,
    });
    assert.equal(service.calls.ctxs[0], stage.ctx, '等待后仍把原 ctx 交给读口');
    assert.deepEqual(chapterCalls, [original.chapterId], '等待后不重读/不改读章号');
    assert.equal(hasher.calls.includes('本稿Q7。'), true, '等待后仍用原哈希端口处理冻结稿');
  }

  // B) readDraft 尚未返回时改写 input 与 source：08 与 E 都按已复制输入继续，真实读稿仍只一次。
  {
    const { fixture, stage, index, source } = await setupSingle(t, {
      previousText: '旧章Q7。',
      draftText: '本稿Q7。',
    });
    const original = {
      continuationId: source.sourceContinuationId,
      draftId: source.draftId,
      projectDir: source.projectDir,
    };
    let releaseRead;
    let markReadStarted;
    const readStarted = new Promise(resolve => { markReadStarted = resolve; });
    const readGate = new Promise(resolve => { releaseRead = resolve; });
    const readCalls = [];
    const realRead = stage.service.readDraft.bind(stage.service);
    const service = {
      async readDraft(ctx, args) {
        readCalls.push({ ctx, args });
        markReadStarted();
        await readGate;
        return realRead(ctx, args);
      },
    };
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service,
      chapter: makeChapterPort(fixture, index, source),
    });
    const input = { support: 'Q7', counter: '旧章' };
    const pending = readDeskReview(scope, input);
    await readStarted;
    assert.equal(readCalls.length, 1);
    assert.deepEqual(readCalls[0].args, { ...original });

    input.support = 'MUTATED-SUPPORT';
    input.counter = 'MUTATED-COUNTER';
    source.projectId = 'MUTATED-PROJECT';
    source.sourceContinuationId = 'cont-mutated';
    source.draftId = 'draft-v9';
    source.draftTextSha256 = sha256Hex('MUTATED');
    source.predecessor.chapterId = 'MUTATED-CHAPTER';
    source.versionId = 'MUTATED-VERSION';
    releaseRead();

    const result = await pending;
    assert.deepEqual(result, expected);
    assertReviewShape(result, { counter: true });
    assert.equal(readCalls.length, 1, '真实读稿仅一次，等待期间不改参数也不重读');
    assert.deepEqual(readCalls[0].args, { ...original });
    assert.equal(readCalls[0].ctx, stage.ctx);
  }
});

/* ------------------------------------------------------------------ */
/* E11 输入校验                                                        */
/* ------------------------------------------------------------------ */

test('E11 输入校验：只收 support/counter 两个短引文；坏值 invalid 零调用，内部 LF 合法', async t => {
  const { fixture, stage, index, source } = await setupSingle(t, {
    previousText: '前章Q7\nR8。\n尾。',
    draftText: '本稿Q7\nR8。\n尾。',
  });
  const tripwire = tripwireScope({ fixture, index, source, stage });

  const inheritedOnly = Object.create({ support: 'Q7' });
  const symbolKey = { support: 'Q7' };
  symbolKey[Symbol('extra')] = 'x';
  const nonEnumerableExtra = { support: 'Q7' };
  Object.defineProperty(nonEnumerableExtra, 'draftId', { value: 'draft-v9', enumerable: false });
  class RootLike {
    constructor() {
      this.support = 'Q7';
    }
  }

  const badInputs = [
    ['undefined', undefined],
    ['null', null],
    ['数组', ['Q7']],
    ['字符串', 'Q7'],
    ['数字', 1],
    ['布尔', true],
    ['日期', new Date(0)],
    ['Map', new Map()],
    ['类实例', new RootLike()],
    ['无 support', {}],
    ['只有 counter', { counter: 'R8' }],
    ['继承 support 而非自身键', inheritedOnly],
    ['额外字段', { support: 'Q7', extra: 1 }],
    ['额外 undefined 字段', { support: 'Q7', note: undefined }],
    ['自带正文', { support: 'Q7', text: '本稿Q7' }],
    ['自带稿号', { support: 'Q7', draftId: 'draft-v9' }],
    ['自带版本哈希', { support: 'Q7', draftTextSha256: sha256Hex('本稿Q7') }],
    ['symbol 键', symbolKey],
    ['不可枚举额外键', nonEnumerableExtra],
    ['support 数字', { support: 1 }],
    ['support null', { support: null }],
    ['support undefined', { support: undefined }],
    ['support 布尔', { support: true }],
    ['support 数组', { support: ['Q7'] }],
    ['support String 对象', { support: new String('Q7') }],
    ['support 空串', { support: '' }],
    ['support 纯空格', { support: '   ' }],
    ['support 纯换行', { support: '\n' }],
    ['support 前空格', { support: ' Q7' }],
    ['support 尾空格', { support: 'Q7 ' }],
    ['support 前换行', { support: '\nQ7' }],
    ['support 尾制表', { support: 'Q7\t' }],
    ['support 前全角空格', { support: '\u3000Q7' }],
    ['support 尾全角空格', { support: 'Q7\u3000' }],
    ['support 尾 CR', { support: 'Q7\r' }],
    ['support 内部 CR', { support: 'Q7\rR8' }],
    ['support 内部 CRLF', { support: 'Q7\r\nR8' }],
    ['support 161 单元', { support: 'a'.repeat(161) }],
    ['counter 空串占位', { support: 'Q7', counter: '' }],
    ['counter 纯空格', { support: 'Q7', counter: '   ' }],
    ['counter null', { support: 'Q7', counter: null }],
    ['counter 数字', { support: 'Q7', counter: 1 }],
    ['counter 前空格', { support: 'Q7', counter: ' R8' }],
    ['counter 尾换行', { support: 'Q7', counter: 'R8\n' }],
    ['counter 内部 CR', { support: 'Q7', counter: 'R8\rX' }],
    ['counter 161 单元', { support: 'Q7', counter: 'a'.repeat(161) }],
    ['counter 显式 undefined 自身键', { support: 'Q7', counter: undefined }],
    ['counter 数组', { support: 'Q7', counter: ['R8'] }],
  ];

  for (const [label, input] of badInputs) {
    const result = await readDeskReview(tripwire.scope, input);
    assertFailure(result, 'invalid', label);
    assert.equal(tripwire.calls.chapter, 0, `${label}：坏输入不得读前章`);
    assert.equal(tripwire.calls.hashes, 0, `${label}：坏输入不得哈希`);
    assert.equal(tripwire.calls.readDraft, 0, `${label}：坏输入不得读稿`);
    assertNoLeak(result, ['Q7', 'R8', '本稿', 'draft-v9'], label);
  }

  // 合法正例：内部换行使用 LF；support 为 1–160 单元；counter 缺省时只有一行；null 原型普通对象可用。
  const valid = makeScope({
    fixture,
    index,
    source,
    ctx: stage.ctx,
    service: stage.service,
    chapter: makeChapterPort(fixture, index, source),
  });
  const withCounter = await readDeskReview(valid, { support: 'Q7\nR8', counter: '尾。' });
  assert.deepEqual(withCounter, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
      { side: 'counter', previous: spot('unique', [[9, 3]]), draft: spot('unique', [[9, 3]]) },
    ],
  });
  assertReviewShape(withCounter, { counter: true });

  const nullProto = Object.assign(Object.create(null), { support: 'Q7\nR8' });
  const noCounter = await readDeskReview(valid, nullProto);
  assert.deepEqual(noCounter, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
    ],
  });
  assertReviewShape(noCounter);
  assert.equal('counter' in noCounter, false, '未给 counter 不得凭空多出反向结论或字段');
});

/* ------------------------------------------------------------------ */
/* E12 scope 绑定范围                                                   */
/* ------------------------------------------------------------------ */

test('E12 绑定范围：坏来源/跨项目/异支/前章不符/非旧系统稿号/index 不符一律 scope，零读前章零读稿', async t => {
  // 两条支线：绑定的是 M1 的前章，M2 只是异支对照。
  const fixture = await createFixture({
    title: '范围核验·合成',
    branches: [
      { id: 'M1', title: '主线', dir: '正文', chapters: { '第001章-起点.md': '前章Q7。\n尾。' } },
      { id: 'M2', title: '支线', dir: '旁支', chapters: { '第001章-旁支.md': '旁支Q7。' } },
    ],
  });
  t.after(() => fixture.cleanup());
  const stage = makeStage(fixture);
  stage.state.predecessorBranch = 'M1';
  const begun = await stage.service.begin(stage.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  await freezeReviewedPreview(stage, begun.continuationId, '本稿Q7。\n尾。');
  const bound = await bindTask(stage, 'scope-bind');
  const source = bound.source;
  assert.equal(source.branchId, 'M1');
  assert.equal(source.predecessor.chapterId, 'ch-M1-001');
  const index = await readIndex(fixture);
  assert.equal(index.chapters.some(chapter => chapter.id === 'ch-M2-001'), true, '异支章存在，用于证明不借用');

  const tripwire = tripwireScope({ fixture, index, source, stage });
  const base = tripwire.scope;
  const cases = [];
  const add = (label, scope) => cases.push([label, scope]);

  for (const [label, value] of [
    ['undefined', undefined],
    ['null', null],
    ['字符串', 'scope'],
    ['数字', 1],
    ['数组', []],
    ['空对象', {}],
    ['函数对象', () => {}],
  ]) add(`scope 为${label}`, value);

  add('缺 source', { ...base, source: undefined });
  add('source 为字符串', { ...base, source: source.versionId });
  add('source kind 不符', { ...base, source: { ...source, kind: 'not-stage-trial' } });
  add('source 版本格式被改', { ...base, source: { ...source, version: 2 } });
  add('source versionId 被改一位', { ...base, source: { ...source, versionId: `${source.versionId}x` } });
  add('source 跨项目', { ...base, source: withSourcePatch(source, { projectId: 'project-other' }) });
  add('source 支线不存在', { ...base, source: withSourcePatch(source, { branchId: 'M9' }) });
  add('source 支线换为异支 M2', { ...base, source: withSourcePatch(source, { branchId: 'M2' }) });
  add('source 前章 id 不在索引', { ...base, source: withSourcePatch(source, { predecessor: { chapterId: 'ch-M1-999' } }) });
  add('source 前章 order 不符', { ...base, source: withSourcePatch(source, { predecessor: { order: 2 } }) });
  add('source 前章 revision 不符', { ...base, source: withSourcePatch(source, { predecessor: { revisionId: sha256Hex('别的旧章') } }) });
  add('source 前章占用 @draft', { ...base, source: withSourcePatch(source, { predecessor: { chapterId: '@draft' } }) });
  for (const badDraft of ['draft-v0', 'draft-v01', 'draft-v1x', 'draft-v', 'draft-v9007199254740992', 'draft-v1 ', 'DRAFT-V1', 'draft-v1.0']) {
    add(`source 稿号 ${JSON.stringify(badDraft)}`, { ...base, source: withSourcePatch(source, { draftId: badDraft }) });
  }
  for (const badContinuation of ['cont 1', 'cont.1', 'cont/1', 'x'.repeat(81), '任务一']) {
    add(`source 来源任务号 ${JSON.stringify(badContinuation)}`, {
      ...base,
      source: withSourcePatch(source, { sourceContinuationId: badContinuation }),
    });
  }
  add('source 目录非规范', { ...base, source: withSourcePatch(source, { projectDir: 'a\\b' }) });
  add('source 目录不是工作区相对路径', { ...base, source: withSourcePatch(source, { projectDir: '/book' }) });
  add('index 非普通对象', { ...base, index: 'index' });
  add('index projectId 不符', { ...base, index: { ...index, projectId: 'project-other' } });
  add('index 支线缺失', { ...base, index: { ...index, branches: index.branches.filter(branch => branch.id !== 'M1') } });
  add('index 前章 revision 不符', {
    ...base,
    index: {
      ...index,
      chapters: index.chapters.map(chapter => chapter.id === source.predecessor.chapterId
        ? { ...chapter, revisionId: sha256Hex('别的旧章') }
        : chapter),
    },
  });
  add('index 前章 order 不符', {
    ...base,
    index: {
      ...index,
      chapters: index.chapters.map(chapter => chapter.id === source.predecessor.chapterId
        ? { ...chapter, order: 2 }
        : chapter),
    },
  });
  add('index 前章支线不符', {
    ...base,
    index: {
      ...index,
      chapters: index.chapters.map(chapter => chapter.id === source.predecessor.chapterId
        ? { ...chapter, branchId: 'M2' }
        : chapter),
    },
  });
  add('chapter 不是函数', { ...base, chapter: 'chapter' });

  for (const [label, scope] of cases) {
    const result = await readDeskReview(scope, { support: 'Q7' });
    assertFailure(result, 'scope', label);
    assert.equal(tripwire.calls.chapter, 0, `${label}：scope 失败不得读前章`);
    assert.equal(tripwire.calls.hashes, 0, `${label}：scope 失败不得哈希`);
    assert.equal(tripwire.calls.readDraft, 0, `${label}：scope 失败不得读稿`);
    assertNoLeak(result, ['Q7', 'draft-v', 'ch-M1', 'cont-', source.versionId, 'M1', 'M2', '前章'], label);
  }
});

/* ------------------------------------------------------------------ */
/* E13 前章读取与摘要端口                                              */
/* ------------------------------------------------------------------ */

test('E13 前章读取与摘要端口：null/身份不符/真实哈希不符/端口异常分别 stale/read，均不读稿', async t => {
  const { fixture, stage, index, source } = await setupSingle(t, {
    previousText: '前章Q7。',
    draftText: '本稿Q7。',
  });
  const goodChapter = {
    chapterId: source.predecessor.chapterId,
    revisionId: source.predecessor.revisionId,
    text: '前章Q7。',
  };

  async function runWithChapter(chapter, { hasher, service } = {}) {
    const serviceSpy = service === undefined ? spyService(stage.service) : undefined;
    const hasherSpy = hasher === undefined ? spyHasher(fixture.backend.hasher) : undefined;
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service: service ?? serviceSpy.service,
      hasher: hasher ?? hasherSpy.hasher,
      chapter,
    });
    const result = await readDeskReview(scope, { support: 'Q7' });
    return {
      result,
      readDraft: serviceSpy === undefined ? 0 : serviceSpy.calls.readDraft,
      hashes: hasherSpy === undefined ? undefined : hasherSpy.calls,
    };
  }

  // 1) chapter 返回 null（范围外/取不到）：按 A 约定整份 stale，不读稿、不哈希。
  {
    const chapterCalls = [];
    const out = await runWithChapter(async chapterId => {
      chapterCalls.push(chapterId);
      return null;
    });
    assertFailure(out.result, 'stale');
    assert.equal(out.readDraft, 0);
    assert.deepEqual(out.hashes, []);
    assert.deepEqual(chapterCalls, [source.predecessor.chapterId], '只请求绑定的直接前章');
  }

  // 2) A 的 chapter 以 code='stale' 抛文件缺失/摘要不符：整份 stale，不读稿。
  {
    const out = await runWithChapter(async () => {
      const error = new Error('chapter_file_stale');
      error.code = 'stale';
      throw error;
    });
    assertFailure(out.result, 'stale');
    assert.equal(out.readDraft, 0);
    assert.deepEqual(out.hashes, []);
  }

  // 3) A 的 chapter 以 code='read' 抛 I/O 异常：整份 read。
  {
    const out = await runWithChapter(async () => {
      const error = new Error('chapter_io');
      error.code = 'read';
      throw error;
    });
    assertFailure(out.result, 'read');
    assert.equal(out.readDraft, 0);
    assert.deepEqual(out.hashes, []);
  }

  // 4) 无 code 的未知异常：保守 read，不把错误详情带出。
  {
    const out = await runWithChapter(async () => {
      throw new Error('SECRET-BOOM C:/SECRET-PATH');
    });
    assertFailure(out.result, 'read');
    assert.equal(out.readDraft, 0);
    assertNoLeak(out.result, ['SECRET', 'C:/']);
  }

  // 5) 返回身份与索引/绑定不符：stale，且在哈希前拒绝。
  for (const [label, chapter] of [
    ['revisionId 不符', async () => ({ ...goodChapter, revisionId: sha256Hex('别的旧章') })],
    ['chapterId 不符', async () => ({ ...goodChapter, chapterId: 'ch-other' })],
  ]) {
    const out = await runWithChapter(chapter);
    assertFailure(out.result, 'stale', label);
    assert.equal(out.readDraft, 0, `${label}：不得读稿`);
    assert.deepEqual(out.hashes, [], `${label}：身份不符不得哈希`);
  }

  // 6) 返回身份对，但真实文本被换字、摘要对不上：用真实 HasherPort 重算后发现 stale，不读稿。
  {
    const out = await runWithChapter(async () => ({ ...goodChapter, text: '前章Q8。' }));
    assertFailure(out.result, 'stale');
    assert.equal(out.readDraft, 0, '真实文本摘要不符不得继续读稿');
    assert.deepEqual(out.hashes, ['前章Q8。'], '必须对真实返回的文本重算摘要');
    assertNoLeak(out.result, ['前章', 'Q8', 'Q7', source.predecessor.revisionId]);
  }

  // 7) 返回形状损坏（非对象/缺 text）：read 端口异常。
  for (const value of ['bad', 42, [], { chapterId: goodChapter.chapterId, revisionId: goodChapter.revisionId }]) {
    const out = await runWithChapter(async () => value);
    assertFailure(out.result, 'read');
    assert.equal(out.readDraft, 0);
  }

  // 8) 哈希端口抛错/返回非法摘要：read；哈希端口形状不可用：bindScope 阶段即 read。
  {
    const out = await runWithChapter(async () => goodChapter, {
      hasher: { async sha256() { throw new Error('SECRET-HASH-THROW'); } },
      service: spyService(stage.service).service,
    });
    assertFailure(out.result, 'read');
    assert.equal(out.readDraft, 0);
    assertNoLeak(out.result, ['SECRET']);
  }
  {
    let called = 0;
    const serviceSpy = spyService(stage.service);
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service: serviceSpy.service,
      hasher: { async sha256() { called += 1; return 'not-a-digest'; } },
      chapter: async () => goodChapter,
    });
    const result = await readDeskReview(scope, { support: 'Q7' });
    assertFailure(result, 'read');
    assert.equal(called, 1);
    assert.equal(serviceSpy.calls.readDraft, 0);
  }
  {
    let chapterCalls = 0;
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service: stage.service,
      hasher: {},
      chapter: async () => { chapterCalls += 1; return goodChapter; },
    });
    const result = await readDeskReview(scope, { support: 'Q7' });
    assertFailure(result, 'read');
    assert.equal(chapterCalls, 0, '哈希端口形状不可用时在读取前拒绝');
  }
  {
    let chapterCalls = 0;
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service: {},
      hasher: fixture.backend.hasher,
      chapter: async () => { chapterCalls += 1; return goodChapter; },
    });
    const result = await readDeskReview(scope, { support: 'Q7' });
    assertFailure(result, 'read');
    assert.equal(chapterCalls, 0, '读稿端口形状不可用时在读取前拒绝');
  }
});

/* ------------------------------------------------------------------ */
/* E14 读稿失败、失败无正文、零写回                                    */
/* ------------------------------------------------------------------ */

test('E14 读稿与摘要失败只回 {ok:false,code}：read/stale 不泄漏正文、引文、路径、身份；不写回', async t => {
  const { fixture, stage, index, source } = await setupSingle(t, {
    previousText: '前章Q7。\n尾。',
    draftText: '本稿Q7。\n尾。',
  });
  const before = await snapshotTree(fixture.root);
  const input = { support: 'Q7', counter: '尾。' };
  const secrets = [
    'SECRET-MSG', 'SECRET-BODY', 'SECRET-PATH', 'C:/SECRET',
    '前章', '本稿', 'Q7', '尾。',
    source.sourceContinuationId, source.draftId, source.draftTextSha256,
    source.versionId, source.predecessor.chapterId, source.predecessor.revisionId,
    '@draft',
  ];

  function scopeWithService(service) {
    return makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service,
      chapter: makeChapterPort(fixture, index, source),
    });
  }

  // 1) 读口返回失败且夹带消息、正文、路径、身份：统一 read，只回 ok/code。
  {
    let calls = 0;
    const result = await readDeskReview(scopeWithService({
      async readDraft() {
        calls += 1;
        return {
          ok: false,
          code: 'draft_not_found',
          message: 'SECRET-MSG C:/SECRET-PATH',
          text: 'SECRET-BODY',
          path: 'C:/SECRET-PATH',
          draftId: source.draftId,
          continuationId: source.sourceContinuationId,
        };
      },
    }), input);
    assertFailure(result, 'read');
    assert.equal(calls, 1);
    assertNoLeak(result, secrets);
  }

  // 2) 读口同步抛错/异步拒绝：统一 read，不带上游消息或路径。
  for (const [label, readDraft] of [
    ['同步抛错', () => { throw new Error('SECRET-MSG C:/SECRET-PATH'); }],
    ['异步拒绝', () => Promise.reject(new Error('SECRET-MSG C:/SECRET-PATH'))],
  ]) {
    let calls = 0;
    const result = await readDeskReview(scopeWithService({
      readDraft() {
        calls += 1;
        return readDraft();
      },
    }), input);
    assertFailure(result, 'read', label);
    assert.equal(calls, 1, `${label}：只尝试读稿一次`);
    assertNoLeak(result, secrets, label);
  }

  // 3) 读口返回非成功形状：统一 read。
  for (const value of [
    null, 'ok', 42, [], true,
    { ok: 'true', text: 'SECRET-BODY' },
    { ok: false, code: 'draft_not_found', message: 'SECRET-MSG', text: 'SECRET-BODY' },
  ]) {
    let calls = 0;
    const result = await readDeskReview(scopeWithService({
      async readDraft() {
        calls += 1;
        return value;
      },
    }), input);
    assertFailure(result, 'read');
    assert.equal(calls, 1);
    assertNoLeak(result, secrets);
  }

  // 4) 受信 source 的摘要被改（身份重算仍合法）：真实读回与期望不符，整份 stale，只读稿一次。
  {
    const tamperedSource = withSourcePatch(source, { draftTextSha256: sha256Hex('别的本稿') });
    const serviceSpy = spyService(stage.service);
    const scope = makeScope({
      fixture,
      index,
      source: tamperedSource,
      ctx: stage.ctx,
      service: serviceSpy.service,
      chapter: makeChapterPort(fixture, index, source),
    });
    const result = await readDeskReview(scope, input);
    assertFailure(result, 'stale');
    assert.equal(serviceSpy.calls.readDraft, 1);
    assert.deepEqual(serviceSpy.calls.args[0], {
      continuationId: source.sourceContinuationId,
      draftId: source.draftId,
      projectDir: '.',
    });
    assertNoLeak(result, secrets);
  }

  // 5) 读回的版次/稿号与 source 不一致（同任务改成另一版之外）：由真实读口失败或 08 stale 处理，不回显。
  {
    const serviceSpy = spyService(stage.service);
    const scope = makeScope({
      fixture,
      index,
      source,
      ctx: stage.ctx,
      service: serviceSpy.service,
      chapter: makeChapterPort(fixture, index, source),
    });
    // 先在真实工程上没有 draft-v9：source 里带一个旧系统形状但存在的稿号，读口找不到即 read。
    const missingDraft = withSourcePatch(source, { draftId: 'draft-v9' });
    const scopeMissing = { ...scope, source: missingDraft };
    const missing = await readDeskReview(scopeMissing, input);
    assertFailure(missing, 'read');
    assert.equal(serviceSpy.calls.readDraft, 1);
    assertNoLeak(missing, [...secrets, 'draft-v9']);
  }

  const after = await snapshotTree(fixture.root);
  assert.deepEqual(after, before, '所有失败调用前后文件清单与哈希不变：不写回任何文件');
});

/* ------------------------------------------------------------------ */
/* E15 子目录工程                                                      */
/* ------------------------------------------------------------------ */

test('E15 子目录工程：按受信 source.projectDir 精确读稿，不回落工作区根', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-p09-e-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const backend = createNodeLocalBackend({ root, now: createFixedClock().nowIso, idSeed: 0 });
  await writeChapters(root, 'book/正文', { '第001章-起点.md': '前章Q7。\n尾。' });
  const stage = makeStage({ root, backend });
  const init = await stage.service.initProject(stage.ctx, {
    title: '子目录工程·合成',
    projectDir: 'book',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(init.ok, true, `子目录工程初始化失败：${JSON.stringify(init)}`);
  assert.equal(init.projectDir, 'book');

  // 起稿、冻结、同版通过审核、试读与绑定全部带同一个子目录 projectDir。
  const begun = await stage.service.begin(stage.ctx, { projectDir: 'book' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const frozen = await stage.service.freezeDraft(stage.ctx, {
    projectDir: 'book',
    continuationId: begun.continuationId,
    text: '本稿Q7。\n尾。',
  });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const reviewed = await stage.service.reviewDraft(stage.ctx, {
    projectDir: 'book',
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版通过。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const previewed = await stage.service.previewDraft(stage.ctx, {
    projectDir: 'book',
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
  });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  const bound = await stage.service.bindStageTrialPreviewSource(stage.ctx, {
    projectDir: 'book',
    callId: 'subdir-bind',
  });
  assert.equal(bound.ok, true, JSON.stringify(bound));
  const source = bound.source;
  assert.equal(source.projectDir, 'book', '受信 source 记录子目录');
  assert.equal(source.draftId, 'draft-v1');

  const fixtureView = {
    root,
    readText: rel => readFile(join(root, ...rel.split('/')), 'utf8'),
  };
  const parsedIndex = parseProjectIndex(JSON.parse(await fixtureView.readText('book/.writing/project.json')));
  assert.equal(parsedIndex.ok, true, `子目录索引解析失败：${JSON.stringify(parsedIndex)}`);
  const index = parsedIndex.index;
  assert.equal(index.chapters.some(chapter => chapter.id === source.predecessor.chapterId), true);

  const service = spyService(stage.service);
  const hasher = spyHasher(backend.hasher);
  const chapterStats = { reads: 0 };
  const scope = makeScope({
    fixture: fixtureView,
    index,
    source,
    ctx: stage.ctx,
    service: service.service,
    hasher: hasher.hasher,
    chapter: makeChapterPort(fixtureView, index, source, chapterStats),
  });

  const before = await snapshotTree(root);
  const result = await readDeskReview(scope, { support: 'Q7', counter: '尾。' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      { side: 'support', previous: spot('unique', [[2, 1]]), draft: spot('unique', [[2, 1]]) },
      { side: 'counter', previous: spot('unique', [[6, 2]]), draft: spot('unique', [[6, 2]]) },
    ],
  });
  assertReviewShape(result, { counter: true });
  assert.equal(chapterStats.reads, 1);
  assert.equal(service.calls.readDraft, 1);
  assert.deepEqual(service.calls.args[0], {
    continuationId: source.sourceContinuationId,
    draftId: 'draft-v1',
    projectDir: 'book',
  }, '读稿必须使用受信 source 的子目录，不能回落根目录');
  assert.equal(service.calls.ctxs[0], stage.ctx);
  const after = await snapshotTree(root);
  assert.deepEqual(after, before, '子目录工程回读前后文件清单与哈希不变：零写回');
});
