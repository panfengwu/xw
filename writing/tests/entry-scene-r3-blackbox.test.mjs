/**
 * 全线 03｜R3 独立黑盒（普通注册入口）。
 *
 * 只经普通 apply（普通写作四开关 + entryScene:true）注册的真实
 * writing_entry_scene / writing_opening_trial / writing_trial_progress 工具，
 * 走作者问答、真实许可/确认、真实派发与公开回执；不 import 生产内部模块，
 * 不预写许可/进度，不断言内部字段代替最终请求。
 *
 * 覆盖（全部合成材料，离线、无 sleep，时序用 Promise gate + 事件循环 barrier）：
 *  A. Markdown 场 + 两个根会话：resolveCallConfig 完成后暂停随后第一次来源 readText；
 *     读中乙 remember / remember→forget 两提交均成功后放行，必须零 start/prompt、stale；
 *     对照：无变化与仅另一项目变化正常一次；已确认启动后失效如实 dispatched=1、迟回包作废。
 *  B. 保留地点按收件人：丙→甲独知未公开地点 X；甲“提灯走出里间”不含 X；乙看全认出并被列
 *     noticedBy、甲 location=X。核乙整份 packet + 完整 prompt 无 X；fail-closed conflict、
 *     零第二拍预检/start/prompt、无候选、不能重抽、回执/render 不泄 X；另有独立依据/未列
 *     noticedBy/普通地点/当事人有依据/多人观察者仅一人有依据等正反例。
 *  C. 从同一次实际注册工具读 changes.items.properties.noticedBy.description；执行
 *     看全认出省略 / 显式 [] / 看全认出显式列出 / 只见片段却列出 四输入，并核说明与
 *     实际行为一致（默认无人、完整列名条件、保留地点按收件人独立依据）。
 *
 * 修前（R2 dist）预期红：A1/A2 读中 remember 后仍 startActivation 1 次且最后 stale；
 * B1/B5 把 X 经 noticedChanges 泄给无独立依据的乙/丁；C1 说明仍写“省略=全部 saw 接收者”。
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  makeStage,
  tick,
  A_ACTION,
  A_STALE_REPLY,
  makeMarkdownStage,
  proposeMarkdown,
  armReadGateAfterResolve,
  rememberInProject,
  B_SECRET,
  B_ACTION,
  B_SPEECH,
  B_PLACE,
  bFirstBeat,
  cFirstBeat,
  C_ACTION_FULL,
  C_ACTION_START,
  C_LOCATION,
  C_DOING,
  C_SPEAK,
  instrumentPreflight,
  snapshot,
  assertSnapshot,
  startCall,
  assertFailure,
  assertSuccess,
} from './support/entry-scene-r3-blackbox-harness.mjs';
import { rememberOpeningAs, forgetOpeningAs } from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 本线独立断言小工具                                                         */
/* -------------------------------------------------------------------------- */

const B_LEAK_TOKENS = [B_SECRET, '西跨院', '枯井'];

/** 整份 packet（JSON）与完整 prompt 都不得出现这些 token。 */
function assertNoTokensInRequest(call, tokens, label) {
  const packetText = JSON.stringify(call?.packet);
  for (const token of tokens) {
    assert.equal(packetText.includes(token), false, `${label} 整份 packet 不得含：${token}`);
    assert.equal(call.prompt.includes(token), false, `${label} 完整 prompt 不得含：${token}`);
  }
}

/** 失败回执 JSON + output.render 都不得回显 token。 */
function assertNoEcho(stage, args, result, tokens, label) {
  const rendered = stage.renderEntry(args, result);
  const json = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(json.includes(token), false, `${label} JSON 回执不得含：${token}`);
    assert.equal(rendered.includes(token), false, `${label} output.render 不得含：${token}`);
  }
  return rendered;
}

/** 所有已发出的完整 prompt 都不得含 token（用于 fail-closed 时核“从未发出”）。 */
function assertNoPromptWith(stage, tokens, label) {
  for (const [index, prompt] of stage.prompts.entries()) {
    for (const token of tokens) {
      assert.equal(prompt.includes(token), false, `${label} 第 ${index + 1} 个 prompt 不得含：${token}`);
    }
  }
}

/** 从实际注册的工具对象读取 noticedBy 的 parameters 描述（不是源码/技能文本）。 */
function readNoticedBySchema(stage) {
  const tool = stage.host.registered.get('writing_entry_scene');
  assert.ok(tool !== undefined, '普通 apply 应注册 writing_entry_scene');
  const noticedBy = tool.parameters?.properties?.changes?.items?.properties?.noticedBy;
  assert.ok(noticedBy !== undefined && typeof noticedBy.description === 'string',
    '注册 schema 应有 changes.items.properties.noticedBy.description');
  return { tool, noticedBy, description: noticedBy.description };
}

/** 说明文案必须覆盖的三类语义；逐项给可读失败信息。 */
function assertNoticedByDescription(description) {
  assert.equal(typeof description, 'string', 'noticedBy.description 应为字符串');
  const d = description;
  const must = [
    ['省略', '应说明省略 noticedBy 的行为'],
    ['[]', '应说明显式空数组的行为'],
    ['无人', '应说明省略/空数组=无人注意到'],
    ['仅变化者本人', '应说明默认仅变化者本人知道自己的变化'],
    ['不会自动通知', '应说明不再自动通知 saw 接收者'],
    ['同次', '显式列名须来自同次 deliveries'],
    ['deliveries', '应写明 deliveries 载体'],
    ['这个 ref', '显式列名须对应同一 ref'],
    ['saw', '显式列名须是同 ref 的 saw 接收者'],
    ['完整', '显式列名须收到完整外显动作'],
    ['actionText', '应说明带 actionText 的 speak 以完整 actionText 判定'],
    ['speak', '应区分 speak 的完整动作口径'],
    ['已认源', '显式列名须已认源'],
    ['不含本人', '显式列名不得含变化者本人'],
    ['不重复', '显式列名不得重复'],
    ['本场', '显式列名须在本场人物内（在场）'],
    ['present', '未列者不更新 present'],
    ['reserved', '应说明保留地点命中时的限制'],
    ['每个被列', '保留地点须逐个被列观察者检查'],
    ['独立', '每个观察者须有各自独立依据'],
    ['依据', '保留地点须有明确依据'],
    ['仅被列入', '仅被列入 noticedBy 不构成知道他人独占保留地点的依据'],
    ['location', '应指出是显式 location 命中保留地点'],
    ['conflict', '缺依据应以 conflict 拒绝'],
  ];
  for (const [token, why] of must) {
    assert.ok(d.includes(token), `noticedBy.description 缺“${token}”：${why}。实际：${d}`);
  }
  assert.equal(/全部\s*saw/u.test(d), false,
    '不得仍写 R2 的“省略=该 ref 的全部 saw 接收者”旧说明');
  assert.match(d, /省略[^。]*\[\][^。]*无人|省略[^。]*无人/u,
    '应明确“省略或 [] 都表示无人注意到”');
  assert.match(d, /(同次|这次)[^。]*deliveries[^。]*(这个|该|同一)\s*ref[^。]*saw|(这个|该|同一)\s*ref[^。]*saw/u,
    '应把“同次 deliveries、同一 ref、saw 接收者”说清');
  assert.match(d, /完整[^。]*(text|动作)[^。]*(actionText|speak)|完整[^。]*actionText/u,
    '应说清完整动作：act 用 text、带 actionText 的 speak 用完整 actionText');
  assert.match(d, /(已认源|recognizedFrom)[^。]*(actor|来源)|recognizedFrom/u,
    '应说清认源（recognizedFrom）条件');
  assert.match(d, /(不含本人)[^。]*(不重复)[^。]*(本场|people)|(不含本人)[^。]*(不重复)/u,
    '应把不含本人、不重复、在场说在一处');
  assert.match(d, /(每个被列|每个[^。]*注意到)[^。]*(独立|各自)[^。]*依据|(独立|各自)[^。]*依据/u,
    '应说清保留地点按每个被列观察者各自独立依据判断');
  assert.match(d, /仅被列入[^。]*不构成|仅[^。]*noticedBy[^。]*不[^。]*依据/u,
    '应说清仅被列入 noticedBy 不构成保留地点依据');
}

/* ========================================================================== */
/* A. 授权时序：resolveCallConfig 完成后、随后第一次来源 readText 挂起期间变化   */
/* ========================================================================== */

test('R3-BB-A1 Markdown 读源中乙 remember 成功：R2 仍启动 1 次（修前红）→ 零 start/prompt、stale、无候选/旧回包、旧场失效、重试零新增', async t => {
  const stage = await makeMarkdownStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const gate = armReadGateAfterResolve(stage);
  stage.actorReply = async () => ({ outcome: 'speak', text: A_STALE_REPLY });

  await proposeMarkdown(stage, s1);
  assert.equal(gate.readLog.length >= 1, true, 'propose 应已读取所选 Markdown（读权限之后）');
  assert.equal(gate.readLog.every(entry => entry.phase === 'before-resolve'), true,
    'propose 的读取发生在 resolveCallConfig 之前，不应触发 gate');
  assert.equal(gate.gated, false, 'rehearse 前 gate 不应触发');

  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await gate.readEntered;

  // 已精确停在 resolveCallConfig 完成后的第一次来源 readText 内（尚未返回）。
  const firstAfterResolve = gate.readLog.find(entry => entry.phase === 'after-resolve');
  assert.ok(firstAfterResolve !== undefined, '应出现 resolve 完成后的来源 readText');
  assert.equal(firstAfterResolve.gated, true, '暂停点正是 resolve 完成后的第一次来源 readText');
  assert.equal(gate.readLog.filter(entry => entry.gated).length, 1, '只暂停一次');
  assert.equal(gate.readLog.filter(entry => entry.gated && entry.phase !== 'after-resolve').length, 0,
    '暂停点必须在 resolve 完成之后');
  assert.equal(stage.resolveCalls.length, 1, '已进入并完成一次 resolveCallConfig');
  assert.equal(stage.starts.length, 0, '读源暂停中尚未 startActivation');
  assert.equal(stage.prompts.length, 0);

  // 读中：乙根会话 remember 提交成功（书位 0→1、写代次推进）。
  await rememberOpeningAs(stage, s2, '乙在读源暂停时写定的首章：灯还亮着。\n');
  assert.equal(stage.bookRows(), 1, '乙 remember 提交完成');
  const rememberCommit = stage.ledger.find(entry => entry.kind === 'progressCommit' && entry.action === 'remember');
  assert.ok(rememberCommit !== undefined && rememberCommit.ok === true && rememberCommit.rowsAfter === 1,
    `remember 应经真实工具提交成功：${JSON.stringify(rememberCommit)}`);

  gate.release();
  const result = await pending;

  // 关键红证据：旧 R2 在读完源后不重核 scope/epoch，会真的启动 1 次尚未派出的宿主演员。
  assert.equal(stage.starts.length, 0,
    `读中已 remember 后不得启动未派出的演员；实际 startActivation=${stage.starts.length} 次，prompts=${stage.prompts.length}，`
    + `result=${String(result.code)} dispatched=${String(result.dispatched)}，message=${result.message}`);
  assert.equal(stage.prompts.length, 0, '不得产生任何新 prompt');
  assert.equal(stage.replies.length, 0, '不得出现任何旧回包');
  assertFailure(result, ['entry_scene_stale'], 'A1 放行后');
  assert.equal(Object.hasOwn(result, 'dispatched'), false, '零启动的 stale 不得带 dispatched');
  assert.equal(result.rows, undefined, '不得返回任何候选行');

  // 旧回包即使被答复过也不能进入公开回执/render。
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  for (const token of [A_STALE_REPLY, '旧回包']) {
    assert.equal(JSON.stringify(result).includes(token), false, `回执不得含旧回包：${token}`);
    assert.equal(rendered.includes(token), false, `render 不得含旧回包：${token}`);
  }
  // 调用事实如实：进入本地运行端 1 次、宿主演员启动 0 次（未发送）、计费未知。
  assert.ok(result.message.includes('进入本地运行端 1 次'), `应写本地运行端进入次数：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 0 次（未发送）'), `应写宿主未启动未发送：${result.message}`);
  assert.ok(result.message.includes('实际计费未知'), `应写计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, '不得把未启动写成已发出');

  // 旧场不可再用，重试零新增（不补发、不重抽、不重新解析、不再派）。
  const beforeRetry = snapshot(stage, null);
  const retryRehearse = await stage.entry('rehearse', {}, s1);
  assertFailure(retryRehearse, ['entry_scene_stale', 'entry_scene_conflict'], 'A1 重试 rehearse');
  assert.equal(Object.hasOwn(retryRehearse, 'dispatched'), false, '重试 rehearse 不得带 dispatched');
  const retryRespond = await stage.entry('respond', {
    selected: ['entry-beat-old-ref-must-not-revive'], deliveries: [],
  }, s1);
  assertFailure(retryRespond, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'],
    'A1 旧 ref respond 重试');
  assert.equal(Object.hasOwn(retryRespond, 'dispatched'), false, '旧 ref 重试不得带 dispatched');
  assertSnapshot(stage, null, beforeRetry, 'A1 重试后');
  assert.equal(stage.starts.length, 0, '重试后仍零 startActivation');
  assert.equal(stage.prompts.length, 0, '重试后仍零新 prompt');
  assert.equal(stage.resolveCalls.length, 1, '重试不得重新尝试 resolveCallConfig');
  assert.equal(stage.bookRows(), 1, '乙的 remember 进度仍在');
  const resumed = await stage.progress('resume', {}, s2);
  assert.equal(resumed.ok, true, `乙的进度应可 resume：${JSON.stringify(resumed).slice(0, 300)}`);
});

test('R3-BB-A2 Markdown 读源中乙 remember→forget 两提交均成功：R2 仍启动 1 次（修前红）→ 零 start/prompt、stale、旧场失效、重试零新增', async t => {
  const stage = await makeMarkdownStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const gate = armReadGateAfterResolve(stage);
  stage.actorReply = async () => ({ outcome: 'speak', text: A_STALE_REPLY });

  await proposeMarkdown(stage, s1);
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await gate.readEntered;
  assert.equal(gate.gated, true, '应停在 resolve 完成后的第一次来源 readText');
  assert.equal(stage.starts.length, 0, '读源暂停中尚未 startActivation');

  // 读中：乙 remember 成功（0→1），随后 forget 成功（1→0）；两个提交都经真实工具与作者确认。
  await rememberOpeningAs(stage, s2, '乙在读源暂停时写定的首章：更漏还没尽。\n');
  assert.equal(stage.bookRows(), 1, 'remember 提交完成（书位=1）');
  await forgetOpeningAs(stage, s2);
  assert.equal(stage.bookRows(), 0, 'forget 提交完成（书位=0，回到 missing）');
  const commits = stage.ledger.filter(entry => entry.kind === 'progressCommit');
  const rememberCommit = commits.find(entry => entry.action === 'remember');
  const forgetCommit = commits.find(entry => entry.action === 'forget');
  assert.ok(rememberCommit !== undefined && rememberCommit.ok === true && rememberCommit.rowsAfter === 1,
    `remember 应成功提交：${JSON.stringify(rememberCommit)}`);
  assert.ok(forgetCommit !== undefined && forgetCommit.ok === true && forgetCommit.rowsAfter === 0,
    `forget 应成功提交：${JSON.stringify(forgetCommit)}`);

  gate.release();
  const result = await pending;

  // 关键红证据：旧 R2 读前 scope 已过、读完不重核，虽 remember→forget 回到 missing 仍启动 1 次。
  assert.equal(stage.starts.length, 0,
    `读中 remember→forget 两提交均成功后不得启动；实际 startActivation=${stage.starts.length} 次，prompts=${stage.prompts.length}，`
    + `result=${String(result.code)} dispatched=${String(result.dispatched)}，message=${result.message}`);
  assert.equal(stage.prompts.length, 0, '不得产生任何新 prompt');
  assert.equal(stage.replies.length, 0, '不得出现任何旧回包');
  assertFailure(result, ['entry_scene_stale'], 'A2 放行后');
  assert.equal(Object.hasOwn(result, 'dispatched'), false, '零启动的 stale 不得带 dispatched');
  assert.equal(result.rows, undefined, '不得返回任何候选行');

  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  for (const token of [A_STALE_REPLY, '旧回包']) {
    assert.equal(JSON.stringify(result).includes(token), false, `回执不得含旧回包：${token}`);
    assert.equal(rendered.includes(token), false, `render 不得含旧回包：${token}`);
  }
  assert.ok(result.message.includes('进入本地运行端 1 次'), `应写本地运行端进入次数：${result.message}`);
  assert.ok(result.message.includes('宿主演员启动 0 次（未发送）'), `应写宿主未启动未发送：${result.message}`);
  assert.ok(result.message.includes('实际计费未知'), `应写计费未知：${result.message}`);

  // 回到 missing 也不能让旧授权复活；重试零新增。
  const beforeRetry = snapshot(stage, null);
  const retryRehearse = await stage.entry('rehearse', {}, s1);
  assertFailure(retryRehearse, ['entry_scene_stale', 'entry_scene_conflict'], 'A2 重试 rehearse');
  const retryRespond = await stage.entry('respond', {
    selected: ['entry-beat-old-ref-must-not-revive'], deliveries: [],
  }, s1);
  assertFailure(retryRespond, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'],
    'A2 旧 ref respond 重试');
  assertSnapshot(stage, null, beforeRetry, 'A2 重试后');
  assert.equal(stage.starts.length, 0, '重试后仍零 startActivation');
  assert.equal(stage.prompts.length, 0, '重试后仍零新 prompt');
  assert.equal(stage.resolveCalls.length, 1, '重试不得重新尝试 resolveCallConfig');
  assert.equal(stage.bookRows(), 0, 'forget 后书位保持 0');
});

test('R3-BB-A3 读源中无进度变化：Markdown 场正常一次 startActivation/prompt，候选与 dispatched=1', async t => {
  const stage = await makeMarkdownStage(t);
  const s1 = stage.agent('s1');
  stage.agent('s2'); // 第二个根会话存在但不提交进度
  const gate = armReadGateAfterResolve(stage);
  stage.actorReply = async () => ({ outcome: 'act', text: A_ACTION });

  await proposeMarkdown(stage, s1);
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await gate.readEntered;
  assert.equal(gate.gated, true, '应在 resolve 完成后的第一次来源 readText 暂停');
  assert.equal(stage.starts.length, 0, '读源暂停中尚未 startActivation');
  await tick();
  assert.equal(stage.starts.length, 0, '读源仍未放行时不得启动');
  assert.equal(stage.bookRows(), 0, '无进度变化');

  gate.release();
  const result = await pending;
  assertSuccess(result, 'rehearse', 'A3 无变化');
  assert.equal(stage.starts.length, 1, '只应启动一次演员');
  assert.equal(stage.prompts.length, 1, '只应产生一个完整 prompt');
  assert.equal(result.rows.length, 1, '应返回一个候选行');
  assert.equal(result.rows[0].actor, '周衡');
  assert.equal(result.rows[0].outcome, 'act');
  assert.equal(result.rows[0].text, A_ACTION);
  assert.equal(result.dispatched, 1);
  assert.equal(result.dispatch.hostStarted, 1, '宿主已确认启动 1 次');
  assert.equal(result.dispatch.runtimeEntered, 1);
  assert.equal(stage.bookRows(), 0, '仍无试读进度');
  const call = startCall(stage, '周衡');
  assert.ok(call.prompt.includes(A_ACTION) || call.prompt.includes('"actor": "周衡"') || call.prompt.includes('周衡'),
    '完整 prompt 应属真实该演员的请求');
});

test('R3-BB-A4 读源中仅另一项目 remember 变化：本场 Markdown 仍正常一次 start/prompt', async t => {
  const stage = await makeMarkdownStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  // 另一本书/项目（projectDir='book-b'）目录须在 propose 前存在：本场 scope 指纹在 propose 时固定，
  // 读源暂停期间若新建目录会改变工作区根目录指纹，那是另一码事（工作区被改）。
  await mkdir(join(stage.root, 'book-b'), { recursive: true });
  const gate = armReadGateAfterResolve(stage);
  stage.actorReply = async () => ({ outcome: 'act', text: A_ACTION });

  await proposeMarkdown(stage, s1);
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await gate.readEntered;
  assert.equal(gate.gated, true, '应停在 resolve 完成后的第一次来源 readText');

  // 读中：另一本书/项目（projectDir='book-b'）完成 remember，本场项目身份未被写代次影响。
  await rememberInProject(stage, s2, 'book-b', '另一本书的首章试稿：雾还没有散。\n');
  assert.equal(stage.bookRows(), 1, '另一项目的 remember 已提交（全局书位 1）');

  gate.release();
  const result = await pending;
  assertSuccess(result, 'rehearse', 'A4 另一项目变化');
  assert.equal(stage.starts.length, 1, '本场应仍正常启动一次');
  assert.equal(stage.prompts.length, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.dispatched, 1);
  assert.equal(result.dispatch.hostStarted, 1);
  assert.equal(stage.bookRows(), 1, '另一项目的进度仍在，未被本场试演改写');
});

test('R3-BB-A5 已确认宿主启动后才失效：如实 dispatched=1、迟到回包作废、无候选、不补发不重抽', async t => {
  const stage = await makeMarkdownStage(t);
  const s1 = stage.agent('s1');
  const s2 = stage.agent('s2');
  const replyEntered = Promise.withResolvers();
  const replyGate = Promise.withResolvers();
  const lateText = '迟到回包不应采用·R3-BB-A5';
  stage.actorReply = async () => {
    replyEntered.resolve();
    await replyGate.promise;
    return { outcome: 'speak', text: lateText };
  };

  await proposeMarkdown(stage, s1);
  stage.queueConfirm('entry-scene-actors');
  const pending = stage.entry('rehearse', {}, s1);
  await replyEntered.promise;
  await tick();
  await tick();

  // 宿主 startActivation 已 resolve（started 事件已发出）、演员回包仍挂起。
  assert.equal(stage.starts.length, 1, '已确认启动 1 次');
  assert.equal(stage.prompts.length, 1, '已发出 1 个完整 prompt');
  assert.equal(stage.replies.length, 0, '迟到回包尚未到达');

  // 确认启动之后，乙根会话 remember 提交：此次已实际启动的调用必须如实计数。
  await rememberOpeningAs(stage, s2, '乙在迟到回包前写定的首章：霜重了。\n');
  assert.equal(stage.bookRows(), 1, 'remember 提交完成');
  replyGate.resolve();

  const result = await pending;
  assertFailure(result, ['entry_scene_stale'], 'A5 迟到回包');
  assert.equal(result.dispatched, 1, '已确认宿主启动的 1 次必须如实计入，不能归零或虚增');
  assert.equal(result.rows, undefined, '迟到回包不得作为第二拍候选返回');
  assert.equal(stage.starts.length, 1, '不得补发');
  assert.equal(stage.prompts.length, 1, '不得多出 prompt');
  assert.equal(stage.replies.length, 1, '迟到回包确实到达并被丢弃');
  const rendered = stage.renderEntry({ action: 'rehearse' }, result);
  assert.equal(JSON.stringify(result).includes(lateText), false, '迟到回包文本不得随回执回显');
  assert.equal(rendered.includes(lateText), false, '迟到回包文本不得进入 render');
  assert.ok(result.message.includes('进入本地运行端 1 次'), result.message);
  assert.ok(result.message.includes('宿主演员启动 1 次'), `应写已确认的宿主启动次数：${result.message}`);
  assert.ok(result.message.includes('宿主实际发送回执与计费未知'), `应写发送回执与计费未知：${result.message}`);
  assert.equal(result.message.includes('已发出'), false, '不得写成已经发出调用');

  // 后续不得开第二拍或重抽；重试零新增。
  const beforeRetry = snapshot(stage, null);
  const retryRespond = await stage.entry('respond', {
    selected: ['entry-beat-late-ref-guess'], deliveries: [],
  }, s1);
  assertFailure(retryRespond, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'],
    'A5 重试 respond');
  const retryRehearse = await stage.entry('rehearse', {}, s1);
  assertFailure(retryRehearse, ['entry_scene_stale', 'entry_scene_conflict'], 'A5 重试 rehearse');
  assertSnapshot(stage, null, beforeRetry, 'A5 重试后');
  assert.equal(stage.starts.length, 1, '重试不得再派发');
  assert.equal(stage.prompts.length, 1);
  assert.equal(stage.resolveCalls.length, 1, '重试不得再 resolveCallConfig');
});

/* ========================================================================== */
/* B. 保留地点按收件人                                                         */
/* ========================================================================== */

test('R3-BB-B1 甲 location=保留地点 X、乙看全认出并被列 noticedBy：R2 把 X 泄给乙（修前红）→ conflict、零第二拍预检/启动/prompt、不回显、不可重抽', async t => {
  const { stage, probe, rowJia, rowBing } = await bFirstBeat(t, { blockedName: '阿蘅' });
  const before = snapshot(stage, probe);
  assert.equal(before.starts, 3, '第一拍三人各启动一次');
  assert.ok(before.preflightResolve > 0, '第一拍预检探针应有记录（用于比较第二拍零预检）');

  const args = {
    selected: [rowJia.ref, rowBing.ref],
    deliveries: [
      { ref: rowBing.ref, to: '沈砚', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowJia.ref, to: '阿蘅', channel: 'saw', fragment: B_ACTION, recognized: true },
    ],
    changes: [{ ref: rowJia.ref, actor: '沈砚', location: B_SECRET, noticedBy: ['阿蘅'] }],
  };
  const second = await stage.entry('respond', args, stage.agent('s1'));

  // 修前红：R2 把甲（有丙→甲 delivery 依据）的 location=X 经 noticedBy 直接转给无独立依据的乙。
  if (second.ok === true) {
    const yiCalls = stage.starts.filter(call => call.actor === '阿蘅');
    const leaked = yiCalls[yiCalls.length - 1];
    const noticed = JSON.stringify(leaked?.packet?.situation?.noticedChanges ?? null);
    assert.fail(
      'R3-BB-B1 期望按收件人 fail-closed（entry_scene_conflict），旧实现却 ok=true 并派了第二拍：'
      + `starts ${before.starts}→${stage.starts.length}，prompts ${before.prompts}→${stage.prompts.length}；`
      + `阿蘅 situation.noticedChanges=${noticed}；`
      + `阿蘅整份 packet 含 X=${JSON.stringify(leaked?.packet).includes(B_SECRET)}；`
      + `阿蘅完整 prompt 含 X=${String(leaked?.prompt?.includes(B_SECRET))}`,
    );
  }

  assertFailure(second, ['entry_scene_conflict'], 'B1');
  // 零第二拍预检、零新增 start/prompt/回包/resolve/作者问答。
  assertSnapshot(stage, probe, before, 'B1 conflict 后');
  assert.equal(stage.starts.length, 3, '不得新增第二拍 startActivation');
  assert.equal(stage.prompts.length, 3, '不得新增第二拍 prompt');
  assert.equal(stage.replies.length, 3, '不得新增第二拍回包');
  assert.equal(second.rows, undefined, '矛盾变化不得返回任何第二拍候选');
  assert.equal(second.dispatched, 3, '不得新增派发；只保留第一拍已确认的 3 次累计计数');

  // 回执与 render 都不得回显 X；已发出的所有 prompt（含第一拍）都不含 X。
  assertNoEcho(stage, args, second, B_LEAK_TOKENS, 'B1 conflict');
  assertNoPromptWith(stage, B_LEAK_TOKENS, 'B1 conflict 后');

  // 不能重抽：换一条（哪怕合法）变化/空 changes 都不能再次开第二拍。
  const beforeRetry = snapshot(stage, probe);
  const retry = await stage.entry('respond', {
    selected: [rowJia.ref, rowBing.ref],
    deliveries: [
      { ref: rowBing.ref, to: '沈砚', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowJia.ref, to: '阿蘅', channel: 'saw', fragment: B_ACTION, recognized: true },
    ],
    changes: [{ ref: rowJia.ref, actor: '沈砚', location: '檐下' }],
  }, stage.agent('s1'));
  assertFailure(retry, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], 'B1 重抽');
  assertSnapshot(stage, probe, beforeRetry, 'B1 重抽后');
  assert.equal(retry.rows, undefined);
  const retryRehearse = await stage.entry('rehearse', {}, stage.agent('s1'));
  assertFailure(retryRehearse, ['entry_scene_stale', 'entry_scene_conflict'], 'B1 重试 rehearse');
  assertSnapshot(stage, probe, beforeRetry, 'B1 重试 rehearse 后');
  assert.equal(stage.starts.length, 3, '重试后仍无第二拍');
  assert.equal(stage.prompts.length, 3);
});

test('R3-BB-B2 乙也明确收到含 X 的 delivery：允许第二拍；乙整份 packet + 完整 prompt 可见 X、noticedChanges 与 present 更新', async t => {
  const { stage, probe, rowJia, rowBing } = await bFirstBeat(t);
  const before = snapshot(stage, probe);
  assert.equal(before.starts, 3);

  const args = {
    selected: [rowJia.ref, rowBing.ref],
    deliveries: [
      { ref: rowBing.ref, to: '沈砚', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowBing.ref, to: '阿蘅', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowJia.ref, to: '阿蘅', channel: 'saw', fragment: B_ACTION, recognized: true },
    ],
    changes: [{ ref: rowJia.ref, actor: '沈砚', location: B_SECRET, noticedBy: ['阿蘅'] }],
  };
  const second = await stage.entry('respond', args, stage.agent('s1'));
  assertSuccess(second, 'respond', 'B2 乙有独立 delivery 依据');
  assert.equal(stage.starts.length, 6, '第二拍三人各一次 startActivation');
  assert.equal(second.dispatched, 6);
  assert.equal(second.rows.length, 3, '公开 rows 应有三人');
  assert.equal(stage.prompts.length, 6);

  const yi = startCall(stage, '阿蘅', 1);
  assert.deepEqual(yi.packet.situation.noticedChanges,
    [{ actor: '沈砚', from: B_PLACE, to: B_SECRET }],
    '乙有独立明确 delivery 含 X：noticedChanges 可给 X');
  assert.equal(JSON.stringify(yi.packet).includes(B_SECRET), true,
    '乙整份 packet 应可见 X（不只 perceived）');
  assert.equal(yi.prompt.includes(B_SECRET), true, '乙完整 prompt 应可见 X');
  assert.ok(Array.isArray(yi.packet.perceived) && yi.packet.perceived.some(
    item => item.channel === 'heard' && item.recognizedFrom === '祁伯' && item.fragment === B_SPEECH),
  '乙的 perceived 应含收到的 heard 与认源');
  assert.equal(yi.packet.situation.present.includes('沈砚'), false, '乙知道甲已离开：present 移除甲');
  // 甲自己的合法变化照常：location=X。
  const jia = startCall(stage, '沈砚', 1);
  assert.equal(jia.packet.situation.location, B_SECRET);
  // 有独立依据的观察者仍照常预检/派发。
  assert.ok(probe.resolve > before.preflightResolve, '第二拍应确有预检（探针能观察到）');
});

test('R3-BB-B3 乙未列 noticedBy：不补全 noticedChanges/present，乙整份请求无 X；甲凭自己 delivery 依据 location=X 照常', async t => {
  const { stage, probe, rowJia, rowBing } = await bFirstBeat(t, { blockedName: '阿蘅' });
  const before = snapshot(stage, probe);
  assert.equal(before.starts, 3);

  const args = {
    selected: [rowJia.ref, rowBing.ref],
    deliveries: [
      { ref: rowBing.ref, to: '沈砚', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowJia.ref, to: '阿蘅', channel: 'saw', fragment: B_ACTION, recognized: true },
    ],
    // 不列 noticedBy：只有变化者甲自己知道自己的变化；甲自己的 delivery 依据使其 location=X 合法。
    changes: [{ ref: rowJia.ref, actor: '沈砚', location: B_SECRET }],
  };
  const second = await stage.entry('respond', args, stage.agent('s1'));
  assertSuccess(second, 'respond', 'B3 乙未列 noticedBy');
  assert.equal(stage.starts.length, 6, '第二拍三人各一次 startActivation');
  assert.equal(second.dispatched, 6);
  assert.equal(second.rows.length, 3);

  const yi = startCall(stage, '阿蘅', 1);
  assert.equal(Object.hasOwn(yi.packet.situation, 'noticedChanges'), false,
    '乙未列 noticedBy：不得收到 noticedChanges');
  assert.deepEqual(yi.packet.situation.present, ['沈砚'],
    '乙未列 noticedBy：present 不补全也不移除甲');
  assert.equal(yi.packet.situation.location, B_PLACE, '乙本人位置不变');
  assertNoTokensInRequest(yi, B_LEAK_TOKENS, 'B3 未列 noticedBy 的乙');

  // 甲自己有合法依据：自己的变化照常生效，自己的请求可见 X。
  const jia = startCall(stage, '沈砚', 1);
  assert.equal(jia.packet.situation.location, B_SECRET, '甲有 delivery 依据，location=X 照常');
  assert.deepEqual(jia.packet.situation.noticedChanges,
    [{ actor: '沈砚', from: B_PLACE, to: B_SECRET }], '变化者自己知道自己的变化');
  assert.equal(jia.prompt.includes(B_SECRET), true, '甲自己的完整 prompt 可含自己已知的 X');

  // 公开 rows 与 render 都是成功形状（正常第二拍，非冲突）。
  assert.equal(second.rows.some(row => row.actor === '阿蘅'), true);
  const rendered = stage.renderEntry(args, second);
  assert.equal(typeof rendered, 'string');
  assert.equal(rendered.length > 0, true);
});

test('R3-BB-B4 普通非保留地点与普通 doing + noticedBy 照常：乙收到 normal 新地点、noticedChanges 与 present 更新，且仍无 X', async t => {
  const { stage, probe, rowJia, rowBing } = await bFirstBeat(t, { blockedName: '阿蘅' });
  const before = snapshot(stage, probe);
  const normalPlace = '檐下';
  const normalDoing = '站在檐下听雨';

  const args = {
    selected: [rowJia.ref, rowBing.ref],
    deliveries: [
      { ref: rowBing.ref, to: '沈砚', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowJia.ref, to: '阿蘅', channel: 'saw', fragment: B_ACTION, recognized: true },
    ],
    changes: [{ ref: rowJia.ref, actor: '沈砚', location: normalPlace, doing: normalDoing, noticedBy: ['阿蘅'] }],
  };
  const second = await stage.entry('respond', args, stage.agent('s1'));
  assertSuccess(second, 'respond', 'B4 普通非保留地点');
  assert.equal(stage.starts.length, 6, '普通非保留地点不误伤：第二拍三人各一次');
  assert.equal(second.dispatched, 6);
  assert.equal(second.rows.length, 3);

  const yi = startCall(stage, '阿蘅', 1);
  assert.deepEqual(yi.packet.situation.noticedChanges,
    [{ actor: '沈砚', from: B_PLACE, to: normalPlace }],
    '普通非保留地点 + noticedBy：乙应收到 noticedChanges');
  assert.equal(yi.prompt.includes(normalPlace), true, '乙完整 prompt 应含普通新地点');
  assert.equal(yi.packet.situation.present.includes('沈砚'), false, '乙知道甲已离开：present 移除甲');
  assertNoTokensInRequest(yi, B_LEAK_TOKENS, 'B4 普通地点的乙');

  const jia = startCall(stage, '沈砚', 1);
  assert.equal(jia.packet.situation.location, normalPlace);
  assert.equal(jia.packet.situation.doing, normalDoing, '普通 changes.doing 照常生效');
  assert.equal(second.rows.some(row => row.actor === '沈砚'), true);
});

test('R3-BB-B5 两名被列观察者仅一人有独立依据：按收件人整条 conflict，丁不得由 noticedBy 获得 X；零第二拍预检/启动/prompt', async t => {
  const { stage, probe, rowJia, rowBing } = await bFirstBeat(t, { blockedName: '阿芷', withDing: true });
  const before = snapshot(stage, probe);
  assert.equal(before.starts, 4, '第一拍四人各启动一次');
  assert.ok(before.preflightResolve > 0);

  const args = {
    selected: [rowJia.ref, rowBing.ref],
    deliveries: [
      { ref: rowBing.ref, to: '沈砚', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowBing.ref, to: '阿蘅', channel: 'heard', fragment: B_SPEECH, recognized: true },
      { ref: rowJia.ref, to: '阿蘅', channel: 'saw', fragment: B_ACTION, recognized: true },
      { ref: rowJia.ref, to: '阿芷', channel: 'saw', fragment: B_ACTION, recognized: true },
    ],
    // 阿蘅有 heard(X) 的独立依据；阿芷只有 saw 动作与“被列入 noticedBy”，没有 X 的独立依据。
    changes: [{ ref: rowJia.ref, actor: '沈砚', location: B_SECRET, noticedBy: ['阿蘅', '阿芷'] }],
  };
  const second = await stage.entry('respond', args, stage.agent('s1'));

  if (second.ok === true) {
    const dingCalls = stage.starts.filter(call => call.actor === '阿芷');
    const leaked = dingCalls[dingCalls.length - 1];
    assert.fail(
      'R3-BB-B5 期望按收件人逐个核依据（阿芷无 X 依据 → conflict）；旧实现却 ok=true 并派了第二拍：'
      + `starts ${before.starts}→${stage.starts.length}；`
      + `阿芷 noticedChanges=${JSON.stringify(leaked?.packet?.situation?.noticedChanges ?? null)}；`
      + `阿芷整份 packet 含 X=${JSON.stringify(leaked?.packet).includes(B_SECRET)}；`
      + `prompt 含 X=${String(leaked?.prompt?.includes(B_SECRET))}`,
    );
  }

  assertFailure(second, ['entry_scene_conflict'], 'B5 多观察者');
  assertSnapshot(stage, probe, before, 'B5 conflict 后');
  assert.equal(second.rows, undefined);
  assert.equal(second.dispatched, 4, '只保留第一拍已确认的 4 次累计计数，无新增');
  assertNoEcho(stage, args, second, B_LEAK_TOKENS, 'B5 conflict');
  assertNoPromptWith(stage, B_LEAK_TOKENS, 'B5 conflict 后');
  const beforeRetry = snapshot(stage, probe);
  const retry = await stage.entry('respond', {
    selected: [rowJia.ref, rowBing.ref], deliveries: [], changes: [{ ref: rowJia.ref, actor: '沈砚', location: '檐下' }],
  }, stage.agent('s1'));
  assertFailure(retry, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], 'B5 重抽');
  assertSnapshot(stage, probe, beforeRetry, 'B5 重抽后');
  assert.equal(stage.starts.length, 4);
});

/* ========================================================================== */
/* C. noticedBy 参数说明与四输入对照                                            */
/* ========================================================================== */

test('R3-BB-C1 实际注册 writing_entry_scene 的 noticedBy.description：省略=无人、完整列名条件、保留地点按收件人独立依据（R2 修前红）', async t => {
  const stage = await makeStage(t);
  const { tool, noticedBy, description } = readNoticedBySchema(stage);
  assert.equal(typeof noticedBy.type, 'string', 'noticedBy 应有类型');
  assert.equal(stage.host.registered.get('writing_entry_scene'), tool, '读到的就是实际注册的同一工具对象');
  assertNoticedByDescription(description);
});

test('R3-BB-C2 同一实际注册工具的四输入：看全认出省略 / 显式[] / 显式列出 / 只见片段却列出，逐项与说明一致', async t => {
  const stage = await makeStage(t);
  const probe = instrumentPreflight(stage);
  const { tool, description } = readNoticedBySchema(stage);
  const registration = () => stage.host.registered.get('writing_entry_scene');
  assert.equal(registration(), tool, '起始：读到的就是实际注册的同一工具对象');

  // 1) 看全该 ref 动作 + 认出 actor + 省略 noticedBy → 默认无人（仅变化者自知）。
  {
    const { agent, rowJia } = await cFirstBeat(stage, 'c1');
    assert.equal(stage.starts.length, 2, '第一拍两人各一次 startActivation');
    const args = {
      selected: [rowJia.ref],
      deliveries: [{ ref: rowJia.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_FULL, recognized: true }],
      changes: [{ ref: rowJia.ref, actor: '谢临', location: C_LOCATION, doing: C_DOING }],
    };
    const result = await stage.entry('respond', args, agent);
    assertSuccess(result, 'respond', 'C2-1 省略 noticedBy');
    assert.equal(stage.starts.length, 4);
    const yi = startCall(stage, '温禾', 1); // 温禾第 1 次是第一拍，第 2 次才是第二拍
    assert.equal(Object.hasOwn(yi.packet.situation, 'noticedChanges'), false,
      '省略 noticedBy=无人注意到：乙不得收到 noticedChanges');
    assert.deepEqual(yi.packet.situation.present, ['谢临'], '省略 noticedBy：乙 present 保持原值，不补全');
    assert.equal(yi.prompt.includes('"noticedChanges"'), false, '乙完整 prompt 不得出现 noticedChanges');
    assert.equal(yi.prompt.includes(C_ACTION_FULL), true, '乙确实看全动作：perceived 原样保留');
    // 变化确实成立：甲自己知道自己的变化。
    const jia = startCall(stage, '谢临', 1);
    assert.deepEqual(jia.packet.situation.noticedChanges,
      [{ actor: '谢临', from: '内堂', to: C_LOCATION }], '甲自己仍知道自己的变化');
    assert.equal(registration(), tool, '第 1 个输入后仍是同一注册工具对象');
  }

  // 2) 看全 + 认出 + 显式 noticedBy:[] → 与省略同：无人注意到。
  {
    const { agent, rowJia } = await cFirstBeat(stage, 'c2');
    assert.equal(stage.starts.length, 6);
    const args = {
      selected: [rowJia.ref],
      deliveries: [{ ref: rowJia.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_FULL, recognized: true }],
      changes: [{ ref: rowJia.ref, actor: '谢临', location: C_LOCATION, doing: C_DOING, noticedBy: [] }],
    };
    const result = await stage.entry('respond', args, agent);
    assertSuccess(result, 'respond', 'C2-2 显式 []');
    assert.equal(stage.starts.length, 8);
    const yi = startCall(stage, '温禾', 3);
    assert.equal(Object.hasOwn(yi.packet.situation, 'noticedChanges'), false,
      '显式 noticedBy:[] 与省略同：乙不得收到 noticedChanges');
    assert.deepEqual(yi.packet.situation.present, ['谢临'], '显式 noticedBy:[]：乙 present 保持原值');
    assert.equal(yi.prompt.includes('"noticedChanges"'), false);
    assert.equal(yi.prompt.includes(C_ACTION_FULL), true, '乙实际看全动作仍在 perceived');
    assert.equal(registration(), tool, '第 2 个输入后仍是同一注册工具对象');
  }

  // 3) 看全 + 认出 + 显式 noticedBy:['温禾'] → 乙收到完整 noticedChanges 并更新 present。
  {
    const { agent, rowJia } = await cFirstBeat(stage, 'c3');
    assert.equal(stage.starts.length, 10);
    const args = {
      selected: [rowJia.ref],
      deliveries: [{ ref: rowJia.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_FULL, recognized: true }],
      changes: [{ ref: rowJia.ref, actor: '谢临', location: C_LOCATION, doing: C_DOING, noticedBy: ['温禾'] }],
    };
    const result = await stage.entry('respond', args, agent);
    assertSuccess(result, 'respond', 'C2-3 显式列出');
    assert.equal(stage.starts.length, 12);
    const yi = startCall(stage, '温禾', 5);
    assert.deepEqual(yi.packet.situation.noticedChanges,
      [{ actor: '谢临', from: '内堂', to: C_LOCATION }],
      '显式列出且看全+认出：乙应收到完整 noticedChanges');
    assert.equal(yi.packet.situation.present.includes('谢临'), false, '乙 present 应更新（移除已离开的甲）');
    assert.equal(yi.prompt.includes('"noticedChanges"'), true, '乙完整 prompt 应含 noticedChanges');
    assert.equal(yi.prompt.includes(C_LOCATION), true, '乙完整 prompt 应含新地点');
    assert.equal(registration(), tool, '第 3 个输入后仍是同一注册工具对象');
  }

  // 4) 只见片段却列 noticedBy:['温禾'] → fail-closed，零第二拍预检/启动/prompt，不能重抽。
  {
    const { agent, rowJia } = await cFirstBeat(stage, 'c4');
    assert.equal(stage.starts.length, 14);
    const before = snapshot(stage, probe);
    const args = {
      selected: [rowJia.ref],
      deliveries: [{ ref: rowJia.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_START, recognized: true }],
      changes: [{ ref: rowJia.ref, actor: '谢临', location: C_LOCATION, doing: C_DOING, noticedBy: ['温禾'] }],
    };
    const blocked = await stage.entry('respond', args, agent);
    assertFailure(blocked,
      ['entry_scene_stale', 'entry_scene_invalid', 'entry_scene_conflict'], 'C2-4 只见片段却列出');
    assert.equal(blocked.rows, undefined, '只见片段却列 noticedBy 不得返回候选');
    assertSnapshot(stage, probe, before, 'C2-4 blocked 后（零第二拍预检/启动/prompt）');
    assert.equal(stage.starts.length, 14, '不得派出第二拍');
    assert.equal(stage.prompts.length, 14, '不得产生新 prompt');
    // 上三例成功第二拍中乙确实看全了动作，已有 prompt 含完整动作是合法见闻；这里只核本轮绝不新增。
    assert.equal(stage.prompts.slice(before.prompts).length, 0, 'C2-4 被拒后不得有任何新 prompt');
    // 已消耗本场 respond：不能换空 changes 重抽。
    const retry = await stage.entry('respond', {
      selected: [rowJia.ref], deliveries: [{ ref: rowJia.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_FULL, recognized: true }],
      changes: [{ ref: rowJia.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['温禾'] }],
    }, agent);
    assertFailure(retry, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], 'C2-4 重抽');
    assertSnapshot(stage, probe, before, 'C2-4 重抽后仍零新增');
    assert.equal(registration(), tool, '第 4 个输入后仍是同一注册工具对象');
  }

  // 描述在四次真实输入后仍是同一份（说明来自同一注册工具，不是另一次 apply/副本）。
  assert.equal(readNoticedBySchema(stage).description, description, '四次输入期间读取的是同一注册工具说明');
});

test('R3-BB-C3 显式列名的其余条件与说明一致：本人/重复/不在场 invalid，未认源/只听非 saw blocked，均 fail-closed 零第二拍、不可重抽', async t => {
  const stage = await makeStage(t);
  const probe = instrumentPreflight(stage);
  const { description } = readNoticedBySchema(stage);

  const sawFull = row => ({ ref: row.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_FULL, recognized: true });

  /** 一轮“应该被拒”的输入：先真实第一拍，再 respond 必拒，且零第二拍预检/启动/prompt。 */
  async function rejectedCase(agentId, label, { jiaReply, buildArgs } = {}) {
    const before = snapshot(stage, probe);
    const { agent, rowJia } = await cFirstBeat(stage, agentId, jiaReply);
    const mid = snapshot(stage, probe);
    assert.equal(mid.starts, before.starts + 2, `${label} 第一拍应新增 2 次 startActivation`);
    const args = buildArgs(rowJia);
    const result = await stage.entry('respond', args, agent);
    assertFailure(result, ['entry_scene_stale', 'entry_scene_invalid', 'entry_scene_conflict'], label);
    assert.equal(result.rows, undefined, `${label} 不得返回候选`);
    assertSnapshot(stage, probe, mid, `${label} 受拒后（零第二拍预检/启动/prompt）`);
    const retry = await stage.entry('respond', {
      selected: [rowJia.ref], deliveries: [sawFull(rowJia)],
      changes: [{ ref: rowJia.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['温禾'] }],
    }, agent);
    assertFailure(retry, ['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'], `${label} 重抽`);
    assertSnapshot(stage, probe, mid, `${label} 重抽后仍零新增`);
    return { result, args };
  }

  // 1) 列本人（变化者本人）→ invalid。
  await rejectedCase('c5', 'C3-本人', {
    buildArgs: row => ({
      selected: [row.ref], deliveries: [sawFull(row)],
      changes: [{ ref: row.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['谢临'] }],
    }),
  });
  // 2) 重复列名 → invalid。
  await rejectedCase('c6', 'C3-重复', {
    buildArgs: row => ({
      selected: [row.ref], deliveries: [sawFull(row)],
      changes: [{ ref: row.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['温禾', '温禾'] }],
    }),
  });
  // 3) 不在场（不在本场 people）→ invalid。
  await rejectedCase('c7', 'C3-不在场', {
    buildArgs: row => ({
      selected: [row.ref], deliveries: [sawFull(row)],
      changes: [{ ref: row.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['路外人'] }],
    }),
  });
  // 4) 看全但未认源（recognized:false）→ blocked。
  await rejectedCase('c8', 'C3-未认源', {
    buildArgs: row => ({
      selected: [row.ref],
      deliveries: [{ ref: row.ref, to: '温禾', channel: 'saw', fragment: C_ACTION_FULL, recognized: false }],
      changes: [{ ref: row.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['温禾'] }],
    }),
  });
  // 5) 只“听见”而非 saw（带 actionText 的 speak 够改变处境，但 heard 不是看见）→ blocked。
  await rejectedCase('c9', 'C3-非saw', {
    jiaReply: { outcome: 'speak', text: C_SPEAK, actionText: C_ACTION_FULL },
    buildArgs: row => ({
      selected: [row.ref],
      deliveries: [{ ref: row.ref, to: '温禾', channel: 'heard', fragment: C_SPEAK, recognized: true }],
      changes: [{ ref: row.ref, actor: '谢临', location: C_LOCATION, noticedBy: ['温禾'] }],
    }),
  });

  // 说明文案里确实写了这些条件（与上面的实际拒绝一致）。
  assert.match(description, /不含本人/u, '说明应写不含本人');
  assert.match(description, /不重复/u, '说明应写不重复');
  assert.match(description, /(本场|people)/u, '说明应写在场');
  assert.match(description, /(已认源|recognizedFrom)/u, '说明应写认源');
  assert.match(description, /saw/u, '说明应写 saw 接收者');
  assert.equal(stage.starts.length, 2 * 5, '五轮各第一拍 2 次，均无第二拍 startActivation');
  assert.equal(stage.prompts.length, 2 * 5, '五轮各第一拍 2 个 prompt，均无第二拍 prompt');
});
