/**
 * 并行 08｜E 同稿回读正反线索：readReviewEvidence 的独立行为测试。
 *
 * 直接导入 ../dist/application/review-evidence.js（隔离分线编译后的真实实现）；
 * 真实项目用例使用原 WritingService、原 Node 本地工作区与真实 SHA-256 HasherPort，
 * 其余用例使用确定性假读口 + 真实 SHA-256 计算，只使用合成编号与合成短串。
 *
 * 本线只核对：先全校验（错版零服务调用）→ 原 readDraft 精确读回一次 → 真实哈希重核冻结稿与旧章
 * → 冻结稿作末章交 07 定位 → 失败只回 {ok:false,code} 且不泄漏；不判真假、不送演员、不写文件。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { readReviewEvidence } from '../dist/application/review-evidence.js';
import { WritingService } from '../dist/application/writing-service.js';
import { locateClaimPassages } from '../dist/domain/claim-passages.js';
import { createFixture } from './support/fixtures.mjs';

/* ------------------------------------------------------------------ */
/* 合成夹具与确定性工具                                                */
/* ------------------------------------------------------------------ */

const VERSION = 'V1';
const LONG_VERSION = `ver-${'x'.repeat(4096)}`;
const CONT = 'cont-1';
const DRAFT_ID = 'draft-v1';
const BASE_OLD = '前章Q7。';
const BASE_DRAFT = '本稿Q7。';

const CTX = { sessionId: 'session-e', workspace: { marker: 'CTX-SENTINEL' } };
const OMIT = Symbol('omit');

const lf = text => text.replace(/\r\n?/gu, '\n');
const sha256Hex = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const chapter = (chapterId, text, revisionId = sha256Hex(lf(text))) => ({ chapterId, revisionId, text });
const cue = (side, quote, basisAt) => (basisAt === undefined ? { side, quote } : { side, quote, basisAt });
const at = (chapterId, revisionId) => ({ chapterId, revisionId });
const claim = (id, cues) => ({ id, cues });

function baseInput() {
  return {
    versionId: VERSION,
    expectedVersionId: VERSION,
    continuationId: CONT,
    draftId: DRAFT_ID,
    draftVersion: 1,
    draftTextSha256: sha256Hex(BASE_DRAFT),
    chapters: [chapter('H1', BASE_OLD)],
    claims: [claim('C1', [cue('support', 'Q7')])],
  };
}

function baseReadback(overrides = {}) {
  return {
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: sha256Hex(BASE_DRAFT),
    charCount: BASE_DRAFT.length,
    text: BASE_DRAFT,
    ...overrides,
  };
}

/** 记录读口/哈希调用次数的假依赖；response 可为对象或 (callInput) => Promise。 */
function spyDeps(response = baseReadback()) {
  const calls = { readDraft: 0, ctxs: [], readArgs: [], hashes: [] };
  const deps = {
    service: {
      async readDraft(ctx, callInput) {
        calls.readDraft += 1;
        calls.ctxs.push(ctx);
        calls.readArgs.push(callInput);
        return typeof response === 'function' ? await response(callInput) : response;
      },
    },
    hasher: {
      async sha256(text) {
        calls.hashes.push(text);
        return sha256Hex(text);
      },
    },
  };
  return { deps, calls };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function assertFailure(result, code) {
  assert.notEqual(result, null, '失败结果不能是 null');
  assert.equal(typeof result, 'object');
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], '失败只能有 ok/code 两键');
  assert.equal(result.ok, false);
  assert.equal(result.code, code, `失败码应为 ${code}`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, '失败结果须为普通 JSON 数据');
}

const OK_KEYS = ['draftIndex', 'ok', 'rows'];
const ROW_KEYS = ['cues', 'index'];
const CUE_KEYS = ['index', 'match', 'more', 'points', 'side'];
const POINT_KEYS = ['chapterIndex', 'line', 'offset'];
const SIDES = ['support', 'counter'];
const MATCHES = ['unique', 'multiple', 'missing', 'unavailable', 'stale'];

/** 成功结果严格白名单：只有 ok/draftIndex/rows，行/线索/点不夹带正文、引文或身份。 */
function assertEvidenceShape(result, oldChapterCount) {
  assert.notEqual(result, null, '成功结果不能是 null');
  assert.deepEqual(Object.keys(result).sort(), OK_KEYS, '成功结果只能有 ok/draftIndex/rows');
  assert.equal(result.ok, true);
  assert.equal(result.draftIndex, oldChapterCount, 'draftIndex 必须等于正式章节数');
  assert.equal(Array.isArray(result.rows), true, 'rows 须为数组');
  for (const [rowIndex, row] of result.rows.entries()) {
    assert.deepEqual(Object.keys(row).sort(), ROW_KEYS, 'row 只能有 index/cues');
    assert.equal(row.index, rowIndex, 'row.index 须为 claims 下标并保序');
    assert.equal(Array.isArray(row.cues), true, 'cues 须为数组');
    for (const [cueIndex, entry] of row.cues.entries()) {
      assert.deepEqual(Object.keys(entry).sort(), CUE_KEYS, 'cue 只能有 index/side/match/points/more');
      assert.equal(entry.index, cueIndex, 'cue.index 须为该声称内 cues 下标并保序');
      assert.equal(SIDES.includes(entry.side), true, `side 不合法：${String(entry.side)}`);
      assert.equal(MATCHES.includes(entry.match), true, `match 不合法：${String(entry.match)}`);
      assert.equal(typeof entry.more, 'boolean');
      assert.equal(Array.isArray(entry.points), true);
      for (const point of entry.points) {
        assert.deepEqual(Object.keys(point).sort(), POINT_KEYS, 'point 只能有 chapterIndex/offset/line');
        assert.equal(Number.isSafeInteger(point.chapterIndex) && point.chapterIndex >= 0 && point.chapterIndex <= oldChapterCount, true, 'chapterIndex 须在正式章节与末章本稿范围内');
        assert.equal(Number.isSafeInteger(point.offset) && point.offset >= 0, true, 'offset 须为 0 起整数');
        assert.equal(Number.isSafeInteger(point.line) && point.line >= 1, true, 'line 须为 1 起整数');
      }
      if (entry.match === 'unavailable' || entry.match === 'stale') {
        assert.deepEqual(entry.points, [], 'unavailable/stale 不得给点');
        assert.equal(entry.more, false, 'unavailable/stale 的 more 须为 false');
      }
      if (entry.match === 'missing') assert.deepEqual(entry.points, [], 'missing 不得给点');
      if (entry.match === 'unique') assert.equal(entry.points.length, 1, 'unique 须恰给 1 点');
      if (entry.match === 'multiple') assert.equal(entry.points.length >= 1 && entry.points.length <= 3, true, 'multiple 给 1–3 点');
      if (entry.more) assert.equal(entry.points.length, 3, 'more 为真时须已给满前 3 点');
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, '结果须为普通 JSON 数据');
}

/** 读回与失败结果都不得回显正文、引文、编号、路径或上游动态字段。 */
function assertNoLeak(result, forbidden) {
  const serialized = JSON.stringify(result);
  for (const token of forbidden) {
    assert.equal(serialized.includes(token), false, `结果不应回显 ${JSON.stringify(token)}`);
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
        const bytes = await readFile(join(root, ...childRel.split('/')));
        snapshot[childRel] = createHash('sha256').update(bytes).digest('hex');
      } else {
        snapshot[childRel] = 'other';
      }
    }
  }
  await walk('');
  return snapshot;
}

/* ------------------------------------------------------------------ */
/* E01 编号示例（真实摘要）：同稿命中跨到末章，@draft 不借前章         */
/* ------------------------------------------------------------------ */

test('E01 编号示例（真实摘要）：同稿命中跨到末章、@draft 限定不借前章，rows 与 07 原样一致', async () => {
  // 与并行 08 编号示例同一组自造短串，但 E 使用真正的 SHA-256 摘要。
  const oldText = 'X1\nQ7 S5\nX2';
  const draftText = 'X9\nQ7';
  const oldRevision = sha256Hex(oldText);
  const draftRevision = sha256Hex(draftText);
  const chapters = [chapter('H1', oldText, oldRevision)];
  const claims = [claim('I1', [
    cue('support', 'Q7'),
    cue('counter', 'X1', at('@draft', draftRevision)),
  ])];
  const input = {
    versionId: 'V8',
    expectedVersionId: 'V8',
    chapters,
    continuationId: 'cont-8',
    draftId: 'draft-v1',
    draftVersion: 1,
    draftTextSha256: draftRevision,
    claims,
  };
  const readback = {
    ok: true,
    continuationId: 'cont-8',
    draftId: 'draft-v1',
    version: 1,
    textSha256: draftRevision,
    charCount: 5,
    text: draftText,
  };
  const { deps, calls } = spyDeps(readback);
  const result = await readReviewEvidence(deps, CTX, input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 1);
  assert.deepEqual(result, {
    ok: true,
    draftIndex: 1,
    rows: [{
      index: 0,
      cues: [
        {
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 0, offset: 3, line: 2 },
            { chapterIndex: 1, offset: 3, line: 2 },
          ],
          more: false,
        },
        { index: 1, side: 'counter', match: 'missing', points: [], more: false },
      ],
    }],
  });
  // 第二条线索限定 @draft 找 X1：草稿里没有 X1，报 missing；前章 H1 的 X1 不被借用。
  assert.equal(input.chapters[0].text.includes('X1'), true, 'H1 确实含 X1，但 @draft 限定只查草稿');
  // 只调用一次正式读口，只传目录/任务/稿号，不传版本、哈希、正文或读回结果；ctx 原样传入。
  assert.equal(calls.readDraft, 1);
  assert.equal(calls.ctxs[0], CTX);
  assert.deepEqual(calls.readArgs[0], { continuationId: 'cont-8', draftId: 'draft-v1', projectDir: '.' });
  assert.deepEqual(Object.keys(calls.readArgs[0]).sort(), ['continuationId', 'draftId', 'projectDir']);
  // 真实哈希分别重核冻结稿与旧章：只对这两段 LF 文本各算一次，不拼接、不读正文参数。
  assert.equal(calls.hashes.length, 2);
  assert.deepEqual(calls.hashes.slice().sort(), [draftText, oldText].sort());
  // rows 必须就是 07 在同一“正式章节 + @draft 末章”切片上的原样成功结果。
  const direct = locateClaimPassages({
    versionId: 'V8',
    expectedVersionId: 'V8',
    chapters: [...chapters, { chapterId: '@draft', revisionId: draftRevision, text: draftText }],
    claims,
  });
  assert.equal(direct.ok, true);
  assert.deepEqual(result.rows, direct.rows);
  // 结果严格白名单：不回显引文、正文、编号、任务/稿号或保留章号。
  assertNoLeak(result, ['X1', 'X2', 'X9', 'Q7', 'S5', 'H1', 'I1', 'cont-8', 'draft-v1', '@draft', 'V8']);
});

/* ------------------------------------------------------------------ */
/* E02 真实临时项目：真实 WritingService 同稿回读，文件哈希不变        */
/* ------------------------------------------------------------------ */

test('E02 真实临时项目：真实 WritingService 同稿回读，读回前后文件清单与哈希不变', async t => {
  const fixture = await createFixture({
    title: '同稿回读·合成测试',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-起点.md': '渡口起了风。\nP01把伞收好。',
        '第002章-旧事.md': '旧事一桩：Q7还在桌上。\nP02合上门。',
      },
    }],
  });
  t.after(() => fixture.cleanup());

  assert.equal(fixture.service instanceof WritingService, true, '必须使用真实 WritingService');
  assert.equal(typeof fixture.backend.hasher.sha256, 'function', '必须使用真实 HasherPort');

  const begun = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draftText = '新稿开头。\nP01说：“Q7还在。”\nP02没有回答。';
  const frozen = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begun.continuationId, text: draftText });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));

  // 用项目索引里的真实章节切片（原文件名、原修订号），而不是自造前章。
  const index = JSON.parse(await fixture.readText('.writing/project.json'));
  assert.equal(index.chapters.length, 2);
  const oldChapters = [];
  for (const entry of index.chapters) {
    const raw = await fixture.readText(entry.file);
    oldChapters.push({ chapterId: entry.id, revisionId: entry.revisionId, text: lf(raw) });
  }
  assert.equal(oldChapters[1].text, '旧事一桩：Q7还在桌上。\nP02合上门。');

  const input = {
    versionId: 'review-session-1',
    expectedVersionId: 'review-session-1',
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    draftVersion: frozen.version,
    draftTextSha256: frozen.textSha256,
    chapters: oldChapters,
    claims: [
      claim('C1', [cue('support', 'Q7还在')]),
      claim('C2', [cue('counter', 'P02合上门', at(oldChapters[1].chapterId, oldChapters[1].revisionId))]),
      claim('C3', [cue('counter', '新稿开头', at('@draft', frozen.textSha256))]),
      claim('C4', [cue('support', '不存在的句子')]),
    ],
  };

  const snapshotBefore = await snapshotTree(fixture.root);
  assert.equal(Object.hasOwn(snapshotBefore, '.writing/project.json'), true, '读回前应能见到正式索引');
  assert.equal(Object.hasOwn(snapshotBefore, `.writing/work/${begun.continuationId}.json`), true, '读回前应能见到工作记录');
  assert.equal(Object.keys(snapshotBefore).length >= 4, true, '索引、工作记录与两章原稿都应在快照内');

  const result = await readReviewEvidence(
    { service: fixture.service, hasher: fixture.backend.hasher },
    fixture.ctx,
    input,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 2);
  assert.deepEqual(result, {
    ok: true,
    draftIndex: 2,
    rows: [
      {
        index: 0,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 1, offset: 5, line: 1 },
            { chapterIndex: 2, offset: 12, line: 2 },
          ],
          more: false,
        }],
      },
      {
        index: 1,
        cues: [{
          index: 0,
          side: 'counter',
          match: 'unique',
          points: [{ chapterIndex: 1, offset: 13, line: 2 }],
          more: false,
        }],
      },
      {
        index: 2,
        cues: [{
          index: 0,
          side: 'counter',
          match: 'unique',
          points: [{ chapterIndex: 2, offset: 0, line: 1 }],
          more: false,
        }],
      },
      { index: 3, cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }] },
    ],
  });
  assertNoLeak(result, [draftText, 'Q7还在', '新稿开头', 'P02合上门', begun.continuationId, frozen.draftId, '@draft', '旧事']);
  // 读回前后文件清单与每个文件的摘要都不变：没有改稿、没有写工作记录、没有生成正式章。
  const snapshotAfter = await snapshotTree(fixture.root);
  assert.deepEqual(snapshotAfter, snapshotBefore, '同稿回读前后文件清单与哈希必须完全一致');
});

/* ------------------------------------------------------------------ */
/* E03 真实服务：同号异任务、旧稿精确读取、失败与错版映射              */
/* ------------------------------------------------------------------ */

test('E03 真实服务：同号异任务不串稿、旧稿按 draftId 精确读回、失败与错版映射', async t => {
  const fixture = await createFixture({
    title: '同号异任务·合成测试',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-起点.md': '起点。\n无此句。' } }],
  });
  t.after(() => fixture.cleanup());

  const old = (() => {
    const id = 'ch-main-001';
    const text = '起点。\n无此句。';
    return { chapterId: id, revisionId: sha256Hex(text), text };
  })();

  // 任务甲：冻结两版；任务乙：同稿号 draft-v1 但内容不同。两个任务都处于同一支线。
  const begunA = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begunA.ok, true, JSON.stringify(begunA));
  const aDraftText1 = '任务甲稿。\nQ7甲。';
  const aFrozen1 = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begunA.continuationId, text: aDraftText1 });
  assert.equal(aFrozen1.ok, true, JSON.stringify(aFrozen1));
  assert.equal(aFrozen1.draftId, 'draft-v1');
  const aDraftText2 = '任务甲第二稿。\nQ7甲二。';
  const aFrozen2 = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begunA.continuationId, text: aDraftText2 });
  assert.equal(aFrozen2.ok, true, JSON.stringify(aFrozen2));
  assert.equal(aFrozen2.draftId, 'draft-v2');

  const begunB = await fixture.service.begin(fixture.ctx, {});
  assert.equal(begunB.ok, true, JSON.stringify(begunB));
  assert.notEqual(begunB.continuationId, begunA.continuationId);
  const bDraftText1 = '任务乙稿。\nQ7乙。';
  const bFrozen1 = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begunB.continuationId, text: bDraftText1 });
  assert.equal(bFrozen1.ok, true, JSON.stringify(bFrozen1));
  assert.equal(bFrozen1.draftId, 'draft-v1', '两个任务都有同号 draft-v1');

  const deps = { service: fixture.service, hasher: fixture.backend.hasher };
  const readFor = (continuationId, draftId, draftVersion, draftTextSha256, claims) => readReviewEvidence(deps, fixture.ctx, {
    versionId: 'review-1',
    expectedVersionId: 'review-1',
    continuationId,
    draftId,
    draftVersion,
    draftTextSha256,
    chapters: [old],
    claims,
  });

  // 1) 任务甲读旧版 draft-v1（当前最新已是 v2）：必须按 draftId 精确拿 v1 正文，不取最新。
  const aOld = await readFor(begunA.continuationId, 'draft-v1', 1, aFrozen1.textSha256, [
    claim('C1', [cue('support', 'Q7甲')]),
    claim('C2', [cue('counter', 'Q7甲二')]),
  ]);
  assert.equal(aOld.ok, true, JSON.stringify(aOld));
  assertEvidenceShape(aOld, 1);
  assert.deepEqual(aOld, {
    ok: true,
    draftIndex: 1,
    rows: [
      {
        index: 0,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 1, offset: 6, line: 2 }], more: false }],
      },
      { index: 1, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
    ],
  });
  assert.equal(aOld.draftIndex, 1);
  assertNoLeak(aOld, ['Q7甲', 'Q7甲二', '任务甲', '任务乙', 'Q7乙', begunA.continuationId, begunB.continuationId]);

  // 2) 任务甲传任务乙同号 draft-v1 的摘要：读回是甲的正文与摘要，与期望不符，整份 stale，不串用乙稿。
  const crossTask = await readFor(begunA.continuationId, 'draft-v1', 1, bFrozen1.textSha256, [
    claim('C1', [cue('support', 'Q7乙')]),
  ]);
  assertFailure(crossTask, 'stale');
  assertNoLeak(crossTask, ['任务甲', '任务乙', 'Q7甲', 'Q7乙', begunA.continuationId, begunB.continuationId]);

  // 3) 任务乙读自己的 draft-v1：拿到乙稿正文，且甲稿的同号内容不出现。
  const bOld = await readFor(begunB.continuationId, 'draft-v1', 1, bFrozen1.textSha256, [
    claim('C1', [cue('support', 'Q7乙')]),
    claim('C2', [cue('counter', 'Q7甲')]),
  ]);
  assert.equal(bOld.ok, true, JSON.stringify(bOld));
  assertEvidenceShape(bOld, 1);
  assert.deepEqual(bOld, {
    ok: true,
    draftIndex: 1,
    rows: [
      {
        index: 0,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 1, offset: 6, line: 2 }], more: false }],
      },
      { index: 1, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
    ],
  });

  // 4) 任务甲读自己的最新 draft-v2：仍按给定 id/版次/摘要精确核对。
  const aNew = await readFor(begunA.continuationId, 'draft-v2', 2, aFrozen2.textSha256, [
    claim('C1', [cue('support', 'Q7甲二')]),
  ]);
  assert.equal(aNew.ok, true, JSON.stringify(aNew));
  assert.deepEqual(aNew.rows, [{
    index: 0,
    cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 1, offset: 8, line: 2 }], more: false }],
  }]);

  // 5) 原 readDraft 的 draft_not_found 映射为 read，不带上游消息、正文或路径。
  const missing = await readFor(begunA.continuationId, 'draft-v404', 1, aFrozen1.textSha256, []);
  assertFailure(missing, 'read');
  assertNoLeak(missing, ['draft-v404', '草稿', '没有', begunA.continuationId]);

  // 6) 读回 v1 但期望版次写 2：读回 ok，版次不符统一 stale。
  const wrongVersion = await readFor(begunA.continuationId, 'draft-v1', 2, aFrozen1.textSha256, []);
  assertFailure(wrongVersion, 'stale');
  assertNoLeak(wrongVersion, ['任务甲', 'Q7甲', begunA.continuationId]);
});

/* ------------------------------------------------------------------ */
/* E04 读回 ok 但身份/版次/摘要字段/字数不符：整份 stale 且不哈希      */
/* ------------------------------------------------------------------ */

test('E04 读回 ok 但身份/版次/摘要字段/字数不符：统一 stale、不调用哈希、不回显读回内容', async () => {
  const input = baseInput();
  const good = baseReadback();
  const withoutText = { ...good };
  delete withoutText.text;
  const variants = [
    ['continuationId 不同', { ...good, continuationId: 'cont-other' }],
    ['draftId 不同', { ...good, draftId: 'draft-other' }],
    ['version 不同', { ...good, version: 2 }],
    ['version 为字符串', { ...good, version: '1' }],
    ['textSha256 不同', { ...good, textSha256: sha256Hex('另一稿。') }],
    ['textSha256 非字符串', { ...good, textSha256: 123 }],
    ['charCount 多 1', { ...good, charCount: good.text.length + 1 }],
    ['charCount 少 1', { ...good, charCount: good.text.length - 1 }],
    ['charCount 为字符串', { ...good, charCount: String(good.text.length) }],
    ['text 非字符串', { ...good, text: 123 }],
    ['text 缺失', withoutText],
    ['text 为 null', { ...good, text: null }],
    ['ok 为 true 但缺全部字段', { ok: true }],
  ];
  for (const [label, readback] of variants) {
    const { deps, calls } = spyDeps(readback);
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'stale');
    assert.equal(calls.readDraft, 1, `${label}：应只调用一次 readDraft`);
    assert.equal(calls.hashes.length, 0, `${label}：字段不符时不得再计算哈希`);
    // 即使读回正文含期望引文，也不能把错身份/错版次“倒置”成成功；失败不回显正文或身份。
    assertNoLeak(result, ['本稿Q7', 'Q7', 'draft-other', 'cont-other', 'draft-v1', 'cont-1']);
  }
});

/* ------------------------------------------------------------------ */
/* E05 内容换字旧哈希与旧章哈希不符：真实 hasher 重核                  */
/* ------------------------------------------------------------------ */

test('E05 内容换字旧哈希与旧章哈希不符：真实 hasher 重核；旧章 CRLF 按 LF 重算', async () => {
  // A) 读回正文换了一个字，但回包头里仍报旧摘要、字数也按新正文对得上：实际摘要 ≠ 期望，整份 stale。
  const originalText = '原稿Q7。\n第二行。';
  const changedText = '原稿Q7！\n第二行。';
  assert.equal(changedText.length, originalText.length, '换字后 JS 字数相同，仅摘要不同');
  assert.notEqual(sha256Hex(changedText), sha256Hex(originalText));
  const inputA = {
    ...baseInput(),
    draftTextSha256: sha256Hex(originalText),
    chapters: [],
    claims: [claim('C1', [cue('support', 'Q7')])],
  };
  const readbackA = {
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: sha256Hex(originalText),
    charCount: changedText.length,
    text: changedText,
  };
  const spiedA = spyDeps(readbackA);
  const resultA = await readReviewEvidence(spiedA.deps, CTX, inputA);
  assertFailure(resultA, 'stale');
  assert.equal(spiedA.calls.readDraft, 1);
  assert.deepEqual(spiedA.calls.hashes, [changedText], '必须用真实 hasher 对读到的 LF 正文重算');
  assertNoLeak(resultA, ['原稿', '第二行', 'Q7', changedText]);

  // B) 冻结稿摘要正确，但旧章内容被换字而修订号仍是旧值：旧章摘要不符，整份 stale，不给任何 rows。
  const goodDraft = '新稿Q7。';
  const inputB = {
    ...baseInput(),
    draftTextSha256: sha256Hex(goodDraft),
    chapters: [chapter('H1', '旧章改字Q7。', sha256Hex('旧章原文Q7。'))],
    claims: [claim('C1', [cue('support', 'Q7')])],
  };
  const spiedB = spyDeps({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: sha256Hex(goodDraft),
    charCount: goodDraft.length,
    text: goodDraft,
  });
  const resultB = await readReviewEvidence(spiedB.deps, CTX, inputB);
  assertFailure(resultB, 'stale');
  assert.equal(spiedB.calls.readDraft, 1);
  assert.equal(spiedB.calls.hashes.length, 2, '冻结稿与旧章各重算一次后判整份 stale');
  assert.deepEqual(spiedB.calls.hashes, [goodDraft, '旧章改字Q7。']);
  assertNoLeak(resultB, ['新稿Q7', '旧章', 'Q7']);

  // C) 旧章正文含 CRLF/CR 时按 LF 规范后重算与定位：接受，且哈希只算 LF 文本、位置按 LF 全文计。
  const rawOld = '旧章第一行。\r\n第二行。\r第三行。';
  const lfOld = '旧章第一行。\n第二行。\n第三行。';
  const draftC = '本稿Z9。';
  const inputC = {
    ...baseInput(),
    draftTextSha256: sha256Hex(draftC),
    chapters: [chapter('H1', rawOld, sha256Hex(lfOld))],
    claims: [claim('C1', [cue('support', '第二行。\n第三行。')])],
  };
  const spiedC = spyDeps({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: sha256Hex(draftC),
    charCount: draftC.length,
    text: draftC,
  });
  const prior = JSON.stringify(inputC);
  const resultC = await readReviewEvidence(spiedC.deps, CTX, inputC);
  assert.equal(resultC.ok, true, JSON.stringify(resultC));
  assertEvidenceShape(resultC, 1);
  assert.deepEqual(resultC, {
    ok: true,
    draftIndex: 1,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'unique',
        points: [{ chapterIndex: 0, offset: 7, line: 2 }],
        more: false,
      }],
    }],
  });
  assert.deepEqual(spiedC.calls.hashes, [draftC, lfOld], '旧章必须按 LF 规范后重算，不按原始 CRLF 计');
  assert.equal(spiedC.calls.hashes.some(text => text.includes('\r')), false);
  assert.equal(JSON.stringify(inputC), prior, '不得修改传入的旧章 CRLF 原值');
});

/* ------------------------------------------------------------------ */
/* E06 冻结稿未规范 CR 与空/纯空白：整份 stale，且不哈希               */
/* ------------------------------------------------------------------ */

test('E06 冻结稿未规范 CR 与空/纯空白：整份 stale、不调用哈希、不回显正文', async () => {
  const lfText = '第一行。\n第二行。';
  const cases = [
    {
      label: 'CRLF 未规范',
      expectedSha: sha256Hex(lfText),
      text: '第一行。\r\n第二行。',
    },
    {
      label: '单独 CR 未规范',
      expectedSha: sha256Hex(lfText),
      text: '第一行。\r第二行。',
    },
    {
      label: '空稿',
      expectedSha: sha256Hex(''),
      text: '',
    },
    {
      label: '纯空白稿',
      expectedSha: sha256Hex('  \n\t'),
      text: '  \n\t',
    },
  ];
  for (const { label, expectedSha, text } of cases) {
    const input = {
      ...baseInput(),
      draftTextSha256: expectedSha,
      chapters: [],
      claims: [claim('C1', [cue('support', '第一行')])],
    };
    const readback = {
      ok: true,
      continuationId: CONT,
      draftId: DRAFT_ID,
      version: 1,
      textSha256: expectedSha,
      // 回包头与字数都按返回正文自洽，身份/版次也正确；仅冻结稿本身不是 normalizeDraftText 产物。
      charCount: text.length,
      text,
    };
    const { deps, calls } = spyDeps(readback);
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'stale');
    assert.equal(calls.readDraft, 1, `${label}：仍只读回一次`);
    assert.equal(calls.hashes.length, 0, `${label}：未规范/空稿在哈希前就应拒绝`);
    assertNoLeak(result, ['第一行', '第二行', 'Q7']);
  }
});

/* ------------------------------------------------------------------ */
/* E07 旧修订与 basisAt 过期只影响该条，整份仍 ok                      */
/* ------------------------------------------------------------------ */

test('E07 旧修订与 basisAt 过期只影响该条：缺失/异版/不借用，整份读回仍 ok', async () => {
  const h1Text = 'P01说：“Q1。”';
  const h2Text = 'Q1。';
  const draftText = 'Q1\nR1\n尾。';
  const rev1 = sha256Hex(h1Text);
  const rev2 = sha256Hex(h2Text);
  const draftHash = sha256Hex(draftText);
  const oldRev1 = sha256Hex('更早版本一。');
  const oldRev2 = sha256Hex('更早版本二。');
  assert.notEqual(oldRev1, rev1);
  assert.notEqual(oldRev2, rev2);
  assert.notEqual(draftHash, rev2);

  // A) 旧章自身修订号与正文不符：整份 stale，而不是把该章标成“待核”后继续。
  const badChapterInput = {
    ...baseInput(),
    draftTextSha256: draftHash,
    chapters: [chapter('H1', h1Text, oldRev1)],
    claims: [claim('C1', [cue('support', 'Q1')])],
  };
  const spiedBad = spyDeps({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: draftHash,
    charCount: draftText.length,
    text: draftText,
  });
  const badChapterResult = await readReviewEvidence(spiedBad.deps, CTX, badChapterInput);
  assertFailure(badChapterResult, 'stale');
  assert.deepEqual(spiedBad.calls.hashes, [draftText, h1Text], '先核冻结稿再核旧章，旧章不符即整份 stale');

  // B) 各章与冻结稿重核通过；线索层 basisAt 缺失章/异修订只让该条 stale 或 unavailable，整份仍 ok。
  const input = {
    versionId: 'review-2',
    expectedVersionId: 'review-2',
    continuationId: CONT,
    draftId: DRAFT_ID,
    draftVersion: 1,
    draftTextSha256: draftHash,
    chapters: [chapter('H1', h1Text, rev1), chapter('H2', h2Text, rev2)],
    claims: [
      claim('C1', [cue('support', 'Q1', at('H1', rev1))]),
      claim('C2', [cue('counter', 'Q1', at('H1', oldRev1))]),
      claim('C3', [cue('support', 'Q1', at('H2', oldRev2))]),
      claim('C4', [cue('counter', 'Q1', at('H9', rev1))]),
      claim('C5', [cue('support', 'Q1', at('@draft', draftHash))]),
      claim('C6', [cue('counter', 'Q1', at('@draft', oldRev1))]),
      claim('C7', [cue('support', 'Q1', at('H2', draftHash))]),
    ],
  };
  const spied = spyDeps({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: draftHash,
    charCount: draftText.length,
    text: draftText,
  });
  const result = await readReviewEvidence(spied.deps, CTX, input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 2);
  assert.deepEqual(result, {
    ok: true,
    draftIndex: 2,
    rows: [
      {
        index: 0,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 6, line: 1 }], more: false }],
      },
      { index: 1, cues: [{ index: 0, side: 'counter', match: 'stale', points: [], more: false }] },
      { index: 2, cues: [{ index: 0, side: 'support', match: 'stale', points: [], more: false }] },
      { index: 3, cues: [{ index: 0, side: 'counter', match: 'unavailable', points: [], more: false }] },
      {
        index: 4,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 2, offset: 0, line: 1 }], more: false }],
      },
      { index: 5, cues: [{ index: 0, side: 'counter', match: 'stale', points: [], more: false }] },
      { index: 6, cues: [{ index: 0, side: 'support', match: 'stale', points: [], more: false }] },
    ],
  });
  assert.deepEqual(spied.calls.hashes, [draftText, h1Text, h2Text], '冻结稿与两章旧章都真实重算');
  // 整份读回成功不因个别 basisAt 过期而失败；结果不泄露旧修订号/章节号/正文。
  assertNoLeak(result, ['H1', 'H2', 'H9', '@draft', 'Q1', 'P01', rev1, rev2, oldRev1, oldRev2, draftHash]);
});

/* ------------------------------------------------------------------ */
/* E08 前章与草稿同句、两侧反证、限定 @draft 不借前章                  */
/* ------------------------------------------------------------------ */

test('E08 前章与草稿同句、两侧反证、限定 @draft 不借用前章', async () => {
  const h1Text = 'P01说：“Q7。”\nP02收起T1。';
  const h2Text = 'Q7在远处。\nR1也在。';
  const draftText = 'Q7。\nP03说：“R1。”';
  const rev1 = sha256Hex(h1Text);
  const rev2 = sha256Hex(h2Text);
  const draftHash = sha256Hex(draftText);
  const input = {
    ...baseInput(),
    draftTextSha256: draftHash,
    chapters: [chapter('H1', h1Text, rev1), chapter('H2', h2Text, rev2)],
    claims: [
      claim('C1', [cue('support', 'Q7'), cue('counter', 'R1')]),
      claim('C2', [cue('counter', 'T1', at('H1', rev1)), cue('support', 'T1', at('H1', rev1))]),
      claim('C3', [cue('support', 'Q7', at('@draft', draftHash))]),
      claim('C4', [cue('counter', 'Q7', at('H2', rev2))]),
    ],
  };
  const { deps, calls } = spyDeps({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: draftHash,
    charCount: draftText.length,
    text: draftText,
  });
  const result = await readReviewEvidence(deps, CTX, input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 2);
  assert.deepEqual(result, {
    ok: true,
    draftIndex: 2,
    rows: [
      {
        index: 0,
        cues: [
          {
            index: 0,
            side: 'support',
            match: 'multiple',
            points: [
              { chapterIndex: 0, offset: 6, line: 1 },
              { chapterIndex: 1, offset: 0, line: 1 },
              { chapterIndex: 2, offset: 0, line: 1 },
            ],
            more: false,
          },
          {
            index: 1,
            side: 'counter',
            match: 'multiple',
            points: [
              { chapterIndex: 1, offset: 7, line: 2 },
              { chapterIndex: 2, offset: 10, line: 2 },
            ],
            more: false,
          },
        ],
      },
      {
        index: 1,
        cues: [
          { index: 0, side: 'counter', match: 'unique', points: [{ chapterIndex: 0, offset: 16, line: 2 }], more: false },
          { index: 1, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 16, line: 2 }], more: false },
        ],
      },
      {
        index: 2,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 2, offset: 0, line: 1 }], more: false }],
      },
      {
        index: 3,
        cues: [{ index: 0, side: 'counter', match: 'unique', points: [{ chapterIndex: 1, offset: 0, line: 1 }], more: false }],
      },
    ],
  });
  // 同一处命中同时被支持与反向引用：两侧各自独立、不合并、不比较条数、不裁真假。
  assert.notEqual(result.rows[1].cues[0].points, result.rows[1].cues[1].points);
  for (const row of result.rows) {
    for (const key of ['verdict', 'truth', 'score', 'claimId', 'quote', 'note', 'status']) {
      assert.equal(key in row, false, `row 不应含 ${key}`);
    }
  }
  assert.deepEqual(calls.hashes, [draftText, h1Text, h2Text]);
  assertNoLeak(result, ['Q7', 'R1', 'T1', 'P01', 'P02', 'P03', 'H1', 'H2', '@draft', rev1, rev2, draftHash]);
});

/* ------------------------------------------------------------------ */
/* E09 跨章不拼、草稿作末章索引与更多点                               */
/* ------------------------------------------------------------------ */

test('E09 跨章不拼、草稿作末章索引与更多点、@draft 限定定位', async () => {
  const h1Text = 'Q。Q。前甲';
  const h2Text = '乙后丙';
  const draftText = '丁末尾。Q。Q。';
  const rev1 = sha256Hex(h1Text);
  const rev2 = sha256Hex(h2Text);
  const draftHash = sha256Hex(draftText);
  assert.equal((h1Text + h2Text).includes('甲乙'), true, '若把旧章拼接，甲乙本可命中');
  assert.equal((h2Text + draftText).includes('丙丁'), true, '若把旧章与本稿拼接，丙丁本可命中');
  const input = {
    ...baseInput(),
    draftTextSha256: draftHash,
    chapters: [chapter('H1', h1Text, rev1), chapter('H2', h2Text, rev2)],
    claims: [
      claim('C1', [cue('support', '甲乙')]),
      claim('C2', [cue('counter', '丙丁')]),
      claim('C3', [cue('support', 'Q')]),
      claim('C4', [cue('support', '丁末尾', at('@draft', draftHash))]),
      claim('C5', [cue('support', '前甲', at('H1', rev1))]),
    ],
  };
  const { deps, calls } = spyDeps({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: draftHash,
    charCount: draftText.length,
    text: draftText,
  });
  const result = await readReviewEvidence(deps, CTX, input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 2);
  assert.deepEqual(result, {
    ok: true,
    draftIndex: 2,
    rows: [
      { index: 0, cues: [{ index: 0, side: 'support', match: 'missing', points: [], more: false }] },
      { index: 1, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
      {
        index: 2,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 0, offset: 0, line: 1 },
            { chapterIndex: 0, offset: 2, line: 1 },
            { chapterIndex: 2, offset: 4, line: 1 },
          ],
          more: true,
        }],
      },
      {
        index: 3,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 2, offset: 0, line: 1 }], more: false }],
      },
      {
        index: 4,
        cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 4, line: 1 }], more: false }],
      },
    ],
  });
  // 跨章不拼：H1→H2 的“甲乙”、H2→本稿的“丙丁”都不得命中；本稿只作为末章下标 2 参与合并与 more。
  assert.equal(result.rows[2].cues[0].points.length, 3);
  assert.equal(result.rows[2].cues[0].more, true);
  assert.equal(result.rows[2].cues[0].points.some(point => point.chapterIndex === 1), false, 'H2 无 Q，跨章拼接不产生点');
  assert.deepEqual(calls.hashes, [draftText, h1Text, h2Text]);
  assertNoLeak(result, ['甲乙', '丙丁', '丁末尾', '前甲', 'Q', 'H1', 'H2', '@draft', draftHash]);
});

/* ------------------------------------------------------------------ */
/* E10 异步等待时输入变化：读回等待与哈希等待都按校验时副本处理        */
/* ------------------------------------------------------------------ */

test('E10 异步等待时输入变化：读回等待与哈希等待都按校验时副本处理', async () => {
  // 阶段 A：readDraft 尚未返回时改写全部输入字段，结果仍按调用时校验的副本。
  const oldText = '旧章Q7。';
  const draftText = '草稿Q7。';
  const draftHash = sha256Hex(draftText);
  const inputA = {
    versionId: VERSION,
    expectedVersionId: VERSION,
    continuationId: CONT,
    draftId: DRAFT_ID,
    draftVersion: 1,
    draftTextSha256: draftHash,
    projectDir: 'book',
    chapters: [chapter('H1', oldText)],
    claims: [claim('C1', [cue('support', 'Q7')]), claim('C2', [cue('counter', 'Q9')])],
  };
  const readCalls = [];
  let releaseRead;
  const hasherCallsA = [];
  const depsA = {
    service: {
      readDraft(_ctx, callInput) {
        readCalls.push(callInput);
        return new Promise(resolve => { releaseRead = resolve; });
      },
    },
    hasher: {
      async sha256(text) {
        hasherCallsA.push(text);
        return sha256Hex(text);
      },
    },
  };
  const pendingA = readReviewEvidence(depsA, CTX, inputA);
  assert.equal(readCalls.length, 1, 'readDraft 必须在首个 await 前同步发起一次');
  assert.deepEqual(readCalls[0], { continuationId: CONT, draftId: DRAFT_ID, projectDir: 'book' });
  // 等待期间改写输入（含版本键、稿号、版次、摘要、目录、章节、线索）。
  inputA.versionId = 'MUTATED';
  inputA.expectedVersionId = 'MUTATED';
  inputA.continuationId = 'cont-mutated';
  inputA.draftId = 'draft-mutated';
  inputA.draftVersion = 99;
  inputA.draftTextSha256 = sha256Hex('MUTATED');
  inputA.projectDir = 'mutated/book';
  inputA.chapters[0].text = 'MUTATED';
  inputA.chapters[0].revisionId = sha256Hex('MUTATED');
  inputA.chapters.push(chapter('H9', 'Q7'));
  inputA.claims[0].cues[0].quote = 'MUTATED';
  inputA.claims[0].cues.push(cue('counter', 'MUTATED'));
  inputA.claims.push(claim('C9', [cue('support', 'Q7')]));
  releaseRead({
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: draftHash,
    charCount: draftText.length,
    text: draftText,
  });
  const resultA = await pendingA;
  assert.equal(resultA.ok, true, JSON.stringify(resultA));
  assertEvidenceShape(resultA, 1);
  assert.deepEqual(resultA, {
    ok: true,
    draftIndex: 1,
    rows: [
      {
        index: 0,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 0, offset: 2, line: 1 },
            { chapterIndex: 1, offset: 2, line: 1 },
          ],
          more: false,
        }],
      },
      { index: 1, cues: [{ index: 0, side: 'counter', match: 'missing', points: [], more: false }] },
    ],
  });
  assert.deepEqual(readCalls[0], { continuationId: CONT, draftId: DRAFT_ID, projectDir: 'book' }, '调用参数在等待后不被入参变化污染');
  assert.deepEqual(hasherCallsA, [draftText, oldText]);

  // 阶段 B：readDraft 已返回、哈希端口尚未返回时改写输入，仍按调用时副本重核与定位。
  const draftTextB = '草稿B-Q7。';
  const oldTextB = '旧章B-Q7。';
  const draftHashB = sha256Hex(draftTextB);
  const inputB = {
    versionId: VERSION,
    expectedVersionId: VERSION,
    continuationId: CONT,
    draftId: DRAFT_ID,
    draftVersion: 1,
    draftTextSha256: draftHashB,
    chapters: [chapter('H1', oldTextB)],
    claims: [claim('C1', [cue('support', 'Q7')])],
  };
  let releaseHash;
  const hashGate = new Promise(resolve => { releaseHash = resolve; });
  const hasherCallsB = [];
  const depsB = {
    service: {
      async readDraft() {
        return {
          ok: true,
          continuationId: CONT,
          draftId: DRAFT_ID,
          version: 1,
          textSha256: draftHashB,
          charCount: draftTextB.length,
          text: draftTextB,
        };
      },
    },
    hasher: {
      async sha256(text) {
        hasherCallsB.push(text);
        if (hasherCallsB.length === 1) await hashGate;
        return sha256Hex(text);
      },
    },
  };
  const pendingB = readReviewEvidence(depsB, CTX, inputB);
  // 等哈希端口收到第一次（冻结稿）调用，再改写入参并放行。
  for (let turn = 0; hasherCallsB.length === 0 && turn < 100; turn += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(hasherCallsB, [draftTextB], '冻结稿先进入真实哈希重算');
  inputB.chapters[0].text = 'MUTATED-B';
  inputB.chapters[0].revisionId = sha256Hex('MUTATED-B');
  inputB.claims[0].cues[0].quote = 'MUTATED-B';
  inputB.draftTextSha256 = sha256Hex('MUTATED-B');
  inputB.versionId = 'MUTATED-B';
  inputB.expectedVersionId = 'MUTATED-B';
  releaseHash();
  const resultB = await pendingB;
  assert.equal(resultB.ok, true, JSON.stringify(resultB));
  assertEvidenceShape(resultB, 1);
  assert.deepEqual(resultB, {
    ok: true,
    draftIndex: 1,
    rows: [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 4, line: 1 },
          { chapterIndex: 1, offset: 4, line: 1 },
        ],
        more: false,
      }],
    }],
  });
  assert.deepEqual(hasherCallsB, [draftTextB, oldTextB], '旧章也只用校验时副本重算');
});

/* ------------------------------------------------------------------ */
/* E11 失败不泄漏：服务失败/异常、哈希异常统一 read；错误摘要 stale    */
/* ------------------------------------------------------------------ */

test('E11 失败不泄漏：服务失败/异常、哈希端口异常统一 read；合法但错误的摘要 stale', async () => {
  const input = baseInput();
  const readback = baseReadback();
  const secrets = ['SECRET-READ-MESSAGE', 'SECRET-READ-BODY', 'SECRET-THROW', 'SECRET-REJECT', 'SECRET-GETTER', 'SECRET-HASH', 'SECRET-DEPS', 'SECRET-METHOD', 'C:/SECRET/PATH'];

  async function expectCode(deps, code, label) {
    let result;
    await assert.doesNotReject(async () => { result = await readReviewEvidence(deps, CTX, input); }, `${label} 不得抛异常`);
    assert.equal(result === null || typeof result !== 'object' ? undefined : result.code, code, `${label}：失败码`);
    assertFailure(result, code);
    assertNoLeak(result, secrets);
  }

  // 1) 服务返回失败（带消息/路径/正文）：统一 read，只回 ok/code。
  {
    const { deps } = spyDeps();
    deps.service = {
      async readDraft() {
        return { ok: false, code: 'draft_not_found', message: 'SECRET-READ-MESSAGE C:/SECRET/PATH', text: 'SECRET-READ-BODY', draftId: DRAFT_ID };
      },
    };
    await expectCode(deps, 'read', '服务失败');
  }
  // 2) 服务同步抛错 / 异步拒绝 / 返回非成功形状。
  await expectCode({ service: { readDraft() { throw new Error('SECRET-THROW C:/SECRET/PATH'); } }, hasher: { sha256: async () => sha256Hex('') } }, 'read', '同步抛错');
  await expectCode({ service: { readDraft() { return Promise.reject(new Error('SECRET-REJECT')); } }, hasher: { sha256: async () => sha256Hex('') } }, 'read', '异步拒绝');
  for (const [label, value] of [
    ['null', null],
    ['字符串', 'ok'],
    ['数字', 42],
    ['数组', []],
    ['布尔', true],
    ['ok 为字符串', { ...readback, ok: 'true' }],
    ['ok:false', { ok: false, text: 'SECRET-READ-BODY' }],
    ['无 ok 键', { ...readback, ok: undefined }],
    ['日期对象', new Date(0)],
    ['Map', new Map()],
  ]) {
    await expectCode({ service: { async readDraft() { return value; } }, hasher: { sha256: async () => sha256Hex('') } }, 'read', `服务返回 ${label}`);
  }
  // 3) 读回结果对象的 ok getter 抛错：算读口异常，不越界、不回显。
  {
    const bad = {};
    Object.defineProperty(bad, 'ok', { enumerable: true, get() { throw new Error('SECRET-GETTER'); } });
    await expectCode({ service: { async readDraft() { return bad; } }, hasher: { sha256: async () => sha256Hex('') } }, 'read', 'ok getter 抛错');
  }
  // 4) 哈希端口异常：抛错/拒绝/返回不合 sha256 形状的值，统一 read。
  for (const [label, hasher] of [
    ['同步抛错', { sha256() { throw new Error('SECRET-HASH-THROW'); } }],
    ['异步拒绝', { sha256() { return Promise.reject(new Error('SECRET-HASH-REJECT')); } }],
    ['返回非字符串', { async sha256() { return 123; } }],
    ['返回 undefined', { async sha256() { return undefined; } }],
    ['返回空串', { async sha256() { return ''; } }],
    ['返回无前缀', { async sha256() { return 'a'.repeat(64); } }],
    ['返回大写十六进制', { async sha256() { return `sha256:${'A'.repeat(64)}`; } }],
    ['返回 63 位', { async sha256() { return `sha256:${'a'.repeat(63)}`; } }],
    ['返回非十六进制', { async sha256() { return `sha256:${'g'.repeat(64)}`; } }],
  ]) {
    await expectCode({ service: { async readDraft() { return readback; } }, hasher }, 'read', `哈希端口${label}`);
  }
  // 5) 哈希端口只在旧章阶段抛错：同样 read。
  {
    let calls = 0;
    const hasher = {
      async sha256(text) {
        calls += 1;
        if (calls === 2) throw new Error('SECRET-HASH-SECOND');
        return sha256Hex(text);
      },
    };
    await expectCode({ service: { async readDraft() { return readback; } }, hasher }, 'read', '旧章哈希阶段抛错');
  }
  // 6) 合法摘要但内容不同：这是 stale 而不是 read（哈希端口本身正常）。
  await expectCode(
    { service: { async readDraft() { return readback; } }, hasher: { async sha256() { return sha256Hex('另一段正文'); } } },
    'stale',
    '合法但错误的摘要',
  );
  // 7) 依赖形状不可用：读口/哈希端口异常统一 read，不抛异常。
  {
    const goodService = { async readDraft() { return readback; } };
    const goodHasher = { async sha256(text) { return sha256Hex(text); } };
    const throwingDeps = {};
    Object.defineProperty(throwingDeps, 'service', { enumerable: true, get() { throw new Error('SECRET-DEPS'); } });
    const throwingMethod = {};
    Object.defineProperty(throwingMethod, 'readDraft', { enumerable: true, get() { throw new Error('SECRET-METHOD'); } });
    const throwingHasher = {};
    Object.defineProperty(throwingHasher, 'sha256', { enumerable: true, get() { throw new Error('SECRET-HASH-METHOD'); } });
    for (const [label, deps] of [
      ['deps 为 null', null],
      ['deps 为 undefined', undefined],
      ['deps 为字符串', 'deps'],
      ['deps 为空对象', {}],
      ['service 为 null', { service: null, hasher: goodHasher }],
      ['service 缺 readDraft', { service: {}, hasher: goodHasher }],
      ['readDraft 非函数', { service: { readDraft: 'x' }, hasher: goodHasher }],
      ['hasher 为 null', { service: goodService, hasher: null }],
      ['hasher 缺 sha256', { service: goodService, hasher: {} }],
      ['sha256 非函数', { service: goodService, hasher: { sha256: 'x' } }],
      ['deps 读取抛错', throwingDeps],
      ['readDraft 读取抛错', { service: throwingMethod, hasher: goodHasher }],
      ['sha256 读取抛错', { service: goodService, hasher: throwingHasher }],
    ]) {
      await expectCode(deps, 'read', label);
    }
  }
});

/* ------------------------------------------------------------------ */
/* E12 版本双键优先与零服务调用                                        */
/* ------------------------------------------------------------------ */

test('E12 版本双键优先与零服务调用：错版 version、坏键 invalid、长版本键可用', async () => {
  // 一、双键形状与比较：坏键 invalid；两合法键不同 version；两者都不得触碰服务/哈希。
  const cases = [
    ['缺两键', OMIT, OMIT, 'invalid'],
    ['缺 versionId', OMIT, 'V1', 'invalid'],
    ['缺 expectedVersionId', 'V1', OMIT, 'invalid'],
    ['显式 undefined', undefined, undefined, 'invalid'],
    ['版本不同 V2/V1', 'V2', 'V1', 'version'],
    ['版本不同 V1/V2', 'V1', 'V2', 'version'],
    ['内部空格不同', 'V 1', 'V1', 'version'],
    ['内部空格不折叠', 'V  1', 'V 1', 'version'],
    ['大小写不同', 'v1', 'V1', 'version'],
    ['长串只差一位', LONG_VERSION, `${LONG_VERSION}y`, 'version'],
    ['两侧首尾空格', ' V1 ', ' V1 ', 'invalid'],
    ['单侧尾空格', 'V1 ', 'V1', 'invalid'],
    ['单侧首空格', ' V1', 'V1', 'invalid'],
    ['空串相同', '', '', 'invalid'],
    ['纯空白相同', ' \t', ' \t', 'invalid'],
    ['控制字符', 'V\u00001', 'V\u00001', 'invalid'],
    ['行分隔符', 'V\u20281', 'V\u20281', 'invalid'],
    ['数字', 1, 1, 'invalid'],
    ['null', null, null, 'invalid'],
    ['布尔', true, true, 'invalid'],
    ['对象', {}, {}, 'invalid'],
    ['数组', ['V1'], ['V1'], 'invalid'],
    ['String 对象', new String('V1'), new String('V1'), 'invalid'],
    ['BigInt', 1n, 1n, 'invalid'],
    ['Symbol', Symbol('V1'), Symbol('V1'), 'invalid'],
  ];
  for (const [label, versionId, expectedVersionId, code] of cases) {
    const input = baseInput();
    if (versionId === OMIT) delete input.versionId; else input.versionId = versionId;
    if (expectedVersionId === OMIT) delete input.expectedVersionId; else input.expectedVersionId = expectedVersionId;
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, code);
    assert.equal(calls.readDraft, 0, `${label}：版本门禁失败时不得调用 readDraft`);
    assert.equal(calls.hashes.length, 0, `${label}：版本门禁失败时不得调用哈希`);
  }

  // 二、版本不同优先于余下任何坏结构/禁止字段；坏键仍 invalid。
  for (const [label, input] of [
    ['错版且缺 chapters/claims', { versionId: 'V2', expectedVersionId: 'V1' }],
    ['错版且结构坏', { versionId: 'V2', expectedVersionId: 'V1', chapters: 'bad', claims: null }],
    ['错版且自带正文', { versionId: 'V2', expectedVersionId: 'V1', text: 'POISON', draftText: 'POISON', readResult: 'POISON' }],
    ['错版且其余全缺', { versionId: 'V2', expectedVersionId: 'V1', continuationId: '', draftId: '', draftVersion: 0, chapters: null, claims: null }],
  ]) {
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'version');
    assert.equal(calls.readDraft, 0, `${label}：不得调用服务`);
    assert.equal(calls.hashes.length, 0);
    assertNoLeak(result, ['POISON', 'V1', 'V2']);
  }
  {
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, { ...baseInput(), versionId: '', expectedVersionId: '', text: 'POISON' });
    assertFailure(result, 'invalid');
    assert.equal(calls.readDraft, 0, '坏版本键先于禁止字段判 invalid，且不调用服务');
    assert.equal(calls.hashes.length, 0);
  }

  // 三、根不是普通对象：一律 invalid，不调用服务。
  const plain = baseInput();
  const arrayRoot = [];
  Object.assign(arrayRoot, plain);
  const dateRoot = new Date(0);
  Object.assign(dateRoot, plain);
  const mapRoot = new Map();
  Object.assign(mapRoot, plain);
  const fnRoot = function root() {};
  Object.assign(fnRoot, plain);
  class RootLike {
    constructor() {
      Object.assign(this, plain);
    }
  }
  for (const [label, root] of [
    ['undefined', undefined],
    ['null', null],
    ['数组根', arrayRoot],
    ['字符串', 'V1'],
    ['数字', 1],
    ['布尔', false],
    ['函数根', fnRoot],
    ['日期根', dateRoot],
    ['Map 根', mapRoot],
    ['类实例根', new RootLike()],
    ['继承字段的根', Object.create(plain)],
  ]) {
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, root);
    assertFailure(result, 'invalid');
    assert.equal(calls.readDraft, 0, `${label}：根非普通对象不得调用服务`);
    assert.equal(calls.hashes.length, 0);
  }

  // 四、合法且相等的长版本键原样继续，不解析内容、不设长度上限。
  {
    const input = baseInput();
    input.versionId = LONG_VERSION;
    input.expectedVersionId = LONG_VERSION;
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, input);
    assert.equal(result.ok, true, JSON.stringify(result));
    assertEvidenceShape(result, 1);
    assert.deepEqual(result.rows, [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 2, line: 1 },
          { chapterIndex: 1, offset: 2, line: 1 },
        ],
        more: false,
      }],
    }]);
    assert.equal(calls.readDraft, 1);
  }
});

/* ------------------------------------------------------------------ */
/* E13 输入校验一：continuationId / draftId / draftVersion / 摘要 / 目录 */
/* ------------------------------------------------------------------ */

test('E13 输入校验一：continuationId、draftId、draftVersion、draftTextSha256、projectDir 坏值零调用', async () => {
  async function expectInvalid(mutate, label) {
    const input = baseInput();
    mutate(input);
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'invalid');
    assert.equal(calls.readDraft, 0, `${label}：坏输入不得调用 readDraft`);
    assert.equal(calls.hashes.length, 0, `${label}：坏输入不得调用哈希`);
    assertNoLeak(result, ['POISON', 'cont-', 'draft-v1', 'C:/', 'book']);
  }

  const validSha = sha256Hex(BASE_DRAFT);
  const badCases = [
    ['continuationId 缺失', input => { delete input.continuationId; }],
    ['continuationId 空串', input => { input.continuationId = ''; }],
    ['continuationId 纯空格', input => { input.continuationId = ' '; }],
    ['continuationId 内部空格', input => { input.continuationId = 'cont 1'; }],
    ['continuationId 点号', input => { input.continuationId = 'cont.1'; }],
    ['continuationId 斜杠', input => { input.continuationId = 'cont/1'; }],
    ['continuationId 反斜杠', input => { input.continuationId = 'cont\\1'; }],
    ['continuationId 换行', input => { input.continuationId = 'cont\n'; }],
    ['continuationId 前空格', input => { input.continuationId = ' cont'; }],
    ['continuationId 尾空格', input => { input.continuationId = 'cont '; }],
    ['continuationId 控制字符', input => { input.continuationId = 'cont\u00001'; }],
    ['continuationId 行分隔符', input => { input.continuationId = 'cont\u20281'; }],
    ['continuationId 中文', input => { input.continuationId = '任务一'; }],
    ['continuationId 81 位', input => { input.continuationId = 'a'.repeat(81); }],
    ['continuationId 80 位加感叹号', input => { input.continuationId = `${'a'.repeat(80)}!`; }],
    ['continuationId 数字', input => { input.continuationId = 1; }],
    ['continuationId null', input => { input.continuationId = null; }],
    ['continuationId undefined', input => { input.continuationId = undefined; }],
    ['continuationId 布尔', input => { input.continuationId = true; }],
    ['continuationId 数组', input => { input.continuationId = ['cont-1']; }],
    ['continuationId String 对象', input => { input.continuationId = new String('cont-1'); }],
    ['draftId 缺失', input => { delete input.draftId; }],
    ['draftId 空串', input => { input.draftId = ''; }],
    ['draftId 纯空格', input => { input.draftId = ' '; }],
    ['draftId 前空格', input => { input.draftId = ' draft-v1'; }],
    ['draftId 尾空格', input => { input.draftId = 'draft-v1 '; }],
    ['draftId 换行', input => { input.draftId = 'draft-v1\n'; }],
    ['draftId 制表符', input => { input.draftId = 'draft-v1\t'; }],
    ['draftId 控制字符', input => { input.draftId = 'draft\u00001'; }],
    ['draftId 行分隔符', input => { input.draftId = 'draft\u20281'; }],
    ['draftId 数字', input => { input.draftId = 1; }],
    ['draftId null', input => { input.draftId = null; }],
    ['draftId undefined', input => { input.draftId = undefined; }],
    ['draftId 数组', input => { input.draftId = ['draft-v1']; }],
    ['draftId String 对象', input => { input.draftId = new String('draft-v1'); }],
    ['draftVersion 缺失', input => { delete input.draftVersion; }],
    ['draftVersion 为 0', input => { input.draftVersion = 0; }],
    ['draftVersion 为负', input => { input.draftVersion = -1; }],
    ['draftVersion 为小数', input => { input.draftVersion = 1.5; }],
    ['draftVersion 超安全整数', input => { input.draftVersion = 2 ** 53; }],
    ['draftVersion 为 NaN', input => { input.draftVersion = Number.NaN; }],
    ['draftVersion 为 Infinity', input => { input.draftVersion = Number.POSITIVE_INFINITY; }],
    ['draftVersion 为字符串', input => { input.draftVersion = '1'; }],
    ['draftVersion 为 null', input => { input.draftVersion = null; }],
    ['draftVersion 为 undefined', input => { input.draftVersion = undefined; }],
    ['draftVersion 为布尔', input => { input.draftVersion = true; }],
    ['draftVersion 为 BigInt', input => { input.draftVersion = 1n; }],
    ['draftVersion 为 Number 对象', input => { input.draftVersion = new Number(1); }],
    ['draftVersion 为数组', input => { input.draftVersion = [1]; }],
    ['draftVersion 为对象', input => { input.draftVersion = {}; }],
    ['draftTextSha256 缺失', input => { delete input.draftTextSha256; }],
    ['draftTextSha256 空串', input => { input.draftTextSha256 = ''; }],
    ['draftTextSha256 只有前缀', input => { input.draftTextSha256 = 'sha256:'; }],
    ['draftTextSha256 63 位', input => { input.draftTextSha256 = `sha256:${'a'.repeat(63)}`; }],
    ['draftTextSha256 65 位', input => { input.draftTextSha256 = `sha256:${'a'.repeat(65)}`; }],
    ['draftTextSha256 大写十六进制', input => { input.draftTextSha256 = `sha256:${'A'.repeat(64)}`; }],
    ['draftTextSha256 非十六进制', input => { input.draftTextSha256 = `sha256:${'g'.repeat(64)}`; }],
    ['draftTextSha256 无前缀', input => { input.draftTextSha256 = 'a'.repeat(64); }],
    ['draftTextSha256 尾换行', input => { input.draftTextSha256 = `${validSha}\n`; }],
    ['draftTextSha256 前空格', input => { input.draftTextSha256 = ` ${validSha}`; }],
    ['draftTextSha256 数字', input => { input.draftTextSha256 = 1; }],
    ['draftTextSha256 null', input => { input.draftTextSha256 = null; }],
    ['draftTextSha256 undefined', input => { input.draftTextSha256 = undefined; }],
    ['draftTextSha256 String 对象', input => { input.draftTextSha256 = new String(validSha); }],
    ['draftTextSha256 数组', input => { input.draftTextSha256 = [validSha]; }],
    ['projectDir 盘符正斜杠', input => { input.projectDir = 'C:/book'; }],
    ['projectDir 盘符反斜杠', input => { input.projectDir = 'C:\\book'; }],
    ['projectDir 绝对路径', input => { input.projectDir = '/book'; }],
    ['projectDir 反斜杠开头', input => { input.projectDir = '\\book'; }],
    ['projectDir 含反斜杠', input => { input.projectDir = 'a\\b'; }],
    ['projectDir 上级穿越', input => { input.projectDir = 'a/../b'; }],
    ['projectDir 上级开头', input => { input.projectDir = '../b'; }],
    ['projectDir 仅上级', input => { input.projectDir = '..'; }],
    ['projectDir 点段', input => { input.projectDir = './b'; }],
    ['projectDir 双斜杠', input => { input.projectDir = 'a//b'; }],
    ['projectDir 尾斜杠', input => { input.projectDir = 'a/'; }],
    ['projectDir 中间斜杠穿越', input => { input.projectDir = 'a/b/../c'; }],
    ['projectDir 纯空格', input => { input.projectDir = '   '; }],
    ['projectDir 全角空格', input => { input.projectDir = '\u3000'; }],
    ['projectDir 数字', input => { input.projectDir = 1; }],
    ['projectDir 布尔', input => { input.projectDir = true; }],
    ['projectDir null', input => { input.projectDir = null; }],
    ['projectDir 数组', input => { input.projectDir = ['book']; }],
    ['projectDir 对象', input => { input.projectDir = { dir: 'book' }; }],
    ['projectDir String 对象', input => { input.projectDir = new String('book'); }],
  ];
  for (const [label, mutate] of badCases) {
    await expectInvalid(mutate, label);
  }
});

/* ------------------------------------------------------------------ */
/* E14 输入校验二：chapters / claims / 禁止自带正文与读回字段          */
/* ------------------------------------------------------------------ */

test('E14 输入校验二：chapters、claims、禁止自带正文/读回字段的坏输入零调用', async () => {
  async function expectInvalid(mutate, label, forbidden = []) {
    const input = baseInput();
    mutate(input);
    const { deps, calls } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'invalid');
    assert.equal(calls.readDraft, 0, `${label}：坏输入不得调用 readDraft`);
    assert.equal(calls.hashes.length, 0, `${label}：坏输入不得调用哈希`);
    assertNoLeak(result, ['POISON', ...forbidden]);
  }

  const validSha = sha256Hex(BASE_DRAFT);
  const sparseArray = [chapter('H1', 'x'), chapter('H2', 'y')];
  delete sparseArray[0];
  const sparseCues = [cue('support', 'Q7'), cue('counter', 'Q8')];
  delete sparseCues[0];
  const chapters256 = Array.from({ length: 256 }, (_, index) => chapter(`H${index}`, ''));
  const nineCues = Array.from({ length: 9 }, () => cue('support', 'Q7'));
  const claims17 = Array.from({ length: 17 }, (_, index) => claim(`C${index}`, [cue('support', 'Q7')]));
  const validChapter = chapter('H1', 'Q7');
  const validClaim = claim('C1', [cue('support', 'Q7')]);
  const validCue = cue('support', 'Q7');

  const badCases = [
    // chapters 容器与元素
    ['chapters 缺失', input => { delete input.chapters; }],
    ['chapters 为 null', input => { input.chapters = null; }],
    ['chapters 为 undefined', input => { input.chapters = undefined; }],
    ['chapters 为对象', input => { input.chapters = {}; }],
    ['chapters 为字符串', input => { input.chapters = 'H1'; }],
    ['chapters 为数字', input => { input.chapters = 1; }],
    ['chapters 稀疏数组', input => { input.chapters = sparseArray; }],
    ['chapters 元素为 null', input => { input.chapters = [null]; }],
    ['chapters 元素为字符串', input => { input.chapters = ['H1']; }],
    ['chapters 元素为数组', input => { input.chapters = [[]]; }],
    ['chapters 元素为数字', input => { input.chapters = [1]; }],
    ['chapter 缺 chapterId', input => { input.chapters = [{ revisionId: validSha, text: 'Q7' }]; }],
    ['chapter 缺 revisionId', input => { input.chapters = [{ chapterId: 'H1', text: 'Q7' }]; }],
    ['chapter 缺 text', input => { input.chapters = [{ chapterId: 'H1', revisionId: validSha }]; }],
    ['chapterId 空串', input => { input.chapters = [chapter('', 'Q7')]; }],
    ['chapterId 前空格', input => { input.chapters = [chapter(' H1', 'Q7')]; }],
    ['chapterId 尾空格', input => { input.chapters = [chapter('H1 ', 'Q7')]; }],
    ['chapterId 尾换行', input => { input.chapters = [chapter('H1\n', 'Q7')]; }],
    ['chapterId 控制字符', input => { input.chapters = [chapter('H\u00001', 'Q7')]; }],
    ['chapterId 行分隔符', input => { input.chapters = [chapter('H\u20281', 'Q7')]; }],
    ['chapterId 数字', input => { input.chapters = [chapter(1, 'Q7')]; }],
    ['chapterId null', input => { input.chapters = [chapter(null, 'Q7')]; }],
    ['chapterId 占用 @draft', input => { input.chapters = [chapter('@draft', 'Q7')]; }],
    ['revisionId 空串', input => { input.chapters = [{ chapterId: 'H1', revisionId: '', text: 'Q7' }]; }],
    ['revisionId 无前缀', input => { input.chapters = [{ chapterId: 'H1', revisionId: 'a'.repeat(64), text: 'Q7' }]; }],
    ['revisionId 大写十六进制', input => { input.chapters = [{ chapterId: 'H1', revisionId: `sha256:${'A'.repeat(64)}`, text: 'Q7' }]; }],
    ['revisionId 63 位', input => { input.chapters = [{ chapterId: 'H1', revisionId: `sha256:${'a'.repeat(63)}`, text: 'Q7' }]; }],
    ['revisionId 65 位', input => { input.chapters = [{ chapterId: 'H1', revisionId: `sha256:${'a'.repeat(65)}`, text: 'Q7' }]; }],
    ['revisionId 非十六进制', input => { input.chapters = [{ chapterId: 'H1', revisionId: `sha256:${'g'.repeat(64)}`, text: 'Q7' }]; }],
    ['revisionId 尾换行', input => { input.chapters = [{ chapterId: 'H1', revisionId: `${validSha}\n`, text: 'Q7' }]; }],
    ['revisionId 数字', input => { input.chapters = [{ chapterId: 'H1', revisionId: 1, text: 'Q7' }]; }],
    ['revisionId null', input => { input.chapters = [{ chapterId: 'H1', revisionId: null, text: 'Q7' }]; }],
    ['chapter text 为 null', input => { input.chapters = [{ chapterId: 'H1', revisionId: validSha, text: null }]; }],
    ['chapter text 为数字', input => { input.chapters = [{ chapterId: 'H1', revisionId: validSha, text: 1 }]; }],
    ['chapter text 为布尔', input => { input.chapters = [{ chapterId: 'H1', revisionId: validSha, text: true }]; }],
    ['chapter text 为对象', input => { input.chapters = [{ chapterId: 'H1', revisionId: validSha, text: {} }]; }],
    ['chapter text 为 undefined', input => { input.chapters = [{ chapterId: 'H1', revisionId: validSha, text: undefined }]; }],
    ['chapterId 重复（同修订）', input => { input.chapters = [chapter('H1', 'Q7'), chapter('H1', 'Q7')]; }],
    ['chapterId 重复（异修订）', input => { input.chapters = [chapter('H1', 'Q7'), chapter('H1', 'Q8')]; }],
    ['chapters 256 超限', input => { input.chapters = chapters256; }],
    // claims 容器与声称
    ['claims 缺失', input => { delete input.claims; }],
    ['claims 为 null', input => { input.claims = null; }],
    ['claims 为 undefined', input => { input.claims = undefined; }],
    ['claims 为对象', input => { input.claims = {}; }],
    ['claims 为字符串', input => { input.claims = 'C1'; }],
    ['claims 为数字', input => { input.claims = 1; }],
    ['claims 稀疏数组', input => { input.claims = sparseArray; }],
    ['claims 元素为 null', input => { input.claims = [null]; }],
    ['claims 元素为字符串', input => { input.claims = ['C1']; }],
    ['claims 元素为数组', input => { input.claims = [[]]; }],
    ['claims 元素为数字', input => { input.claims = [1]; }],
    ['claim 缺 id', input => { input.claims = [{ cues: [validCue] }]; }],
    ['claim 缺 cues', input => { input.claims = [{ id: 'C1' }]; }],
    ['claim id 空串', input => { input.claims = [{ id: '', cues: [validCue] }]; }],
    ['claim id 前空格', input => { input.claims = [{ id: ' C1', cues: [validCue] }]; }],
    ['claim id 尾空格', input => { input.claims = [{ id: 'C1 ', cues: [validCue] }]; }],
    ['claim id 尾换行', input => { input.claims = [{ id: 'C1\n', cues: [validCue] }]; }],
    ['claim id 控制字符', input => { input.claims = [{ id: 'C\u00001', cues: [validCue] }]; }],
    ['claim id 行分隔符', input => { input.claims = [{ id: 'C\u20281', cues: [validCue] }]; }],
    ['claim id 数字', input => { input.claims = [{ id: 1, cues: [validCue] }]; }],
    ['claim id null', input => { input.claims = [{ id: null, cues: [validCue] }]; }],
    ['claim id 重复', input => { input.claims = [claim('C1', [validCue]), claim('C1', [cue('counter', 'Q9')])]; }],
    ['claims 17 超限', input => { input.claims = claims17; }],
    // cues 容器与线索
    ['cues 为 null', input => { input.claims = [{ id: 'C1', cues: null }]; }],
    ['cues 为 undefined', input => { input.claims = [{ id: 'C1', cues: undefined }]; }],
    ['cues 为对象', input => { input.claims = [{ id: 'C1', cues: {} }]; }],
    ['cues 为字符串', input => { input.claims = [{ id: 'C1', cues: 'Q7' }]; }],
    ['cues 为数字', input => { input.claims = [{ id: 'C1', cues: 1 }]; }],
    ['cues 稀疏数组', input => { input.claims = [{ id: 'C1', cues: sparseCues }]; }],
    ['cues 为空', input => { input.claims = [claim('C1', [])]; }],
    ['cues 9 条超限', input => { input.claims = [claim('C1', nineCues)]; }],
    ['cue 为 null', input => { input.claims = [{ id: 'C1', cues: [null] }]; }],
    ['cue 为字符串', input => { input.claims = [{ id: 'C1', cues: ['Q7'] }]; }],
    ['cue 为数组', input => { input.claims = [{ id: 'C1', cues: [[]] }]; }],
    ['cue 为数字', input => { input.claims = [{ id: 'C1', cues: [1] }]; }],
    ['cue 缺 side', input => { input.claims = [{ id: 'C1', cues: [{ quote: 'Q7' }] }]; }],
    ['cue 缺 quote', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support' }] }]; }],
    ['side 大写', input => { input.claims = [claim('C1', [cue('SUPPORT', 'Q7')])]; }],
    ['side 反义', input => { input.claims = [claim('C1', [cue('against', 'Q7')])]; }],
    ['side 带尾空格', input => { input.claims = [claim('C1', [cue('support ', 'Q7')])]; }],
    ['side 空串', input => { input.claims = [claim('C1', [cue('', 'Q7')])]; }],
    ['side null', input => { input.claims = [claim('C1', [cue(null, 'Q7')])]; }],
    ['side 数字', input => { input.claims = [claim('C1', [cue(1, 'Q7')])]; }],
    ['quote 为 null', input => { input.claims = [claim('C1', [cue('support', null)])]; }],
    ['quote 为数字', input => { input.claims = [claim('C1', [cue('support', 1)])]; }],
    ['quote 为布尔', input => { input.claims = [claim('C1', [cue('support', true)])]; }],
    ['quote 为数组', input => { input.claims = [claim('C1', [cue('support', ['Q7'])])]; }],
    ['quote 为对象', input => { input.claims = [claim('C1', [cue('support', { quote: 'Q7' })])]; }],
    ['quote 空串', input => { input.claims = [claim('C1', [cue('support', '')])]; }],
    ['quote 纯空格', input => { input.claims = [claim('C1', [cue('support', '   ')])]; }],
    ['quote 纯换行制表', input => { input.claims = [claim('C1', [cue('support', '\t\r\n')])]; }],
    ['quote 全角空白', input => { input.claims = [claim('C1', [cue('support', '\u3000')])]; }],
    // basisAt
    ['basisAt 为 null', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: null }] }]; }],
    ['basisAt 为字符串', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: 'H1' }] }]; }],
    ['basisAt 为数组', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: [] }] }]; }],
    ['basisAt 为数字', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: 1 }] }]; }],
    ['basisAt 缺 chapterId', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { revisionId: validSha } }] }]; }],
    ['basisAt 缺 revisionId', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1' } }] }]; }],
    ['basisAt chapterId 空串', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: '', revisionId: validSha } }] }]; }],
    ['basisAt chapterId 前空格', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: ' H1', revisionId: validSha } }] }]; }],
    ['basisAt chapterId 尾空格', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1 ', revisionId: validSha } }] }]; }],
    ['basisAt chapterId 控制字符', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H\u00001', revisionId: validSha } }] }]; }],
    ['basisAt chapterId 数字', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 1, revisionId: validSha } }] }]; }],
    ['basisAt chapterId null', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: null, revisionId: validSha } }] }]; }],
    ['basisAt revisionId 空串', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: '' } }] }]; }],
    ['basisAt revisionId 无前缀', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: 'a'.repeat(64) } }] }]; }],
    ['basisAt revisionId 大写', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: `sha256:${'A'.repeat(64)}` } }] }]; }],
    ['basisAt revisionId 63 位', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: `sha256:${'a'.repeat(63)}` } }] }]; }],
    ['basisAt revisionId 数字', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: 1 } }] }]; }],
    ['basisAt revisionId null', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: null } }] }]; }],
    ['basisAt revisionId 显式 undefined', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: 'H1', revisionId: undefined } }] }]; }],
    ['basisAt @draft 但 revisionId 非法', input => { input.claims = [{ id: 'C1', cues: [{ side: 'support', quote: 'Q7', basisAt: { chapterId: '@draft', revisionId: 'sha256:bad' } }] }]; }],
  ];
  for (const [label, mutate] of badCases) {
    await expectInvalid(mutate, label);
  }

  // 请求根自带正文/读回结果：出现即 invalid（含 undefined/null/不可枚举自身键），一律不调用服务。
  for (const key of ['text', 'draft', 'draftText', 'readResult']) {
    for (const [label, value] of [['普通值', 'POISON'], ['undefined', undefined], ['null', null], ['真实正文', BASE_DRAFT]]) {
      await expectInvalid(input => { input[key] = value; }, `根字段 ${key}（${label}）`, ['POISON', BASE_DRAFT]);
    }
    await expectInvalid(input => {
      Object.defineProperty(input, key, { value: 'POISON', enumerable: false });
    }, `根字段 ${key}（不可枚举）`, ['POISON']);
  }
  // 反向确认：与保留字段相似但不在禁止清单的备注仍被忽略，不是“见到字面相似就拒绝”。
  {
    const input = baseInput();
    input.readText = 'POISON-NOTE';
    input.draftNote = 'POISON-NOTE';
    const { deps } = spyDeps();
    const result = await readReviewEvidence(deps, CTX, input);
    assert.equal(result.ok, true, JSON.stringify(result));
    assertNoLeak(result, ['POISON-NOTE']);
  }
  // 防止未使用变量告警的确定性核对：构造器变量在此测试中确实参与上述坏输入。
  assert.equal(validChapter.text, 'Q7');
  assert.equal(validClaim.id, 'C1');
});

/* ------------------------------------------------------------------ */
/* E15 边界正例：255 章、16 声称 × 8 线索、特殊编号、最大安全版次      */
/* ------------------------------------------------------------------ */

test('E15 边界正例：255 章 + 16 声称 × 8 线索、@DRAFT 非保留、特殊编号与最大安全版次', async () => {
  const longVersion = `ver-${'x'.repeat(4096)}`;
  const longContinuation = 'a'.repeat(80);
  const draftId = 'draft v1';
  const draftText = 'Q7本稿。';
  const draftHash = sha256Hex(draftText);
  const upperText = '大写章';
  const upperHash = sha256Hex(upperText);

  // 255 个正式章节：__proto__、constructor、H2..H253 与 @DRAFT（只保留精确的 @draft，大小写不同不算占用）。
  const chapters = [];
  for (let index = 0; index < 254; index += 1) {
    const chapterId = index === 0 ? '__proto__' : index === 1 ? 'constructor' : `H${index}`;
    const text = `章${index}`;
    chapters.push({ chapterId, revisionId: sha256Hex(text), text });
  }
  chapters.push({ chapterId: '@DRAFT', revisionId: upperHash, text: upperText });
  assert.equal(chapters.length, 255);
  assert.equal(new Set(chapters.map(item => item.chapterId)).size, 255);

  // 16 条声称 × 8 条线索；claim 0 含 __proto__ 编号、@DRAFT 依据与 @draft 依据。
  const claims = [];
  for (let claimIndex = 0; claimIndex < 16; claimIndex += 1) {
    const cues = [];
    for (let cueIndex = 0; cueIndex < 8; cueIndex += 1) {
      const side = claimIndex === 0
        ? (cueIndex % 2 === 0 ? 'support' : 'counter')
        : (cueIndex % 2 === 0 ? 'counter' : 'support');
      if (claimIndex === 0 && cueIndex === 0) {
        cues.push({ side, quote: upperText, basisAt: { chapterId: '@DRAFT', revisionId: upperHash } });
      } else if (claimIndex === 0 && cueIndex === 2) {
        cues.push({ side, quote: 'Q7', basisAt: { chapterId: '@draft', revisionId: draftHash } });
      } else {
        cues.push({ side, quote: 'Q7' });
      }
    }
    claims.push({ id: claimIndex === 0 ? '__proto__' : `C${claimIndex}`, cues });
  }

  const input = {
    versionId: longVersion,
    expectedVersionId: longVersion,
    continuationId: longContinuation,
    draftId,
    draftVersion: Number.MAX_SAFE_INTEGER,
    draftTextSha256: draftHash,
    chapters,
    claims,
  };
  const readback = {
    ok: true,
    continuationId: longContinuation,
    draftId,
    version: Number.MAX_SAFE_INTEGER,
    textSha256: draftHash,
    charCount: draftText.length,
    text: draftText,
  };
  const { deps, calls } = spyDeps(readback);
  const result = await readReviewEvidence(deps, CTX, input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 255);
  assert.equal(result.draftIndex, 255);

  // 预期：claim0 cue0 只命中 @DRAFT（正式章下标 254）；其余全部只命中末章本稿（下标 255）。
  const expectedRows = claims.map((item, claimIndex) => ({
    index: claimIndex,
    cues: item.cues.map((itemCue, cueIndex) => ({
      index: cueIndex,
      side: itemCue.side,
      match: 'unique',
      points: [{ chapterIndex: claimIndex === 0 && cueIndex === 0 ? 254 : 255, offset: 0, line: 1 }],
      more: false,
    })),
  }));
  assert.deepEqual(result.rows, expectedRows);
  assert.equal(result.rows.length, 16);
  assert.equal(result.rows.reduce((total, row) => total + row.cues.length, 0), 128);

  // 读口只调用一次，哈希重核 256 次：冻结稿 + 全部 255 个旧章，均使用 LF 原文。
  assert.equal(calls.readDraft, 1);
  assert.deepEqual(calls.readArgs[0], { continuationId: longContinuation, draftId, projectDir: '.' });
  assert.equal(calls.hashes.length, 256);
  assert.equal(calls.hashes[0], draftText);
  assert.deepEqual(calls.hashes.slice(1), chapters.map(item => item.text));
  assertNoLeak(result, ['Q7', '大写章', '@DRAFT', '@draft', '__proto__', 'constructor', longContinuation, draftId, draftHash, longVersion]);
});

/* ------------------------------------------------------------------ */
/* E16 最小空切片、额外备注忽略、冻结输入不可变、无跨调用缓存          */
/* ------------------------------------------------------------------ */

test('E16 最小空切片、额外备注忽略、冻结输入不可变、无跨调用缓存', async () => {
  // A) 空旧章、空线索：仍读回并重核冻结稿，成功为 draftIndex 0 与空 rows。
  {
    const draftText = '只有本稿。';
    const input = {
      versionId: VERSION,
      expectedVersionId: VERSION,
      continuationId: CONT,
      draftId: DRAFT_ID,
      draftVersion: 1,
      draftTextSha256: sha256Hex(draftText),
      chapters: [],
      claims: [],
    };
    const { deps, calls } = spyDeps({
      ok: true,
      continuationId: CONT,
      draftId: DRAFT_ID,
      version: 1,
      textSha256: sha256Hex(draftText),
      charCount: draftText.length,
      text: draftText,
    });
    const result = await readReviewEvidence(deps, CTX, input);
    assert.equal(result.ok, true, JSON.stringify(result));
    assertEvidenceShape(result, 0);
    assert.deepEqual(result, { ok: true, draftIndex: 0, rows: [] });
    assert.equal(calls.readDraft, 1);
    assert.deepEqual(calls.readArgs[0], { continuationId: CONT, draftId: DRAFT_ID, projectDir: '.' });
    assert.deepEqual(calls.hashes, [draftText], '空线索也须用真实哈希重核冻结稿');
  }

  // B) 无关备注（根/章/声称/线索/basisAt/读回结果）一律忽略、不读取、不回显；入参冻结且不修改。
  {
    const oldText = '前章Q1。';
    const rev1 = sha256Hex(oldText);
    const draftText = '本稿Q7。';
    const draftHash = sha256Hex(draftText);
    const input = {
      versionId: VERSION,
      expectedVersionId: VERSION,
      continuationId: CONT,
      draftId: DRAFT_ID,
      draftVersion: 1,
      draftTextSha256: draftHash,
      note: 'POISON-ROOT',
      actor: 'POISON-ACTOR',
      readText: 'POISON-READTEXT',
      draftNote: 'POISON-DRAFTNOTE',
      chapters: [{ chapterId: 'H1', revisionId: rev1, text: oldText, note: 'POISON-CH' }],
      claims: [{
        id: 'C1',
        note: 'POISON-CLAIM',
        cues: [
          {
            side: 'support',
            quote: 'Q1',
            note: 'POISON-CUE',
            basisAt: { chapterId: 'H1', revisionId: rev1, note: 'POISON-BASIS' },
          },
          // 显式 basisAt: undefined 沿用 07 口径视作未给；额外字段忽略。
          { side: 'counter', quote: 'Q7', basisAt: undefined, note: 'POISON-CUE2' },
        ],
      }],
    };
    const before = JSON.stringify(input);
    deepFreeze(input);
    assert.equal(Object.isFrozen(input), true);
    assert.equal(Object.isFrozen(input.claims[0].cues[0]), true);
    const readback = {
      ...baseReadback(),
      // 读回对象上的额外字段同样不读、不回显。
      message: 'POISON-RESULT',
      token: 'POISON-TOKEN',
      draftText: 'POISON-DRAFTTEXT',
      readResult: 'POISON-READRESULT',
      path: 'POISON-PATH',
    };
    const { deps, calls } = spyDeps(readback);
    const result = await readReviewEvidence(deps, CTX, input);
    assert.equal(result.ok, true, JSON.stringify(result));
    assertEvidenceShape(result, 1);
    assert.deepEqual(result, {
      ok: true,
      draftIndex: 1,
      rows: [{
        index: 0,
        cues: [
          { index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 2, line: 1 }], more: false },
          { index: 1, side: 'counter', match: 'unique', points: [{ chapterIndex: 1, offset: 2, line: 1 }], more: false },
        ],
      }],
    });
    assertNoLeak(result, ['POISON', '前章', '本稿', 'Q1', 'Q7', 'H1', CONT, DRAFT_ID, '@draft']);
    assert.equal(JSON.stringify(input), before, '冻结入参在调用前后必须逐字不变');
    assert.equal(calls.readDraft, 1);
    assert.equal(calls.hashes.length, 2);
  }

  // C) null 原型普通对象可作合法输入。
  {
    const draftText = '空原型稿。';
    const plain = {
      versionId: VERSION,
      expectedVersionId: VERSION,
      continuationId: CONT,
      draftId: DRAFT_ID,
      draftVersion: 1,
      draftTextSha256: sha256Hex(draftText),
      chapters: [],
      claims: [],
    };
    const nullProto = Object.create(null);
    for (const [key, value] of Object.entries(plain)) nullProto[key] = value;
    const { deps } = spyDeps({
      ok: true,
      continuationId: CONT,
      draftId: DRAFT_ID,
      version: 1,
      textSha256: sha256Hex(draftText),
      charCount: draftText.length,
      text: draftText,
    });
    const result = await readReviewEvidence(deps, CTX, nullProto);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result, { ok: true, draftIndex: 0, rows: [] });
  }

  // D) 不记跨调用缓存：同一任务号/稿号换版次与内容，第二次结果完全按第二次输入与读回计算；
  //    改写第一次结果不影响第二次，结果数组/对象不共享引用。
  {
    const input1 = baseInput();
    const readback1 = baseReadback();
    const otherDraft = '别的稿Q8。';
    const input2 = {
      ...baseInput(),
      draftVersion: 2,
      draftTextSha256: sha256Hex(otherDraft),
      chapters: [],
      claims: [claim('C1', [cue('support', 'Q8')])],
    };
    const readback2 = {
      ok: true,
      continuationId: CONT,
      draftId: DRAFT_ID,
      version: 2,
      textSha256: sha256Hex(otherDraft),
      charCount: otherDraft.length,
      text: otherDraft,
    };
    let current = readback1;
    const calls = { readDraft: 0 };
    const deps = {
      service: {
        async readDraft() {
          calls.readDraft += 1;
          return current;
        },
      },
      hasher: { async sha256(text) { return sha256Hex(text); } },
    };
    const first = await readReviewEvidence(deps, CTX, input1);
    assert.equal(first.ok, true, JSON.stringify(first));
    assertEvidenceShape(first, 1);
    assert.deepEqual(first.rows, [{
      index: 0,
      cues: [{
        index: 0,
        side: 'support',
        match: 'multiple',
        points: [
          { chapterIndex: 0, offset: 2, line: 1 },
          { chapterIndex: 1, offset: 2, line: 1 },
        ],
        more: false,
      }],
    }]);
    // 篡改第一次结果，验证既不影响后续调用，也不共享结果引用。
    first.rows[0].cues[0].match = 'missing';
    first.rows[0].cues[0].points.length = 0;
    first.rows.push({ index: 99, cues: [] });

    current = readback2;
    const second = await readReviewEvidence(deps, CTX, input2);
    assert.equal(second.ok, true, JSON.stringify(second));
    assertEvidenceShape(second, 0);
    assert.deepEqual(second, {
      ok: true,
      draftIndex: 0,
      rows: [{
        index: 0,
        cues: [{
          index: 0,
          side: 'support',
          match: 'unique',
          points: [{ chapterIndex: 0, offset: 3, line: 1 }],
          more: false,
        }],
      }],
    });
    assert.notEqual(first, second);
    assert.notEqual(first.rows, second.rows);
    assert.equal(calls.readDraft, 2);
  }
});

/* ------------------------------------------------------------------ */
/* E17 成功与失败回包白名单：不回显正文、引文、路径、上游动态字段      */
/* ------------------------------------------------------------------ */

test('E17 成功与失败回包白名单：不回显正文、引文、路径、上游动态字段', async () => {
  const oldText = '前章Q7。';
  const draftText = '本稿Q7。';
  const draftHash = sha256Hex(draftText);
  const input = {
    ...baseInput(),
    draftTextSha256: draftHash,
    chapters: [chapter('H1', oldText)],
    claims: [claim('C1', [cue('support', 'Q7')])],
  };

  // 成功：读回对象带额外动态字段，结果仍只有 ok/draftIndex/rows 与 07 白名单；不含正文/引文/身份/路径。
  {
    const { deps } = spyDeps({
      ok: true,
      continuationId: CONT,
      draftId: DRAFT_ID,
      version: 1,
      textSha256: draftHash,
      charCount: draftText.length,
      text: draftText,
      message: 'SECRET-MSG',
      token: 'SECRET-TOKEN',
      draftText: 'SECRET-DRAFTTEXT',
      readResult: 'SECRET-READRESULT',
      path: 'C:/SECRET/PATH',
    });
    const result = await readReviewEvidence(deps, CTX, input);
    assert.equal(result.ok, true, JSON.stringify(result));
    assertEvidenceShape(result, 1);
    assert.deepEqual(result, {
      ok: true,
      draftIndex: 1,
      rows: [{
        index: 0,
        cues: [{
          index: 0,
          side: 'support',
          match: 'multiple',
          points: [
            { chapterIndex: 0, offset: 2, line: 1 },
            { chapterIndex: 1, offset: 2, line: 1 },
          ],
          more: false,
        }],
      }],
    });
    assertNoLeak(result, ['SECRET', '前章', '本稿', 'Q7', 'H1', CONT, DRAFT_ID, '@draft', draftHash, 'C:/']);
  }

  // stale：读回带正文与动态字段但字数不符；失败只回 {ok:false,code:'stale'}，不回显、不再哈希。
  {
    const { deps, calls } = spyDeps({
      ok: true,
      continuationId: CONT,
      draftId: DRAFT_ID,
      version: 1,
      textSha256: draftHash,
      charCount: draftText.length + 1,
      text: 'SECRET-STALE-BODY',
      message: 'SECRET-STALE-MSG',
      path: 'C:/SECRET/PATH',
    });
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'stale');
    assert.equal(calls.hashes.length, 0);
    assertNoLeak(result, ['SECRET', 'C:/', '前章', '本稿', 'Q7']);
  }

  // read：服务失败的动态消息/正文/路径都不带出。
  {
    const { deps } = spyDeps();
    deps.service = {
      async readDraft() {
        return {
          ok: false,
          code: 'continuation_not_found',
          message: 'SECRET-FAIL-MSG C:/SECRET/PATH',
          text: 'SECRET-FAIL-BODY',
          path: 'C:/SECRET/PATH',
          continuationId: CONT,
        };
      },
    };
    const result = await readReviewEvidence(deps, CTX, input);
    assertFailure(result, 'read');
    assertNoLeak(result, ['SECRET', 'C:/', 'continuation_not_found', CONT]);
  }
});

/* ------------------------------------------------------------------ */
/* E18 代理对与 JS text.length：charCount 与位置均按 UTF-16 单元计      */
/* ------------------------------------------------------------------ */

test('E18 代理对与 JS text.length：charCount 按 UTF-16 单元，Q7 位置按 UTF-16 偏移', async () => {
  const draftText = '😀Q7。';
  assert.equal(draftText.length, 5, '表情占 2 个 UTF-16 单元，JS text.length 为 5');
  assert.equal([...draftText].length, 4, '按码点数为 4，不能当 charCount');
  const draftHash = sha256Hex(draftText);
  const input = {
    ...baseInput(),
    draftTextSha256: draftHash,
    chapters: [],
    claims: [claim('C1', [cue('support', 'Q7')])],
  };
  const readback = {
    ok: true,
    continuationId: CONT,
    draftId: DRAFT_ID,
    version: 1,
    textSha256: draftHash,
    charCount: 5,
    text: draftText,
  };

  const { deps, calls } = spyDeps(readback);
  const result = await readReviewEvidence(deps, CTX, input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assertEvidenceShape(result, 0);
  assert.deepEqual(result, {
    ok: true,
    draftIndex: 0,
    rows: [{
      index: 0,
      cues: [{ index: 0, side: 'support', match: 'unique', points: [{ chapterIndex: 0, offset: 2, line: 1 }], more: false }],
    }],
  });
  assert.equal(calls.readDraft, 1);
  assert.deepEqual(calls.hashes, [draftText]);
  assertNoLeak(result, ['😀', 'Q7', CONT, DRAFT_ID, '@draft', draftHash]);

  // 若回包按码点数报 charCount=4，与 JS text.length=5 不符：整份 stale，不进入哈希。
  const wrongCount = spyDeps({ ...readback, charCount: 4 });
  const staleResult = await readReviewEvidence(wrongCount.deps, CTX, input);
  assertFailure(staleResult, 'stale');
  assert.equal(wrongCount.calls.readDraft, 1);
  assert.equal(wrongCount.calls.hashes.length, 0);
  assertNoLeak(staleResult, ['😀', 'Q7', CONT, DRAFT_ID, draftHash]);
});
