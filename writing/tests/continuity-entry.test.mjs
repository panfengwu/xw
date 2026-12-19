import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ANSWERS, C, HARNESS_PATH, NORMAL, O, P, QUESTIONS, SAMPLE_SCENE,
  attempt, assertSafeFailure, createBook, optionLabels, pickLabel,
  previewReady, rejected, rememberFirst, safeChildEnvironment, sha, writeScene, writeTable,
} from './support/continuity-harness.mjs';

const U = prefix => `${prefix}_${randomUUID()}`;

/** 真实完成首章并 start：所有候选动作都必须先有本次 start 的当前稿锁定。 */
async function prepared(t, first) {
  const fx = await createBook(t);
  fx.first = first ?? `首章_${randomUUID()}。\n\n尾。\n`;
  await rememberFirst(fx);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.equal(started.text, fx.first);
  return fx;
}

function chooseByTitle(fx, title) {
  fx.answer(QUESTIONS.pick, label => label.includes(title));
}

// F02 独立反跑：普通四开关下先真正完成首章合成、remember 与 resume，再核对新增入口。
// 01 基线（尚无 D 注册）必须恰好停在下面这条业务断言上，不能是导入或首章流程失败。
test('F02-普通入口', async t => {
  const fx = await createBook(t, { config: NORMAL });
  fx.first = `F02_合成首章_${Date.now()}。\n\n整段完整原文。\n`;
  await rememberFirst(fx);
  const resumed = await fx.progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, fx.first);
  assert.ok(fx.host.registered.has(C), 'F02_EXPECT_CHAPTER_ENTRY');
  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.text, fx.first);
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.ok(fx.render(C, 'start', started).includes(fx.first));
});

test('开关：四开关齐备且未 omit 才新增续章入口，漏开关/stage/actor/omit 均不增加', async t => {
  const fx = await createBook(t);
  const full = new Set(fx.host.registered.keys());
  assert.ok(full.has(C));
  const noChapter = fx.newHost({ ...NORMAL, trialChapter: false });
  assert.deepEqual([...full].filter(name => !noChapter.registered.has(name)), [C]);
  assert.equal(noChapter.registered.has(O), true);
  assert.equal(noChapter.registered.has(P), true);
  const absent = [
    ['默认 apply', {}],
    ['原双开关', { openingTrial: true, trialProgress: true }],
    ['漏 openingTrial', { ...NORMAL, openingTrial: false }],
    ['漏 trialProgress', { ...NORMAL, trialProgress: false }],
    ['漏 trialChapter', { ...NORMAL, trialChapter: false }],
    ['trialChapter 非布尔', { ...NORMAL, trialChapter: 'true' }],
    ['stage 误配', { ...NORMAL, stageTrialOnly: true }],
    ['actor 预设未带续章开关', { openingTrial: true, trialProgress: true, characterStage: true }],
    ['omit 续章入口', { ...NORMAL, omitTools: ['writing_adopt', C] }],
    ['omit 进度入口', { ...NORMAL, omitTools: ['writing_adopt', P] }],
    ['omit 首章入口', { ...NORMAL, omitTools: ['writing_adopt', O] }],
  ];
  for (const [label, config] of absent) {
    const host = fx.newHost(config);
    assert.equal(host.registered.has(C), false, `${label} 不应新增续章入口`);
  }
  const omitProgress = fx.newHost({ ...NORMAL, omitTools: ['writing_adopt', P] });
  assert.equal(omitProgress.registered.has(P), false);
  assert.equal(omitProgress.registered.has(O), true);
  const omitOpening = fx.newHost({ ...NORMAL, omitTools: ['writing_adopt', O] });
  assert.equal(omitOpening.registered.has(O), false);
  const stage = fx.newHost({ ...NORMAL, stageTrialOnly: true });
  assert.equal(stage.registered.has(C), false);
  assert.equal(stage.registered.has(P), false);
});

test('子代理与释放：子会话被拒且零写入，按实例释放后入口消失', async t => {
  const fx = await prepared(t);
  const beforeAsks = fx.host.asks.length;
  assert.equal(beforeAsks, 1);
  const sub = fx.host.agent('sub-agent-1', fx.root);
  sub.session.header.origin = 'subagent';
  for (const [action, args] of [
    ['start', {}],
    ['freeze', { chapterTitle: '子代理稿', text: '子代理不能写的正文。\n' }],
    ['choose', {}],
    ['attach', {}],
    ['rehearse', {}],
  ]) {
    const out = await attempt(() => fx.chapter(action, args, sub));
    assert.equal(out.threw, undefined, `子代理 ${action} 不应抛异常`);
    assertSafeFailure(out, 'trial_progress_declined');
  }
  assert.equal(fx.host.asks.length, beforeAsks);
  assert.equal((await fx.progress('resume')).text, fx.first);
  const subResume = await attempt(() => fx.progress('resume', {}, sub));
  assert.equal(subResume.threw, undefined);
  assertSafeFailure(subResume, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, beforeAsks);
  assert.deepEqual(await readdir(fx.root), []);

  const other = await createBook(t);
  const released = await createBook(t);
  assert.ok(other.host.registered.has(C));
  assert.ok(released.host.registered.has(C));
  await released.host.dispose();
  assert.equal(released.host.registered.has(C), false);
  assert.equal(released.host.registered.has(P), false);
  assert.ok(other.host.registered.has(C));
});

test('无书位与未授权：start/resume 明确缺失，不提问不写盘，不回退', async t => {
  const fx = await createBook(t);
  assert.ok(fx.host.registered.has(C));
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  assert.equal(fx.host.asks.length, 0);
  assert.deepEqual(await readdir(fx.root), []);
  const text = `未授权首章_${randomUUID()}。\n`;
  const draft = await fx.opening('prepare', { chapterTitle: '未授权', text });
  assert.equal(draft.ok, true);
  assert.equal((await fx.opening('review', {
    draftId: draft.draftId, revision: draft.revision, verdict: 'pass', summary: '与原文核对。', findings: [],
  })).ok, true);
  assert.equal((await fx.opening('preview', { draftId: draft.draftId, revision: draft.revision })).ok, true);
  assert.equal(fx.host.asks.length, 0);
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  const chose = await attempt(() => fx.chapter('choose'));
  assert.ok(rejected(chose));
  assert.equal(fx.host.asks.length, 0);
  assert.equal(fx.backend.rowsOf(P).size, 0);
  assert.deepEqual(await readdir(fx.root), []);
});

test('首章之后 start 逐字读回第一章：order/nextOrder、无材料、原文进主笔 render', async t => {
  const first = `首章原文_${randomUUID()}。\n\n  尾行  \n`;
  const fx = await prepared(t, first);
  const start = await fx.chapter('start');
  assert.equal(start.ok, true);
  assert.equal(start.action, 'start');
  assert.equal(start.formalStateWritten, false);
  assert.equal(start.order, 1);
  assert.equal(start.nextOrder, 2);
  assert.equal(start.text, first);
  assert.equal(start.revision, sha(first));
  assert.equal(start.chapterTitle, '试读一');
  assert.equal(start.material, null);
  const rendered = fx.render(C, 'start', start);
  assert.ok(rendered.includes(first));
  assert.match(rendered, /下一章号\s*2/u);
  assert.equal(fx.host.asks.length, 1);
  assert.deepEqual(await readdir(fx.root), []);
  const again = await fx.chapter('start');
  assert.equal(again.ok, true);
  assert.equal(again.order, 1);
  assert.equal(again.text, first);
  assert.equal(again.revision, start.revision);
});

test('同稿重审：重审撤销旧卡，旧卡不能提交，重新展示后可再选', async t => {
  const fx = await prepared(t);
  const text = `重审二章_${randomUUID()}。\n\n完整原文。\n`;
  const firstCard = await previewReady(fx, { chapterTitle: '重审二章', text });
  assert.equal(fx.chapterCards().length, 1);
  const again = await fx.chapter('review', {
    draftId: firstCard.draftId, verdict: 'pass', summary: '重读后再审一次。', findings: [],
  });
  assert.equal(again.ok, true);
  const asksBefore = fx.host.asks.length;
  const stale = await attempt(() => fx.chapter('choose'));
  assert.equal(stale.threw, undefined);
  assertSafeFailure(stale);
  assert.equal(fx.host.asks.length, asksBefore);
  assert.equal((await fx.progress('resume')).text, fx.first);
  const reshown = await fx.chapter('preview', { draftId: firstCard.draftId });
  assert.equal(reshown.ok, true);
  assert.equal(reshown.text, text);
  const cards = fx.chapterCards();
  assert.equal(cards.length, 2);
  assert.notEqual(cards[0].callId, cards[1].callId);
  assert.deepEqual(
    cards.map(card => [card.draftId, card.chapterTitle, card.order, card.revision, card.text]),
    [[firstCard.draftId, '重审二章', 2, firstCard.revision, text], [firstCard.draftId, '重审二章', 2, firstCard.revision, text]],
  );
  chooseByTitle(fx, '重审二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.chapterTitle, '重审二章');
  assert.equal(chosen.revision, firstCard.revision);
  assert.equal(fx.host.asks.length, asksBefore + 1);
  assert.equal((await fx.progress('resume')).text, text);
});

test('重复卡：同稿连续预览保留两张历史卡但只提供一个当前选项', async t => {
  const fx = await prepared(t);
  const text = `重复卡二章_${randomUUID()}。\n\n重复展示。\n`;
  const ready = await previewReady(fx, { chapterTitle: '重复卡二章', text });
  const second = await fx.chapter('preview', { draftId: ready.draftId });
  assert.equal(second.ok, true);
  assert.equal(second.text, text);
  const cards = fx.chapterCards();
  assert.equal(cards.length, 2);
  assert.notEqual(cards[0].callId, cards[1].callId);
  assert.deepEqual(
    cards.map(card => [card.draftId, card.chapterTitle, card.order, card.text, card.revision]),
    [[ready.draftId, '重复卡二章', 2, text, ready.revision], [ready.draftId, '重复卡二章', 2, text, ready.revision]],
  );
  let offered = null;
  fx.host.answer(request => {
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    const labels = optionLabels(question);
    const candidates = labels.filter(label => label !== ANSWERS.cancel);
    assert.equal(candidates.length, 1);
    assert.ok(candidates[0].includes('重复卡二章'));
    assert.ok(labels.includes(ANSWERS.cancel));
    offered = labels;
    return { selected: [candidates[0]] };
  });
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, ready.revision);
  assert.ok(offered !== null);
  assert.equal(fx.host.asks.length, 2);
  assert.equal((await fx.progress('resume')).text, text);
});

test('未提交投影：仅 execute 或提交失败的 preview 不能作为可信展示，进度不变', async t => {
  const fx = await prepared(t);
  const text = `未提交二章_${randomUUID()}。\n\n完整候选。\n`;
  const draft = await fx.chapter('freeze', { chapterTitle: '未提交二章', text });
  assert.equal((await fx.chapter('read', { draftId: draft.draftId })).ok, true);
  assert.equal((await fx.chapter('review', {
    draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  })).ok, true);
  const definition = fx.host.registered.get(C);
  const directExec = {
    agent: fx.agent(), signal: new AbortController().signal,
    callId: 'f02-direct-preview-call', log: { turn: 1, step: 40 },
  };
  const direct = await definition.execute({ action: 'preview', draftId: draft.draftId }, directExec);
  assert.equal(direct.ok, true);
  assert.equal(fx.chapterCards().length, 0);
  const asksBefore = fx.host.asks.length;
  const notCommitted = await attempt(() => fx.chapter('choose'));
  assert.equal(notCommitted.threw, undefined);
  assertSafeFailure(notCommitted);
  assert.equal(fx.host.asks.length, asksBefore, '未提交的展示不发问');
  assert.equal((await fx.progress('resume')).text, fx.first);
  fx.host.failNextCommit(C);
  const failedPreview = await fx.chapter('preview', { draftId: draft.draftId });
  assert.equal(failedPreview.ok, true);
  assert.equal(fx.chapterCards().length, 0);
  const refused = await attempt(() => fx.chapter('choose'));
  assert.equal(refused.threw, undefined);
  assertSafeFailure(refused);
  assert.equal(fx.host.asks.length, asksBefore);
  assert.equal((await fx.progress('resume')).text, fx.first);
  const committed = await fx.chapter('preview', { draftId: draft.draftId });
  assert.equal(committed.ok, true);
  assert.equal(fx.chapterCards().filter(card => card.draftId === draft.draftId).length, 1);
  chooseByTitle(fx, '未提交二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, draft.revision);
  assert.equal(fx.host.asks.length, asksBefore + 1);
  assert.equal((await fx.progress('resume')).text, text);
});

test('空白与换行：freeze 统一换行而不 trim，空白稿与空白标题拒绝', async t => {
  const fx = await prepared(t);
  const raw = '  首行空格\r\n\r\n第二行  \r\n  尾行  ';
  const norm = '  首行空格\n\n第二行  \n  尾行  ';
  const frozen = await fx.chapter('freeze', { chapterTitle: '空白二章', text: raw });
  assert.equal(frozen.ok, true);
  assert.equal(frozen.text, norm);
  assert.equal(frozen.revision, sha(norm));
  assert.notEqual(frozen.text, raw);
  for (const [title, text] of [['空稿', ''], ['空白稿', ' \r\n \n '], ['   ', '正文。\n'], ['', '正文。\n']]) {
    const out = await attempt(() => fx.chapter('freeze', { chapterTitle: title, text }));
    assert.ok(rejected(out), `不应冻结空白稿或空标题：${JSON.stringify(title)}`);
  }
  const numeric = await attempt(() => fx.chapter('freeze', { chapterTitle: '数字', text: 7 }));
  assert.ok(rejected(numeric));
  assert.equal(fx.chapterCards().length, 0);
  assert.equal(fx.host.asks.length, 1);
  const read = await fx.chapter('read', { draftId: frozen.draftId });
  assert.equal(read.ok, true);
  assert.equal(read.text, norm);
  assert.equal(read.revision, frozen.revision);
  assert.equal((await fx.chapter('review', {
    draftId: frozen.draftId, verdict: 'pass', summary: '核对空白。', findings: [],
  })).ok, true);
  const shown = await fx.chapter('preview', { draftId: frozen.draftId });
  assert.equal(shown.ok, true);
  assert.equal(shown.text, norm);
  assert.equal(shown.order, 2);
  const cards = fx.chapterCards();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].text, norm);
  chooseByTitle(fx, '空白二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.revision, sha(norm));
  assert.equal((await fx.progress('resume')).text, norm);
  assert.deepEqual(await readdir(fx.root), []);
});

test('同文不同源：同文两稿分开审读成卡，按题面章名选乙', async t => {
  const fx = await prepared(t);
  const shared = `同文_${randomUUID()}。\n\n同一段。\n`;
  const jia = await previewReady(fx, { chapterTitle: '同文甲', text: shared });
  const yi = await previewReady(fx, { chapterTitle: '同文乙', text: shared });
  assert.notEqual(jia.draftId, yi.draftId);
  assert.equal(jia.revision, yi.revision);
  const cards = fx.chapterCards();
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map(card => card.chapterTitle).sort(), ['同文乙', '同文甲'].sort());
  fx.host.answer(request => {
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    const labels = optionLabels(question);
    const candidates = labels.filter(label => label !== ANSWERS.cancel);
    assert.equal(candidates.length, 2);
    assert.equal(new Set(candidates).size, 2, '同文选项必须可区分');
    const hit = candidates.filter(label => label.includes('同文乙'));
    assert.equal(hit.length, 1);
    return { selected: [hit[0]] };
  });
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.chapterTitle, '同文乙');
  assert.equal(chosen.revision, sha(shared));
  const resumed = await fx.progress('resume');
  assert.equal(resumed.text, shared);
  assert.equal(resumed.revision, sha(shared));
  const started = await fx.chapter('start');
  assert.equal(started.order, 2);
  assert.equal(started.nextOrder, 3);
  assert.equal(started.chapterTitle, '同文乙');
  assert.equal(started.text, shared);
  assert.equal(started.revision, resumed.revision);
});

test('选乙后较新甲不夺位：展示不推进书位，重启后两入口仍是乙', async t => {
  const fx = await prepared(t);
  const bText = `乙_B02_${randomUUID()}。\n\nB-END。\n`;
  const aText = `甲_A02_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '乙二章', text: bText });
  await previewReady(fx, { chapterTitle: '甲二章', text: aText });
  chooseByTitle(fx, '乙二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, sha(bText));
  assert.equal('text' in chosen, false);
  assert.equal(JSON.stringify(chosen).includes(aText), false);
  const startedTwo = await fx.chapter('start');
  assert.equal(startedTwo.order, 2);
  assert.equal(startedTwo.nextOrder, 3);
  assert.equal(startedTwo.text, bText);
  const aNew = `甲_A03_${randomUUID()}。\n`;
  const newer = await previewReady(fx, { chapterTitle: '较新甲三章', text: aNew });
  assert.equal(newer.shown.order, 3);
  const resumedAfterNewer = await fx.progress('resume');
  assert.equal(resumedAfterNewer.text, bText);
  assert.equal(resumedAfterNewer.revision, sha(bText));
  let started = await fx.chapter('start');
  assert.equal(started.order, 2);
  assert.equal(started.nextOrder, 3);
  assert.equal(started.text, bText);
  assert.equal(started.revision, resumedAfterNewer.revision);
  fx.restart();
  assert.equal((await fx.progress('resume')).text, bText);
  started = await fx.chapter('start');
  assert.equal(started.order, 2);
  assert.equal(started.nextOrder, 3);
  assert.equal(started.text, bText);
  assert.deepEqual(fx.chapterCards(), []);
});

test('读回与原文卡：read/preview 原文逐字，投影卡六字段齐全、presentationMeta 一致', async t => {
  const fx = await prepared(t);
  const text = `原文卡二章_${randomUUID()}。\n\n  保留前后空白 ${'x'.repeat(24)}  \n`;
  const ready = await previewReady(fx, { chapterTitle: '原文卡二章', text });
  const read = await fx.chapter('read', { draftId: ready.draftId });
  assert.equal(read.ok, true);
  assert.equal(read.text, text);
  assert.equal(read.revision, ready.revision);
  assert.ok(fx.render(C, 'read', read).includes(text));
  const cards = fx.chapterCards();
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.deepEqual(Object.keys(card).sort(), ['callId', 'chapterTitle', 'draftId', 'order', 'revision', 'text']);
  assert.equal(card.draftId, ready.draftId);
  assert.equal(card.chapterTitle, '原文卡二章');
  assert.equal(card.order, 2);
  assert.equal(card.text, text);
  assert.equal(card.revision, ready.revision);
  assert.ok(typeof card.callId === 'string' && card.callId.length > 0);
  assert.equal(JSON.stringify(card).includes('material'), false);
  const definition = fx.host.registered.get(C);
  const meta = definition.output.presentationMeta({ action: 'preview', draftId: ready.draftId }, ready.shown);
  assert.ok(meta !== null && typeof meta === 'object');
  assert.equal(meta.draftId, ready.draftId);
  assert.equal(meta.chapterTitle, '原文卡二章');
  assert.equal(meta.order, 2);
  assert.equal(meta.text, text);
  assert.equal(meta.revision, ready.revision);
  const previewEvents = fx.trace().filter(row => row.name === C && row.args?.action === 'preview');
  assert.equal(previewEvents.length, 1);
  assert.equal(previewEvents[0].isError, false);
  assert.equal(previewEvents[0].meta.text, text);
  assert.equal(previewEvents[0].callId, card.callId);
  const resumed = await fx.progress('resume');
  assert.ok(fx.render(P, 'resume', resumed).includes(fx.first));
  assert.equal(fx.render(C, 'preview', ready.shown).includes(text), false);
  assert.equal(fx.host.asks.length, 1);
});

test('空答与取消不推进：同一动作重放不重问，新动作可重新单选', async t => {
  const fx = await prepared(t);
  const text = `取消候选二章_${randomUUID()}。\n`;
  const ready = await previewReady(fx, { chapterTitle: '取消候选二章', text });
  fx.host.answer({ selected: [] });
  const empty = await attempt(() => fx.chapter('choose'));
  assert.equal(empty.threw, undefined);
  assertSafeFailure(empty, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, 2);
  assert.equal((await fx.progress('resume')).text, fx.first);
  const last = fx.trace().filter(row => row.name === C && row.args?.action === 'choose').pop();
  assert.ok(last !== undefined);
  const replayExec = {
    agent: fx.agent(), signal: new AbortController().signal,
    callId: last.callId, log: { turn: last.turn, step: last.step },
  };
  const replay = await attempt(() => fx.host.registered.get(C).execute({ action: 'choose' }, replayExec));
  assert.equal(replay.threw, undefined);
  assertSafeFailure(replay, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, 2);
  assert.equal((await fx.progress('resume')).text, fx.first);
  const repurposed = await attempt(() => fx.host.registered.get(C).execute({ action: 'start' }, replayExec));
  assert.equal(repurposed.threw, undefined);
  assertSafeFailure(repurposed, 'trial_progress_conflict');
  fx.answer(QUESTIONS.pick, ANSWERS.cancel);
  const cancelled = await attempt(() => fx.chapter('choose'));
  assert.equal(cancelled.threw, undefined);
  assertSafeFailure(cancelled, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, 3);
  assert.equal((await fx.progress('resume')).text, fx.first);
  chooseByTitle(fx, '取消候选二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, ready.revision);
  assert.equal(fx.host.asks.length, 4);
  assert.equal((await fx.progress('resume')).text, text);
});

test('中断：问答异常只回安全失败，不落记录，显式新动作才可再选', async t => {
  const fx = await prepared(t);
  const text = `中断二章_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '中断二章', text });
  const canary = `SENSITIVE_INTERRUPT_${randomUUID()}`;
  fx.host.answer(() => { throw new Error(canary); });
  const broken = await attempt(() => fx.chapter('choose'));
  assert.equal(broken.threw, undefined);
  assertSafeFailure(broken, 'trial_progress_unavailable');
  assert.equal(JSON.stringify(broken).includes(canary), false);
  assert.equal(fx.render(C, 'choose', broken).includes(canary), false);
  assert.equal(fx.host.asks.length, 2);
  assert.equal((await fx.progress('resume')).text, fx.first);
  chooseByTitle(fx, '中断二章');
  const afterError = await fx.chapter('choose');
  assert.equal(afterError.ok, true);
  assert.equal(afterError.order, 2);
  assert.equal(fx.host.asks.length, 3);
  assert.equal((await fx.progress('resume')).text, text);
});

test('等待中中止：signal 在问答等待中 abort 时判 declined，不写不复活', async t => {
  const fx = await createBook(t);
  fx.first = `中止首章_${randomUUID()}。\n`;
  await rememberFirst(fx);
  const controller = new AbortController();
  const definition = fx.host.registered.get(C);
  const startExec = {
    agent: fx.agent(), signal: controller.signal,
    callId: 'f02-abort-session-start', log: { turn: 1, step: 30 },
  };
  const started = await definition.execute({ action: 'start' }, startExec);
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 1);
  const text = `中止二章_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '中止二章', text });
  fx.host.answer(request => {
    const label = pickLabel(request.questions[0], value => value.includes('中止二章'));
    controller.abort();
    return { selected: [label] };
  });
  const aborted = await attempt(() => fx.chapter('choose'));
  assert.equal(aborted.threw, undefined);
  assertSafeFailure(aborted, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, 2);
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal(fx.backend.rowsOf(P).size, 1);
  fx.restart();
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal((await fx.chapter('start')).text, fx.first);
});

test('等待期间清除：迟到旧答案不复活，清除后 resume 与 start 都 missing', async t => {
  const fx = await prepared(t);
  const text = `等待清除二章_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '等待清除二章', text });
  let lateAnswerSeen = 0;
  fx.host.answer(async request => {
    assert.equal(request.questions.length, 1);
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    const label = pickLabel(question, value => value.includes('等待清除二章'));
    fx.answer(QUESTIONS.forget, ANSWERS.forget);
    const cleared = await fx.progress('forget');
    assert.equal(cleared.ok, true, JSON.stringify(cleared));
    assert.equal(fx.backend.rowsOf(P).size, 0);
    lateAnswerSeen += 1;
    return { selected: [label] };
  });
  const late = await attempt(() => fx.chapter('choose'));
  assert.equal(late.threw, undefined);
  assertSafeFailure(late);
  assert.equal(lateAnswerSeen, 1);
  assert.equal(fx.backend.rowsOf(P).size, 0);
  assert.equal(fx.host.asks.length, 3);
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  fx.clearAnswers();
  fx.restart();
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  assert.equal(fx.host.asks.length, 0);
  assert.deepEqual(await readdir(fx.root), []);
});

test('清除确认一次：取消清除仍可继续，确认后旧卡/旧标签/重启都不能复活进度', async t => {
  const fx = await prepared(t);
  const text = `清除后二章_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '清除后二章', text });
  let oldLabel = null;
  fx.host.answer(request => {
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    oldLabel = pickLabel(question, value => value.includes('清除后二章'));
    return { selected: [oldLabel] };
  });
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(oldLabel !== null, true);
  assert.equal((await fx.progress('resume')).text, text);
  fx.answer(QUESTIONS.forget, ANSWERS.cancel);
  const cancelled = await attempt(() => fx.progress('forget'));
  assert.equal(cancelled.threw, undefined);
  assertSafeFailure(cancelled, 'trial_progress_declined');
  assert.equal(fx.backend.rowsOf(P).size, 1);
  assert.equal((await fx.progress('resume')).text, text);
  assert.equal((await fx.chapter('start')).text, text);
  fx.answer(QUESTIONS.forget, ANSWERS.forget);
  const forgotten = await fx.progress('forget');
  assert.equal(forgotten.ok, true);
  assert.equal(forgotten.action, 'forget');
  assert.equal(forgotten.formalStateWritten, false);
  assert.equal(fx.backend.rowsOf(P).size, 0);
  const asksAfterClear = fx.host.asks.length;
  assert.equal(asksAfterClear, 4);
  fx.host.answer({ selected: [oldLabel] });
  const aged = await attempt(() => fx.chapter('choose'));
  assert.equal(aged.threw, undefined);
  assertSafeFailure(aged, 'trial_progress_missing');
  fx.clearAnswers();
  assert.equal(fx.host.asks.length, asksAfterClear);
  assert.equal(fx.backend.rowsOf(P).size, 0);
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  fx.restart();
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  assert.equal(fx.host.asks.length, 0);
  assert.equal(fx.backend.rowsOf(P).size, 0);
  assert.deepEqual(await readdir(fx.root), []);
});

test('失效旧卡：重审旧稿后旧卡不再可选，另一稿的当前卡不受影响', async t => {
  const fx = await prepared(t);
  const oldText = `旧稿甲_${randomUUID()}。\n`;
  const keepText = `保留乙_${randomUUID()}。\n`;
  const oldDraft = await previewReady(fx, { chapterTitle: '旧稿甲二章', text: oldText });
  const keepDraft = await previewReady(fx, { chapterTitle: '保留乙二章', text: keepText });
  assert.equal(fx.chapterCards().length, 2);
  assert.equal((await fx.chapter('review', {
    draftId: oldDraft.draftId, verdict: 'pass', summary: '重审旧稿。', findings: [],
  })).ok, true);
  assert.equal(fx.host.asks.length, 1);
  fx.host.answer(request => {
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    const labels = optionLabels(question);
    const candidates = labels.filter(label => label !== ANSWERS.cancel);
    assert.equal(candidates.length, 1);
    assert.ok(candidates[0].includes('保留乙二章'));
    assert.equal(candidates.some(label => label.includes('旧稿甲')), false);
    return { selected: ['旧稿甲的旧卡标签'] };
  });
  const oldAnswer = await attempt(() => fx.chapter('choose'));
  assert.equal(oldAnswer.threw, undefined);
  assertSafeFailure(oldAnswer);
  assert.equal(fx.host.asks.length, 2);
  assert.equal((await fx.progress('resume')).text, fx.first);
  chooseByTitle(fx, '保留乙二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.chapterTitle, '保留乙二章');
  assert.equal(chosen.revision, keepDraft.revision);
  assert.equal(fx.host.asks.length, 3);
  assert.equal((await fx.progress('resume')).text, keepText);
});

test('作用域变化：换会话不认旧卡，等待中换目录使提交失效且不泄露', async t => {
  const fx = await prepared(t);
  const text = `作用域二章_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '作用域二章', text });
  const otherSession = fx.host.agent('s2', fx.root);
  const asksBefore = fx.host.asks.length;
  const crossSession = await attempt(() => fx.chapter('choose', {}, otherSession));
  assert.equal(crossSession.threw, undefined);
  assertSafeFailure(crossSession);
  assert.equal(fx.host.asks.length, asksBefore);
  assert.equal((await fx.progress('resume', {}, otherSession)).text, fx.first);
  const otherStart = await fx.chapter('start', {}, otherSession);
  assert.equal(otherStart.ok, true);
  assert.equal(otherStart.order, 1);
  assert.equal(otherStart.text, fx.first);
  const otherDir = join(fx.root, 'other-dir');
  await mkdir(otherDir);
  fx.host.answer(async request => {
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    const label = pickLabel(question, value => value.includes('作用域二章'));
    fx.host.agent('s1', otherDir);
    return { selected: [label] };
  });
  const moved = await attempt(() => fx.chapter('choose'));
  assert.equal(moved.threw, undefined);
  assertSafeFailure(moved);
  assert.equal(JSON.stringify(moved).includes(text), false);
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal(fx.host.asks.length, asksBefore + 1);
  fx.host.agent('s1', fx.root);
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal(fx.backend.rowsOf(P).size, 1);
  chooseByTitle(fx, '作用域二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, sha(text));
  assert.equal((await fx.progress('resume')).text, text);
});

test('异常不泄露：存储/问答故障只回固定安全失败，不含路径、正文或异常细节', async t => {
  const fx = await prepared(t);
  const canary = `SENSITIVE_${randomUUID()}_C:\\secret\\小说.md`;
  fx.backend.faultDomainGet(new Error(canary));
  const brokenStart = await attempt(() => fx.chapter('start'));
  assert.equal(brokenStart.threw, undefined);
  assertSafeFailure(brokenStart, 'trial_progress_unavailable');
  assert.equal(JSON.stringify(brokenStart).includes(canary), false);
  assert.equal(JSON.stringify(brokenStart).includes('secret'), false);
  assert.equal(fx.render(C, 'start', brokenStart).includes(canary), false);
  fx.backend.clearFaults();
  const recovered = await fx.chapter('start');
  assert.equal(recovered.ok, true);
  assert.equal(recovered.text, fx.first);
  const text = `异常二章_${randomUUID()}。\n\n只应留在书位。\n`;
  await previewReady(fx, { chapterTitle: '异常二章', text });
  fx.host.answer(() => { throw new Error(canary); });
  const failed = await attempt(() => fx.chapter('choose'));
  assert.equal(failed.threw, undefined);
  assertSafeFailure(failed, 'trial_progress_unavailable');
  assert.equal(JSON.stringify(failed).includes(canary), false);
  assert.equal(JSON.stringify(failed).includes('secret'), false);
  assert.equal(fx.render(C, 'choose', failed).includes(canary), false);
  assert.equal((await fx.progress('resume')).text, fx.first);
  chooseByTitle(fx, '异常二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, sha(text));
  assert.equal((await fx.progress('resume')).text, text);
});

test('未读未审无候选：先读才能审、仅 pass 才产卡，失败不写不推进', async t => {
  const fx = await prepared(t);
  const text = `待审二章_${randomUUID()}。\n\n待审正文。\n`;
  const draft = await fx.chapter('freeze', { chapterTitle: '待审二章', text });
  assert.equal(draft.ok, true);
  assert.equal(draft.text, text);
  const earlyReview = await attempt(() => fx.chapter('review', {
    draftId: draft.draftId, verdict: 'pass', summary: '未读先审。', findings: [],
  }));
  assert.ok(rejected(earlyReview));
  const earlyPreview = await attempt(() => fx.chapter('preview', { draftId: draft.draftId }));
  assert.ok(rejected(earlyPreview));
  const asksBefore = fx.host.asks.length;
  assert.equal(asksBefore, 1);
  const noCard = await attempt(() => fx.chapter('choose'));
  assert.ok(rejected(noCard));
  assert.equal(fx.host.asks.length, asksBefore);
  assert.equal(fx.chapterCards().length, 0);
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal((await fx.chapter('read', { draftId: draft.draftId })).text, text);
  const blocked = await fx.chapter('review', {
    draftId: draft.draftId, verdict: 'blocked', summary: '这一版仍需修改。',
    findings: [{ severity: 'blocking', quote: '待审正文', note: '开门见山太快，补一句来路。' }],
  });
  assert.equal(blocked.ok, true);
  assert.equal(blocked.action, 'review');
  assert.equal(blocked.verdict, 'blocked');
  assert.equal(blocked.draftId, draft.draftId);
  assert.equal(blocked.formalStateWritten, false);
  const blockedPreview = await attempt(() => fx.chapter('preview', { draftId: draft.draftId }));
  assert.ok(rejected(blockedPreview));
  const blockedChoose = await attempt(() => fx.chapter('choose'));
  assert.ok(rejected(blockedChoose));
  assert.equal(fx.chapterCards().length, 0);
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal(fx.host.asks.length, asksBefore);
  const passed = await fx.chapter('review', {
    draftId: draft.draftId, verdict: 'pass', summary: '改读后通过。', findings: [],
  });
  assert.equal(passed.ok, true);
  assert.equal(passed.verdict, 'pass');
  const shown = await fx.chapter('preview', { draftId: draft.draftId });
  assert.equal(shown.ok, true);
  assert.equal(shown.order, 2);
  chooseByTitle(fx, '待审二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.revision, draft.revision);
  assert.equal((await fx.progress('resume')).text, text);
});

test('已登记正式分离：无进度不自动回退，显式 from_formal 另起试读，正式前章与索引不变', async t => {
  const fx = await createBook(t);
  const bookDir = join(fx.root, '正文');
  await mkdir(bookDir);
  const firstPath = join(bookDir, '第001章-原点.md');
  const formalText = 'FIRST。\n';
  await writeFile(firstPath, formalText, 'utf8');
  const { WritingService } = await import('../dist/application/writing-service.js');
  const { createNodeLocalBackend } = await import('../dist/adapters/node-local/workspace.js');
  const local = createNodeLocalBackend({ root: fx.root });
  const setup = new WritingService({
    clock: local.clock, ids: local.ids, hasher: local.hasher, author: {},
  });
  const init = await setup.initProject(
    { sessionId: 'seed', workspace: local.workspace },
    { title: 'S', branches: [{ id: 'main', title: 'M', dir: '正文' }] },
  );
  assert.equal(init.ok, true, JSON.stringify(init));
  const index = join(fx.root, '.writing', 'project.json');
  const before = sha(await readFile(index, 'utf8'));
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  assertSafeFailure(await fx.progress('resume'), 'trial_progress_missing');
  const rememberOnFormal = await attempt(() => fx.progress('remember'));
  assert.ok(rejected(rememberOnFormal));
  assert.equal(fx.host.asks.length, 0);
  assert.equal(fx.backend.rowsOf(P).size, 0);
  fx.answer(QUESTIONS.formal, ANSWERS.cancel);
  const declined = await attempt(() => fx.chapter('from_formal'));
  assert.equal(declined.threw, undefined);
  assertSafeFailure(declined, 'trial_progress_declined');
  assert.equal(fx.backend.rowsOf(P).size, 0);
  assertSafeFailure(await fx.chapter('start'), 'trial_progress_missing');
  assert.equal(fx.host.asks.length, 1);
  fx.answer(QUESTIONS.formal, ANSWERS.fromFormal);
  const fromFormal = await fx.chapter('from_formal');
  assert.equal(fromFormal.ok, true);
  assert.equal(fromFormal.action, 'from_formal');
  assert.equal(fromFormal.formalStateWritten, false);
  assert.equal(fromFormal.order, 1);
  assert.equal(fromFormal.revision, sha(formalText));
  assert.equal(fx.host.asks.length, 2);
  const started = await fx.chapter('start');
  assert.equal(started.ok, true);
  assert.equal(started.order, 1);
  assert.equal(started.nextOrder, 2);
  assert.equal(started.text, formalText);
  assert.equal(started.material, null);
  const yiText = `正式后乙_${randomUUID()}。\n`;
  const jiaText = `正式后甲_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '乙续二章', text: yiText });
  await previewReady(fx, { chapterTitle: '甲续二章', text: jiaText });
  chooseByTitle(fx, '乙续二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, sha(yiText));
  fx.restart();
  assert.equal((await fx.progress('resume')).text, yiText);
  assert.equal((await fx.chapter('start')).text, yiText);
  assert.equal(sha(await readFile(index, 'utf8')), before);
  assert.deepEqual(await readdir(bookDir), ['第001章-原点.md']);
  assert.deepEqual(await readdir(join(fx.root, '.writing')), ['project.json']);
  assert.equal(await readFile(firstPath, 'utf8'), formalText);
  const begin = await fx.host.call('writing_begin', {});
  assert.equal(begin.predecessor?.text, formalText);
  assert.equal(sha(await readFile(index, 'utf8')), before);
  assert.equal(await readFile(firstPath, 'utf8'), formalText);
});

test('已绑定资料：只交有限 writer 字段，资料漂移使 start 拒绝且原进度仍在', async t => {
  const fx = await createBook(t);
  fx.first = `资料首章_${randomUUID()}。\n\n原章。\n`;
  await writeScene(fx);
  await rememberFirst(fx);
  const plain = await fx.chapter('start');
  assert.equal(plain.material, null);
  assert.equal(fx.host.asks.length, 1);
  fx.answer(QUESTIONS.source, ANSWERS.bind);
  const attached = await fx.chapter('attach');
  assert.equal(attached.ok, true);
  assert.equal(attached.action, 'attach');
  assert.equal(attached.attached, true);
  assert.equal(attached.formalStateWritten, false);
  assert.equal(fx.host.asks.length, 2);
  const withMaterial = await fx.chapter('start');
  assert.equal(withMaterial.ok, true);
  const material = withMaterial.material;
  assert.ok(material !== null && typeof material === 'object');
  assert.deepEqual(Object.keys(material).sort(), ['delegated', 'local', 'locked', 'partial', 'protagonist', 'reserved']);
  assert.equal(material.protagonist, 'P01');
  assert.equal(material.partial, true);
  assert.ok(Array.isArray(material.local) && material.local.length > 0 && material.local.length <= 8);
  assert.ok(material.local.some(item => item.text === 'LOCAL_VISIBLE_02'));
  for (const item of material.local) {
    assert.equal(typeof item.at, 'number');
    assert.equal(typeof item.text, 'string');
    assert.ok(Object.keys(item).every(key => ['at', 'place', 'text'].includes(key)));
  }
  assert.ok(Array.isArray(material.locked));
  const visible = JSON.stringify(withMaterial) + fx.render(C, 'start', withMaterial);
  assert.doesNotMatch(visible, /OWN_P0|NOT_YET|PUBLIC_FRAGMENT|NEVER_SEND|PRIVATE_PUBLIC|"requests"|"lives"/u);
  assert.match(fx.render(C, 'start', withMaterial), /下一章号\s*2/u);
  assert.ok(fx.render(C, 'start', withMaterial).includes('P01'));
  const rebind = await attempt(() => fx.chapter('attach'));
  assert.equal(rebind.threw, undefined);
  assertSafeFailure(rebind);
  assert.equal(fx.host.asks.length, 2);
  const changed = structuredClone(SAMPLE_SCENE);
  changed.author.protagonist = 'P02';
  await writeFile(join(fx.root, '试读场景.json'), `${JSON.stringify(changed)}\n`, 'utf8');
  const drift = await attempt(() => fx.chapter('start'));
  assert.equal(drift.threw, undefined);
  assertSafeFailure(drift);
  assert.equal(JSON.stringify(drift).includes('P02'), false);
  assert.doesNotMatch(JSON.stringify(drift), /OWN_P0|PRIVATE_PUBLIC|PUBLIC_FRAGMENT/u);
  assert.equal((await fx.progress('resume')).text, fx.first);
  assert.equal(fx.host.asks.length, 2);
  assert.deepEqual(await readdir(fx.root), ['试读场景.json']);
});

test('演员授权：未绑定/拒绝本场试演均在派发前返回，respond 不能凭空开启第二拍', async t => {
  const fx = await createBook(t);
  fx.first = `演员首章_${randomUUID()}。\n`;
  await writeScene(fx);
  await rememberFirst(fx);
  await fx.chapter('start');
  const early = await attempt(() => fx.chapter('rehearse'));
  assert.equal(early.threw, undefined);
  assertSafeFailure(early, 'trial_progress_unavailable');
  assert.equal(fx.host.asks.length, 1);
  fx.answer(QUESTIONS.source, ANSWERS.bind);
  assert.equal((await fx.chapter('attach')).ok, true);
  await fx.chapter('start');
  const asksBefore = fx.host.asks.length;
  assert.equal(asksBefore, 2);
  const rawGet = fx.host.ctx.get.bind(fx.host.ctx);
  const touched = [];
  fx.host.ctx.get = name => {
    touched.push(name);
    return rawGet(name);
  };
  let declined;
  try {
    fx.answer(QUESTIONS.actors, ANSWERS.cancel);
    declined = await attempt(() => fx.chapter('rehearse'));
  } finally {
    fx.host.ctx.get = rawGet;
  }
  assert.equal(declined.threw, undefined);
  assertSafeFailure(declined, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, asksBefore + 1);
  assert.equal(touched.some(name => name === 'subagents' || name === 'llm' || name === 'agentPresets'), false);
  assert.equal(fx.backend.rowsOf(P).size, 1);
  assert.equal((await fx.progress('resume')).text, fx.first);
  const respond = await attempt(() => fx.chapter('respond', { selected: [], deliveries: [] }));
  assert.equal(respond.threw, undefined);
  assertSafeFailure(respond);
  assert.equal(fx.host.asks.length, asksBefore + 1);
  fx.answer(QUESTIONS.actors, ANSWERS.cancel);
  const again = await attempt(() => fx.chapter('rehearse'));
  assert.equal(again.threw, undefined);
  assertSafeFailure(again, 'trial_progress_declined');
  assert.equal(fx.host.asks.length, asksBefore + 2);
  assert.deepEqual(await readdir(fx.root), ['试读场景.json']);
  assert.equal(fx.chapterCards().length, 0);
});

test('参数白名单：schema 只列动作字段白名单，额外键/跨动作字段/非法动作都拒绝', async t => {
  const fx = await prepared(t);
  const definition = fx.host.registered.get(C);
  assert.equal(definition.name, C);
  assert.equal(typeof definition.execute, 'function');
  assert.equal(typeof definition.output.render, 'function');
  assert.equal(typeof definition.output.presentationMeta, 'function');
  const schema = definition.parameters;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.ok(Array.isArray(schema.required) && schema.required.includes('action'));
  assert.deepEqual(
    [...schema.properties.action.enum].sort(),
    ['start', 'freeze', 'read', 'review', 'preview', 'choose', 'from_formal', 'attach', 'rehearse', 'respond'].sort(),
  );
  const allowed = new Set(['action', 'projectDir', 'chapterTitle', 'text', 'retain', 'draftId', 'verdict', 'summary', 'findings', 'selected', 'deliveries']);
  for (const key of Object.keys(schema.properties)) assert.ok(allowed.has(key), `schema 不应暴露 ${key}`);
  for (const forbidden of ['confirmed', 'parent', 'bookId', 'source', 'revision', 'permission', 'approved', 'callId', 'turn', 'step']) {
    assert.equal(Object.hasOwn(schema.properties, forbidden), false, `schema 不应有 ${forbidden}`);
  }
  const before = await fx.progress('resume');
  const beforeAsks = fx.host.asks.length;
  const bad = [
    ['start', { text: '模型不能传正文' }],
    ['start', { confirmed: true }],
    ['start', { parent: '旧版' }],
    ['start', { bookId: 'book-x' }],
    ['start', { source: '材料' }],
    ['start', { revision: 'sha256:bad' }],
    ['start', { permission: '同意' }],
    ['freeze', { chapterTitle: 'T', text: '正文。\n', draftId: 'x' }],
    ['freeze', { chapterTitle: 'T', text: '正文。\n', verdict: 'pass' }],
    ['read', { draftId: 'x', text: '正文。\n' }],
    ['preview', { draftId: 'x', revision: 'sha256:bad' }],
    ['choose', { draftId: 'x' }],
    ['review', { draftId: 'x', verdict: 'pass', summary: 'R', findings: [], text: 'x' }],
    ['respond', { selected: 'not-array', deliveries: [] }],
    ['attach', { path: '../外面' }],
    ['adopt', {}],
    ['freeze', { chapterTitle: 'T', text: '正文。\n', retain: 'not-array' }],
  ];
  for (const [action, args] of bad) {
    const outcome = await attempt(() => fx.host.call(C, { action, ...args }));
    assert.ok(rejected(outcome), `${action} 应拒绝非法参数：${JSON.stringify(args)}`);
  }
  const noAction = await attempt(() => fx.host.call(C, {}));
  assert.ok(rejected(noAction));
  assert.equal(fx.host.asks.length, beforeAsks);
  const withProjectDir = await attempt(() => fx.chapter('start', { projectDir: '.' }));
  assert.equal(withProjectDir.threw, undefined);
  assert.equal(withProjectDir.ok, true);
  assert.equal(withProjectDir.text, before.text);
  assert.equal(fx.host.asks.length, beforeAsks);
  const after = await fx.progress('resume');
  assert.equal(after.text, before.text);
  assert.equal(after.revision, before.revision);
  assert.equal(fx.chapterCards().length, 0);
});

test('真新 Node 进程：只带空白工作区与真实替身表，沿乙续三章（不传正文/版本）', async t => {
  const fx = await prepared(t);
  const b2 = `乙_B02_${randomUUID()}。\n\nB-END。\n`;
  const a2 = `甲_A02_${randomUUID()}。\n`;
  await previewReady(fx, { chapterTitle: '乙二章', text: b2 });
  await previewReady(fx, { chapterTitle: '甲二章', text: a2 });
  chooseByTitle(fx, '乙二章');
  const chosen = await fx.chapter('choose');
  assert.equal(chosen.ok, true);
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, sha(b2));
  assert.deepEqual(await readdir(fx.root), []);
  const tableDir = await mkdtemp(join(tmpdir(), 'f02-table-'));
  t.after(async () => { await rm(tableDir, { recursive: true, force: true }); });
  const tableFile = join(tableDir, 'table.json');
  await writeTable(tableFile, fx.backend);
  assert.deepEqual(await readdir(tableDir), ['table.json']);
  const beforeTable = await readFile(tableFile, 'utf8');
  assert.equal(JSON.stringify(JSON.parse(beforeTable)).includes(JSON.stringify(b2)), true);
  const childArgs = [HARNESS_PATH, '--fresh-continue', fx.root, tableFile];
  const childEnv = safeChildEnvironment();
  const carried = `${childArgs.join('\u0000')}\u0000${Object.entries(childEnv).map(([key, value]) => `${key}=${value}`).join('\u0000')}`;
  assert.equal(carried.includes(b2), false, 'argv/env 不得带正确正文');
  assert.equal(carried.includes(b2.split('\n')[0]), false, 'argv/env 不得带正文标记');
  assert.equal(carried.includes(sha(b2)), false, 'argv/env 不得带正确版本');
  const run = spawnSync(process.execPath, childArgs, {
    cwd: fx.root, env: childEnv, encoding: 'utf8', timeout: 120000, windowsHide: true, input: '',
  });
  assert.equal(run.error, undefined, String(run.error));
  assert.equal(run.status, 0, `新进程失败：\n${run.stderr}\n${run.stdout}`);
  const line = run.stdout.split(/\r?\n/u).find(row => row.startsWith('F02_CHILD_JSON '));
  assert.ok(line !== undefined, `新进程未给出证据 JSON：\n${run.stdout}`);
  const out = JSON.parse(line.slice('F02_CHILD_JSON '.length));
  assert.equal(out.initial.chapterRegistered, true);
  assert.equal(out.initial.events, 0);
  assert.deepEqual(out.initial.view, { byTurn: {} });
  assert.notEqual(out.sessionId, 's1');
  assert.equal(out.resumed.text, b2);
  assert.equal(out.resumed.revision, sha(b2));
  assert.equal(out.started.text, b2);
  assert.equal(out.started.order, 2);
  assert.equal(out.started.nextOrder, 3);
  assert.equal(out.started.revision, sha(b2));
  assert.equal(out.started.material, null);
  assert.equal(out.shown.order, 3);
  assert.equal(out.frozen.text, out.shown.text);
  assert.equal(out.frozen.revision, sha(out.frozen.text));
  assert.equal(out.shown.revision, out.frozen.revision);
  assert.equal(out.card.text, out.frozen.text);
  assert.equal(out.card.order, 3);
  assert.equal(out.card.draftId, out.frozen.draftId);
  assert.equal(out.chosen.order, 3);
  assert.equal(out.chosen.revision, out.frozen.revision);
  assert.equal(out.afterChoose.text, out.frozen.text);
  assert.equal(out.nextStart.order, 3);
  assert.equal(out.nextStart.nextOrder, 4);
  assert.equal(out.nextStart.text, out.frozen.text);
  assert.deepEqual(out.workspaceEntries, []);
  assert.deepEqual(await readdir(fx.root), []);
  assert.deepEqual(await readdir(tableDir), ['table.json']);
  const afterTable = await readFile(tableFile, 'utf8');
  assert.notEqual(afterTable, beforeTable);
  const table = JSON.parse(afterTable);
  assert.equal(JSON.stringify(table).includes(JSON.stringify(out.frozen.text)), true);
  assert.equal(JSON.stringify(JSON.parse(beforeTable)).includes(JSON.stringify(out.frozen.text)), false);
  assert.equal(Object.keys(table.domains).join(','), P);
  assert.equal(Object.keys(table.domains[P]).length, 1);
});
