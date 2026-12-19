/**
 * A1a｜普通写作试读进度 独立黑盒测试。
 *
 * 只从公开 apply（dist/adapters/desktop/plugin.js）、自备宿主替身（support/a1a-host.mjs）、
 * 已注册的工具定义与真实 execute / output.render / presentationMeta 驱动；
 * 不 import B/C 实现，也不读任务附件或安装目录。
 * 首个顶层测试固定为「A1a-入口」：普通预设真实走通首章 prepare→review pass→preview 后，
 * 断言 writing_trial_progress 已注册；未改 049d 旧入口上只允许这一处业务断言失败。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import {
  TRIAL_PROGRESS_TOOL,
  TRIAL_QUESTION_CONSENT,
  TRIAL_QUESTION_PICK,
  TRIAL_QUESTION_FORGET,
  TRIAL_CONSENT_REMEMBER,
  TRIAL_CONSENT_TRIAL_ONLY,
  TRIAL_FORGET_CONFIRM,
  TRIAL_FORGET_CANCEL,
  TRIAL_ERROR_MISSING,
  TRIAL_ERROR_DECLINED,
  TRIAL_ERROR_UNAVAILABLE,
  TRIAL_ERROR_INVALID,
  TRIAL_ERROR_STALE,
  TRIAL_ERROR_CONFLICT,
  TRIAL_ERROR_NO_CANDIDATES,
  TRIAL_STORAGE_NAME,
  TRIAL_STORAGE_VERSION,
  TRIAL_STORAGE_LAYOUT,
  TRIAL_RECORD_VERSION,
  TRIAL_LINE,
} from '../dist/application/trial-progress-contract.js';

const OPEN = 'writing_opening_trial';
const TITLE = '回窑';
const TEXT_YI = '乙_B02。\n\n  渡口的风吹动她的鬓发。\n\nB-END。\n';
const TEXT_JIA = '甲_A02。\n\n  渡口的风吹动她的鬓发。\n\nA-END。\n';
const TEXT_BING = '丙_C03。\n\n  亭子里只有一盏灯。\n\nC-END。\n';
const TRIAL_ERROR_CODES = [
  TRIAL_ERROR_MISSING,
  TRIAL_ERROR_DECLINED,
  TRIAL_ERROR_UNAVAILABLE,
  TRIAL_ERROR_INVALID,
  TRIAL_ERROR_STALE,
  TRIAL_ERROR_CONFLICT,
  TRIAL_ERROR_NO_CANDIDATES,
];
const sha256 = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const DEFAULT_FLAGS = { openingTrial: true, trialProgress: true };

async function fixture(t, { flags = DEFAULT_FLAGS } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-a1a-'));
  const backend = createA1aBackend();
  let host = createA1aHost({ root, backend });
  t.after(() => host.dispose());
  apply(host.ctx, flags);
  return {
    root,
    backend,
    hostOf: () => host,
    restart() {
      host = createA1aHost({ root, backend });
      apply(host.ctx, flags);
    },
  };
}

async function filesUnder(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await filesUnder(path));
    else out.push(path);
  }
  return out;
}

const assertNoFiles = async root => {
  assert.deepEqual(await filesUnder(root), [], '真实项目目录应保持零文件');
};

/** 用真实 writing_opening_trial 走通 prepare → review pass → preview。 */
async function publishDraft(host, { text, chapterTitle = TITLE, projectDir, session = 's1' } = {}) {
  const run = (action, extra) => host.call(OPEN, { action, ...extra }, session);
  const dir = projectDir === undefined ? {} : { projectDir };
  const base = { chapterTitle, text, ...dir };
  const prepared = await run('prepare', base);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await run('review', {
    draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '已与这一版完整原文核对。', findings: [], text, ...dir,
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await run('preview', { draftId: prepared.draftId, revision: prepared.revision, ...dir });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  return { draftId: prepared.draftId, revision: prepared.revision, prepared, shown };
}

const progress = (host, args, session = 's1') => host.call(TRIAL_PROGRESS_TOOL, args, session);

const renderOf = (host, toolName, args, result) => host.registered.get(toolName).output.render(args, result);
const renderText = (host, toolName, args, result) => renderOf(host, toolName, args, result)
  .map(block => typeof block.text === 'string' ? block.text : '')
  .join('\n');
const askIds = host => host.asks.map(request => request.questions?.[0]?.id);
const questionOf = (host, id) => host.asks.map(request => request.questions?.[0]).find(question => question?.id === id);
const storedRows = api => [...api.backend.rowsOf(TRIAL_STORAGE_NAME).entries()];

const consentRemember = host => host.answer({ selected: [TRIAL_CONSENT_REMEMBER] });
const consentTrialOnly = host => host.answer({ selected: [TRIAL_CONSENT_TRIAL_ONLY] });
const cancelNextAsk = host => host.answer(() => {
  const error = new Error('作者关闭了问答');
  error.name = 'AbortError';
  error.code = 'ASK_ABORTED';
  throw error;
});
const pickByMarker = (host, marker) => host.answer(async request => {
  const question = request.questions[0];
  const detail = String(question.detail ?? '');
  const labels = question.options.map(option => option.label);
  const markerAt = detail.indexOf(marker);
  assert.ok(markerAt >= 0, `选版短摘应含 ${marker}：detail=${JSON.stringify(detail)} labels=${JSON.stringify(labels)}`);
  // 候选 label 是标题/展示顺序/内部短尾；可辨认短摘出现在提问 detail 的候选块里。
  // 在 marker 之前最近一次出现的候选标签，就是包含该短摘的候选块标签。
  let chosen = null;
  for (const label of labels) {
    const at = detail.lastIndexOf(label, markerAt);
    if (at >= 0 && (chosen === null || at > chosen.at)) chosen = { label, at };
  }
  assert.ok(chosen !== null, `无法在 detail 中定位 ${marker} 对应的候选标签：${JSON.stringify({ detail, labels })}`);
  return { selected: [chosen.label] };
});

test('A1a-入口', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  const prepared = await host.call(OPEN, { action: 'prepare', chapterTitle: TITLE, text: TEXT_YI });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await host.call(OPEN, {
    action: 'review', draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '已与这一版完整原文核对。', findings: [], text: TEXT_YI,
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await host.call(OPEN, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, TEXT_YI);
  assert.equal((await host.call(OPEN, { action: 'read' })).text, TEXT_YI);
  await assertNoFiles(api.root);
  assert.ok(host.registered.has(TRIAL_PROGRESS_TOOL), 'A1A_EXPECT_NATIVE_PROGRESS');
});

test('无开关或仅 trialProgress 不注册进度工具', async t => {
  const none = await fixture(t, { flags: {} });
  assert.equal(none.hostOf().registered.has(TRIAL_PROGRESS_TOOL), false);
  assert.equal(none.hostOf().registered.has(OPEN), false);
  const only = await fixture(t, { flags: { trialProgress: true } });
  assert.equal(only.hostOf().registered.has(TRIAL_PROGRESS_TOOL), false);
  assert.equal(only.hostOf().registered.has(OPEN), false);
});

test('双开关普通有且仅多一个进度工具', async t => {
  const single = await fixture(t, { flags: { openingTrial: true } });
  const dual = await fixture(t);
  const singleNames = [...single.hostOf().registered.keys()].sort();
  const dualNames = [...dual.hostOf().registered.keys()].sort();
  const added = dualNames.filter(name => !singleNames.includes(name));
  assert.deepEqual(added, [TRIAL_PROGRESS_TOOL]);
  assert.equal(dualNames.length, singleNames.length + 1);
});

test('stage 试读明确没有进度工具入口', async t => {
  const api = await fixture(t, { flags: { stageTrialOnly: true, trialProgress: true } });
  const host = api.hostOf();
  assert.equal(host.registered.has(TRIAL_PROGRESS_TOOL), false);
  assert.equal(host.registered.has(OPEN), true, 'stage 试读仍含首章试读');
  assert.equal(host.registered.has('writing_trial_source'), true, 'stage 原有入口保持不变');
});

test('普通预览只展示不询问不留进度', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  assert.equal(host.asks.length, 0, '预览过程不得发起作者问答');
  assert.equal(api.backend.opens.count, 0, '预览过程不得打开进度存储');
  assert.deepEqual(storedRows(api), [], '预览过程不得留任何进度记录');
  assert.equal((await host.call(OPEN, { action: 'read' })).text, TEXT_YI);
  assert.equal(host.asks.length, 0);
  await assertNoFiles(api.root);
});

test('旧保存与正式入口不变，登记后进度工具关闭', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  const draft = await publishDraft(host, { text: TEXT_YI });
  host.answer({ selected: ['取消'] });
  const declined = await host.call(OPEN, {
    action: 'save', draftId: draft.draftId, revision: draft.revision, projectTitle: '隔离测试',
  });
  assert.equal(declined.code, 'unregistered_write_declined');
  assert.equal(host.asks.length, 1);
  await assertNoFiles(api.root);
  host.answer({ selected: ['保存首章并登记'] });
  const saved = await host.call(OPEN, {
    action: 'save', draftId: draft.draftId, revision: draft.revision, projectTitle: '隔离测试',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.ok(String(saved.path).endsWith('第001章-回窑.md'));
  assert.equal(await readFile(join(api.root, saved.path), 'utf8'), TEXT_YI);
  const index = JSON.parse(await readFile(join(api.root, '.writing', 'project.json'), 'utf8'));
  assert.equal(index.version, 4);
  const remembered = await progress(host, { action: 'remember' });
  assert.equal(remembered.ok, false, JSON.stringify(remembered));
  assert.ok(TRIAL_ERROR_CODES.includes(remembered.code), JSON.stringify(remembered));
  assert.equal((await progress(host, { action: 'resume' })).ok, false);
  assert.equal(host.asks.length, 2, '已登记后不得为进度再发问');
  assert.deepEqual(storedRows(api), [], '已登记后不得写进度记录');
});

test('首个选择：唯一候选只问许可并标清版本，不问选版', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  consentRemember(host);
  const result = await progress(host, { action: 'remember' });
  assert.deepEqual(result, { ok: true, action: 'remember', remembered: true, formalStateWritten: false });
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT]);
  const consent = questionOf(host, TRIAL_QUESTION_CONSENT);
  assert.equal(consent.multiSelect, false);
  assert.deepEqual([...consent.options.map(option => option.label)].sort(),
    [TRIAL_CONSENT_REMEMBER, TRIAL_CONSENT_TRIAL_ONLY].sort());
  assert.ok(String(consent.detail ?? '').length > 0);
  assert.ok(/回窑|乙_B02/u.test(JSON.stringify(consent)), '唯一候选时许可应标清那一版');
  for (const open of api.backend.opens.names) {
    assert.deepEqual({ name: open.name, version: open.version, layout: open.layout },
      { name: TRIAL_STORAGE_NAME, version: TRIAL_STORAGE_VERSION, layout: TRIAL_STORAGE_LAYOUT });
  }
  const rows = storedRows(api);
  assert.equal(rows.length, 1);
  const [[, row]] = rows;
  assert.equal(row.recordVersion, TRIAL_RECORD_VERSION);
  assert.equal(row.trialLine, TRIAL_LINE);
  assert.equal(row.selected.text, TEXT_YI);
  assert.equal(row.textSha256, sha256(TEXT_YI));
  assert.equal(row.revisionCount, 1);
  const rememberedRender = renderText(host, TRIAL_PROGRESS_TOOL, { action: 'remember' }, result);
  assert.ok(!rememberedRender.includes(TEXT_YI), '成功记进度不回述正文');
  assert.ok(!rememberedRender.includes('乙_B02'));
  const resumed = await progress(host, { action: 'resume' });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, TEXT_YI);
  await assertNoFiles(api.root);
});

test('拒绝许可与取消选版全程不落记录', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  consentTrialOnly(host);
  const refused = await progress(host, { action: 'remember' });
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(refused.code, TRIAL_ERROR_DECLINED);
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT]);
  assert.deepEqual(storedRows(api), []);
  assert.equal((await progress(host, { action: 'resume' })).code, TRIAL_ERROR_MISSING);
  await publishDraft(host, { text: TEXT_JIA });
  cancelNextAsk(host);
  const cancelledConsent = await progress(host, { action: 'remember' });
  assert.equal(cancelledConsent.ok, false, JSON.stringify(cancelledConsent));
  assert.equal(cancelledConsent.code, TRIAL_ERROR_DECLINED);
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_CONSENT]);
  assert.deepEqual(storedRows(api), []);
  consentRemember(host);
  cancelNextAsk(host);
  const cancelledPick = await progress(host, { action: 'remember' });
  assert.equal(cancelledPick.ok, false, JSON.stringify(cancelledPick));
  assert.equal(cancelledPick.code, TRIAL_ERROR_DECLINED);
  assert.deepEqual(askIds(host), [
    TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_PICK,
  ]);
  assert.deepEqual(storedRows(api), []);
  assert.equal((await progress(host, { action: 'resume' })).code, TRIAL_ERROR_MISSING);
  await assertNoFiles(api.root);
});

test('先乙后甲：改选重问版本不重问许可，只存所选版', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  await publishDraft(host, { text: TEXT_JIA });
  consentRemember(host);
  pickByMarker(host, '乙_B02');
  const first = await progress(host, { action: 'remember' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_PICK]);
  const resumedYi = await progress(host, { action: 'resume' });
  assert.equal(resumedYi.text, TEXT_YI);
  assert.equal(resumedYi.revision, sha256(TEXT_YI));
  pickByMarker(host, '甲_A02');
  const second = await progress(host, { action: 'remember' });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_PICK, TRIAL_QUESTION_PICK]);
  const resumedJia = await progress(host, { action: 'resume' });
  assert.equal(resumedJia.text, TEXT_JIA);
  assert.equal(resumedJia.revision, sha256(TEXT_JIA));
  const rows = storedRows(api);
  assert.equal(rows.length, 1, '同一书位只保留一条记录');
  const [[, row]] = rows;
  assert.equal(row.revisionCount, 2);
  assert.equal(row.selected.text, TEXT_JIA);
  assert.equal(row.textSha256, sha256(TEXT_JIA));
  assert.ok(!JSON.stringify(row).includes('乙_B02'));
  assert.ok(!JSON.stringify(row).includes(TEXT_YI));
  await assertNoFiles(api.root);
});

test('同文异稿按来源区分，不按全文合并', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  await publishDraft(host, { text: TEXT_YI });
  consentRemember(host);
  host.answer(async request => {
    const options = request.questions[0].options.map(option => option.label);
    assert.equal(options.length, 2, `同文异稿应有两个候选：${JSON.stringify(options)}`);
    assert.equal(new Set(options).size, 2, '同文候选的标签必须可区分');
    return { selected: [options[1]] };
  });
  const result = await progress(host, { action: 'remember' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_PICK]);
  const resumed = await progress(host, { action: 'resume' });
  assert.equal(resumed.text, TEXT_YI);
  assert.equal(resumed.revision, sha256(TEXT_YI));
  await assertNoFiles(api.root);
});

test('同稿重审使旧候选失效，重新展示才恢复', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  const draft = await publishDraft(host, { text: TEXT_YI });
  const reReviewed = await host.call(OPEN, {
    action: 'review', draftId: draft.draftId, revision: draft.revision,
    verdict: 'pass', summary: '同稿复审。', findings: [], text: TEXT_YI,
  });
  assert.equal(reReviewed.ok, true, JSON.stringify(reReviewed));
  const blocked = await progress(host, { action: 'remember' });
  assert.equal(blocked.ok, false, JSON.stringify(blocked));
  assert.equal(blocked.code, TRIAL_ERROR_NO_CANDIDATES);
  assert.equal(host.asks.length, 0);
  assert.deepEqual(storedRows(api), []);
  host.turnEnd();
  const shownAgain = await host.call(OPEN, { action: 'preview', draftId: draft.draftId, revision: draft.revision });
  assert.equal(shownAgain.ok, true, JSON.stringify(shownAgain));
  consentRemember(host);
  const remembered = await progress(host, { action: 'remember' });
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT]);
  assert.equal((await progress(host, { action: 'resume' })).text, TEXT_YI);
  await assertNoFiles(api.root);
});

test('没有真实提交或未通过的展示不算候选', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  const prepared = await host.call(OPEN, { action: 'prepare', chapterTitle: TITLE, text: TEXT_YI });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const reviewed = await host.call(OPEN, {
    action: 'review', draftId: prepared.draftId, revision: prepared.revision,
    verdict: 'pass', summary: '已核对。', findings: [], text: TEXT_YI,
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  host.failNextCommit(OPEN);
  const shown = await host.call(OPEN, { action: 'preview', draftId: prepared.draftId, revision: prepared.revision });
  assert.equal(shown.ok, true, 'execute 本身成功，但宿主未提交回执');
  const none = await progress(host, { action: 'remember' });
  assert.equal(none.ok, false, JSON.stringify(none));
  assert.equal(none.code, TRIAL_ERROR_NO_CANDIDATES);
  assert.equal(host.asks.length, 0);
  assert.deepEqual(storedRows(api), []);
  const blockedDraft = await host.call(OPEN, { action: 'prepare', chapterTitle: TITLE, text: TEXT_JIA });
  assert.equal(blockedDraft.ok, true, JSON.stringify(blockedDraft));
  const reviewedBlocked = await host.call(OPEN, {
    action: 'review', draftId: blockedDraft.draftId, revision: blockedDraft.revision,
    verdict: 'blocked', summary: '有阻断问题。',
    findings: [{ severity: 'blocking', quote: '渡口', note: '问题未处理' }], text: TEXT_JIA,
  });
  assert.equal(reviewedBlocked.ok, true, JSON.stringify(reviewedBlocked));
  const refusedPreview = await host.call(OPEN, { action: 'preview', draftId: blockedDraft.draftId, revision: blockedDraft.revision });
  assert.equal(refusedPreview.code, 'opening_review_required');
  const stillNone = await progress(host, { action: 'remember' });
  assert.equal(stillNone.ok, false, JSON.stringify(stillNone));
  assert.equal(stillNone.code, TRIAL_ERROR_NO_CANDIDATES);
  assert.equal(host.asks.length, 0);
  assert.deepEqual(storedRows(api), []);
  await assertNoFiles(api.root);
});

test('隔离：别的项目目录与新工作区都不认这本书', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  consentRemember(host);
  assert.equal((await progress(host, { action: 'remember' })).ok, true);
  assert.equal(storedRows(api).length, 1);
  await mkdir(join(api.root, '另一本'));
  const asksBefore = host.asks.length;
  const otherDir = await progress(host, { action: 'resume', projectDir: '另一本' });
  assert.equal(otherDir.ok, false, JSON.stringify(otherDir));
  assert.equal(otherDir.code, TRIAL_ERROR_MISSING);
  assert.ok(!renderText(host, TRIAL_PROGRESS_TOOL, { action: 'resume', projectDir: '另一本' }, otherDir).includes(TEXT_YI));
  const otherRoot = await mkdtemp(join(tmpdir(), 'dsh-a1a-other-'));
  t.after(() => rm(otherRoot, { recursive: true, force: true }));
  const otherSession = host.agent('s2', otherRoot);
  const otherWorkspace = await progress(host, { action: 'resume' }, otherSession);
  assert.equal(otherWorkspace.ok, false, JSON.stringify(otherWorkspace));
  assert.equal(otherWorkspace.code, TRIAL_ERROR_MISSING);
  assert.equal(host.asks.length, asksBefore, '恢复失败不应再发问');
  assert.equal(storedRows(api).length, 1, '失败恢复不得删改原记录');
  await assertNoFiles(api.root);
});

test('工作区同路径重建后失效，不自动修复不写盘', async t => {
  const api = await fixture(t);
  let host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  consentRemember(host);
  assert.equal((await progress(host, { action: 'remember' })).ok, true);
  const idBefore = await api.backend.workspaceIdOf(api.root);
  api.restart();
  host = api.hostOf();
  await api.backend.dropWorkspaceAt(api.root);
  const idAfter = await api.backend.workspaceIdOf(api.root);
  assert.equal(idAfter, undefined, '重建后尚未解析，登记已被撤下');
  const resumed = await progress(host, { action: 'resume' });
  assert.equal(resumed.ok, false, JSON.stringify(resumed));
  assert.equal(resumed.code, TRIAL_ERROR_STALE);
  assert.equal(host.asks.length, 0);
  assert.equal(storedRows(api).length, 1, '不自动修复、不删除原记录');
  assert.ok(!renderText(host, TRIAL_PROGRESS_TOOL, { action: 'resume' }, resumed).includes(TEXT_YI));
  const again = await progress(host, { action: 'resume' });
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.notEqual(await api.backend.workspaceIdOf(api.root), idBefore, '同路径重建必须换新 ID');
  await assertNoFiles(api.root);
});

test('冷读乙：新进程只凭存储读回完整原文，旧入口仍是空会话', async t => {
  const api = await fixture(t);
  let host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  await publishDraft(host, { text: TEXT_JIA });
  consentRemember(host);
  pickByMarker(host, '乙_B02');
  assert.equal((await progress(host, { action: 'remember' })).ok, true);
  api.restart();
  host = api.hostOf();
  assert.equal((await host.call(OPEN, { action: 'read' })).code, 'opening_missing');
  assert.equal((await host.call('writing_begin', {})).code, 'project_not_initialized');
  const resumed = await progress(host, { action: 'resume' });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.deepEqual(resumed, {
    ok: true, action: 'resume', chapterTitle: TITLE, text: TEXT_YI,
    revision: sha256(TEXT_YI), formalStateWritten: false,
  });
  for (const key of ['bookId', 'workspaceId', 'path', 'draftId', 'callId', 'reviewCallId', 'previewCallId', 'sessionId']) {
    assert.ok(!(key in resumed), `不得回显内部标识 ${key}`);
  }
  assert.equal(host.asks.length, 0, '恢复是只读的：零问题');
  const blocks = renderOf(host, TRIAL_PROGRESS_TOOL, { action: 'resume' }, resumed);
  assert.ok(blocks.some(block => typeof block.text === 'string' && block.text.includes(TEXT_YI)),
    'render 必须含完整所选原文');
  const joined = blocks.map(block => typeof block.text === 'string' ? block.text : '').join('\n');
  assert.ok(!joined.includes(TEXT_JIA), '不得夹带未选版本');
  assert.ok(!/book[-_][A-Za-z0-9]{8,}/u.test(joined), 'render 不得出现内部书号');
  await assertNoFiles(api.root);
});

test('撤销取消与撤销确认：确认后不再复活', async t => {
  const api = await fixture(t);
  let host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  consentRemember(host);
  assert.equal((await progress(host, { action: 'remember' })).ok, true);
  host.answer({ selected: [TRIAL_FORGET_CANCEL] });
  const kept = await progress(host, { action: 'forget' });
  assert.equal(kept.ok, false, JSON.stringify(kept));
  assert.equal(kept.code, TRIAL_ERROR_DECLINED);
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_FORGET]);
  assert.equal(storedRows(api).length, 1, '取消清除不得删记录');
  assert.equal((await progress(host, { action: 'resume' })).text, TEXT_YI);
  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  const forgotten = await progress(host, { action: 'forget' });
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  assert.equal(forgotten.action, 'forget');
  assert.equal(forgotten.forgotten, true);
  assert.equal(forgotten.formalStateWritten, false);
  assert.ok(!JSON.stringify(forgotten).includes(TEXT_YI), '确认清除不附原文');
  assert.ok(!renderText(host, TRIAL_PROGRESS_TOOL, { action: 'forget' }, forgotten).includes(TEXT_YI));
  assert.deepEqual(storedRows(api), []);
  assert.equal((await progress(host, { action: 'resume' })).code, TRIAL_ERROR_MISSING);
  const asksBefore = host.asks.length;
  assert.equal((await progress(host, { action: 'forget' })).code, TRIAL_ERROR_MISSING);
  assert.equal(host.asks.length, asksBefore, '缺记录不再询问');
  api.restart();
  host = api.hostOf();
  assert.equal((await progress(host, { action: 'resume' })).code, TRIAL_ERROR_MISSING);
  assert.equal((await progress(host, { action: 'forget' })).code, TRIAL_ERROR_MISSING);
  assert.equal(host.asks.length, 0, '重启后不得复活');
  await assertNoFiles(api.root);
});

test('存储异常与记录损坏不回显技术细节与原文', async t => {
  const api = await fixture(t);
  let host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  consentRemember(host);
  assert.equal((await progress(host, { action: 'remember' })).ok, true);
  const [key] = storedRows(api)[0];
  const asksBefore = host.asks.length;
  api.backend.faultDomainGet(new Error('机密技术异常 XYZ-88'));
  const failed = await progress(host, { action: 'resume' });
  assert.equal(failed.ok, false, JSON.stringify(failed));
  assert.equal(failed.code, TRIAL_ERROR_UNAVAILABLE);
  assert.ok(!JSON.stringify(failed).includes('XYZ-88'), '不得回显技术异常');
  assert.ok(!JSON.stringify(failed).includes(TEXT_YI), '失败不得回显原文');
  const failedRender = renderText(host, TRIAL_PROGRESS_TOOL, { action: 'resume' }, failed);
  assert.ok(!failedRender.includes('XYZ-88'));
  assert.ok(!failedRender.includes(TEXT_YI));
  assert.equal(host.asks.length, asksBefore, '失败恢复不得新增提问');
  api.backend.clearFaults();
  api.backend.corruptRow(TRIAL_STORAGE_NAME, key, row => {
    row.recordVersion = '1';
    row.selected.text = 123;
  });
  api.restart();
  host = api.hostOf();
  const damaged = await progress(host, { action: 'resume' });
  assert.equal(damaged.ok, false, JSON.stringify(damaged));
  assert.ok([TRIAL_ERROR_UNAVAILABLE, TRIAL_ERROR_STALE, TRIAL_ERROR_INVALID].includes(damaged.code), JSON.stringify(damaged));
  assert.ok(!renderText(host, TRIAL_PROGRESS_TOOL, { action: 'resume' }, damaged).includes(TEXT_YI));
  assert.equal(host.asks.length, 0);
  assert.equal(storedRows(api).length, 1, '损坏不得被静默修复或删除');
  await assertNoFiles(api.root);
});

test('无效参数在提问与读写前安全拒绝', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  for (const args of [
    { action: 'bogus' },
    { action: 'remember', bookId: 'x' },
    { action: 'remember', cardId: 'x' },
    { action: 'remember', revision: 'sha256:00' },
    { action: 'remember', text: '自报正文' },
    { action: 'remember', confirmed: true },
    { action: 'remember', projectDir: 123 },
    { action: 123 },
  ]) {
    await assert.rejects(() => progress(host, args), undefined, `应拒绝：${JSON.stringify(args)}`);
  }
  const escaped = await (async () => {
    try {
      return await progress(host, { action: 'remember', projectDir: '../外面' });
    } catch (error) {
      return error;
    }
  })();
  if (escaped instanceof Error) {
    assert.ok(true, '路径别名越界按安全参数错误拒绝');
  } else {
    assert.equal(escaped.ok, false, JSON.stringify(escaped));
    assert.equal(escaped.code, TRIAL_ERROR_INVALID);
  }
  assert.equal(host.asks.length, 0, '无效参数不得触发提问');
  assert.deepEqual(storedRows(api), [], '无效参数不得写进度');
  assert.equal(api.backend.opens.count, 0, '无效参数不得触碰进度存储');
  await assertNoFiles(api.root);
});

test('选版与记录不获取无关范围', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  await mkdir(join(api.root, '另一本'));
  await publishDraft(host, { text: TEXT_YI });
  await publishDraft(host, { text: TEXT_JIA });
  await publishDraft(host, { text: TEXT_BING, projectDir: '另一本' });
  consentRemember(host);
  pickByMarker(host, '乙_B02');
  const remembered = await progress(host, { action: 'remember' });
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  assert.deepEqual(askIds(host), [TRIAL_QUESTION_CONSENT, TRIAL_QUESTION_PICK]);
  const consent = questionOf(host, TRIAL_QUESTION_CONSENT);
  assert.ok(!JSON.stringify(consent).includes('丙_C03'), '许可问题也不得出现无关范围内容');
  const pick = questionOf(host, TRIAL_QUESTION_PICK);
  assert.equal(pick.options.length, 2);
  assert.ok(!JSON.stringify(pick).includes('丙_C03'), '选版不得夹带无关范围的候选');
  assert.equal((await progress(host, { action: 'resume' })).text, TEXT_YI);
  assert.equal((await progress(host, { action: 'resume', projectDir: '另一本' })).code, TRIAL_ERROR_MISSING);
  const rows = storedRows(api);
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes('丙_C03'), '记录不得保存无关范围内容');
  await assertNoFiles(api.root);
});

test('旧宿主能力缺失不干扰原入口，进度工具明确不可用', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  host.services.delete('userQuestions');
  host.services.delete('storageDomain');
  host.services.delete('workspaceRegistry');
  await publishDraft(host, { text: TEXT_YI });
  assert.equal((await host.call(OPEN, { action: 'read' })).text, TEXT_YI);
  const result = await progress(host, { action: 'remember' });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, TRIAL_ERROR_UNAVAILABLE);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
  assert.equal(host.asks.length, 0);
  await assertNoFiles(api.root);
});

test('等待许可期间来源撤回则停止不落记录', async t => {
  const api = await fixture(t);
  const host = api.hostOf();
  const draft = await publishDraft(host, { text: TEXT_YI });
  host.answer(async () => {
    const reReviewed = await host.call(OPEN, {
      action: 'review', draftId: draft.draftId, revision: draft.revision,
      verdict: 'pass', summary: '等待期间复审。', findings: [], text: TEXT_YI,
    });
    assert.equal(reReviewed.ok, true, JSON.stringify(reReviewed));
    return { selected: [TRIAL_CONSENT_REMEMBER] };
  });
  const result = await progress(host, { action: 'remember' });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.ok([TRIAL_ERROR_DECLINED, TRIAL_ERROR_STALE, TRIAL_ERROR_CONFLICT, TRIAL_ERROR_NO_CANDIDATES].includes(result.code),
    JSON.stringify(result));
  assert.deepEqual(storedRows(api), []);
  assert.equal((await progress(host, { action: 'resume' })).code, TRIAL_ERROR_MISSING);
  await assertNoFiles(api.root);
});

test('完整生命周期全程不写项目文件', async t => {
  const api = await fixture(t);
  let host = api.hostOf();
  await publishDraft(host, { text: TEXT_YI });
  await assertNoFiles(api.root);
  consentRemember(host);
  assert.equal((await progress(host, { action: 'remember' })).ok, true);
  await assertNoFiles(api.root);
  assert.equal((await progress(host, { action: 'resume' })).text, TEXT_YI);
  await assertNoFiles(api.root);
  host.answer({ selected: [TRIAL_FORGET_CONFIRM] });
  assert.equal((await progress(host, { action: 'forget' })).ok, true);
  assert.deepEqual(storedRows(api), []);
  api.restart();
  host = api.hostOf();
  assert.equal((await progress(host, { action: 'resume' })).code, TRIAL_ERROR_MISSING);
  await assertNoFiles(api.root);
});
