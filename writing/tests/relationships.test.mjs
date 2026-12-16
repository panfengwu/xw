/**
 * 关系变化第一版：甲替乙担责不是关系变化；乙知道后开始信任甲只记一个方向；
 * 甲不知道时角色视图完全看不到，也不出现隐藏计数；后来获知另加事件，不回填旧接点。
 */

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';
import { adoptNext, approve, openNext } from './support/story-fixtures.mjs';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

async function fixture(title) {
  const created = await createFixture({
    title,
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-风起.md': '渡口起了风。',
        '第002章-夜谈.md': '夜里有人提起药铺的账。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

async function writerQuery(created, continuationId) {
  const result = await created.service.queryRelationships(created.ctx, {
    continuationId,
    view: 'writer',
    includeHistory: true,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

async function characterQuery(created, continuationId, holder) {
  const result = await created.service.queryRelationships(created.ctx, {
    continuationId,
    view: 'character',
    holder,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

test('knownByTarget=unknown：目标角色同样完全看不到，也不出现隐藏计数；主写手能看到原因', async () => {
  const created = await fixture('关系获知未知');
  const text = '乙对甲起了疑心，但没让甲知道。';
  await adoptNext(created, {
    title: '疑心',
    text,
    relationshipChanges: [{
      holder: '乙',
      target: '甲',
      aspect: 'resentment',
      change: '对甲起了疑心',
      cause: '药钱的事',
      knownByTarget: 'unknown',
      basisQuote: text,
    }],
  });
  const q = await openNext(created);
  const writer = await writerQuery(created, q.continuationId);
  assert.equal(writer.relationships.length, 1);
  assert.equal(writer.relationships[0].targetView, 'hidden');
  assert.equal(writer.relationships[0].targetHiddenReason, 'target_awareness_unknown');

  const a = await characterQuery(created, q.continuationId, '甲');
  assert.equal(a.relationships.length, 0);
  assert.equal(a.counts.hiddenFromTarget, undefined);
  assert.ok(!JSON.stringify(a).includes('hidden'));
  const b = await characterQuery(created, q.continuationId, '乙');
  assert.equal(b.relationships.length, 1);
  assert.equal(b.relationships[0].direction, 'self');
});

test('目标知道一点不等于知道整层关系：角色只拿“这次的账交给你记”，不拿私下原因、targetKnown 或 trust 标签', async () => {
  const created = await fixture('知道一点');
  const text = '乙对甲说：“这次的账交给你记。”';
  await adoptNext(created, {
    title: '交账',
    text,
    relationshipChanges: [{
      holder: '乙',
      target: '甲',
      aspect: 'trust',
      change: '开始信任甲',
      cause: '乙以为甲救了妹妹',
      knownByTarget: 'yes',
      targetKnown: '乙以为甲救了妹妹，才肯信他',
      targetPerception: '这次的账交给你记',
      basisQuote: '乙对甲说：“这次的账交给你记。”',
    }],
  });
  const q = await openNext(created);

  const writer = await writerQuery(created, q.continuationId);
  assert.equal(writer.relationships.length, 1);
  assert.equal(writer.relationships[0].aspect, 'trust');
  assert.equal(writer.relationships[0].cause, '乙以为甲救了妹妹');
  assert.equal(writer.relationships[0].targetKnown, '乙以为甲救了妹妹，才肯信他');
  assert.equal(writer.relationships[0].targetView, 'visible');

  const a = await characterQuery(created, q.continuationId, '甲');
  assert.equal(a.relationships.length, 1);
  assert.equal(a.relationships[0].direction, 'incoming');
  assert.equal(a.relationships[0].perception, '这次的账交给你记');
  assert.equal(a.relationships[0].aspect, undefined);
  assert.equal(a.relationships[0].known, undefined);
  assert.equal(a.relationships[0].cause, undefined);
  assert.equal(a.relationships[0].change, undefined);
  const json = JSON.stringify(a);
  assert.ok(!json.includes('救了妹妹'), '私下原因不能发给甲');
  assert.ok(!json.includes('targetKnown'));
  assert.ok(!json.includes('trust'));
  assert.ok(!json.includes('信任'));
});

test('knownByTarget=yes 但缺 targetPerception：目标角色不出这条，也不提示有记录被藏', async () => {
  const created = await fixture('缺感知');
  const text = '甲知道乙开始信任他，但乙没有当面说。';
  await adoptNext(created, {
    title: '没说出口',
    text,
    relationshipChanges: [{
      holder: '乙',
      target: '甲',
      aspect: 'trust',
      change: '开始信任甲',
      cause: '甲救了她妹妹',
      knownByTarget: 'yes',
      targetKnown: '乙开始信任甲',
      basisQuote: '甲知道乙开始信任他，但乙没有当面说。',
    }],
  });
  const q = await openNext(created);
  const writer = await writerQuery(created, q.continuationId);
  assert.equal(writer.relationships[0].targetView, 'hidden');
  assert.equal(writer.relationships[0].targetHiddenReason, 'target_perception_missing');

  const a = await characterQuery(created, q.continuationId, '甲');
  assert.equal(a.relationships.length, 0);
  assert.equal(a.counts.hiddenFromTarget, undefined);
  assert.ok(!JSON.stringify(a).includes('hidden'));
});

test('关系变化：行动不自动改关系，单向记录，目标不知道时角色视图完全看不到，后来获知不回填旧接点', async () => {
  const created = await fixture('关系变化');
  const actionText = '甲走进药铺，把乙欠下的药钱接到自己名下。\n乙不在场，不知道这件事。';
  await adoptNext(created, { title: '担钱', text: actionText });
  const q3 = await openNext(created);

  const afterAction = await writerQuery(created, q3.continuationId);
  assert.equal(afterAction.relationships.length, 0, '甲替乙担责不能自动生成关系变化');

  const trustText = '乙知道甲替自己担了药钱后，开始信任甲。';
  const trust = await adoptNext(created, {
    title: '信任',
    text: trustText,
    relationshipChanges: [{
      holder: '乙',
      target: '甲',
      aspect: 'trust',
      change: '开始信任甲',
      cause: '甲替自己担了药钱',
      knownByTarget: 'no',
      basisQuote: trustText,
    }],
  });
  const relationshipId = trust.adopted.relationshipRecordIds[0];
  const q4 = await openNext(created);

  const writer = await writerQuery(created, q4.continuationId);
  assert.equal(writer.relationships.length, 1, '只记乙 → 甲，不自动生成甲 → 乙');
  const record = writer.relationships[0];
  assert.equal(record.holder, '乙');
  assert.equal(record.target, '甲');
  assert.equal(record.aspect, 'trust');
  assert.equal(record.change, '开始信任甲');
  assert.equal(record.cause, '甲替自己担了药钱');
  assert.equal(record.knownByTarget, 'no');
  assert.equal(record.targetView, 'hidden');
  assert.equal(record.targetHiddenReason, 'target_does_not_know');
  assert.equal(writer.counts.hiddenFromTarget, 1);

  const b = await characterQuery(created, q4.continuationId, '乙');
  assert.equal(b.relationships.length, 1);
  assert.equal(b.relationships[0].direction, 'self');
  assert.equal(b.relationships[0].change, '开始信任甲');
  assert.equal(b.relationships[0].basisQuote, undefined);

  const a = await characterQuery(created, q4.continuationId, '甲');
  assert.equal(a.relationships.length, 0, '甲不知道时不能看到乙的信任');
  assert.equal(a.counts.hiddenFromTarget, undefined, '角色视图不能有隐藏计数');
  assert.ok(!JSON.stringify(a).includes('乙'), '甲连有一条被藏起来的关系都不能看出来');
  assert.ok(!JSON.stringify(a).includes('hidden'));

  // 后来甲知道了：只写在试稿里不改变关系。
  const knowText = '乙对甲说：“这事我信你。”\n甲才知道乙开始信任他。';
  const knowChanges = [{
    relationshipId,
    knownByTarget: 'yes',
    targetKnown: '乙说这事她信我',
    targetPerception: '这事我信你',
    basisQuote: '乙对甲说：“这事我信你。”',
  }];
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: q4.continuationId,
    text: knowText,
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  await created.service.reviewDraft(created.ctx, {
    continuationId: q4.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: q4.continuationId,
    draftId: draft.draftId,
    chapterTitle: '知道',
    relationshipChanges: knowChanges,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  const aAfterPreview = await characterQuery(created, q4.continuationId, '甲');
  assert.equal(aAfterPreview.relationships.length, 0, '试稿不改变关系');
  assert.equal(aAfterPreview.counts.hiddenFromTarget, undefined);

  created.author.adoptionOutcome = approve;
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: q4.continuationId,
    draftId: draft.draftId,
    chapterTitle: '知道',
    relationshipChanges: knowChanges,
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.relationshipRecordIds.length, 1);
  const q5 = await openNext(created);

  const writerNew = await writerQuery(created, q5.continuationId);
  assert.equal(writerNew.relationships.length, 1, '获知不新增方向，也不生成甲 → 乙');
  const updated = writerNew.relationships[0];
  assert.equal(updated.change, '开始信任甲');
  assert.equal(updated.cause, '甲替自己担了药钱');
  assert.equal(updated.knownByTarget, 'yes');
  assert.equal(updated.targetView, 'visible');
  assert.equal(updated.targetKnown, '乙说这事她信我');
  assert.equal(updated.history.length, 2, '态度变化和后来的获知是两条事件');
  assert.equal(writerNew.counts.hiddenFromTarget, 0);

  const aNew = await characterQuery(created, q5.continuationId, '甲');
  assert.equal(aNew.relationships.length, 1);
  assert.equal(aNew.relationships[0].direction, 'incoming');
  assert.equal(aNew.relationships[0].known, undefined, '角色视图不再发 targetKnown 写手摘要');
  assert.equal(aNew.relationships[0].perception, '这事我信你');
  assert.equal(aNew.relationships[0].aspect, undefined, '角色视图不再发关系标签');
  assert.equal(aNew.relationships[0].change, undefined, '甲只知道实际让他知道的那部分，不拿完整变化摘要');
  assert.equal(aNew.relationships[0].cause, undefined, '甲不知道乙没说出口的原因');
  assert.equal(aNew.counts.hiddenFromTarget, undefined);
  assert.ok(!JSON.stringify(aNew).includes('乙说这事她信我'));
  assert.ok(!JSON.stringify(aNew).includes('trust'));

  const aOld = await characterQuery(created, q4.continuationId, '甲');
  assert.equal(aOld.relationships.length, 0, '旧接点不能提前知道后来的获知');
  assert.equal(aOld.counts.hiddenFromTarget, undefined);

  const bNew = await characterQuery(created, q5.continuationId, '乙');
  assert.equal(bNew.relationships.length, 1);
  assert.equal(bNew.relationships[0].direction, 'self');
  assert.equal(bNew.relationships[0].change, '开始信任甲');
});
