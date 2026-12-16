/**
 * F2 只读情节线薄台账：一个版本、一个时点、显式标注；待核不退回旧接点。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { PLOTLINE_LEDGER_PATH } from '../dist/index.js';
import { createFixture } from './support/fixtures.mjs';
import {
  exampleLedger,
  ledgerAlternateChapters,
  ledgerChapters,
} from './support/readonly-examples.mjs';

const ok = value => {
  assert.equal(value.ok, true, JSON.stringify(value));
  return value;
};
const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const rowOf = (result, id) => result.lines.find(row => row.lineId === id);

async function setup(t, { chapters = ledgerChapters, alternate = false } = {}) {
  const f = await createFixture({
    title: '药钱与油纸包·薄台账夹具',
    branches: [
      { id: 'main', title: '正文版', dir: '正文', chapters },
      ...(alternate ? [{ id: 'alternate', title: '备选版', dir: '备选', chapters: ledgerAlternateChapters }] : []),
    ],
  });
  t.after(() => f.cleanup());
  const index = JSON.parse(await f.readText('.writing/project.json'));
  const folder = join(f.root, ...PLOTLINE_LEDGER_PATH.split('/'));
  const data = exampleLedger(index);
  const put = (doc = data) => writeFile(folder, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  await put();
  const begin = async (branch = 'main') => {
    f.author.branchOutcome = request => ({
      kind: 'chosen',
      chapterId: request.candidates.find(row => row.branchId === branch)?.chapterId,
    });
    return ok(await f.service.begin(f.ctx, {}));
  };
  return { ...f, index, data, folder, put, begin };
}

test('F2 两条线在同一作品交错：第 3 章与第 6 章各给自己的进度，不混用', async t => {
  const f = await setup(t);
  const current = await f.begin();
  const now = ok(await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId }));
  assert.equal(now.branchId, 'main');
  assert.equal(now.throughOrder, 6);
  const medicine = rowOf(now, 'medicine');
  const parcel = rowOf(now, 'parcel');
  assert.equal(medicine.status, 'verified');
  assert.match(medicine.progress, /账结清/u);
  assert.deepEqual(medicine.pending, []);
  assert.equal(medicine.chapterOrder, 5);
  assert.equal(parcel.status, 'verified');
  assert.match(parcel.progress, /北堤/u);
  assert.deepEqual(parcel.pending, ['仍要找到柳嫂并交包']);
  assert.equal(parcel.chapterOrder, 4);

  const early = ok(await f.service.queryPlotlineLedger(f.ctx, { branchId: 'main', throughOrder: 3 }));
  assert.deepEqual(rowOf(early, 'medicine').pending, ['还有二十钱未还']);
  assert.equal(rowOf(early, 'medicine').chapterOrder, 3);
  assert.equal(rowOf(early, 'parcel').chapterOrder, 2);
  assert.match(rowOf(early, 'parcel').progress, /还没|受托/u);
  assert.equal(rowOf(early, 'parcel').pending[0], '包还没交到柳嫂手上');

  const only = ok(await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId, lineId: 'parcel' }));
  assert.deepEqual(only.lines.map(row => row.lineId), ['parcel']);
});

test('F2 末项证据失效：只报待核，不回退到旧接点冒充当前状态', async t => {
  const f = await setup(t);
  const current = await f.begin();
  const checkpoint = f.data.lines.find(line => line.id === 'medicine').checkpoints.find(cp => cp.chapterOrder === 5);
  const quote = checkpoint.basis.quote;
  checkpoint.basis.quote = '并不存在的结清依据。';
  checkpoint.progress = '这条无据的进度';
  await f.put();
  let result = ok(await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId }));
  assert.deepEqual(rowOf(result, 'medicine'), {
    lineId: 'medicine', title: '归还药钱', chapterId: checkpoint.basis.chapterId, chapterOrder: 5,
    status: 'needs_review', reason: 'quote_missing',
  });
  assert.doesNotMatch(JSON.stringify(result), /无据的进度|并不存在/u);
  assert.equal(rowOf(result, 'parcel').status, 'verified', '另一条线不受牵连，仍取本线自己的末项');

  checkpoint.basis.quote = quote;
  await f.put();
  await writeFile(join(f.root, '正文', '第005章-结账.md'), `${quote}后来补的一笔。`, 'utf8');
  result = ok(await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId }));
  assert.equal(rowOf(result, 'medicine').status, 'needs_review');
  assert.equal(rowOf(result, 'medicine').reason, 'file_changed');
  assert.equal(rowOf(result, 'medicine').progress, undefined);
});

test('F2 试稿不算：未采用草稿不进台账，超时点与章序错配被拒绝', async t => {
  const f = await setup(t);
  const current = await f.begin();
  const draft = ok(await f.service.freezeDraft(f.ctx, { continuationId: current.continuationId, text: '阿棠把钱全还了。' }));
  assert.equal(draft.ok, true);
  const afterDraft = ok(await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId }));
  assert.match(rowOf(afterDraft, 'medicine').progress, /账结清/u);
  assert.equal(afterDraft.throughOrder, 6);

  const overTip = await f.service.queryPlotlineLedger(f.ctx, { branchId: 'main', throughOrder: 7 });
  assert.equal(overTip.ok, false);
  assert.equal(overTip.code, 'plotline_ledger_order_invalid');

  const badLine = await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId, lineId: '药钱 线?' });
  assert.equal(badLine.ok, false);
  assert.equal(badLine.code, 'plotline_ledger_line_id_invalid');

  const conflict = await f.service.queryPlotlineLedger(f.ctx, {
    continuationId: current.continuationId, branchId: 'main', throughOrder: 3,
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'plotline_ledger_scope_conflict');
});

test('F2 平行版本隔离：另一版本只取自己的接点，不串正文与标注', async t => {
  const f = await setup(t, { alternate: true });
  const current = await f.begin('alternate');
  const result = ok(await f.service.queryPlotlineLedger(f.ctx, { continuationId: current.continuationId }));
  assert.equal(result.branchId, 'alternate');
  const parcel = rowOf(result, 'parcel');
  assert.equal(parcel.status, 'verified');
  assert.match(parcel.progress, /接包/u);
  assert.equal(rowOf(result, 'medicine'), undefined, '另一版本没有药钱接点，不借用主版本标注');
  assert.doesNotMatch(JSON.stringify(result), /只还了十钱|账结清/u);

  const multi = await f.service.queryPlotlineLedger(f.ctx, {});
  assert.equal(multi.ok, false);
  assert.equal(multi.code, 'plotline_ledger_branch_required');
});

test('F2 只读：查询前后六章正文、正式索引与台账哈希不变', async t => {
  const f = await setup(t);
  await f.begin();
  const files = ['.writing/project.json', PLOTLINE_LEDGER_PATH,
    ...Array.from({ length: 6 }, (_, i) => `正文/第00${String(i + 1)}章-${['借钱', '托包', '还一笔', '问路', '结账', '卖鱼'][i]}.md`)];
  const before = new Map(await Promise.all(files.map(async path => [path, await sha(join(f.root, ...path.split('/')))])));
  ok(await f.service.queryPlotlineLedger(f.ctx, { branchId: 'main', throughOrder: 6 }));
  ok(await f.service.queryPlotlineLedger(f.ctx, { branchId: 'main', throughOrder: 3, lineId: 'parcel' }));
  const after = new Map(await Promise.all(files.map(async path => [path, await sha(join(f.root, ...path.split('/')))])));
  assert.deepEqual(after, before);
});
