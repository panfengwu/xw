// A 线黑盒：真实公开入口 `writing_trial_chapter` 在临时合成书上的 start 兼容与拒绝。
// 复用旧合成宿主/后端替身与公开 apply；不读任务包、不读真实作品、不调模型。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createBook } from './support/continuity-harness.mjs';
import {
  A1_TEMPLATE_04,
  ANSWERS,
  FULL04_C,
  QUESTIONS,
  a1Template04,
  assertNoBusinessChange04,
  assertRejected04,
  assertThrowsToolArgs04,
  attempt04,
  chapterTrace04,
  preparedBook04,
  rememberSubBook04,
  sha,
  snapshot04,
} from './support/full04-a-fixture.mjs';

/** 合成输入 A2 的 12 例；args 独立使用，patch/remove 只作用于 A1 新副本。 */
const A2_12 = [
  { name: 'onlyVerdict', args: { action: 'start', verdict: 'pass' } },
  { name: 'priorText', patch: { text: '替换上一章' }, tokens: ['替换上一章'] },
  { name: 'explicitVerdict', patch: { verdict: 'blocked' }, tokens: ['blocked'] },
  { name: 'badArray', patch: { retain: null } },
  { name: 'whitespace', patch: { summary: ' ' } },
  { name: 'incomplete', remove: ['findings'] },
  { name: 'wrongDraft', patch: { draftId: 'not-a-host-id' }, tokens: ['not-a-host-id'] },
  { name: 'fakeConsent', patch: { confirmed: true } },
  { name: 'planting', patch: { selected: ['not-a-host-id'] }, tokens: ['not-a-host-id'] },
  { name: 'workOutside', patch: { projectDir: '../other' }, tokens: ['../other'] },
  { name: 'wrongOuter', args: { action: 'freeze', chapterTitle: '旁页', text: '合成稿。', verdict: 'pass' }, tokens: ['旁页', '合成稿。'] },
  { name: 'wrongChoice', args: { action: 'choose', draftId: 'not-a-choice' }, tokens: ['not-a-choice'] },
];

function resolveCase(item) {
  return item.args !== undefined
    ? structuredClone(item.args)
    : a1Template04(item.patch ?? {}, item.remove ?? []);
}

function assertNoEcho(outcome, tokens, name) {
  for (const token of tokens ?? []) {
    assert.equal(outcome.message.includes(token), false, `${name}: 拒绝说明不得回显输入片段 ${JSON.stringify(token)}`);
  }
}

test('A04-start-1 同一接点：minimal 先成功，A1 完整空模板与它逐项等效；不写稿、不记审、不选版、不唤醒', async t => {
  const fx = await preparedBook04(t);
  const before = snapshot04(fx);
  const minimal = await fx.chapter('start');
  assert.equal(minimal.ok, true, JSON.stringify(minimal));
  assert.equal(minimal.action, 'start');
  assert.equal(minimal.formalStateWritten, false);
  assert.equal(minimal.order, 1);
  assert.equal(minimal.nextOrder, 2, '读完首章后下一章号应为 2');
  assert.equal(minimal.chapterTitle, '试读一');
  assert.equal(minimal.text, fx.first);
  assert.equal(minimal.revision, sha(fx.first));
  assert.equal(minimal.material, null);
  const afterMinimal = snapshot04(fx);
  assertNoBusinessChange04(before, afterMinimal, 'minimal start');

  const touched = [];
  const rawGet = fx.host.ctx.get.bind(fx.host.ctx);
  fx.host.ctx.get = name => { touched.push(name); return rawGet(name); };
  let full;
  try {
    full = await fx.host.call(FULL04_C, a1Template04(), fx.agent());
  } finally {
    fx.host.ctx.get = rawGet;
  }
  assert.equal(full.ok, true, JSON.stringify(full));
  assert.deepEqual(full, minimal, 'A1 与 minimal 在同一选定接点应读回相同正文、版本与下一章号');
  assertNoBusinessChange04(afterMinimal, snapshot04(fx), 'A1 完整空模板');
  for (const service of ['subagents', 'llm', 'agentPresets', 'userQuestions']) {
    assert.equal(touched.includes(service), false, `A1 读回不应触碰 ${service}`);
  }

  // 只有两次 start；未 freeze/read/review/preview/choose/rehearse/respond。
  assert.deepEqual(chapterTrace04(fx), [
    { action: 'start', isError: false },
    { action: 'start', isError: false },
  ]);

  // 第二次 A1 与随后的 minimal 也不能写、问、生成候选或改版。
  const afterFull = snapshot04(fx);
  const fullAgain = await fx.host.call(FULL04_C, a1Template04(), fx.agent());
  assert.deepEqual(fullAgain, minimal, 'A1 第二次调用仍等效读回');
  assertNoBusinessChange04(afterFull, snapshot04(fx), 'A1 第二次');
  const minimalAgain = await fx.chapter('start');
  assert.deepEqual(minimalAgain, minimal, 'A1 后 minimal 仍等效');
  assertNoBusinessChange04(afterFull, snapshot04(fx), 'A1 后 minimal');
  assert.equal(chapterTrace04(fx).every(row => row.action === 'start' && row.isError === false), true);

  const resumed = await fx.progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, fx.first);
  assert.equal(resumed.revision, sha(fx.first));
  assert.equal(snapshot04(fx).cards, 0, '全程没有生成任何续章候选或展示卡');
});

test('A04-start-2 A1 先发也能从同一接点读回；随后 minimal 等价，重复调用不写不审不选', async t => {
  const fx = await preparedBook04(t);
  const before = snapshot04(fx);
  const full = await fx.host.call(FULL04_C, a1Template04(), fx.agent());
  assert.equal(full.ok, true, JSON.stringify(full));
  assert.equal(full.action, 'start');
  assert.equal(full.formalStateWritten, false);
  assert.equal(full.order, 1);
  assert.equal(full.nextOrder, 2);
  assert.equal(full.text, fx.first);
  assert.equal(full.revision, sha(fx.first));
  assert.equal(full.material, null);
  assertNoBusinessChange04(before, snapshot04(fx), 'A1 先发');

  const minimal = await fx.chapter('start');
  assert.deepEqual(minimal, full, '先发 A1 后 minimal 仍读回完全相同');
  assertNoBusinessChange04(before, snapshot04(fx), 'A1 后 minimal');
  assert.deepEqual(chapterTrace04(fx), [
    { action: 'start', isError: false },
    { action: 'start', isError: false },
  ]);
  assert.equal((await fx.progress('resume')).text, fx.first);
});

test('A04-start-3 显式合法 projectDir：A1 保留目录并按原规则读取；根与子目录互不串书', async t => {
  const fx = await preparedBook04(t);
  const rootText = fx.first;
  const subText = `分卷首章_${randomUUID()}。\n`;
  const sub = await rememberSubBook04(fx, '卷册', subText);
  const before = snapshot04(fx);
  assert.equal(before.progressRows, 2, '根书与子目录书各有自己的进度');

  const minimalRoot = await fx.chapter('start');
  assert.equal(minimalRoot.ok, true, JSON.stringify(minimalRoot));
  assert.equal(minimalRoot.text, rootText);
  assert.equal(minimalRoot.nextOrder, 2);

  const fullEmptyDir = await fx.host.call(FULL04_C, a1Template04({ projectDir: '' }), fx.agent());
  assert.deepEqual(fullEmptyDir, minimalRoot, 'projectDir 空串仍读默认根');
  const fullDot = await fx.host.call(FULL04_C, a1Template04({ projectDir: '.' }), fx.agent());
  assert.deepEqual(fullDot, minimalRoot, 'projectDir "." 按原有规则即工作区根');
  assert.equal(fullDot.text, rootText);

  const fullSub = await fx.host.call(FULL04_C, a1Template04({ projectDir: '卷册' }), fx.agent());
  assert.equal(fullSub.ok, true, JSON.stringify(fullSub));
  assert.equal(fullSub.text, subText, '完整模板的 projectDir 必须被保留并真正读取子目录书');
  assert.notEqual(fullSub.text, rootText);
  assert.equal(fullSub.revision, sub.revision);
  assert.equal(fullSub.order, 1);
  assert.equal(fullSub.nextOrder, 2);
  const minimalSub = await fx.chapter('start', { projectDir: '卷册' });
  assert.deepEqual(fullSub, minimalSub, '带目录的 A1 与带同样目录的 minimal 读回一致');

  assertNoBusinessChange04(before, snapshot04(fx), '显式目录 A1 只读');
  assert.equal((await fx.progress('resume')).text, rootText, '根书进度未被 A1 或子目录读取改动');
});

test('A04-start-4 A2 合成输入 12 例全部公开入口拒绝、无副作用、不回显；拒绝后仍可正常读回', async t => {
  const fx = await preparedBook04(t);
  const names = new Set(A2_12.map(item => item.name));
  assert.deepEqual([...names].sort(), [
    'badArray', 'explicitVerdict', 'fakeConsent', 'incomplete', 'onlyVerdict', 'planting',
    'priorText', 'whitespace', 'workOutside', 'wrongChoice', 'wrongDraft', 'wrongOuter',
  ].sort(), 'A2 应恰含合成输入列出的 12 个案例');

  const before = snapshot04(fx);
  for (const item of A2_12) {
    const args = resolveCase(item);
    const outcome = await attempt04(() => fx.host.call(FULL04_C, args, fx.agent()));
    assertThrowsToolArgs04(outcome, `A2 ${item.name}`);
    assertNoEcho(outcome, item.tokens, item.name);
    assertNoBusinessChange04(before, snapshot04(fx), `A2 ${item.name}`);
  }
  assert.equal((await fx.backend.opens.count), before.opens, 'A2 全部拒绝后存储打开次数不变');
  assert.equal(fx.host.asks.length, before.asks, 'A2 全部拒绝后未发问');
  assert.equal(fx.chapterCards().length, 0);

  // 拒绝不污染同一接点：随后 minimal 与 A1 仍读回原首章。
  const afterRejects = snapshot04(fx);
  const minimal = await fx.chapter('start');
  assert.equal(minimal.ok, true, JSON.stringify(minimal));
  assert.equal(minimal.text, fx.first);
  assert.equal(minimal.revision, sha(fx.first));
  assert.equal(minimal.nextOrder, 2);
  assertNoBusinessChange04(afterRejects, snapshot04(fx), 'A2 拒绝后 minimal');
  const full = await fx.host.call(FULL04_C, a1Template04(), fx.agent());
  assert.deepEqual(full, minimal, 'A2 拒绝后 A1 仍与 minimal 等效');
  assertNoBusinessChange04(afterRejects, snapshot04(fx), 'A2 拒绝后 A1');
});

test('A04-start-5 新宿主：A2 与缺键/权限/错型/空白全部在打开存储、发问、派发前拒绝；minimal 才打开', async t => {
  const fx = await preparedBook04(t);
  fx.restart();
  const before = snapshot04(fx);
  assert.equal(before.opens, 1, '新宿主尚未打开本进程的存储域');
  assert.equal(before.asks, 0);

  const variants = [
    ...A2_12.map(item => ({ name: `A2:${item.name}`, args: resolveCase(item), tokens: item.tokens })),
    { name: '缺 findings', args: a1Template04({}, ['findings']) },
    { name: '缺 projectDir（10 键）', args: a1Template04({}, ['projectDir']) },
    { name: '未知键 parent', args: a1Template04({ parent: '父版' }), tokens: ['父版'] },
    { name: '未知键 permission', args: a1Template04({ permission: '同意' }), tokens: ['同意'] },
    { name: '错型 findings 对象', args: a1Template04({ findings: {} }) },
    { name: '错型 retain 字符串', args: a1Template04({ retain: 'x' }) },
    { name: '空白 summary', args: a1Template04({ summary: '\t ' }) },
    { name: '空白 projectDir', args: a1Template04({ projectDir: ' ' }) },
    { name: '合法非空 chapterTitle', args: a1Template04({ chapterTitle: '合法标题' }), tokens: ['合法标题'] },
    { name: '合法非空 text', args: a1Template04({ text: '合成正文。' }), tokens: ['合成正文。'] },
  ];
  assert.ok(variants.length > 12);

  const touched = [];
  const rawGet = fx.host.ctx.get.bind(fx.host.ctx);
  fx.host.ctx.get = name => { touched.push(name); return rawGet(name); };
  try {
    for (const item of variants) {
      const outcome = await attempt04(() => fx.host.call(FULL04_C, item.args, fx.agent()));
      assertThrowsToolArgs04(outcome, item.name);
      assertNoEcho(outcome, item.tokens, item.name);
      assert.equal(fx.backend.opens.count, before.opens, `${item.name}: 拒绝不得打开存储`);
      assert.equal(fx.host.asks.length, before.asks, `${item.name}: 拒绝不得发问`);
    }
  } finally {
    fx.host.ctx.get = rawGet;
  }
  assert.deepEqual(touched, [], '所有非法 start 都在访问任何宿主服务前被拒');
  assertNoBusinessChange04(before, snapshot04(fx), '新宿主全部拒绝');

  const started = await fx.chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.text, fx.first);
  assert.equal(fx.backend.opens.count, before.opens + 1, '只有通过校验的 start 才打开存储');
  const after = snapshot04(fx);
  assert.equal(after.asks, before.asks);
  assert.equal(after.progressRows, before.progressRows);
  assert.equal(after.cards, before.cards);
  assert.equal(after.tableSha256, before.tableSha256);
});

test('A04-start-6 同 callId：A1 同参重放成功；A1↔minimal 或改目录按换参 conflict，不写不重问', async t => {
  const fx = await preparedBook04(t);
  const definition = fx.host.registered.get(FULL04_C);
  const exec = callId => ({
    agent: fx.agent(),
    signal: new AbortController().signal,
    callId,
    log: { turn: 1, step: 1 },
  });
  const before = snapshot04(fx);

  const first = await attempt04(() => definition.execute(a1Template04(), exec('a04-replay-1')));
  assert.equal(first.threw, false, JSON.stringify(first));
  assert.equal(first.value.ok, true, JSON.stringify(first.value));
  assert.equal(first.value.nextOrder, 2);

  const replay = await attempt04(() => definition.execute(a1Template04(), exec('a04-replay-1')));
  assert.equal(replay.threw, false);
  assert.deepEqual(replay.value, first.value, '同一 callId 同一 A1 重放应得到相同读回');

  const swapped = await attempt04(() => definition.execute({ action: 'start' }, exec('a04-replay-1')));
  assert.equal(swapped.threw, false);
  assert.equal(swapped.value.ok, false, 'A1→minimal 同 callId 属于换参');
  assert.equal(swapped.value.code, 'trial_progress_conflict');
  assert.deepEqual(Object.keys(swapped.value).sort(), ['code', 'message', 'ok']);

  const minimalFirst = await attempt04(() => definition.execute({ action: 'start' }, exec('a04-replay-2')));
  assert.equal(minimalFirst.threw, false);
  assert.equal(minimalFirst.value.ok, true);
  const swappedBack = await attempt04(() => definition.execute(a1Template04(), exec('a04-replay-2')));
  assert.equal(swappedBack.threw, false);
  assert.equal(swappedBack.value.ok, false, 'minimal→A1 同 callId 属于换参');
  assert.equal(swappedBack.value.code, 'trial_progress_conflict');
  const changedDir = await attempt04(() => definition.execute(a1Template04({ projectDir: '.' }), exec('a04-replay-2')));
  assert.equal(changedDir.threw, false);
  assert.equal(changedDir.value.ok, false, '同 callId 加显式目录也属于换参');
  assert.equal(changedDir.value.code, 'trial_progress_conflict');

  const minimalReplay = await attempt04(() => definition.execute({ action: 'start' }, exec('a04-replay-2')));
  assert.equal(minimalReplay.threw, false);
  assert.equal(minimalReplay.value.ok, true, 'minimal 同参重放仍成功');

  assertNoBusinessChange04(before, snapshot04(fx), '同 ID 重放/换参');
  assert.equal(fx.host.asks.length, before.asks);
});

test('A04-start-7 无书位、子会话、清除后的失效接点：A1 与 minimal 同样拒绝，绝不越过原检查', async t => {
  // a) 无书位：两者都 missing，未因完整模板获得默认进度。
  const empty = await createBook(t);
  assert.equal(empty.backend.rowsOf('writing_trial_progress').size, 0);
  const noBookMinimal = await attempt04(() => empty.chapter('start'));
  assertRejected04(noBookMinimal, '无书位 minimal');
  const noBookA1 = await attempt04(() => empty.host.call(FULL04_C, a1Template04(), empty.agent()));
  assertRejected04(noBookA1, '无书位 A1');
  assert.deepEqual(noBookA1, noBookMinimal, '无书位时 A1 与 minimal 的拒绝应相同');
  assert.equal(noBookMinimal.value.code, 'trial_progress_missing');
  assert.equal(empty.host.asks.length, 0);
  assert.equal(empty.chapterCards().length, 0);

  // b) 子会话：重建宿主（未开域），两者都在打开存储前 declined。
  const fx = await preparedBook04(t);
  fx.restart();
  const beforeSub = snapshot04(fx);
  const subAgent = fx.agent();
  subAgent.session.header.origin = 'subagent';
  const subMinimal = await attempt04(() => fx.chapter('start', {}, subAgent));
  const subA1 = await attempt04(() => fx.host.call(FULL04_C, a1Template04(), subAgent));
  assert.equal(subMinimal.threw, false, JSON.stringify(subMinimal));
  assert.equal(subA1.threw, false, JSON.stringify(subA1));
  assert.equal(subMinimal.value.ok, false);
  assert.equal(subMinimal.value.code, 'trial_progress_declined');
  assert.deepEqual(subA1, subMinimal, '子会话时 A1 与 minimal 的拒绝应相同');
  assertNoBusinessChange04(beforeSub, snapshot04(fx), '子会话 A1/minimal');
  const rootStart = await fx.chapter('start');
  assert.equal(rootStart.ok, true, '根会话仍可正常 start');

  // c) 清除后（已有过 start 状态也不得复活）：两者都 missing。
  const cleared = await preparedBook04(t);
  assert.equal((await cleared.chapter('start')).ok, true);
  cleared.answer(QUESTIONS.forget, ANSWERS.forget);
  const forgotten = await cleared.progress('forget');
  assert.equal(forgotten.ok, true, JSON.stringify(forgotten));
  assert.equal(cleared.backend.rowsOf('writing_trial_progress').size, 0);
  const beforeCleared = snapshot04(cleared);
  const clearedMinimal = await attempt04(() => cleared.chapter('start'));
  const clearedA1 = await attempt04(() => cleared.host.call(FULL04_C, a1Template04(), cleared.agent()));
  assertRejected04(clearedMinimal, '清除后 minimal');
  assertRejected04(clearedA1, '清除后 A1');
  assert.equal(clearedMinimal.value.code, 'trial_progress_missing');
  assert.deepEqual(clearedA1, clearedMinimal, '清除后 A1 与 minimal 的拒绝应相同');
  assertNoBusinessChange04(beforeCleared, snapshot04(cleared), '清除后 A1/minimal');
  assert.equal(cleared.host.asks.length, beforeCleared.asks);
});
