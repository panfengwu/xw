/**
 * 同名物件身份：同一支线可以有两件同名物件；更新优先 recordId，只给名字有歧义就拒绝。
 * 全部在临时工作区，不碰正式作品。
 */

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createFixture, readRel } from './support/fixtures.mjs';
import { adoptNext, openNext } from './support/story-fixtures.mjs';
import { parseStoryRecords } from '../dist/index.js';

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;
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
        '第001章-雨夜.md': '雨下了一整夜。\n他把包袱放在石阶上。',
        '第002章-来信.md': '信是写给城南药铺的。\n他把信重新封好。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

async function holdingsOf(created, continuationId) {
  const result = await created.service.queryStoryRecords(created.ctx, {
    continuationId,
    scope: 'scene',
    things: ['钥匙'],
    includeHistory: true,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.holdings;
}

test('同名物件各有独立 holdingId；只给名字唯一时可接上，有歧义时拒绝并要求 recordId', async () => {
  const created = await fixture('同名物件');

  // 第一件钥匙：名字在支线里唯一，省略 recordId 也能新建。
  const first = await adoptNext(created, {
    title: '柜中钥匙',
    text: '阿禾从柜里取出钥匙，收进袖中。',
    stateChanges: [{
      kind: 'holding',
      subject: '钥匙',
      subjectKind: 'item',
      owner: '林家',
      holder: '阿禾',
      usable: 'yes',
      state: '阿禾从柜里取出钥匙，收进袖中',
      basisQuote: '阿禾从柜里取出钥匙，收进袖中。',
    }],
  });
  assert.equal(first.adopted.ok, true);

  const fourth = await openNext(created);
  let keys = await holdingsOf(created, fourth.continuationId);
  assert.equal(keys.length, 1);
  const firstKey = keys[0];
  assert.equal(firstKey.holder.value, '阿禾');
  assert.equal(typeof firstKey.holdingId, 'string');
  assert.notEqual(firstKey.holdingId, '');

  // 只有名字、且当前只有一条同名链：允许接上。
  await adoptNext(created, {
    title: '交钥匙',
    text: '阿禾把钥匙交给掌柜。',
    stateChanges: [{
      kind: 'holding',
      subject: '钥匙',
      holder: '掌柜',
      state: '阿禾把钥匙交给掌柜',
      basisQuote: '阿禾把钥匙交给掌柜。',
    }],
  });
  const fifth = await openNext(created);
  keys = await holdingsOf(created, fifth.continuationId);
  assert.equal(keys.length, 1);
  assert.equal(keys[0].holdingId, firstKey.holdingId, '唯一同名链应接回原身份');
  assert.equal(keys[0].holder.value, '掌柜');
  assert.equal(keys[0].history.length, 2);

  // 第二件同名钥匙：明确 newIdentity，另起独立身份。
  await adoptNext(created, {
    title: '另一件钥匙',
    text: '顾遥从另一个匣子里取出钥匙。',
    stateChanges: [{
      kind: 'holding',
      subject: '钥匙',
      subjectKind: 'item',
      owner: '顾家',
      holder: '顾遥',
      usable: 'yes',
      newIdentity: true,
      state: '顾遥从另一个匣子里取出钥匙',
      basisQuote: '顾遥从另一个匣子里取出钥匙。',
    }],
  });
  const sixth = await openNext(created);
  keys = await holdingsOf(created, sixth.continuationId);
  assert.equal(keys.length, 2, '同一支线应允许两件同名物件');
  const firstAgain = keys.find(item => item.holdingId === firstKey.holdingId);
  const second = keys.find(item => item.holdingId !== firstKey.holdingId);
  assert.ok(firstAgain);
  assert.ok(second);
  assert.notEqual(firstAgain.holdingId, second.holdingId);
  assert.equal(firstAgain.holder.value, '掌柜');
  assert.equal(second.holder.value, '顾遥');
  assert.equal(second.owner.value, '顾家');

  // 用第一件的 recordId 更新，只改第一件；第二件保持原样。
  const latestFirst = firstAgain.recordId;
  await adoptNext(created, {
    title: '归位',
    text: '掌柜把钥匙交给阿禾。',
    stateChanges: [{
      kind: 'holding',
      recordId: latestFirst,
      subject: '钥匙',
      holder: '阿禾',
      state: '掌柜把钥匙交给阿禾',
      basisQuote: '掌柜把钥匙交给阿禾。',
    }],
  });
  const seventh = await openNext(created);
  keys = await holdingsOf(created, seventh.continuationId);
  const firstAfter = keys.find(item => item.holdingId === firstKey.holdingId);
  const secondAfter = keys.find(item => item.holdingId !== firstKey.holdingId);
  assert.equal(firstAfter.holder.value, '阿禾');
  assert.equal(firstAfter.owner.value, '林家', '更新持有人不能覆盖归属');
  assert.equal(secondAfter.holder.value, '顾遥', '另一件同名物件不能被误改');

  // 只给名字、命中两条：预览阶段必须报歧义，不猜也不写盘。
  const indexBefore = await readRel(created.root, '.writing/project.json');
  const ambiguousDraft = await created.service.freezeDraft(created.ctx, {
    continuationId: seventh.continuationId,
    text: '有人把钥匙放在桌上。',
  });
  assert.equal(ambiguousDraft.ok, true, JSON.stringify(ambiguousDraft));
  await created.service.reviewDraft(created.ctx, {
    continuationId: seventh.continuationId,
    draftId: ambiguousDraft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const ambiguous = await created.service.previewDraft(created.ctx, {
    continuationId: seventh.continuationId,
    draftId: ambiguousDraft.draftId,
    chapterTitle: '桌上的钥匙',
    stateChanges: [{
      kind: 'holding',
      subject: '钥匙',
      holder: '某人',
      state: '有人把钥匙放在桌上',
      basisQuote: '有人把钥匙放在桌上。',
    }],
  });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, 'story_record_ambiguous');
  assert.match(ambiguous.message, /recordId/u);
  assert.match(ambiguous.message, /newIdentity/u);
  assert.equal(await readRel(created.root, '.writing/project.json'), indexBefore, '歧义不能写正式索引');

  // newIdentity 和 recordId 同时给也不是“新建”，程序明确拒绝。
  const conflict = await created.service.previewDraft(created.ctx, {
    continuationId: seventh.continuationId,
    draftId: ambiguousDraft.draftId,
    chapterTitle: '桌上的钥匙',
    stateChanges: [{
      kind: 'holding',
      recordId: latestFirst,
      newIdentity: true,
      subject: '钥匙',
      holder: '某人',
      state: '有人把钥匙放在桌上',
      basisQuote: '有人把钥匙放在桌上。',
    }],
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'invalid_state_change');
});

test('旧 v2 记录缺 holdingId 时按 previousRecordId 补齐同一身份', () => {
  const parsed = parseStoryRecords([
    {
      recordId: 'chapter-old:h1',
      kind: 'holding',
      branchId: 'main',
      subject: '旧钥匙',
      subjectKind: 'item',
      changes: { holder: '阿禾', state: '阿禾取出旧钥匙' },
      basis: { chapterId: 'chapter-old', revisionId: HASH_A, quote: '阿禾取出旧钥匙。' },
    },
    {
      recordId: 'chapter-old:h2',
      kind: 'holding',
      branchId: 'main',
      subject: '旧钥匙',
      subjectKind: 'item',
      changes: { holder: '掌柜', state: '阿禾把旧钥匙交给掌柜' },
      basis: { chapterId: 'chapter-old', revisionId: HASH_B, quote: '阿禾把旧钥匙交给掌柜。' },
      previousRecordId: 'chapter-old:h1',
    },
  ]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.equal(parsed.records[0].holdingId, 'chapter-old:h1');
  assert.equal(parsed.records[1].holdingId, 'chapter-old:h1');
});
