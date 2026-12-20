/**
 * 全线 04 R2 C 线｜C1：第二拍只进入本地运行端、尚无任何宿主启动尝试/确认/未知。
 *
 * 可控 Promise gate（不 sleep、不编码读源序号）：首拍后包 agentPresets.resolve，
 * 放过第二拍 dispatch 的 3 次预检，挂起 3 个 runtime.run 内的 preflight（即已进入
 * 本地运行端、但还没走到最后一次启动前复核）→ 改合成 Markdown 来源 → 放行。
 * 期望回执如实说“进入本地运行端 3 次、宿主演员启动 0 次（未发送）”，不得声称
 * 有启动尝试/已确认启动/已读到，更不得写“本地替身”；仍整批作废、无候选、零补发、不重抽。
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

test('04R2-C1 只进本地运行端(3)而宿主启动尝试/确认/未知全0：不称有启动为证、不提本地替身；重提归历史、此次0', async t => {
  const { stage, first } = await firstBeat(t, {
    second: ALL_SILENT,
    markdown: MD_TEXT,
    sourcePath: MD_PATH,
  });
  const args = respondArgsFor(first, [C1, C2, C3], FIRST);
  const gate = makeRunPreflightGate({ allow: 0, block: 3 });
  const control = interceptPresetResolve(stage, gate.onCall);
  const callId = 'full04-r2-c-zero-host';
  const pending = stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  await gate.allBlocked;
  await tick();

  // 关口时：第二拍三人已进入 runtime.run 的 preflight，但还没有任何宿主启动尝试。
  assert.equal(stage.starts.length, 3, '第二拍尚未 startActivation（只有首拍 3 次）');
  assert.equal(stage.prompts.length, 3, '第二拍尚无完整 prompt');
  assert.equal(stage.replies.length, 3, '第二拍无演员回包');
  assert.equal(control.calls, 6, '第二拍 dispatch 预检 3 次 + runtime.run 内 preflight 3 次（均挂起）');
  const before = countsOf(stage);
  assert.deepEqual(before, { starts: 3, prompts: 3, replies: 3, resolveCalls: 1, asks: 3, bookRows: 0 });

  await changeMarkdown(stage, '\n- 第二拍已进入本地运行端、尚未到启动复核时改的资料。\n');
  gate.release();
  const result = await pending;

  assertFailureShape(result, '只进本地无宿主尝试');
  assert.equal(result.code, 'entry_scene_stale', `资料变化应 stale：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(result.dispatched, 3, 'dispatched 只保留首拍已确认宿主启动 3 次');
  assert.equal(Object.hasOwn(result, 'rows'), false, '整批作废，不返回任何候选');
  assert.equal(Object.hasOwn(result, 'retainable'), false, '失败回执不保留任何可保留 ref');
  assert.equal(result.message.includes('候选类型不可转送'), false);
  assert.equal(result.message.includes('本地替身'), false, '生产文案不得出现“本地替身”');

  // 上半句如实：本地进入 +3，但宿主尝试/确认/未知全 0（未发送）。
  assertCurrentSecondIncrement(result.message, { entered: 3, started: 0 }, '零宿主启动首失败');
  assert.ok(
    result.message.includes('本次第二拍新增：进入本地运行端 3 次；宿主演员启动 0 次（未发送）；实际计费未知'),
    `应明确本地进入 3 与宿主 0 次未发送分开：${result.message}`,
  );
  assert.ok(result.message.includes('本场累计：进入本地运行端 6 次；宿主演员启动 3 次'),
    `本场累计=首拍 host3 + 本地进入 3：${result.message}`);
  // 下半句不得借“启动了/确认了/读到了”的话术：零次启动时不存在这些事实。
  for (const token of [
    '第二拍已进入本地运行端 3 次（记录到的宿主启动尝试 0 次、已确认启动 0 次）',
    '只有本地运行端进入，还没有任何宿主启动尝试，也没有已确认启动',
    '尚未向宿主发出启动请求，不能认定已发送、已送达或任何演员已读到转送内容',
  ]) {
    assert.ok(result.message.includes(token), `零宿主启动应明确只进本地：${token}`);
  }
  for (const token of [
    '有启动尝试或已确认启动为证', '已确认启动为证', '已有确认启动为证',
    '转送可能已被', '启动尝试为证', '只有本地运行端进入',
  ]) {
    if (token === '只有本地运行端进入') {
      assert.ok(result.message.includes(token), `零宿主启动时应说明只进本地：${token}`);
      continue;
    }
    assert.equal(result.message.includes(token), false, `零宿主启动时不得说「${token}」：${result.message}`);
  }
  for (const token of ['整批作废', '不补发', '不重放', '不重抽', '主动不用第二拍', '计费未知']) {
    assert.ok(result.message.includes(token), `失败回执应含「${token}」：${result.message}`);
  }
  assert.equal(result.message.includes('没有转送任何一条'), false, '已进入运行端（即便宿主尝试0）不得写成没有转送任何一条');
  assert.equal(stage.starts.length, 3, '零新增宿主启动/子会话');
  assert.equal(stage.prompts.length, 3);
  assert.equal(stage.replies.length, 3);
  assert.deepEqual(countsOf(stage), before, '第二拍只进本地被拒后计数不变');

  const rendered = stage.renderEntry({ action: 'respond' }, result);
  for (const token of [
    '本次第二拍新增：进入本地运行端 3 次；宿主演员启动 0 次（未发送）',
    '本场累计：进入本地运行端 6 次；宿主演员启动 3 次',
    '整批作废', '不重抽',
  ]) {
    assert.ok(rendered.includes(token), `render 应保留同一事实「${token}」：${rendered}`);
  }
  for (const token of ['本地替身', '有启动尝试或已确认启动为证', '转送可能已被']) {
    assert.equal(rendered.includes(token), false, `render 不得含「${token}」：${rendered}`);
  }

  // 同 callId 重放：原样旧回执（仍是首轮当次增量），不因重放改写、不新增。
  const replayed = await stage.raw('writing_entry_scene', { action: 'respond', ...args }, { callId });
  assertReplayIsFrozen(result, replayed, '零宿主启动首失败重放');
  assert.deepEqual(countsOf(stage), before, '同 callId 重放零新增');

  // 新 callId 重提：前次归历史（第一拍3 / 此前第二拍本地进入3、宿主0 / 累计6、host3 / 此次0）。
  const retry = await stage.entry('respond', args);
  assertFailureShape(retry, '零宿主启动失败后新 callId 重提');
  assert.equal(retry.code, 'entry_scene_stale');
  assert.equal(Object.hasOwn(retry, 'dispatched'), false, 'state.beat 已清空，重提不回写 dispatched');
  assertHistorySplit(retry.message, {
    totalEntered: 6, totalStarted: 3,
    firstEntered: 3, firstStarted: 3,
    prevEntered: 3, prevStarted: 0,
  }, '零宿主启动重提');
  assert.equal(retry.message.includes('本次第二拍新增'), false, '此次未尝试第二拍，前次不得再叫本次第二拍新增');
  assert.ok(retry.message.includes('此前第二拍：进入本地运行端 3 次；宿主演员启动 0 次（未发送）'), retry.message);
  assert.ok(retry.message.includes('本次未新增派发'), `此次确实没有新增派发：${retry.message}`);
  assert.deepEqual(countsOf(stage), before, '新 callId 重提零新增启动/零新 prompt/零新回包');
  const retryRender = stage.renderEntry({ action: 'respond' }, retry);
  for (const token of [
    '本场累计：进入本地运行端 6 次；宿主演员启动 3 次',
    '第一拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '此前第二拍：进入本地运行端 3 次；宿主演员启动 0 次（未发送）',
    '本次新增 0 次',
  ]) {
    assert.ok(retryRender.includes(token), `零宿主启动重提 render 应含历史/当次「${token}」：${retryRender}`);
  }
  assert.equal(retryRender.includes('本次第二拍新增'), false);

  // 重提 stale 已丢 state；再提交无快照只能报未知，不反推 6。
  const again = await stage.entry('respond', args);
  assertFailureShape(again, '零宿主启动 state 丢弃后再次 respond');
  assert.equal(again.code, 'entry_scene_stale');
  assert.ok(again.message.includes('本场累计：未知'), `无快照只能报未知：${again.message}`);
  assert.equal(again.message.includes('进入本地运行端 6 次'), false, '无快照不得反推 6');
  assert.equal(again.message.includes('本次第二拍新增：'), false, '无快照不得重造非零当次增量');
  assert.equal(Object.hasOwn(again, 'dispatched'), false);
  const rehearse = await stage.entry('rehearse');
  assert.equal(rehearse.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(rehearse.code));
  assert.ok(rehearse.message.includes('未知'), `state 丢后 rehearse 应标未知：${rehearse.message}`);
  assert.equal(rehearse.message.includes('进入本地运行端 6 次'), false, '无快照不得反推 6');
  assert.deepEqual(countsOf(stage), before, '最终仍零新增（starts/prompts/replies/asks/bookRows）');
});
