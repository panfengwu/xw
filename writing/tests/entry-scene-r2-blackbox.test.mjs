/**
 * 全线 03｜R2 独立黑盒（普通入口）：1 组授权写代次、1.2 原生启动门、1.3 派发事实/回执文案、
 * 2.1 视听人物不过度暴露、2.2 noticedBy 默认不通知、3 第二拍 doing 与 reserved 冲突。
 *
 * 全部只经生产 dist 的普通写作 apply（openingTrial/trialProgress/trialChapter/entryScene:true）
 * 注册的真实 writing_entry_scene 工具入口，从 actual apply + fake DSH host 走完整生产路径；
 * 不 import 生产内部模块，不预写许可、进度、选版、正文；不断言内部字段代替最终请求。
 * 宿主记录：作者授权（stage.answers / asks）、remember/forget 提交（ledger 与书位行数）、
 * startActivation 与 prompt（stage.starts / prompts）、回包（stage.replies）、公开 rows 与
 * output.render（stage.renderEntry）。时序只用 Promise gate + 事件循环 barrier，不用 sleep。
 * 所有材料/人名/回包均为合成数据，不联网、不调用真实模型。
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ENTRY,
  makeStage,
  rememberOpeningAs,
  forgetOpeningAs,
  tick,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 断言小工具                                                                  */
/* -------------------------------------------------------------------------- */

const FAILURE_KEYS = new Set(['ok', 'code', 'message', 'dispatched']);
const DISPATCH_KEYS = ['billed', 'hostSend', 'hostStartAttempts', 'hostStarted', 'hostStartUnknown', 'runtimeEntered'];

function assertEntryFailure(value, options = {}) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), `应为对象回执：${String(value)}`);
  assert.equal(value.ok, false, `应为业务失败：${JSON.stringify(value).slice(0, 700)}`);
  for (const key of Object.keys(value)) {
    assert.ok(FAILURE_KEYS.has(key), `失败回执出现多余字段：${key}`);
  }
  if (options.codes !== undefined) {
    assert.ok(options.codes.includes(value.code), `code 应在 ${options.codes.join('/')}：${String(value.code)}`);
  }
  if (options.code !== undefined) assert.equal(value.code, options.code);
  assert.equal(typeof value.message, 'string');
  assert.ok(value.message.trim().length > 0, '失败 message 不得为空');
  if (options.noDispatched === true) {
    assert.equal(Object.hasOwn(value, 'dispatched'), false,
      `hostStarted=0 或状态已失效时不得带 dispatched：${JSON.stringify(value)}`);
  }
  if (options.dispatched !== undefined) {
    assert.equal(value.dispatched, options.dispatched,
      `dispatched 应等于 hostStarted=${options.dispatched}：${JSON.stringify(value).slice(0, 500)}`);
  }
  if (Object.hasOwn(value, 'dispatched')) {
    assert.ok(Number.isSafeInteger(value.dispatched) && value.dispatched > 0,
      `dispatched 只允许为正整数（hostStarted>0 才出现）：${JSON.stringify(value.dispatched)}`);
  }
  return value;
}

/**
 * 成功回执（rehearse/respond）：dispatch 必现，dispatched=hostStarted，键集合固定；
 * hostSend 在无启动尝试且无未知槽时 'not-sent'，否则 'unknown'；billed 恒 'unknown'。
 */
function assertDispatch(result, expected, label = '') {
  assert.ok(result !== null && typeof result === 'object', label);
  assert.ok(result.dispatch !== null && typeof result.dispatch === 'object' && !Array.isArray(result.dispatch),
    `${label} 成功回执必带 dispatch 事实对象：${JSON.stringify(result).slice(0, 500)}`);
  assert.deepEqual(Object.keys(result.dispatch).sort(), [...DISPATCH_KEYS].sort(),
    `${label} dispatch 键集合应固定`);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(result.dispatch[key], value, `${label} dispatch.${key}`);
  }
  assert.equal(result.dispatch.billed, 'unknown', '计费始终 unknown');
  assert.equal(
    result.dispatch.hostSend,
    result.dispatch.hostStartAttempts === 0 && result.dispatch.hostStartUnknown === 0 ? 'not-sent' : 'unknown',
    'hostSend 只能按启动尝试/未知槽推导',
  );
  assert.equal(result.dispatched, result.dispatch.hostStarted,
    '旧字段 dispatched 必须等于 hostStarted（不是本地进入次数）');
  if (expected.hostStarted !== undefined) {
    assert.equal(result.dispatched, expected.hostStarted, `${label} dispatched=hostStarted`);
  }
  return result.dispatch;
}

function assertSuccess(result, action) {
  assert.equal(result.ok, true, `应成功：${JSON.stringify(result).slice(0, 700)}`);
  assert.equal(result.action, action);
  assert.equal(result.formalStateWritten, false);
  assert.ok(Array.isArray(result.rows), '成功回执应有公开 rows 数组');
  return result;
}

/** 失败回执 + output.render 的作者可见文本都不得包含这些 token。 */
function assertNoEcho(stage, args, result, tokens, label = '') {
  const rendered = stage.renderEntry(args, result);
  const json = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(json.includes(token), false, `${label} JSON 回执不得回显/含：${token}`);
    assert.equal(rendered.includes(token), false, `${label} output.render 不得回显/含：${token}`);
  }
  return rendered;
}

function startCall(stage, actor, index = 0) {
  const list = stage.starts.filter(call => call.actor === actor);
  const found = list[index];
  assert.ok(found !== undefined, `应有 ${actor} 的第 ${index + 1} 次 startActivation（实际 ${list.length} 次）`);
  return found;
}

function checkStartPromptMatchesPacket(call) {
  assert.equal(typeof call.prompt, 'string');
  assert.ok(call.prompt.includes('"actor"'), '完整 prompt 应包含 actor packet');
  assert.ok(call.prompt.includes(call.actor), '完整 prompt 应出现本次 actor 名');
}

/* -------------------------------------------------------------------------- */
/* 合成材料                                                                    */
/* -------------------------------------------------------------------------- */

/* 1.1 授权生命周期：程砚（甲）、柳青（乙）。默认 reach=全员互相看得见、听得清。 */
const L = Object.freeze({
  at: '霜降夜·掌灯后', place: '账房', owner: '作者口述·灯下对账', cutoff: '掌灯之前·账页二',
  protagonist: '程砚', locked: ['主角只能是程砚'], reserved: ['程砚的旧名留到下回'],
  speak: '账先记到这儿，灯留着。',
});

function lBrief() {
  return {
    owner: L.owner, cutoff: L.cutoff, at: L.at, place: L.place, protagonist: L.protagonist,
    locked: [...L.locked], reserved: [...L.reserved],
    people: [
      {
        name: '程砚',
        life: [
          { kind: 'history', basis: 'fixed', text: '程砚在这间账房做了十二年账。' },
          { kind: 'doing', basis: 'fixed', text: '程砚正在灯下翻一页旧账。' },
        ],
      },
      {
        name: '柳青',
        life: [
          { kind: 'history', basis: 'fixed', text: '柳青去年才到账房帮工。' },
          { kind: 'doing', basis: 'fixed', text: '柳青正在把算盘擦净。' },
        ],
      },
    ],
  };
}

/* 1.2 / 1.3 单人场：周衡。 */
const SINGLE = Object.freeze({
  at: '霜降夜·一更', place: '账房', owner: '作者口述·单人对账', cutoff: '掌灯之前·账页一',
  protagonist: '周衡', locked: ['主角只能是周衡'], reserved: ['周衡的旧名留到下回再说'],
  speak: '账目先搁一搁，天亮再说。',
  staleReply: '旧回包不应采用·r2-single',
});

function singleBrief() {
  return {
    owner: SINGLE.owner, cutoff: SINGLE.cutoff, at: SINGLE.at, place: SINGLE.place,
    protagonist: SINGLE.protagonist, locked: [...SINGLE.locked], reserved: [...SINGLE.reserved],
    people: [
      {
        name: '周衡',
        life: [
          { kind: 'history', basis: 'fixed', text: '周衡在账房做了十年账。' },
          { kind: 'doing', basis: 'fixed', text: '周衡正在灯下对账。' },
          { kind: 'unknown', basis: 'unknown', text: '这页旧账为何多出一笔？' },
        ],
      },
    ],
  };
}

/* 2.1 甲停笔三人组：秦舟（甲，停笔出门）、苏禾（乙）、陆隐（丙，乙未见未识）。 */
const STOP = Object.freeze({
  at: '寒露夜·二更', place: '内堂', owner: '作者口述·灯下停笔', cutoff: '二更前·手稿',
  protagonist: '秦舟', locked: ['主角只能是秦舟'], reserved: ['秦舟烧掉旧信的原因留到下一回'],
  action: '把笔搁在砚台边，起身出了内堂。',
  luText: '廊下灯油快尽了，雨也该停了。',
  luHalf: '廊下灯油快尽了',
});

/** 丙→乙 物理上部分可闻，但乙从未看见/识得丙；甲乙与甲丙默认全见全清。 */
const STOP_REACH_PARTIAL = Object.freeze([
  { from: '陆隐', to: '苏禾', sight: false, hearing: 'partial' },
  { from: '苏禾', to: '陆隐', sight: false, hearing: 'none' },
]);
const STOP_REACH_NONE = Object.freeze([
  { from: '陆隐', to: '苏禾', sight: false, hearing: 'none' },
  { from: '苏禾', to: '陆隐', sight: false, hearing: 'none' },
]);
/** 丙→乙 听清（可核 heard 认源），但仍不可见。 */
const STOP_REACH_CLEAR = Object.freeze([
  { from: '陆隐', to: '苏禾', sight: false, hearing: 'clear' },
  { from: '苏禾', to: '陆隐', sight: false, hearing: 'none' },
]);

function stopBrief(reach) {
  return {
    owner: STOP.owner, cutoff: STOP.cutoff, at: STOP.at, place: STOP.place, protagonist: STOP.protagonist,
    locked: [...STOP.locked], reserved: [...STOP.reserved],
    people: [
      {
        name: '秦舟',
        life: [
          { kind: 'history', basis: 'fixed', text: '秦舟在县学抄了六年旧文书。' },
          { kind: 'doing', basis: 'fixed', text: '秦舟正在灯下抄一页旧信。' },
          { kind: 'unknown', basis: 'unknown', text: '这封旧信该不该留？' },
        ],
      },
      {
        name: '苏禾',
        life: [
          { kind: 'history', basis: 'fixed', text: '苏禾在渡口替人缝补衣裳。' },
          { kind: 'doing', basis: 'fixed', text: '苏禾正在里间整理针线。' },
          { kind: 'saying', basis: 'rumor', text: '苏禾听邻人说，城外夜里有灯。', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
        ],
      },
      {
        name: '陆隐',
        life: [
          { kind: 'history', basis: 'fixed', text: '陆隐在城外替人看守夜仓。' },
          { kind: 'doing', basis: 'fixed', text: '陆隐正在廊下听雨。' },
        ],
      },
    ],
    ...(reach === undefined ? {} : { reach: reach.map(row => ({ ...row })) }),
  };
}

async function stopFirstBeat(t, options = {}) {
  const { reach, luSpeaks = false } = options;
  const stage = await makeStage(t);
  stage.actorReply = async packet => {
    if (packet.actor === '秦舟') return { outcome: 'act', text: STOP.action };
    if (packet.actor === '陆隐' && luSpeaks) return { outcome: 'speak', text: STOP.luText };
    return { outcome: 'silent', text: '' };
  };
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', stopBrief(reach));
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assertSuccess(first, 'rehearse');
  assert.equal(stage.starts.length, 3, '第一拍三人各一次 startActivation');
  const rowQin = first.rows.find(row => row.actor === '秦舟');
  assert.ok(rowQin !== undefined && typeof rowQin.ref === 'string', '秦舟应有第一拍候选 ref');
  assert.equal(rowQin.outcome, 'act');
  assert.equal(rowQin.text, STOP.action);
  return { stage, proposed, first, rowQin };
}

/** 甲（秦舟）出门的 changes：默认仅声明给乙（全动作 saw+认出者才有资格列入 noticedBy）。 */
function stopChanges(rowQin, extra = {}) {
  return {
    ref: rowQin.ref, actor: '秦舟', location: '门外', doing: '在门外廊下站着',
    noticedBy: ['苏禾'],
    ...extra,
  };
}

/* 2.2 开头动作片段组：秦舟（甲）、苏禾（乙）；默认 reach 全见全清。 */
const NOTICE = Object.freeze({
  at: '立冬夜·初更', place: '内堂', owner: '作者口述·灯下停笔', cutoff: '初更前·手稿',
  protagonist: '秦舟', locked: ['主角只能是秦舟'], reserved: ['秦舟为何停笔留到下一回'],
  full: '把笔搁下，起身掀开帘子，走到门外廊下。',
  start: '把笔搁下',
});

function noticeBrief() {
  return {
    owner: NOTICE.owner, cutoff: NOTICE.cutoff, at: NOTICE.at, place: NOTICE.place, protagonist: NOTICE.protagonist,
    locked: [...NOTICE.locked], reserved: [...NOTICE.reserved],
    people: [
      {
        name: '秦舟',
        life: [
          { kind: 'history', basis: 'fixed', text: '秦舟在县学抄了六年旧文书。' },
          { kind: 'doing', basis: 'fixed', text: '秦舟正在灯下抄一页旧信。' },
        ],
      },
      {
        name: '苏禾',
        life: [
          { kind: 'history', basis: 'fixed', text: '苏禾在渡口替人缝补衣裳。' },
          { kind: 'doing', basis: 'fixed', text: '苏禾正在里间整理针线。' },
          { kind: 'saying', basis: 'rumor', text: '苏禾听邻人说，城外夜里有灯。', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
        ],
      },
    ],
  };
}

async function noticeFirstBeat(t) {
  const stage = await makeStage(t);
  stage.actorReply = async packet => (packet.actor === '秦舟'
    ? { outcome: 'act', text: NOTICE.full }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', noticeBrief());
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assertSuccess(first, 'rehearse');
  assert.equal(stage.starts.length, 2, '第一拍两人各一次 startActivation');
  const rowQin = first.rows.find(row => row.actor === '秦舟');
  assert.ok(rowQin !== undefined && typeof rowQin.ref === 'string');
  return { stage, proposed, first, rowQin };
}

/* 3 保留冲突组：顾川（甲）、阿菱（乙）。 */
const K_SECRET = '当票藏在夹墙里·未告知37';
const KEEP = Object.freeze({
  at: '腊八前夜·灯下', place: '染坊前院', owner: '作者口述·染坊旧事', cutoff: '腊八前一日·口述整理',
  protagonist: '顾川', locked: ['主角只能是顾川'], reserved: [K_SECRET],
  action: '把账本合上，起身走到柜前。',
  newDoing: '顾川在柜前理账。',
  question: '那张当票究竟藏在哪儿？',
  rumor: '邻人说后墙的砖是新换的。',
  family: '顾川他娘总说，夜里不许开西窗。',
  secretProbe: '当票藏在夹墙里',
});

function keepBrief() {
  return {
    owner: KEEP.owner, cutoff: KEEP.cutoff, at: KEEP.at, place: KEEP.place, protagonist: KEEP.protagonist,
    locked: [...KEEP.locked], reserved: [...KEEP.reserved],
    people: [
      {
        name: '顾川',
        life: [
          { kind: 'history', basis: 'fixed', text: '顾川在渡口替人记了十年账。' },
          { kind: 'doing', basis: 'fixed', text: '顾川正在灯下翻一本旧账。' },
          { kind: 'unknown', basis: 'unknown', text: KEEP.question },
          { kind: 'saying', basis: 'rumor', text: KEEP.rumor, heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
          { kind: 'saying', basis: 'fixed', text: KEEP.family, heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: true, belief: 'believes' },
        ],
      },
      {
        name: '阿菱',
        life: [
          { kind: 'history', basis: 'fixed', text: '阿菱在院里晾蓝布。' },
          { kind: 'doing', basis: 'fixed', text: '阿菱正在收竹竿上的布。' },
          { kind: 'unknown', basis: 'unknown', text: '新换的砖是谁砌的？' },
        ],
      },
    ],
  };
}

async function keepFirstBeat(t, options = {}) {
  const stage = await makeStage(t);
  const guReply = options.guReply ?? { outcome: 'act', text: KEEP.action };
  stage.actorReply = async packet => (packet.actor === '顾川'
    ? guReply
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', keepBrief());
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assertSuccess(first, 'rehearse');
  assert.equal(stage.starts.length, 2, '第一拍两人各一次 startActivation');
  const rowGu = first.rows.find(row => row.actor === '顾川');
  assert.ok(rowGu !== undefined && typeof rowGu.ref === 'string');
  return { stage, proposed, first, rowGu };
}

/* -------------------------------------------------------------------------- */
/* R2-1.1 授权写代次：remember→forget 后旧候选/旧许可不得复活                   */
/* -------------------------------------------------------------------------- */

test('R2-1.1① 甲首拍完成后乙 remember→forget：甲旧 ref 第二拍零新增、旧许可与候选失效；重新 propose+确认的新场正常', async t => {
  const stage = await makeStage(t);
  stage.actorReply = async packet => (packet.actor === '程砚'
    ? { outcome: 'speak', text: L.speak }
    : { outcome: 'silent', text: '' });
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', lBrief(), s1);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {}, s1);
  assertSuccess(first, 'rehearse');
  assert.equal(stage.starts.length, 2, '第一拍两人各一次');
  assert.equal(first.dispatched, 2);
  const rowA = first.rows.find(row => row.actor === '程砚');
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string');
  assert.equal(rowA.outcome, 'speak');
  assert.equal(rowA.text, L.speak);

  // 乙在另一个根会话：prepare→review→preview→remember 提交试读进度，再经作者确认 forget 清除。
  const seeded = await rememberOpeningAs(stage, s2, '乙写定的首章：雾还没有散。\n');
  assert.equal(stage.bookRows(), 1, '乙 remember 后书位应存在');
  const forgotten = await forgetOpeningAs(stage, s2);
  assert.equal(forgotten.ok, true);
  assert.equal(stage.bookRows(), 0, 'forget 后书位回到 missing；写入代次已递增');
  assert.deepEqual(stage.asksIds(), [
    'entry-scene-brief', 'entry-scene-actors', 'trial-progress-consent', 'trial-progress-forget',
  ], '作者授权记录：brief→actors→remember 同意→forget');
  assert.equal(stage.answers.length, 4);

  // 甲沿用旧 ref 发第二拍：R1 在 forget 后会把旧状态当“仍无进度”复活；R2 必须 stale 且零新增。
  const respondArgs = {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '柳青', channel: 'heard', fragment: L.speak, recognized: true }],
  };
  const stale = await stage.entry('respond', respondArgs, s1);
  assertEntryFailure(stale, { code: 'entry_scene_stale', dispatched: 2 });
  assert.equal(stage.starts.length, 2, '旧 ref 第二拍不得新增任何 startActivation');
  assert.equal(stage.prompts.length, 2, '不得新增 prompt');
  assert.equal(stale.rows, undefined, '不得返回第二拍候选');
  assert.equal(JSON.stringify(stale).includes(L.speak), false, '旧候选内容不得随回执回显');
  assert.ok(stale.message.includes('进入本地运行端 2 次'), `stale message 应带本场此前事实：${stale.message}`);
  assert.ok(stale.message.includes('宿主演员启动 2 次'), `stale message 应区分宿主启动：${stale.message}`);
  assert.ok(stale.message.includes('本次未新增派发'), `stale message 应说明本次零新增：${stale.message}`);
  assert.equal(stale.message.includes('已发出'), false, '不得再把本地进入数写成“已发出”');
  const staleRender = stage.renderEntry(respondArgs, stale);
  assert.equal(staleRender.includes(L.speak), false);

  // 旧许可（rehearse 重抽）同样失效；状态已丢，不能再借旧 ref 或旧提案继续。
  const oldPermit = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(oldPermit, { codes: ['entry_scene_stale', 'entry_scene_conflict'], noDispatched: true });
  assert.equal(stage.starts.length, 2, '旧许可不得复活派发');
  const oldAgain = await stage.entry('respond', respondArgs, s1);
  assertEntryFailure(oldAgain, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], noDispatched: true });
  assert.equal(stage.starts.length, 2);

  // 重新 propose + 作者再次确认：新场正常（第一拍 + 第二拍），书位仍为空（试演不建书位）。
  stage.queueConfirm('entry-scene-brief');
  const reproposed = await stage.entry('propose', lBrief(), s1);
  assert.equal(reproposed.ok, true, JSON.stringify(reproposed));
  assert.equal(stage.bookRows(), 0, '试演不建书位');
  stage.queueConfirm('entry-scene-actors');
  const reFirst = await stage.entry('rehearse', {}, s1);
  assertSuccess(reFirst, 'rehearse');
  assert.equal(stage.starts.length, 4, '新场第一拍新增 2 次 startActivation');
  assert.equal(reFirst.dispatched, 2, '新场 dispatched 只计本场 hostStarted');
  const newRow = reFirst.rows.find(row => row.actor === '程砚');
  assert.ok(newRow !== undefined && typeof newRow.ref === 'string');
  const reSecond = await stage.entry('respond', {
    selected: [newRow.ref],
    deliveries: [{ ref: newRow.ref, to: '柳青', channel: 'heard', fragment: L.speak, recognized: true }],
  }, s1);
  assertSuccess(reSecond, 'respond');
  assert.equal(stage.starts.length, 6, '新场第二拍新增 2 次 startActivation');
  assert.equal(reSecond.dispatched, 4);
  assert.equal(reSecond.rows.length, 2);
  assert.equal(stage.bookRows(), 0, '全程试演不建书位/不写进度');
  assert.equal(stage.host.asks.length, 6, '新场只多 brief/actors 两次作者确认，无额外重问');
  // 乙的进度仍真实存在过且已清除：resume 读不回。
  const resumed = await stage.progress('resume', {}, s2);
  assert.equal(resumed.ok, false, 'forget 后进度确实缺失');
});

test('R2-1.1② 乙只 remember 未 clear：旧 ref/旧许可立即失效、零新增；forget 后仍不复活，新场正常', async t => {
  const stage = await makeStage(t);
  stage.actorReply = async packet => (packet.actor === '程砚'
    ? { outcome: 'speak', text: L.speak }
    : { outcome: 'silent', text: '' });
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', lBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {}, s1);
  assertSuccess(first, 'rehearse');
  const rowA = first.rows.find(row => row.actor === '程砚');
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string');
  assert.equal(stage.starts.length, 2);

  // 乙只 remember、不 clear：书位存在 → 旧授权/候选此时已失效（R1 与 R2 都应如此）。
  await rememberOpeningAs(stage, s2, '乙先记下的首章：霜还没落。\n');
  assert.equal(stage.bookRows(), 1);
  const respondArgs = {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '柳青', channel: 'heard', fragment: L.speak, recognized: true }],
  };
  const staleWhileBook = await stage.entry('respond', respondArgs, s1);
  assertEntryFailure(staleWhileBook, { code: 'entry_scene_stale', dispatched: 2 });
  assert.equal(stage.starts.length, 2, '未 clear 时旧 ref 也不得新增派发');
  assert.ok(staleWhileBook.message.includes('进入本地运行端 2 次'), `message 应带本场此前事实：${staleWhileBook.message}`);
  assert.ok(staleWhileBook.message.includes('宿主演员启动 2 次'));
  assert.equal(staleWhileBook.message.includes('已发出'), false);
  const oldPermit = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(oldPermit, { codes: ['entry_scene_stale', 'entry_scene_conflict'], noDispatched: true });
  assert.equal(stage.starts.length, 2);

  // 之后才 forget：书位回到 missing，旧 ref/旧许可仍不得复活。
  await forgetOpeningAs(stage, s2);
  assert.equal(stage.bookRows(), 0);
  const afterForget = await stage.entry('respond', respondArgs, s1);
  assertEntryFailure(afterForget, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], noDispatched: true });
  assert.equal(stage.starts.length, 2, 'forget 后旧 ref 仍零新增');
  assert.equal((await stage.entry('rehearse', {}, s1)).ok, false);
  assert.equal(stage.starts.length, 2);

  // 正例：重新 propose + 确认后新场第一拍正常。
  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', lBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const reFirst = await stage.entry('rehearse', {}, s1);
  assertSuccess(reFirst, 'rehearse');
  assert.equal(stage.starts.length, 4);
  assert.equal(reFirst.dispatched, 2);
  assert.equal(stage.bookRows(), 0);
});

test('R2-1.1③ 别的项目不受本项目 remember→forget 影响：另一项目旧 ref 仍可正常第二拍', async t => {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, 'other-project'), { recursive: true });
  const s1 = stage.agent('s1');
  const s3 = stage.agent('s3');
  stage.actorReply = async packet => (packet.actor === '程砚'
    ? { outcome: 'speak', text: L.speak }
    : { outcome: 'silent', text: '' });
  const otherArgs = { projectDir: 'other-project' };

  // 另一项目（other-project）第一拍。
  stage.queueConfirm('entry-scene-brief');
  const oProposed = await stage.entry('propose', { ...lBrief(), ...otherArgs }, s3);
  assert.equal(oProposed.ok, true, JSON.stringify(oProposed));
  stage.queueConfirm('entry-scene-actors');
  const oFirst = await stage.entry('rehearse', otherArgs, s3);
  assertSuccess(oFirst, 'rehearse');
  const oRowA = oFirst.rows.find(row => row.actor === '程砚');
  assert.ok(oRowA !== undefined && typeof oRowA.ref === 'string');

  // 本项目第一拍。
  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', lBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {}, s1);
  assertSuccess(first, 'rehearse');
  const rowA = first.rows.find(row => row.actor === '程砚');
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string');
  assert.equal(stage.starts.length, 4, '两个项目各 2 次第一拍 startActivation');

  // 本项目：乙 remember→forget（只影响本项目 identity 的写代次）。
  await rememberOpeningAs(stage, stage.agent('s2'), '本项目首章：檐下的冰。\n');
  await forgetOpeningAs(stage, stage.agent('s2'));
  assert.equal(stage.bookRows(), 0);

  // 本项目旧 ref 失效（零新增）。
  const stale = await stage.entry('respond', {
    selected: [rowA.ref],
    deliveries: [{ ref: rowA.ref, to: '柳青', channel: 'heard', fragment: L.speak, recognized: true }],
  }, s1);
  assertEntryFailure(stale, { code: 'entry_scene_stale', dispatched: 2 });
  assert.equal(stage.starts.length, 4);

  // 另一项目：旧 ref 仍可正常发第二拍（不受本项目写代次影响）。
  const oSecond = await stage.entry('respond', {
    ...otherArgs,
    selected: [oRowA.ref],
    deliveries: [{ ref: oRowA.ref, to: '柳青', channel: 'heard', fragment: L.speak, recognized: true }],
  }, s3);
  assertSuccess(oSecond, 'respond');
  assert.equal(stage.starts.length, 6, '另一项目第二拍正常新增 2 次 startActivation');
  assert.equal(oSecond.dispatched, 4, '另一项目自身 dispatched 累计 4');
  assert.equal(oSecond.rows.length, 2);
  assert.equal(stage.starts[4].actor, '程砚');
  assert.equal(stage.starts[5].actor, '柳青');
  assert.equal(stage.bookRows(), 0, '另一项目始终无试读进度');
});

/* -------------------------------------------------------------------------- */
/* R2-1.2 原生启动门：resolveCallConfig 挂起期间失效不得 startActivation        */
/* -------------------------------------------------------------------------- */

test('R2-1.2① 原生 resolveCallConfig 挂起期间乙 remember 提交后放行：0 次 startActivation/0 prompt，旧回包不采用，message 准确', async t => {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const enterResolve = Promise.withResolvers();
  const releaseResolve = Promise.withResolvers();
  stage.resolveBehavior = async (config) => {
    enterResolve.resolve();
    await releaseResolve.promise;
    return { ...config };
  };
  // 若越权启动，这个“旧回包”会被返回；必须不被采用、不出现。
  stage.actorReply = async () => ({ outcome: 'speak', text: SINGLE.staleReply });

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', singleBrief(), s1);
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await enterResolve.promise;
  assert.equal(stage.resolveCalls.length, 1, '应恰进入一次 resolveCallConfig');
  assert.equal(stage.starts.length, 0, '配置未解析完前不得 startActivation');

  // 乙根会话在配置解析挂起期间完成 remember 提交（书位/写代次真正变化）。
  await rememberOpeningAs(stage, s2, '乙在配置解析挂起时写定的首章：灯还亮着。\n');
  assert.equal(stage.bookRows(), 1, 'remember 提交完成');

  // 放行 resolveCallConfig：此时授权已知失效，原生适配器必须复核 canStart 后零启动。
  releaseResolve.resolve();
  const result = await pending;
  assertEntryFailure(result, { codes: ['entry_scene_stale'], noDispatched: true });
  assert.equal(stage.starts.length, 0, '最终宿主 startActivation 必须为 0');
  assert.equal(stage.prompts.length, 0, '发送/prompt 必须为 0');
  assert.equal(stage.replies.length, 0, '没有启动就不得有旧回包');
  assert.equal(result.rows, undefined, '不得返回候选行');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  for (const token of [SINGLE.staleReply, '旧回包']) {
    assert.equal(JSON.stringify(result).includes(token), false, `回执不得含旧回包：${token}`);
    assert.equal(rendered.includes(token), false, `render 不得含旧回包：${token}`);
  }
  // message 必须把事实说清：本地进入 1 次、宿主启动 0 次（未发送）、实际计费未知。
  assert.ok(result.message.includes('进入本地运行端 1 次'), `应写本地运行端进入次数：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 0 次（未发送）'), `应写宿主未启动未发送：${result.message}`);
  assert.ok(result.message.includes('实际计费未知'), `应写计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, '配置已失败时不得写“已发出”');
  assert.equal(rendered.includes('已发出'), false, 'render 同样不得写“已发出”');

  // 旧授权不得复活：本次零新增后，旧提案/旧 ref 均不可用。
  const afterRespond = await stage.entry('respond', { selected: ['ref-guess'], deliveries: [] }, s1);
  assertEntryFailure(afterRespond, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], noDispatched: true });
  const afterRehearse = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(afterRehearse, { codes: ['entry_scene_stale', 'entry_scene_conflict'], noDispatched: true });
  assert.equal(stage.starts.length, 0, '失效后不得补发');
  assert.equal(stage.resolveCalls.length, 1, '不得重新尝试配置解析');
  assert.equal(stage.bookRows(), 1, '乙的 remember 进度仍在');
  const resumed = await stage.progress('resume', {}, s2);
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
});

test('R2-1.2② 已确认启动的在途演员仍如实计数：迟到回包作废、dispatched=1、无候选、不能继续', async t => {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const replyGate = Promise.withResolvers();
  const lateText = '迟到回包不应采用·r2-1.2b';
  stage.actorReply = async () => {
    await replyGate.promise;
    return { outcome: 'speak', text: lateText };
  };

  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', singleBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  // 等到宿主 startActivation 已发出并完成（started），演员回包仍挂起。
  await stage.waitForStarts(1);
  await tick();
  await tick();
  assert.equal(stage.starts.length, 1);
  assert.equal(stage.prompts.length, 1);

  // 回包未到之前，乙 remember 提交：已真正启动的这次仍必须计数。
  await rememberOpeningAs(stage, s2, '乙在迟到回包前写定的首章：霜重了。\n');
  assert.equal(stage.bookRows(), 1);
  replyGate.resolve();
  const result = await pending;
  assertEntryFailure(result, { code: 'entry_scene_stale', dispatched: 1 });
  assert.equal(stage.starts.length, 1, '已启动计入，且不得再补发');
  assert.equal(result.rows, undefined, '迟到回包不得作为候选返回');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.equal(JSON.stringify(result).includes(lateText), false, '迟到回包内容不得随回执回显');
  assert.equal(rendered.includes(lateText), false, '迟到回包内容不得进入 render');
  // 已确认启动 → message 必须写宿主启动 1 次并保留发送/计费未知，不能写成“已发出 1 次调用”。
  assert.ok(result.message.includes('进入本地运行端 1 次'), result.message);
  assert.ok(result.message.includes('宿主演员启动 1 次'), `应写已确认的宿主启动次数：${result.message}`);
  assert.ok(result.message.includes('宿主实际发送回执与计费未知'), `应写发送回执与计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, '不得写“已发出”');
  assert.equal(result.message.includes('1 次调用'), false, '不得把本地进入或宿主启动写成“调用”');

  // 后续不得开第二拍或重抽。
  const before = stage.starts.length;
  const respond = await stage.entry('respond', { selected: ['ref-guess'], deliveries: [] }, s1);
  assertEntryFailure(respond, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], noDispatched: true });
  const rehearse = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(rehearse, { codes: ['entry_scene_stale', 'entry_scene_conflict'], noDispatched: true });
  assert.equal(stage.starts.length, before, '旧候选/旧授权失效后不得再派发');
  assert.equal(stage.prompts.length, 1);
});

/* -------------------------------------------------------------------------- */
/* R2-1.3 配置解析失败与回执事实                                                */
/* -------------------------------------------------------------------------- */

test('R2-1.3① 单人普通配置解析失败：ok:true rows:[failed]，dispatched=0；dispatch 事实与 render 区分本地进入/宿主未启动/计费未知', async t => {
  const stage = await makeStage(t);
  stage.resolveBehavior = async () => { throw new Error('CONFIG_RESOLVE_FAIL_R2_1'); };

  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', singleBrief())).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const result = await stage.entry('rehearse');
  // 既有 row 语义：普通配置失败且授权仍有效 → 仍为 ok:true 的 failed 行（不破坏旧 98 形状）。
  assertSuccess(result, 'rehearse');
  assert.deepEqual(result.rows, [{ actor: '周衡', state: 'failed' }], '配置解析失败应落 failed 行，不是候选/沉默');
  assert.equal(stage.starts.length, 0, '宿主 startActivation 必须为 0');
  assert.equal(stage.prompts.length, 0, 'prompt/发送必须为 0');
  assert.equal(stage.resolveCalls.length, 1, '本地运行端确实进入了一次配置解析');
  const dispatch = assertDispatch(result, {
    runtimeEntered: 1, hostStartAttempts: 0, hostStarted: 0, hostStartUnknown: 0,
    hostSend: 'not-sent', billed: 'unknown',
  }, '配置失败');
  assert.equal(dispatch.runtimeEntered, 1, '本地进入 1 次与宿主 0 次必须分开');
  assert.equal(result.dispatched, 0, '旧 dispatched 字段不得再拿本地 run 次数充数');

  const args = { action: 'rehearse' };
  const rendered = stage.renderEntry(args, result);
  assert.ok(rendered.includes('调用事实：进入本地运行端 1 次；宿主演员启动 0 次（未发送）；实际计费未知'),
    `render 必须清楚区分本地进入/宿主未启动未发送/计费未知：${rendered}`);
  for (const surface of [JSON.stringify(result), rendered]) {
    assert.equal(surface.includes('已发出'), false, 'JSON 与 render 都不得写“已发出”');
    assert.equal(surface.includes('1 次调用'), false, 'JSON 与 render 都不得把本地进入写成调用次数');
  }
  assert.ok(rendered.includes('周衡：failed'), '作者可见 render 仍应如实显示 failed 行');
  assert.equal(rendered.includes(SINGLE.staleReply), false);
});

test('R2-1.3② 单人 resolveCallConfig 挂起期间乙 remember 后配置解析失败：失败回执 stale，message 区分本地进入/宿主未启动未发送/计费未知，无 dispatched', async t => {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const enterResolve = Promise.withResolvers();
  const releaseResolve = Promise.withResolvers();
  stage.resolveBehavior = async () => {
    enterResolve.resolve();
    await releaseResolve.promise;
    throw new Error('CONFIG_RESOLVE_FAIL_AFTER_REMEMBER_R2_1');
  };
  stage.actorReply = async () => ({ outcome: 'speak', text: SINGLE.staleReply });

  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', singleBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await enterResolve.promise;
  await rememberOpeningAs(stage, s2, '乙在配置解析挂起时写定的首章：雨停了。\n');
  assert.equal(stage.bookRows(), 1);
  releaseResolve.resolve();
  const result = await pending;

  assertEntryFailure(result, { code: 'entry_scene_stale', noDispatched: true });
  assert.equal(stage.starts.length, 0, '宿主 startActivation 必须为 0');
  assert.equal(stage.prompts.length, 0, 'prompt/发送必须为 0');
  assert.equal(stage.resolveCalls.length, 1, '本地运行端进入 1 次');
  assert.equal(result.rows, undefined, '不得返回任何候选或 failed 行');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  // 1.3 复现原文：旧文案按本地 run 写“已发出 1 次调用”；新文案必须准确区分。
  assert.ok(result.message.includes('进入本地运行端 1 次'), `message 应写本地进入：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 0 次（未发送）'), `message 应写宿主未启动未发送：${result.message}`);
  assert.ok(result.message.includes('实际计费未知'), `message 应写计费未知：${result.message}`);
  for (const surface of [JSON.stringify(result), rendered]) {
    assert.equal(surface.includes('已发出'), false, 'JSON 与 render 都不得再写“已发出”');
    assert.equal(surface.includes('1 次调用'), false, 'JSON 与 render 都不得写“1 次调用”');
  }
  for (const token of [SINGLE.staleReply, '旧回包']) {
    assert.equal(JSON.stringify(result).includes(token), false);
    assert.equal(rendered.includes(token), false);
  }
  // 旧许可失效：不得重抽/补发。
  const retry = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(retry, { codes: ['entry_scene_stale', 'entry_scene_conflict'], noDispatched: true });
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.resolveCalls.length, 1);
});

test('R2-1.3③ 单人正常两拍成功：dispatch 事实按累计 hostStarted；重复 rehearse/respond 不新增不重抽', async t => {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  stage.actorReply = async () => ({ outcome: 'speak', text: SINGLE.speak });

  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', singleBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {}, s1);
  assertSuccess(first, 'rehearse');
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].state, 'candidate');
  assert.equal(first.rows[0].text, SINGLE.speak);
  assert.equal(first.rows[0].actor, '周衡');
  assert.equal(stage.starts.length, 1, '正常一人成功：startActivation 1 次');
  assert.equal(stage.prompts.length, 1);
  assertDispatch(first, {
    runtimeEntered: 1, hostStartAttempts: 1, hostStarted: 1, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  }, '首拍');
  assert.equal(first.dispatched, 1);
  const firstRender = stage.renderEntry({ action: 'rehearse' }, first);
  assert.ok(firstRender.includes('调用事实：进入本地运行端 1 次；宿主演员启动 1 次；宿主实际发送回执与计费未知'),
    `成功 render 应写调用事实：${firstRender}`);
  assert.equal(firstRender.includes('已发出'), false, '成功 render 不得写“已发出”');

  // 重复 rehearse：冲突、零新增，dispatched 仍如实为本场 hostStarted=1。
  const dupRehearse = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(dupRehearse, { code: 'entry_scene_conflict', dispatched: 1 });
  assert.equal(stage.starts.length, 1, '重复 rehearse 不得新增 startActivation');
  assert.equal(stage.prompts.length, 1);
  assert.equal(dupRehearse.rows, undefined);
  assert.equal(JSON.stringify(dupRehearse).includes(SINGLE.speak), false, '重复操作不得回显候选');
  assert.equal(dupRehearse.message.includes('已发出'), false);

  // 正常第二拍（单人、无转送）：累计 dispatch 事实 2/2/2。
  const second = await stage.entry('respond', { selected: [first.rows[0].ref], deliveries: [] }, s1);
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 2, '第二拍再启动 1 次');
  assert.equal(second.rows.length, 1);
  assertDispatch(second, {
    runtimeEntered: 2, hostStartAttempts: 2, hostStarted: 2, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  }, '第二拍');
  assert.equal(second.dispatched, 2);
  const secondRender = stage.renderEntry({ action: 'respond' }, second);
  assert.ok(secondRender.includes('调用事实：进入本地运行端 2 次；宿主演员启动 2 次；宿主实际发送回执与计费未知'),
    `第二拍成功 render 应写累计调用事实：${secondRender}`);

  // 重复 respond / 事后 rehearse：冲突、零新增、dispatched 仍 2。
  const dupRespond = await stage.entry('respond', { selected: [first.rows[0].ref], deliveries: [] }, s1);
  assertEntryFailure(dupRespond, { code: 'entry_scene_conflict', dispatched: 2 });
  assert.equal(stage.starts.length, 2, '重复 respond 不得再派');
  assert.equal(stage.prompts.length, 2);
  assert.equal(dupRespond.rows, undefined);
  const afterRehearse = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(afterRehearse, { codes: ['entry_scene_conflict', 'entry_scene_stale'], dispatched: 2 });
  assert.equal(stage.starts.length, 2);
  assert.equal(stage.bookRows(), 0, '全程不建书位');
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-actors'], '只有 brief/actors 两次授权');
});

test('R2-1.3④ 单人第一拍在途取消：不虚增不归零、message 区分本地进入/宿主已启动/发送计费未知，不能重抽', async t => {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  const replyGate = Promise.withResolvers();
  const lateText = '取消后不应采用·r2-1.3c';
  stage.actorReply = async () => {
    await replyGate.promise;
    return { outcome: 'speak', text: lateText };
  };
  stage.queueConfirm('entry-scene-brief');
  assert.equal((await stage.entry('propose', singleBrief(), s1)).ok, true);
  stage.queueConfirm('entry-scene-actors');

  const controller = new AbortController();
  const pending = stage.raw(ENTRY, { action: 'rehearse' }, { signal: controller.signal, agent: s1 });
  await stage.waitForStarts(1);
  await tick();
  await tick();
  controller.abort();
  const result = await pending;
  assertEntryFailure(result, { codes: ['entry_scene_declined'], dispatched: 1 });
  assert.equal(stage.starts.length, 1, '在途取消不虚增 startActivation');
  assert.equal(result.rows, undefined, '取消不得返回候选行');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.ok(result.message.includes('进入本地运行端 1 次'), `message 应写本地进入：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 1 次'), `message 应写已确认的宿主启动：${result.message}`);
  assert.ok(result.message.includes('宿主实际发送回执与计费未知'), `message 应写发送回执与计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, '取消文案不得写“已发出”');
  assert.equal(JSON.stringify(result).includes(lateText), false);
  assert.equal(rendered.includes(lateText), false);

  // 迟到回包放行后也不得被采用（已取消、无候选）。
  replyGate.resolve();
  await tick();
  await tick();
  assert.equal(stage.starts.length, 1);
  const retry = await stage.entry('rehearse', {}, s1);
  assertEntryFailure(retry, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], noDispatched: true });
  const retryRespond = await stage.entry('respond', { selected: ['ref-guess'], deliveries: [] }, s1);
  assertEntryFailure(retryRespond, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], noDispatched: true });
  assert.equal(stage.starts.length, 1, '取消后不得重抽/补发');
  assert.equal(stage.prompts.length, 1);
});

/* -------------------------------------------------------------------------- */
/* R2-2.1 人物视听：audible 不把未识别者的名字/存在交给对方                     */
/* -------------------------------------------------------------------------- */

test('R2-2.1① 乙未见未识丙但 hearing partial：甲 changes 后乙整份最终请求不含丙真名/存在，audible 只列已知且门外甲仍可听', async t => {
  const { stage, rowQin } = await stopFirstBeat(t, { reach: STOP_REACH_PARTIAL });
  const second = await stage.entry('respond', {
    selected: [rowQin.ref],
    deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: STOP.action, recognized: true }],
    changes: [stopChanges(rowQin)],
  });
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 6, '第二拍三人各一次');
  assert.equal(second.dispatched, 6);

  const he = startCall(stage, '苏禾', 1);
  checkStartPromptMatchesPacket(he);
  assert.equal(he.packet.actor, '苏禾');
  assert.equal(he.packet.situation.location, '内堂');
  assert.deepEqual(he.packet.situation.present, [], '乙注意到了甲离开，present 不再列甲');
  assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }]);
  assert.deepEqual(he.packet.perceived, [{ channel: 'saw', fragment: STOP.action, recognizedFrom: '秦舟' }]);
  assert.deepEqual(he.packet.situation.audible, ['秦舟'],
    '乙在变化后只对已识得的门外甲可听；物理 partial 的陆隐未识得，不得进 audible');

  // 整份最终请求（packet + 完整 prompt）不得出现丙的姓名、经历或来历。
  const packetJson = JSON.stringify(he.packet);
  for (const token of ['陆隐', '看守夜仓', '廊下听雨', '夜仓']) {
    assert.equal(packetJson.includes(token), false, `乙 packet 不得出现丙：${token}`);
    assert.equal(he.prompt.includes(token), false, `乙完整 prompt 不得出现丙：${token}`);
  }
  assert.ok(he.prompt.includes('"audible": ['), '完整 prompt 应含可听名单字段');
  assert.equal(he.prompt.includes('"陆隐"'), false, '完整 prompt 的可听名单不得列丙');
  assert.equal(he.packet.situation.audible.includes('陆隐'), false);

  // 对照：同一场甲的请求里，甲确实认识丙（变化前看见过），名字仍可保留；过滤按人而非全局删名。
  const jia = startCall(stage, '秦舟', 1);
  assert.ok(jia.packet.situation.audible.includes('陆隐'), '甲原本就看得见/认得的陆隐不应被一起抹掉');
  assert.ok(jia.packet.situation.audible.includes('苏禾'));
  // 丙的请求未获得任何未告知的信息；也没有把甲的变化告诉丙。
  const bing = startCall(stage, '陆隐', 1);
  assert.equal(Object.hasOwn(bing.packet.situation, 'noticedChanges'), false);
  assert.equal(Object.hasOwn(bing.packet.situation, 'audible'), true);
  assert.equal(bing.packet.situation.audible.includes('苏禾'), false);

  assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-actors'], '第二拍不额外问作者');
});

test('R2-2.1② 实际听见丙的半句片段：perceived/片段保留、不补来源；audible 仍不冒丙名', async t => {
  const { stage, first } = await stopFirstBeat(t, { reach: STOP_REACH_PARTIAL, luSpeaks: true });
  const rowQin = first.rows.find(row => row.actor === '秦舟');
  const rowLu = first.rows.find(row => row.actor === '陆隐');
  assert.equal(rowLu.state, 'candidate');
  assert.equal(rowLu.outcome, 'speak');
  assert.equal(rowLu.text, STOP.luText);

  const second = await stage.entry('respond', {
    selected: [rowQin.ref, rowLu.ref],
    deliveries: [
      { ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: STOP.action, recognized: true },
      { ref: rowLu.ref, to: '苏禾', channel: 'half_heard', fragment: STOP.luHalf },
    ],
    changes: [stopChanges(rowQin)],
  });
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 6);

  const he = startCall(stage, '苏禾', 1);
  assert.equal(he.packet.perceived.length, 2);
  const saw = he.packet.perceived.find(item => item.channel === 'saw');
  const half = he.packet.perceived.find(item => item.channel === 'half_heard');
  assert.deepEqual(saw, { channel: 'saw', fragment: STOP.action, recognizedFrom: '秦舟' });
  assert.equal(half.fragment, STOP.luHalf, '实际听见的半句片段必须原样保留');
  assert.equal(Object.hasOwn(half, 'recognizedFrom'), false, '半听不得补来源/认源');
  assert.equal(he.prompt.includes(STOP.luHalf), true, '完整 prompt 必须含实际听见的半句');
  assert.equal(he.prompt.includes(STOP.luText), false, '半听不得补成整句');
  assert.equal(he.prompt.includes('陆隐'), false, '实际听见片段不得带出丙的姓名');
  assert.equal(JSON.stringify(he.packet).includes('陆隐'), false);

  assert.deepEqual(he.packet.situation.audible, ['秦舟'],
    '半听没有补来源/认源，丙仍不算“有根据认识”，不得借 partial 冒名进 audible');
  assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }]);
});

test('R2-2.1③ 确有根据认源（heard recognized）：丙进乙的 perceived/audible/prompt；已知门外甲仍保留', async t => {
  const { stage, first } = await stopFirstBeat(t, { reach: STOP_REACH_CLEAR, luSpeaks: true });
  const rowQin = first.rows.find(row => row.actor === '秦舟');
  const rowLu = first.rows.find(row => row.actor === '陆隐');
  const second = await stage.entry('respond', {
    selected: [rowQin.ref, rowLu.ref],
    deliveries: [
      { ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: STOP.action, recognized: true },
      { ref: rowLu.ref, to: '苏禾', channel: 'heard', fragment: STOP.luText, recognized: true },
    ],
    changes: [stopChanges(rowQin)],
  });
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 6);

  const he = startCall(stage, '苏禾', 1);
  const heard = he.packet.perceived.find(item => item.channel === 'heard');
  assert.deepEqual(heard, { channel: 'heard', fragment: STOP.luText, recognizedFrom: '陆隐' });
  assert.deepEqual(he.packet.situation.audible, ['秦舟', '陆隐'],
    '本次已核 recognizedFrom 的丙应可进 audible；已识得的门外甲仍保留');
  assert.equal(he.prompt.includes('陆隐'), true, '认源后丙的姓名可进乙的完整 prompt');
  assert.equal(he.prompt.includes(STOP.luText), true);
  assert.equal(he.prompt.includes(STOP.luHalf), true);
  assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }]);
});

test('R2-2.1④ 未声明变化时没有 audible；丙不可闻时乙请求里没有丙（已知门外甲仍可听）', async t => {
  // (a) 未声明变化：旧行为，无 audible/noticedChanges 字段。
  {
    const { stage, rowQin } = await stopFirstBeat(t, { reach: STOP_REACH_PARTIAL });
    const second = await stage.entry('respond', {
      selected: [rowQin.ref],
      deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: STOP.action, recognized: true }],
    });
    assertSuccess(second, 'respond');
    const he = startCall(stage, '苏禾', 1);
    assert.equal(Object.hasOwn(he.packet.situation, 'audible'), false, '未声明变化不得出现 audible');
    assert.equal(Object.hasOwn(he.packet.situation, 'noticedChanges'), false, '未声明变化不得出现 noticedChanges');
    assert.deepEqual(he.packet.situation.present, ['秦舟'], '未声明变化 present 照旧');
    assert.equal(JSON.stringify(he.packet).includes('陆隐'), false);
    assert.equal(he.prompt.includes('陆隐'), false);
  }

  // (b) 丙不可闻（hearing none）：即使甲变化、乙可听门外甲，也不得出现丙。
  {
    const { stage, rowQin } = await stopFirstBeat(t, { reach: STOP_REACH_NONE });
    const second = await stage.entry('respond', {
      selected: [rowQin.ref],
      deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: STOP.action, recognized: true }],
      changes: [stopChanges(rowQin)],
    });
    assertSuccess(second, 'respond');
    const he = startCall(stage, '苏禾', 1);
    assert.deepEqual(he.packet.situation.audible, ['秦舟'],
      '丙不可闻时 audible 只列已识得且可闻的门外甲');
    assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }]);
    assert.equal(JSON.stringify(he.packet).includes('陆隐'), false);
    assert.equal(he.prompt.includes('陆隐'), false);
    assert.ok(he.prompt.includes('"audible": ['), '完整 prompt 应含可听名单字段');
  }
});

/* -------------------------------------------------------------------------- */
/* R2-2.2 noticedBy：省略=不通知任何 saw 接收者；显式才可知道                   */
/* -------------------------------------------------------------------------- */

test('R2-2.2① 乙只收开头动作片段并认出人、未声明 noticedBy：乙最终请求无甲的完整链，present 不被更新', async t => {
  const { stage, rowQin } = await noticeFirstBeat(t);
  const second = await stage.entry('respond', {
    selected: [rowQin.ref],
    deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: NOTICE.start, recognized: true }],
    changes: [{ ref: rowQin.ref, actor: '秦舟', location: '门外', doing: '站在门外廊下' }],
  });
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 4, '第二拍两人各一次 startActivation');
  assert.equal(second.dispatched, 4);

  const he = startCall(stage, '苏禾', 1);
  checkStartPromptMatchesPacket(he);
  assert.equal(he.packet.situation.location, '内堂', '乙本人位置不变');
  assert.deepEqual(he.packet.situation.present, ['秦舟'], '未声明 noticedBy：乙的 present 保持首拍原值，不被更新');
  assert.equal(Object.hasOwn(he.packet.situation, 'noticedChanges'), false,
    '未声明 noticedBy：乙不得收到 noticedChanges（姓名/起点/终点完整链）');
  assert.deepEqual(he.packet.perceived, [{ channel: 'saw', fragment: NOTICE.start, recognizedFrom: '秦舟' }],
    '乙只收开头动作片段，但认出人（recognizedFrom 保留）');

  // 乙的整份最终请求不得出现“秦舟：内堂→门外”的完整链，也不得知道终点/后面的动作。
  const rawPacket = JSON.stringify(he.packet);
  for (const token of ['门外', '廊下', '掀开帘子', '走到门外']) {
    assert.equal(rawPacket.includes(token), false, `乙 packet 不得知道终点/后半段：${token}`);
    assert.equal(he.prompt.includes(token), false, `乙完整 prompt 不得知道终点/后半段：${token}`);
  }
  assert.equal(rawPacket.includes('"from":"内堂"'), false, '不得把起点+终点变化链交给未注意的乙');
  assert.equal(rawPacket.includes('"to":"门外"'), false);
  assert.equal(he.prompt.includes(NOTICE.start), true, '已收到的开头片段应保留');
  assert.equal(he.prompt.includes(NOTICE.full), false, '未转送的后半段不得出现');
  assert.equal(he.prompt.includes('秦舟'), true, '认出人后的姓名可来自 perceived/audible，不是完整变化链');

  // 对照：甲自己知道自己的变化（变化确实成立，不是没发生）。
  const jia = startCall(stage, '秦舟', 1);
  assert.deepEqual(jia.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }]);
  assert.equal(jia.packet.situation.location, '门外');
});

test('R2-2.2② 显式 noticedBy 正例：看全并认出的乙可知道去向；只收开头片段不能列入 noticedBy', async t => {
  // (a) 正例：完整动作 saw + 认出 → 显式 noticedBy 才通知。
  {
    const { stage, rowQin } = await noticeFirstBeat(t);
    const second = await stage.entry('respond', {
      selected: [rowQin.ref],
      deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: NOTICE.full, recognized: true }],
      changes: [{ ref: rowQin.ref, actor: '秦舟', location: '门外', doing: '站在门外廊下', noticedBy: ['苏禾'] }],
    });
    assertSuccess(second, 'respond');
    const he = startCall(stage, '苏禾', 1);
    assert.deepEqual(he.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }],
      '显式 noticedBy 且看全+认出 → 乙可知道变化链');
    assert.deepEqual(he.packet.situation.present, [], '乙知道甲离开：present 移除甲');
    assert.equal(he.packet.situation.location, '内堂');
    assert.deepEqual(he.packet.perceived, [{ channel: 'saw', fragment: NOTICE.full, recognizedFrom: '秦舟' }]);
    assert.equal(he.prompt.includes('门外'), true, '显式正例的完整 prompt 应含去向');
    assert.equal(he.prompt.includes('"noticedChanges"'), true);
  }

  // (b) 只收开头片段 + 认出，却想列入 noticedBy：不是“看全已注意到”，必须拒绝、零新增。
  {
    const { stage, rowQin } = await noticeFirstBeat(t);
    const blocked = await stage.entry('respond', {
      selected: [rowQin.ref],
      deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: NOTICE.start, recognized: true }],
      changes: [{ ref: rowQin.ref, actor: '秦舟', location: '门外', doing: '站在门外廊下', noticedBy: ['苏禾'] }],
    });
    assertEntryFailure(blocked, { codes: ['entry_scene_stale', 'entry_scene_invalid', 'entry_scene_conflict'] });
    assert.equal(stage.starts.length, 2, '只收开头片段不得列入 noticedBy：不得派第二拍');
    assert.equal(blocked.rows, undefined);
    for (const prompt of stage.prompts) {
      for (const token of ['门外', '廊下']) assert.equal(prompt.includes(token), false);
    }
    // 已消耗本场 respond，不能重抽。
    const retry = await stage.entry('respond', {
      selected: [rowQin.ref],
      deliveries: [],
      changes: [{ ref: rowQin.ref, actor: '秦舟', location: '门外', noticedBy: ['苏禾'] }],
    });
    assertEntryFailure(retry, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'] });
    assert.equal(stage.starts.length, 2);
  }
});

test('R2-2.2③ 未注意不强报：显式 noticedBy:[] 与省略一样不更新 present、无变化链', async t => {
  const { stage, rowQin } = await noticeFirstBeat(t);
  const second = await stage.entry('respond', {
    selected: [rowQin.ref],
    deliveries: [{ ref: rowQin.ref, to: '苏禾', channel: 'saw', fragment: NOTICE.full, recognized: true }],
    changes: [{ ref: rowQin.ref, actor: '秦舟', location: '门外', doing: '站在门外廊下', noticedBy: [] }],
  });
  assertSuccess(second, 'respond');
  const he = startCall(stage, '苏禾', 1);
  assert.deepEqual(he.packet.situation.present, ['秦舟'], 'noticedBy:[] 不更新 present');
  assert.equal(Object.hasOwn(he.packet.situation, 'noticedChanges'), false);
  assert.equal(JSON.stringify(he.packet.situation).includes('门外'), false, '不得把去向写入未注意者的 situation');
  // 乙确实亲眼看全了动作（perceived 保留）；但没声明 noticedBy，就不产生变化链。
  assert.deepEqual(he.packet.perceived, [{ channel: 'saw', fragment: NOTICE.full, recognizedFrom: '秦舟' }]);
  // 即使亲眼看到全动作，也不能靠中文关键词（“出去/门外”）猜出“注意到”。
  const jia = startCall(stage, '秦舟', 1);
  assert.deepEqual(jia.packet.situation.noticedChanges, [{ actor: '秦舟', from: '内堂', to: '门外' }]);
});

/* -------------------------------------------------------------------------- */
/* R2-3 第二拍 changes.doing 与保留答案冲突                                     */
/* -------------------------------------------------------------------------- */

test('R2-3① 保留答案误填 changes.doing（相等/包含）或 location：拒绝第二拍、零新增、不回显不送给本人，不能重抽', async t => {
  // (a) changes.doing 与 reserved 完全相同。
  {
    const { stage, rowGu } = await keepFirstBeat(t);
    const args = {
      selected: [rowGu.ref],
      deliveries: [],
      changes: [{ ref: rowGu.ref, actor: '顾川', doing: K_SECRET }],
    };
    const result = await stage.entry('respond', args);
    assertEntryFailure(result, { code: 'entry_scene_conflict', dispatched: 2 });
    assert.equal(stage.starts.length, 2, '冲突必须零新增 startActivation：保留答案不得送给本人');
    assert.equal(stage.prompts.length, 2, '冲突不得产生新 prompt');
    assert.equal(result.rows, undefined, '不得返回任何第二拍候选');
    assertNoEcho(stage, args, result, [K_SECRET, KEEP.secretProbe, '夹墙', '未告知37'], 'doing 相同冲突');
    assert.equal(stage.prompts.some(prompt => prompt.includes(K_SECRET)), false,
      '任何已发 prompt（含第一拍）都不得含保留答案');
    // 已消耗本场 respond：不能换一个合法 doing 重抽。
    const retry = await stage.entry('respond', {
      selected: [rowGu.ref], deliveries: [], changes: [{ ref: rowGu.ref, actor: '顾川', doing: KEEP.newDoing }],
    });
    assertEntryFailure(retry, { codes: ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'] });
    assert.equal(stage.starts.length, 2, '冲突后不得重抽');
  }

  // (b) changes.doing 含整条 reserved（较短一方 ≥4 码点且被包含）。
  {
    const { stage, rowGu } = await keepFirstBeat(t);
    const probe = `顾川忽然想起${K_SECRET}这个说法。`;
    const args = {
      selected: [rowGu.ref],
      deliveries: [],
      changes: [{ ref: rowGu.ref, actor: '顾川', doing: probe }],
    };
    const result = await stage.entry('respond', args);
    assertEntryFailure(result, { code: 'entry_scene_conflict', dispatched: 2 });
    assert.equal(stage.starts.length, 2, '包含冲突也不得派第二拍');
    assert.equal(stage.prompts.length, 2);
    assert.equal(result.rows, undefined);
    assertNoEcho(stage, args, result, [K_SECRET, KEEP.secretProbe, '夹墙'], 'doing 包含冲突');
    assert.equal(stage.prompts.some(prompt => prompt.includes('夹墙')), false);
  }

  // (c) 显式 location 与 reserved 冲突：同样拒绝，且不得借 from/to 起点终点送出去。
  {
    const { stage, rowGu } = await keepFirstBeat(t);
    const args = {
      selected: [rowGu.ref],
      deliveries: [],
      changes: [{ ref: rowGu.ref, actor: '顾川', location: KEEP.secretProbe }],
    };
    const result = await stage.entry('respond', args);
    assertEntryFailure(result, { code: 'entry_scene_conflict', dispatched: 2 });
    assert.equal(stage.starts.length, 2, 'location 冲突同样零新增');
    assert.equal(stage.prompts.length, 2);
    assert.equal(result.rows, undefined);
    assertNoEcho(stage, args, result, [K_SECRET, KEEP.secretProbe, '夹墙'], 'location 冲突');
  }
});

test('R2-3② 普通 doing 第二拍正常：普通手头事/本人疑问/家里话与听闻照常收到（不删不改）', async t => {
  const { stage, rowGu } = await keepFirstBeat(t);
  const second = await stage.entry('respond', {
    selected: [rowGu.ref],
    deliveries: [],
    changes: [{ ref: rowGu.ref, actor: '顾川', doing: KEEP.newDoing }],
  });
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 4, '第二拍两人各一次');
  assert.equal(second.dispatched, 4);
  assert.equal(second.rows.length, 2);

  const gu = startCall(stage, '顾川', 1);
  assert.equal(gu.packet.situation.doing, KEEP.newDoing, '普通 changes.doing 应作为此刻手头事进入本人');
  assert.equal(gu.packet.situation.doing.includes(K_SECRET), false);
  assert.deepEqual(gu.packet.situation.noticedChanges, [{ actor: '顾川', from: '染坊前院', to: '染坊前院' }]);
  assert.deepEqual(gu.packet.entryLife.doing, [{ text: '顾川正在灯下翻一本旧账。', basis: 'fixed' }],
    '入场当初的 doing 仍保留在 entryLife.doing');
  assert.deepEqual(gu.packet.entryLife.unknowns, [KEEP.question], '本人疑问照常收到');
  const sayingTexts = gu.packet.entryLife.sayings.map(item => item.text);
  assert.ok(sayingTexts.includes(KEEP.rumor), '听闻照常收到');
  assert.ok(sayingTexts.includes(KEEP.family), '家里话照常收到');
  const family = gu.packet.entryLife.sayings.find(item => item.text === KEEP.family);
  assert.deepEqual(family, {
    text: KEEP.family, basis: 'fixed', heard: 'whole', origin: 'in-world',
    sourceKnown: true, meaningKnown: true, belief: 'believes',
  }, '家里话的属性不删不改');
  // 完整最终 prompt：普通手头事、疑问、家里话、听闻都在，保留答案不在。
  for (const token of [KEEP.newDoing, KEEP.question, KEEP.family, KEEP.rumor]) {
    assert.equal(gu.prompt.includes(token), true, `顾川第二拍完整 prompt 应含：${token}`);
  }
  for (const token of [K_SECRET, KEEP.secretProbe, '夹墙']) {
    assert.equal(gu.prompt.includes(token), false, `顾川第二拍 prompt 不得含保留答案：${token}`);
  }
  assert.equal(gu.packet.situation.unknowns, undefined, '疑问只在 entryLife.unknowns，不冒充 situation 事实');

  // 另一人（阿菱）正常收到自己的材料，未串入顾川的疑问/家里话/答案。
  const ling = startCall(stage, '阿菱', 1);
  assert.deepEqual(ling.packet.entryLife.unknowns, ['新换的砖是谁砌的？']);
  assert.equal(JSON.stringify(ling.packet).includes(KEEP.question), false);
  assert.equal(JSON.stringify(ling.packet).includes(KEEP.family), false);
  assert.equal(ling.prompt.includes(K_SECRET), false);
});

test('R2-3③ 合法依据：已选第一拍外显本身含该文本时，changes.doing 的同文重复可放行', async t => {
  // 演员第一拍自己交回了与 reserved 同文的 speak（合法依据来自已选第一拍外显，不是新增泄露）。
  const guReply = { outcome: 'speak', text: K_SECRET, actionText: KEEP.action };
  const { stage, rowGu } = await keepFirstBeat(t, { guReply });
  assert.equal(rowGu.outcome, 'speak');
  assert.equal(rowGu.text, K_SECRET, '首拍公开候选文本已含该文本（作者已见）');
  const args = {
    selected: [rowGu.ref],
    deliveries: [],
    changes: [{ ref: rowGu.ref, actor: '顾川', doing: K_SECRET }],
  };
  const second = await stage.entry('respond', args);
  assertSuccess(second, 'respond');
  assert.equal(stage.starts.length, 4, '有合法依据的重复不拒：第二拍正常派发 2 次');
  assert.equal(second.dispatched, 4);
  const gu = startCall(stage, '顾川', 1);
  assert.equal(gu.packet.situation.doing, K_SECRET);
  assert.equal(gu.packet.situation.location, '染坊前院');
  // 合法重复只对“已选第一拍外显”放行；同一场另一人并未得到该文本。
  const ling = startCall(stage, '阿菱', 1);
  assert.equal(ling.prompt.includes(K_SECRET), false, '其他人的请求仍不得出现该文本');
  // 其它未参与合法依据的 doing 文本仍会受冲突检查（此处验同一场未再扩散到别人）。
  assert.equal(JSON.stringify(ling.packet).includes(KEEP.secretProbe), false);
});
