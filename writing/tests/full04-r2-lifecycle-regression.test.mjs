/**
 * 全线 04 R2｜D 线独立回归：生命周期、正例/拒绝、计数分层与 A/B/D 不退化（独立合成场）。
 *
 * 只经普通写作 apply 注册出的真实 writing_entry_scene / writing_opening_trial /
 * writing_trial_progress / writing_trial_chapter；作者答复、演员回包均为离线宿主替身的脚本。
 * 全部人名、地点、原文、台词、正文为自造合成短句，不含真实作品/任务包。
 *
 * 覆盖 R2 要求保住的：
 *  D1 只进本地运行端（runtimeEntered>0，hostStartAttempts=hostStarted=hostStartUnknown=0）：
 *     不得称“有启动尝试/已确认启动为证”、不得称可能已被演员读到、不得出现生产“本地替身”。
 *  D2 三人首拍后第二拍只启动 1 人 / 启动 3 人时改资料失效：首拍 3 + 此前第二拍 1/3 = 累计 4/6；
 *     新 callId 重提必须报历史分列且“本次新增 0”，不能同时说“本次未新增派发”和“本次第二拍新增 1/3”；
 *     失败后 rehearse 的已耗事实也不得后接本次非零；再重提无快照只报未知。
 *  D3 同 callId 同参重放（旧失败回执原样、不读新状态、零新增）、同 callId 换参 conflict；新 callId 重提。
 *  D4 已经收到再作废：三名第二拍替身均已返回（replies=6），落定前改资料 → 整批作废、无候选、
 *     不把已收到当实收/可用、零补发、重放拒。
 *  D5 正例/拒绝：提议误作发言（单条/混批）派发前拒；主动只演一拍（不 retain、可写稿选版）；
 *     正常两拍成功后才过期（本场累计 6 分拍正确）；在途取消（有尝试未确认须标未知、不反推 0）。
 *  D6 在途取消（挂起 startActivation + AbortSignal）：未知不反推 0，不称已启动/已送达/知情/可用/已扣费。
 *  D7 A/B/D 抽验：A1 模板=minimal、仅 verdict 仍拒；B freeze(retain) 失败三键纯数据 + 独立 JSON
 *     副本 deepFreeze 后 render 与原件一致；D 旧入场 quote/plan/history 只投本人。
 *
 * 计数断言不钉 C 的整句：按“词 + 数字窗口”核对；日志见 `.tmp-04-r2-d/`。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeStage } from './support/entry-scene-r2-harness.mjs';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { actorPresetDocument } from './support/fake-native-host.mjs';
import {
  ANSWERS, NORMAL, QUESTIONS, createBook, rememberFirst,
} from './support/continuity-harness.mjs';

const ENTRY = 'writing_entry_scene';
const OPENING = 'writing_opening_trial';
const PROGRESS = 'writing_trial_progress';
const CHAPTER = 'writing_trial_chapter';

const MD_PATH = '资料/独立合成场-r2.md';
const MD_TEXT = [
  '# 独立合成场 R2（离线合成，不是作品）',
  '',
  '秦禾把门闩落下。',
  '顾远说今晚且歇。',
  '柳伯提起柴钱。',
  '秦禾盼着下一季还能摆摊。',
  '',
].join('\n');
const WISH = '秦禾盼着下一季还能摆摊。';
const NAMES3 = ['秦禾', '顾远', '柳伯'];
const FIRST3 = {
  秦禾: { outcome: 'speak', text: '门闩先落下。' },
  顾远: { outcome: 'propose', text: '今晚且歇一歇。', privateNote: '合成私念-顾远还没想好' },
  柳伯: { outcome: 'speak', text: '柴钱还没算。' },
};
const SILENT = { outcome: 'silent', text: '' };
const CH1 = '第一章 独立合成\n\n秦禾把门闩落下，顾远说今晚且歇，柳伯提起柴钱。\n';
const CH2 = '第二章 独立合成\n\n第二天清早，门闩还落着。\n';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/* -------------------------------------------------------------------------- */
/* 通用夹具                                                                    */
/* -------------------------------------------------------------------------- */

async function dStage(t, { markdown = true } = {}) {
  const stage = await makeStage(t);
  if (markdown) {
    await mkdir(join(stage.root, '资料'), { recursive: true });
    await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  }
  return stage;
}

function briefFor(names) {
  return {
    owner: '独立合成作者', cutoff: '入场前·独立合成', at: '独立时点·午后', place: '合成渡口',
    protagonist: names[0], locked: ['合成约束：仅测试短句'], reserved: ['合成保留：不在本场揭开'],
    people: names.map(name => ({
      name,
      life: [{ kind: 'history', basis: 'proposal', text: `${name}的合成入场前经历。` }],
    })),
  };
}

function perActorReplies(first, second = SILENT) {
  const seen = new Map();
  return async packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    return (n === 1 ? first : second)[packet.actor] ?? { outcome: 'silent', text: '' };
  };
}

function refOf(rows, actor) {
  const row = rows.find(item => item.actor === actor);
  assert.ok(row !== undefined, `应有 ${actor} 的公开行：${JSON.stringify(rows)}`);
  assert.equal(row.state, 'candidate', `${actor} 应为候选：${JSON.stringify(row)}`);
  assert.equal(typeof row.ref, 'string');
  return row.ref;
}

function legalArgs3(first) {
  const [a, b, c] = NAMES3;
  const rA = refOf(first.rows, a);
  const rC = refOf(first.rows, c);
  const textA = first.rows.find(row => row.actor === a).text;
  const textC = first.rows.find(row => row.actor === c).text;
  return {
    selected: [rA, rC],
    deliveries: [
      { ref: rA, to: b, channel: 'heard', fragment: textA },
      { ref: rA, to: c, channel: 'heard', fragment: textA },
      { ref: rC, to: a, channel: 'heard', fragment: textC },
      { ref: rC, to: b, channel: 'heard', fragment: textC },
    ],
  };
}

/** 3 人开场（可选 Markdown）→ 作者确认 → 第一拍。 */
async function threeFirstBeat(stage, { markdown = true } = {}) {
  if (markdown) stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', {
    ...briefFor(NAMES3),
    ...(markdown ? { sourcePath: MD_PATH } : {}),
  });
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {});
  assert.equal(first.ok, true, `rehearse 应成功：${JSON.stringify(first).slice(0, 900)}`);
  assert.equal(first.dispatched, 3);
  assert.equal(stage.starts.length, 3);
  return first;
}

async function threeTwoBeats(stage, { markdown = true } = {}) {
  stage.actorReply = perActorReplies(FIRST3);
  const first = await threeFirstBeat(stage, { markdown });
  const args = legalArgs3(first);
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, `第二拍应成功：${JSON.stringify(second).slice(0, 900)}`);
  assert.equal(second.dispatched, 6);
  assert.equal(stage.starts.length, 6);
  return { first, args, second };
}

/** 读/写 source 的包裹：统计 readText 次数（用于“同 callId 重放不读新状态”）。 */
function countReads(stage) {
  const fsSvc = stage.host.services.get('fs');
  const base = fsSvc.readText.bind(fsSvc);
  const probe = { count: 0 };
  fsSvc.readText = async (target, signal) => {
    probe.count += 1;
    return base(target, signal);
  };
  return probe;
}

/* -------------------------------------------------------------------------- */
/* 语义断言（词 + 数字窗口；不钉整句）                                          */
/* -------------------------------------------------------------------------- */

const flat = value => String(value).replace(/\s+/gu, ' ');

function numbersAfter(message, token, span = 130) {
  const text = flat(message);
  const out = [];
  let at = text.indexOf(token);
  while (at >= 0) {
    out.push(...[...text.slice(at + token.length, at + token.length + span).matchAll(/\d+/gu)].map(m => Number(m[0])));
    at = text.indexOf(token, at + token.length);
  }
  return out;
}

function hasNumberAfter(message, token, expected, span = 130) {
  return numbersAfter(message, token, span).includes(expected);
}

/** 这些词只能出现在否定语境（“不得写成…已扣费”），不能作肯定宣称。 */
function hasPositiveClaim(message, term) {
  const text = flat(message);
  let at = text.indexOf(term);
  while (at >= 0) {
    const before = text.slice(Math.max(0, at - 26), at);
    if (!/(不得|不能|不是|并非|没有|未|禁止|不把|不称|不要|而非|绝不|不能把|不能断言|不能认定)/u.test(before)) return true;
    at = text.indexOf(term, at + term.length);
  }
  return false;
}

function assertNoTestDoubleWord(message, label) {
  const text = flat(message);
  assert.equal(text.includes('本地替身'), false, `${label}: 生产文案不得出现“本地替身”：${text}`);
}

/** 历史分列（两拍已发生/重提）：本场累计、第一拍、此前第二拍，本次新增 0。 */
function assertHistoricalSplit(message, expected, label) {
  const text = flat(message);
  assert.ok(text.includes('本场累计'), `${label}: 必须出现“本场累计”：${text}`);
  assert.equal(hasNumberAfter(text, '本场累计', expected.totalRuntime), true,
    `${label}: 本场累计应含进入运行端 ${expected.totalRuntime}：${text}`);
  assert.equal(hasNumberAfter(text, '本场累计', expected.totalStarted), true,
    `${label}: 本场累计应含宿主启动 ${expected.totalStarted}：${text}`);
  assert.ok(text.includes('第一拍'), `${label}: 应分第一拍：${text}`);
  assert.equal(hasNumberAfter(text, '第一拍', expected.firstRuntime), true, `${label}: 第一拍应含 ${expected.firstRuntime}：${text}`);
  assert.equal(hasNumberAfter(text, '第一拍', expected.firstStarted), true, `${label}: 第一拍启动应含 ${expected.firstStarted}：${text}`);
  assert.ok(text.includes('此前第二拍'), `${label}: 应分此前第二拍：${text}`);
  assert.equal(hasNumberAfter(text, '此前第二拍', expected.priorRuntime), true, `${label}: 此前第二拍进入应含 ${expected.priorRuntime}：${text}`);
  assert.equal(hasNumberAfter(text, '此前第二拍', expected.priorStarted), true, `${label}: 此前第二拍启动应含 ${expected.priorStarted}：${text}`);
  assert.ok(text.includes('本次新增') || text.includes('本次第二拍新增'), `${label}: 应分本次新增：${text}`);
  assert.equal(hasNumberAfter(text, '本次新增', 0) || hasNumberAfter(text, '本次第二拍新增', 0), true,
    `${label}: 本次新增应为 0：${text}`);
  // 已发生过的第二拍只能归历史，不能继续叫“本次第二拍新增 N”。
  assert.equal(/本次第二拍新增[：:][^。；]{0,80}?(?:进入本地运行端 [1-9]|宿主演员启动 [1-9])/u.test(text), false,
    `${label}: 本次第二拍新增不得含历史非零值：${text}`);
  assert.equal(/本次第二拍新增[：:][^。；]{0,40}?(?<!0 )\b(?!0\b)[1-9]\d*\s*次/u.test(text), false,
    `${label}: 本次第二拍新增不得为非零：${text}`);
  assert.equal(/第一拍累计[^；。]{0,60}?(?:进入本地运行端 )?(?:6|4)(?!\d)/u.test(text), false,
    `${label}: 不得把 6/4 写成第一拍累计：${text}`);
}

function assertNoLeak(result, tokens, label) {
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  for (const token of tokens) assert.equal(text.includes(token), false, `${label}: 不得回显 ${JSON.stringify(token)}`);
}

/* ========================================================================== */
/* D1 只进本地运行端（preflight gate）：hostStartAttempts=hostStarted=hostStartUnknown=0 */
/* ========================================================================== */

test('R2-D1 只进本地运行端：不得称有启动尝试/已确认启动为证，不得称可能已被演员读到，不出现“本地替身”', async t => {
  const stage = await dStage(t);
  stage.actorReply = perActorReplies(FIRST3);
  const first = await threeFirstBeat(stage);
  const args = legalArgs3(first);

  // 第二拍先走 dispatchBeat 的逐人预检（3 次 preset resolve，尚未进入 runtime），
  // 再走 run() 内的 preflight（3 次）。只挂住 run() 的 3 次：此时 runtimeEntered=3、
  // 还没有任何 hostStartAttempt/started/unknown（在最后启动前复核之前）。
  const presets = stage.host.services.get('agentPresets');
  const baseResolve = presets.resolve.bind(presets);
  let resolves = 0;
  const held = [];
  const allHeld = Promise.withResolvers();
  presets.resolve = async id => {
    resolves += 1;
    if (resolves > NAMES3.length) {
      await new Promise(resolve => {
        held.push(resolve);
        if (held.length === NAMES3.length) allHeld.resolve();
      });
    }
    return baseResolve(id);
  };
  const pending = stage.entry('respond', args);
  const timer = setTimeout(() => allHeld.resolve(), 10_000);
  await allHeld.promise;
  clearTimeout(timer);
  assert.equal(held.length, 3, '三名演员的 run-preflight 均应已进入本地运行端并被挂住');
  assert.equal(stage.starts.length, 3, '尚未调用任何 startActivation（真实宿主启动入口数仍为第一拍 3）');
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.replies.length, 3);

  // 在最后启动前复核之前改资料；释放后 canStart verify 失败 → 只进本地、无宿主启动尝试。
  await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 最后启动前复核之前改资料。\n`, 'utf8');
  for (const release of held) release();
  const outcome = await pending;

  assert.equal(outcome.ok, false, '资料变化后必须整批拒绝');
  assert.equal(outcome.code, 'entry_scene_stale', `应为 stale：${JSON.stringify(outcome).slice(0, 400)}`);
  assert.equal(outcome.dispatched, 3, 'dispatched 只计第一拍已确认宿主启动 3 次');
  assert.equal(stage.starts.length, 3, '第二拍未调用 startActivation（零新增真实启动入口）');
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.replies.length, 3);
  assert.equal(Object.hasOwn(outcome, 'rows'), false, '整批作废：无候选');
  assert.equal(Object.hasOwn(outcome, 'retainable'), false, '无保留');

  const msg = flat(outcome.message);
  // 精确计数：本次第二拍只进入本地 3 次，宿主启动尝试/已确认/未知全 0；第一拍 3；累计 6 进入 / 3 启动。
  assert.equal(hasNumberAfter(msg, '本次第二拍新增', 3), true, `本次第二拍新增应报进入本地 3 次：${msg}`);
  assert.equal(hasNumberAfter(msg, '第一拍', 3), true, `第一拍应报 3：${msg}`);
  assert.equal(hasNumberAfter(msg, '本场累计', 6), true, `本场累计进入应含 6：${msg}`);
  assert.equal(hasNumberAfter(msg, '本场累计', 3), true, `本场累计启动应含 3：${msg}`);
  assert.equal(hasNumberAfter(msg, '本次第二拍新增', 0), true,
    `本次第二拍新增应报已确认宿主启动 0：${msg}`);
  assert.equal(msg.includes('宿主演员启动 0 次（未发送）'), true,
    `应明说宿主演员启动 0 次（未发送）：${msg}`);
  // 只进本地：不得称有启动尝试/已确认启动为证，不得称可能已被演员读到。
  for (const wrong of [
    '有启动尝试或已确认启动为证', '已有确认启动为证', '可能已被演员运行端读到',
    '转送内容可能已被演员运行端读到', '可能已被演员读到', '已有确认启动',
  ]) {
    assert.equal(msg.includes(wrong), false, `只进本地不得说「${wrong}」：${msg}`);
  }
  assert.match(msg, /只有本地运行端进入|还没有任何宿主启动尝试|尚未向宿主发出启动请求/u,
    `只进本地应如实说明无宿主启动：${msg}`);
  assert.match(msg, /宿主启动尝试 0 次|启动尝试 0 次/u, `应明说宿主启动尝试 0 次：${msg}`);
  assert.equal(hasPositiveClaim(msg, '已读到'), false, `不得称任何演员已读到：${msg}`);
  assert.equal(hasPositiveClaim(msg, '已送达'), false, `不得称已送达：${msg}`);
  assert.equal(hasPositiveClaim(msg, '已扣费'), false, `不得称已扣费：${msg}`);
  assertNoTestDoubleWord(msg, '只进本地失败');
  assert.equal(msg.includes('没有转送任何一条'), false, '已进本地运行端，不得套用派发前拒绝的“没有转送任何一条”');

  // render 与 raw 同源（renderFailure 输出 [code] message）。
  const render = stage.renderEntry(args, outcome);
  assert.ok(render.includes('[entry_scene_stale]'), `render 应带安全码：${render}`);
  for (const token of ['只有本地运行端进入', '宿主启动尝试 0 次', '本次第二拍新增']) {
    assert.equal(render.includes(token), true, `render 应含「${token}」：${render}`);
  }
  assert.equal(render.includes('本地替身'), false, 'render 也不得出现“本地替身”');
  assert.equal(render.includes('已有确认启动为证'), false, 'render 不得把只进本地说成有启动证据');

  // 新 callId 重提：state 仍在（失败发生在 next 内），历史分列应为 3 + 3 进入 / 0 启动，本次 0；
  // 不得把“只进本地”写成有启动，零新增。再重提（state 已丢）才报未知，不反推 6。
  const retry = await stage.entry('respond', args);
  assert.equal(retry.ok, false);
  assert.equal(retry.code, 'entry_scene_stale');
  assertHistoricalSplit(flat(retry.message), {
    totalRuntime: 6, totalStarted: 3, firstRuntime: 3, firstStarted: 3, priorRuntime: 3, priorStarted: 0,
  }, '只进本地后的新 callId 重提');
  assert.equal(retry.message.includes('本次第二拍新增'), false, '重提不得把历史的进入 3 当本次');
  for (const wrong of ['有启动尝试或已确认启动为证', '已有确认启动为证', '可能已被演员运行端读到', '本地替身']) {
    assert.equal(retry.message.includes(wrong), false, `重提不得出现「${wrong}」：${retry.message}`);
  }
  assert.equal(stage.starts.length, 3);
  assert.equal(stage.prompts.length, 3);
  const again = await stage.entry('respond', args);
  assert.equal(again.ok, false);
  assert.match(again.message, /本场累计：未知/u, `state 已丢后应报未知：${again.message}`);
  assert.equal(again.message.includes('进入本地运行端 6 次'), false, '无快照不得反推 6');
  assert.equal(stage.starts.length, 3);
});

/* ========================================================================== */
/* D2 只启动 1 人 / 启动 3 人后改资料失效；新 callId 重提历史分列、本次 0      */
/* ========================================================================== */

/**
 * 第二拍只让 1 人真正启动：挂住 run-preflight 的 3 次；释放其中 1 人 → 它进入 canStart 并
 * startActivation；随后改资料、释放其余 2 人 → canStart 复核失败（not-started）。
 */
async function oneStartFailure(stage, args) {
  const presets = stage.host.services.get('agentPresets');
  const baseResolve = presets.resolve.bind(presets);
  let resolves = 0;
  const held = [];
  const allHeld = Promise.withResolvers();
  presets.resolve = async id => {
    resolves += 1;
    if (resolves > NAMES3.length) {
      await new Promise(resolve => {
        held.push(resolve);
        if (held.length === NAMES3.length) allHeld.resolve();
      });
    }
    return baseResolve(id);
  };
  const sub = stage.host.services.get('subagents');
  const baseStart = sub.startActivation.bind(sub);
  const startSeen = Promise.withResolvers();
  let starts = 0;
  sub.startActivation = async spec => {
    starts += 1;
    startSeen.resolve();
    return baseStart(spec);
  };
  const pending = stage.entry('respond', args);
  const timer = setTimeout(() => allHeld.resolve(), 10_000);
  await allHeld.promise;
  clearTimeout(timer);
  assert.equal(held.length, 3, '三名演员 run-preflight 均被挂住');
  held.shift()();
  await startSeen.promise;
  assert.equal(starts, 1, '只应释放 1 人走到 startActivation');
  assert.equal(stage.starts.length, 4, '真实宿主启动入口：首拍 3 + 第二拍 1');
  assert.equal(stage.prompts.length, 4);
  await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 只启动一人后改资料。\n`, 'utf8');
  while (held.length > 0) held.shift()();
  const outcome = await pending;
  return outcome;
}

test('R2-D2 只启动 1 人后失效 + 新 callId 重提：历史 3+1=4 分列，本次新增 0；rehearse 已耗事实不接本次非零', async t => {
  // A：只启动 1 人 → 失败 → 新 callId 重提（历史分列）→ 再重提（未知）。
  {
    const stage = await dStage(t);
    stage.actorReply = perActorReplies(FIRST3);
    const first = await threeFirstBeat(stage);
    const args = legalArgs3(first);
    const outcome = await oneStartFailure(stage, args);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'entry_scene_stale');
    assert.equal(outcome.dispatched, 4, 'dispatched = 首拍 3 + 第二拍已确认 1');
    assert.equal(stage.starts.length, 4);
    assert.equal(stage.prompts.length, 4);
    assert.equal(stage.replies.length, 4, '已启动的那名替身已回包（silent），但整批仍作废');
    assert.equal(Object.hasOwn(outcome, 'rows'), false, '不得返回那 1 人的候选');
    assert.equal(Object.hasOwn(outcome, 'retainable'), false, '不得保留');
    const firstMsg = flat(outcome.message);
    assert.match(firstMsg, /本次第二拍新增：进入本地运行端 3 次；宿主演员启动 1 次/u, `首失败应报本次真实增量 3 进入/1 启动：${firstMsg}`);
    assert.match(firstMsg, /本场累计：进入本地运行端 6 次；宿主演员启动 4 次/u, `首失败累计应为 6/4：${firstMsg}`);
    assert.equal(firstMsg.includes('没有转送任何一条'), false, '已有 1 人启动，不得说没有转送');
    assertNoTestDoubleWord(firstMsg, '只启动 1 人失败');
    assert.equal(hasPositiveClaim(firstMsg, '已送达'), false);
    assert.equal(hasPositiveClaim(firstMsg, '已扣费'), false);

    // 新 callId 重提（未改请求）：新增启动 0；历史 3+1=4 分列；本次新增 0；不得同时说“本次未新增派发”+“本次第二拍新增 1”。
    const retry = await stage.entry('respond', args);
    assert.equal(retry.ok, false, '新 callId 重提必须拒绝');
    assert.equal(retry.code, 'entry_scene_stale');
    assert.equal(Object.hasOwn(retry, 'dispatched'), false, '重提无活 beat，不回写累计 dispatched');
    const retryMsg = flat(retry.message);
    assert.ok(retryMsg.includes('本次未新增派发'), `重提应明说本次未新增派发：${retryMsg}`);
    assertHistoricalSplit(retryMsg, {
      totalRuntime: 6, totalStarted: 4, firstRuntime: 3, firstStarted: 3, priorRuntime: 3, priorStarted: 1,
    }, '新 callId 重提（1 启动）');
    assert.equal(retryMsg.includes('本次第二拍新增'), false, `重提不得沿用“本次第二拍新增”把历史算进本次：${retryMsg}`);
    assert.equal(stage.starts.length, 4, '重提零新增启动');
    assert.equal(stage.prompts.length, 4);
    assert.equal(stage.replies.length, 4);
    const retryRender = stage.renderEntry(args, retry);
    assert.ok(retryRender.includes('本场累计'), `重提 render 应保留历史：${retryRender}`);
    assert.ok(retryRender.includes('本次新增 0 次'), `重提 render 应说明本次新增 0：${retryRender}`);
    assert.equal(retryRender.includes('本次第二拍新增'), false, '重提 render 不得把历史叫本次');

    // 重提后再重提：state 已丢，只报未知，不得假报 4/6，零新增。
    const again = await stage.entry('respond', args);
    assert.equal(again.ok, false);
    assert.match(again.message, /本场累计：未知/u, `再重提应报未知：${again.message}`);
    assert.equal(/本次第二拍新增[：:][^。；]{0,60}?(?:进入本地运行端 [1-9]|宿主演员启动 [1-9])/u.test(again.message), false,
      `无快照再重提不得把历史当本次非零：${again.message}`);
    assert.equal(hasNumberAfter(again.message, '本场累计', 4), false, '无快照不得反推 4');
    assert.equal(hasNumberAfter(again.message, '本场累计', 6), false, '无快照不得反推 6');
    assert.equal(stage.starts.length, 4);
    assert.equal(stage.prompts.length, 4);
    assert.equal(stage.bookRows(), 0);
  }

  // B：失败后立刻 rehearse（state 仍在、stateLive 因资料变化失败）：历史分列、本次 0；不得接本次非零。
  {
    const stage = await dStage(t);
    stage.actorReply = perActorReplies(FIRST3);
    const first = await threeFirstBeat(stage);
    const args = legalArgs3(first);
    const outcome = await oneStartFailure(stage, args);
    assert.equal(outcome.ok, false);
    const rehearse = await stage.entry('rehearse', {});
    assert.equal(rehearse.ok, false, '失败后 rehearse 必须拒绝');
    assert.equal(rehearse.code, 'entry_scene_stale');
    const rehearseMsg = flat(rehearse.message);
    assertHistoricalSplit(rehearseMsg, {
      totalRuntime: 6, totalStarted: 4, firstRuntime: 3, firstStarted: 3, priorRuntime: 3, priorStarted: 1,
    }, '失败后 rehearse 的已耗事实');
    assert.equal(rehearseMsg.includes('本次第二拍新增'), false, `失败后 rehearse 不得把上轮叫本次：${rehearseMsg}`);
    assert.equal(rehearseMsg.includes('本次未新增派发') || rehearseMsg.includes('本次新增 0 次'), true,
      `rehearse 应说明本次 0：${rehearseMsg}`);
    assert.equal(stage.starts.length, 4, 'rehearse 零新增');
    assert.equal(stage.prompts.length, 4);
  }

  // C：三名都启动（3）后改资料失效 → 新 callId 重提应报历史 3+3=6（不是 4），本次 0。
  {
    const stage = await dStage(t);
    const seen = new Map();
    const allEntered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let secondEntered = 0;
    stage.actorReply = async packet => {
      const n = (seen.get(packet.actor) ?? 0) + 1;
      seen.set(packet.actor, n);
      if (n === 1) return FIRST3[packet.actor] ?? SILENT;
      secondEntered += 1;
      if (secondEntered === NAMES3.length) allEntered.resolve();
      await release.promise;
      return SILENT;
    };
    const first = await threeFirstBeat(stage);
    const args = legalArgs3(first);
    const pending = stage.entry('respond', args);
    const timer = setTimeout(() => allEntered.resolve(), 10_000);
    await allEntered.promise;
    clearTimeout(timer);
    assert.equal(stage.starts.length, 6, '三名第二拍演员均已启动');
    assert.equal(stage.replies.length, 3, '第二拍回包尚在途');
    await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 三人启动后改资料。\n`, 'utf8');
    release.resolve();
    const outcome = await pending;
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'entry_scene_stale');
    assert.equal(outcome.dispatched, 6);
    assert.equal(stage.starts.length, 6);
    assert.equal(stage.replies.length, 6, '三名回包到达，仍整批作废');
    assert.equal(Object.hasOwn(outcome, 'rows'), false);
    assert.match(flat(outcome.message), /本次第二拍新增：进入本地运行端 3 次；宿主演员启动 3 次/u);

    const retry = await stage.entry('respond', args);
    assert.equal(retry.ok, false);
    assert.equal(retry.code, 'entry_scene_stale');
    assertHistoricalSplit(flat(retry.message), {
      totalRuntime: 6, totalStarted: 6, firstRuntime: 3, firstStarted: 3, priorRuntime: 3, priorStarted: 3,
    }, '新 callId 重提（3 启动）');
    assert.equal(retry.message.includes('本次第二拍新增'), false, '3 启动重提也不得把历史叫本次');
    assert.equal(stage.starts.length, 6, '重提零新增');
  }
});

/* ========================================================================== */
/* D3 同 callId 重放 / 换参 / 不读新状态                                       */
/* ========================================================================== */

test('R2-D3 同 callId 同参重放旧回执原样且不读新状态；同 callId 换参 conflict；新 callId 才重提', async t => {
  const stage = await dStage(t);
  stage.actorReply = perActorReplies(FIRST3);
  const first = await threeFirstBeat(stage);
  const args = legalArgs3(first);

  // 用显式 callId 发起会失败的“只启动 1 人”第二拍。
  const presets = stage.host.services.get('agentPresets');
  const baseResolve = presets.resolve.bind(presets);
  let resolves = 0;
  const held = [];
  const allHeld = Promise.withResolvers();
  presets.resolve = async id => {
    resolves += 1;
    if (resolves > NAMES3.length) {
      await new Promise(resolve => {
        held.push(resolve);
        if (held.length === NAMES3.length) allHeld.resolve();
      });
    }
    return baseResolve(id);
  };
  const sub = stage.host.services.get('subagents');
  const baseStart = sub.startActivation.bind(sub);
  const startSeen = Promise.withResolvers();
  sub.startActivation = async spec => { startSeen.resolve(); return baseStart(spec); };
  const pending = stage.raw(ENTRY, { action: 'respond', ...args }, { callId: 'r2-d3-first' });
  const timer = setTimeout(() => allHeld.resolve(), 10_000);
  await allHeld.promise;
  clearTimeout(timer);
  held.shift()();
  await startSeen.promise;
  await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 同 callId 重放场景改资料。\n`, 'utf8');
  while (held.length > 0) held.shift()();
  const failed = await pending;
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'entry_scene_stale');
  assert.equal(failed.dispatched, 4);
  assert.equal(stage.starts.length, 4);

  // 同 callId、同参重放：返回旧失败回执原样，不读新状态（零 readText），零新增。
  const reads = countReads(stage);
  const asksBefore = stage.host.asks.length;
  const replay = await stage.raw(ENTRY, { action: 'respond', ...args }, { callId: 'r2-d3-first' });
  assert.deepEqual(replay, failed, '同 callId 同参重放应逐字段返回旧失败回执');
  assert.equal(reads.count, 0, '同 callId 重放不应读取当前资料/新状态（零 readText）');
  assert.equal(stage.host.asks.length, asksBefore, '重放不新增作者问答');
  assert.equal(stage.starts.length, 4, '重放零新增启动');
  assert.equal(stage.prompts.length, 4);

  // 同 callId、换参：conflict，不得借旧调用号重开或读新状态。
  const beforeReads = reads.count;
  const changedArgs = {
    ...args,
    deliveries: [...args.deliveries, { ref: refOf(first.rows, '秦禾'), to: '顾远', channel: 'heard', fragment: '门闩先落下。' }],
  };
  const conflict = await stage.raw(ENTRY, { action: 'respond', ...changedArgs }, { callId: 'r2-d3-first' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'entry_scene_conflict', `同 callId 换参应为 conflict：${JSON.stringify(conflict)}`);
  assert.equal(conflict.message.includes('同一调用号'), true, conflict.message);
  assert.equal(reads.count, beforeReads, '换参 conflict 也不读新状态');
  assert.equal(Object.hasOwn(conflict, 'dispatched'), false, '换参 conflict 不带累计 dispatched');
  assert.equal(stage.starts.length, 4);

  // 新 callId 才进入“重提”：历史分列 + 本次 0（不读旧回执替代）。
  const fresh = await stage.raw(ENTRY, { action: 'respond', ...args }, { callId: 'r2-d3-second' });
  assert.equal(fresh.ok, false);
  assert.equal(fresh.code, 'entry_scene_stale');
  assert.notDeepEqual(fresh, failed, '新 callId 重提应给出新的回执（历史分列），不是旧失败回执');
  assertHistoricalSplit(flat(fresh.message), {
    totalRuntime: 6, totalStarted: 4, firstRuntime: 3, firstStarted: 3, priorRuntime: 3, priorStarted: 1,
  }, '新 callId 重提');
  assert.equal(fresh.message.includes('本次第二拍新增'), false);
  assert.ok(reads.count > beforeReads, '新 callId 重提会重新核当前状态（有读源）');
  assert.equal(stage.starts.length, 4, '新 callId 重提零新增');

  // 再次新 callId：state 已丢 → 未知、零新增。
  const again = await stage.raw(ENTRY, { action: 'respond', ...args }, { callId: 'r2-d3-third' });
  assert.equal(again.ok, false);
  assert.match(again.message, /本场累计：未知/u, again.message);
  assert.equal(stage.starts.length, 4);
});

/* ========================================================================== */
/* D4 已经收到再作废                                                          */
/* ========================================================================== */

test('R2-D4 已经收到再作废：三人第二拍回包均已返回后改资料 → 整批作废、无候选、不冒充实收，零补发', async t => {
  const stage = await dStage(t);
  const seen = new Map();
  let secondCalls = 0;
  stage.actorReply = async packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    if (n === 1) return FIRST3[packet.actor] ?? SILENT;
    secondCalls += 1;
    if (secondCalls === NAMES3.length) {
      // 最后一名第二拍演员交回之前改资料：三人回包都已产生，但落定前复核会发现资料已变。
      await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 三名演员都收到并回包后、落定前改资料。\n`, 'utf8');
    }
    return SILENT;
  };
  const first = await threeFirstBeat(stage);
  const args = legalArgs3(first);
  const outcome = await stage.entry('respond', args);
  assert.equal(outcome.ok, false, '三人均已回包但资料已变：整批作废');
  assert.equal(outcome.code, 'entry_scene_stale');
  assert.equal(outcome.dispatched, 6, '三名第二拍均确认启动：dispatched 6');
  assert.equal(stage.starts.length, 6);
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6, '三名本地替身都已回包（已收到）');
  assert.equal(Object.hasOwn(outcome, 'rows'), false, '已收到的结果不得当候选/实收返回');
  assert.equal(Object.hasOwn(outcome, 'retainable'), false, '不得保留');
  const msg = flat(outcome.message);
  assert.match(msg, /第二拍执行期间（在途或送达后复核）资料、书位或工作区已变化/u, `应说明在途/送达后复核失效：${msg}`);
  assert.match(msg, /已有确认启动为证/u, '已确认启动 3 人均已启动：可称有确认启动为证');
  assert.match(msg, /不得把已启动写成必然送达、角色知情、结果可用或已扣费/u, msg);
  assert.equal(msg.includes('没有转送任何一条'), false, '不得说没有转送');
  assert.equal(hasPositiveClaim(msg, '已实收'), false);
  assert.equal(hasPositiveClaim(msg, '已送达'), false);
  assertNoTestDoubleWord(msg, '已经收到再作废');
  assert.match(msg, /本次第二拍新增：进入本地运行端 3 次；宿主演员启动 3 次/u);
  assert.match(msg, /本场累计：进入本地运行端 6 次；宿主演员启动 6 次/u);

  // 重放/重开：拒、零补发、不重抽；实收不落书位。
  const replay = await stage.entry('respond', args);
  assert.equal(replay.ok, false);
  assert.equal(stage.starts.length, 6, '重放零新增');
  assert.equal(stage.replies.length, 6);
  const rehearse = await stage.entry('rehearse', {});
  assert.equal(rehearse.ok, false);
  assert.equal(stage.starts.length, 6, 'rehearse 零新增');
  assert.equal(stage.bookRows(), 0);
});

/* ========================================================================== */
/* D5 正例/拒绝：提议误作发言、主动只演一拍、正常两拍后才过期                  */
/* ========================================================================== */

test('R2-D5 提议误作发言派发前拒；主动只演一拍可写稿但不产 retain；正常两拍成功后才过期报累计6', async t => {
  // (a) propose 单条 & 混批当 heard：派发前拒，未进入运行端，不得套用在途措辞。
  for (const mixed of [false, true]) {
    const stage = await dStage(t);
    stage.actorReply = perActorReplies(FIRST3);
    const first = await threeFirstBeat(stage);
    const rA = refOf(first.rows, '秦禾');
    const rB = refOf(first.rows, '顾远');
    const rC = refOf(first.rows, '柳伯');
    const args = mixed
      ? {
        selected: [rA, rB, rC],
        deliveries: [
          { ref: rA, to: '顾远', channel: 'heard', fragment: FIRST3.秦禾.text },
          { ref: rA, to: '柳伯', channel: 'heard', fragment: FIRST3.秦禾.text },
          { ref: rC, to: '秦禾', channel: 'heard', fragment: FIRST3.柳伯.text },
          { ref: rC, to: '顾远', channel: 'heard', fragment: FIRST3.柳伯.text },
          { ref: rB, to: '秦禾', channel: 'heard', fragment: FIRST3.顾远.text },
          { ref: rB, to: '柳伯', channel: 'heard', fragment: FIRST3.顾远.text },
        ],
      }
      : {
        selected: [rB],
        deliveries: [
          { ref: rB, to: '秦禾', channel: 'heard', fragment: FIRST3.顾远.text },
          { ref: rB, to: '柳伯', channel: 'heard', fragment: FIRST3.顾远.text },
        ],
      };
    const result = await stage.entry('respond', args);
    assert.equal(result.ok, false, `${mixed ? '混批' : '单条'} propose 当 heard 必须拒绝`);
    assert.equal(result.code, 'entry_scene_invalid');
    assert.equal(result.dispatched, 3);
    const msg = flat(result.message);
    assert.match(msg, /整批未发送|没有转送任何一条|未发送第二拍请求/u, `派发前拒应说明未发送：${msg}`);
    assert.equal(msg.includes('本次第二拍新增 0 次'), true, `本次第二拍新增应为 0：${msg}`);
    assert.equal(msg.includes('进入本地运行端 0 次'), true, `应说明未进入本地运行端：${msg}`);
    for (const wrong of ['第二拍已进入本地运行端', '进入本地运行端 1 次', '有启动尝试', '已有确认启动为证']) {
      assert.equal(msg.includes(wrong), false, `派发前拒不得说「${wrong}」：${msg}`);
    }
    assertNoTestDoubleWord(msg, `${mixed ? '混批' : '单条'} propose 误送`);
    assertNoLeak(result, [FIRST3.秦禾.text, FIRST3.顾远.text, FIRST3.柳伯.text, FIRST3.顾远.privateNote], `${mixed ? '混批' : '单条'}拒绝`);
    assert.equal(stage.starts.length, 3, '派发前拒零新增启动');
    assert.equal(stage.prompts.length, 3);
    assert.equal(stage.replies.length, 3);
    assert.equal(stage.bookRows(), 0);
    const retry = await stage.entry('respond', args);
    assert.equal(retry.ok, false, '被拒后重提必须拒绝');
    assert.equal(stage.starts.length, 3, '重提零新增');
    const reh = await stage.entry('rehearse', {});
    assert.equal(reh.ok, false);
    assert.equal(stage.starts.length, 3);
  }

  // (b) 主动只演一拍：首拍后不 respond；作者自己写第二章（不 retain）→ freeze/read/review/preview/choose 正常；
  //     拿首拍 ref 去 retain 被拒（没有第二拍来源）；之后再 respond 是 stale：第一拍 3、此前第二拍未尝试。
  {
    const stage = await dStage(t, { markdown: false });
    const prepared = await stage.opening('prepare', { chapterTitle: '第一章 独立合成', text: CH1 });
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const ref1 = { draftId: prepared.draftId, revision: prepared.revision };
    assert.equal((await stage.opening('review', { ...ref1, verdict: 'pass', summary: '读完这一版。', findings: [] })).ok, true);
    assert.equal((await stage.opening('preview', ref1)).ok, true);
    stage.queue('trial-progress-consent', '记住这本书');
    assert.equal((await stage.progress('remember', {})).ok, true);

    stage.actorReply = perActorReplies(FIRST3);
    stage.queueConfirm('entry-scene-brief');
    assert.equal((await stage.entry('propose', briefFor(NAMES3))).ok, true);
    stage.queueConfirm('entry-scene-actors');
    const first = await stage.entry('rehearse', {});
    assert.equal(first.ok, true, JSON.stringify(first).slice(0, 700));
    assert.equal(first.dispatched, 3);
    assert.equal(stage.starts.length, 3, '只演一拍：只启动第一拍 3 次');
    assert.equal(first.retainable.length, 0, '第一拍不产 retainable');

    const started = await stage.chapter('start', {});
    assert.equal(started.ok, true, JSON.stringify(started));
    // 只用第一拍候选去 retain：没有第二拍来源，必须拒（主动只演一拍不能保留）。
    const p1Ref = refOf(first.rows, '秦禾');
    const retainOnlyFirst = await stage.chapter('freeze', {
      chapterTitle: '第二章 独立合成', text: `${CH2}\n秦禾把门闩落下。\n`, retain: [p1Ref],
    });
    assert.equal(retainOnlyFirst.ok, false, '只演一拍、未 respond：不得拿首拍 ref retain');
    assert.match(flat(retainOnlyFirst.message), /无权或无来源|不能保留|未选|尚无|尚未|没有.*可保留|未保留/u,
      `应说明无第二拍来源：${retainOnlyFirst.message}`);

    // 不用 retain 的普通稿照常走完。
    const frozen = await stage.chapter('freeze', { chapterTitle: '第二章 独立合成', text: CH2 });
    assert.equal(frozen.ok, true, JSON.stringify(frozen));
    assert.equal(frozen.revision, sha(CH2));
    const key = { draftId: frozen.draftId };
    assert.equal((await stage.chapter('read', key)).text, CH2);
    assert.equal((await stage.chapter('review', { ...key, verdict: 'pass', summary: '读完。', findings: [] })).ok, true);
    assert.equal((await stage.chapter('preview', key)).ok, true);
    stage.queue('trial-chapter-pick', (question, labels) => {
      const hit = labels.find(label => label.includes('第二章 独立合成') && label !== '取消');
      assert.ok(hit !== undefined, `应能选第二章：${JSON.stringify(labels)}`);
      return hit;
    });
    const chosen = await stage.chapter('choose', {});
    assert.equal(chosen.ok, true, JSON.stringify(chosen));
    assert.equal(chosen.order, 2);
    assert.equal(stage.starts.length, 3, '写稿选版全程不新增演员启动');
    assert.equal((await stage.progress('resume', {})).text, CH2, '作者主动只演一拍后，所选新章成立');

    // 选版后旧入场状态已失效：respond 只报第一拍 3、此前第二拍未尝试，不得报 6。
    const late = await stage.entry('respond', legalArgs3(first));
    assert.equal(late.ok, false);
    assert.equal(late.code, 'entry_scene_stale');
    const lateMsg = flat(late.message);
    assert.match(lateMsg, /第一拍/u);
    assert.equal(hasNumberAfter(lateMsg, '第一拍', 3), true, `应报第一拍 3：${lateMsg}`);
    assert.equal(lateMsg.includes('此前第二拍：未尝试') || /此前第二拍[^。；]{0,20}未尝试/u.test(lateMsg), true,
      `未尝试第二拍须明说：${lateMsg}`);
    assert.equal(hasNumberAfter(lateMsg, '本场累计', 6), false, '不得报 6');
    assert.equal(stage.starts.length, 3, '旧状态失效后仍零新增');
  }

  // (c) 正常两拍成功后才过期：3+3 后改资料 → stale 报本场累计 6（第一拍 3 / 此前第二拍 3 / 本次新增 0）。
  {
    const stage = await dStage(t);
    const { args } = await threeTwoBeats(stage);
    assert.equal(stage.starts.length, 6);
    assert.equal(stage.replies.length, 6);
    await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 两拍成功后才过期。\n`, 'utf8');
    const stale = await stage.entry('respond', args);
    assert.equal(stale.ok, false);
    assert.equal(stale.code, 'entry_scene_stale');
    assert.equal(stale.dispatched, 6, 'dispatched = 两拍累计已确认宿主启动 6');
    assert.equal(Object.hasOwn(stale, 'rows'), false);
    assertHistoricalSplit(flat(stale.message), {
      totalRuntime: 6, totalStarted: 6, firstRuntime: 3, firstStarted: 3, priorRuntime: 3, priorStarted: 3,
    }, '正常两拍后过期');
    assert.equal(stale.message.includes('本次第二拍新增'), false, '成功后过期不得把第二拍历史叫本次');
    assert.equal(stale.message.includes('没有转送任何一条'), false, '不得说没有转送');
    assert.equal(stage.starts.length, 6);
    assert.equal(stage.replies.length, 6);
    const again = await stage.entry('respond', args);
    assert.equal(again.ok, false);
    assert.match(again.message, /本场累计：未知/u, `state 已丢后应报未知：${again.message}`);
    assert.equal(stage.starts.length, 6);
  }
});

/* ========================================================================== */
/* D6 在途取消：有尝试未确认须标未知、不反推 0、不称已启动/送达/知情/可用/已扣费  */
/* ========================================================================== */

test('R2-D6 在途取消：3 次启动尝试未确认须标未知，不反推 0；不称已启动/送达/知情/可用/已扣费；零新增', async t => {
  const stage = await dStage(t);
  stage.actorReply = perActorReplies(FIRST3);
  const first = await threeFirstBeat(stage);
  const args = legalArgs3(first);

  const sub = stage.host.services.get('subagents');
  const entered = [];
  const allEntered = Promise.withResolvers();
  sub.startActivation = async spec => {
    const label = spec.label ?? '';
    const actor = label.startsWith('人物演员·') ? label.slice('人物演员·'.length) : '';
    entered.push(actor);
    if (entered.length === NAMES3.length) allEntered.resolve();
    return await new Promise(() => {});
  };
  const controller = new AbortController();
  const pending = stage.raw(ENTRY, { action: 'respond', ...args }, { signal: controller.signal, callId: 'r2-d6-cancel' });
  const timer = setTimeout(() => allEntered.resolve(), 10_000);
  await allEntered.promise;
  clearTimeout(timer);
  assert.deepEqual(entered.slice().sort(), NAMES3.slice().sort(), '三名第二拍均已进入本地运行端');
  assert.equal(stage.starts.length, 3, '宿主启动均未确认（activation 挂起）：starts 仍 3');
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, 'entry_scene_declined', `在途取消应为 declined：${JSON.stringify(outcome).slice(0, 400)}`);
  assert.equal(outcome.dispatched, 3, 'dispatched 只计首拍已确认启动 3');
  assert.equal(stage.starts.length, 3);
  assert.equal(stage.replies.length, 3);

  const msg = flat(outcome.message);
  assert.match(msg, /本次第二拍新增：进入本地运行端 3 次；宿主演员启动已确认 0 次，另有 3 次无法确认/u,
    `取消应如实报 3 次进入、0 确认、3 无法确认：${msg}`);
  assert.match(msg, /本场累计：进入本地运行端 6 次；宿主演员启动已确认 3 次，另有 3 次无法确认/u,
    `本场累计应保留未知项：${msg}`);
  assert.match(msg, /无法确认/u);
  assert.match(msg, /尚无已确认启动/u, `应说明尚无已确认启动：${msg}`);
  assert.match(msg, /不能把无法确认反推为未尝试或 0 次|不能把无法确认反推为未尝试/u,
    `应明确未知不反推 0：${msg}`);
  assert.match(msg, /不能断言未发送/u, `有尝试未确认不得断言未发送：${msg}`);
  assert.match(msg, /不得把已启动写成必然送达、角色知情、结果可用或已扣费|不得写成必然送达、角色知情、结果可用或已扣费/u, msg);
  assert.equal(msg.includes('没有转送任何一条'), false, '不得说没有转送');
  assert.equal(msg.includes('未发送第二拍请求'), false, '已进入运行端，不得说未发送第二拍请求');
  for (const claim of ['已送达', '已经送达', '已实收', '已经实收', '已扣费', '已经扣费', '已确认知情']) {
    assert.equal(hasPositiveClaim(msg, claim), false, `不得肯定称「${claim}」：${msg}`);
  }
  assert.equal(hasPositiveClaim(msg, '已启动'), false, '未确认启动不得肯定称已启动');
  assertNoTestDoubleWord(msg, '在途取消');
  const render = stage.renderEntry(args, outcome);
  assert.ok(render.includes('另有 3 次无法确认'), `render 应含未知计数：${render}`);
  assert.equal(render.includes('本地替身'), false);

  // 重放/重开：拒、不得再尝试挂起的启动（新增 0）。
  const replay = await stage.entry('respond', args);
  assert.equal(replay.ok, false);
  assert.equal(entered.length, 3, '重放不得新增启动尝试');
  const reh = await stage.entry('rehearse', {});
  assert.equal(reh.ok, false);
  assert.equal(entered.length, 3, 'rehearse 不得新增启动尝试');
  assert.equal(stage.starts.length, 3);
});

/* ========================================================================== */
/* D7 A/B/D 抽验                                                              */
/* ========================================================================== */

const B_A = '白芷';
const B_B = '石生';
const B_L0 = '灯下再对一遍账。';
const B_L1 = '明早我送去。';
const B_FIRST = '首章原文。\n\n码头起了雾。\n';
const B_TEXT_MISSING = '白芷和石生说好，账改日再对，货明天再送。';
const B_TEXT_MULTI = '白芷说：“灯下再对一遍账。”石生反问：“灯下再对一遍账。”跟着才说：“明早我送去。”';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

function assertLosslessPlain(result, label) {
  for (const key of Reflect.ownKeys(result)) {
    assert.equal(typeof key, 'string', `${label}: 不得有 Symbol 自有键（${String(key)}）`);
    const desc = Object.getOwnPropertyDescriptor(result, key);
    assert.ok(desc !== undefined);
    assert.equal(desc.enumerable, true, `${label}: ${String(key)} 必须可枚举`);
    assert.equal(Object.hasOwn(desc, 'value'), true, `${label}: ${String(key)} 必须是数据属性`);
    assert.equal(desc.get, undefined);
    assert.equal(desc.set, undefined);
  }
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label}: 普通对象原型`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}: JSON 往返须 deepStrictEqual`);
  assert.equal(Object.hasOwn(result, 'toJSON'), false);
}

async function installBookActors(fx) {
  const seen = new Map();
  const calls = [];
  const sub = {
    getProvider: name => name === 'spawn' ? {
      name, inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      const packet = JSON.parse(prompt.slice(prompt.indexOf('{')));
      const beat = (seen.get(packet.actor) ?? 0) + 1;
      seen.set(packet.actor, beat);
      calls.push({ actor: packet.actor, beat, prompt });
      markActorObserved(spec.childId, ['structured_output']);
      const structured = beat === 1
        ? (packet.actor === B_A ? { outcome: 'speak', text: B_L0 } : { outcome: 'speak', text: B_L1 })
        : { outcome: 'silent', text: '' };
      return {
        childId: spec.childId, name: 'actor-child', messageId: `M${calls.length}`,
        result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {},
      };
    },
  };
  fx.host.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  fx.host.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  fx.host.services.set('subagents', sub);
  return calls;
}

async function setupBEntry(t) {
  const fx = await createBook(t, { config: { ...NORMAL, entryScene: true } });
  const agent = fx.agent('s1', fx.root);
  agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  agent.options = { provider: 'test', model: 'stub' };
  const call = (name, action, args = {}) => fx.call(name, { action, ...args }, agent);
  const prepared = await call(OPENING, 'prepare', { chapterTitle: '首章', text: B_FIRST });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  assert.equal((await call(OPENING, 'review', { ...ref, verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] })).ok, true);
  assert.equal((await call(OPENING, 'preview', ref)).ok, true);
  fx.answer(QUESTIONS.consent, ANSWERS.remember);
  assert.equal((await call(PROGRESS, 'remember')).ok, true);
  assert.equal((await call(CHAPTER, 'start')).ok, true);
  const calls = await installBookActors(fx);
  fx.answer('entry-scene-brief', '使用本场开场提案');
  assert.equal((await call(ENTRY, 'propose', {
    owner: '独立合成作者', cutoff: '入场前·独立合成', at: '独立时点·午后', place: '合成渡口',
    protagonist: B_A, locked: ['合成约束'], reserved: ['合成保留'],
    people: [
      { name: B_A, life: [{ kind: 'doing', text: '白芷正在灯下理账。', basis: 'proposal' }] },
      { name: B_B, life: [{ kind: 'doing', text: '石生正在收拾货担。', basis: 'proposal' }] },
    ],
  })).ok, true);
  fx.answer('entry-scene-actors', '允许本场试演');
  const first = await call(ENTRY, 'rehearse');
  assert.equal(first.ok, true, JSON.stringify(first).slice(0, 700));
  const rA = refOf(first.rows, B_A);
  const rB = refOf(first.rows, B_B);
  const second = await call(ENTRY, 'respond', {
    selected: [rA, rB],
    deliveries: [
      { ref: rA, to: B_B, channel: 'heard', fragment: B_L0, recognized: true },
      { ref: rB, to: B_A, channel: 'heard', fragment: B_L1, recognized: true },
    ],
  });
  assert.equal(second.ok, true, JSON.stringify(second).slice(0, 700));
  assert.equal(calls.length, 4);
  return { fx, call, rA, rB };
}

test('R2-D7 A/B/D 抽验：A1=minimal、B 失败回执无损且分离副本深冻结 render 一致、D 旧入场分桶不退化', async t => {
  // A：minimal start 与 A1 完整空模板等效；仅 verdict 的 start 仍被拒。
  {
    const fx = await createBook(t);
    const BOOK = '第001章 独立合成\n\n秦禾把门闩落下。\n';
    await rememberFirst(fx, { chapterTitle: '第001章 独立合成', text: BOOK });
    const minimal = await fx.chapter('start');
    assert.equal(minimal.ok, true, JSON.stringify(minimal));
    assert.equal(minimal.text, BOOK);
    assert.equal(minimal.order, 1);
    assert.equal(minimal.nextOrder, 2);
    assert.equal(minimal.revision, sha(BOOK));
    const a1 = {
      action: 'start', chapterTitle: '', deliveries: [], draftId: '', findings: [],
      projectDir: '', retain: [], selected: [], summary: '', text: '', verdict: 'pass',
    };
    const full = await fx.host.call(CHAPTER, a1, fx.agent());
    assert.deepEqual(full, minimal, 'A1 完整空模板应与 minimal 逐项等效');
    let threw = false;
    try { await fx.host.call(CHAPTER, { action: 'start', verdict: 'pass' }, fx.agent()); } catch { threw = true; }
    assert.equal(threw, true, '仅 verdict 的 start 仍须被拒（A2）');
    assert.equal((await fx.chapter('start')).text, BOOK);
  }

  // B：缺句/多处 freeze(retain) 失败：三键纯数据、无 Symbol；独立 JSON 深冻结副本 render 与原件一致。
  {
    const { fx, call, rA } = await setupBEntry(t);
    const cases = [
      { label: '缺句', text: B_TEXT_MISSING, code: 'trial_progress_stale', cause: /找不到|未找到|未命中|未出现|没有找到/u },
      { label: '多处', text: B_TEXT_MULTI, code: 'trial_progress_conflict', cause: /多处|不止一处|多次出现|重复出现/u },
    ];
    for (const item of cases) {
      const result = await call(CHAPTER, 'freeze', { chapterTitle: '第二章', text: item.text, retain: [rA] });
      assert.equal(result.ok, false, `${item.label}: freeze 应失败`);
      assert.equal(result.code, item.code, `${item.label}: 旧安全码不变：${JSON.stringify(result).slice(0, 300)}`);
      assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${item.label}: 失败恰三键`);
      assertLosslessPlain(result, `${item.label} 失败回执`);
      assert.match(result.message, item.cause, `${item.label}: raw message 精确分因：${result.message}`);
      assert.match(result.message, /去掉|移除|不再保留/u, `${item.label}: 应给去掉 retain 的恢复提示：${result.message}`);
      assertNoLeak(result, [B_L0, B_L1, '白芷正在灯下理账。', '石生正在收拾货担。', '试读场景', '.json'], `${item.label} raw`);

      const originalRender = fx.render(CHAPTER, { action: 'freeze' }, result);
      assert.ok(originalRender.includes(result.code));
      const detached = deepFreeze(JSON.parse(JSON.stringify(result)));
      const detachedRender = fx.render(CHAPTER, { action: 'freeze' }, detached);
      assert.equal(detachedRender, originalRender, `${item.label}: 分离 JSON 副本 deepFreeze 后 render 必须与原件逐字一致`);
      assert.match(detachedRender, item.cause, `${item.label}: 分离副本 render 不得丢原因`);
      assert.match(detachedRender, /去掉|移除|不再保留/u, `${item.label}: 分离副本应保留恢复提示`);
    }
  }

  // D：同一 Markdown 的 fixed quote、history/plan 分桶、只投本人。
  {
    const stage = await dStage(t);
    stage.actorReply = perActorReplies({
      秦禾: { outcome: 'speak', text: '门闩先落下。' },
      顾远: { outcome: 'silent', text: '' },
    });
    stage.queueReadConfirm();
    stage.queueConfirm('entry-scene-brief');
    const proposed = await stage.entry('propose', {
      ...briefFor(['秦禾', '顾远']),
      sourcePath: MD_PATH,
      people: [
        {
          name: '秦禾',
          life: [
            { kind: 'history', basis: 'fixed', text: '秦禾把门闩落下。', quote: '秦禾把门闩落下。' },
            { kind: 'plan', basis: 'fixed', text: WISH, quote: WISH },
          ],
        },
        { name: '顾远', life: [{ kind: 'history', basis: 'fixed', text: '顾远说今晚且歇。', quote: '顾远说今晚且歇。' }] },
      ],
    });
    assert.equal(proposed.ok, true, `quote 固定条目应可 propose：${JSON.stringify(proposed).slice(0, 500)}`);
    assert.equal(proposed.basisCounts.fixed, 3);
    stage.queueConfirm('entry-scene-actors');
    const first = await stage.entry('rehearse', {});
    assert.equal(first.ok, true, JSON.stringify(first).slice(0, 700));
    const p = stage.starts.find(call => call.actor === '秦禾').packet;
    assert.deepEqual(p.entryLife.plans, [{ text: WISH, basis: 'fixed' }], '本人愿望只在本人 plans 桶');
    assert.deepEqual(p.entryLife.history.map(x => x.text), ['秦禾把门闩落下。']);
    assert.equal(stage.starts.find(call => call.actor === '顾远').prompt.includes(WISH), false, '愿望不得投给顾远');
    assert.equal(first.dispatched, 2);
    assert.equal(JSON.stringify(first).includes(WISH), false, '公开回包不得回显入场生活原文');
  }
});
