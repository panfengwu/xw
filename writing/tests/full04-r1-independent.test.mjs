/**
 * 全线 04 R1｜D 线独立回归（独立合成场；不照抄 C 线回执断言；只走真实公开入口）。
 *
 * 只经普通写作 apply 注册出的 writing_entry_scene / writing_opening_trial /
 * writing_trial_progress / writing_trial_chapter 与离线宿主替身；作者回答、演员回包
 * 都是脚本。全部人名、地点、原文、正文、台词为自造合成短句，不含真实作品或任务包。
 *
 * 覆盖 R1 的 C 两处返修并为 B/A/D 做抽查：
 *  D1 三人两拍成功 3+3：重复 respond/rehearse、改资料后再 respond/rehearse 必须报
 *     “本场累计 6 / 第一拍 3 / 此前第二拍 3 / 本次新增 0”，不能把 6 写成第一拍累计。
 *  D2 二人两拍 2+2；改书位后 respond/rehearse 报“本场累计 4 / 第一拍 2 / 此前第二拍 2 / 本次新增 0”。
 *  D3 模式变为续章（首章草稿→remember）后不得出现“第一拍累计 6”；允许无快照（不报确定数字）。
 *  D4 第二拍在途（本地替身已读到转送片段，Promise gate）改资料：整批作废、无候选、零补发、
 *     重放拒、不重抽；不得说“没有转送任何一条/未发送”；不得把已启动当送达/知情/可用/已扣费。
 *  D5 未尝试第二拍、propose 单条/混批派发前拒、合法送达后沉默的生命周期。
 *  D6 在途取消：宿主启动未确认标“无法确认/未知”，不得称已启动/已送达；零新增、重放拒。
 *  D7 B freeze(retain) 失败回执：普通可枚举三键；Reflect.ownKeys 无 Symbol；JSON 副本
 *     deepFreeze 后 render 与原件逐字一致，缺句/多处原因不丢。
 *  D8 A1 模板/ A2 拒绝与 D 线旧入场投递（history/plan 分桶、只投本人）不退化。
 *
 * 断言使用语义正则/计数窗口，不要求 C 的整句逐字；仅对确实应保持的旧行为用旧串。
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

const MD_PATH = '资料/独立合成场.md';
const MD_TEXT = [
  '# 独立合成场（离线合成，不是作品）',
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
const NAMES2 = ['阮青', '何满'];
const FIRST2 = {
  阮青: { outcome: 'speak', text: '灯芯该剪了。' },
  何满: { outcome: 'silent', text: '' },
};
const SILENT = { outcome: 'silent', text: '' };
const CH1 = '第一章 独立合成\n\n秦禾把门闩落下，顾远说今晚且歇，柳伯提起柴钱。\n';
const CH2_2 = '第二章 独立合成\n\n阮青走回暖房。\n';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/* -------------------------------------------------------------------------- */
/* 通用小工具                                                                  */
/* -------------------------------------------------------------------------- */

async function dStage(t, { markdown = true } = {}) {
  const stage = await makeStage(t);
  if (markdown) {
    await mkdir(join(stage.root, '资料'), { recursive: true });
    await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  }
  return stage;
}

function briefFor(names, extra = {}) {
  return {
    owner: '独立合成作者', cutoff: '入场前·独立合成', at: '独立时点·午后', place: '合成渡口',
    protagonist: names[0], locked: ['合成约束：仅测试短句'], reserved: ['合成保留：不在本场揭开'],
    people: names.map(name => ({
      name,
      life: [{ kind: 'history', basis: 'proposal', text: `${name}的合成入场前经历。` }],
    })),
    ...extra,
  };
}

/** 按人第 1 次=first，其后=second（缺省沉默）；返回 async actorReply。 */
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

function silentRow(result, actor) {
  const row = result.rows.find(item => item.actor === actor);
  assert.ok(row !== undefined, `第二拍 rows 应有 ${actor}`);
  return row;
}

/** 三人：C1 秦禾 / C2 顾远（propose）/ C3 柳伯；合法转送为 C1、C3 各给另两人 heard。 */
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

/** 二人：主角阮青发言给何满 heard。 */
function legalArgs2(first) {
  const [a, b] = NAMES2;
  const rA = refOf(first.rows, a);
  const textA = first.rows.find(row => row.actor === a).text;
  return {
    selected: [rA],
    deliveries: [{ ref: rA, to: b, channel: 'heard', fragment: textA }],
  };
}

/** 三人开场（可选 Markdown）→ 作者确认 → 第一拍；actorReply 由调用方先设置。 */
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

/** 三人两拍合法成功（第二拍全员沉默）；返回 args。 */
async function threeTwoBeats(stage, { markdown = true } = {}) {
  stage.actorReply = perActorReplies(FIRST3);
  const first = await threeFirstBeat(stage, { markdown });
  const args = legalArgs3(first);
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, `第二拍应成功：${JSON.stringify(second).slice(0, 900)}`);
  assert.equal(second.dispatched, 6);
  assert.equal(stage.starts.length, 6);
  for (const name of NAMES3) assert.equal(silentRow(second, name).state, 'silent', '第二拍沉默是合法结果');
  return { first, args, second };
}

/** 二人 + 已 remember 的首章；返回 stage 与书位上下文。 */
async function twoPersonBook(t) {
  const stage = await dStage(t, { markdown: false });
  const prepared = await stage.opening('prepare', { chapterTitle: '第一章 独立合成', text: CH1 });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  assert.equal((await stage.opening('review', { ...ref, verdict: 'pass', summary: '读完这一版。', findings: [] })).ok, true);
  assert.equal((await stage.opening('preview', ref)).ok, true);
  stage.queue('trial-progress-consent', '记住这本书');
  assert.equal((await stage.progress('remember', {})).ok, true);

  stage.actorReply = perActorReplies(FIRST2);
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', briefFor(NAMES2));
  assert.equal(proposed.ok, true, JSON.stringify(proposed).slice(0, 600));
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {});
  assert.equal(first.ok, true, JSON.stringify(first).slice(0, 900));
  assert.equal(first.dispatched, 2);
  const args = legalArgs2(first);
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, JSON.stringify(second).slice(0, 900));
  assert.equal(second.dispatched, 4);
  assert.equal(stage.starts.length, 4);
  return { stage, args };
}

/** 改书位：start → freeze 第二章 → read → review → preview → 作者单选 → choose。 */
async function advanceBookToChapter2(stage) {
  assert.equal((await stage.chapter('start', {})).ok, true);
  const frozen = await stage.chapter('freeze', { chapterTitle: '第二章 独立合成', text: CH2_2 });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const key = { draftId: frozen.draftId };
  assert.equal((await stage.chapter('read', key)).ok, true);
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
}

/* -------------------------------------------------------------------------- */
/* 分拍计数语义断言（不钉 C 的整句；按“词 + 数字窗口”）                          */
/* -------------------------------------------------------------------------- */

const flat = value => String(value).replace(/\s+/gu, ' ');

function numbersAfter(message, token, span = 110) {
  const text = flat(message);
  const out = [];
  let at = text.indexOf(token);
  while (at >= 0) {
    out.push(...[...text.slice(at + token.length, at + token.length + span).matchAll(/\d+/gu)].map(m => Number(m[0])));
    at = text.indexOf(token, at + token.length);
  }
  return out;
}

function hasNumberAfter(message, token, expected, span = 110) {
  return numbersAfter(message, token, span).includes(expected);
}

/** 两拍已成功后：必须显式“本场累计=总”“第一拍=3/2”“此前第二拍=3/2”“本次新增=0”。 */
function assertCumulative(message, { total, first, prior }, label) {
  const text = flat(message);
  assert.ok(text.includes('本场累计'), `${label}: 必须出现“本场累计”：${message}`);
  assert.ok(hasNumberAfter(text, '本场累计', total), `${label}: 本场累计应含 ${total}：${text}`);
  assert.ok(text.includes('第一拍'), `${label}: 应分列第一拍：${text}`);
  assert.ok(hasNumberAfter(text, '第一拍', first), `${label}: 第一拍应含 ${first}：${text}`);
  assert.ok(text.includes('此前第二拍'), `${label}: 应分列此前第二拍：${text}`);
  assert.ok(hasNumberAfter(text, '此前第二拍', prior), `${label}: 此前第二拍应含 ${prior}：${text}`);
  assert.ok(text.includes('本次新增') || text.includes('本次第二拍新增'), `${label}: 应分列本次新增：${text}`);
  assert.ok(hasNumberAfter(text, '本次新增', 0) || hasNumberAfter(text, '本次第二拍新增', 0),
    `${label}: 本次新增应含 0：${text}`);
  assert.equal(saysTotalAsFirstBeat(text, total), false, `${label}: 不得把 ${total} 写成第一拍累计：${text}`);
}

/** 反例探测：把总次数（6/4）说成“第一拍累计”。 */
function saysTotalAsFirstBeat(message, total) {
  const text = flat(message);
  const re = new RegExp(`第一拍累计[^；。]{0,70}?${total}`, 'u');
  return re.test(text);
}

/** 状态已丢且无快照时：不得出现把 6/4 当第一拍累计；若出现“本场累计”则须是正确分拍。 */
function assertNoWrongCumulative(message, { total, first, prior }, label) {
  const text = flat(message);
  assert.equal(saysTotalAsFirstBeat(text, total), false, `${label}: 不得出现“第一拍累计${total}”：${text}`);
  if (/本场累计[：:]\s*未知/u.test(text)) return; // 明示无快照/未知，可不报确定数字
  if (text.includes('本场累计')) assertCumulative(text, { total, first, prior }, label);
}

/** 这些词只能出现在否定语境（“不得写成…已扣费”），不能作肯定宣称。 */
function hasPositiveClaim(message, term) {
  const text = flat(message);
  let at = text.indexOf(term);
  while (at >= 0) {
    const before = text.slice(Math.max(0, at - 24), at);
    if (!/(不得|不能|不是|并非|没有|未|禁止|不把|不称|不要|而非|绝不|不能把)/u.test(before)) return true;
    at = text.indexOf(term, at + term.length);
  }
  return false;
}

function assertNoLeak(result, tokens, label) {
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  for (const token of tokens) assert.equal(text.includes(token), false, `${label}: 不得回显 ${JSON.stringify(token)}`);
}

/* -------------------------------------------------------------------------- */
/* D1 三人 3+3：成功后再 respond/rehearse；改资料后 stale                        */
/* -------------------------------------------------------------------------- */

test('R1-D1 三人两拍3+3：成功后/改资料后 respond 与 rehearse 报本场累计6，不把6当第一拍', async t => {
  // A：两拍成功后，先验重复 respond/rehearse，再改资料验 stale respond。
  {
    const stage = await dStage(t);
    const { first, args, second } = await threeTwoBeats(stage);
    assert.equal(second.dispatch.runtimeEntered, 6);
    assert.equal(second.dispatch.hostStarted, 6);
    assert.equal(second.formalStateWritten, false);
    assert.equal(JSON.stringify(second).includes('合成私念'), false, '候选私念不得进入公开回包');
    assert.deepEqual(second.retainable, [refOf(first.rows, '秦禾'), refOf(first.rows, '柳伯')],
      '第二拍 retainable 只指已选且已说/做的第一拍候选');

    // 不改任何东西，成功两拍后再次 respond：不能重抽，须报本场累计 6 + 分拍。
    const repeat = await stage.entry('respond', args);
    assert.equal(repeat.ok, false, '两拍成功后再次 respond 必须拒绝');
    assert.equal(repeat.dispatched, 6, '累计 dispatched 应为 6（不是只算第一拍 3）');
    assertCumulative(repeat.message, { total: 6, first: 3, prior: 3 }, '成功两拍后重复 respond');
    assert.equal(stage.starts.length, 6, '重复 respond 不得新增启动');

    // 成功两拍后再次 rehearse：同样须报本场累计 6，不得写成第一拍累计 6。
    const repeatRehearse = await stage.entry('rehearse', {});
    assert.equal(repeatRehearse.ok, false, '两拍成功后再次 rehearse 必须拒绝');
    assertCumulative(repeatRehearse.message, { total: 6, first: 3, prior: 3 }, '成功两拍后 rehearse');
    assert.equal(stage.starts.length, 6, '再次 rehearse 不得新增启动');

    // 改资料（仍保留 state）：respond 必须报本场累计 6，不是第一拍累计 6。
    await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 资料在成功后改动。\n`, 'utf8');
    const stale = await stage.entry('respond', args);
    assert.equal(stale.ok, false, '资料改动后 respond 必须拒绝');
    assert.equal(stale.code, 'entry_scene_stale', `真实资料变化应为 entry_scene_stale：${JSON.stringify(stale).slice(0, 400)}`);
    assertCumulative(stale.message, { total: 6, first: 3, prior: 3 }, '改资料后 respond');
    assert.equal(stale.dispatched, 6, 'stale 失败仍只报累计已确认启动 6');
    assert.equal(stage.starts.length, 6, '资料改动后 respond 零新增启动');
    assert.equal(stage.prompts.length, 6);
    assert.equal(stage.replies.length, 6);
    assert.equal(Object.hasOwn(stale, 'rows'), false, '失败不得带候选');
    assertNoLeak(stale, [FIRST3.秦禾.text, FIRST3.顾远.text, FIRST3.柳伯.text, FIRST3.顾远.privateNote, '资料在成功后改动'], '改资料后 stale');
  }

  // B：两拍成功后改资料，先 rehearse（state 仍在，早路径）必须报本场累计 6。
  {
    const stage = await dStage(t);
    const { args } = await threeTwoBeats(stage);
    await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 另一段改动。\n`, 'utf8');
    const staleRehearse = await stage.entry('rehearse', {});
    assert.equal(staleRehearse.ok, false);
    assert.equal(staleRehearse.code, 'entry_scene_stale');
    assertCumulative(staleRehearse.message, { total: 6, first: 3, prior: 3 }, '改资料后先 rehearse');
    assert.equal(staleRehearse.dispatched, 6);
    assert.equal(stage.starts.length, 6, '改资料后 rehearse 零新增');
    // 状态已被上一步丢弃：随后 respond 不得出现错误旧计数（可只给无快照/通用拒绝）。
    const after = await stage.entry('respond', args);
    assert.equal(after.ok, false);
    assertNoWrongCumulative(after.message, { total: 6, first: 3, prior: 3 }, '改资料丢 state 后 respond');
    assert.equal(stage.starts.length, 6);
  }
});

/* -------------------------------------------------------------------------- */
/* D2 二人 2+2 与书位变化                                                       */
/* -------------------------------------------------------------------------- */

test('R1-D2 二人两拍2+2：成功后/改书位后 respond/rehearse 报本场累计4，不把4当第一拍', async t => {
  // A：两拍成功后重复调用，再改书位后 respond。
  {
    const { stage, args } = await twoPersonBook(t);
    const repeat = await stage.entry('respond', args);
    assert.equal(repeat.ok, false);
    assert.equal(repeat.dispatched, 4);
    assertCumulative(repeat.message, { total: 4, first: 2, prior: 2 }, '二人成功两拍后重复 respond');
    const repeatRehearse = await stage.entry('rehearse', {});
    assert.equal(repeatRehearse.ok, false);
    assertCumulative(repeatRehearse.message, { total: 4, first: 2, prior: 2 }, '二人成功两拍后 rehearse');
    assert.equal(stage.starts.length, 4);

    await advanceBookToChapter2(stage);
    const stale = await stage.entry('respond', args);
    assert.equal(stale.ok, false, '改书位后 respond 必须拒绝');
    assert.equal(stale.code, 'entry_scene_stale');
    assertCumulative(stale.message, { total: 4, first: 2, prior: 2 }, '改书位后 respond');
    assert.equal(stale.dispatched, 4);
    assert.equal(Object.hasOwn(stale, 'rows'), false);
    assert.equal(stage.starts.length, 4, '改书位后 respond 零新增启动');
    assertNoLeak(stale, [FIRST2.阮青.text, '阮青走回暖房', '第二章 独立合成'], '改书位后 stale');
  }

  // B：两拍成功后改书位，先 rehearse（state 仍在）→ 本场累计 4。
  {
    const { stage } = await twoPersonBook(t);
    await advanceBookToChapter2(stage);
    const staleRehearse = await stage.entry('rehearse', {});
    assert.equal(staleRehearse.ok, false);
    assert.equal(staleRehearse.code, 'entry_scene_stale');
    assertCumulative(staleRehearse.message, { total: 4, first: 2, prior: 2 }, '改书位后先 rehearse');
    assert.equal(staleRehearse.dispatched, 4);
    assert.equal(stage.starts.length, 4);
  }
});

/* -------------------------------------------------------------------------- */
/* D3 模式变化（首章草稿 → remember 成续章书位）                                 */
/* -------------------------------------------------------------------------- */

test('R1-D3 模式变续章后不得把累计6写成第一拍累计；无快照时可不报确定数字，始终零新增', async t => {
  // A：remember 成书位（opening→continuation，scope.mode 改变）后 respond。
  {
    const stage = await dStage(t, { markdown: false });
    stage.actorReply = perActorReplies(FIRST3);
    const { args } = await threeTwoBeats(stage, { markdown: false });
    const prepared = await stage.opening('prepare', { chapterTitle: '第一章 独立合成', text: CH1 });
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const ref = { draftId: prepared.draftId, revision: prepared.revision };
    assert.equal((await stage.opening('review', { ...ref, verdict: 'pass', summary: '读完。', findings: [] })).ok, true);
    assert.equal((await stage.opening('preview', ref)).ok, true);
    stage.queue('trial-progress-consent', '记住这本书');
    assert.equal((await stage.progress('remember', {})).ok, true);

    const staleRespond = await stage.entry('respond', args);
    assert.equal(staleRespond.ok, false, '模式变化后 respond 必须拒绝');
    assertNoWrongCumulative(staleRespond.message, { total: 6, first: 3, prior: 3 }, '模式变化后 respond');
    assert.equal(stage.starts.length, 6, '模式变化后 respond 零新增');
    assert.equal(Object.hasOwn(staleRespond, 'rows'), false);

    const staleRehearse = await stage.entry('rehearse', {});
    assert.equal(staleRehearse.ok, false);
    assertNoWrongCumulative(staleRehearse.message, { total: 6, first: 3, prior: 3 }, '模式变化后 rehearse');
    assert.equal(stage.starts.length, 6, '模式变化后 rehearse 零新增');
  }

  // B：只出现首章草稿（尚未 remember，仍 opening）→ 旧授权同样失效，不得错标累计。
  {
    const stage = await dStage(t, { markdown: false });
    stage.actorReply = perActorReplies(FIRST3);
    const { args } = await threeTwoBeats(stage, { markdown: false });
    const prepared = await stage.opening('prepare', { chapterTitle: '第一章 独立合成', text: CH1 });
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const staleRespond = await stage.entry('respond', args);
    assert.equal(staleRespond.ok, false, '出现首章草稿后旧入场 respond 必须拒绝');
    assertNoWrongCumulative(staleRespond.message, { total: 6, first: 3, prior: 3 }, '出现首章草稿后 respond');
    assert.equal(stage.starts.length, 6);
    const staleRehearse = await stage.entry('rehearse', {});
    assert.equal(staleRehearse.ok, false);
    assertNoWrongCumulative(staleRehearse.message, { total: 6, first: 3, prior: 3 }, '出现首章草稿后 rehearse');
    assert.equal(stage.starts.length, 6);
  }
});

/* -------------------------------------------------------------------------- */
/* D4 第二拍在途：本地替身已读到转送片段，落定前改资料                          */
/* -------------------------------------------------------------------------- */

test('R1-D4 第二拍在途已读到转送片段后改资料：整批作废；不得说“没有转送任何一条/没发”', async t => {
  const stage = await dStage(t);
  const seen = new Map();
  const allEntered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let secondEntered = 0;
  stage.actorReply = async (packet, call) => {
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
  assert.equal(stage.starts.length, 6, '第二拍三名演员均已进入本地运行端');
  assert.equal(stage.replies.length, 3, 'gate 之前第一拍已有回包、第二拍回包未落定');

  // 本地替身确已读到转送片段：第二拍 prompt 含实际投给该人的 heard 片段。
  const secondCalls = stage.starts.slice(3);
  const promptOf = actor => secondCalls.find(call => call.actor === actor).prompt;
  assert.ok(promptOf('秦禾').includes('柴钱还没算。'), '秦禾第二拍应读到柳伯转来的片段');
  assert.ok(promptOf('柳伯').includes('门闩先落下。'), '柳伯第二拍应读到秦禾转来的片段');
  assert.ok(promptOf('顾远').includes('门闩先落下。') && promptOf('顾远').includes('柴钱还没算。'),
    '顾远第二拍应读到两条转送片段');

  // 在结果落定前改资料；本地替身已读到转送内容是测试可证事实。
  await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 在途改动。\n`, 'utf8');
  release.resolve();
  const outcome = await pending;
  assert.equal(outcome.ok, false, '在途资料变化必须整批拒绝');
  assert.ok(String(outcome.code).startsWith('entry_scene_'), `应为业务失败码：${String(outcome.code)}`);
  assert.equal(stage.starts.length, 6, '在途失败不得补发或重抽');
  assert.equal(stage.replies.length, 6, '本地替身三份回包都已返回（但不得当可用候选）');
  assert.equal(Object.hasOwn(outcome, 'rows'), false, '整批作废：不得返回候选行');
  assert.equal(Object.hasOwn(outcome, 'retainable'), false);

  const msg = flat(outcome.message);
  // 绝不能说“没有转送任何一条/没发/未发送第二拍请求”：本地已进入运行端、转送片段确实在 prompt 里。
  for (const wrong of ['没有转送任何一条', '未发送第二拍请求', '未进入本地运行端', '没发', '未发送任何']) {
    assert.equal(msg.includes(wrong), false, `在途失败不得说「${wrong}」：${msg}`);
  }
  // 要说明在途/已进入运行端、整批作废；不得把已启动说成已送达/已实收/已扣费。
  assert.match(msg, /在途|已进入本地运行端|进入本地运行端 3 次/u, `应说明在途或已启动事实：${msg}`);
  assert.match(msg, /整批|作废|不保留|不冒充实收/u, `应说明整批作废、不冒充实收：${msg}`);
  assert.match(msg, /不是|不得|不能|并非/u, `应保留“未核实不等于实收”的边界：${msg}`);
  for (const claim of ['已送达', '已经送达', '已实收', '已经实收', '已扣费', '已经扣费', '已确认知情', '已经知情']) {
    assert.equal(hasPositiveClaim(msg, claim), false, `不得把已启动当「${claim}」：${msg}`);
  }

  // 重放仍拒、不重抽；rehearse 也拒且零新增。
  const replay = await stage.entry('respond', args);
  assert.equal(replay.ok, false, '在途作废后重放 respond 必须拒绝');
  assert.equal(stage.starts.length, 6, '重放不得新增启动');
  assert.equal(stage.replies.length, 6);
  const rehearse = await stage.entry('rehearse', {});
  assert.equal(rehearse.ok, false, '在途作废后 rehearse 不得重开第一拍');
  assert.equal(stage.starts.length, 6, 'rehearse 零新增');
});

/* -------------------------------------------------------------------------- */
/* D5 生命周期：未尝试第二拍、propose 单条/混批派发前拒                          */
/* -------------------------------------------------------------------------- */

test('R1-D5 未尝试第二拍、propose 单条/混批派发前拒、合法送达后沉默', async t => {
  // (a) 仅第一拍、未尝试第二拍：改资料后 respond 只报第一拍 3 + 第二拍新增 0；不得报 6。
  {
    const stage = await dStage(t);
    stage.actorReply = perActorReplies(FIRST3);
    const first = await threeFirstBeat(stage);
    await writeFile(join(stage.root, MD_PATH), `${MD_TEXT}\n- 未尝试第二拍前改资料。\n`, 'utf8');
    const result = await stage.entry('respond', legalArgs3(first));
    assert.equal(result.ok, false, '只第一拍、从未 respond：改资料后 respond 必须拒绝');
    const msg = flat(result.message);
    assert.equal(hasNumberAfter(msg, '第一拍', 3), true, `应报第一拍 3：${msg}`);
    assert.equal(hasNumberAfter(msg, '本次第二拍新增', 0), true, `应报本次第二拍新增 0：${msg}`);
    assert.equal(hasNumberAfter(msg, '本次新增', 0) || hasNumberAfter(msg, '本次第二拍新增', 0), true,
      `应报本次新增 0：${msg}`);
    assert.equal(numbersAfter(msg, '第一拍', 110).includes(6), false, `只第一拍不得报 6：${msg}`);
    if (msg.includes('此前第二拍')) {
      assert.equal(hasNumberAfter(msg, '此前第二拍', 0) || /此前第二拍[：:]\s*未尝试/u.test(msg), true,
        `未尝试第二拍时“此前第二拍”只能为 0 或明说未尝试：${msg}`);
    }
    assert.equal(msg.includes('第二拍已经尝试'), false, `尚未尝试第二拍，不得说已尝试：${msg}`);
    assert.equal(result.dispatched, 3);
    assert.equal(stage.starts.length, 3, '未尝试第二拍被拒仍零新增');
    const reh = await stage.entry('rehearse', {});
    assert.equal(reh.ok, false);
    assert.equal(stage.starts.length, 3);
  }

  // (b) propose 单条当 heard 派发前拒：整批未发送、零新增、不删项补送、重提不重抽。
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
    const before = { starts: stage.starts.length, prompts: stage.prompts.length, replies: stage.replies.length, asks: stage.host.asks.length };
    const result = await stage.entry('respond', args);
    assert.equal(result.ok, false, `${mixed ? '混批' : '单条'} propose 当 heard 必须拒绝`);
    assert.equal(result.code, 'entry_scene_invalid', `${mixed ? '混批' : '单条'}应为安全 invalid：${JSON.stringify(result).slice(0, 300)}`);
    assert.equal(result.dispatched, 3);
    const msg = flat(result.message);
    assert.match(msg, /未发送|没有转送任何一条|整批未发送/u, `${mixed ? '混批' : '单条'}派发前拒应说明未发送：${msg}`);
    assert.equal(msg.includes('未进入本地运行端') || msg.includes('进入本地运行端 0 次'), true,
      `派发前拒应说明未进入运行端：${msg}`);
    assert.equal(/在途|已进入本地运行端/u.test(msg), false, `派发前拒不得说在途：${msg}`);
    assert.match(msg, /不自动删掉|不会自动删掉|不删去|不删掉|不偷送/u, '混批不得自动删错项后补送其余');
    assertNoLeak(result, [FIRST3.秦禾.text, FIRST3.顾远.text, FIRST3.柳伯.text, FIRST3.顾远.privateNote, '今晚且歇一歇。'], `${mixed ? '混批' : '单条'}拒绝`);
    assert.equal(stage.starts.length, before.starts, '派发前拒零新增启动');
    assert.equal(stage.prompts.length, before.prompts, '派发前拒无第二拍 prompt');
    assert.equal(stage.replies.length, before.replies, '派发前拒无第二拍回包');
    assert.equal(stage.host.asks.length, before.asks, '派发前拒不新增作者问答');
    assert.equal(stage.bookRows(), 0, '不建书位/不写进度');
    // 被拒后重提：已耗机会，不得重抽；rehearse 也不得重开。
    const retry = await stage.entry('respond', args);
    assert.equal(retry.ok, false, '被拒后重提必须拒绝');
    assert.equal(stage.starts.length, before.starts, '被拒后重提零新增');
    const reh = await stage.entry('rehearse', {});
    assert.equal(reh.ok, false, '被拒后 rehearse 不得重开');
    assert.equal(stage.starts.length, before.starts, 'rehearse 零新增');
  }
});

/* -------------------------------------------------------------------------- */
/* D6 在途取消                                                                 */
/* -------------------------------------------------------------------------- */

test('R1-D6 在途取消：宿主启动未确认须标未知/无法确认，不冒充满发或送达；重放拒零新增', async t => {
  const stage = await dStage(t);
  stage.actorReply = perActorReplies(FIRST3);
  const first = await threeFirstBeat(stage);
  const args = legalArgs3(first);

  // 第二拍的 startActivation 被宿主挂起（activation 永不 resolve）；用 AbortSignal 取消。
  const sub = stage.host.services.get('subagents');
  const entered = [];
  const allEntered = Promise.withResolvers();
  sub.startActivation = async spec => {
    const label = spec.label ?? '';
    const actor = label.startsWith('人物演员·') ? label.slice('人物演员·'.length) : '';
    entered.push({ actor, readFragment: spec.prompt?.[0]?.text?.includes('门闩先落下。') || spec.prompt?.[0]?.text?.includes('柴钱还没算。') });
    if (entered.length === NAMES3.length) allEntered.resolve();
    return await new Promise(() => {});
  };
  const controller = new AbortController();
  const pending = stage.raw(ENTRY, { action: 'respond', ...args }, { signal: controller.signal });
  const timer = setTimeout(() => allEntered.resolve(), 10_000);
  await allEntered.promise;
  clearTimeout(timer);
  assert.equal(entered.length, 3, '第二拍三人都已进入本地运行端（宿主启动尚未确认）');
  assert.equal(entered.every(item => item.readFragment), true, '本地已读到转送片段');
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.ok, false, '在途取消必须失败');
  assert.equal(outcome.code, 'entry_scene_declined', `在途取消应为 declined：${JSON.stringify(outcome).slice(0, 300)}`);
  assert.equal(outcome.dispatched, 3, 'dispatched 只能计已确认启动的第一拍 3 次');
  assert.equal(stage.starts.length, 3, '挂起的三次未确认启动不被记成已启动');

  const msg = flat(outcome.message);
  assert.match(msg, /无法确认|未知/u, `宿主启动未确认须标未知：${msg}`);
  assert.equal(hasNumberAfter(msg, '本次第二拍新增', 3), true, `本次第二拍新增应如实报进入 3 次：${msg}`);
  assert.equal(/本次第二拍新增[^。；]{0,60}宿主演员启动 3 次/u.test(msg), false, `不得把未确认说成已启动 3 次：${msg}`);
  assert.match(msg, /无法确认/u, `应出现 3 次无法确认：${msg}`);
  assert.equal(msg.includes('没有转送任何一条'), false, `已进入运行端，不得说没有转送：${msg}`);
  assert.equal(msg.includes('未发送第二拍请求'), false, `已进入运行端，不得说未发送：${msg}`);
  for (const claim of ['已送达', '已经送达', '已扣费', '已实收']) {
    assert.equal(hasPositiveClaim(msg, claim), false, `不得声称「${claim}」：${msg}`);
  }

  // 重放/重开：一律拒绝，不再尝试启动（挂起的 3 次不重试）。
  const replay = await stage.entry('respond', args);
  assert.equal(replay.ok, false);
  assert.equal(entered.length, 3, '重放不得新增启动尝试');
  const reh = await stage.entry('rehearse', {});
  assert.equal(reh.ok, false);
  assert.equal(entered.length, 3, 'rehearse 不得新增启动尝试');
});

/* -------------------------------------------------------------------------- */
/* D7 B 失败回执：宿主无损 JSON / 分离副本 deepFreeze 后 render 一致              */
/* -------------------------------------------------------------------------- */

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

/** 严格无损数据形状：Reflect.ownKeys 全字符串、全可枚举数据属性、普通原型、JSON 往返相等。 */
function assertLosslessPlain(result, label) {
  const own = Reflect.ownKeys(result);
  for (const key of own) {
    assert.equal(typeof key, 'string', `${label}: 不得有 Symbol 自有键（${String(key)}）`);
    const desc = Object.getOwnPropertyDescriptor(result, key);
    assert.ok(desc !== undefined, `${label}: 缺描述符 ${key}`);
    assert.equal(desc.enumerable, true, `${label}: 自有键 ${key} 必须可枚举`);
    assert.equal(Object.hasOwn(desc, 'value'), true, `${label}: ${key} 必须是数据属性`);
    assert.equal(desc.get, undefined, `${label}: ${key} 不得是访问器`);
    assert.equal(desc.set, undefined, `${label}: ${key} 不得是访问器`);
  }
  assert.equal(Object.getPrototypeOf(result), Object.prototype, `${label}: 原型应为普通对象`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, `${label}: JSON 往返须 deepStrictEqual`);
  assert.equal(Object.hasOwn(result, 'toJSON'), false, `${label}: 不得有 toJSON`);
}

async function installActorsForB(fx) {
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
  const calls = await installActorsForB(fx);
  fx.answer('entry-scene-brief', '使用本场开场提案');
  const proposed = await call(ENTRY, 'propose', {
    owner: '独立合成作者', cutoff: '入场前·独立合成', at: '独立时点·午后', place: '合成渡口',
    protagonist: B_A, locked: ['合成约束'], reserved: ['合成保留'],
    people: [
      { name: B_A, life: [{ kind: 'doing', text: '白芷正在灯下理账。', basis: 'proposal' }] },
      { name: B_B, life: [{ kind: 'doing', text: '石生正在收拾货担。', basis: 'proposal' }] },
    ],
  });
  assert.equal(proposed.ok, true, JSON.stringify(proposed).slice(0, 600));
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
  return { fx, agent, call, rA, rB };
}

test('R1-D7 B freeze(retain) 失败回执：普通可枚举三键；JSON 副本 deepFreeze 后 render 与原件一致', async t => {
  const { fx, call, rA } = await setupBEntry(t);
  const cases = [
    { label: '缺句', text: B_TEXT_MISSING, expectedCode: 'trial_progress_stale', cause: /找不到|未找到|未命中|未出现|没有找到/u, hint: /去掉|移除|不再保留/u },
    { label: '多处', text: B_TEXT_MULTI, expectedCode: 'trial_progress_conflict', cause: /多处|不止一处|多次出现|重复出现/u, hint: /去掉|移除|不再保留/u },
  ];
  for (const item of cases) {
    const result = await call(CHAPTER, 'freeze', { chapterTitle: '第二章', text: item.text, retain: [rA] });
    assert.equal(result.ok, false, `${item.label}: freeze 应失败`);
    assert.equal(result.code, item.expectedCode, `${item.label}: 旧安全码不变：${JSON.stringify(result).slice(0, 300)}`);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${item.label}: 失败恰为三键`);
    assertLosslessPlain(result, `${item.label} 失败回执`);
    assert.equal(result.message.includes('trial_progress_'), false, 'raw message 不得回显码');
    assert.match(result.message, item.cause, `${item.label}: raw message 应精确分因：${result.message}`);
    assert.match(result.message, item.hint, `${item.label}: raw message 应给去掉该 retain 的恢复提示：${result.message}`);
    assertNoLeak(result, [B_L0, B_L1, '白芷正在灯下理账。', '石生正在收拾货担。', '试读场景', '.json'], `${item.label} raw`);

    const originalRender = fx.render(CHAPTER, { action: 'freeze' }, result);
    assert.equal(typeof originalRender, 'string');
    assert.ok(originalRender.includes(result.code), `${item.label}: render 应带安全码`);
    assert.match(originalRender, item.cause, `${item.label}: render 应说明原因`);
    assert.match(originalRender, item.hint, `${item.label}: render 应带恢复提示`);
    const detached = deepFreeze(JSON.parse(JSON.stringify(result)));
    const detachedRender = fx.render(CHAPTER, { action: 'freeze' }, detached);
    assert.equal(detachedRender, originalRender, `${item.label}: 分离 JSON 副本 deepFreeze 后 render 必须与原件逐字一致`);
    assert.equal(detachedRender.includes(result.code), true);
    assert.match(detachedRender, item.cause, `${item.label}: 分离副本 render 不得丢原因`);
  }
});

/* -------------------------------------------------------------------------- */
/* D8 A1 模板 / A2 拒绝 / D 线旧入场投递不退化（冒烟）                          */
/* -------------------------------------------------------------------------- */

test('R1-D8 A1 模板与 A2 拒绝、D 线旧入场投递（history/plan 只投本人）不退化（冒烟）', async t => {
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
    assert.equal(minimal.material, null);
    const a1 = {
      action: 'start', chapterTitle: '', deliveries: [], draftId: '', findings: [],
      projectDir: '', retain: [], selected: [], summary: '', text: '', verdict: 'pass',
    };
    const full = await fx.host.call(CHAPTER, a1, fx.agent());
    assert.deepEqual(full, minimal, 'A1 完整空模板应与 minimal 逐项等效');
    let threw = false;
    try {
      await fx.host.call(CHAPTER, { action: 'start', verdict: 'pass' }, fx.agent());
    } catch {
      threw = true;
    }
    assert.equal(threw, true, '仅 verdict 的 start 仍须被拒（A2）');
    const again = await fx.chapter('start');
    assert.equal(again.ok, true);
    assert.equal(again.text, BOOK);
  }

  // D：旧入场投递——同一 Markdown 的 quote 核对、history/plan 分桶、只投本人。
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
        {
          name: '顾远',
          life: [{ kind: 'history', basis: 'fixed', text: '顾远说今晚且歇。', quote: '顾远说今晚且歇。' }],
        },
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
