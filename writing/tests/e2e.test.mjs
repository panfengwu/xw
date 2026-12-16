/**
 * 普通续写端到端验收：真实临时作品目录 + 应用服务 + 脚本化作者。
 * 覆盖《架构.md》列出的五条最小验收，以及提交失败回滚。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { NodeFsWorkspace, createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createCardActionAuthorization } from '../dist/index.js';
import {
  ScriptedAuthor,
  createFixedClock,
  createFixture,
  listRel,
  readRel,
  writeChapters,
} from './support/fixtures.mjs';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

async function fixture(title, branches) {
  const created = await createFixture({ title, branches });
  cleanups.push(created.cleanup);
  return created;
}

function approveAdoptionOutcome(request) {
  return {
    kind: 'confirmed',
    askedDraftId: request.draft.draftId,
    askedTextSha256: request.draft.textSha256,
    question: { questionId: 'adoption', selected: ['采用该版'] },
  };
}

const MAIN = {
  id: 'main',
  title: '主线',
  dir: '正文',
  chapters: {
    '第001章-雨夜.md': '雨下了一整夜。\n他推开驿站的木门，看见掌柜正把一封信压进柜台下面。\n他没有立刻开口。',
    '第002章-来信.md': '信是写给城南药铺的。\n他把信重新封好，决定天亮再走。\n窗外的雨声小了下去。',
  },
};

const SIDE = {
  id: 'side',
  title: '支线',
  dir: '支线稿',
  chapters: {
    '第001章-旁支.md': '另一条路上，马车陷进了泥里。\n车夫骂了一句，又蹲下去看轮子。\n远处有人在吹哨。',
  },
};

/** 建一个单支线作品并开始续写。 */
async function beginMain(created) {
  const begun = await created.service.begin(created.ctx, { branchId: 'main' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  return begun;
}

async function reviewPass(created, begun, draft, summary = '这一版与审核正文一致，可以请作者确认。') {
  const reviewed = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary,
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  return reviewed;
}

/* ------------------------------------------------------------------ */

test('多条有效支线且未指定时：问作者，不代选、不起稿', async () => {
  const created = await fixture('双线作品', [MAIN, SIDE]);
  const first = await created.service.begin(created.ctx, {});
  assert.equal(first.ok, false);
  assert.equal(first.code, 'needs_author_choice');
  assert.equal(first.candidates.length, 2);
  assert.equal(created.author.branchQuestions.length, 1);
  assert.equal(created.author.branchQuestions[0].candidates.length, 2);
  // 没有起稿：没有工作记录、没有草稿
  assert.deepEqual(await listRel(created.root, '.writing/work'), []);
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);

  // 作者在问答里选择支线后，才在支线接点上建立任务
  const candidates = created.author.branchQuestions[0].candidates;
  const sideCandidate = candidates.find(candidate => candidate.branchId === 'side');
  assert.ok(sideCandidate);
  created.author.branchOutcome = { kind: 'chosen', chapterId: sideCandidate.chapterId };
  const second = await created.service.begin(created.ctx, {});
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.chosenBy, 'author');
  assert.equal(second.branch.id, 'side');
  assert.equal(second.predecessor.text, SIDE.chapters['第001章-旁支.md']);
});

test('同一条闭环：读回前章 → 起草 → 同版审核 → 试稿完整展示 → 作者确认后正式采用', async () => {
  const created = await fixture('单线作品', [MAIN]);
  const begun = await beginMain(created);
  assert.equal(begun.branch.id, 'main');
  assert.equal(begun.predecessor.text, MAIN.chapters['第002章-来信.md']);
  assert.equal(begun.predecessor.chapterId, 'ch-main-002');

  const draftText = '第二天清早，他沿着湿透的石板路去了城南药铺。\n药柜后面的人听见驿站的来意，先把窗子关上。';
  const frozen = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: draftText,
  });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(frozen.version, 1);

  const readBack = await created.service.readDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
  });
  assert.equal(readBack.text, draftText);

  // 审核通过不代表作者已采用：此刻索引与正文目录都没有变化
  const indexBefore = await readRel(created.root, '.writing/project.json');
  const filesBefore = await listRel(created.root, '正文');
  const reviewed = await reviewPass(created, begun, frozen);
  assert.equal(reviewed.verdict, 'pass');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);
  assert.deepEqual(await listRel(created.root, '正文'), filesBefore);

  // 试稿：完整展示审核过的同一版正文，不落正式状态
  const previewed = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
  });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.equal(previewed.text, draftText);
  assert.equal(previewed.draftTextSha256, frozen.textSha256);
  assert.equal(previewed.reviewId, reviewed.reviewId);
  assert.equal(previewed.formalStateWritten, false);
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);
  assert.deepEqual(await listRel(created.root, '正文'), filesBefore);

  // 作者确认后正式采用：正文与索引一起提交
  created.author.adoptionOutcome = approveAdoptionOutcome;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '药铺',
    stateChanges: [{
      key: '时间',
      value: '第二天清晨',
      basisQuote: '第二天清早',
    }],
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.formalCommit, 'chapter_file+index');
  assert.equal(adopted.chapter.order, 3);
  assert.equal(adopted.chapter.file, '正文/第003章-药铺.md');
  assert.equal(await readRel(created.root, adopted.chapter.file), `${draftText}\n`);
  const indexAfter = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(indexAfter.chapters.length, 3);
  const chapterFileText = await readRel(created.root, adopted.chapter.file);
  const chapterFileHash = `sha256:${createHash('sha256').update(chapterFileText, 'utf8').digest('hex')}`;
  assert.equal(indexAfter.chapters[2].revisionId, chapterFileHash, '章节版本必须等于实际写入文件的哈希');
  assert.equal(adopted.chapter.revisionId, chapterFileHash);
  assert.equal(indexAfter.storyState[0].key, '时间');
  assert.equal(indexAfter.storyState[0].basis.quote, '第二天清早');

  // 采用后的章节必须能被下一次续写接上（章节哈希与文件哈希一致）
  const next = await created.service.begin(created.ctx, {});
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.predecessor.chapterId, adopted.chapter.chapterId);
  assert.equal(next.predecessor.revisionId, chapterFileHash);
  const nextDraft = await created.service.freezeDraft(created.ctx, {
    continuationId: next.continuationId,
    text: '当天夜里，药铺打烊得比往常早。',
  });
  assert.equal(nextDraft.ok, true, JSON.stringify(nextDraft));

  // 采用后当前任务结束，不能重复采用
  const again = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '药铺',
  });
  assert.equal(again.ok, false);
  assert.equal(again.code, 'already_adopted');
});

test('旧审核不覆盖修改稿：改一个字就必须重新审核，采用只写审核过的那一版', async () => {
  const created = await fixture('改稿作品', [MAIN]);
  const begun = await beginMain(created);
  const v1Text = '他走进药铺，柜台后没有人。\n只有一盏还温着的茶。';
  const v1 = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text: v1Text });
  assert.equal(v1.ok, true);
  const reviewV1 = await reviewPass(created, begun, v1);

  // 改了一个字 → 新版本
  const v2Text = '他走进药铺，柜台后没有人。\n只有一盏尚温着的茶。';
  const v2 = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text: v2Text });
  assert.equal(v2.ok, true);
  assert.equal(v2.version, 2);
  assert.notEqual(v2.textSha256, v1.textSha256);

  // 旧审核不能展示或采用新版本
  const previewV2 = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
  });
  assert.equal(previewV2.ok, false);
  assert.equal(previewV2.code, 'review_missing');
  const adoptV2 = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
    chapterTitle: '药铺',
  });
  assert.equal(adoptV2.ok, false);
  assert.equal(adoptV2.code, 'review_missing');
  // 旧版本也不能被审核或采用
  const reviewOld = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    verdict: 'pass',
    summary: '旧版本',
    findings: [],
  });
  assert.equal(reviewOld.code, 'draft_not_current');
  const adoptOld = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '药铺',
  });
  assert.equal(adoptOld.code, 'draft_not_current');

  // 新版本重新审核后，采用的是新版本，而不是旧审核对应的旧稿
  await reviewPass(created, begun, v2, '新版本重新审核。');
  created.author.adoptionOutcome = approveAdoptionOutcome;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
    chapterTitle: '药铺',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(await readRel(created.root, adopted.chapter.file), `${v2Text}\n`);
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.adoption.draftId, v2.draftId);
  assert.equal(work.adoption.reviewId, work.reviews.at(-1).reviewId);
  assert.equal(work.reviews.at(-2).draftId, v1.draftId);
  assert.equal(work.reviews.at(-2).draftTextSha256, v1.textSha256);
});

test('试稿完整展示但不落正式状态：索引、正文目录与故事状态都不变', async () => {
  const created = await fixture('试稿作品', [MAIN]);
  const begun = await beginMain(created);
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '窗外的雨停了。\n他把信折好，放进内袋。',
  });
  await reviewPass(created, begun, draft);
  const indexBefore = await readRel(created.root, '.writing/project.json');
  const previewed = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
  });
  assert.equal(previewed.ok, true);
  assert.equal(previewed.text, '窗外的雨停了。\n他把信折好，放进内袋。');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.previews.length, 1);
  assert.equal(work.adoption, undefined);
  // 只读试稿调用不能替作者授权：没有作者确认时采用被拒绝且无写入
  const adopt = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '停药',
  });
  assert.equal(adopt.ok, false);
  assert.equal(adopt.code, 'authorization_declined');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
});

test('只有真实作者授权才能采用正确版本：拒绝、缺席、版本不符都不写正式状态', async () => {
  const created = await fixture('授权作品', [MAIN]);
  const begun = await beginMain(created);
  const v1 = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他把信折好，放进内袋。',
  });
  await reviewPass(created, begun, v1);
  const indexBefore = await readRel(created.root, '.writing/project.json');

  // 作者在问答里选择“取消”
  created.author.adoptionOutcome = { kind: 'declined', reason: 'selected_decline' };
  const declined = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '信封',
  });
  assert.equal(declined.code, 'authorization_declined');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);

  // 作者渠道不可用（例如没有界面回答者）
  created.author.adoptionOutcome = { kind: 'unavailable', code: 'NO_PROVIDER', message: '没有作者回答' };
  const unavailable = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '信封',
  });
  assert.equal(unavailable.code, 'authorization_unavailable');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);

  // 错误版本：作者只确认了 v1，却想采用 v2 时，不能把 v1 的授权挪过去
  const v2 = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他把信折好，放进内袋，然后吹灭了灯。',
  });
  await reviewPass(created, begun, v2, 'v2 审核。');
  created.author.adoptionOutcome = request => (request.draft.draftId === v1.draftId
    ? approveAdoptionOutcome(request)
    : { kind: 'declined', reason: 'selected_decline' });
  const wrongVersion = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
    chapterTitle: '灯',
  });
  assert.equal(wrongVersion.code, 'authorization_declined');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);
  // 作者确认问题里问的必须是当前版本
  assert.equal(created.author.adoptionQuestions.at(-1).draft.draftId, v2.draftId);

  // 适配器错误地把旧版本的授权回传：程序按版本不符拒绝
  created.author.adoptionOutcome = request => ({
    kind: 'confirmed',
    askedDraftId: v1.draftId,
    askedTextSha256: v1.textSha256,
    question: { questionId: 'adoption', selected: ['采用该版'] },
  });
  const mismatched = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
    chapterTitle: '灯',
  });
  assert.equal(mismatched.code, 'authorization_version_mismatch');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);

  // 版本正确、作者确认真实：只采用 v2
  created.author.adoptionOutcome = approveAdoptionOutcome;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
    chapterTitle: '灯',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(await readRel(created.root, adopted.chapter.file), '他把信折好，放进内袋，然后吹灭了灯。\n');
});

test('原选前章失效不静默换版：文件改动、索引改版、支线前进都只暂停', async () => {
  // 文件被改动
  const changed = await fixture('前章改动', [MAIN]);
  const begun = await changed.service.begin(changed.ctx, {});
  const draft = await changed.service.freezeDraft(changed.ctx, {
    continuationId: begun.continuationId,
    text: '他走出驿站，天色已经发白。',
  });
  assert.equal(draft.ok, true);
  await appendFile(join(changed.root, '正文', '第002章-来信.md'), '\n（作者后来补了一句。）', 'utf8');
  const indexBefore = await readRel(changed.root, '.writing/project.json');
  const afterChange = await changed.service.freezeDraft(changed.ctx, {
    continuationId: begun.continuationId,
    text: '他走出驿站，天色已经发白。他想起了那封信。',
  });
  assert.equal(afterChange.ok, false);
  assert.equal(afterChange.code, 'predecessor_invalidated');
  assert.equal(afterChange.reason, 'file_changed');
  assert.equal(await readRel(changed.root, '.writing/project.json'), indexBefore);
  const status = await changed.service.status(changed.ctx, { continuationId: begun.continuationId });
  assert.equal(status.continuation.status, 'suspended');
  assert.equal(status.predecessorStatus, 'invalidated');
  // 不能换到新版本上继续：旧任务保持暂停，没有自动接入新稿
  const adopt = await changed.service.adoptDraft(changed.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '天亮',
  });
  assert.equal(adopt.code, 'continuation_suspended');

  // 索引里前章被换成别的版本
  const revised = await fixture('前章改版', [MAIN]);
  const revisedBegin = await revised.service.begin(revised.ctx, {});
  const indexFile = join(revised.root, '.writing', 'project.json');
  const parsed = JSON.parse(await readRel(revised.root, '.writing/project.json'));
  parsed.chapters[1].revisionId = `sha256:${'0'.repeat(64)}`;
  await writeFile(indexFile, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
  const afterRevise = await revised.service.freezeDraft(revised.ctx, {
    continuationId: revisedBegin.continuationId,
    text: '他走出驿站。',
  });
  assert.equal(afterRevise.code, 'predecessor_invalidated');
  assert.equal(afterRevise.reason, 'revision_changed');

  // 支线接点前进（作者自己或别处又定稿了一章）
  const advanced = await fixture('接点前进', [MAIN]);
  const advancedBegin = await advanced.service.begin(advanced.ctx, {});
  const advancedIndex = JSON.parse(await readRel(advanced.root, '.writing/project.json'));
  const newChapterFile = '正文/第003章-旧账.md';
  await writeFile(join(advanced.root, '正文', '第003章-旧账.md'), '账本上的名字被划掉了。\n', 'utf8');
  const crypto = await import('node:crypto');
  const newText = '账本上的名字被划掉了。\n';
  advancedIndex.chapters.push({
    id: 'ch-main-003',
    branchId: 'main',
    order: 3,
    title: '旧账',
    file: newChapterFile,
    revisionId: `sha256:${crypto.createHash('sha256').update(newText, 'utf8').digest('hex')}`,
    origin: 'existing',
    adoptedAt: '2026-01-01T00:00:00.000Z',
  });
  await writeFile(join(advanced.root, '.writing', 'project.json'), `${JSON.stringify(advancedIndex, null, 2)}\n`, 'utf8');
  const afterAdvance = await advanced.service.freezeDraft(advanced.ctx, {
    continuationId: advancedBegin.continuationId,
    text: '账本上的名字被划掉了。他合上本子。',
  });
  assert.equal(afterAdvance.code, 'predecessor_invalidated');
  assert.equal(afterAdvance.reason, 'branch_advanced');
});

test('作者确认期间前章变化：提交前重新核对，不写半个正式定稿', async () => {
  const created = await fixture('确认期间改稿', [MAIN]);
  const begun = await beginMain(created);
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他推开门，雨已经停了。',
  });
  await reviewPass(created, begun, draft);
  const indexBefore = await readRel(created.root, '.writing/project.json');
  created.author.adoptionOutcome = async request => {
    await appendFile(join(created.root, '正文', '第002章-来信.md'), '\n（确认时作者又改了一句。）', 'utf8');
    return approveAdoptionOutcome(request);
  };
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '雨后',
  });
  assert.equal(adopted.ok, false);
  assert.equal(adopted.code, 'predecessor_invalidated');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore);
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
});

test('正式提交失败不留半个定稿：章节文件失败、索引失败都回滚并报失败', async () => {
  class InjectedWorkspace extends NodeFsWorkspace {
    constructor(root, failAt) {
      super(root);
      this.failAt = failAt;
    }

    async createFile(relPath, text) {
      if (this.failAt === 'chapter-write') return { ok: false, code: 'io', message: '注入的正文写入失败' };
      return super.createFile(relPath, text);
    }

    async replaceFile(relPath, text, expectedVersion) {
      if (this.failAt === 'index-write' && relPath.endsWith('project.json')) {
        return { ok: false, code: 'io', message: '注入的索引写入失败' };
      }
      return super.replaceFile(relPath, text, expectedVersion);
    }
  }

  async function prepared(failAt) {
    const created = await fixture(`提交失败-${failAt}`, [MAIN]);
    const begun = await beginMain(created);
    const draft = await created.service.freezeDraft(created.ctx, {
      continuationId: begun.continuationId,
      text: '他沿着河岸走了很久。\n直到天完全亮起来。',
    });
    await reviewPass(created, begun, draft);
    created.author.adoptionOutcome = approveAdoptionOutcome;
    const failing = { ...created.ctx, workspace: new InjectedWorkspace(created.root, failAt) };
    const indexBefore = await readRel(created.root, '.writing/project.json');
    const result = await created.service.adoptDraft(failing, {
      continuationId: begun.continuationId,
      draftId: draft.draftId,
      chapterTitle: '河岸',
    });
    const indexAfter = await readRel(created.root, '.writing/project.json');
    const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
    return { created, result, indexBefore, indexAfter, work };
  }

  const chapterFailure = await prepared('chapter-write');
  assert.equal(chapterFailure.result.ok, false);
  assert.equal(chapterFailure.result.code, 'commit_failed');
  assert.equal(chapterFailure.indexAfter, chapterFailure.indexBefore);
  assert.equal(chapterFailure.work.adoption, undefined);
  assert.deepEqual(await listRel(chapterFailure.created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);

  const indexFailure = await prepared('index-write');
  assert.equal(indexFailure.result.ok, false);
  assert.equal(indexFailure.result.code, 'commit_failed');
  assert.equal(indexFailure.indexAfter, indexFailure.indexBefore);
  assert.equal(indexFailure.work.adoption, undefined);
  assert.deepEqual(await listRel(indexFailure.created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
});

test('审核引用与故事状态依据必须原样出现在被审/被采用正文里', async () => {
  const created = await fixture('依据作品', [MAIN]);
  const begun = await beginMain(created);
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他把信压在柜台上。\n掌柜的脸色变了。',
  });
  const badQuote = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'blocked',
    summary: '引用不存在',
    findings: [{ severity: 'blocking', quote: '他没有说过这句话', note: '不在正文里' }],
  });
  assert.equal(badQuote.code, 'quote_not_found');
  const passWithBlocking = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '结论不一致',
    findings: [{ severity: 'blocking', quote: '掌柜的脸色变了。', note: '阻断项' }],
  });
  assert.equal(passWithBlocking.code, 'verdict_mismatch');
  await reviewPass(created, begun, draft);
  created.author.adoptionOutcome = approveAdoptionOutcome;
  const badBasis = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '柜台',
    stateChanges: [{ key: '掌柜态度', value: '转为警惕', basisQuote: '掌柜的笑了' }],
  });
  assert.equal(badBasis.code, 'state_basis_missing');
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 2);
  assert.equal(index.storyState.length, 0);
});

test('作品状态可恢复：列出任务、稿件版本、审核与试稿记录', async () => {
  const created = await fixture('状态作品', [MAIN]);
  const begun = await beginMain(created);
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他坐在门槛上等天亮。',
  });
  await reviewPass(created, begun, draft);
  await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
  });
  const project = await created.service.status(created.ctx, {});
  assert.equal(project.ok, true);
  assert.equal(project.kind, 'project');
  assert.equal(project.continuations.length, 1);
  const continuation = await created.service.status(created.ctx, {
    continuationId: begun.continuationId,
  });
  assert.equal(continuation.ok, true);
  assert.equal(continuation.kind, 'continuation');
  assert.equal(continuation.continuation.status, 'open');
  assert.equal(continuation.drafts.length, 1);
  assert.equal(continuation.drafts[0].review.verdict, 'pass');
  assert.equal(continuation.reviews.length, 1);
  assert.equal(continuation.previews.length, 1);
  assert.equal(continuation.predecessorStatus, 'valid');
});

test('采用期间并发冻结新版本：不得用旧授权覆盖新版本', async () => {
  const created = await fixture('并发采用作品', [MAIN]);
  const begun = await beginMain(created);
  const v1Text = '他推开门，外面站着一个人。';
  const v1 = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text: v1Text });
  await reviewPass(created, begun, v1);

  let releaseConfirm;
  const confirmStarted = new Promise(resolve => { created.author.adoptionOutcome = async request => {
    resolve();
    await new Promise(release => { releaseConfirm = release; });
    return approveAdoptionOutcome(request);
  }; });
  const adoptPromise = created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '并发',
  });
  await confirmStarted;

  // 作者确认期间，另一会话冻结了 v2（新版本、未审核）
  const v2 = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: `${v1Text}\n他又把门关上了。`,
  });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  releaseConfirm();
  const adopted = await adoptPromise;
  assert.equal(adopted.ok, false);
  assert.ok(['draft_not_current', 'review_missing'].includes(adopted.code), JSON.stringify(adopted));

  // 正式状态不变，工作记录保留 v2 且未被旧采用覆盖
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 2);
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.drafts.length, 2);
  assert.equal(work.adoption, undefined);
  assert.equal(work.continuation.status, 'open');
});

test('子目录作品：初始化、续写、采用都按作品根相对路径工作', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-sub-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await writeChapters(root, '作品/正文', { '第001章-起.md': '山门口，他在等一个人。' });
  const backend = createNodeLocalBackend({ root, now: createFixedClock().nowIso, idSeed: 0 });
  const author = new ScriptedAuthor();
  const service = new WritingService({ author, clock: backend.clock, ids: backend.ids, hasher: backend.hasher });
  const ctx = { sessionId: 'session-sub-1', workspace: backend.workspace };
  const init = await service.initProject(ctx, {
    projectDir: '作品',
    title: '子目录作品',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(init.ok, true, JSON.stringify(init));
  const index0 = JSON.parse(await readRel(root, '作品/.writing/project.json'));
  assert.equal(index0.chapters[0].file, '正文/第001章-起.md', '索引必须存作品内相对路径');
  const begun = await service.begin(ctx, { projectDir: '作品' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await service.freezeDraft(ctx, { projectDir: '作品', continuationId: begun.continuationId, text: '山门口的人走了进来。' });
  await service.reviewDraft(ctx, {
    projectDir: '作品',
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同一版本核对通过。',
    findings: [],
  });
  author.adoptionOutcome = approveAdoptionOutcome;
  const adopted = await service.adoptDraft(ctx, {
    projectDir: '作品',
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '来客',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.chapter.file, '正文/第002章-来客.md');
  const fileText = await readRel(root, '作品/正文/第002章-来客.md');
  const { createHash } = await import('node:crypto');
  assert.equal(
    adopted.chapter.revisionId,
    `sha256:${createHash('sha256').update(fileText, 'utf8').digest('hex')}`,
  );
  const next = await service.begin(ctx, { projectDir: '作品' });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.predecessor.chapterId, adopted.chapter.chapterId);

  // 省略 projectDir、用工作区相对路径直指子作品已登记正文：仍必须按真实文件身份拦截
  const bypass = await service.writeMaterial(ctx, { path: '作品/正文/第001章-起.md', text: '覆盖。' });
  assert.equal(bypass.ok, false);
  assert.equal(bypass.code, 'formal_path_protected');
  // 大小写变体的 .writing 目录同样拦截
  const caseState = await service.writeMaterial(ctx, { path: '.WRITING/project.json', text: '{}' });
  assert.equal(caseState.ok, false);
  assert.equal(caseState.code, 'formal_path_protected');
});

test('采用从创建正文到登记索引之间：材料写入不能替换新章', async () => {
  const created = await fixture('登记窗口作品', [MAIN]);
  const begun = await beginMain(created);
  const v1Text = '他推开门，门外站着一个人。';
  const v1 = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text: v1Text });
  await reviewPass(created, begun, v1);
  created.author.adoptionOutcome = approveAdoptionOutcome;

  const materialBackend = createNodeLocalBackend({ root: created.root, now: createFixedClock().nowIso, idSeed: 200 });
  const materialService = new WritingService({
    author: created.author,
    clock: materialBackend.clock,
    ids: materialBackend.ids,
    hasher: materialBackend.hasher,
  });
  const materialCtx = { sessionId: 'session-material', workspace: materialBackend.workspace };

  let materialPromise;
  class HookWorkspace extends NodeFsWorkspace {
    async createFile(relPath, text) {
      const result = await super.createFile(relPath, text);
      // 在“正文文件已创建、索引尚未登记”的窗口里发起材料写入
      if (!materialPromise && relPath.includes('第003章')) {
        materialPromise = materialService.writeMaterial(materialCtx, { path: relPath, text: '未经审核的覆盖。' });
      }
      return result;
    }
  }
  const adoptCtx = { ...created.ctx, workspace: new HookWorkspace(created.root) };
  const adopted = await created.service.adoptDraft(adoptCtx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '窗口',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  const material = await materialPromise;
  assert.equal(material.ok, false);
  assert.equal(material.code, 'formal_path_protected');
  // 登记版本必须等于实际写入的审核正文
  assert.equal(await readRel(created.root, adopted.chapter.file), `${v1Text}\n`);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  const { createHash } = await import('node:crypto');
  const fileText = await readRel(created.root, adopted.chapter.file);
  assert.equal(
    index.chapters.find(c => c.id === adopted.chapter.chapterId).revisionId,
    `sha256:${createHash('sha256').update(fileText, 'utf8').digest('hex')}`,
  );
  const next = await created.service.begin(created.ctx, {});
  assert.equal(next.ok, true, JSON.stringify(next));
});

test('Windows 大小写不同的工作区路径：同一任务仍串行，不允许旧版并发定稿', async () => {
  if (process.platform !== 'win32') return;
  const created = await fixture('大小写并发作品', [MAIN]);
  const begun = await beginMain(created);
  const v1 = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他推开门，外面没有人。',
  });
  await reviewPass(created, begun, v1);
  const altBackend = createNodeLocalBackend({ root: created.root.toUpperCase(), now: createFixedClock().nowIso, idSeed: 100 });
  const altService = new WritingService({
    author: created.author,
    clock: altBackend.clock,
    ids: altBackend.ids,
    hasher: altBackend.hasher,
  });
  const altCtx = { sessionId: 'session-alt-case', workspace: altBackend.workspace };
  let release;
  const started = new Promise(resolve => {
    created.author.adoptionOutcome = async request => {
      resolve();
      await new Promise(done => { release = done; });
      return approveAdoptionOutcome(request);
    };
  });
  const adoptPromise = created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '大小写',
  });
  await started;
  // 另一条仅大小写不同的工作区路径冻结 v2
  const v2 = await altService.freezeDraft(altCtx, {
    continuationId: begun.continuationId,
    text: '他推开门，外面没有人。\n风从门缝里进来。',
  });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  release();
  const adopted = await adoptPromise;
  assert.equal(adopted.ok, false);
  assert.ok(['draft_not_current', 'review_missing', 'work_conflict'].includes(adopted.code), JSON.stringify(adopted));
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.drafts.length, 2);
  assert.equal(work.adoption, undefined);
});

test('多支线时模型传 branchId 不能跳过作者选择', async () => {
  const created = await fixture('模型代选作品', [MAIN, SIDE]);
  created.author.branchOutcome = { kind: 'declined', reason: 'no_answer' };
  const begun = await created.service.begin(created.ctx, { branchId: 'main' });
  assert.equal(begun.ok, false);
  assert.equal(begun.code, 'needs_author_choice');
  assert.equal(created.author.branchQuestions.length, 1, '必须询问作者，不能按模型参数代选');
});

test('另一会话的试稿不算作者已看：采用确认必须如实标注', async () => {
  const created = await fixture('跨会话试稿作品', [MAIN]);
  const begun = await beginMain(created);
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '他在渡口坐了一夜。',
  });
  await reviewPass(created, begun, draft);
  const previewed = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
  });
  assert.equal(previewed.ok, true);
  created.author.adoptionOutcome = { kind: 'declined', reason: 'selected_decline' };
  const otherSession = { ...created.ctx, sessionId: 'session-other' };
  const adopted = await created.service.adoptDraft(otherSession, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '渡口',
  });
  assert.equal(adopted.code, 'authorization_declined');
  assert.equal(created.author.adoptionQuestions.at(-1).previewed, false, '跨会话试稿不能宣称作者已看过');
});

test('作者材料写入边界：已登记正文与 .writing 不可直接写，普通材料可写', async () => {
  const created = await fixture('材料边界作品', [MAIN]);
  const registered = await created.service.writeMaterial(created.ctx, {
    path: '正文/第001章-雨夜.md',
    text: '覆盖正文。',
  });
  assert.equal(registered.ok, false);
  assert.equal(registered.code, 'formal_path_protected');
  const state = await created.service.writeMaterial(created.ctx, { path: '.writing/project.json', text: '{}' });
  assert.equal(state.ok, false);
  assert.equal(state.code, 'formal_path_protected');
  const createdMaterial = await created.service.writeMaterial(created.ctx, { path: '资料/人物.md', text: '许不平。' });
  assert.equal(createdMaterial.ok, true, JSON.stringify(createdMaterial));
  assert.equal(await readRel(created.root, '资料/人物.md'), '许不平。');
  const edited = await created.service.editMaterial(created.ctx, {
    path: '资料/人物.md',
    oldString: '许不平。',
    newString: '沈砚。',
  });
  assert.equal(edited.ok, true, JSON.stringify(edited));
  const deleted = await created.service.deleteMaterial(created.ctx, { path: '资料/人物.md' });
  assert.equal(deleted.ok, true, JSON.stringify(deleted));
});

test('项目与任务标识防御：越界项目目录和伪造任务 id 都被拒绝', async () => {
  const created = await fixture('路径作品', [MAIN]);
  const outside = await created.service.begin(created.ctx, { projectDir: '../outside' });
  assert.equal(outside.ok, false);
  assert.equal(outside.code, 'invalid_project_dir');
  const traversal = await created.service.status(created.ctx, { continuationId: '../project' });
  assert.equal(traversal.ok, false);
  assert.equal(traversal.code, 'invalid_continuation_id');
  const missing = await created.service.freezeDraft(created.ctx, {
    continuationId: 'cont-does-not-exist',
    text: '无关正文。',
  });
  assert.equal(missing.code, 'continuation_not_found');
  const reinit = await created.service.initProject(created.ctx, {
    title: '重复登记',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
  });
  assert.equal(reinit.code, 'project_exists');
});

test('离线集成链路：冻结稿 → 试稿引用 → 作者卡片点击证据 → 正式采用同一版', async () => {
  const created = await fixture('卡片链路作品', [MAIN]);
  const begun = await beginMain(created);
  const text = '他推开门，门外没有人。\n风从门缝里进来。';
  const frozen = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  await reviewPass(created, begun, frozen);
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '门外的风',
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.text, text, '试稿引用必须对应冻结正文原文');

  const card = createCardActionAuthorization({ callId: 'call_card_chain_1', previewId: preview.previewId });
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: card,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));

  // 落盘正文必须逐字等于作者看到的那一版冻结稿（只多结尾换行）
  const fileText = await readRel(created.root, adopted.chapter.file);
  assert.equal(fileText, `${text}\n`);
  const hash = `sha256:${createHash('sha256').update(fileText, 'utf8').digest('hex')}`;
  assert.equal(hash, adopted.chapter.revisionId);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.find(chapter => chapter.id === adopted.chapter.chapterId).revisionId, hash);

  const work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.adoption.draftId, frozen.draftId);
  assert.equal(work.adoption.previewId, preview.previewId);
  assert.equal(work.adoption.authorization.channel, 'action_card');
  assert.equal(work.adoption.authorization.callId, card.callId);
  assert.equal(work.adoption.authorization.previewId, preview.previewId);
  assert.equal(work.adoption.authorization.via, 'host-authenticated-user-action');
  assert.equal(work.adoption.reviewId, preview.reviewId);
});

test('离线集成反例：换稿后的旧卡、其他会话的试稿、并发双击都不能产生第二个定稿', async () => {
  // 换稿后旧卡：v2 冻结后，v1 的卡片点击不能定稿
  const created = await fixture('旧卡作品', [MAIN]);
  const begun = await beginMain(created);
  const v1 = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text: '第一版。' });
  assert.equal(v1.ok, true, JSON.stringify(v1));
  await reviewPass(created, begun, v1);
  const p1 = await created.service.previewDraft(created.ctx, { continuationId: begun.continuationId, draftId: v1.draftId, chapterTitle: '旧卡' });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const v2 = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text: '第二版。' });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  await reviewPass(created, begun, v2);
  const oldCard = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: v1.draftId,
    chapterTitle: '旧卡',
    cardAuthorization: createCardActionAuthorization({ callId: 'call_old', previewId: p1.previewId }),
  });
  assert.equal(oldCard.ok, false);
  assert.ok(['draft_not_current', 'preview_not_current'].includes(oldCard.code), JSON.stringify(oldCard));
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);

  const p2 = await created.service.previewDraft(created.ctx, { continuationId: begun.continuationId, draftId: v2.draftId, chapterTitle: '并发' });
  assert.equal(p2.ok, true, JSON.stringify(p2));

  // 其他会话拿本会话的试稿引用：不能定稿
  const otherCtx = { ...created.ctx, sessionId: 'session-other-card' };
  const otherCard = await created.service.adoptDraft(otherCtx, {
    continuationId: begun.continuationId,
    draftId: v2.draftId,
    chapterTitle: '并发',
    cardAuthorization: createCardActionAuthorization({ callId: 'call_other', previewId: p2.previewId }),
  });
  assert.equal(otherCard.ok, false);
  assert.equal(otherCard.code, 'preview_not_current');

  // 并发双击同一张卡：只提交一次
  const card = createCardActionAuthorization({ callId: 'call_double', previewId: p2.previewId });
  const [a, b] = await Promise.all([
    created.service.adoptDraft(created.ctx, { continuationId: begun.continuationId, draftId: v2.draftId, chapterTitle: '并发', cardAuthorization: card }),
    created.service.adoptDraft(created.ctx, { continuationId: begun.continuationId, draftId: v2.draftId, chapterTitle: '并发', cardAuthorization: card }),
  ]);
  assert.equal([a, b].filter(result => result.ok).length, 1, JSON.stringify([a, b]));
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md', '第003章-并发.md']);
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.chapters.length, 3);
});

test('卡片路径反例：重新审核后的旧卡、伪造授权字段、提交失败都不能留下定稿', async () => {
  // 1) 同一正文重新审核：旧卡绑定的是旧 reviewId，不能带着新审核定稿
  const created = await fixture('审核绑定作品', [MAIN]);
  const begun = await beginMain(created);
  const text = '他推开门，门外没有人。';
  const draft = await created.service.freezeDraft(created.ctx, { continuationId: begun.continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  await reviewPass(created, begun, draft);
  const p1 = await created.service.previewDraft(created.ctx, { continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '旧审核卡' });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const reReview = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同一正文重新审核一次。',
    findings: [],
  });
  assert.equal(reReview.ok, true, JSON.stringify(reReview));
  const oldCard = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '旧审核卡',
    cardAuthorization: createCardActionAuthorization({ callId: 'call_review_old', previewId: p1.previewId }),
  });
  assert.equal(oldCard.ok, false);
  assert.equal(oldCard.code, 'review_not_current');
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
  let work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.adoption, undefined);

  // 2) 伪造的“完整授权字段”（普通 JSON 对象，没有 Host 品牌）：不能写盘
  const p2 = await created.service.previewDraft(created.ctx, { continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '旧审核卡' });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const forged = {
    callId: 'call_forged',
    previewId: p2.previewId,
    phase: 'author_verified',
    via: 'host-authenticated-user-action',
  };
  const forgedResult = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '伪造授权',
    cardAuthorization: forged,
  });
  assert.equal(forgedResult.ok, false);
  assert.equal(forgedResult.code, 'authorization_unavailable');
  assert.deepEqual(await listRel(created.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
  work = JSON.parse(await readRel(created.root, `.writing/work/${begun.continuationId}.json`));
  assert.equal(work.adoption, undefined);

  // 3) 卡片路径提交失败：不报成功，不留半定稿，工作记录没有 adoption
  class CardFailWorkspace extends NodeFsWorkspace {
    async replaceFile(relPath, content, expectedVersion) {
      if (relPath.endsWith('project.json')) return { ok: false, code: 'io', message: '注入的索引写入失败' };
      return super.replaceFile(relPath, content, expectedVersion);
    }
  }
  const failing = await fixture('卡片提交失败', [MAIN]);
  const failingBegun = await beginMain(failing);
  const failingDraft = await failing.service.freezeDraft(failing.ctx, { continuationId: failingBegun.continuationId, text: '他沿着河岸走。' });
  await reviewPass(failing, failingBegun, failingDraft);
  const failingPreview = await failing.service.previewDraft(failing.ctx, { continuationId: failingBegun.continuationId, draftId: failingDraft.draftId, chapterTitle: '提交失败' });
  assert.equal(failingPreview.ok, true, JSON.stringify(failingPreview));
  const indexBefore = await readRel(failing.root, '.writing/project.json');
  const failingCtx = { ...failing.ctx, workspace: new CardFailWorkspace(failing.root) };
  const commitFailure = await failing.service.adoptDraft(failingCtx, {
    continuationId: failingBegun.continuationId,
    draftId: failingDraft.draftId,
    chapterTitle: '提交失败',
    cardAuthorization: createCardActionAuthorization({ callId: 'call_fail', previewId: failingPreview.previewId }),
  });
  assert.equal(commitFailure.ok, false);
  assert.equal(commitFailure.code, 'commit_failed');
  assert.equal(await readRel(failing.root, '.writing/project.json'), indexBefore);
  assert.deepEqual(await listRel(failing.root, '正文'), ['第001章-雨夜.md', '第002章-来信.md']);
  const failingWork = JSON.parse(await readRel(failing.root, `.writing/work/${failingBegun.continuationId}.json`));
  assert.equal(failingWork.adoption, undefined);
});
