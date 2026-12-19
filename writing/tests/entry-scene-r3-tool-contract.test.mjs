/**
 * 全线 03｜R3-3 普通入口 writing_entry_scene 的 noticedBy 参数说明与四输入对照。
 *
 * 只走生产 dist 的普通写作 apply（openingTrial/trialProgress/trialChapter/formalCard/entryScene:true，
 * omitTools 去掉 writing_adopt）注册出来的同一个 writing_entry_scene 工具对象：
 *   1. 从该工具对象的 parameters.properties.changes.items.properties.noticedBy.description
 *      读取主笔实际看到的说明（不读源码注释/技能文本）；
 *   2. 同一次注册的真实 execute 路径（stage.entry → host.call → registered.get(...).execute）执行：
 *      ① 看全并认出 actor、省略 noticedBy；② 看全认出、显式 noticedBy:[]；
 *      ③ 看全认出、显式 noticedBy:[乙]；④ 只见片段却列 noticedBy:[乙]；
 *   3. 另核对保留地点按收件人独立依据的说明与执行一致（R3-2 行为，与 R3-3 说明配套）。
 *
 * 当前 R2 dist 的错误说明（“省略=该 ref 的全部 saw 接收者”）应先让契约测试红；
 * lead 重编 R3 dist 后，本文件全绿。
 *
 * 合成材料/回包全部在测试内生成；不联网、不调用真实模型；不读源码注释当契约证据。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ENTRY,
  OPEN,
  BOOK,
  CHAPTER,
  makeStage,
} from './support/entry-scene-r2-harness.mjs';
import { noticedByDescriptionProblems } from './support/entry-scene-r3-contract-description.mjs';

const DESCRIPTION_PATH = 'parameters.properties.changes.items.properties.noticedBy.description';

/** 只从普通 apply 实际注册的工具对象上读出 noticedBy 的 schema 与说明。 */
function registeredNoticedBy(stage) {
  assert.equal(stage.host.registered.has('writing_adopt'), false, '普通四开关 + omitTools 应去掉 writing_adopt');
  for (const name of [ENTRY, OPEN, BOOK, CHAPTER]) {
    assert.equal(stage.host.registered.has(name), true, `普通 apply 应注册 ${name}`);
  }
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== null && typeof tool === 'object', '普通 apply 应注册 writing_entry_scene 工具对象');
  assert.equal(typeof tool.execute, 'function', '注册对象应带真实 execute');
  const parameters = tool.parameters;
  assert.ok(parameters !== null && typeof parameters === 'object', '注册对象应带 parameters');
  const changes = parameters?.properties?.changes;
  const noticedBy = changes?.items?.properties?.noticedBy;
  assert.ok(noticedBy !== null && typeof noticedBy === 'object',
    `注册工具对象缺少 ${DESCRIPTION_PATH} 所需的 schema 路径`);
  assert.equal(noticedBy.type, 'array', 'noticedBy 应为数组');
  assert.equal(noticedBy.items?.type, 'string', 'noticedBy 元素应为本场人名（string）');
  assert.equal(typeof noticedBy.description, 'string', 'noticedBy.description 应为字符串');
  return { tool, parameters, noticedBy, description: noticedBy.description };
}

/* -------------------------------------------------------------------------- */
/* 四输入共用：两人场（甲、乙），默认全员互相看得见、听得清                     */
/* -------------------------------------------------------------------------- */

const NOTICE = Object.freeze({
  at: '立冬夜·初更',
  place: '内堂',
  owner: '作者口述·灯下停笔',
  cutoff: '初更前·手稿',
  protagonist: '甲',
  locked: ['主角只能是甲'],
  reserved: ['甲为何停笔留到下一回'],
  full: '把笔搁下，起身掀开帘子，走到门外廊下。',
  start: '把笔搁下，起身',
  dest: '门外',
});

function noticeBrief() {
  return {
    owner: NOTICE.owner, cutoff: NOTICE.cutoff, at: NOTICE.at, place: NOTICE.place,
    protagonist: NOTICE.protagonist, locked: [...NOTICE.locked], reserved: [...NOTICE.reserved],
    people: [
      {
        name: '甲',
        life: [
          { kind: 'history', basis: 'fixed', text: '甲在县学抄了六年旧文书。' },
          { kind: 'doing', basis: 'fixed', text: '甲正在灯下抄一页旧信。' },
        ],
      },
      {
        name: '乙',
        life: [
          { kind: 'history', basis: 'fixed', text: '乙在渡口替人缝补衣裳。' },
          { kind: 'doing', basis: 'fixed', text: '乙正在里间整理针线。' },
        ],
      },
    ],
  };
}

/** 走普通入口 propose→作者确认→rehearse→作者确认，第一拍甲动作、乙沉默。 */
async function noticeFirstBeat(t) {
  const stage = await makeStage(t);
  const registered = registeredNoticedBy(stage);
  stage.actorReply = async packet => (packet.actor === '甲'
    ? { outcome: 'act', text: NOTICE.full }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', noticeBrief());
  assert.equal(proposed.ok, true, `propose 应成功：${JSON.stringify(proposed)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `rehearse 应成功：${JSON.stringify(first)}`);
  assert.equal(stage.starts.length, 2, '第一拍甲、乙各一次 startActivation');
  assert.equal(stage.prompts.length, 2, '第一拍甲、乙各一份 prompt');
  assert.equal(stage.host.registered.get(ENTRY), registered.tool, '首拍后普通入口仍注册同一个工具对象');
  const row = first.rows.find(item => item.actor === '甲');
  assert.ok(row !== undefined && typeof row.ref === 'string', '第一拍应返回甲的动作候选 ref');
  assert.equal(row.outcome, 'act');
  assert.equal(row.text, NOTICE.full);
  return { stage, tool: registered.tool, description: registered.description, row, first };
}

/** 第二拍 respond 参数：乙看全/看片段甲的动作并认出，甲走到门外；noticedBy 可省略、[] 或 [乙]。 */
function noticeSecondArgs(row, options = {}) {
  const fragment = options.fragment ?? NOTICE.full;
  const change = { ref: row.ref, actor: '甲', location: NOTICE.dest, doing: '站在门外廊下' };
  if (options.noticedBy !== undefined) change.noticedBy = options.noticedBy;
  return {
    selected: [row.ref],
    deliveries: [{ ref: row.ref, to: '乙', channel: 'saw', fragment, recognized: true }],
    changes: [change],
  };
}

function secondBeatCall(stage, actor) {
  const calls = stage.starts.filter(call => call.actor === actor);
  assert.equal(calls.length, 2, `${actor} 应恰好两次 startActivation（第一拍+第二拍）`);
  return calls[1];
}

/* -------------------------------------------------------------------------- */
/* 契约 1：实际注册参数说明                                                   */
/* -------------------------------------------------------------------------- */

test('R3-3 契约：普通 apply 实际注册的 writing_entry_scene.noticedBy.description 写清默认无人、显式列名条件与保留地点按收件人独立依据', async t => {
  const stage = await makeStage(t);
  const { tool, description } = registeredNoticedBy(stage);
  assert.equal(stage.host.registered.get(ENTRY), tool, '契约读取与后续执行指向同一个已注册工具对象');
  t.diagnostic(`描述读取位置（实际注册工具对象）：${ENTRY}.${DESCRIPTION_PATH}`);
  t.diagnostic(`实际注册 description：${description}`);
  const problems = noticedByDescriptionProblems(description);
  assert.deepEqual(problems, [],
    `${DESCRIPTION_PATH} 与 R3-3 要求不符（共 ${problems.length} 项）：\n- ${problems.join('\n- ')}`);
});

/* -------------------------------------------------------------------------- */
/* 四输入对照                                                                 */
/* -------------------------------------------------------------------------- */

test('R3-3 四输入① 看全并认出、省略 noticedBy：等同无人通知；乙无 noticedChanges、present 不更新，甲仍记自身变化', async t => {
  const { stage, tool, row } = await noticeFirstBeat(t);
  const args = noticeSecondArgs(row);
  assert.equal(Object.hasOwn(args.changes[0], 'noticedBy'), false, '① 必须真的省略 noticedBy 字段');
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, `① 省略 noticedBy 应允许第二拍（不是因无人注意而拒绝）：${JSON.stringify(second)}`);
  t.diagnostic(`① 省略：respond ok=${second.ok}；starts=${stage.starts.length}；乙 situation=${JSON.stringify(secondBeatCall(stage, '乙').packet.situation)}`);
  assert.equal(stage.host.registered.get(ENTRY), tool, '① respond 仍走同一个已注册工具对象');
  assert.equal(stage.starts.length, 4, '① 第二拍甲、乙各一次 startActivation');
  assert.equal(stage.prompts.length, 4, '① 第二拍甲、乙各一份 prompt');

  const yi = secondBeatCall(stage, '乙');
  const jia = secondBeatCall(stage, '甲');
  assert.deepEqual(yi.packet.situation.present, ['甲'], '① 省略 noticedBy：乙的 present 保持首拍原值，不更新不补全');
  assert.equal(Object.hasOwn(yi.packet.situation, 'noticedChanges'), false,
    '① 省略 noticedBy：乙不得收到 noticedChanges（等同空名单）');
  assert.equal(yi.packet.situation.location, '内堂', '① 乙自己位置不变');
  assert.deepEqual(yi.packet.perceived, [{ channel: 'saw', fragment: NOTICE.full, recognizedFrom: '甲' }],
    '① 乙确实看全并认出了甲的动作；perceived 照实保留，但不等于被通知变化');
  assert.equal(JSON.stringify(yi.packet.situation).includes(NOTICE.dest), false,
    '① 乙的 situation 不得出现终点/变化链');
  assert.equal(yi.prompt.includes('"noticedChanges"'), false, '① 乙的完整 prompt 的 situation 不得出现 noticedChanges（entryLife 说明文字之外）');

  // 对照：变化确实成立，甲自己仍记自己的变化。
  assert.deepEqual(jia.packet.situation.noticedChanges, [{ actor: '甲', from: '内堂', to: '门外' }],
    '① 甲自己仍记自身变化（不是整条变化没生效）');
  assert.equal(jia.packet.situation.location, '门外', '① 甲的新位置生效');
});

test('R3-3 四输入② 显式 noticedBy:[] 与省略同为无人；乙、甲的整份 packet/prompt 与①逐字段一致', async t => {
  const empty = await noticeFirstBeat(t);
  const secondEmpty = await empty.stage.entry('respond', noticeSecondArgs(empty.row, { noticedBy: [] }));
  assert.equal(secondEmpty.ok, true, `② 显式 noticedBy:[] 应允许第二拍：${JSON.stringify(secondEmpty)}`);
  assert.equal(empty.stage.starts.length, 4, '② 第二拍甲、乙各一次 startActivation');
  const yiEmpty = secondBeatCall(empty.stage, '乙');
  assert.deepEqual(yiEmpty.packet.situation.present, ['甲'], '② notifiedBy:[]：乙 present 不更新、不补全');
  assert.equal(Object.hasOwn(yiEmpty.packet.situation, 'noticedChanges'), false, '② notifiedBy:[]：乙无 noticedChanges');
  assert.equal(yiEmpty.packet.situation.location, '内堂', '② 乙自己位置不变');
  assert.equal(JSON.stringify(yiEmpty.packet.situation).includes(NOTICE.dest), false,
    '② 乙的 situation 不得出现终点/变化链');
  const jiaEmpty = secondBeatCall(empty.stage, '甲');
  assert.deepEqual(jiaEmpty.packet.situation.noticedChanges, [{ actor: '甲', from: '内堂', to: '门外' }],
    '② 甲自己仍记自身变化');
  assert.equal(jiaEmpty.packet.situation.location, '门外', '② 甲的新位置生效');

  // 同材料、同输入的独立两场：省略 与 显式 [] 的最终材料包（及由它生成的完整 prompt）必须一致。
  const omitted = await noticeFirstBeat(t);
  const secondOmitted = await omitted.stage.entry('respond', noticeSecondArgs(omitted.row));
  assert.equal(secondOmitted.ok, true, `① 省略 noticedBy 应允许第二拍：${JSON.stringify(secondOmitted)}`);
  for (const actor of ['甲', '乙']) {
    const a = secondBeatCall(empty.stage, actor);
    const b = secondBeatCall(omitted.stage, actor);
    assert.deepEqual(a.packet, b.packet, `② vs ① ${actor} 的整份 packet 应逐字段一致（[] ≡ 省略）`);
    assert.equal(a.prompt, b.prompt, `② vs ① ${actor} 的完整 prompt 应逐字一致（[] ≡ 省略）`);
  }
});

test('R3-3 四输入③ 看全并认出、显式 noticedBy:[乙]：乙收到完整 noticedChanges 并更新 present', async t => {
  const { stage, row } = await noticeFirstBeat(t);
  const second = await stage.entry('respond', noticeSecondArgs(row, { noticedBy: ['乙'] }));
  assert.equal(second.ok, true, `③ 显式 noticedBy:[乙] 应允许第二拍：${JSON.stringify(second)}`);
  t.diagnostic(`③ 显式 [乙]：乙 situation=${JSON.stringify(secondBeatCall(stage, '乙').packet.situation)}`);
  assert.equal(stage.starts.length, 4, '③ 第二拍甲、乙各一次 startActivation');
  assert.equal(stage.prompts.length, 4, '③ 第二拍甲、乙各一份 prompt');

  const yi = secondBeatCall(stage, '乙');
  assert.deepEqual(yi.packet.situation.noticedChanges, [{ actor: '甲', from: '内堂', to: '门外' }],
    '③ 乙收到完整的 noticedChanges（actor/from/to）');
  assert.deepEqual(yi.packet.situation.present, [], '③ 乙知道甲离开：present 更新（移除甲），不是保留原值');
  assert.equal(yi.packet.situation.location, '内堂', '③ 乙自己位置不变');
  assert.deepEqual(yi.packet.perceived, [{ channel: 'saw', fragment: NOTICE.full, recognizedFrom: '甲' }],
    '③ 乙看全并认出甲的动作');
  assert.ok(yi.prompt.includes('"noticedChanges"'), '③ 乙的完整 prompt 应带 noticedChanges');
  assert.ok(yi.prompt.includes('"to": "门外"'), '③ 乙的完整 prompt 应能读到变化去向');

  const jia = secondBeatCall(stage, '甲');
  assert.deepEqual(jia.packet.situation.noticedChanges, [{ actor: '甲', from: '内堂', to: '门外' }],
    '③ 甲自己仍记自身变化');
  assert.equal(jia.packet.situation.location, '门外', '③ 甲的新位置生效');
});

test('R3-3 四输入④ 只见片段却列 noticedBy:[乙]：fail-closed 拒绝、零第二拍派发/提示、无候选、不能重抽', async t => {
  const { stage, tool, row } = await noticeFirstBeat(t);
  const before = {
    starts: stage.starts.length, prompts: stage.prompts.length,
    resolves: stage.resolveCalls.length, asks: stage.host.asks.length,
    ledger: stage.ledger.length,
  };
  const args = noticeSecondArgs(row, { fragment: NOTICE.start, noticedBy: ['乙'] });
  assert.notEqual(NOTICE.start, NOTICE.full, '④ 片段必须短于完整动作');
  const blocked = await stage.entry('respond', args);
  assert.equal(blocked.ok, false, `④ 只见片段却列 noticedBy 必须被拒绝：${JSON.stringify(blocked)}`);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_invalid'].includes(blocked.code),
    `④ 失败应为 fail-closed 的明确拒绝：${String(blocked.code)}`);
  t.diagnostic(`④ 片段+[乙]：blocked ok=${blocked.ok} code=${String(blocked.code)} starts=${stage.starts.length} prompts=${stage.prompts.length} resolveCalls=${stage.resolveCalls.length}`);
  assert.equal(Object.hasOwn(blocked, 'rows'), false, '④ 失败回执不得带第二拍候选');
  assert.equal(blocked.rows, undefined, '④ 不得返回任何第二拍候选');

  assert.equal(stage.starts.length, before.starts, '④ 零新增 startActivation（没有第二拍预演）');
  assert.equal(stage.prompts.length, before.prompts, '④ 零新增 prompt（乙没有收到任何第二拍请求）');
  assert.equal(stage.resolveCalls.length, before.resolves, '④ 零新增 resolveCallConfig（未进入第二拍派发）');
  assert.equal(stage.host.asks.length, before.asks, '④ 不因拒绝新增作者问答');
  const ledgerAfter = stage.ledger.slice(before.ledger);
  assert.equal(ledgerAfter.some(row => ['resolveCallConfig', 'startActivation', 'actorReply', 'authorAnswer'].includes(row.kind)), false,
    `④ 拒绝后 ledger 不应出现第二拍预演/派发/作者问答记录：${JSON.stringify(ledgerAfter)}`);
  assert.equal(JSON.stringify(blocked).includes(NOTICE.dest), false, '④ 失败回执不得回显变化去向');
  assert.equal(stage.renderEntry(args, blocked).includes(NOTICE.dest), false, '④ 作者可见 render 不得回显变化去向');

  // 被拒后本场不能换一份名单重抽：即使换成合法输入也不得再派第二拍。
  const retry = await stage.entry('respond', noticeSecondArgs(row, { noticedBy: [] }));
  assert.equal(retry.ok, false, `④ 被拒后不能换名单重抽：${JSON.stringify(retry)}`);
  assert.equal(stage.starts.length, before.starts, '④ 重试仍零新增 startActivation');
  assert.equal(stage.prompts.length, before.prompts, '④ 重试仍零新增 prompt');
  assert.equal(stage.resolveCalls.length, before.resolves, '④ 重试仍零新增 resolveCallConfig');
  assert.equal(stage.host.registered.get(ENTRY), tool, '④ 全流程仍走同一个已注册工具对象');
});

/* -------------------------------------------------------------------------- */
/* 附加：保留地点按收件人独立依据（R3-2 落地后转绿；说明与执行一致）            */
/* -------------------------------------------------------------------------- */

const RESERVED = Object.freeze({
  at: '霜夜·一更',
  place: '里间',
  owner: '作者口述·里间旧事',
  cutoff: '灯下·前一更',
  protagonist: '甲',
  locked: ['主角只能是甲'],
  secret: '后墙夹道尽头的暗窖',
  speech: '那把铜钥搁在后墙夹道尽头的暗窖里。',
  action: '提灯走出里间。',
  /** 丙对乙不可见不可闻；甲乙、甲丙默认全见全清。 */
  reach: [
    { from: '丙', to: '乙', sight: false, hearing: 'none' },
    { from: '乙', to: '丙', sight: false, hearing: 'none' },
  ],
});

function reservedBrief(reach = RESERVED.reach) {
  return {
    owner: RESERVED.owner, cutoff: RESERVED.cutoff, at: RESERVED.at, place: RESERVED.place,
    protagonist: RESERVED.protagonist, locked: [...RESERVED.locked], reserved: [RESERVED.secret],
    people: [
      {
        name: '甲',
        life: [
          { kind: 'history', basis: 'fixed', text: '甲在这间屋里守了多年夜灯。' },
          { kind: 'doing', basis: 'fixed', text: '甲正在灯下拨亮一盏旧灯。' },
        ],
      },
      {
        name: '乙',
        life: [
          { kind: 'history', basis: 'fixed', text: '乙常来这间屋借灯油。' },
          { kind: 'doing', basis: 'fixed', text: '乙正在门边理灯芯。' },
        ],
      },
      {
        name: '丙',
        life: [
          { kind: 'history', basis: 'fixed', text: '丙替人照看过这一带的库房。' },
          { kind: 'doing', basis: 'fixed', text: '丙正在低声清点手边的钥串。' },
        ],
      },
    ],
    reach: reach.map(row => ({ ...row })),
  };
}

/** 三人场第一拍：甲“提灯走出里间”（不含 X），丙只对甲说出含 X 的话，乙沉默。 */
async function reservedFirstBeat(t, reach = RESERVED.reach) {
  const stage = await makeStage(t);
  stage.actorReply = async packet => {
    if (packet.actor === '甲') return { outcome: 'act', text: RESERVED.action };
    if (packet.actor === '丙') return { outcome: 'speak', text: RESERVED.speech };
    return { outcome: 'silent', text: '' };
  };
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', reservedBrief(reach));
  assert.equal(proposed.ok, true, `三人场 propose 应成功：${JSON.stringify(proposed)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `三人场 rehearse 应成功：${JSON.stringify(first)}`);
  assert.equal(stage.starts.length, 3, '第一拍甲、乙、丙各一次 startActivation');
  assert.equal(stage.prompts.some(prompt => prompt.includes(RESERVED.secret)), false,
    '第一拍实际发出的 prompt 均不得含未公开保留地点 X');
  const jia = first.rows.find(row => row.actor === '甲');
  const bing = first.rows.find(row => row.actor === '丙');
  assert.ok(jia !== undefined && typeof jia.ref === 'string', '第一拍应有甲的候选 ref');
  assert.ok(bing !== undefined && typeof bing.ref === 'string', '第一拍应有丙的候选 ref');
  assert.equal(jia.text, RESERVED.action);
  assert.equal(bing.outcome, 'speak');
  assert.equal(bing.text, RESERVED.speech);
  return { stage, jia, bing };
}

/**
 * 同一段保留地点说明要求“每个被通知收件人需自己独立明确依据（否则拒绝）”。
 * 此处负面：甲有丙→甲 delivery 作为依据，乙只是看全甲离开并被列入 noticedBy，没有 X 的独立依据。
 * R2 dist 会把甲的合法依据也转送给乙（红）；R3-2 落地后应 fail-closed conflict、零新增、不泄露、不能重抽。
 */
test('R3-3 附加·保留地点：乙仅被列入 noticedBy 无独立依据 → 拒绝且零第二拍、不回显 X；不把他人的依据转送', async t => {
  const { stage, jia, bing } = await reservedFirstBeat(t);
  const before = {
    starts: stage.starts.length, prompts: stage.prompts.length,
    resolves: stage.resolveCalls.length, asks: stage.host.asks.length,
  };
  const args = {
    selected: [jia.ref, bing.ref],
    deliveries: [
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: RESERVED.speech, recognized: true },
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: RESERVED.action, recognized: true },
    ],
    changes: [{ ref: jia.ref, actor: '甲', location: RESERVED.secret, noticedBy: ['乙'] }],
  };
  const blocked = await stage.entry('respond', args);
  assert.equal(blocked.ok, false,
    `乙仅被列 noticedBy 却无 X 独立依据时必须拒绝；R2 旧行为会放行并向乙转送 X：${JSON.stringify(blocked)}`);
  assert.equal(blocked.code, 'entry_scene_conflict', `应 fail-closed conflict：${String(blocked.code)}`);
  t.diagnostic(`保留地点负面：blocked ok=${blocked.ok} code=${String(blocked.code)} starts=${stage.starts.length} prompts=${stage.prompts.length}`);
  assert.equal(blocked.rows, undefined, '拒绝不得返回第二拍候选');
  assert.equal(stage.starts.length, before.starts, '拒绝必须零新增 startActivation');
  assert.equal(stage.prompts.length, before.prompts, '拒绝必须零新增 prompt（不得把 X 送进乙请求）');
  assert.equal(stage.resolveCalls.length, before.resolves, '拒绝必须零新增 resolveCallConfig');
  assert.equal(stage.host.asks.length, before.asks, '拒绝不新增作者问答');
  for (const prompt of stage.prompts) {
    assert.equal(prompt.includes(RESERVED.secret), false, '任何已发 prompt 都不得含保留地点 X');
  }
  const rendered = stage.renderEntry(args, blocked);
  for (const token of [RESERVED.secret, '暗窖', '夹道']) {
    assert.equal(JSON.stringify(blocked).includes(token), false, `失败回执不得回显 X 片段：${token}`);
    assert.equal(rendered.includes(token), false, `作者可见 render 不得回显 X 片段：${token}`);
  }
  const retry = await stage.entry('respond', {
    selected: [jia.ref, bing.ref],
    deliveries: [
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: RESERVED.speech, recognized: true },
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: RESERVED.action, recognized: true },
    ],
    changes: [{ ref: jia.ref, actor: '甲', location: RESERVED.secret, noticedBy: [] }],
  });
  assert.equal(retry.ok, false, '被拒后不能换 noticedBy 重抽');
  assert.equal(stage.starts.length, before.starts, '重试仍零新增 startActivation');
  assert.equal(stage.prompts.length, before.prompts, '重试仍零新增 prompt');
});

/**
 * 正面：乙也明确收到含 X 的 delivery（丙→乙 heard 清），即有自己的独立依据。
 * 此时允许甲 location=X 且 noticedBy:[乙]，乙整份 packet/prompt 可见 X。
 */
test('R3-3 附加·保留地点正例：乙自己有含 X 的独立 delivery 依据 → 允许，乙整份 packet/prompt 可见 X', async t => {
  const reach = [
    { from: '丙', to: '乙', sight: false, hearing: 'clear' },
    { from: '乙', to: '丙', sight: false, hearing: 'none' },
  ];
  const { stage, jia, bing } = await reservedFirstBeat(t, reach);
  const second = await stage.entry('respond', {
    selected: [jia.ref, bing.ref],
    deliveries: [
      { ref: bing.ref, to: '甲', channel: 'heard', fragment: RESERVED.speech, recognized: true },
      { ref: bing.ref, to: '乙', channel: 'heard', fragment: RESERVED.speech, recognized: true },
      { ref: jia.ref, to: '乙', channel: 'saw', fragment: RESERVED.action, recognized: true },
    ],
    changes: [{ ref: jia.ref, actor: '甲', location: RESERVED.secret, noticedBy: ['乙'] }],
  });
  assert.equal(second.ok, true,
    `乙自己有含 X 的独立 delivery 依据时应允许：${JSON.stringify(second)}`);
  t.diagnostic(`保留地点正面：respond ok=${second.ok}；乙 situation=${JSON.stringify(stage.starts.filter(call => call.actor === '乙')[1].packet.situation)}`);
  assert.equal(stage.starts.length, 6, '第二拍三人各一次 startActivation');
  const yiCalls = stage.starts.filter(call => call.actor === '乙');
  const yi = yiCalls[1];
  assert.deepEqual(yi.packet.situation.noticedChanges, [{ actor: '甲', from: '里间', to: RESERVED.secret }],
    '乙有独立依据时收到完整 noticedChanges');
  assert.deepEqual(yi.packet.situation.present, [], '乙知道甲离开：present 移除甲');
  assert.ok(yi.prompt.includes(RESERVED.secret), '乙完整 prompt 应可见 X（自己的 heard delivery + noticedChanges）');
  assert.ok(yi.prompt.includes('"noticedChanges"'), '乙完整 prompt 应带 noticedChanges');
});
