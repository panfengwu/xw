import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

async function fixture() {
  const created = await createFixture({
    title: '多章旧账补录',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-钥匙.md': '阿禾拿着石仓钥匙，能自行开仓。',
        '第002章-雨门.md': '阿禾到石仓门口，见门上落了雨，便先回去了。',
        '第003章-粮册.md': '顾遥在账房核了一下午的粮册。',
        '第004章-交钥匙.md': '阿禾把同一把石仓钥匙交给顾遥。此后开仓须顾遥在场。',
        '第005章-磨坊.md': '阿禾去磨坊帮工，天黑才回。',
        '第006章-麻袋.md': '顾遥清点仓外送来的麻袋。',
        '第007章-补鞋.md': '阿禾在院里补鞋。',
        '第008章-带话.md': '顾遥托人带话，说明日要去城外。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

const events = [
  {
    chapterOrder: 1,
    change: {
      kind: 'holding',
      subject: '石仓钥匙',
      subjectKind: 'item',
      holder: '阿禾',
      usable: 'yes',
      state: '阿禾拿着石仓钥匙，能自行开仓',
      basisQuote: '阿禾拿着石仓钥匙，能自行开仓。',
    },
  },
  {
    chapterOrder: 4,
    change: {
      kind: 'holding',
      subject: '石仓钥匙',
      subjectKind: 'item',
      holder: '顾遥',
      usable: 'conditional',
      condition: '开仓须顾遥在场',
      state: '阿禾把同一把石仓钥匙交给顾遥；此后开仓须顾遥在场',
      basisQuote: '阿禾把同一把石仓钥匙交给顾遥。此后开仓须顾遥在场。',
    },
  },
];

test('旧章补录预览不写索引；确认后同一把钥匙追加两条，可由当前接点查回', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const before = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  assert.equal(before.storyRecords.length, 0);

  const preview = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.candidates.length, 2);
  assert.equal(preview.candidates[0].isNew, true);
  assert.equal(preview.candidates[1].isNew, false);
  const still = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  assert.equal(still.storyRecords.length, 0);

  const applied = await created.service.applyBackfill(created.ctx, preview.plan);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.storyRecords, 2);
  assert.equal(applied.recordIds.length, 2);

  const query = await created.service.queryStoryRecords(created.ctx, {
    continuationId: begun.continuationId,
    people: ['阿禾', '顾遥'],
    things: ['石仓钥匙'],
    includeHistory: true,
  });
  assert.equal(query.ok, true, JSON.stringify(query));
  assert.equal(query.holdings.length, 1);
  assert.equal(query.holdings[0].holder.value, '顾遥');
  assert.equal(query.holdings[0].usable.value, 'conditional');
  assert.equal(query.holdings[0].historyCount, 2);

  const index = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  const first = index.chapters.find(chapter => chapter.order === 1);
  await writeFile(join(created.root, '.writing', 'work', 'cont-old-backfill.json'), JSON.stringify({
    version: 1,
    continuation: {
      continuationId: 'cont-old-backfill',
      projectId: index.projectId,
      projectDir: '.',
      branchId: first.branchId,
      branchTitle: '主线',
      predecessor: {
        chapterId: first.id,
        revisionId: first.revisionId,
        title: first.title,
        file: first.file,
        order: first.order,
        textSha256: first.revisionId,
      },
      createdAt: new Date().toISOString(),
      status: 'open',
    },
    drafts: [],
    reviews: [],
    previews: [],
  }, null, 2), 'utf8');
  const old = await created.service.queryStoryRecords(created.ctx, {
    continuationId: 'cont-old-backfill',
    things: ['石仓钥匙'],
    includeHistory: true,
  });
  assert.equal(old.ok, true, JSON.stringify(old));
  assert.equal(old.holdings.length, 1);
  assert.equal(old.holdings[0].holder.value, '阿禾');
  assert.equal(old.holdings[0].usable.value, 'yes');
  assert.equal(old.holdings[0].historyCount, 1);

  const duplicate = await created.service.applyBackfill(created.ctx, preview.plan);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'backfill_already_applied');
});

test('先记现在再补旧章：旧章插回故事时间，不能覆盖当前状态', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  const chapter4Event = { ...events[1] };
  const now = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [chapter4Event],
  });
  assert.equal(now.ok, true, JSON.stringify(now));
  const appliedNow = await created.service.applyBackfill(created.ctx, now.plan);
  assert.equal(appliedNow.ok, true, JSON.stringify(appliedNow));

  const old = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [{ ...events[0] }],
  });
  assert.equal(old.ok, true, JSON.stringify(old));
  const appliedOld = await created.service.applyBackfill(created.ctx, old.plan);
  assert.equal(appliedOld.ok, true, JSON.stringify(appliedOld));

  const current = await created.service.queryStoryRecords(created.ctx, {
    continuationId: begun.continuationId,
    things: ['石仓钥匙'],
    includeHistory: true,
  });
  assert.equal(current.ok, true, JSON.stringify(current));
  assert.equal(current.holdings.length, 1);
  assert.equal(current.holdings[0].holder.value, '顾遥');
  assert.equal(current.holdings[0].usable.value, 'conditional');
  assert.equal(current.holdings[0].historyCount, 2);

  const index = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  const first = index.chapters.find(chapter => chapter.order === 1);
  await writeFile(join(created.root, '.writing', 'work', 'cont-old-order.json'), JSON.stringify({
    version: 1,
    continuation: {
      continuationId: 'cont-old-order', projectId: index.projectId, projectDir: '.', branchId: first.branchId, branchTitle: '主线',
      predecessor: { chapterId: first.id, revisionId: first.revisionId, title: first.title, file: first.file, order: first.order, textSha256: first.revisionId },
      createdAt: new Date().toISOString(), status: 'open',
    },
    drafts: [], reviews: [], previews: [],
  }, null, 2), 'utf8');
  const atFirst = await created.service.queryStoryRecords(created.ctx, {
    continuationId: 'cont-old-order',
    things: ['石仓钥匙'],
    includeHistory: true,
  });
  assert.equal(atFirst.ok, true, JSON.stringify(atFirst));
  assert.equal(atFirst.holdings.length, 1);
  assert.equal(atFirst.holdings[0].holder.value, '阿禾');
  assert.equal(atFirst.holdings[0].usable.value, 'yes');
  assert.equal(atFirst.holdings[0].historyCount, 1);
});

test('旧章补录在来源变化后拒绝写入，不留下半批', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  const preview = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  const chapter4 = join(created.root, '正文', '第004章-交钥匙.md');
  const original = await readFile(chapter4, 'utf8');
  await writeFile(chapter4, `${original}\n后补一句。\n`, 'utf8');
  const applied = await created.service.applyBackfill(created.ctx, preview.plan);
  assert.equal(applied.ok, false);
  assert.equal(applied.code, 'backfill_source_changed');
  const index = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  assert.equal(index.storyRecords.length, 0);
});

test('候选锁定版本后来源换版：即使索引同步到新版本也拒绝旧确认', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  const preview = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events,
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  const chapter4 = join(created.root, '正文', '第004章-交钥匙.md');
  const changedText = `${await readFile(chapter4, 'utf8')}\n后补一句。\n`;
  await writeFile(chapter4, changedText, 'utf8');
  const newHash = `sha256:${createHash('sha256').update(changedText.replace(/\r\n?/gu, '\n'), 'utf8').digest('hex')}`;
  const indexPath = join(created.root, '.writing', 'project.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const chapter = index.chapters.find(item => item.order === 4);
  chapter.revisionId = newHash;
  await writeFile(indexPath, JSON.stringify(index, null, 2), 'utf8');
  const applied = await created.service.applyBackfill(created.ctx, preview.plan);
  assert.equal(applied.ok, false);
  assert.equal(applied.code, 'backfill_source_changed');
  const after = JSON.parse(await readFile(indexPath, 'utf8'));
  assert.equal(after.storyRecords.length, 0);
});

test('不能拿更早的旧事结清后来才许下的承诺', async () => {
  const created = await createFixture({
    title: '未来承诺',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: {
        '第001章-送药.md': '阿禾送过一包药。',
        '第002章-许诺.md': '阿禾许下明天再送一包药。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  const begun = await created.service.begin(created.ctx, {});
  const promise = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [{
      chapterOrder: 2,
      change: {
        kind: 'promise', promiseKind: 'promise', promisor: '阿禾', promisee: '药铺',
        content: '明天再送一包药', status: 'open', basisQuote: '阿禾许下明天再送一包药。',
      },
    }],
  });
  assert.equal(promise.ok, true, JSON.stringify(promise));
  const createdPromise = await created.service.applyBackfill(created.ctx, promise.plan);
  assert.equal(createdPromise.ok, true, JSON.stringify(createdPromise));
  const index = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  const recordId = index.storyRecords.find(record => record.kind === 'promise').recordId;

  const tooEarly = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [{
      chapterOrder: 1,
      change: {
        kind: 'promise', recordId, status: 'fulfilled',
        note: '第 1 章已经送过药', basisQuote: '阿禾送过一包药。',
      },
    }],
  });
  assert.equal(tooEarly.ok, false);
  assert.equal(tooEarly.code, 'backfill_future_promise');
});

test('预览是新建，确认期间出现同名记录也不能静默合并', async () => {
  const created = await createFixture({
    title: '同名锁',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: {
        '第001章-阿禾.md': '阿禾拿着一把钥匙。',
        '第002章-顾遥.md': '顾遥拿着一把钥匙。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  const begun = await created.service.begin(created.ctx, {});
  const original = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [{
      chapterOrder: 1,
      change: {
        kind: 'holding', subject: '钥匙', subjectKind: 'item', holder: '阿禾',
        state: '阿禾拿着一把钥匙', basisQuote: '阿禾拿着一把钥匙。',
      },
    }],
  });
  assert.equal(original.ok, true, JSON.stringify(original));
  assert.equal(original.plan.events[0].change.newIdentity, true);

  // 模拟另一个会话先记入同名但不同的钥匙。
  const other = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [{
      chapterOrder: 2,
      change: {
        kind: 'holding', subject: '钥匙', subjectKind: 'item', holder: '顾遥',
        state: '顾遥拿着一把钥匙', basisQuote: '顾遥拿着一把钥匙。',
      },
    }],
  });
  assert.equal(other.ok, true, JSON.stringify(other));
  const otherApplied = await created.service.applyBackfill(created.ctx, other.plan);
  assert.equal(otherApplied.ok, true, JSON.stringify(otherApplied));

  const applied = await created.service.applyBackfill(created.ctx, original.plan);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const index = JSON.parse(await readFile(join(created.root, '.writing', 'project.json'), 'utf8'));
  const keys = index.storyRecords.filter(record => record.kind === 'holding' && record.subject === '钥匙');
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0].holdingId, keys[1].holdingId);
});

test('旧章补录缺原句时预览就拒绝', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  const bad = await created.service.previewBackfill(created.ctx, {
    continuationId: begun.continuationId,
    events: [{ ...events[0], change: { ...events[0].change, basisQuote: '不存在的原句' } }],
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'backfill_basis_missing');
});
