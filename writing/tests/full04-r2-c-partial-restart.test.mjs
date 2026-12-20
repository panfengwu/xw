/**
 * 全线 04 R2 C 线｜C2：第二拍只启动 1 人 / 启动 3 人后改来源失效——
 * 首个失败回执写“本次第二拍新增 1/3”，新 callId 重提与失败后 rehearse 须把前次归历史：
 *   本场累计 6/4；第一拍 3/2；此前第二拍 1/3；本次新增 0 次
 * 同 callId 重放必须原样返回旧回执；新 callId 重提零新增；state 丢弃后再提交只报未知。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIRST,
  firstBeat,
  countsOf,
  assertFailureShape,
} from './support/full04-c-fixture.mjs';
import {
  C1,
  C2,
  C3,
  MD_PATH,
  MD_TEXT,
  ALL_SILENT,
  respondArgsFor,
  changeMarkdown,
} from './support/full04-r1-c-fixture.mjs';
import {
  interceptPresetResolve,
  makeRunPreflightGate,
  assertHistorySplit,
  assertCurrentSecondIncrement,
  assertReplayIsFrozen,
} from './support/full04-r2-c-fixture.mjs';
import { tick } from './support/entry-scene-r2-harness.mjs';

async function oneStartFailure(t, callId) {
  const { stage, first } = await firstBeat(t, {
    second: ALL_SILENT,
    markdown: MD_TEXT,
    sourcePath: MD_PATH,
  });
  const args = respondArgsFor(first, [C1, C2, C3], FIRST);
  const gate = makeRunPreflightGate({ allow: 1, block: 2 });
  const control = interceptPresetResolve(stage, gate.onCall);
  const pending = stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  await Promise.all([gate.allBlocked, stage.waitForStarts(4)]);
  await tick();
  assert.equal(stage.starts.length, 4, '第二拍应恰好只启动 1 人（首拍 3 + 次拍 1）');
  assert.equal(stage.prompts.length, 4);
  assert.equal(control.calls, 6);
  const before = countsOf(stage);
  await changeMarkdown(stage, '\n- 第二拍只启动 1 人后改的资料。\n');
  gate.release();
  const result = await pending;
  return { stage, args, before, result };
}

async function threeStartFailure(t, callId) {
  const { stage, first } = await firstBeat(t, {
    second: ALL_SILENT,
    markdown: MD_TEXT,
    sourcePath: MD_PATH,
  });
  const args = respondArgsFor(first, [C1, C2, C3], FIRST);
  const entered = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let count = 0;
  stage.actorReply = async () => {
    count += 1;
    if (count === 3) entered.resolve();
    await gate.promise;
    return { outcome: 'silent', text: '' };
  };
  const pending = stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  await entered.promise;
  await tick();
  assert.equal(stage.starts.length, 6, '第二拍 3 人均已真实启动');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 3, '第二拍回包尚在途');
  const before = countsOf(stage);
  await changeMarkdown(stage, '\n- 第二拍启动 3 人后改的资料。\n');
  gate.resolve();
  const result = await pending;
  return { stage, args, before, result };
}

test('04R2-C2 第二拍只启动1人后失效：首失败当次1；同callId旧回执；新callId与直接rehearse归历史4/6；随后未知', async t => {
  const callId = 'full04-r2-c-one-start';
  const { stage, args, before, result } = await oneStartFailure(t, callId);

  assertFailureShape(result, '仅启动1人首失败');
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(result.dispatched, 4, 'dispatched=首拍3+次拍已确认启动1=4');
  assert.equal(Object.hasOwn(result, 'rows'), false, '失败无候选（即使已启动1人，结果也整批作废）');
  assert.equal(Object.hasOwn(result, 'retainable'), false, '失败不保留可保留 ref');
  assert.equal(result.message.includes('本地替身'), false, '生产文案不得出现“本地替身”');
  // 首个失败：当次增量必须如实是 1（不是 3，也不是历史/累计）。
  assertCurrentSecondIncrement(result.message, { entered: 3, started: 1 }, '1人启动首失败');
  assert.ok(result.message.includes('本场累计：进入本地运行端 6 次；宿主演员启动 4 次'), result.message);
  assert.ok(result.message.includes('本场第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次'), result.message);
  assert.ok(result.message.includes('第二拍已进入本地运行端 3 次（记录到的宿主启动尝试 1 次、已确认启动 1 次）'),
    `1 人已确认启动应报 1 次尝试/1 次确认：${result.message}`);
  assert.ok(result.message.includes('已有确认启动为证，转送内容可能已被演员运行端读到'), result.message);
  assert.equal(result.message.includes('只有本地运行端进入'), false, '已有确认启动时不得说只有本地进入');
  assert.equal(result.message.includes('本地替身'), false);
  assert.equal(result.message.includes('本次未新增派发'), false, '首个失败确实新增过，不得写本次未新增派发');
  assert.ok(result.message.includes('整批作废') && result.message.includes('不重抽'), result.message);
  assert.ok(result.message.includes('计费未知'), result.message);
  const firstRender = stage.renderEntry({ action: 'respond' }, result);
  for (const token of [
    '本次第二拍新增：进入本地运行端 3 次；宿主演员启动 1 次',
    '已有确认启动为证，转送内容可能已被演员运行端读到',
    '整批作废', '不重抽',
  ]) {
    assert.ok(firstRender.includes(token), `首失败 render 应含「${token}」：${firstRender}`);
  }
  assert.equal(firstRender.includes('本地替身'), false, 'render 不得出现“本地替身”');

  // 实际计数：首拍3 + 第二拍只启动1人（starts 4 / prompts 4 / replies 4），无新书位。
  assert.deepEqual(countsOf(stage), { ...before, starts: 4, prompts: 4, replies: 4 },
    '首失败后真实计数：starts=4 prompts=4 replies=4');
  assert.equal(before.starts, 4);
  assert.equal(before.prompts, 4);
  assert.equal(stage.starts[0].actor, C1, '首拍按 people 顺序启动 3 人');
  assert.equal(stage.starts.length, 4, '第二拍只启动 1 人，且未补发其余 2 人');
  assert.equal(stage.bookRows(), 0);

  // 同 callId 重放：逐字旧回执，仍然当次1，不新增。
  const replay = await stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  assertReplayIsFrozen(result, replay, '1人启动首失败同callId重放');
  assert.equal(replay.dispatched, 4);
  assert.equal(stage.starts.length, 4, '同 callId 重放不新增启动');

  // 新 callId 重提：前次归历史（第一拍3 / 此前第二拍1 / 累计4 host）；此次0。
  const retry = await stage.entry('respond', args);
  assertFailureShape(retry, '1人启动失败后新callId重提');
  assert.equal(retry.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(retry, 'dispatched'), false, 'beat 清空后重提不回写 dispatched（旧形）');
  assertHistorySplit(retry.message, {
    totalEntered: 6, totalStarted: 4,
    firstEntered: 3, firstStarted: 3,
    prevEntered: 3, prevStarted: 1,
  }, '1人启动新callId重提');
  assert.ok(retry.message.includes('此前第二拍：进入本地运行端 3 次；宿主演员启动 1 次'), retry.message);
  assert.equal(retry.message.includes('本次第二拍新增'), false, '前次1不得再被称作本次第二拍新增');
  assert.ok(retry.message.includes('本次未新增派发'), retry.message);
  assert.ok(retry.message.includes('本次新增 0 次'), retry.message);
  assert.equal(stage.starts.length, 4, '新 callId 重提零新增启动');
  assert.equal(stage.prompts.length, 4);
  assert.equal(stage.replies.length, 4);
  assert.equal(stage.bookRows(), 0);
  assert.equal(stage.starts.length, 4, '重提无新子会话');
  const retryRender = stage.renderEntry({ action: 'respond' }, retry);
  for (const token of [
    '本场累计：进入本地运行端 6 次；宿主演员启动 4 次',
    '第一拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '此前第二拍：进入本地运行端 3 次；宿主演员启动 1 次',
    '本次新增 0 次',
  ]) {
    assert.ok(retryRender.includes(token), `重提 render 应含历史/当次「${token}」：${retryRender}`);
  }
  assert.equal(retryRender.includes('本次第二拍新增'), false, '重提 render 不得把前次叫本次第二拍新增');
  // 同 callId 旧回执在新重提之后仍原样可重放。
  const replayAfter = await stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  assertReplayIsFrozen(result, replayAfter, '新callId重提后旧callId重放');
  assert.equal(stage.starts.length, 4);

  // 新重提 stale 已丢 state：再 respond / rehearse 只报未知，不反推旧数，零新增。
  const again = await stage.entry('respond', args);
  assertFailureShape(again, '1人启动 state 丢后再次 respond');
  assert.equal(again.code, 'entry_scene_stale');
  assert.ok(again.message.includes('本场累计：未知'), again.message);
  assert.equal(again.message.includes('进入本地运行端 6 次'), false);
  assert.equal(again.message.includes('本次第二拍新增：'), false);
  assert.equal(Object.hasOwn(again, 'dispatched'), false);
  const rehearseAfter = await stage.entry('rehearse');
  assert.equal(rehearseAfter.ok, false);
  assert.ok(rehearseAfter.message.includes('未知'), rehearseAfter.message);
  assert.equal(rehearseAfter.message.includes('进入本地运行端 6 次'), false);
  assert.equal(stage.starts.length, 4, '最终仍零新增（starts/prompts/replies 不再增加）');
  assert.equal(stage.prompts.length, 4);
  assert.equal(stage.replies.length, 4);
});

test('04R2-C3 第二拍只启动1人失败后直接 rehearse（state 尚在）：历史分列 4/6，不称本次第二拍新增1；随后重提未知', async t => {
  const callId = 'full04-r2-c-one-start-rehearse';
  const { stage, args, result } = await oneStartFailure(t, callId);
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(stage.starts.length, 4);
  assert.equal(Object.hasOwn(result, 'rows'), false);

  const rehearse = await stage.entry('rehearse');
  assertFailureShape(rehearse, '1人启动失败后直接 rehearse');
  assert.equal(rehearse.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(rehearse, 'dispatched'), false, 'rehearse stale 不虚报 beat（beat 已清空）');
  assertHistorySplit(rehearse.message, {
    totalEntered: 6, totalStarted: 4,
    firstEntered: 3, firstStarted: 3,
    prevEntered: 3, prevStarted: 1,
  }, '1人启动失败后直接 rehearse');
  assert.equal(rehearse.message.includes('本次第二拍新增'), false,
    '失败后 rehearse 不得再把前次第二拍 1 叫本次第二拍新增');
  assert.ok(rehearse.message.includes('本次新增 0 次'), rehearse.message);
  const rehearseRender = stage.renderEntry({ action: 'rehearse' }, rehearse);
  for (const token of [
    '本场累计：进入本地运行端 6 次；宿主演员启动 4 次',
    '第一拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '此前第二拍：进入本地运行端 3 次；宿主演员启动 1 次',
    '本次新增 0 次',
  ]) {
    assert.ok(rehearseRender.includes(token), `rehearse render 应含历史/当次「${token}」：${rehearseRender}`);
  }
  assert.equal(rehearseRender.includes('本次第二拍新增'), false);
  assert.equal(stage.starts.length, 4, 'rehearse 拒绝零新增');
  assert.equal(stage.prompts.length, 4);

  // 这次 rehearse stale 丢 state：再重提只能未知。
  const retry = await stage.entry('respond', args);
  assertFailureShape(retry, 'rehearse 后再重提');
  assert.equal(retry.code, 'entry_scene_stale');
  assert.ok(retry.message.includes('本场累计：未知'), retry.message);
  assert.equal(retry.message.includes('进入本地运行端 6 次'), false);
  assert.equal(Object.hasOwn(retry, 'dispatched'), false);
  assert.equal(stage.starts.length, 4, '再重提仍零新增');
});

test('04R2-C4 第二拍启动3人后失效：首失败当次3；同callId旧回执；新callId归历史6/6；随后未知；重提零新增', async t => {
  const callId = 'full04-r2-c-three-start';
  const { stage, args, before, result } = await threeStartFailure(t, callId);

  assertFailureShape(result, '3人启动首失败');
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(result.dispatched, 6, 'dispatched=首拍3+次拍3=6');
  assert.equal(Object.hasOwn(result, 'rows'), false, '整批作废，无候选');
  assert.equal(Object.hasOwn(result, 'retainable'), false);
  assert.equal(result.message.includes('本地替身'), false, '生产文案不得出现“本地替身”');
  assertCurrentSecondIncrement(result.message, { entered: 3, started: 3 }, '3人启动首失败');
  assert.ok(result.message.includes('本场累计：进入本地运行端 6 次；宿主演员启动 6 次'), result.message);
  assert.ok(result.message.includes('本场第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次'), result.message);
  assert.ok(result.message.includes('第二拍已进入本地运行端 3 次（记录到的宿主启动尝试 3 次、已确认启动 3 次）'),
    `3 人已确认启动应报 3 次尝试/3 次确认：${result.message}`);
  assert.ok(result.message.includes('已有确认启动为证，转送内容可能已被演员运行端读到'), result.message);
  assert.equal(result.message.includes('只有本地运行端进入'), false, '已有确认启动时不得说只有本地进入');
  assert.equal(result.message.includes('本地替身'), false);
  assert.equal(result.message.includes('本次未新增派发'), false);
  assert.ok(result.message.includes('整批作废') && result.message.includes('不重抽'), result.message);
  const firstRender = stage.renderEntry({ action: 'respond' }, result);
  for (const token of [
    '本次第二拍新增：进入本地运行端 3 次；宿主演员启动 3 次',
    '已有确认启动为证，转送内容可能已被演员运行端读到',
    '整批作废', '不重抽',
  ]) {
    assert.ok(firstRender.includes(token), `3人启动首失败 render 应含「${token}」：${firstRender}`);
  }
  assert.equal(firstRender.includes('本地替身'), false);

  assert.deepEqual(countsOf(stage), { ...before, starts: 6, prompts: 6, replies: 6 },
    '首失败后真实计数：starts=6 prompts=6 replies=6');
  assert.equal(stage.starts.length, 6);
  assert.equal(stage.bookRows(), 0);

  const replay = await stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  assertReplayIsFrozen(result, replay, '3人启动首失败同callId重放');
  assert.equal(replay.dispatched, 6);
  assert.equal(stage.starts.length, 6, '同 callId 重放不新增启动');

  const retry = await stage.entry('respond', args);
  assertFailureShape(retry, '3人启动失败后新callId重提');
  assert.equal(retry.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(retry, 'dispatched'), false);
  assertHistorySplit(retry.message, {
    totalEntered: 6, totalStarted: 6,
    firstEntered: 3, firstStarted: 3,
    prevEntered: 3, prevStarted: 3,
  }, '3人启动新callId重提');
  assert.ok(retry.message.includes('此前第二拍：进入本地运行端 3 次；宿主演员启动 3 次'), retry.message);
  assert.equal(retry.message.includes('本次第二拍新增'), false, '前次3不得再被称作本次第二拍新增');
  assert.ok(retry.message.includes('本次未新增派发'), retry.message);
  assert.ok(retry.message.includes('本次新增 0 次'), retry.message);
  assert.equal(stage.starts.length, 6, '新 callId 重提零新增启动');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6);
  const retryRender = stage.renderEntry({ action: 'respond' }, retry);
  for (const token of [
    '本场累计：进入本地运行端 6 次；宿主演员启动 6 次',
    '第一拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '此前第二拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '本次新增 0 次',
  ]) {
    assert.ok(retryRender.includes(token), `3人重提 render 应含历史/当次「${token}」：${retryRender}`);
  }
  assert.equal(retryRender.includes('本次第二拍新增'), false);

  const again = await stage.entry('respond', args);
  assertFailureShape(again, '3人启动 state 丢后再次 respond');
  assert.equal(again.code, 'entry_scene_stale');
  assert.ok(again.message.includes('本场累计：未知'), again.message);
  assert.equal(again.message.includes('进入本地运行端 6 次'), false);
  assert.equal(again.message.includes('本次第二拍新增：'), false);
  assert.equal(Object.hasOwn(again, 'dispatched'), false);
  const rehearseAfter = await stage.entry('rehearse');
  assert.equal(rehearseAfter.ok, false);
  assert.ok(rehearseAfter.message.includes('未知'), rehearseAfter.message);
  assert.equal(stage.starts.length, 6, '最终零新增');
});
