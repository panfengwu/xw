/**
 * 跨章故事记录测试共用夹具：走真实服务完成一章的冻结、同版审核、试稿与采用。
 * 只用于临时工作区，不碰正式作品。
 */

import assert from 'node:assert/strict';

export function approve(request) {
  return {
    kind: 'confirmed',
    askedDraftId: request.draft.draftId,
    askedTextSha256: request.draft.textSha256,
    question: { questionId: 'adoption', selected: ['采用该版'] },
  };
}

/** 走完一章：读回前章 → 冻结 → 同版审核 → 试稿（带采用计划）→ 作者确认采用。 */
export async function adoptNext(created, { title, text, stateChanges = [], knowledgeChanges = [], relationshipChanges = [] }) {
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
    knowledgeChanges,
    relationshipChanges,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  created.author.adoptionOutcome = approve;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: title,
    stateChanges,
    knowledgeChanges,
    relationshipChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  return { begun, draft, review, preview, adopted };
}

/** 开下一个续写任务，只为取得查询范围或继续写，不自动写稿。 */
export async function openNext(created) {
  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  return begun;
}
