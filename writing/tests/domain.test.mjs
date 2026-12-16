/**
 * 领域规则单元测试：不触碰文件、不调用模型，只验证版本、审核、授权与提交计划。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADOPT_APPROVE_LABEL,
  chapterFileName,
  checkAdoptionReadiness,
  checkAuthorAuthorization,
  checkPredecessorBinding,
  checkSameVersionReview,
  currentDraft,
  finalizeChapterText,
  naturalCompare,
  nextDraftVersion,
  normalizeDraftText,
  normalizeRelativePath,
  parseProjectIndex,
  planAdoption,
  resolvePredecessor,
  selectCurrentDraft,
  validateReview,
} from '../dist/index.js';

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;
const HASH_C = `sha256:${'c'.repeat(64)}`;

function index(overrides = {}) {
  return {
    version: 1,
    projectId: 'proj-1',
    title: '测试作品',
    branches: [
      { id: 'main', title: '主线', dir: '正文' },
      { id: 'side', title: '支线', dir: '支线稿' },
    ],
    chapters: [
      {
        id: 'ch-main-001',
        branchId: 'main',
        order: 1,
        title: '第一章',
        file: '正文/第001章.md',
        revisionId: HASH_A,
        origin: 'existing',
        adoptedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'ch-main-002',
        branchId: 'main',
        order: 2,
        title: '第二章',
        file: '正文/第002章.md',
        revisionId: HASH_B,
        origin: 'existing',
        adoptedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'ch-side-001',
        branchId: 'side',
        order: 1,
        title: '旁支',
        file: '支线稿/第001章.md',
        revisionId: HASH_C,
        origin: 'existing',
        adoptedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    storyState: [],
    ...overrides,
  };
}

function continuation(overrides = {}) {
  return {
    continuationId: 'cont-1',
    projectId: 'proj-1',
    projectDir: '.',
    branchId: 'main',
    branchTitle: '主线',
    predecessor: {
      chapterId: 'ch-main-002',
      revisionId: HASH_B,
      title: '第二章',
      file: '正文/第002章.md',
      order: 2,
      textSha256: HASH_B,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'open',
    ...overrides,
  };
}

function drafts() {
  return [
    {
      draftId: 'draft-v1',
      continuationId: 'cont-1',
      version: 1,
      text: '他把信折好，放进内袋。',
      textSha256: HASH_A,
      frozenAt: '2026-01-01T00:00:00.000Z',
    },
    {
      draftId: 'draft-v2',
      continuationId: 'cont-1',
      version: 2,
      text: '他把信折好，放进内袋，然后吹灭了灯。',
      textSha256: HASH_B,
      frozenAt: '2026-01-01T00:00:00.000Z',
    },
  ];
}

test('前章解析：唯一接点、多支线、指定章节与找不到', () => {
  const oneBranch = index({
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: index().chapters.filter(chapter => chapter.branchId === 'main'),
  });
  const unique = resolvePredecessor(oneBranch, {});
  assert.equal(unique.status, 'selected');
  assert.equal(unique.candidate.chapterId, 'ch-main-002');

  const multi = resolvePredecessor(index(), {});
  assert.equal(multi.status, 'needs_author_choice');
  assert.deepEqual(multi.candidates.map(candidate => candidate.chapterId).sort(), ['ch-main-002', 'ch-side-001']);

  const chosen = resolvePredecessor(index(), { branchId: 'side' });
  assert.equal(chosen.status, 'selected');
  assert.equal(chosen.candidate.chapterId, 'ch-side-001');

  const byChapter = resolvePredecessor(index(), { chapterId: 'ch-main-001' });
  assert.equal(byChapter.status, 'selected');
  assert.equal(byChapter.candidate.chapterId, 'ch-main-001');

  const conflict = resolvePredecessor(index(), { chapterId: 'ch-side-001', branchId: 'main' });
  assert.equal(conflict.status, 'invalid_request');

  const missingBranch = resolvePredecessor(index(), { branchId: 'ghost' });
  assert.equal(missingBranch.status, 'not_found');
  assert.equal(missingBranch.code, 'branch_not_found');

  const empty = resolvePredecessor(index({ branches: [{ id: 'main', title: '主线', dir: '正文' }], chapters: [] }), {});
  assert.equal(empty.status, 'not_found');
  assert.equal(empty.code, 'no_chapters');
});

test('前章绑定：文件、索引、支线接点任何变化都只报失效', () => {
  assert.deepEqual(checkPredecessorBinding(index(), continuation(), HASH_B), { ok: true });
  assert.equal(checkPredecessorBinding(index(), continuation(), null).code, 'file_missing');
  assert.equal(checkPredecessorBinding(index(), continuation(), HASH_A).code, 'file_changed');

  const changedIndex = index();
  changedIndex.chapters[1].revisionId = HASH_A;
  assert.equal(checkPredecessorBinding(changedIndex, continuation(), HASH_A).code, 'revision_changed');

  const removed = index({ chapters: index().chapters.filter(chapter => chapter.id !== 'ch-main-002') });
  assert.equal(checkPredecessorBinding(removed, continuation(), HASH_B).code, 'chapter_missing');

  const advanced = index();
  advanced.chapters.push({
    id: 'ch-main-003',
    branchId: 'main',
    order: 3,
    title: '第三章',
    file: '正文/第003章.md',
    revisionId: HASH_C,
    origin: 'writing-tool',
    adoptedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(checkPredecessorBinding(advanced, continuation(), HASH_B).code, 'branch_advanced');

  const otherProject = index({ projectId: 'proj-2' });
  assert.equal(checkPredecessorBinding(otherProject, continuation(), HASH_B).code, 'project_changed');
});

test('草稿版本：规范化文本、版本递增与当前版本选择', () => {
  assert.deepEqual(normalizeDraftText('第一行\r\n第二行'), { ok: true, text: '第一行\n第二行' });
  assert.equal(normalizeDraftText('   \n\t ').code, 'empty_text');
  assert.equal(nextDraftVersion([]), 1);
  assert.equal(nextDraftVersion(drafts()), 3);
  assert.equal(currentDraft(drafts()).draftId, 'draft-v2');
  assert.equal(selectCurrentDraft(drafts(), 'draft-v2').ok, true);
  assert.equal(selectCurrentDraft(drafts(), 'draft-v1').code, 'draft_not_current');
  assert.equal(selectCurrentDraft(drafts(), 'draft-v9').code, 'draft_not_found');
});

test('审核：引用必须原样出现，结论与阻断项必须一致', () => {
  const v1 = drafts()[0];
  const pass = validateReview(v1, { draftId: 'draft-v1', verdict: 'pass', summary: '通读通过', findings: [] });
  assert.equal(pass.ok, true);

  const missingQuote = validateReview(v1, {
    draftId: 'draft-v1',
    verdict: 'blocked',
    summary: '有问题',
    findings: [{ severity: 'blocking', quote: '不存在的句子', note: '引用错误' }],
  });
  assert.equal(missingQuote.code, 'quote_not_found');

  const passWithBlocking = validateReview(v1, {
    draftId: 'draft-v1',
    verdict: 'pass',
    summary: '结论矛盾',
    findings: [{ severity: 'blocking', quote: '他把信折好', note: '阻断' }],
  });
  assert.equal(passWithBlocking.code, 'verdict_mismatch');

  const blockedWithoutBlocking = validateReview(v1, {
    draftId: 'draft-v1',
    verdict: 'blocked',
    summary: '没有阻断项',
    findings: [],
  });
  assert.equal(blockedWithoutBlocking.code, 'verdict_mismatch');

  const emptySummary = validateReview(v1, { draftId: 'draft-v1', verdict: 'pass', summary: '  ', findings: [] });
  assert.equal(emptySummary.code, 'empty_summary');
});

test('同版审核与采用门槛：旧审核不覆盖新稿，阻断不能采用', () => {
  const v1 = drafts()[0];
  const v2 = drafts()[1];
  const reviewV1 = {
    reviewId: 'review-1',
    draftId: v1.draftId,
    draftTextSha256: v1.textSha256,
    verdict: 'pass',
    summary: '旧稿通过',
    findings: [],
    reviewedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(checkSameVersionReview(drafts(), [reviewV1], 'draft-v2').code, 'review_missing');
  assert.equal(checkSameVersionReview([v1], [reviewV1], 'draft-v1').ok, true);
  assert.equal(checkSameVersionReview(drafts(), [reviewV1], 'draft-v1').code, 'draft_not_current');

  const staleReview = { ...reviewV1, draftTextSha256: HASH_C };
  assert.equal(checkSameVersionReview([v1], [staleReview], 'draft-v1').code, 'review_stale');

  const blocked = {
    reviewId: 'review-2',
    draftId: v2.draftId,
    draftTextSha256: v2.textSha256,
    verdict: 'blocked',
    summary: '有阻断',
    findings: [{ severity: 'blocking', quote: '吹灭了灯', note: '节奏问题' }],
    reviewedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(checkSameVersionReview(drafts(), [blocked], 'draft-v2').ok, true, '试稿允许带阻断展示');
  assert.equal(checkAdoptionReadiness(drafts(), [blocked], 'draft-v2').code, 'review_blocked');
});

test('作者授权：只接受真实问答渠道、且必须问到同一版', () => {
  const v2 = drafts()[1];
  assert.equal(checkAuthorAuthorization(v2, { kind: 'declined', reason: 'skipped' }).code, 'authorization_declined');
  const customDeclined = checkAuthorAuthorization(v2, { kind: 'declined', reason: 'custom_only', custom: '把结尾改冷一点' });
  assert.equal(customDeclined.ok, false);
  assert.ok(customDeclined.message.includes('把结尾改冷一点'));
  assert.ok(customDeclined.message.includes('不会锁死'), '一次拒绝不能锁死版本');
  assert.ok(customDeclined.message.includes('再次调用 writing_adopt'), '作者之后明确采用时要允许重新发起确认');
  assert.equal(
    checkAuthorAuthorization(v2, { kind: 'unavailable', code: 'NO_PROVIDER', message: '无回答者' }).code,
    'authorization_unavailable',
  );
  assert.equal(
    checkAuthorAuthorization(v2, {
      kind: 'confirmed',
      askedDraftId: 'draft-v1',
      askedTextSha256: HASH_A,
      question: { questionId: 'adoption', selected: [ADOPT_APPROVE_LABEL] },
    }).code,
    'authorization_version_mismatch',
  );
  assert.equal(
    checkAuthorAuthorization(v2, {
      kind: 'confirmed',
      askedDraftId: 'draft-v2',
      askedTextSha256: v2.textSha256,
      question: { questionId: 'adoption', selected: ['取消'] },
    }).code,
    'authorization_declined',
  );
  const confirmed = checkAuthorAuthorization(v2, {
    kind: 'confirmed',
    askedDraftId: 'draft-v2',
    askedTextSha256: v2.textSha256,
    question: { questionId: 'adoption', selected: [ADOPT_APPROVE_LABEL] },
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.evidence.channel, 'author_question');
});

test('提交计划：新章文件、故事状态依据与索引都随采用一起生成', () => {
  const plan = planAdoption(index(), {
    branchId: 'main',
    predecessorChapterId: 'ch-main-002',
    chapterId: 'chapter-9',
    chapterTitle: '药铺',
    draftText: '第二天清早，他去了城南药铺。\n药柜后面的人先把窗子关上。',
    chapterRevisionId: HASH_C,
    nowIso: '2026-01-02T00:00:00.000Z',
    stateChanges: [{ key: '时间', value: '第二天清早', basisQuote: '第二天清早' }],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.chapter.order, 3);
  assert.equal(plan.chapterFile.path, '正文/第003章-药铺.md');
  assert.equal(plan.chapterFile.text.endsWith('\n'), true);
  assert.equal(plan.nextIndex.chapters.length, 4);
  assert.equal(plan.nextIndex.storyState.length, 1);
  assert.equal(plan.nextIndex.storyState[0].basis.chapterId, 'chapter-9');
  assert.equal(plan.nextIndex.storyState[0].basis.revisionId, HASH_C);
  assert.deepEqual(plan.storyStateKeys, ['时间']);

  const missingBasis = planAdoption(index(), {
    branchId: 'main',
    predecessorChapterId: 'ch-main-002',
    chapterId: 'chapter-9',
    chapterTitle: '药铺',
    draftText: '正文里没有那句话。',
    chapterRevisionId: HASH_C,
    nowIso: '2026-01-02T00:00:00.000Z',
    stateChanges: [{ key: '时间', value: '第二天清早', basisQuote: '第二天清早' }],
  });
  assert.equal(missingBasis.code, 'state_basis_missing');

  const notTip = planAdoption(index(), {
    branchId: 'main',
    predecessorChapterId: 'ch-main-001',
    chapterId: 'chapter-9',
    chapterTitle: '药铺',
    draftText: '正文。',
    chapterRevisionId: HASH_C,
    nowIso: '2026-01-02T00:00:00.000Z',
    stateChanges: [],
  });
  assert.equal(notTip.code, 'predecessor_not_tip');

  const badTitle = planAdoption(index(), {
    branchId: 'main',
    predecessorChapterId: 'ch-main-002',
    chapterId: 'chapter-9',
    chapterTitle: '   ',
    draftText: '正文。',
    chapterRevisionId: HASH_C,
    nowIso: '2026-01-02T00:00:00.000Z',
    stateChanges: [],
  });
  assert.equal(badTitle.code, 'invalid_chapter_title');
});

test('索引校验：拒绝重复 id、非法路径与坏版本号', () => {
  const valid = parseProjectIndex(index());
  assert.equal(valid.ok, true);
  assert.equal(valid.index.chapters.length, 3);

  assert.equal(parseProjectIndex({ ...index(), version: 2 }).ok, true, '版本 2 应可读取');
  assert.equal(parseProjectIndex({ ...index(), version: 3 }).ok, true, '版本 3 应可读取');
  assert.equal(parseProjectIndex({ ...index(), version: 4 }).ok, true, '版本 4 应可读取');
  assert.equal(parseProjectIndex({ ...index(), version: 5 }).ok, false);
  const duplicate = index();
  duplicate.chapters[2].id = 'ch-main-001';
  assert.equal(parseProjectIndex(duplicate).ok, false);
  const badPath = index();
  badPath.chapters[0].file = '../越界.md';
  assert.equal(parseProjectIndex(badPath).ok, false);
  const duplicateOrder = index();
  duplicateOrder.chapters[1].order = 1;
  assert.equal(parseProjectIndex(duplicateOrder).ok, false);
  const badBranch = index();
  badBranch.chapters[0].branchId = 'ghost';
  assert.equal(parseProjectIndex(badBranch).ok, false);
});

test('路径与文件名规则：拒绝越界、统一分隔符、自然序与安全标题', () => {
  assert.deepEqual(normalizeRelativePath('正文/第001章.md'), { ok: true, path: '正文/第001章.md' });
  assert.equal(normalizeRelativePath('../etc/passwd').ok, false);
  assert.equal(normalizeRelativePath('/abs/path').ok, false);
  assert.equal(normalizeRelativePath('C:/x').ok, false);
  assert.equal(normalizeRelativePath('a\\b').ok, false);
  assert.equal(normalizeRelativePath('a/./b').ok, false);
  assert.equal(normalizeRelativePath('a//b').ok, false);

  assert.equal(naturalCompare('第2章', '第10章') < 0, true);
  assert.equal(naturalCompare('第10章', '第9章') > 0, true);

  const fileName = chapterFileName(3, '药铺/夜:雨?');
  assert.equal(fileName.ok, true);
  assert.equal(fileName.name, '第003章-药铺-夜-雨-.md');
  assert.equal(chapterFileName(1, '   ').ok, false);

  assert.equal(finalizeChapterText('正文\n\n'), '正文\n');
  assert.equal(finalizeChapterText('正文'), '正文\n');
});
