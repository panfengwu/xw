/**
 * 人物所知第一版：甲替乙担责，乙不知情，丙只听见半句。
 *
 * 验：
 * - 知道/相信/记得分开；猜中不记成亲历；
 * - 角色视图只给本人部分，不带完整原句、不带别人的记录；
 * - 按接点截断：后来告诉乙，回查早先那场乙仍不知道；
 * - 只写在试稿里不改变人物所知。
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

async function fixture(title) {
  const created = await createFixture({
    title,
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-风起.md': '渡口起了风。\n甲、乙、丙都在场。',
        '第002章-夜谈.md': '夜里有人提起白天的过失。\n乙先走了。',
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
    includeHistory: true,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

test('人物所知：乙拿不到真相，丙只拿到半句，猜中不记成亲历；后来告知才追加且不回填早先那场', async () => {
  const created = await fixture('人物所知');
  const sceneText = [
    '甲把乙的过失揽到自己身上。',
    '乙站在门外，心里想着甲不会替他担责，没有听见屋里的对话。',
    '丙从门边走过，只听见甲说：“这件事我替他担着。”',
    '丁在茶棚听人说起甲担了事，自己猜是替乙顶的，没有问。',
  ].join('\n\n');
  const cQuote = '乙站在门外，心里想着甲不会替他担责，没有听见屋里的对话。\n\n丙从门边走过，只听见甲说：“这件事我替他担着。”';

  const adopted = await adoptNext(created, {
    title: '担责',
    text: sceneText,
    knowledgeChanges: [
      {
        holder: '甲',
        content: '自己替乙担了责',
        acquisition: 'witnessed',
        belief: 'believes',
        memory: 'remembers',
        perceivedText: '甲把乙的过失揽到自己身上',
        topics: ['担责'],
        basisQuote: '甲把乙的过失揽到自己身上。',
      },
      {
        holder: '丙',
        content: '甲说“这件事我替他担着”',
        acquisition: 'heard',
        belief: 'unknown',
        memory: 'unknown',
        perceivedText: '这件事我替他担着',
        source: '甲',
        topics: ['担责'],
        basisQuote: cQuote,
      },
      {
        holder: '丁',
        content: '甲可能替人担了责',
        acquisition: 'guessed',
        belief: 'doubts',
        memory: 'unknown',
        perceivedText: '甲担了事',
        topics: ['担责'],
        basisQuote: '丁在茶棚听人说起甲担了事，自己猜是替乙顶的，没有问。',
      },
    ],
  });
  assert.equal(adopted.adopted.knowledgeRecordIds.length, 3);

  const q3 = await openNext(created);

  // 主写手核证：能看到三条记录和完整原句，包括别人的私念。
  const writer = await writerQuery(created, q3.continuationId);
  assert.equal(writer.knowledge.length, 3);
  assert.deepEqual(writer.knowledge.map(item => item.holder).sort(), ['丁', '丙', '甲']);
  const writerC = writer.knowledge.find(item => item.holder === '丙');
  assert.ok(writerC);
  assert.match(String(writerC.basisQuote), /乙/u);
  assert.match(String(writerC.basisQuote), /没有听见/u);
  assert.match(String(writerC.basisQuote), /心里想着/u);

  // 甲：自己做的，知道并记得。
  const a = await characterQuery(created, q3.continuationId, '甲');
  assert.equal(a.knowledge.length, 1);
  assert.equal(a.knowledge[0].acquisition, 'witnessed');
  assert.equal(a.knowledge[0].belief, 'believes');
  assert.equal(a.knowledge[0].memory, 'remembers');
  assert.equal(a.knowledge[0].basisQuote, undefined, '角色视图不能带完整原句');

  // 乙：没有记录，查不到只代表没找到依据。
  const b = await characterQuery(created, q3.continuationId, '乙');
  assert.equal(b.knowledge.length, 0);
  assert.match(b.note, /不代表人物一定不知道/u);

  // 丙：只有听见的半句，没有乙的私念、没有完整原句、没有别人的记录。
  const c = await characterQuery(created, q3.continuationId, '丙');
  assert.equal(c.knowledge.length, 1);
  assert.equal(c.knowledge[0].acquisition, 'heard');
  assert.equal(c.knowledge[0].belief, 'unknown');
  assert.equal(c.knowledge[0].memory, 'unknown');
  assert.equal(c.knowledge[0].basisQuote, undefined);
  const cJson = JSON.stringify(c);
  assert.ok(!cJson.includes('乙'), '丙不能拿到没听见的另一半');
  assert.ok(!cJson.includes('没有听见'), '角色视图不能带叙述者的私念');
  assert.ok(!cJson.includes('心里想着'), '角色视图不能带别人的内心');
  assert.ok(!('basisQuote' in c.knowledge[0]));

  // 丁：猜到的，不是亲历。
  const d = await characterQuery(created, q3.continuationId, '丁');
  assert.equal(d.knowledge.length, 1);
  assert.equal(d.knowledge[0].acquisition, 'guessed');
  assert.equal(d.knowledge[0].belief, 'doubts');
  assert.equal(d.knowledge[0].memory, 'unknown');
  assert.ok(!('basisQuote' in d.knowledge[0]));

  // 只写在试稿里：乙的所知不变。
  const tellText = '有人把真相告诉了乙。\n乙这才知道甲替自己担了责。';
  const tellChanges = [{
    holder: '乙',
    content: '甲替自己担了责',
    acquisition: 'told',
    belief: 'believes',
    memory: 'remembers',
    perceivedText: '甲替自己担了责',
    source: '来人',
    topics: ['担责'],
    basisQuote: '乙这才知道甲替自己担了责。',
  }];
  const tellDraft = await created.service.freezeDraft(created.ctx, {
    continuationId: q3.continuationId,
    text: tellText,
  });
  assert.equal(tellDraft.ok, true, JSON.stringify(tellDraft));
  await created.service.reviewDraft(created.ctx, {
    continuationId: q3.continuationId,
    draftId: tellDraft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const tellPreview = await created.service.previewDraft(created.ctx, {
    continuationId: q3.continuationId,
    draftId: tellDraft.draftId,
    chapterTitle: '告知',
    knowledgeChanges: tellChanges,
  });
  assert.equal(tellPreview.ok, true, JSON.stringify(tellPreview));

  const bAfterPreview = await characterQuery(created, q3.continuationId, '乙');
  assert.equal(bAfterPreview.knowledge.length, 0, '只写在试稿里不能改变人物所知');
  const writerAfterPreview = await writerQuery(created, q3.continuationId);
  assert.equal(writerAfterPreview.knowledge.some(item => item.holder === '乙'), false);

  // 正式采用“告诉乙”之后：新接点能查到，旧接点仍查不到。
  created.author.adoptionOutcome = approve;
  const tellAdopted = await created.service.adoptDraft(created.ctx, {
    continuationId: q3.continuationId,
    draftId: tellDraft.draftId,
    chapterTitle: '告知',
    knowledgeChanges: tellChanges,
  });
  assert.equal(tellAdopted.ok, true, JSON.stringify(tellAdopted));
  assert.equal(tellAdopted.knowledgeRecordIds.length, 1);

  const q4 = await openNext(created);
  const bOldScene = await characterQuery(created, q3.continuationId, '乙');
  assert.equal(bOldScene.knowledge.length, 0, '回查早先那场，乙不能提前知道');
  const bNewScene = await characterQuery(created, q4.continuationId, '乙');
  assert.equal(bNewScene.knowledge.length, 1);
  assert.equal(bNewScene.knowledge[0].acquisition, 'told');
  assert.equal(bNewScene.knowledge[0].belief, 'believes');
  assert.equal(bNewScene.knowledge[0].memory, 'remembers');
  assert.equal(bNewScene.knowledge[0].basisQuote, undefined);

  const writerNew = await writerQuery(created, q4.continuationId);
  const writerB = writerNew.knowledge.find(item => item.holder === '乙');
  assert.ok(writerB);
  assert.match(String(writerB.basisQuote), /乙这才知道/u);

  // 依据章被改过：主写手看到待核，角色视图仍然不带原句。
  const scenePath = join(created.root, '正文', '第003章-担责.md');
  const original = await readRel(created.root, '正文/第003章-担责.md');
  await writeFile(scenePath, `${original}\n\n又过了一日。\n`, 'utf8');
  const staleC = await characterQuery(created, q3.continuationId, '丙');
  assert.equal(staleC.knowledge.length, 1);
  assert.equal(staleC.knowledge[0].acquiredAt.sourceStatus, 'file_changed');
  assert.equal(staleC.knowledge[0].acquiredAt.stale, true);
  assert.equal(staleC.knowledge[0].basisQuote, undefined);
});
