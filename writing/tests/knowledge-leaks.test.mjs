/**
 * 角色视图的三个漏口：
 * 1. 没填 perceivedText 时不能回退到写手摘要；
 * 2. 获知依据待核时不能发旧内容；
 * 3. 后来的“忘了”不能替代最初的获知依据，也不能把原话递回角色。
 * 正常对照：丙确实只听见半句时，角色能查到那半句。
 */

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture, readRel } from './support/fixtures.mjs';
import { adoptNext, approve, openNext } from './support/story-fixtures.mjs';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

const sceneText = '丙从门边走过，只听见甲说：“药钱我付。”';
const halfQuote = '丙从门边走过，只听见甲说：“药钱我付。”';

async function fixture(title) {
  const created = await createFixture({
    title,
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-风起.md': '渡口起了风。',
        '第002章-夜谈.md': '夜里有人提起白天的药钱。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

async function characterQuery(created, continuationId, holder) {
  const result = await created.service.queryKnowledge(created.ctx, {
    continuationId,
    view: 'character',
    holder,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

async function writerQuery(created, continuationId) {
  const result = await created.service.queryKnowledge(created.ctx, {
    continuationId,
    view: 'writer',
    holder: '丙',
    includeHistory: true,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

async function appendToScene(created) {
  const original = await readRel(created.root, '正文/第003章-半句.md');
  await writeFile(join(created.root, '正文', '第003章-半句.md'), `${original}\n\n又过了一日。\n`, 'utf8');
}

test('没填 perceivedText：角色视图扣留写手摘要，不回退到 content', async () => {
  const created = await fixture('缺感知片段');
  const adopted = await adoptNext(created, {
    title: '半句',
    text: sceneText,
    knowledgeChanges: [{
      holder: '丙',
      content: '甲替乙担了药钱',
      acquisition: 'heard',
      belief: 'unknown',
      memory: 'unknown',
      basisQuote: halfQuote,
    }],
  });
  const q3 = await openNext(created);

  const writer = await writerQuery(created, q3.continuationId);
  assert.equal(writer.knowledge[0].content, '甲替乙担了药钱');
  assert.equal(writer.knowledge[0].basisQuote, halfQuote);

  const c = await characterQuery(created, q3.continuationId, '丙');
  assert.equal(c.knowledge.length, 1);
  assert.equal(c.knowledge[0].withheld, 'missing_perceived_text');
  assert.equal(c.knowledge[0].content, undefined);
  assert.equal(c.knowledge[0].perceivedText, undefined);
  assert.equal(c.knowledge[0].basisQuote, undefined);
  const json = JSON.stringify(c);
  assert.ok(!json.includes('甲替乙担了药钱'), '不能把写手摘要发给角色');
  assert.ok(!json.includes('药钱我付'), '没有本人感知片段时连半句也不能替他补');
  assert.equal(adopted.adopted.knowledgeRecordIds.length, 1);
});

test('获知章待核：角色只看到待核状态，旧内容不发出；正常对照仍能拿到半句', async () => {
  const created = await fixture('依据待核');
  await adoptNext(created, {
    title: '半句',
    text: sceneText,
    knowledgeChanges: [{
      holder: '丙',
      content: '甲替乙担了药钱',
      acquisition: 'heard',
      belief: 'unknown',
      memory: 'unknown',
      perceivedText: '药钱我付',
      topics: ['甲替乙担了药钱'],
      basisQuote: halfQuote,
    }],
  });
  const q3 = await openNext(created);

  // 正常对照：丙确实只听见半句时，角色拿到的就是那半句，不是写手摘要。
  const normal = await characterQuery(created, q3.continuationId, '丙');
  assert.equal(normal.knowledge[0].content, '药钱我付');
  assert.equal(normal.knowledge[0].withheld, undefined);
  assert.equal(normal.knowledge[0].acquiredAt.sourceStatus, 'verified');
  assert.equal(normal.knowledge[0].topics, undefined, '角色视图不带写手话题标签');
  assert.ok(!JSON.stringify(normal).includes('甲替乙担了药钱'));

  await appendToScene(created);

  const writer = await writerQuery(created, q3.continuationId);
  assert.equal(writer.knowledge[0].content, '甲替乙担了药钱');
  assert.equal(writer.knowledge[0].acquiredAt.sourceStatus, 'file_changed');

  const c = await characterQuery(created, q3.continuationId, '丙');
  assert.equal(c.knowledge[0].withheld, 'source_unverified');
  assert.equal(c.knowledge[0].content, undefined);
  assert.equal(c.knowledge[0].perceivedText, undefined);
  assert.equal(c.knowledge[0].basisQuote, undefined);
  const json = JSON.stringify(c);
  assert.ok(!json.includes('药钱我付'), '待核后不能再发旧半句');
  assert.ok(!json.includes('甲替乙担了药钱'), '待核后不能改发写手摘要');
});

test('后章“忘了”不能给旧话作证；获知依据和记忆依据分开，角色不拿旧原话', async () => {
  const created = await fixture('后来忘了');
  const adopted = await adoptNext(created, {
    title: '半句',
    text: sceneText,
    knowledgeChanges: [{
      holder: '丙',
      content: '甲替乙担了药钱',
      acquisition: 'heard',
      belief: 'unknown',
      memory: 'unknown',
      perceivedText: '药钱我付',
      basisQuote: halfQuote,
    }],
  });
  const knowledgeId = adopted.adopted.knowledgeRecordIds[0];
  const q3 = await openNext(created);

  const forgetText = '丙忘了那半句。';
  const forgetChanges = [{
    knowledgeId,
    memory: 'forgot',
    basisQuote: '丙忘了那半句。',
  }];
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: q3.continuationId,
    text: forgetText,
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  await created.service.reviewDraft(created.ctx, {
    continuationId: q3.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: q3.continuationId,
    draftId: draft.draftId,
    chapterTitle: '忘了',
    knowledgeChanges: forgetChanges,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  created.author.adoptionOutcome = approve;
  const adoptedForget = await created.service.adoptDraft(created.ctx, {
    continuationId: q3.continuationId,
    draftId: draft.draftId,
    chapterTitle: '忘了',
    knowledgeChanges: forgetChanges,
  });
  assert.equal(adoptedForget.ok, true, JSON.stringify(adoptedForget));
  const q4 = await openNext(created);

  // 原获知章还没改：记忆变化已经“忘了”，角色也不能拿回原内容。
  const forgotten = await characterQuery(created, q4.continuationId, '丙');
  assert.equal(forgotten.knowledge[0].withheld, 'forgotten');
  assert.equal(forgotten.knowledge[0].memory, 'forgot');
  assert.equal(forgotten.knowledge[0].content, undefined);
  const forgottenJson = JSON.stringify(forgotten);
  assert.ok(!forgottenJson.includes('药钱我付'));
  assert.ok(!forgottenJson.includes('甲替乙担了药钱'));

  // 改掉最初获知的那一章：后章的“忘了”不能让旧话变成已核实。
  await appendToScene(created);
  const writer = await writerQuery(created, q4.continuationId);
  assert.equal(writer.knowledge[0].content, '甲替乙担了药钱');
  assert.equal(writer.knowledge[0].memory, 'forgot');
  assert.equal(writer.knowledge[0].acquiredAt.sourceStatus, 'file_changed');
  assert.equal(writer.knowledge[0].updatedAt.sourceStatus, 'verified');
  assert.match(String(writer.knowledge[0].basisQuote), /药钱我付/u);

  const c = await characterQuery(created, q4.continuationId, '丙');
  assert.equal(c.knowledge[0].withheld, 'source_unverified');
  assert.equal(c.knowledge[0].content, undefined);
  assert.equal(c.knowledge[0].basisQuote, undefined);
  const json = JSON.stringify(c);
  assert.ok(!json.includes('药钱我付'), '旧原话不能发给角色');
  assert.ok(!json.includes('甲替乙担了药钱'), '写手摘要不能发给角色');
});
