/**
 * 0.2.7 → 0.2.4 回退演练：原作品不动，兼容副本单独生成；换包不是回退，删除 storyRecords 也不是。
 * 只使用临时虚构作品，不安装、不重启、不碰正式作品。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture, readRel } from './support/fixtures.mjs';
import { adoptNext, approve } from './support/story-fixtures.mjs';
import { createRollbackCopy } from '../scripts/rollback-to-0.2.4.mjs';
import { parseProjectIndex } from '../dist/index.js';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

let reference;
try {
  reference = await import('../../writing-0.2.4-author-habits-0205/dist/index.js');
} catch {
  reference = undefined;
}

test('0.2.7 写入后回退 0.2.4：直接换包读不了 v4；兼容副本保全新版索引和正文', {
  skip: reference === undefined ? '需要同级 writing-0.2.4-author-habits-0205/dist 才能对照真实 0.2.4' : false,
}, async () => {
  const created = await createFixture({
    title: '渡口的药包',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-雨夜.md': '雨下了一整夜。\n阿禾把石仓钥匙收进布包。',
        '第002章-来信.md': '顾遥在渡口等药。\n阿禾答应三日内送到。',
      },
    }],
  });
  cleanups.push(created.cleanup);

  const { adopted: adoptedChapter } = await adoptNext(created, {
    title: '托付',
    text: '阿禾把钥匙交给顾遥。\n她说，三日内把药送到渡口。',
    stateChanges: [
      {
        kind: 'holding',
        subject: '石仓钥匙',
        subjectKind: 'item',
        owner: '林家',
        holder: '顾遥',
        state: '阿禾把钥匙交给顾遥',
        basisQuote: '阿禾把钥匙交给顾遥。',
      },
      {
        kind: 'promise',
        promiseKind: 'promise',
        promisor: '阿禾',
        promisee: '顾遥',
        content: '三日内把药送到渡口',
        terms: '三日内',
        basisQuote: '三日内把药送到渡口',
      },
    ],
    knowledgeChanges: [{
      holder: '阿禾',
      content: '答应顾遥三日内把药送到渡口',
      acquisition: 'told',
      belief: 'unknown',
      memory: 'unknown',
      basisQuote: '三日内把药送到渡口',
    }],
  });

  const v3Text = await readRel(created.root, '.writing/project.json');
  const v3 = JSON.parse(v3Text);
  const chapterText = await readFile(join(created.root, ...adoptedChapter.chapter.file.split('/')), 'utf8');
  const v3Hash = sha256(v3Text);
  const chapterHash = sha256(chapterText);
  assert.equal(v3.version, 4);
  assert.equal(v3.storyRecords.length, 2);
  assert.equal(v3.knowledgeRecords.length, 1);
  assert.equal(v3.chapters.length, 3);

  // 直接拿 0.2.4 读 v3 原作品：必须失败，不能把“换包”当成回退。
  const direct = reference.parseProjectIndex(v3);
  assert.equal(direct.ok, false);
  assert.match(direct.errors.join('；'), /version/u);

  const temp = await mkdtemp(join(tmpdir(), 'dsh-writing-rollback-'));
  const outDir = join(temp, 'compat-0.2.4');
  cleanups.push(() => rm(temp, { recursive: true, force: true }));
  const copy = await createRollbackCopy({
    projectDir: created.root,
    outDir,
    now: '2026-12-11T00:00:00.000Z',
  });
  assert.equal(copy.storyRecordCount, 2);
  assert.equal(copy.chapterCount, 3);

  // 原作品：索引、章节正文、hash 全部原样。
  assert.equal(await readRel(created.root, '.writing/project.json'), v3Text);
  assert.equal(sha256(await readRel(created.root, '.writing/project.json')), v3Hash);
  assert.equal(await readFile(join(created.root, ...adoptedChapter.chapter.file.split('/')), 'utf8'), chapterText);
  assert.equal(sha256(await readFile(join(created.root, ...adoptedChapter.chapter.file.split('/')), 'utf8')), chapterHash);
  assert.equal((await stat(join(created.root, '.writing/work'))).isDirectory(), true, '原作工作记录不能被搬走');

  // 兼容副本：0.2.4 能读 v1 索引，正文仍在。
  const v1Text = await readFile(copy.v1IndexPath, 'utf8');
  const v1 = JSON.parse(v1Text);
  assert.equal(v1.version, 1);
  assert.equal(v1.storyRecords, undefined);
  assert.equal(v1.chapters.length, 3);
  const refParsed = reference.parseProjectIndex(v1);
  assert.equal(refParsed.ok, true, JSON.stringify(refParsed));
  assert.equal(refParsed.index.chapters.length, 3);
  const refPredecessor = reference.resolvePredecessor(refParsed.index, {});
  assert.equal(refPredecessor.status, 'selected');
  assert.equal(refPredecessor.candidate.chapterId, adoptedChapter.chapter.chapterId);

  // 旁车文件保留完整 v3 记录，不是删字段硬降。
  const sidecar = JSON.parse(await readFile(copy.sidecarPath, 'utf8'));
  assert.equal(sidecar.storyRecords.length, 2);
  assert.deepEqual(sidecar.storyRecords, v3.storyRecords);
  assert.deepEqual(sidecar.knowledgeRecords, v3.knowledgeRecords);
  assert.equal(sidecar.sourceIndexSha256, v3Hash);
  assert.match(await readFile(copy.readmePath, 'utf8'), /不要把这里的 `project.json` 覆盖回原作品/u);

  // 回到 0.2.7：原 v3 索引仍完整可读，记录和正文都没有丢。
  const back = parseProjectIndex(JSON.parse(await readRel(created.root, '.writing/project.json')));
  assert.equal(back.ok, true);
  assert.equal(back.index.storyRecords.length, 2);
  assert.equal(back.index.storyRecords.filter(record => record.kind === 'holding')[0].holdingId.length > 0, true);
  assert.equal(sha256(await readFile(join(created.root, ...adoptedChapter.chapter.file.split('/')), 'utf8')), chapterHash);
});

test('返迁不能预放正式章文件：先复现 chapter_file_conflict，再让 0.2.7 从草稿自己落盘', async () => {
  const created = await createFixture({
    title: '返迁演练',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-雨夜.md': '雨下了一整夜。',
        '第002章-来信.md': '信是早上到的。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  await adoptNext(created, { title: '旧章', text: '阿禾在渡口等消息。' });

  const temp = await mkdtemp(join(tmpdir(), 'dsh-writing-return-'));
  cleanups.push(() => rm(temp, { recursive: true, force: true }));
  const compat = join(temp, 'compat-0.2.4');
  await createRollbackCopy({ projectDir: created.root, outDir: compat });

  // 0.2.4 兼容副本里新写的一章；返回时它是素材，不是正式章文件。
  const newText = '阿禾把药送到渡口。\n';
  const compatChapter = join(compat, '正文', '第004章-返迁.md');
  await writeFile(compatChapter, newText, 'utf8');

  // 手册早先的错误做法：把素材预放到原作品正文目录的正式文件名下。
  const target = join(created.root, '正文', '第004章-返迁.md');
  await writeFile(target, newText, 'utf8');

  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '阿禾把药送到渡口。',
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  created.author.adoptionOutcome = approve;
  const conflicted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '返迁',
  });
  assert.equal(conflicted.ok, false);
  assert.equal(conflicted.code, 'chapter_file_conflict');

  // 正确做法：把预放文件撤掉，正式章文件由 0.2.7 采用时生成。
  await rm(target);
  const adopted = await created.service.adoptDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '返迁',
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  assert.equal(adopted.chapter.file, '正文/第004章-返迁.md');
  assert.equal(await readFile(target, 'utf8'), newText);
  assert.equal(await readFile(compatChapter, 'utf8'), newText, '兼容副本素材保持原样');
});
