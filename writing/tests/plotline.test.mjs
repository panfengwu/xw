/**
 * 剧情线回查只读原型：
 * - 同一卷两件事按查询词分开；
 * - 最后命中的段落是原句，不是完成结论；
 * - 只读已登记章节，试稿不算；
 * - 查询按接点截断，按 limit 只返回最近步骤。
 */

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createFixture } from './support/fixtures.mjs';

const cleanups = [];
after(async () => {
  await Promise.all(cleanups.map(cleanup => cleanup()));
});

async function fixture() {
  const created = await createFixture({
    title: '剧情线回查',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-药钱.md': '甲把乙欠药铺的药钱记到自己名下。',
        '第002章-结清.md': '掌柜说药钱已经有人结清。',
        '第003章-托包.md': '乙把一只油纸包交给甲，请他留到天黑。',
        '第004章-挪船.md': '天擦黑，有人催甲挪船。甲把船撑到上湾，系好缆。',
        '第005章-回来.md': '乙回到渡口，船不在了。她问收网的船工：“这船几时走的？往哪边？”',
      },
    }],
  });
  cleanups.push(created.cleanup);
  return created;
}

test('剧情线回查：两件事分开，最后命中是问路原句，不把问路写成找到', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  assert.equal(begun.ok, true, JSON.stringify(begun));

  const packageLine = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['油纸包', '上湾', '这船'],
  });
  assert.equal(packageLine.ok, true, JSON.stringify(packageLine));
  assert.deepEqual(packageLine.terms, ['油纸包', '上湾', '这船']);
  assert.equal(packageLine.hits.length, 3);
  assert.deepEqual(packageLine.hits.map(step => step.chapterOrder), [3, 4, 5]);
  assert.equal(packageLine.lastHit.chapterOrder, 5);
  assert.match(packageLine.lastHit.quote, /这船几时走的/u);
  assert.ok(!packageLine.lastHit.quote.includes('找到了甲'));
  assert.match(packageLine.note, /试稿.*不算/u);
  assert.match(packageLine.note, /不证明/u);

  const moneyLine = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['药钱'],
  });
  assert.equal(moneyLine.ok, true, JSON.stringify(moneyLine));
  assert.deepEqual(moneyLine.hits.map(step => step.chapterOrder), [1, 2]);
  assert.ok(!moneyLine.hits.some(step => step.quote.includes('油纸包')));
  assert.ok(!JSON.stringify(moneyLine.hits).includes('上湾'));

  const limited = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['油纸包', '上湾', '这船'],
    limit: 1,
  });
  assert.equal(limited.ok, true, JSON.stringify(limited));
  assert.equal(limited.hits.length, 1);
  assert.equal(limited.hits[0].chapterOrder, 5);
  assert.equal(limited.lastHit.chapterOrder, 5);
  assert.equal(limited.counts.matches, 3);
  assert.equal(limited.truncated, true);
});

test('剧情线回查：试稿里的“找到了甲”不算已发生', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  const draft = await created.service.freezeDraft(created.ctx, {
    continuationId: begun.continuationId,
    text: '乙找到了甲。',
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  await created.service.reviewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '可以请作者确认。',
    findings: [],
  });
  const preview = await created.service.previewDraft(created.ctx, {
    continuationId: begun.continuationId,
    draftId: draft.draftId,
    chapterTitle: '找到',
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));

  const result = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['找到了甲'],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.hits.length, 0);
  assert.equal(result.lastHit, undefined);
  assert.equal(result.counts.matches, 0);
});

test('剧情线回查：章节文件被改过，不当作已采用正文', async () => {
  const created = await fixture();
  const begun = await created.service.begin(created.ctx, {});
  const chapter = join(created.root, '正文', '第004章-挪船.md');
  await writeFile(chapter, '天擦黑，有人催甲挪船。甲把船撑到上湾，系好缆。\n又补了一句。\n', 'utf8');
  const result = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['上湾'],
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.hits.length, 0);
  assert.equal(result.counts.changedChapters, 1);
  assert.match(result.note, /改过的文件不算/u);
});

test('剧情线回查：同词不同事，鱼贩的油纸包不能代替乙问路；可分批往前查', async () => {
  const created = await createFixture({
    title: '同词不同事',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: {
        '第001章-药钱.md': '甲把乙欠药铺的药钱记到自己名下。',
        '第002章-结清.md': '掌柜说药钱已经有人结清。',
        '第003章-托包.md': '乙把一只油纸包交给甲，请他留到天黑。',
        '第004章-挪船.md': '天擦黑，有人催甲挪船。甲把船撑到上湾，系好缆。',
        '第005章-回来.md': '乙回到渡口，船不在了。她问收网的船工：“这船几时走的？往哪边？”',
        '第006章-鱼贩.md': '鱼贩把一只油纸包放在船头，包里是鱼。',
      },
    }],
  });
  cleanups.push(created.cleanup);
  const begun = await created.service.begin(created.ctx, {});
  const firstPage = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['油纸包'],
    scanLimit: 2,
  });
  assert.equal(firstPage.ok, true, JSON.stringify(firstPage));
  assert.equal(firstPage.hits.length, 1);
  assert.equal(firstPage.hits[0].chapterOrder, 6);
  assert.match(firstPage.hits[0].quote, /鱼贩/u);
  assert.equal(firstPage.lastHit.chapterOrder, 6);
  assert.equal(firstPage.scan.complete, false);
  assert.equal(firstPage.scan.nextBeforeOrder, 5);

  const secondPage = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['油纸包'],
    scanLimit: 2,
    beforeOrder: 5,
  });
  assert.equal(secondPage.ok, true, JSON.stringify(secondPage));
  assert.equal(secondPage.hits.length, 1);
  assert.equal(secondPage.hits[0].chapterOrder, 3);
  assert.match(secondPage.hits[0].quote, /乙把一只油纸包交给甲/u);
  assert.equal(secondPage.scan.complete, false);
  assert.equal(secondPage.scan.nextBeforeOrder, 3);

  const question = await created.service.queryPlotline(created.ctx, {
    continuationId: begun.continuationId,
    matters: ['这船'],
    scanLimit: 2,
  });
  assert.equal(question.ok, true, JSON.stringify(question));
  assert.equal(question.lastHit.chapterOrder, 5);
  assert.match(question.lastHit.quote, /这船几时走的/u);
  assert.ok(!JSON.stringify(question.hits).includes('鱼贩'));
});

test('剧情线回查：跨支线分页必须限定支线；逐页收齐与一次查完一致', async () => {
  const created = await createFixture({
    title: '跨支线分页',
    branches: [
      {
        id: 'main', title: '主线', dir: '正文/主线',
        chapters: {
          '第001章-主线一.md': '渡口主线第一件。',
          '第002章-主线二.md': '渡口主线第二件。',
        },
      },
      {
        id: 'side', title: '旁支', dir: '正文/旁支',
        chapters: {
          '第001章-旁支一.md': '渡口旁支第一件。',
          '第002章-旁支二.md': '渡口旁支第二件。',
        },
      },
    ],
  });
  cleanups.push(created.cleanup);

  const all = await created.service.queryPlotline(created.ctx, { matters: ['渡口'] });
  assert.equal(all.ok, true, JSON.stringify(all));
  assert.equal(all.hits.length, 4);

  const unsafe = await created.service.queryPlotline(created.ctx, { matters: ['渡口'], scanLimit: 1 });
  assert.equal(unsafe.ok, false);
  assert.equal(unsafe.code, 'branch_scope_required');

  for (const branchId of ['main', 'side']) {
    const whole = await created.service.queryPlotline(created.ctx, {
      branchId,
      matters: ['渡口'],
      scanLimit: 10,
    });
    assert.equal(whole.ok, true, JSON.stringify(whole));
    assert.equal(whole.hits.length, 2);
    assert.equal(whole.scan.complete, true);

    const first = await created.service.queryPlotline(created.ctx, {
      branchId,
      matters: ['渡口'],
      scanLimit: 1,
    });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.scan.branchScoped, true);
    assert.equal(first.scan.complete, false);
    assert.equal(typeof first.scan.nextBeforeOrder, 'number');

    const second = await created.service.queryPlotline(created.ctx, {
      branchId,
      matters: ['渡口'],
      scanLimit: 1,
      beforeOrder: first.scan.nextBeforeOrder,
    });
    assert.equal(second.ok, true, JSON.stringify(second));

    const collected = [...first.hits, ...second.hits].map(hit => `${hit.chapterId}:${hit.chapterOrder}`);
    const expected = whole.hits.map(hit => `${hit.chapterId}:${hit.chapterOrder}`);
    assert.deepEqual(collected.sort(), expected.sort());
    assert.equal(new Set(collected).size, collected.length, '逐页不能重复');
  }
});

test('剧情线回查：没有查询词时拒绝翻全书', async () => {
  const created = await fixture();
  const result = await created.service.queryPlotline(created.ctx, {});
  assert.equal(result.ok, false);
  assert.equal(result.code, 'plotline_terms_required');
});
