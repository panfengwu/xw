/**
 * 跨章故事记录：有据可记、写前查得到、久悬查得回。
 *
 * 这些测试只走真实服务与临时工作区：记录必须随正式采用一起落盘，查询只读，
 * 后文没写归还或兑现时不会自动结清。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture, readRel } from './support/fixtures.mjs';
import {
  applyStoryChanges,
  deriveStoryState,
  parseProjectIndex,
  planAdoption,
} from '../dist/index.js';

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;
const HASH_C = `sha256:${'c'.repeat(64)}`;

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

async function fixture(title, branches) {
  const created = await createFixture({ title, branches });
  cleanups.push(created.cleanup);
  return created;
}

function approve(request) {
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
    '第001章-雨夜.md': '雨下了一整夜。\n他推开驿站的木门，看见掌柜正把一封信压进柜台下面。',
    '第002章-来信.md': '信是写给城南药铺的。\n他把信重新封好，决定天亮再走。',
  },
};

const SIDE = {
  id: 'side',
  title: '支线',
  dir: '支线稿',
  chapters: {
    '第001章-旁支.md': '另一条路上，马车陷进了泥里。\n车夫蹲下去看轮子。',
  },
};

/** 走完一章：读回前章 → 冻结 → 同版审核 → 试稿（带采用计划）→ 作者确认采用。 */
async function adoptNext(created, { title, text, stateChanges = [] }) {
  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text,
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '这一版与审核正文一致，可以请作者确认。',
    findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: title,
    stateChanges,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  created.author.adoptionOutcome = approve;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: title,
    stateChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  return { begun, draft, review, preview, adopted };
}

/** 开下一个续写任务，只为取得查询范围，不写稿。 */
async function openNext(created) {
  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  return begun;
}

test('物件现状追加变化：归属不被覆盖，持有人变化留历史；承诺隔多章仍查得回，正文写了兑现才结清', async () => {
  const created = await fixture('故事记录主线', [MAIN]);

  const first = await adoptNext(created, {
    title: '石仓',
    text: '阿禾把石仓钥匙收进布包。\n她对顾遥说：“三日内，我把药送到渡口。”',
    stateChanges: [
      {
        kind: 'holding',
        subject: '石仓钥匙',
        subjectKind: 'item',
        owner: '林家',
        holder: '阿禾',
        usable: 'conditional',
        condition: '开仓须族长点头',
        state: '阿禾把钥匙收进贴身布包',
        basisQuote: '阿禾把石仓钥匙收进布包。',
      },
      {
        kind: 'promise',
        promiseKind: 'promise',
        promisor: '阿禾',
        promisee: '顾遥',
        content: '三日内把药送到渡口',
        terms: '三日内',
        basisQuote: '三日内，我把药送到渡口。',
      },
    ],
  });
  assert.ok(first.adopted.storyRecordIds?.length === 2);

  // 写前按本场人物和物件查：能分清归谁、在谁手里、能不能用。
  const fourth = await openNext(created);
  const scene = await created.service.queryStoryRecords(created.ctx, {
    continuationId: fourth.continuationId,
    scope: 'scene',
    people: ['阿禾'],
    things: ['石仓钥匙'],
  });
  assert.equal(scene.ok, true, JSON.stringify(scene));
  assert.equal(scene.holdings.length, 1);
  const key = scene.holdings[0];
  assert.equal(key.subject, '石仓钥匙');
  assert.equal(key.owner.value, '林家');
  assert.equal(key.holder.value, '阿禾');
  assert.equal(key.usable.value, 'conditional');
  assert.equal(key.condition.value, '开仓须族长点头');
  assert.equal(scene.promises.length, 1);
  assert.equal(scene.promises[0].status, 'open');
  assert.equal(scene.promises[0].promisor, '阿禾');
  assert.equal(scene.promises[0].promisee, '顾遥');
  assert.match(scene.promises[0].since.quote, /三日内/u);

  // 第二场只转手，不改归属和条件；旧值不能被新记录覆盖。
  const second = await adoptNext(created, {
    title: '转手',
    text: '阿禾把石仓钥匙交给顾遥。',
    stateChanges: [{
      kind: 'holding',
      recordId: key.recordId,
      holder: '顾遥',
      state: '阿禾把钥匙交给顾遥',
      basisQuote: '阿禾把石仓钥匙交给顾遥。',
    }],
  });
  assert.equal(second.adopted.storyStateKeys.includes('石仓钥匙'), true);

  // 隔几章不碰这条承诺；久悬查询仍能按最早留下排出来。
  await adoptNext(created, { title: '空过一', text: '夜里没有别的事。' });
  await adoptNext(created, { title: '空过二', text: '第二天仍旧下雨。' });
  const seventh = await openNext(created);
  const pending = await created.service.queryStoryRecords(created.ctx, {
    continuationId: seventh.continuationId,
    scope: 'pending',
    people: ['阿禾'],
  });
  assert.equal(pending.ok, true, JSON.stringify(pending));
  assert.equal(pending.promises.length, 1);
  assert.equal(pending.promises[0].status, 'open');
  assert.equal(pending.promises[0].openForChapters, 3, '承诺在第 3 章留下，当前前章是第 6 章');

  const history = await created.service.queryStoryRecords(created.ctx, {
    continuationId: seventh.continuationId,
    scope: 'history',
    things: ['石仓钥匙'],
    includeHistory: true,
  });
  assert.equal(history.ok, true, JSON.stringify(history));
  assert.equal(history.holdings.length, 1);
  assert.equal(history.holdings[0].holder.value, '顾遥');
  assert.equal(history.holdings[0].owner.value, '林家', '没有写归还，归属不能被覆盖');
  assert.equal(history.holdings[0].usable.value, 'conditional', '没有写条件变化，原条件仍在');
  assert.equal(history.holdings[0].history.length, 2);
  assert.equal(history.holdings[0].history[0].changes.holder, '阿禾');
  assert.equal(history.holdings[0].history[1].changes.holder, '顾遥');

  // 后文没写兑现，仍是未了结；写到兑现才追加结清事件。
  await adoptNext(created, { title: '空过三', text: '雨声一直没停。' });
  const beforeFulfilled = await created.service.queryStoryRecords(created.ctx, {
    continuationId: (await openNext(created)).continuationId,
    scope: 'pending',
  });
  assert.equal(beforeFulfilled.promises.length, 1, '没有正文兑现证据时不能自动结清');
  const promiseId = beforeFulfilled.promises[0].recordId;

  await adoptNext(created, {
    title: '渡口',
    text: '顾遥把药包放在渡口的石墩上。',
    stateChanges: [{
      kind: 'promise',
      recordId: promiseId,
      status: 'fulfilled',
      doneBy: '顾遥',
      note: '药已经送到渡口',
      basisQuote: '顾遥把药包放在渡口的石墩上。',
    }],
  });
  const ninth = await openNext(created);
  const afterPending = await created.service.queryStoryRecords(created.ctx, {
    continuationId: ninth.continuationId,
    scope: 'pending',
  });
  assert.equal(afterPending.ok, true, JSON.stringify(afterPending));
  assert.equal(afterPending.promises.length, 0, '正文写了兑现后才不再列出未了结');

  const afterHistory = await created.service.queryStoryRecords(created.ctx, {
    continuationId: ninth.continuationId,
    scope: 'history',
    matters: ['药'],
    includeHistory: true,
  });
  assert.equal(afterHistory.promises.length, 1);
  assert.equal(afterHistory.promises[0].status, 'fulfilled');
  assert.equal(afterHistory.promises[0].doneBy, '顾遥');
  assert.equal(afterHistory.promises[0].history.length, 2);
  assert.equal(afterHistory.promises[0].history[0].status, 'open');
  assert.equal(afterHistory.promises[0].history[1].status, 'fulfilled');

  // 正式索引保留追加式事件，旧值仍在；storyState 只是最新投影。
  const index = JSON.parse(await readRel(created.root, '.writing/project.json'));
  assert.equal(index.version, 4);
  assert.equal(index.storyRecords.filter(record => record.kind === 'holding').length, 2);
  assert.equal(index.storyRecords.filter(record => record.kind === 'promise').length, 2);
  assert.equal(index.storyState.find(entry => entry.key === '石仓钥匙').value, '阿禾把钥匙交给顾遥');
});

test('写前查询按支线和前章截断，不把别支或后文提前带进来', async () => {
  const created = await fixture('故事记录分支', [MAIN, SIDE]);
  created.author.branchOutcome = { kind: 'chosen', chapterId: 'ch-main-002' };
  const mainStart = await created.service.begin(created.ctx, {});
  assert.equal(mainStart.ok, true, JSON.stringify(mainStart));
  assert.equal(mainStart.branch.id, 'main');
  // 直接在主线上采用一章，记下物件记录。
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: mainStart.continuationId,
    text: '阿禾把钥匙挂在门后。',
  });
  await created.service.reviewDraft(created.ctx, {
    continuationId: mainStart.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  created.author.adoptionOutcome = approve;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: mainStart.continuationId,
    draftId: draft.draftId,
    chapterTitle: '挂钥匙',
    stateChanges: [{
      kind: 'holding',
      subject: '石仓钥匙',
      subjectKind: 'item',
      holder: '阿禾',
      state: '钥匙挂在门后',
      basisQuote: '阿禾把钥匙挂在门后。',
    }],
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));

  // 换到支线：支线的当前前章早于主线新章，不应看到主线的新记录。
  created.author.branchOutcome = { kind: 'chosen', chapterId: 'ch-side-001' };
  const side = await created.service.begin(created.ctx, {});
  assert.equal(side.ok, true, JSON.stringify(side));
  assert.equal(side.branch.id, 'side');
  const sideScene = await created.service.queryStoryRecords(created.ctx, {
    continuationId: side.continuationId,
    scope: 'scene',
    things: ['石仓钥匙'],
  });
  assert.equal(sideScene.ok, true, JSON.stringify(sideScene));
  assert.equal(sideScene.holdings.length, 0, '别的支线记录不能带进本场');

  // 明确查全部时，作者视图仍能看到这条记录。
  const all = await created.service.queryStoryRecords(created.ctx, { scope: 'all', things: ['石仓钥匙'] });
  assert.equal(all.ok, true, JSON.stringify(all));
  assert.equal(all.holdings.length, 1);
  assert.equal(all.holdings[0].holder.value, '阿禾');
});

test('没有原句依据、缺主体或引用不存在的记录时不写入', async () => {
  const created = await fixture('故事记录校验', [MAIN]);
  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '阿禾把钥匙收进袖子。',
  });
  await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const indexBefore = await readRel(created.root, '.writing/project.json');

  const missingQuote = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '校验',
    stateChanges: [{
      kind: 'holding',
      subject: '钥匙',
      state: '收进袖子',
      basisQuote: '这句话不在正文里',
    }],
  });
  assert.equal(missingQuote.ok, false);
  assert.equal(missingQuote.code, 'state_basis_missing');

  const noSubject = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '校验',
    stateChanges: [{
      kind: 'holding',
      state: '收进袖子',
      basisQuote: '阿禾把钥匙收进袖子。',
    }],
  });
  assert.equal(noSubject.ok, false);
  assert.equal(noSubject.code, 'invalid_state_change');

  const missingRecord = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '校验',
    stateChanges: [{
      kind: 'promise',
      recordId: 'not-exist',
      status: 'fulfilled',
      basisQuote: '阿禾把钥匙收进袖子。',
    }],
  });
  assert.equal(missingRecord.ok, false);
  assert.equal(missingRecord.code, 'story_record_not_found');
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore, '拒绝时不能写正式索引');
});

test('旧索引 storyState 迁移成追加记录；同名主体在不同支线不自动接链', () => {
  const legacy = {
    version: 1,
    projectId: 'proj-1',
    title: '旧作品',
    branches: [
      { id: 'main', title: '主线', dir: '正文' },
      { id: 'side', title: '支线', dir: '支线稿' },
    ],
    chapters: [
      { id: 'ch-main-001', branchId: 'main', order: 1, title: '第一章', file: '正文/第001章.md', revisionId: HASH_A, origin: 'existing', adoptedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'ch-side-001', branchId: 'side', order: 1, title: '旁支', file: '支线稿/第001章.md', revisionId: HASH_B, origin: 'existing', adoptedAt: '2026-01-01T00:00:00.000Z' },
    ],
    storyState: [
      { key: '石仓钥匙', value: '在阿禾手里', basis: { chapterId: 'ch-main-001', revisionId: HASH_A, quote: '阿禾拿着钥匙。' } },
      { key: '石仓钥匙', value: '交给顾遥', basis: { chapterId: 'ch-main-001', revisionId: HASH_A, quote: '她把钥匙递给顾遥。' } },
    ],
  };
  const parsed = parseProjectIndex(legacy);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.equal(parsed.index.version, 4);
  assert.equal(parsed.index.storyRecords.length, 2);
  assert.equal(parsed.index.storyRecords[1].previousRecordId, parsed.index.storyRecords[0].recordId);
  assert.equal(parsed.index.storyState[0].value, '交给顾遥');

  // 同一 subject 在另一支线没有 recordId 时另起一条链，不接主线。
  const applied = applyStoryChanges(
    parsed.index.storyRecords,
    [{
      kind: 'holding',
      subject: '石仓钥匙',
      holder: '车夫',
      state: '支线里的钥匙在车夫手里',
      basisQuote: '车夫拿着钥匙。',
    }],
    { chapterId: 'ch-side-001', revisionId: HASH_B, quote: '车夫拿着钥匙。' },
    'side',
    () => 'side-holding-1',
  );
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const holdings = applied.records.filter(record => record.kind === 'holding');
  assert.equal(holdings.filter(record => record.branchId === 'side').length, 1);
  assert.equal(holdings.filter(record => record.branchId === 'side')[0].previousRecordId, undefined);
  assert.equal(deriveStoryState(applied.records).length, 1, '旧投影按同名汇总，只作兼容视图');
});

test('提交计划保留追加历史：同一主体第二次变化不会覆盖第一次', () => {
  const base = {
    version: 4,
    projectId: 'proj-1',
    title: '测试作品',
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{
      id: 'ch-main-001', branchId: 'main', order: 1, title: '第一章',
      file: '正文/第001章.md', revisionId: HASH_A, origin: 'existing', adoptedAt: '2026-01-01T00:00:00.000Z',
    }],
    storyRecords: [],
    storyState: [],
  };
  const plan = planAdoption(base, {
    branchId: 'main',
    predecessorChapterId: 'ch-main-001',
    chapterId: 'chapter-2',
    chapterTitle: '第二次',
    draftText: '阿禾把钥匙交给顾遥。',
    chapterRevisionId: HASH_C,
    nowIso: '2026-01-02T00:00:00.000Z',
    stateChanges: [{
      kind: 'holding',
      subject: '石仓钥匙',
      holder: '顾遥',
      state: '交给顾遥',
      basisQuote: '阿禾把钥匙交给顾遥。',
    }],
  });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.equal(plan.nextIndex.storyRecords.length, 1);
  assert.equal(plan.nextIndex.storyState[0].value, '交给顾遥');
  assert.equal(plan.nextIndex.storyState[0].basis.chapterId, 'chapter-2');
});

test('正式索引能读回完整故事记录；坏记录被拒绝', async () => {
  const created = await fixture('故事记录索引', [MAIN]);
  await adoptNext(created, {
    title: '记一笔',
    text: '阿禾把钥匙收进布包。',
    stateChanges: [{
      kind: 'holding',
      subject: '钥匙',
      holder: '阿禾',
      state: '收进布包',
      basisQuote: '阿禾把钥匙收进布包。',
    }],
  });
  const indexPath = join(created.root, '.writing', 'project.json');
  const raw = JSON.parse(await readFile(indexPath, 'utf8'));
  assert.equal(raw.version, 4);
  assert.equal(raw.storyRecords.length, 1);
  assert.equal(raw.storyRecords[0].branchId, 'main');
  assert.equal(raw.storyState[0].key, '钥匙');

  raw.storyRecords[0].subject = '';
  assert.equal(parseProjectIndex(raw).ok, false);
});
