/**
 * 结清依据失效：索引仍记 fulfilled，但不改回 open，也不从久悬待办/本场按人物查询中消失；
 * 查询结果是“结清待核”。全部在临时工作区，不碰正式作品。
 */

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';
import { adoptNext } from './support/story-fixtures.mjs';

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
        '第001章-雨夜.md': '雨下了一整夜。\n阿禾在渡口等消息。',
        '第002章-来信.md': '顾遥托人带话，药快到了。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

test('结清依据失效：久悬待办和按人物本场都返回“结清待核”，状态不擅自改回 open', async () => {
  const created = await fixture('承诺结清待核');
  const promiseAdopted = await adoptNext(created, {
    title: '许诺',
    text: '阿禾对顾遥说：“三日内，我把药送到渡口。”',
    stateChanges: [{
      kind: 'promise',
      promiseKind: 'promise',
      promisor: '阿禾',
      promisee: '顾遥',
      content: '三日内把药送到渡口',
      terms: '三日内',
      basisQuote: '三日内，我把药送到渡口。',
    }],
  });
  const promiseId = promiseAdopted.adopted.storyRecordIds[0];
  assert.equal(typeof promiseId, 'string');

  const fulfilled = await adoptNext(created, {
    title: '兑现',
    text: '顾遥把药送到渡口。',
    stateChanges: [{
      kind: 'promise',
      recordId: promiseId,
      status: 'fulfilled',
      doneBy: '顾遥',
      note: '药已经送到渡口',
      basisQuote: '顾遥把药送到渡口。',
    }],
  });
  const chapterFile = join(created.root, ...fulfilled.adopted.chapter.file.split('/'));

  // 结清依据还没失效时：已兑现的承诺不列在久悬待办，也不混进按人物的本场未了承诺。
  const pendingBefore = await created.service.queryStoryRecords(created.ctx, { scope: 'pending' });
  assert.equal(pendingBefore.ok, true, JSON.stringify(pendingBefore));
  assert.equal(pendingBefore.promises.length, 0);
  const sceneBefore = await created.service.queryStoryRecords(created.ctx, {
    scope: 'scene',
    people: ['阿禾'],
  });
  assert.equal(sceneBefore.ok, true, JSON.stringify(sceneBefore));
  assert.equal(sceneBefore.promises.length, 0);

  // 只改兑现章正文，不动索引：兑现原句已不在当前正文里。
  await writeFile(chapterFile, '药还没有送到。\n', 'utf8');

  const pending = await created.service.queryStoryRecords(created.ctx, { scope: 'pending' });
  assert.equal(pending.ok, true, JSON.stringify(pending));
  assert.equal(pending.promises.length, 1, '结清依据失效的承诺不能从待办里消失');
  const promise = pending.promises[0];
  assert.equal(promise.status, 'fulfilled', '不能擅自把索引状态改回 open');
  assert.equal(promise.statusReview, 'needs_review');
  assert.equal(promise.stale, true);
  assert.equal(promise.statusSince.sourceStatus, 'file_changed');
  assert.equal(pending.counts.openPromises, 0);
  assert.equal(pending.counts.promisesNeedingReview, 1);

  const scene = await created.service.queryStoryRecords(created.ctx, {
    scope: 'scene',
    people: ['阿禾'],
  });
  assert.equal(scene.ok, true, JSON.stringify(scene));
  assert.equal(scene.promises.length, 1, '按人物查本场也要返回结清待核的承诺');
  assert.equal(scene.promises[0].status, 'fulfilled');
  assert.equal(scene.promises[0].statusReview, 'needs_review');
  assert.equal(scene.promises[0].content, '三日内把药送到渡口');

  const history = await created.service.queryStoryRecords(created.ctx, {
    scope: 'history',
    people: ['阿禾'],
  });
  assert.equal(history.ok, true, JSON.stringify(history));
  assert.equal(history.promises.length, 1);
  assert.equal(history.promises[0].status, 'fulfilled');
  assert.equal(history.promises[0].statusReview, 'needs_review');
});
