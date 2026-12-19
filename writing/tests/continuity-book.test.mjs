/**
 * F02 A｜书位、授权与清除 分线测试（独立，不 import D/B/C 新实现）。
 *
 * 只使用：真实 dist 里的 A 工具运行时 / 旧 apply、旧宿主替身 tests/support/a1a-host.mjs、
 * 旧 series-chapter 的 readSelected/createChapterLine 与合成正式索引。不调真模型、真演员，
 * 不读安装目录或任务附件，不碰用户资料。
 *
 * 覆盖：v1 只读映射与改选、同书位、子稿身份、advance/attach CAS 与 stillValid、carry 逐字
 * 定位、一次确认清除与失效状态安全撤销、fromFormal 单/多接点与原文/索引漂移、并发首建、
 * 迟到不复活、作用域拒绝、以及 from_formal → 推进二章 → 重开 current/resume/start 回归。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { apply } from '../dist/adapters/desktop/plugin.js';
import { createTrialProgressTool } from '../dist/adapters/desktop/trial-progress-tool.js';
import {
  FORMAL_CANCEL,
  FORMAL_FROM_HERE,
  TRIAL_QUESTION_FORMAL,
} from '../dist/adapters/desktop/continuity-book.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { createChapterLine, readSelected } from '../dist/application/series-chapter.js';
import {
  TRIAL_CONSENT_REMEMBER,
  TRIAL_ERROR_CONFLICT,
  TRIAL_ERROR_DECLINED,
  TRIAL_ERROR_INVALID,
  TRIAL_ERROR_MISSING,
  TRIAL_ERROR_STALE,
  TRIAL_FORGET_CANCEL,
  TRIAL_FORGET_CONFIRM,
  TRIAL_LINE,
  TRIAL_PROGRESS_TOOL,
  TRIAL_QUESTION_CONSENT,
  TRIAL_QUESTION_FORGET,
  TRIAL_QUESTION_PICK,
  TRIAL_STORAGE_NAME,
} from '../dist/application/trial-progress-contract.js';

const sha256 = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function execFor(host, { session = 's1', callId = 'call-a-book', signal, cwd } = {}) {
  const agent = cwd === undefined ? host.agent(session) : host.agent(session, cwd);
  return { agent, callId, signal: signal ?? new AbortController().signal };
}

function harness(t) {
  const h = {
    root: undefined,
    backend: createA1aBackend(),
    hosts: [],
    runtimes: [],
    init: async () => {
      h.root = await mkdtemp(join(tmpdir(), 'f02-a-book-'));
      return h;
    },
    addHost: () => {
      const host = createA1aHost({ root: h.root, backend: h.backend });
      h.hosts.push(host);
      return host;
    },
    addApplied: (flags = { openingTrial: true, trialProgress: true }) => {
      const host = h.addHost();
      apply(host.ctx, flags);
      return host;
    },
    addRuntime: () => {
      const host = h.addHost();
      const runtime = createTrialProgressTool(host.ctx);
      h.runtimes.push(runtime);
      host.ctx.tools.register(runtime.tool);
      return { host, runtime, books: runtime.books };
    },
  };
  t.after(async () => {
    for (const runtime of h.runtimes) {
      try { runtime.dispose(); } catch { /* 清理失败不掩盖测试断言 */ }
    }
    for (const host of [...h.hosts].reverse()) {
      try { await host.dispose(); } catch { /* 同上 */ }
    }
  });
  return h;
}

function rowsOf(h) {
  return [...h.backend.rowsOf(TRIAL_STORAGE_NAME).entries()];
}

function onlyRow(h) {
  const rows = rowsOf(h);
  assert.equal(rows.length, 1, '同一书位应恰好一条记录');
  return rows[0];
}

async function publish(host, text, { title = '回窑', session = 's1' } = {}) {
  const run = (action, extra) => host.call('writing_opening_trial', { action, ...extra }, session);
  const prepared = await run('prepare', { chapterTitle: title, text });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await run('review', {
    draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '与这一版原文逐字核对。', findings: [], text,
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await run('preview', { draftId: prepared.draftId, revision: prepared.revision });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  return prepared;
}

async function rememberSingle(host, text, { title = '回窑', session = 's1' } = {}) {
  await publish(host, text, { title, session });
  host.answer({ selected: [TRIAL_CONSENT_REMEMBER] });
  const remembered = await host.call(TRIAL_PROGRESS_TOOL, { action: 'remember' }, session);
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
}

function pickByMarker(host, marker) {
  host.answer(request => {
    const question = request.questions[0];
    assert.equal(question.id, TRIAL_QUESTION_PICK);
    const labels = question.options.map(option => option.label);
    const hits = labels.filter(label => label.includes(marker));
    assert.equal(hits.length, 1, `应恰有一个候选标签含 ${marker}：${JSON.stringify(labels)}`);
    return { selected: [hits[0]] };
  });
}

let childSeq = 0;

/** 根据当前章合成一版合法子稿；身份键全部新发（与真实 ChapterLine 同构）。 */
function makeChild(parent, {
  text, title = '下一章', version, draft, review, card,
} = {}) {
  childSeq += 1;
  const tag = `m${childSeq}`;
  return {
    edition: { ...parent.edition, version: version ?? `edition-${tag}` },
    order: parent.order + 1,
    parent: parent.edition.version,
    title,
    text,
    revision: sha256(text),
    draft: draft ?? `draft-${tag}`,
    review: review ?? `review-${tag}`,
    card: card ?? `card-${tag}`,
  };
}

function bookPort(books, exec) {
  let issued = 0;
  return {
    hash: sha256,
    issue: () => `book-issue-${issued += 1}`,
    current: async () => {
      const result = await books.current(exec);
      return result.ok ? result.value.selected : undefined;
    },
    select: async () => null,
    replaceIfCurrent: async () => false,
  };
}

/** 写一份真实可 parseProjectIndex 的合成正式索引与正文。 */
async function seedFormal(root, spec) {
  const branches = spec.branches ?? [{ id: 'main', title: '主线', dir: '正文' }];
  const chapters = [];
  for (const item of spec.chapters) {
    const branch = branches.find(candidate => candidate.id === item.branchId);
    assert.ok(branch, `未知支线 ${item.branchId}`);
    const file = item.file ?? `${branch.dir}/${String(item.order).padStart(3, '0')}-${item.title}.md`;
    const absolute = join(root, file);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, item.text, 'utf8');
    chapters.push({
      id: item.id,
      branchId: item.branchId,
      order: item.order,
      title: item.title,
      file,
      revisionId: sha256(item.text),
      origin: 'existing',
      adoptedAt: '2026-01-01T00:00:00.000Z',
    });
  }
  const index = {
    version: 4,
    projectId: spec.projectId ?? 'proj-book-1',
    title: spec.title ?? '试读之书',
    branches,
    chapters,
    storyRecords: [],
    knowledgeRecords: [],
    relationshipRecords: [],
    storyState: [],
  };
  await mkdir(join(root, '.writing'), { recursive: true });
  await writeFile(join(root, '.writing', 'project.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  return index;
}

async function readIndex(root) {
  return JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
}

async function writeIndex(root, index) {
  await writeFile(join(root, '.writing', 'project.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
}

/* ------------------------------------------------------------------ */
/* 1. 旧 v1 首章：只读映射、实际稿审卡身份、稳定版号、旧 resume          */
/* ------------------------------------------------------------------ */

test('A-01 v1 原始记录只读映射：order=1/parent=null、保留真实稿审卡、稳定版号、不写回', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  const text = '乙_B02。\n\n渡口的风。\n';
  await rememberSingle(old, text);
  const oldAsksBefore = old.asks.length;
  const [key, before] = onlyRow(h);
  assert.equal(before.recordVersion, 1);

  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const current = await books.current(exec);
  assert.equal(current.ok, true, JSON.stringify(current));
  const book = current.value;
  const chapter = book.selected.chapter;
  assert.equal(book.selected.generation, 1);
  assert.equal(chapter.order, 1);
  assert.equal(chapter.parent, null);
  assert.equal(chapter.title, '回窑');
  assert.equal(chapter.text, text);
  assert.equal(chapter.revision, sha256(text));
  assert.equal(chapter.draft, before.selected.draftId, '保留实际稿号');
  assert.equal(chapter.review, before.selected.reviewCallId, '保留实际审号');
  assert.equal(chapter.card, before.selected.previewCallId, '保留实际展示卡身份');
  assert.equal(chapter.edition.workspace, before.workspaceId);
  assert.equal(chapter.edition.book, before.bookId);
  assert.equal(chapter.edition.line, TRIAL_LINE);
  assert.equal(chapter.edition.world, 'unbound');
  assert.equal(chapter.edition.anchors, 'unbound');
  assert.equal(book.pin, null);
  assert.deepEqual(book.carry, []);

  const again = await books.current(exec);
  assert.equal(again.ok, true);
  assert.deepEqual(again.value, book, '稳定版号与旧来源确定性一致');
  assert.deepEqual(h.backend.rowsOf(TRIAL_STORAGE_NAME).get(key), before, '读不得静默改写 v1 记录');
  assert.equal(old.asks.length, oldAsksBefore, 'current 不得新增提问');
  assert.equal(rowsOf(h).length, 1, '只有 books 表这一条书位记录');

  // 旧 series-chapter 的真实 readSelected / ChapterLine.start 能直接吃下这个 CurrentBook。
  const line = createChapterLine(bookPort(books, exec));
  const started = await line.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.value.chapter.text, text);
  assert.equal(started.value.chapter.order, 1);
  assert.equal(started.value.generation, 1);

  const resumed = await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.chapterTitle, '回窑');
  assert.equal(resumed.text, text);
  assert.equal(resumed.revision, sha256(text));
  assert.equal(resumed.formalStateWritten, false);
  const rendered = host.registered.get(TRIAL_PROGRESS_TOOL).output.render({ action: 'resume' }, resumed)
    .map(block => block.text ?? '').join('\n');
  assert.ok(rendered.includes(text), 'resume 必须把当前章原文交到 render');
  assert.ok(!JSON.stringify(resumed).includes(key), 'resume 不回显书号');

  // 另一个会话同书位可读；换工作区则 missing。
  const otherSession = await books.current(execFor(host, { session: 's2' }));
  assert.equal(otherSession.ok, true);
  assert.deepEqual(otherSession.value, book);
  const otherRoot = await mkdtemp(join(tmpdir(), 'f02-a-other-'));
  t.after(() => rm(otherRoot, { recursive: true, force: true }));
  const otherWorkspace = await books.current(execFor(host, { session: 'sx', cwd: otherRoot }));
  assert.equal(otherWorkspace.ok, false);
  assert.equal(otherWorkspace.code, 'missing');
});

/* ------------------------------------------------------------------ */
/* 2. 同书改选与已推进书的旧 remember 拒绝                              */
/* ------------------------------------------------------------------ */

test('A-02 改选沿用书号与授权；推进后旧 remember 不覆盖；resume 返回当前章', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  const yi = '乙_B02。\n\nB-END。\n';
  const jia = '甲_A02。\n\nA-END。\n';
  await publish(old, yi);
  await publish(old, jia);
  old.answer({ selected: [TRIAL_CONSENT_REMEMBER] });
  pickByMarker(old, '乙_B02');
  assert.equal((await old.call(TRIAL_PROGRESS_TOOL, { action: 'remember' })).ok, true);
  const [key, first] = onlyRow(h);
  assert.equal(first.revisionCount, 1);

  pickByMarker(old, '甲_A02');
  const switched = await old.call(TRIAL_PROGRESS_TOOL, { action: 'remember' });
  assert.equal(switched.ok, true, JSON.stringify(switched));
  const after = h.backend.rowsOf(TRIAL_STORAGE_NAME).get(key);
  assert.equal(rowsOf(h).length, 1, '改选仍是一条书位记录');
  assert.equal(after.bookId, key);
  assert.equal(after.bookId, first.bookId, '同书改选保持 bookId');
  assert.equal(after.grantedAtIso, first.grantedAtIso, '改选沿用原授权时间');
  assert.equal(after.revisionCount, 2);
  assert.equal(after.selected.text, jia);
  assert.equal(after.recordVersion, 1);

  const { host, books, runtime } = h.addRuntime();
  const cur = await books.current(execFor(host));
  assert.equal(cur.ok, true);
  assert.equal(cur.value.selected.chapter.text, jia);
  assert.equal(cur.value.selected.generation, 2);

  const child = makeChild(cur.value.selected.chapter, { text: '丙_C03。\n', title: '三章' });
  const advanced = await books.commit(execFor(host), undefined, cur.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const [, nowRow] = onlyRow(h);
  assert.equal(nowRow.recordVersion, 2, '推进后同键升级为 v2');
  assert.equal(nowRow.bookId, key);
  assert.equal(nowRow.grantedAtIso, first.grantedAtIso);
  assert.equal(nowRow.revisionCount, 3);
  assert.ok(!JSON.stringify(nowRow).includes(yi), 'v2 不复制旧首章原文');

  // 旧首章 remember 不能把 advance 后的当前章静默覆盖回头章。
  const beforeRemember = structuredClone(nowRow);
  const refused = await runtime.tool.execute({ action: 'remember' }, execFor(host, { callId: 'call-late-remember' }));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, TRIAL_ERROR_CONFLICT);
  assert.equal(host.asks.length, 0, '拒绝旧 remember 不得发问');
  assert.deepEqual(onlyRow(h)[1], beforeRemember, '拒绝后书位原样');

  const resumed = await runtime.tool.execute({ action: 'resume' }, execFor(host, { callId: 'call-resume-after' }));
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, child.text);
  assert.equal(resumed.revision, child.revision);
  assert.equal(resumed.chapterTitle, child.title);
});

/* ------------------------------------------------------------------ */
/* 3. v1 → advance：子章身份、edition 继承、代次、重开继承               */
/* ------------------------------------------------------------------ */

test('A-03 v1→advance：子稿身份/父版/书线/版号继承，代次+1，v2 重开继承', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章原文。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const before = await books.current(exec);
  assert.equal(before.ok, true);
  const parent = before.value.selected.chapter;
  const child = makeChild(parent, { text: '二章正文。\n', title: '二章' });

  const committed = await books.commit(exec, undefined, before.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(committed.ok, true, JSON.stringify(committed));
  assert.equal(committed.value.selected.generation, 2, '代次恰 +1');
  assert.deepEqual(committed.value.selected.chapter, child);
  assert.equal(committed.value.selected.chapter.parent, parent.edition.version);
  assert.equal(committed.value.selected.chapter.order, parent.order + 1);
  assert.equal(committed.value.selected.chapter.edition.workspace, parent.edition.workspace);
  assert.equal(committed.value.selected.chapter.edition.book, parent.edition.book);
  assert.equal(committed.value.selected.chapter.edition.line, parent.edition.line);
  assert.equal(committed.value.selected.chapter.edition.world, parent.edition.world);
  assert.equal(committed.value.selected.chapter.edition.anchors, parent.edition.anchors);
  assert.notEqual(committed.value.selected.chapter.edition.version, parent.edition.version);
  assert.equal(committed.value.pin, null);
  assert.deepEqual(committed.value.carry, []);

  const [key, row] = onlyRow(h);
  assert.equal(row.recordVersion, 2);
  assert.equal(row.bookId, key);
  assert.equal(row.revisionCount, 2);
  assert.equal(row.selected, undefined, 'v2 不再写旧 selected 结构');
  assert.deepEqual(row.chapter, child);
  assert.ok(!JSON.stringify(row).includes('首章原文'), '只保留当前章，不复制旧原文');

  // 重开（新宿主新运行时）继承同一当前章与代次。
  const { host: host2, books: books2 } = h.addRuntime();
  const reopened = await books2.current(execFor(host2));
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  assert.deepEqual(reopened.value, committed.value);
  assert.equal(reopened.value.selected.generation, 2);
  assert.equal(reopened.value.selected.chapter.text, child.text);

  const resumed = await host2.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, child.text);
  assert.equal(resumed.chapterTitle, child.title);
  assert.equal(resumed.revision, child.revision);

  const line = createChapterLine(bookPort(books2, execFor(host2)));
  const started = await line.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.value.chapter.text, child.text);
  assert.equal(started.value.chapter.order, 2);
});

/* ------------------------------------------------------------------ */
/* 4. advance 拒绝：坏子稿、expected 不符、stillValid false              */
/* ------------------------------------------------------------------ */

test('A-04 advance 拒绝坏子稿/错 expected/stillValid=false：零写、不重试、不问答', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const cur = await books.current(exec);
  assert.equal(cur.ok, true);
  const parent = cur.value.selected.chapter;
  const before = onlyRow(h)[1];
  let stillCalls = 0;
  const still = async () => { stillCalls += 1; return true; };

  const badChildren = [
    ['跳号', makeChild(parent, { text: 'A。\n' }), child => { child.order = parent.order + 2; }],
    ['错父版', makeChild(parent, { text: 'B。\n' }), child => { child.parent = 'other-parent'; }],
    ['同父版号', makeChild(parent, { text: 'C。\n' }), child => { child.edition.version = parent.edition.version; }],
    ['改书线', makeChild(parent, { text: 'D。\n' }), child => { child.edition.line = 'other-line'; }],
    ['改世界', makeChild(parent, { text: 'E。\n' }), child => { child.edition.world = 'bound-world'; }],
    ['复用父稿号', makeChild(parent, { text: 'F。\n' }), child => { child.draft = parent.draft; }],
    ['复用父审号', makeChild(parent, { text: 'G。\n' }), child => { child.review = parent.review; }],
    ['复用父卡号', makeChild(parent, { text: 'H。\n' }), child => { child.card = parent.card; }],
    ['正文 revision 不符', makeChild(parent, { text: 'I。\n' }), child => { child.revision = sha256('不是这一版'); }],
    ['版号等于正文版号', makeChild(parent, { text: 'J。\n' }), child => { child.edition.version = child.revision; }],
    ['夹带字段', makeChild(parent, { text: 'K。\n' }), child => { child.material = '自报'; }],
  ];
  for (const [label, original, mutate] of badChildren) {
    const child = structuredClone(original);
    mutate(child);
    const result = await books.commit(exec, undefined, cur.value,
      { kind: 'advance', child, carry: [] }, still);
    assert.equal(result.ok, false, `${label} 应拒绝`);
    assert.equal(result.code, 'invalid', `${label} 的码：${JSON.stringify(result)}`);
  }
  assert.equal(stillCalls, 0, '坏子稿不得进入 stillValid');
  assert.deepEqual(onlyRow(h)[1], before, '所有拒绝零写');

  // carry 不落在冻结正文的精确 offset 上 → invalid。
  const text = '他说：“别回头。”然后走了。\n';
  const inner = text.indexOf('别回头');
  for (const carry of [
    [{ holder: 'P01', kind: 'said', fragment: '别回头', offset: inner + 1 }],
    [{ holder: 'P01', kind: 'said', fragment: '别回头', offset: -1 }],
    [{ holder: 'P01', kind: 'said', fragment: '不在正文', offset: 0 }],
    [{ holder: 'P01', kind: 'shouted', fragment: '别回头', offset: inner }],
    [{ holder: 'P01', kind: 'said', fragment: '', offset: inner }],
    [{ holder: 'P01', kind: 'said', fragment: '别回头', offset: inner, extra: true }],
  ]) {
    const child = makeChild(parent, { text });
    const result = await books.commit(exec, undefined, cur.value,
      { kind: 'advance', child, carry }, still);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid', JSON.stringify(result));
  }
  const goodChild = makeChild(parent, { text });
  const extraChange = await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child: goodChild, carry: [], source: '自报' }, still);
  assert.equal(extraChange.ok, false);
  assert.equal(extraChange.code, 'invalid');
  assert.equal(stillCalls, 0, '仍不得进入 stillValid');
  assert.deepEqual(onlyRow(h)[1], before);

  // expected 与存储当前不等价 → conflict，零写。
  const wrongExpected = structuredClone(cur.value);
  wrongExpected.selected.chapter.text = '这是模型自报的父版。\n';
  const mismatch = await books.commit(exec, undefined, wrongExpected,
    { kind: 'advance', child: goodChild, carry: [] }, still);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'conflict');
  const movedGeneration = structuredClone(cur.value);
  movedGeneration.selected.generation += 1;
  const moved = await books.commit(exec, undefined, movedGeneration,
    { kind: 'advance', child: goodChild, carry: [] }, still);
  assert.equal(moved.ok, false);
  assert.equal(moved.code, 'conflict');
  assert.equal(stillCalls, 0, 'expected 不符不得进入 stillValid');
  assert.deepEqual(onlyRow(h)[1], before);

  let secondCalls = 0;
  const saysNo = await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child: goodChild, carry: [] }, async () => { secondCalls += 1; return false; });
  assert.equal(saysNo.ok, false);
  assert.equal(saysNo.code, 'conflict');
  assert.equal(secondCalls, 1, 'stillValid 只复核一次');
  assert.deepEqual(onlyRow(h)[1], before, 'stillValid=false 零写');

  let throwCalls = 0;
  const throws = await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child: goodChild, carry: [] }, async () => { throwCalls += 1; throw new Error('依赖异常'); });
  assert.equal(throws.ok, false);
  assert.equal(throws.code, 'conflict');
  assert.equal(throwCalls, 1);
  assert.deepEqual(onlyRow(h)[1], before);
  assert.equal(host.asks.length, 0, 'commit 全程不问答');
  assert.equal(rowsOf(h).length, 1);

  // 同一份合法子稿随后可成功，证明上面失败没有消耗代次。
  const ok = await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child: goodChild, carry: [] }, async () => true);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(onlyRow(h)[1].revisionCount, 2);
});

/* ------------------------------------------------------------------ */
/* 5. attach：只改 pin 与 edition 两项；已有 pin 不重绑；继承 pin        */
/* ------------------------------------------------------------------ */

test('A-05 attach 只更新 pin 与 edition.world/anchors，保留选稿；已有 pin 冲突、非法 pin 拒绝', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '绑定前首章。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const cur = await books.current(exec);
  assert.equal(cur.ok, true);
  const before = cur.value.selected.chapter;
  const pin = { world: sha256('world-raw'), anchors: sha256('anchors-fixed') };

  let stillCalls = 0;
  const still = async () => { stillCalls += 1; return true; };
  for (const badPin of [
    null,
    { world: 'unbound', anchors: sha256('x') },
    { world: sha256('x'), anchors: 'unbound' },
    { world: sha256('x') },
    { world: sha256('x'), anchors: sha256('y'), extra: 'z' },
    { world: 7, anchors: sha256('y') },
    { world: ' 有空白 ', anchors: sha256('y') },
  ]) {
    const result = await books.commit(exec, undefined, cur.value, { kind: 'attach', pin: badPin }, still);
    assert.equal(result.ok, false, `pin=${JSON.stringify(badPin)} 应拒绝`);
    assert.equal(result.code, 'invalid');
  }
  assert.equal(stillCalls, 0);
  assert.equal(onlyRow(h)[1].recordVersion, 1, '非法 attach 不得升级记录');

  const attached = await books.commit(exec, undefined, cur.value, { kind: 'attach', pin }, still);
  assert.equal(attached.ok, true, JSON.stringify(attached));
  assert.equal(stillCalls, 1);
  assert.equal(attached.value.selected.generation, 2);
  assert.deepEqual(attached.value.pin, pin);
  assert.deepEqual(attached.value.selected.chapter, {
    ...before,
    edition: { ...before.edition, world: pin.world, anchors: pin.anchors },
  }, 'attach 只改 edition 两项，其余选稿身份原样');
  assert.deepEqual(attached.value.carry, cur.value.carry);
  const [key, row] = onlyRow(h);
  assert.equal(row.recordVersion, 2);
  assert.equal(row.bookId, key);
  assert.equal(row.pin.world, pin.world);
  assert.deepEqual(row.chapter.edition, attached.value.selected.chapter.edition);

  const reattached = await books.commit(exec, undefined, attached.value,
    { kind: 'attach', pin: { world: sha256('other-world'), anchors: sha256('other-anchors') } }, still);
  assert.equal(reattached.ok, false);
  assert.equal(reattached.code, 'conflict', '已有 pin 不得静默重绑');
  assert.equal(stillCalls, 1, '已有 pin 冲突在 stillValid 之前');
  assert.deepEqual(onlyRow(h)[1], row);

  // 推进必须继承 pin 的 edition 两项与 pin 本身。
  const child = makeChild(attached.value.selected.chapter, { text: '绑定后的二章。\n' });
  const advanced = await books.commit(exec, undefined, attached.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  assert.deepEqual(advanced.value.pin, pin);
  assert.equal(advanced.value.selected.chapter.edition.world, pin.world);
  assert.equal(advanced.value.selected.chapter.edition.anchors, pin.anchors);
  assert.equal(advanced.value.selected.generation, 3);
  assert.deepEqual(onlyRow(h)[1].pin, pin);

  const unboundChild = makeChild(advanced.value.selected.chapter, { text: '丢资料的下一章。\n' });
  unboundChild.edition.world = 'unbound';
  unboundChild.edition.anchors = 'unbound';
  const refused = await books.commit(exec, undefined, advanced.value,
    { kind: 'advance', child: unboundChild, carry: [] }, async () => true);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'invalid', '不得继承丢失资料身份');
  assert.equal(onlyRow(h)[1].revisionCount, 3);
});

/* ------------------------------------------------------------------ */
/* 6. carry：逐人片段精确 offset、只保留当前章、旧 carry 不堆积          */
/* ------------------------------------------------------------------ */

test('A-06 carry 逐人片段必须精确落在当前章正文；推进只保留本章片段', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const cur = await books.current(exec);
  assert.equal(cur.ok, true);

  const text = '他说：“别回头。”然后走了。\n';
  const offset = text.indexOf('别回头');
  const carry = [
    { holder: 'P01', kind: 'said', fragment: '别回头', offset },
    { holder: 'P02', kind: 'heard', fragment: '别回头', offset, recognizedFrom: 'P01' },
  ];
  const child = makeChild(cur.value.selected.chapter, { text, title: '二章' });
  const first = await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child, carry }, async () => true);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(first.value.carry, carry, '记下逐人片段与认源');
  assert.deepEqual((await books.current(exec)).value.carry, carry);

  const text2 = '下一章：别回头的声音又响了一次。\n';
  const offset2 = text2.indexOf('别回头');
  const carry2 = [{ holder: 'P01', kind: 'did', fragment: '别回头', offset: offset2 }];
  const child2 = makeChild(first.value.selected.chapter, { text: text2, title: '三章' });
  const second = await books.commit(exec, undefined, first.value,
    { kind: 'advance', child: child2, carry: carry2 }, async () => true);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second.value.carry, carry2, '只保留当前章留下的片段');
  const rowText = JSON.stringify(onlyRow(h)[1]);
  assert.ok(!rowText.includes('P02'), '旧章逐人片段不堆积');

  // recognizedFrom 空串与额外键同样拒绝（不猜来源）。
  const bad = await books.commit(exec, undefined, second.value, {
    kind: 'advance',
    child: makeChild(second.value.selected.chapter, { text: '四章。\n' }),
    carry: [{ holder: 'P01', kind: 'heard', fragment: '四章', offset: 0, recognizedFrom: '' }],
  }, async () => true);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid');
  assert.equal(onlyRow(h)[1].revisionCount, 3);
});

/* ------------------------------------------------------------------ */
/* 7. forget：取消保留、确认一次清除、两入口缺失、重启不复活             */
/* ------------------------------------------------------------------ */

test('A-07 forget 取消保留；确认一次清除 v2 进度；resume/current 双入口缺失且重启不复活', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const cur = await books.current(exec);
  const child = makeChild(cur.value.selected.chapter, { text: '二章。\n', title: '二章' });
  const first = await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(first.ok, true);
  const pin = { world: sha256('w'), anchors: sha256('a') };
  const attached = await books.commit(exec, undefined, first.value,
    { kind: 'attach', pin }, async () => true);
  assert.equal(attached.ok, true);

  host.answer({ selected: [TRIAL_FORGET_CANCEL] });
  const cancelled = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1');
  assert.equal(cancelled.ok, false, JSON.stringify(cancelled));
  assert.equal(cancelled.code, TRIAL_ERROR_DECLINED);
  assert.equal(rowsOf(h).length, 1, '取消清除不得删记录');
  assert.equal(onlyRow(h)[1].revisionCount, 3);
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).text, '二章。\n');
  const forgetQuestion = host.asks.at(-1).questions[0];
  assert.equal(forgetQuestion.id, TRIAL_QUESTION_FORGET);
  assert.deepEqual(forgetQuestion.options.map(option => option.label), [TRIAL_FORGET_CONFIRM, TRIAL_FORGET_CANCEL]);
  assert.equal(forgetQuestion.multiSelect, false);

  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const forgotten = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1');
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  assert.deepEqual(forgotten, { ok: true, action: 'forget', forgotten: true, formalStateWritten: false });
  assert.equal(rowsOf(h).length, 0, '确认一次即清掉本书书位');
  assert.equal((await books.current(exec)).code, 'missing');
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).code, TRIAL_ERROR_MISSING);

  const { host: host2, books: books2 } = h.addRuntime();
  assert.equal((await books2.current(execFor(host2))).code, 'missing');
  assert.equal((await host2.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).code, TRIAL_ERROR_MISSING);
  assert.equal(host2.asks.length, 0, '重启清除后不得复活、也不得再问');
  assert.deepEqual([...h.backend.domains.keys()], [TRIAL_STORAGE_NAME], '只有同一进度域');
  assert.equal(rowsOf(h).length, 0);
});

/* ------------------------------------------------------------------ */
/* 8. 失效状态可安全撤销：工作区重建、记录校验损坏                        */
/* ------------------------------------------------------------------ */

test('A-08 工作区同路径重建后 current/resume 失效，但作者一次确认仍可安全清除', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const cur = await books.current(exec);
  const child = makeChild(cur.value.selected.chapter, { text: '二章。\n' });
  assert.equal((await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child, carry: [] }, async () => true)).ok, true);

  await h.backend.dropWorkspaceAt(h.root);
  const stale = await books.current(execFor(host));
  assert.equal(stale.ok, false, JSON.stringify(stale));
  assert.equal(stale.code, 'stale');
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).code, TRIAL_ERROR_STALE);

  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const cleared = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1');
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(rowsOf(h).length, 0, '失效（旧工作区）记录也要能一次确认清除');
  assert.equal((await books.current(execFor(host))).code, 'missing');
});

test('A-08b 记录校验损坏时 current/resume 拒绝，但 forget 不受资料/校验损坏阻止', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const exec = execFor(host);
  const cur = await books.current(exec);
  const child = makeChild(cur.value.selected.chapter, { text: '二章。\n' });
  assert.equal((await books.commit(exec, undefined, cur.value,
    { kind: 'advance', child, carry: [] }, async () => true)).ok, true);

  const rows = h.backend.rowsOf(TRIAL_STORAGE_NAME);
  const [[key, original]] = [...rows.entries()];
  rows.set(key, { ...structuredClone(original), chapter: { ...structuredClone(original.chapter), text: '被篡改的原文。\n' } });
  const broken = await books.current(exec);
  assert.equal(broken.ok, false, JSON.stringify(broken));
  assert.equal(broken.code, 'invalid');
  const resumed = await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1');
  assert.equal(resumed.ok, false);
  assert.equal(resumed.code, TRIAL_ERROR_INVALID);
  assert.ok(!JSON.stringify(resumed).includes('被篡改的原文'));

  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const cleared = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1');
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(rows.size, 0, '坏校验记录仍可由作者确认撤掉');
});

/* ------------------------------------------------------------------ */
/* 9. from_formal：唯一接点、原文校验、推进二章、重开 start/resume 回归   */
/* ------------------------------------------------------------------ */

test('A-09 from_formal 单接点自行问答建进度；推进二章后 current/resume/start 重开仍认当前章', async t => {
  const h = await harness(t).init();
  const first = 'FIRST。\n';
  await seedFormal(h.root, {
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: '原点', text: first }],
  });
  const { host, books, runtime } = h.addRuntime();
  host.answer({ selected: [FORMAL_FROM_HERE] });
  const created = await books.fromFormal(execFor(host));
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(host.asks.length, 1, 'fromFormal 只问一次');
  const question = host.asks[0].questions[0];
  assert.equal(question.id, TRIAL_QUESTION_FORMAL);
  assert.deepEqual(question.options.map(option => option.label), [FORMAL_FROM_HERE, FORMAL_CANCEL]);
  assert.equal(question.multiSelect, false);
  assert.ok(String(question.detail).includes('主线'));
  assert.ok(String(question.detail).includes('原点'));
  assert.ok(String(question.detail).includes('不采用'));
  assert.ok(!String(question.detail).includes('ch-main-001'), '题面不放技术标识');

  const book = created.value;
  const anchor = book.selected.chapter;
  assert.equal(anchor.order, 1);
  assert.equal(anchor.parent, null);
  assert.equal(anchor.title, '原点');
  assert.equal(anchor.text, first);
  assert.equal(anchor.revision, sha256(first));
  assert.equal(anchor.draft.startsWith('formal-draft-'), true);
  assert.equal(anchor.review.startsWith('formal-review-'), true);
  assert.equal(anchor.card.startsWith('formal-card-'), true);
  assert.equal(book.pin, null);
  assert.deepEqual(book.carry, []);
  assert.equal(book.selected.generation, 1);
  assert.equal(anchor.edition.line, TRIAL_LINE);
  assert.equal(anchor.edition.world, 'unbound');
  assert.equal(anchor.edition.anchors, 'unbound');

  const [key, row] = onlyRow(h);
  assert.equal(row.recordVersion, 2);
  assert.equal(row.bookId, key);
  assert.equal(row.origin, 'formal');
  assert.equal(row.formal.projectId, 'proj-book-1');
  assert.equal(row.formal.branchId, 'main');
  assert.equal(row.formal.chapterId, 'ch-main-001');
  assert.equal(row.formal.order, 1);
  assert.equal(row.formal.revisionId, sha256(first));
  assert.equal(row.formal.parentRevision, null);
  assert.equal(row.chapter.text, first);

  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).text, first);

  // 推进二章（这正是此前两处 formal 逻辑失效的路径）。
  const second = 'SECOND。\n';
  const child = makeChild(anchor, { text: second, title: '二章' });
  const advanced = await books.commit(execFor(host), undefined, book,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  assert.equal(advanced.value.selected.chapter.order, 2);
  assert.equal(advanced.value.selected.chapter.parent, anchor.edition.version);
  assert.equal(onlyRow(h)[1].formal.chapterId, 'ch-main-001', '推进后原正式锚仍保留');
  assert.equal(onlyRow(h)[1].formal.parentRevision, null);

  const after = await books.current(execFor(host));
  assert.equal(after.ok, true, JSON.stringify(after));
  assert.equal(after.value.selected.chapter.text, second);
  assert.equal(after.value.selected.generation, 2);
  const resumed = await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, second);
  assert.equal(resumed.chapterTitle, '二章');
  assert.equal(resumed.revision, sha256(second));

  // 重开：current 重核正式锚；start（真实 ChapterLine.start）看到二章，下一章号 3。
  const { host: reopenedHost, books: reopenedBooks } = h.addRuntime();
  const reopened = await reopenedBooks.current(execFor(reopenedHost));
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  assert.deepEqual(reopened.value, after.value);
  const line = createChapterLine(bookPort(reopenedBooks, execFor(reopenedHost)));
  const started = await line.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.value.chapter.order, 2);
  assert.equal(started.value.chapter.text, second);
  assert.equal(started.value.generation, 2);
  assert.equal(started.value.chapter.order + 1, 3);
  const resumedReopened = await reopenedHost.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1');
  assert.equal(resumedReopened.ok, true, JSON.stringify(resumedReopened));
  assert.equal(resumedReopened.text, second);

  // 已有进度时 fromFormal 直接 conflict，不问不写。
  const asksBefore = reopenedHost.asks.length;
  const again = await reopenedBooks.fromFormal(execFor(reopenedHost));
  assert.equal(again.ok, false);
  assert.equal(again.code, 'conflict');
  assert.equal(reopenedHost.asks.length, asksBefore);
  assert.equal(onlyRow(h)[1].revisionCount, 2);
  assert.equal(onlyRow(h)[0], key);
  assert.equal((await runtime.tool.execute({ action: 'resume' }, execFor(host, { callId: 'call-final' }))).text, second);
});

/* ------------------------------------------------------------------ */
/* 10. from_formal 多接点由人选；order>1 正式锚的父版与推进              */
/* ------------------------------------------------------------------ */

test('A-10 from_formal 多接点按人话选择；order=2 接点的父版与推进后复核', async t => {
  const h = await harness(t).init();
  await seedFormal(h.root, {
    branches: [
      { id: 'main', title: '主线', dir: '正文' },
      { id: 'side', title: '旁支', dir: '旁支' },
    ],
    chapters: [
      { id: 'ch-main-001', branchId: 'main', order: 1, title: '主线始', text: 'M1。\n' },
      { id: 'ch-side-001', branchId: 'side', order: 1, title: '旁支上', text: 'S1。\n' },
      { id: 'ch-side-002', branchId: 'side', order: 2, title: '旁支下', text: 'S2。\n' },
    ],
  });
  const { host, books } = h.addRuntime();
  let asked = null;
  host.answer(request => {
    const question = request.questions[0];
    asked = question;
    const labels = question.options.map(option => option.label);
    assert.equal(labels.length, 3, `两个接点 + 取消：${JSON.stringify(labels)}`);
    assert.equal(new Set(labels).size, labels.length, '选项标签唯一');
    assert.equal(labels.at(-1), FORMAL_CANCEL);
    const hits = labels.filter(label => label.includes('旁支下'));
    assert.equal(hits.length, 1);
    return { selected: [hits[0]] };
  });
  const created = await books.fromFormal(execFor(host));
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(asked.id, TRIAL_QUESTION_FORMAL);
  assert.ok(!String(asked.detail).includes('ch-side-002'), '题面不含技术 id');
  assert.ok(String(asked.detail).includes('主线始'));
  assert.ok(String(asked.detail).includes('旁支下'));

  const anchor = created.value.selected.chapter;
  assert.equal(anchor.order, 2);
  assert.equal(anchor.title, '旁支下');
  assert.equal(anchor.text, 'S2。\n');
  assert.equal(anchor.revision, sha256('S2。\n'));
  assert.equal(anchor.parent, sha256('S1。\n'), 'order=2 接点的确切父版取正式前章 revisionId');
  const row = onlyRow(h)[1];
  assert.equal(row.formal.parentRevision, sha256('S1。\n'));
  assert.equal(row.formal.order, 2);

  // 推进到 order=3；锚仍为 side 第 2 章（不再是 tip 的父版要求不再套当前章 parent）。
  const child = makeChild(anchor, { text: 'S3。\n', title: '旁支续' });
  const advanced = await books.commit(execFor(host), undefined, created.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  assert.equal(advanced.value.selected.chapter.order, 3);
  assert.equal(advanced.value.selected.chapter.parent, anchor.edition.version);

  const reopened = await books.current(execFor(h.addRuntime().host));
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  assert.equal(reopened.value.selected.chapter.text, 'S3。\n');
  assert.equal(onlyRow(h)[1].formal.order, 2);
  assert.equal(onlyRow(h)[1].formal.parentRevision, sha256('S1。\n'));
});

/* ------------------------------------------------------------------ */
/* 11. from_formal 拒绝：无索引、坏索引、无接点、原文不符、取消/坏答      */
/* ------------------------------------------------------------------ */

test('A-11 from_formal：无正式索引/坏索引/无接点/原文不符拒绝且不写；取消与坏答 declined', async t => {
  const h = await harness(t).init();
  const { host, books } = h.addRuntime();
  const exec = () => execFor(host);
  // 未登记：没有 .writing/project.json。
  assert.equal((await books.fromFormal(exec())).code, 'missing');
  assert.equal(host.asks.length, 0);
  assert.equal(rowsOf(h).length, 0);

  // 坏索引。
  await mkdir(join(h.root, '.writing'), { recursive: true });
  await writeFile(join(h.root, '.writing', 'project.json'), '{ broken', 'utf8');
  assert.equal((await books.fromFormal(exec())).code, 'stale');
  assert.equal(host.asks.length, 0);

  // 合法索引但没有任何支线接点。
  await seedFormal(h.root, { branches: [{ id: 'main', title: '主线', dir: '正文' }], chapters: [] });
  assert.equal((await books.fromFormal(exec())).code, 'missing');
  assert.equal(host.asks.length, 0);

  // 接头原文与索引 revisionId 不符：不提供该接点。
  await seedFormal(h.root, {
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: '原点', text: '原文。\n' }],
  });
  await writeFile(join(h.root, '正文', '001-原点.md'), '被改过的原文。\n', 'utf8');
  assert.equal((await books.fromFormal(exec())).code, 'stale');
  assert.equal(host.asks.length, 0);

  // 改回原文后：取消 → declined，不写。
  await writeFile(join(h.root, '正文', '001-原点.md'), '原文。\n', 'utf8');
  host.answer({ selected: [FORMAL_CANCEL] });
  assert.equal((await books.fromFormal(exec())).code, 'declined');
  assert.equal(host.asks.length, 1);
  assert.equal(rowsOf(h).length, 0);

  // 不在选项内的标签 / 非空自定义 → host 严格校验为 declined。
  host.answer({ selected: ['不是选项'] });
  assert.equal((await books.fromFormal(exec())).code, 'declined');
  host.answer({ selected: [FORMAL_FROM_HERE], custom: '自报答案' });
  assert.equal((await books.fromFormal(exec())).code, 'declined');
  assert.equal(host.asks.length, 3);
  assert.equal(rowsOf(h).length, 0);

  // 正确确认才建记录。
  host.answer({ selected: [FORMAL_FROM_HERE] });
  const ok = await books.fromFormal(exec());
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(host.asks.length, 4);
  assert.equal(onlyRow(h)[1].recordVersion, 2);
  assert.equal(onlyRow(h)[1].formal.chapterId, 'ch-main-001');
});

/* ------------------------------------------------------------------ */
/* 12. 正式锚原文漂移：current/resume/commit 一律 stale，仍可安全清除     */
/* ------------------------------------------------------------------ */

test('A-12 正式锚原文漂移后 current/resume/commit 拒绝且不改接；作者仍可一次确认清除', async t => {
  const h = await harness(t).init();
  await seedFormal(h.root, {
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: '原点', text: 'FIRST。\n' }],
  });
  const { host, books } = h.addRuntime();
  host.answer({ selected: [FORMAL_FROM_HERE] });
  const created = await books.fromFormal(execFor(host));
  assert.equal(created.ok, true);
  const child = makeChild(created.value.selected.chapter, { text: 'SECOND。\n', title: '二章' });
  const advanced = await books.commit(execFor(host), undefined, created.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const before = structuredClone(onlyRow(h)[1]);
  const indexBefore = await readFile(join(h.root, '.writing', 'project.json'), 'utf8');

  // 只改正文文件，不改索引：同支接点原文与 revisionId 不再相符。
  await writeFile(join(h.root, '正文', '001-原点.md'), 'FIRST 被外部改写。\n', 'utf8');

  const cur = await books.current(execFor(host));
  assert.equal(cur.ok, false, JSON.stringify(cur));
  assert.equal(cur.code, 'stale');
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).code, TRIAL_ERROR_STALE);

  let stillCalls = 0;
  const next = makeChild(advanced.value.selected.chapter, { text: 'THIRD。\n', title: '三章' });
  const committed = await books.commit(execFor(host), undefined, advanced.value,
    { kind: 'advance', child: next, carry: [] }, async () => { stillCalls += 1; return true; });
  assert.equal(committed.ok, false, JSON.stringify(committed));
  assert.equal(committed.code, 'stale');
  assert.equal(stillCalls, 0, '锚漂移在 stillValid 前拒绝');
  assert.deepEqual(onlyRow(h)[1], before, '不得改接或篡改试读记录');
  assert.equal(await readFile(join(h.root, '.writing', 'project.json'), 'utf8'), indexBefore, '不得篡改正式索引');

  // 漂移状态下仍可一次确认撤掉试读进度。
  host.answer({ selected: [TRIAL_FORGET_CANCEL] });
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1')).code, TRIAL_ERROR_DECLINED);
  assert.equal(rowsOf(h).length, 1);
  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const cleared = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1');
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(rowsOf(h).length, 0);
  assert.equal((await books.current(execFor(host))).code, 'missing');
});

/* ------------------------------------------------------------------ */
/* 13. 同支正式接点变化（新增章 / 索引身份改）→ stale，不能改接           */
/* ------------------------------------------------------------------ */

test('A-13 同支正式接点被推进或索引锚身份被改：旧试读线必须停，不自动改接', async t => {
  const h = await harness(t).init();
  const index = await seedFormal(h.root, {
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: '原点', text: 'FIRST。\n' }],
  });
  const { host, books } = h.addRuntime();
  host.answer({ selected: [FORMAL_FROM_HERE] });
  const created = await books.fromFormal(execFor(host));
  assert.equal(created.ok, true);
  const before = structuredClone(onlyRow(h)[1]);

  // 正式同支新增一章 → 原接点不再 tip。
  await writeFile(join(h.root, '正文', '002-新章.md'), 'NEW。\n', 'utf8');
  const appended = structuredClone(index);
  appended.chapters.push({
    id: 'ch-main-002', branchId: 'main', order: 2, title: '新章',
    file: '正文/002-新章.md', revisionId: sha256('NEW。\n'),
    origin: 'writing-tool', adoptedAt: '2026-01-02T00:00:00.000Z',
  });
  await writeIndex(h.root, appended);
  const indexHash = sha256(await readFile(join(h.root, '.writing', 'project.json'), 'utf8'));
  const drifted = await books.current(execFor(host));
  assert.equal(drifted.ok, false, JSON.stringify(drifted));
  assert.equal(drifted.code, 'stale');
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).code, TRIAL_ERROR_STALE);
  const child = makeChild(created.value.selected.chapter, { text: 'SECOND。\n' });
  const refused = await books.commit(execFor(host), undefined, created.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'stale');
  assert.deepEqual(onlyRow(h)[1], before, '旧的试读书位没有被自动改接');
  assert.equal(sha256(await readFile(join(h.root, '.writing', 'project.json'), 'utf8')), indexHash);

  // 清理后重来：改索引里锚的 title（同章 id/order/正文 revision 不变）也应停。
  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1')).ok, true);
  await writeIndex(h.root, index);
  host.answer({ selected: [FORMAL_FROM_HERE] });
  const again = await books.fromFormal(execFor(host));
  assert.equal(again.ok, true, JSON.stringify(again));
  const retitled = structuredClone(index);
  retitled.chapters[0].title = '原点（改名）';
  await writeIndex(h.root, retitled);
  const titleDrift = await books.current(execFor(host));
  assert.equal(titleDrift.ok, false);
  assert.equal(titleDrift.code, 'stale');
  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1')).ok, true);
});

/* ------------------------------------------------------------------ */
/* 14. 未登记书位中途出现正式索引：不自动转为注册线，也不改记录          */
/* ------------------------------------------------------------------ */

test('A-14 未登记支线推进后中途出现正式索引：不自动转正式锚，旧 remember 关闭；current/resume 照旧', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books, runtime } = h.addRuntime();
  const cur = await books.current(execFor(host));
  const child = makeChild(cur.value.selected.chapter, { text: '二章。\n', title: '二章' });
  const advanced = await books.commit(execFor(host), undefined, cur.value,
    { kind: 'advance', child, carry: [] }, async () => true);
  assert.equal(advanced.ok, true);
  const before = structuredClone(onlyRow(h)[1]);
  assert.equal(before.origin, 'opening');
  assert.equal(before.formal, null);

  // 中途出现正式索引（含一个合法接点）。
  await seedFormal(h.root, {
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: '正式原点', text: 'FORMAL。\n' }],
  });

  const still = await books.current(execFor(host));
  assert.equal(still.ok, true, JSON.stringify(still), '未登记起点不因索引出现而失效');
  assert.equal(still.value.selected.chapter.text, '二章。\n');
  assert.deepEqual(onlyRow(h)[1], before, '不自动写 formal / 不改 origin');
  assert.equal(onlyRow(h)[1].origin, 'opening');
  assert.equal(onlyRow(h)[1].formal, null);
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1')).text, '二章。\n');

  // 已有进度时 fromFormal 不代开；旧 remember 因作品已登记而拒绝（原有语义）。
  assert.equal((await books.fromFormal(execFor(host))).code, 'conflict');
  const asksBefore = host.asks.length;
  const remembered = await runtime.tool.execute({ action: 'remember' }, execFor(host, { callId: 'call-after-index' }));
  assert.equal(remembered.ok, false);
  assert.equal(remembered.code, TRIAL_ERROR_STALE);
  assert.equal(host.asks.length, asksBefore, '登记后旧 remember 不发问');
  assert.deepEqual(onlyRow(h)[1], before);
});

/* ------------------------------------------------------------------ */
/* 15. 两人并发、同 callId 跨会话、同一 expected 只一人成功             */
/* ------------------------------------------------------------------ */

test('A-15 两会话同 callId 不误重放：同 expected 并发 advance 恰一成功、另一 conflict，零重复推进', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const base = (await books.current(execFor(host))).value;
  const e1 = execFor(host, { session: 's1', callId: 'same-local-call' });
  const e2 = execFor(host, { session: 's2', callId: 'same-local-call' });
  const [r1, r2] = await Promise.all([books.current(e1), books.current(e2)]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.deepEqual(r1.value, base, '同 callId 不同会话不是同一动作，都能读');
  assert.deepEqual(r2.value, base);

  const child1 = makeChild(base.selected.chapter, { text: '甲的续章。\n', title: '甲章' });
  const child2 = makeChild(base.selected.chapter, { text: '乙的续章。\n', title: '乙章' });
  let validations = 0;
  const [c1, c2] = await Promise.all([
    books.commit(e1, undefined, base, { kind: 'advance', child: child1, carry: [] }, async () => { validations += 1; return true; }),
    books.commit(e2, undefined, base, { kind: 'advance', child: child2, carry: [] }, async () => { validations += 1; return true; }),
  ]);
  const outcomes = [c1, c2];
  const winners = outcomes.filter(result => result.ok);
  const losers = outcomes.filter(result => !result.ok);
  assert.equal(winners.length, 1, `只能一人推进：${JSON.stringify(outcomes)}`);
  assert.equal(losers.length, 1);
  assert.equal(losers[0].code, 'conflict', '迟到者按 expected 不符冲突，不重试');
  assert.equal(validations, 1, '只有先入队者进入 stillValid 并写入');
  const winner = winners[0].value;
  assert.equal(winner.selected.generation, 2);
  const [, row] = onlyRow(h);
  assert.equal(row.revisionCount, 2, '代次恰 +1，不重复推进');
  assert.equal(row.chapter.text, winner.selected.chapter.text);
  const joined = await books.current(execFor(host));
  assert.equal(joined.ok, true);
  assert.deepEqual(joined.value, winner);

  // 迟到的旧 expected 再试（同一 callId）仍 conflict，不重放成功。
  const late = await books.commit(e1, undefined, base,
    { kind: 'advance', child: child1, carry: [] }, async () => true);
  assert.equal(late.ok, false);
  assert.equal(late.code, 'conflict');
  assert.equal(onlyRow(h)[1].revisionCount, 2);
});

/* ------------------------------------------------------------------ */
/* 16. fromFormal 并发首建 + 答中清除 + 迟到不复活                       */
/* ------------------------------------------------------------------ */

test('A-16 fromFormal 并发首建：后答者 conflict；答中清除后迟到者不能复活进度', async t => {
  const h = await harness(t).init();
  await seedFormal(h.root, {
    branches: [{ id: 'main', title: '主线', dir: '正文' }],
    chapters: [{ id: 'ch-main-001', branchId: 'main', order: 1, title: '原点', text: 'FIRST。\n' }],
  });
  const { host, books } = h.addRuntime();
  const started = deferred();
  const release = deferred();
  host.answer(async () => {
    started.resolve();
    await release.promise;
    return { selected: [FORMAL_FROM_HERE] };
  });
  const first = books.fromFormal(execFor(host, { session: 's1', callId: 'formal-1' }));
  await started.promise;
  host.answer({ selected: [FORMAL_FROM_HERE] });
  const second = await books.fromFormal(execFor(host, { session: 's2', callId: 'formal-2' }));
  assert.equal(second.ok, true, JSON.stringify(second));
  const [bookKey, createdRow] = onlyRow(h);
  assert.equal(createdRow.bookId, bookKey);

  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const cleared = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's2');
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(rowsOf(h).length, 0);

  release.resolve();
  const late = await first;
  assert.equal(late.ok, false, JSON.stringify(late));
  assert.equal(late.code, 'conflict', '等待期间书位被创建又清除，迟到确认不得复活');
  assert.equal(rowsOf(h).length, 0, '零复活');
  assert.equal((await books.current(execFor(host))).code, 'missing');
  assert.equal(host.asks.length, 3, '两次 formal 问 + 一次 forget 问');
});

/* ------------------------------------------------------------------ */
/* 17. 旧 remember 答中清除：迟到授予不覆盖/不复活                       */
/* ------------------------------------------------------------------ */

test('A-17 旧 remember 两人并发且答中清除：迟到授予不覆盖、不复活', async t => {
  const h = await harness(t).init();
  const host = h.addApplied();
  await publish(host, '乙_B02。\n', { session: 's1' });
  await publish(host, '甲_A02。\n', { session: 's2' });
  const started = deferred();
  const release = deferred();
  host.answer(async () => {
    started.resolve();
    await release.promise;
    return { selected: [TRIAL_CONSENT_REMEMBER] };
  });
  const late = host.call(TRIAL_PROGRESS_TOOL, { action: 'remember' }, 's1');
  await started.promise;
  host.answer({ selected: [TRIAL_CONSENT_REMEMBER] });
  const won = await host.call(TRIAL_PROGRESS_TOOL, { action: 'remember' }, 's2');
  assert.equal(won.ok, true, JSON.stringify(won));
  assert.equal(rowsOf(h).length, 1);
  assert.equal(onlyRow(h)[1].selected.text, '甲_A02。\n');

  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const cleared = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's2');
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(rowsOf(h).length, 0);

  release.resolve();
  const lateResult = await late;
  assert.equal(lateResult.ok, false, JSON.stringify(lateResult));
  assert.equal(rowsOf(h).length, 0, '迟到授予不得把已清除的书位建回来');
  assert.equal((await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's3')).code, TRIAL_ERROR_MISSING);
});

/* ------------------------------------------------------------------ */
/* 18. 多条记录歧义：拒绝恢复/清除/从正式接点另起，不误删                 */
/* ------------------------------------------------------------------ */

test('A-18 同一书位出现多条记录：current/resume/forget/fromFormal 全部 conflict，不误删不代选', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books } = h.addRuntime();
  const [key, row] = onlyRow(h);
  const rows = h.backend.rowsOf(TRIAL_STORAGE_NAME);
  rows.set('trial-dup-key', { ...structuredClone(row), bookId: 'trial-dup-key' });
  assert.equal(rowsOf(h).length, 2);

  const cur = await books.current(execFor(host));
  assert.equal(cur.ok, false, JSON.stringify(cur));
  assert.equal(cur.code, 'conflict');
  const resumed = await host.call(TRIAL_PROGRESS_TOOL, { action: 'resume' }, 's1');
  assert.equal(resumed.ok, false);
  assert.equal(resumed.code, TRIAL_ERROR_CONFLICT);
  assert.equal(host.asks.length, 0);
  const forget = await host.call(TRIAL_PROGRESS_TOOL, { action: 'forget' }, 's1');
  assert.equal(forget.ok, false);
  assert.equal(forget.code, TRIAL_ERROR_CONFLICT);
  assert.equal(host.asks.length, 0, '歧义时不得发清除确认');
  assert.equal(rowsOf(h).length, 2, '歧义不得误删任一记录');
  const formal = await books.fromFormal(execFor(host));
  assert.equal(formal.ok, false);
  assert.equal(formal.code, 'conflict');
  assert.equal(host.asks.length, 0);

  rows.delete('trial-dup-key');
  const back = await books.current(execFor(host));
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.equal(back.value.selected.chapter.text, '首章。\n');
  assert.equal(onlyRow(h)[0], key);
});

/* ------------------------------------------------------------------ */
/* 19. 作用域安全拒绝：子会话、中止、非法目录、别的工作区、dispose        */
/* ------------------------------------------------------------------ */

test('A-19 作用域/中止/非法目录/dispose 安全拒绝，失败只含 ok+code，不动记录', async t => {
  const h = await harness(t).init();
  const old = h.addApplied();
  await rememberSingle(old, '首章。\n');
  const { host, books, runtime } = h.addRuntime();
  const before = structuredClone(onlyRow(h)[1]);
  const exec = execFor(host);
  assert.equal((await books.current(exec)).ok, true);

  const subAgent = host.agent('sub-session');
  subAgent.session.header.origin = 'subagent';
  const sub = await books.current({ agent: subAgent, callId: 'call-sub', signal: new AbortController().signal });
  assert.equal(sub.ok, false);
  assert.equal(sub.code, 'scope');
  assert.deepEqual(Object.keys(sub).sort(), ['code', 'ok']);

  const controller = new AbortController();
  controller.abort();
  const aborted = await books.current({ agent: host.agent('s1'), callId: 'call-aborted', signal: controller.signal });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, 'declined');

  for (const dir of ['../外面', '.writing', '不存在目录']) {
    const bad = await books.current(execFor(host), dir);
    assert.equal(bad.ok, false, `projectDir=${dir} 应拒绝`);
    assert.equal(bad.code, 'invalid');
    assert.deepEqual(Object.keys(bad).sort(), ['code', 'ok']);
  }

  const otherRoot = await mkdtemp(join(tmpdir(), 'f02-a-scope-'));
  t.after(() => rm(otherRoot, { recursive: true, force: true }));
  const other = await books.current(execFor(host, { session: 'other', cwd: otherRoot }));
  assert.equal(other.ok, false);
  assert.equal(other.code, 'missing', '别的工作区不认这本书');
  assert.deepEqual(onlyRow(h)[1], before);

  runtime.dispose();
  const disposed = await books.current(execFor(host));
  assert.equal(disposed.ok, false);
  assert.equal(disposed.code, 'unavailable');
  assert.equal(rowsOf(h).length, 1, '拒绝与 dispose 不删记录');
});
