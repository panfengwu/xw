import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createChapterLine, readSelected } from '../dist/application/series-chapter.js';

const hash = text => 'sha256:' + createHash('sha256').update(text).digest('hex');
const EDITION = { workspace: 'W01', book: 'BK01', line: 'MAIN', version: 'V01', world: 'G01', anchors: 'K01' };
const FIRST = 'FIRST。\n';
const YI = '乙_B02。\n\nB-END。\n';
const JIA = '甲_A02。\n\nA-END。\n';

function parentChapter(over = {}) {
  return {
    edition: { ...EDITION },
    order: 1,
    parent: null,
    title: 'T1',
    text: FIRST,
    revision: hash(FIRST),
    draft: 'D01',
    review: 'R01',
    card: 'K01',
    ...over,
  };
}
function makeParent(over = {}) {
  return { generation: 1, chapter: parentChapter(over) };
}
function take(result) {
  assert.equal(result?.ok, true, JSON.stringify(result));
  return result.value;
}
function failCode(result, code) {
  assert.equal(result?.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  if (code !== undefined) assert.equal(result.code, code);
  return result;
}

function makeHost(initial = makeParent(), options = {}) {
  let selected = structuredClone(initial);
  let seq = 100;
  const counts = { select: 0, replace: 0, current: 0, hash: 0, issue: 0 };
  const control = {
    get: () => (selected === undefined ? undefined : structuredClone(selected)),
    set: next => { selected = next === undefined ? undefined : structuredClone(next); },
  };
  const port = {
    hash: text => {
      counts.hash += 1;
      if (options.hash) return options.hash(text, counts);
      return hash(text);
    },
    issue: () => {
      counts.issue += 1;
      if (options.issue) return options.issue(counts);
      return `S${String(++seq)}`;
    },
    current: async () => {
      counts.current += 1;
      if (options.current) return options.current(counts, control);
      return control.get();
    },
    select: async cards => {
      counts.select += 1;
      if (options.select) return options.select(cards, control, counts);
      const pick = options.pick ? options.pick(cards) : cards[0];
      return pick ? pick.card : null;
    },
    replaceIfCurrent: async (expected, child) => {
      counts.replace += 1;
      if (options.replace) return options.replace(expected, child, control, counts);
      assert.deepEqual(expected, selected);
      selected = { chapter: structuredClone(child), generation: expected.generation + 1 };
      return true;
    },
  };
  return { port, counts, control };
}

async function frozen(line, title, text) {
  const draft = take(await line.freeze(title, text));
  assert.equal(take(await line.read(draft.draft)).text, draft.text);
  take(await line.review({ draftId: draft.draft, verdict: 'pass', summary: 'R', findings: [] }));
  return draft;
}

test('readSelected：空记录 missing，不写状态', async () => {
  let calls = 0;
  const port = { current: async () => { calls += 1; return undefined; }, hash: text => hash(text) };
  failCode(await readSelected(port), 'missing');
  assert.equal(calls, 1);
});

test('readSelected：合法父版返回规范副本，不与宿主共享引用', async () => {
  const h = makeHost();
  const selected = take(await readSelected(h.port));
  assert.equal(selected.generation, 1);
  assert.deepEqual(selected.chapter, parentChapter());
  selected.chapter.edition.world = 'MUTATED';
  selected.chapter.title = 'MUTATED';
  selected.chapter.edition.line = 'MUTATED';
  assert.deepEqual(h.control.get(), makeParent());
});

test('readSelected：形状、范围、首末章与自指校验', async () => {
  const cases = [];
  const add = (name, mutate) => {
    const p = makeParent();
    mutate(p);
    cases.push([name, p]);
  };
  add('generation 负', p => { p.generation = -1; });
  add('generation 非整数', p => { p.generation = 1.5; });
  add('generation 非数', p => { p.generation = '1'; });
  add('chapter 缺失', p => { delete p.chapter; });
  add('edition 缺 world', p => { delete p.chapter.edition.world; });
  add('edition 空白', p => { p.chapter.edition.line = ' MAIN'; });
  add('edition 空串', p => { p.chapter.edition.anchors = ''; });
  add('order 零', p => { p.chapter.order = 0; });
  add('order 非整数', p => { p.chapter.order = 1.2; });
  add('首章 parent 非 null', p => { p.chapter.parent = 'V00'; });
  add('后章 parent 缺失', p => { p.chapter.order = 2; p.chapter.parent = null; });
  add('后章 parent 自指版号', p => { p.chapter.order = 2; p.chapter.parent = 'V01'; });
  add('后章 parent 自指哈希', p => { p.chapter.order = 2; p.chapter.parent = p.chapter.revision; });
  add('title 空', p => { p.chapter.title = ''; });
  add('title 仅空白', p => { p.chapter.title = '   '; });
  add('text 空白', p => { p.chapter.text = ' \n '; });
  add('revision 格式', p => { p.chapter.revision = 'not-a-hash'; });
  add('draft 带空白', p => { p.chapter.draft = ' D01'; });
  add('review 非字符串', p => { p.chapter.review = 7; });
  add('card 空', p => { p.chapter.card = ''; });
  for (const [name, p] of cases) {
    const h = makeHost(p);
    const r = await readSelected(h.port);
    assert.equal(r.ok, false, name);
    assert.deepEqual(Object.keys(r).sort(), ['code', 'ok'], name);
    assert.equal(r.code, 'invalid', name);
  }
});

test('readSelected：正文被篡改即 stale，端口异常 unavailable', async () => {
  const tampered = makeParent();
  tampered.chapter.text = 'TAMPERED。\n';
  failCode(await readSelected(makeHost(tampered).port), 'stale');
  failCode(await readSelected(makeHost(makeParent(), { hash: () => { throw new Error('down'); } }).port), 'unavailable');
  failCode(await readSelected(makeHost(makeParent(), { hash: () => 'md5:abc' }).port), 'unavailable');
  failCode(await readSelected(makeHost(makeParent(), { current: () => { throw new Error('down'); } }).port), 'unavailable');
  failCode(await readSelected({ current: async () => undefined }), 'invalid');
  const orderTwo = makeParent({ order: 2, parent: 'V00' });
  assert.equal(take(await readSelected(makeHost(orderTwo).port)).chapter.parent, 'V00');
});

test('未登记一章冻结乙甲并单选乙，另一实例按乙开始第三章', async () => {
  const h = makeHost();
  const line = createChapterLine(h.port);
  const started = take(await line.start());
  assert.equal(started.chapter.text, FIRST);
  assert.equal(h.counts.select, 0);
  assert.equal(h.counts.replace, 0);

  const yi = take(await line.freeze('T2', YI));
  assert.equal(take(await line.read(yi.draft)).text, YI);
  take(await line.review({ draftId: yi.draft, verdict: 'pass', summary: 'R', findings: [] }));
  const yiShown = take(await line.preview(yi.draft));
  assert.equal(yiShown.order, 2);
  assert.equal(yiShown.parent, 'V01');
  assert.equal(yiShown.title, 'T2');
  assert.equal(yiShown.text, YI);
  assert.notEqual(yiShown.edition.version, 'V01');
  assert.deepEqual({ ...yiShown.edition, version: 'V01' }, EDITION);

  const jia = take(await line.freeze('T2', JIA));
  assert.equal(take(await line.read(jia.draft)).text, JIA);
  take(await line.review({ draftId: jia.draft, verdict: 'pass', summary: 'R', findings: [] }));
  const jiaShown = take(await line.preview(jia.draft));
  assert.equal(jiaShown.order, 2);
  assert.notEqual(jiaShown.edition.version, yiShown.edition.version);
  assert.notEqual(jiaShown.card, yiShown.card);
  assert.equal(h.counts.select, 0);
  assert.equal(h.counts.replace, 0);
  assert.deepEqual(h.control.get(), makeParent());

  const chosen = take(await line.choose());
  assert.equal(chosen.generation, 2);
  assert.equal(chosen.chapter.text, YI);
  assert.equal(chosen.chapter.parent, 'V01');
  assert.equal(chosen.chapter.order, 2);
  assert.deepEqual(chosen.chapter.edition, yiShown.edition);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
  const again = take(await line.choose());
  assert.deepEqual(again, chosen);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);

  failCode(await line.freeze('T3', '后来。\n'), 'stale');
  failCode(await line.preview(yi.draft), 'stale');
  failCode(await line.read(yi.draft), 'stale');
  failCode(await line.review({ draftId: yi.draft, verdict: 'pass', summary: 'R', findings: [] }), 'stale');

  const line2 = createChapterLine(h.port);
  const started2 = take(await line2.start());
  assert.equal(started2.generation, 2);
  assert.equal(started2.chapter.parent, 'V01');
  assert.equal(started2.chapter.text, YI);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
  const third = take(await line2.freeze('T3', '第三章草稿。\n\n\n尾。\n'));
  assert.equal(take(await line2.read(third.draft)).text, '第三章草稿。\n\n\n尾。\n');
  take(await line2.review({ draftId: third.draft, verdict: 'pass', summary: 'R', findings: [] }));
  const thirdShown = take(await line2.preview(third.draft));
  assert.equal(thirdShown.order, 3);
  assert.equal(thirdShown.parent, yiShown.edition.version);
  assert.deepEqual({ ...thirdShown.edition, version: yiShown.edition.version }, yiShown.edition);
  assert.equal(thirdShown.text, '第三章草稿。\n\n\n尾。\n');
  assert.equal(h.control.get().generation, 2);
  assert.equal(h.control.get().chapter.text, YI);
});

test('同稿同审核重展示共享版号但各有卡号；被换下的旧卡不能提交', async () => {
  let pickCard = null;
  let offered = [];
  const h = makeHost(makeParent(), { select: cards => { offered = cards; return pickCard; } });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = await frozen(line, 'T2', YI);
  const first = take(await line.preview(d.draft));
  const second = take(await line.preview(d.draft));
  assert.equal(first.edition.version, second.edition.version);
  assert.notEqual(first.card, second.card);
  assert.equal(first.review, second.review);
  assert.equal(first.draft, second.draft);
  assert.equal(second.text, YI);
  pickCard = first.card;
  failCode(await line.choose(), 'stale');
  assert.equal(offered.length, 1);
  assert.equal(offered[0].card, second.card);
  assert.equal(h.counts.replace, 0);
  failCode(await line.choose(), 'stale');
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 0);

  let pick2 = null;
  const h2 = makeHost(makeParent(), { select: cards => { pick2 = cards[0].card; return pick2; } });
  const line2 = createChapterLine(h2.port);
  take(await line2.start());
  const d2 = await frozen(line2, 'T2', YI);
  take(await line2.preview(d2.draft));
  const newest = take(await line2.preview(d2.draft));
  const chosen = take(await line2.choose());
  assert.equal(pick2, newest.card);
  assert.equal(chosen.chapter.text, YI);
  assert.equal(chosen.chapter.card, newest.card);
  assert.equal(h2.counts.replace, 1);
});

test('同文异审各有版号卡号，身份不按全文合并，可就标题选', async () => {
  const shared = '相同正文。\n';
  let offered = [];
  const h = makeHost(makeParent(), {
    select: cards => {
      offered = cards;
      return cards.find(card => card.title === '标题乙')?.card ?? null;
    },
  });
  const line = createChapterLine(h.port);
  take(await line.start());
  const a = take(await line.freeze('标题甲', shared));
  const b = take(await line.freeze('标题乙', shared));
  assert.equal(a.text, b.text);
  assert.notEqual(a.draft, b.draft);
  take(await line.read(a.draft));
  take(await line.read(b.draft));
  const ra = take(await line.review({ draftId: a.draft, verdict: 'pass', summary: 'R', findings: [] }));
  const rb = take(await line.review({ draftId: b.draft, verdict: 'pass', summary: 'R', findings: [] }));
  assert.notEqual(ra, rb);
  const pa = take(await line.preview(a.draft));
  const pb = take(await line.preview(b.draft));
  assert.equal(pa.text, shared);
  assert.equal(pb.text, shared);
  assert.notEqual(pa.edition.version, pb.edition.version);
  assert.notEqual(pa.card, pb.card);
  assert.notEqual(pa.review, pb.review);
  const chosen = take(await line.choose());
  assert.equal(offered.length, 2);
  assert.equal(offered[0].excerpt, shared);
  assert.equal(offered[1].excerpt, shared);
  assert.equal(offered[0].title, '标题甲');
  assert.equal(offered[1].title, '标题乙');
  assert.equal(chosen.chapter.title, '标题乙');
  assert.equal(chosen.chapter.text, shared);
  assert.equal(chosen.chapter.edition.version, pb.edition.version);
  assert.notEqual(chosen.chapter.edition.version, pa.edition.version);
  assert.equal(h.counts.replace, 1);
});

test('旧稿重审撤销该稿旧卡，另一稿的卡不受影响', async () => {
  let pickCard = null;
  const h = makeHost(makeParent(), { select: () => pickCard });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d1 = await frozen(line, '稿一', '稿一正文。\n');
  const d2 = await frozen(line, '稿二', '稿二正文。\n');
  const oldCard = take(await line.preview(d1.draft));
  const card2 = take(await line.preview(d2.draft));
  assert.notEqual(oldCard.card, card2.card);
  take(await line.review({ draftId: d1.draft, verdict: 'pass', summary: 'R2', findings: [] }));
  assert.equal(h.control.get().generation, 1);
  const fresh = take(await line.preview(d1.draft));
  assert.notEqual(fresh.review, oldCard.review);
  assert.notEqual(fresh.edition.version, oldCard.edition.version);
  pickCard = oldCard.card;
  failCode(await line.choose(), 'stale');
  assert.equal(h.counts.replace, 0);
  assert.equal(h.counts.select, 1);

  let pick2 = null;
  const h2 = makeHost(makeParent(), { select: () => pick2 });
  const line2 = createChapterLine(h2.port);
  take(await line2.start());
  const e1 = await frozen(line2, '稿一', '稿一正文。\n');
  const e2 = await frozen(line2, '稿二', '稿二正文。\n');
  take(await line2.preview(e1.draft));
  const keep2 = take(await line2.preview(e2.draft));
  take(await line2.review({ draftId: e1.draft, verdict: 'pass', summary: 'R2', findings: [] }));
  const re1 = take(await line2.preview(e1.draft));
  assert.notEqual(re1.card, keep2.card);
  pick2 = keep2.card;
  const chosen2 = take(await line2.choose());
  assert.equal(chosen2.chapter.text, '稿二正文。\n');
  assert.equal(chosen2.chapter.card, keep2.card);
  assert.equal(h2.counts.replace, 1);

  let pick3 = null;
  const h3 = makeHost(makeParent(), { select: () => pick3 });
  const line3 = createChapterLine(h3.port);
  take(await line3.start());
  const f1 = await frozen(line3, '稿一', '稿一正文。\n');
  const f2 = await frozen(line3, '稿二', '稿二正文。\n');
  take(await line3.preview(f1.draft));
  take(await line3.preview(f2.draft));
  take(await line3.review({ draftId: f1.draft, verdict: 'pass', summary: 'R2', findings: [] }));
  const g1 = take(await line3.preview(f1.draft));
  pick3 = g1.card;
  const chosen3 = take(await line3.choose());
  assert.equal(chosen3.chapter.text, '稿一正文。\n');
  assert.equal(chosen3.chapter.card, g1.card);
});

test('仅 pass 可预览；阻断审核留下审核号但不产卡、不可选', async () => {
  let picked = 0;
  const h = makeHost(makeParent(), { select: () => { picked += 1; return null; } });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = take(await line.freeze('T2', YI));
  take(await line.read(d.draft));
  const blockedReview = take(await line.review({
    draftId: d.draft,
    verdict: 'blocked',
    summary: '仍有问题',
    findings: [{ severity: 'blocking', quote: '乙_B02', note: '需要改' }],
  }));
  assert.equal(typeof blockedReview, 'string');
  failCode(await line.preview(d.draft), 'blocked');
  failCode(await line.choose(), 'blocked');
  assert.equal(picked, 0);
  assert.equal(h.counts.replace, 0);
  take(await line.review({ draftId: d.draft, verdict: 'pass', summary: '修好了', findings: [] }));
  const shown = take(await line.preview(d.draft));
  assert.equal(shown.text, YI);
  assert.equal(h.counts.select, 0);
});

test('review 要求读过并真正经 validateReview 核引文、阻断与稿号', async () => {
  const h = makeHost();
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = take(await line.freeze('T2', YI));
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [] }), 'blocked');
  failCode(await line.review({ draftId: 'NO-SUCH', verdict: 'pass', summary: 'R', findings: [] }), 'missing');
  assert.equal(take(await line.read(d.draft)).draft, d.draft);
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: '  ', findings: [] }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [{ severity: 'blocking', quote: '乙_B02', note: 'x' }] }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'blocked', summary: 'R', findings: [] }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [{ severity: 'advisory', quote: '不存在的引文', note: 'x' }] }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [{ severity: 'blocking', quote: '乙_B02', note: 'x' }] }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'maybe', summary: 'R', findings: [] }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: 'x' }), 'invalid');
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [null] }), 'invalid');
  failCode(await line.review(null), 'invalid');
  failCode(await line.preview(d.draft), 'missing');
  const reviewId = take(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [{ severity: 'advisory', quote: '乙_B02', note: '可再看' }] }));
  assert.equal(typeof reviewId, 'string');
  const shown = take(await line.preview(d.draft));
  assert.equal(shown.review, reviewId);
  assert.equal(shown.text, YI);
});

test('freeze 规范化并保留空行；空稿、空白标题与坏输入拒绝', async () => {
  const h = makeHost();
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = take(await line.freeze('T2', '  A\r\nB\r\n\r\nC  '));
  assert.equal(d.text, '  A\nB\n\nC  ');
  assert.equal(d.revision, hash('  A\nB\n\nC  '));
  assert.equal(take(await line.read(d.draft)).text, '  A\nB\n\nC  ');
  failCode(await line.freeze('T2', ''), 'invalid');
  failCode(await line.freeze('T2', ' \r\n \n '), 'invalid');
  failCode(await line.freeze('', '正文。\n'), 'invalid');
  failCode(await line.freeze('   ', '正文。\n'), 'invalid');
  failCode(await line.freeze('T2', 7), 'invalid');
  failCode(await line.freeze(7, '正文。\n'), 'invalid');
  const same = take(await line.freeze('T2', '重复正文。\n'));
  const again = take(await line.freeze('T2', '重复正文。\n'));
  assert.notEqual(same.draft, again.draft);
  assert.equal(same.revision, again.revision);
  failCode(await line.read('NO-SUCH'), 'missing');
  assert.equal(h.counts.select, 0);
  assert.equal(h.counts.replace, 0);
});

test('取消选择为 declined，不写不自动重试', async () => {
  let selectCalls = 0;
  const h = makeHost(makeParent(), { select: () => { selectCalls += 1; return null; } });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = await frozen(line, 'T2', YI);
  take(await line.preview(d.draft));
  failCode(await line.choose(), 'declined');
  assert.equal(selectCalls, 1);
  assert.equal(h.counts.replace, 0);
  assert.deepEqual(h.control.get(), makeParent());
  failCode(await line.choose(), 'declined');
  assert.equal(selectCalls, 1);
  assert.equal(h.counts.replace, 0);
});

test('未给出的卡与等待期间复审后的旧答案都不能提交', async () => {
  let pickCard = 'GHOST';
  const h = makeHost(makeParent(), { select: () => pickCard });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = await frozen(line, 'T2', YI);
  take(await line.preview(d.draft));
  failCode(await line.choose(), 'stale');
  assert.equal(h.counts.replace, 0);
  assert.deepEqual(h.control.get(), makeParent());

  let lineRef = null;
  let draftRef = null;
  let reviewDuringWait = 0;
  const h2 = makeHost(makeParent(), {
    select: async cards => {
      reviewDuringWait += 1;
      take(await lineRef.review({ draftId: draftRef.draft, verdict: 'pass', summary: 'R2', findings: [] }));
      return cards[0].card;
    },
  });
  lineRef = createChapterLine(h2.port);
  take(await lineRef.start());
  draftRef = await frozen(lineRef, 'T2', YI);
  take(await lineRef.preview(draftRef.draft));
  failCode(await lineRef.choose(), 'stale');
  assert.equal(reviewDuringWait, 1);
  assert.equal(h2.counts.replace, 0);
  assert.deepEqual(h2.control.get(), makeParent());
});

test('等待期间重展示换卡、清除或父版漂移都不能提交', async () => {
  let lineRef = null;
  let draftRef = null;
  let oldCard = null;
  const h = makeHost(makeParent(), {
    select: async () => {
      take(await lineRef.preview(draftRef.draft));
      return oldCard;
    },
  });
  lineRef = createChapterLine(h.port);
  take(await lineRef.start());
  const d = await frozen(lineRef, 'T2', YI);
  draftRef = d;
  oldCard = take(await lineRef.preview(d.draft)).card;
  failCode(await lineRef.choose(), 'stale');
  assert.equal(h.counts.replace, 0);

  let controlRef = null;
  const h2 = makeHost(makeParent(), {
    select: cards => {
      controlRef.set(undefined);
      return cards[0].card;
    },
  });
  controlRef = h2.control;
  const line2 = createChapterLine(h2.port);
  take(await line2.start());
  const d2 = await frozen(line2, 'T2', YI);
  take(await line2.preview(d2.draft));
  failCode(await line2.choose(), 'stale');
  assert.equal(h2.counts.replace, 0);

  let controlRef3 = null;
  const h3 = makeHost(makeParent(), {
    select: cards => {
      controlRef3.set({ generation: 5, chapter: parentChapter({ order: 2, parent: 'V00', revision: hash('别的。\n'), text: '别的。\n' }) });
      return cards[0].card;
    },
  });
  controlRef3 = h3.control;
  const line3 = createChapterLine(h3.port);
  take(await line3.start());
  const d3 = await frozen(line3, 'T2', YI);
  take(await line3.preview(d3.draft));
  failCode(await line3.choose(), 'stale');
  assert.equal(h3.counts.replace, 0);
});

test('父版漂移、另一线或正文篡改后每次操作都拒绝继续', async () => {
  const h = makeHost();
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = await frozen(line, 'T2', YI);
  take(await line.preview(d.draft));
  h.control.set({ generation: 2, chapter: parentChapter({ order: 2, parent: 'V00', text: '漂移。\n', revision: hash('漂移。\n') }) });
  failCode(await line.freeze('T3', '三。\n'), 'stale');
  failCode(await line.read(d.draft), 'stale');
  failCode(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [] }), 'stale');
  failCode(await line.preview(d.draft), 'stale');
  failCode(await line.choose(), 'stale');
  assert.equal(h.counts.select, 0);
  assert.equal(h.counts.replace, 0);
  failCode(await line.start(), 'stale');

  const h2 = makeHost();
  const line2 = createChapterLine(h2.port);
  take(await line2.start());
  const d2 = take(await line2.freeze('T2', YI));
  h2.control.set({ generation: 1, chapter: parentChapter({ edition: { ...EDITION, line: 'OTHER' } }) });
  failCode(await line2.read(d2.draft), 'stale');

  const h3 = makeHost();
  const line3 = createChapterLine(h3.port);
  take(await line3.start());
  const d3 = await frozen(line3, 'T2', YI);
  take(await line3.preview(d3.draft));
  const tampered = h3.control.get();
  tampered.chapter.text = '被篡改。\n';
  h3.control.set(tampered);
  failCode(await line3.choose(), 'stale');
  assert.equal(h3.counts.replace, 0);

  const tamperedParent = makeParent();
  tamperedParent.chapter.text = '被篡改。\n';
  const h4 = makeHost(tamperedParent);
  const line4 = createChapterLine(h4.port);
  failCode(await line4.start(), 'stale');
  failCode(await line4.freeze('T2', YI), 'blocked');
});

test('CAS 失败、替换异常与读回不一致：不重试，失败保留', async () => {
  let mode = 'false';
  let replaceCalls = 0;
  const h = makeHost(makeParent(), {
    replace: async (expected, child, control) => {
      replaceCalls += 1;
      if (mode === 'false') return false;
      if (mode === 'throw') throw new Error('down');
      if (mode === 'silent') return true;
      if (mode === 'wrong') {
        control.set({ generation: expected.generation + 1, chapter: { ...structuredClone(child), text: '被换掉。\n' } });
        return true;
      }
      control.set({ generation: expected.generation + 1, chapter: structuredClone(child) });
      return true;
    },
  });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = await frozen(line, 'T2', YI);
  take(await line.preview(d.draft));
  failCode(await line.choose(), 'stale');
  assert.equal(replaceCalls, 1);
  assert.equal(h.counts.select, 1);
  failCode(await line.choose(), 'stale');
  assert.equal(replaceCalls, 1);
  assert.equal(h.counts.select, 1);
  assert.deepEqual(h.control.get(), makeParent());

  mode = 'throw';
  const h2 = makeHost(makeParent(), {
    replace: async () => {
      replaceCalls += 1;
      throw new Error('down');
    },
  });
  const line2 = createChapterLine(h2.port);
  take(await line2.start());
  const d2 = await frozen(line2, 'T2', YI);
  take(await line2.preview(d2.draft));
  failCode(await line2.choose(), 'unavailable');
  failCode(await line2.choose(), 'unavailable');
  assert.equal(h2.counts.select, 1);
  assert.equal(h2.counts.replace, 1);

  mode = 'silent';
  const h3 = makeHost(makeParent(), {
    replace: async (expected, child, control) => {
      control.set({ generation: expected.generation + 1, chapter: structuredClone(child) });
      return true;
    },
  });
  const line3 = createChapterLine(h3.port);
  take(await line3.start());
  const d3 = await frozen(line3, 'T2', YI);
  take(await line3.preview(d3.draft));
  const ok3 = take(await line3.choose());
  assert.equal(ok3.chapter.text, YI);

  const h4 = makeHost(makeParent(), {
    replace: async () => true,
  });
  const line4 = createChapterLine(h4.port);
  take(await line4.start());
  const d4 = await frozen(line4, 'T2', YI);
  take(await line4.preview(d4.draft));
  failCode(await line4.choose(), 'conflict');
  assert.equal(h4.counts.replace, 1);
  assert.equal(h4.counts.select, 1);

  const h5 = makeHost(makeParent(), {
    replace: async (expected, child, control) => {
      control.set({
        generation: expected.generation + 1,
        chapter: { ...structuredClone(child), text: '被换掉。\n', revision: hash('被换掉。\n') },
      });
      return true;
    },
  });
  const line5 = createChapterLine(h5.port);
  take(await line5.start());
  const d5 = await frozen(line5, 'T2', YI);
  take(await line5.preview(d5.draft));
  failCode(await line5.choose(), 'conflict');
  assert.equal(h5.counts.replace, 1);
  assert.equal(h5.counts.select, 1);
});

test('并发重入 choose 只问一次、只写一次，结果一致', async () => {
  let release = null;
  const gate = new Promise(resolve => { release = resolve; });
  let selectCalls = 0;
  const h = makeHost(makeParent(), {
    select: async cards => {
      selectCalls += 1;
      await gate;
      return cards[0].card;
    },
  });
  const line = createChapterLine(h.port);
  take(await line.start());
  const d = await frozen(line, 'T2', YI);
  take(await line.preview(d.draft));
  const p1 = line.choose();
  const p2 = line.choose();
  const p3 = line.choose();
  await Promise.resolve();
  release();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.deepEqual(take(r1), take(r2));
  assert.deepEqual(take(r1), take(r3));
  assert.equal(take(r1).chapter.text, YI);
  assert.equal(selectCalls, 1);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
});

const runnerSource = [
  "import { createHash } from 'node:crypto';",
  "import { readFileSync, writeFileSync } from 'node:fs';",
  "const mod = await import(process.argv[4]);",
  "const { createChapterLine, readSelected } = mod;",
  "const storePath = process.argv[2];",
  "const mode = process.argv[3] ?? 'flow';",
  "const hash = text => 'sha256:' + createHash('sha256').update(text).digest('hex');",
  "const readStore = () => JSON.parse(readFileSync(storePath, 'utf8'));",
  "const writeStore = store => writeFileSync(storePath, JSON.stringify(store, null, 2));",
  "let seq = 500;",
  "const port = {",
  "  hash: text => hash(text),",
  "  issue: () => 'P' + String(++seq),",
  "  current: async () => structuredClone(readStore().selected),",
  "  select: async cards => (cards.find(card => card.excerpt.includes('乙_B02')) ?? cards[0])?.card ?? null,",
  "  replaceIfCurrent: async (expected, child) => {",
  "    const store = readStore();",
  "    if (JSON.stringify(store.selected) !== JSON.stringify(expected)) return false;",
  "    store.selected = { generation: expected.generation + 1, chapter: structuredClone(child) };",
  "    writeStore(store);",
  "    return true;",
  "  },",
  "};",
  "if (mode === 'cold') {",
  "  const selected = await readSelected(port);",
  "  const line = createChapterLine(port);",
  "  const started = await line.start();",
  "  process.stdout.write(JSON.stringify({ selected, started }));",
  "} else {",
  "  const line = createChapterLine(port);",
  "  const started = await line.start();",
  "  const yi = await line.freeze('T2', '乙_B02。\\n\\nB-END。\\n');",
  "  if (!yi.ok) throw new Error('freeze yi');",
  "  await line.read(yi.value.draft);",
  "  await line.review({ draftId: yi.value.draft, verdict: 'pass', summary: 'R', findings: [] });",
  "  await line.preview(yi.value.draft);",
  "  const jia = await line.freeze('T2', '甲_A02。\\n\\nA-END。\\n');",
  "  if (!jia.ok) throw new Error('freeze jia');",
  "  await line.read(jia.value.draft);",
  "  await line.review({ draftId: jia.value.draft, verdict: 'pass', summary: 'R', findings: [] });",
  "  await line.preview(jia.value.draft);",
  "  const chosen = await line.choose();",
  "  process.stdout.write(JSON.stringify({ started, chosen }));",
  "}",
].join('\n');

test('独立进程冷读：宿主自有编号存储，不由参数传正确正文', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'series-chapter-cold-'));
  try {
    const storePath = join(dir, 'store.json');
    writeFileSync(storePath, JSON.stringify({ selected: makeParent() }, null, 2));
    const testsDir = dirname(fileURLToPath(import.meta.url));
    const distUrl = pathToFileURL(join(testsDir, '..', 'dist', 'application', 'series-chapter.js')).href;
    const runnerPath = join(dir, 'runner.mjs');
    writeFileSync(runnerPath, runnerSource);
    const first = spawnSync(process.execPath, [runnerPath, storePath, 'flow', distUrl], { encoding: 'utf8' });
    assert.equal(first.status, 0, first.stderr);
    const out1 = JSON.parse(first.stdout);
    assert.equal(take(out1.started).chapter.text, FIRST);
    const chosen = take(out1.chosen);
    assert.equal(chosen.generation, 2);
    assert.equal(chosen.chapter.text, YI);
    assert.equal(chosen.chapter.parent, 'V01');
    assert.equal(chosen.chapter.order, 2);
    const storeAfter = JSON.parse(readFileSync(storePath, 'utf8'));
    assert.equal(storeAfter.selected.generation, 2);
    assert.equal(storeAfter.selected.chapter.text, YI);
    assert.equal(storeAfter.selected.chapter.parent, 'V01');
    assert.equal(storeAfter.selected.chapter.revision, hash(YI));

    const second = spawnSync(process.execPath, [runnerPath, storePath, 'cold', distUrl], { encoding: 'utf8' });
    assert.equal(second.status, 0, second.stderr);
    const out2 = JSON.parse(second.stdout);
    const cold = take(out2.selected);
    assert.equal(cold.generation, 2);
    assert.equal(cold.chapter.text, YI);
    assert.equal(cold.chapter.parent, 'V01');
    assert.equal(cold.chapter.order, 2);
    assert.deepEqual(take(out2.started), cold);
    assert.deepEqual(JSON.parse(readFileSync(storePath, 'utf8')), storeAfter);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
