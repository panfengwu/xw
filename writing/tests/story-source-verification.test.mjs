/**
 * 写前查询的来源核对：只读本次命中的章节；正文改过、读不到或原句找不到时标待核。
 * 全部在临时工作区，不碰正式作品。
 */

import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture, readRel } from './support/fixtures.mjs';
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
        '第001章-雨夜.md': '雨下了一整夜。\n他把包袱放在石阶上。',
        '第002章-来信.md': '信是写给城南药铺的。\n他把信重新封好。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

async function indexOf(created) {
  return JSON.parse(await readRel(created.root, '.writing/project.json'));
}

async function holdingQuery(created, subject) {
  const result = await created.service.queryStoryRecords(created.ctx, {
    scope: 'scene',
    things: [subject],
    includeHistory: true,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

test('只核对本次命中的章节：查钥匙不读印章所在章；正文改动或读不到时标待核', async () => {
  const created = await fixture('来源核对');
  const first = await adoptNext(created, {
    title: '钥匙',
    text: '阿禾把钥匙收进布包。',
    stateChanges: [{
      kind: 'holding',
      subject: '石仓钥匙',
      subjectKind: 'item',
      holder: '阿禾',
      state: '阿禾把钥匙收进布包',
      basisQuote: '阿禾把钥匙收进布包。',
    }],
  });
  assert.equal(first.adopted.ok, true);
  await adoptNext(created, {
    title: '印章',
    text: '掌柜把印章锁进木匣。',
    stateChanges: [{
      kind: 'holding',
      subject: '账房印章',
      subjectKind: 'item',
      holder: '掌柜',
      state: '掌柜把印章锁进木匣',
      basisQuote: '掌柜把印章锁进木匣。',
    }],
  });

  const index = await indexOf(created);
  const keyChapter = index.chapters.find(chapter => chapter.title === '钥匙');
  const sealChapter = index.chapters.find(chapter => chapter.title === '印章');
  assert.ok(keyChapter);
  assert.ok(sealChapter);

  // 只查钥匙：只读钥匙所在章，不该读印章所在章。
  const originalRead = created.ctx.workspace.readText.bind(created.ctx.workspace);
  const reads = [];
  created.ctx.workspace.readText = async (path) => {
    reads.push(String(path));
    return originalRead(path);
  };
  const keyOnly = await holdingQuery(created, '石仓钥匙');
  created.ctx.workspace.readText = originalRead;
  assert.equal(keyOnly.holdings.length, 1);
  assert.equal(keyOnly.holdings[0].state.basis.sourceStatus, 'verified');
  assert.equal(keyOnly.holdings[0].stale, false);
  assert.ok(reads.some(path => path.endsWith(keyChapter.file)), '必须核命中记录的来源');
  assert.ok(!reads.some(path => path.endsWith(sealChapter.file)), '不能顺带读未命中的章节');

  // 正文改动：来源版本对不上，标待核，不把旧内容当确定事实。
  const keyFile = join(created.root, ...keyChapter.file.split('/'));
  await writeFile(keyFile, '阿禾把钥匙挂在门后。\n', 'utf8');
  const changed = await holdingQuery(created, '石仓钥匙');
  assert.equal(changed.holdings.length, 1);
  assert.equal(changed.holdings[0].stale, true);
  assert.equal(changed.holdings[0].state.basis.sourceStatus, 'file_changed');
  assert.match(String(changed.holdings[0].state.basis.sourceMessage), /来源正文|版本/u);

  // 未命中的印章记录仍按自己的来源核对，不因钥匙章被改而误标。
  const seal = await holdingQuery(created, '账房印章');
  assert.equal(seal.holdings.length, 1);
  assert.equal(seal.holdings[0].stale, false);
  assert.equal(seal.holdings[0].state.basis.sourceStatus, 'verified');

  // 文件读不到：保留记录内容但标待核。
  await rename(keyFile, `${keyFile}.moved`);
  const unreadable = await holdingQuery(created, '石仓钥匙');
  assert.equal(unreadable.holdings.length, 1);
  assert.equal(unreadable.holdings[0].stale, true);
  assert.equal(unreadable.holdings[0].state.basis.sourceStatus, 'file_unreadable');
});

test('索引里找不到记录引用的章节：无前章范围时仍列出并标 chapter_missing', async () => {
  const created = await fixture('章节缺失');
  await adoptNext(created, {
    title: '记录',
    text: '阿禾把钥匙收进布包。',
    stateChanges: [{
      kind: 'holding',
      subject: '石仓钥匙',
      holder: '阿禾',
      state: '阿禾把钥匙收进布包',
      basisQuote: '阿禾把钥匙收进布包。',
    }],
  });
  const indexPath = join(created.root, '.writing', 'project.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  index.chapters = index.chapters.filter(chapter => chapter.title !== '记录');
  await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');

  const result = await holdingQuery(created, '石仓钥匙');
  assert.equal(result.holdings.length, 1);
  assert.equal(result.holdings[0].stale, true);
  assert.equal(result.holdings[0].state.basis.sourceStatus, 'chapter_missing');
});

test('来源文件版本一致但原句找不到：标 quote_missing，不冒充已核实', async () => {
  const created = await fixture('原句核对');
  await adoptNext(created, {
    title: '记录',
    text: '阿禾把钥匙收进布包。',
    stateChanges: [{
      kind: 'holding',
      subject: '石仓钥匙',
      holder: '阿禾',
      state: '阿禾把钥匙收进布包',
      basisQuote: '阿禾把钥匙收进布包。',
    }],
  });
  const indexPath = join(created.root, '.writing', 'project.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const holding = index.storyRecords.find(record => record.kind === 'holding');
  assert.ok(holding);
  holding.basis.quote = '这句话不在当前正文里';
  // 只改记录里的引文，章节版本仍与索引一致，专门制造“版本对、原句找不到”。
  await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');

  const result = await holdingQuery(created, '石仓钥匙');
  assert.equal(result.holdings.length, 1);
  assert.equal(result.holdings[0].stale, true);
  assert.equal(result.holdings[0].state.basis.sourceStatus, 'quote_missing');
  assert.match(String(result.holdings[0].state.basis.sourceMessage), /原句/u);
});
