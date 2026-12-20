/**
 * 全线 04 R1 C 线｜在途部分实收措辞、派发前拒绝、合法沉默与在途取消。
 *
 * 只用真实公开入口 + 离线替身与可控 Promise gate（不 sleep）：
 *  - 第二拍已进入运行端、本地替身读到第一拍转来片段后，结果落定前改资料 → 整批作废；
 *    回执必须说“已进入运行端/转送可能已被读到”，不再说“没有转送任何一条”，
 *    也不把启动当必然送达/知情/可用结果/已扣费；无候选、零补发、重放仍拒、不重抽。
 *  - 对照：派发前 propose 误送确实未发（仍保留“整批未发送/没有转送任何一条”）。
 *  - 合法送达后沉默是成功，不是失败。
 *  - 在途取消同样只作废、不冒充实收、不重抽。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIRST,
  firstBeat,
  refOf,
  countsOf,
  assertFailureShape,
  secondCalls,
  callOf,
} from './support/full04-c-fixture.mjs';
import {
  C1,
  C2,
  C3,
  C1_TEXT,
  C2_TEXT,
  C3_TEXT,
  MD_TEXT,
  ALL_SILENT,
  respondArgsFor,
  twoBeatFlow,
  changeMarkdown,
} from './support/full04-r1-c-fixture.mjs';
import { tick } from './support/entry-scene-r2-harness.mjs';

test('04R1-C7 在途部分实收：本地替身已读到转送片段后改资料 → 不得说“没有转送任何一条”，也不得把启动当送达/知情/可用/已扣费', async t => {
  const { stage, first } = await firstBeat(t, {
    second: ALL_SILENT,
    markdown: MD_TEXT,
    sourcePath: '资料/合成.md',
  });
  const args = respondArgsFor(first, [C1, C2, C3], FIRST);
  const entered = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const seen = [];
  let count = 0;
  stage.actorReply = async packet => {
    count += 1;
    seen.push({ actor: packet.actor, perceived: JSON.parse(JSON.stringify(packet.perceived ?? [])) });
    if (count === 3) entered.resolve();
    await gate.promise;
    return { outcome: 'silent', text: '' };
  };
  const pending = stage.entry('respond', args);
  await entered.promise;
  await tick();

  // 本地替身确实已读到第一拍按 heard 转来的片段（不是只启动没投递）。
  assert.equal(stage.starts.length, 6, '第二拍三人均已确认真实启动');
  assert.equal(stage.prompts.length, 6, '第二拍完整 prompt 已发出');
  assert.equal(stage.replies.length, 3, '第二拍回包尚在途');
  const byActor = actor => seen.find(item => item.actor === actor);
  assert.deepEqual(byActor(C1).perceived, [{ channel: 'heard', fragment: C3_TEXT }]);
  assert.deepEqual(byActor(C2).perceived, [
    { channel: 'heard', fragment: C1_TEXT },
    { channel: 'heard', fragment: C3_TEXT },
  ], '冬儿替身已读到 C1/C3 两条 heard 片段');
  assert.deepEqual(byActor(C3).perceived, [{ channel: 'heard', fragment: C1_TEXT }]);
  const asksBefore = stage.host.asks.length;

  await changeMarkdown(stage, '\n- 第二拍在途时改动的资料。\n');
  gate.resolve();
  const result = await pending;

  assertFailureShape(result, '在途改资料后的第二拍');
  assert.equal(result.code, 'entry_scene_stale');
  assert.equal(result.dispatched, 6, 'dispatched 仍为累计已确认宿主启动 6 次（第一拍 3 + 已启动第二拍 3）');
  assert.equal(Object.hasOwn(result, 'rows'), false, '整批作废，不返回任何第二拍候选');
  assert.equal(Object.hasOwn(result, 'dispatch'), false, '失败回执不冒充成功 dispatch');
  const message = result.message;
  for (const token of [
    '第二拍已进入本地运行端 3 次（记录到的宿主启动尝试 3 次、已确认启动 3 次）',
    '已有确认启动为证，转送内容可能已被演员运行端读到',
    '不得把已启动写成必然送达、角色知情、结果可用或已扣费',
    '整批作废', '不补发', '不重放', '不重抽',
    '第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次',
    '本次第二拍新增：进入本地运行端 3 次；宿主演员启动 3 次',
    '本场累计：进入本地运行端 6 次；宿主演员启动 6 次',
    '计费未知', '主动不用第二拍',
  ]) {
    assert.ok(message.includes(token), `在途作废说明应含「${token}」：${message}`);
  }
  for (const token of [
    '没有转送任何一条', '未发送第二拍请求', '未进入本地运行端',
    '本地替身', '有启动尝试或已确认启动为证',
  ]) {
    assert.equal(message.includes(token), false, `已进入运行端的失败不得说「${token}」：${message}`);
  }
  assert.equal(message.includes('候选类型不可转送'), false, '在途失效不混成候选类型错误');
  assert.equal(stage.starts.length, 6, '失效后不补发、不重抽');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6, '在途回包到达后整批作废');
  assert.equal(stage.host.asks.length, asksBefore, '在途失效不新增作者问答');
  assert.equal(stage.bookRows(), 0);

  // 重放仍拒且零新增：state 还在但资料已变 → stale 分拍说明；再次则 state 已丢，未知。
  const retry = await stage.entry('respond', args);
  assertFailureShape(retry, '在途失效后重放 respond');
  assert.equal(retry.code, 'entry_scene_stale');
  assert.equal(retry.message.includes('没有转送任何一条'), false, '重放也不得否定已发出的在途转送');
  for (const token of [
    '本场累计：进入本地运行端 6 次；宿主演员启动 6 次',
    '第一拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '此前第二拍：进入本地运行端 3 次；宿主演员启动 3 次',
    '本次新增 0 次',
    '本次未新增派发',
  ]) {
    assert.ok(retry.message.includes(token), `重放 stale 应含「${token}」：${retry.message}`);
  }
  assert.equal(retry.message.includes('本次第二拍新增'), false,
    `重放/重提时前次第二拍 3 只能归历史、此次新增为 0：${retry.message}`);
  assert.equal(retry.message.includes('本地替身'), false, '生产失败文案不得出现“本地替身”');
  assert.equal(stage.starts.length, 6, '重放零新增启动');
  const again = await stage.entry('respond', args);
  assertFailureShape(again, 'state 丢弃后的再次 respond');
  assert.equal(again.code, 'entry_scene_stale');
  assert.ok(again.message.includes('本场累计：未知'), `state 已丢后只能报未知：${again.message}`);
  assert.equal(again.message.includes('进入本地运行端 6 次'), false, '不得在无快照时反推 6');
  assert.equal(Object.hasOwn(again, 'dispatched'), false);
  assert.equal(stage.starts.length, 6);
  const retryRehearse = await stage.entry('rehearse');
  assert.equal(retryRehearse.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(retryRehearse.code));
  assert.equal(stage.starts.length, 6, '重放 rehearse 也不得重抽');
});

test('04R1-C8 对照：propose 单条与混批都在派发前被拒，确实未发，仍报“没有转送任何一条/整批未发送”，不说已进入运行端', async t => {
  // 单独 C2 propose 两条 heard。
  {
    const { stage, first } = await firstBeat(t, { second: ALL_SILENT });
    const c2 = refOf(first, C2);
    const before = countsOf(stage);
    const result = await stage.entry('respond', {
      selected: [c2],
      deliveries: [
        { ref: c2, to: C1, channel: 'heard', fragment: C2_TEXT },
        { ref: c2, to: C3, channel: 'heard', fragment: C2_TEXT },
      ],
    });
    assertFailureShape(result, '单独 propose 误送');
    assert.equal(result.code, 'entry_scene_invalid');
    assert.equal(result.dispatched, 3);
    for (const token of [
      '整批未发送', '没有转送任何一条', '未发送第二拍请求', '进入本地运行端 0 次',
      '本次第二拍新增 0 次', '不重抽',
    ]) {
      assert.ok(result.message.includes(token), `派发前拒绝应含「${token}」：${result.message}`);
    }
    for (const token of ['第二拍已进入本地运行端', '演员运行端读到', '本地替身']) {
      assert.equal(result.message.includes(token), false, `确实未派发不得说「${token}」：${result.message}`);
    }
    assert.deepEqual(countsOf(stage), before, '派发前拒绝前后计数不变');
    assert.equal(stage.starts.length, 3);
    assert.equal(stage.prompts.length, 3);
    assert.equal(stage.replies.length, 3);
  }

  // 混批：C1/C3 合规 heard 四条在前、C2 提议两条在后；仍整批未发。
  {
    const { stage, first } = await firstBeat(t, { second: ALL_SILENT });
    const c1 = refOf(first, C1);
    const c2 = refOf(first, C2);
    const c3 = refOf(first, C3);
    const before = countsOf(stage);
    const result = await stage.entry('respond', {
      selected: [c1, c2, c3],
      deliveries: [
        { ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT },
        { ref: c1, to: C3, channel: 'heard', fragment: C1_TEXT },
        { ref: c3, to: C1, channel: 'heard', fragment: C3_TEXT },
        { ref: c3, to: C2, channel: 'heard', fragment: C3_TEXT },
        { ref: c2, to: C1, channel: 'heard', fragment: C2_TEXT },
        { ref: c2, to: C3, channel: 'heard', fragment: C2_TEXT },
      ],
    });
    assertFailureShape(result, '混批 propose 误送');
    assert.equal(result.code, 'entry_scene_invalid');
    assert.equal(result.dispatched, 3);
    assert.ok(result.message.includes('整批未发送'), result.message);
    assert.ok(result.message.includes('没有转送任何一条'), result.message);
    assert.ok(result.message.includes('未发送第二拍请求'), result.message);
    assert.equal(result.message.includes('第二拍已进入本地运行端'), false);
    assert.equal(result.message.includes('演员运行端读到'), false);
    assert.equal(result.message.includes('本地替身'), false);
    assert.deepEqual(countsOf(stage), before, '混批派发前拒绝前后计数不变');
    assert.equal(stage.starts.length, 3);
    assert.equal(stage.prompts.length, 3);
  }
});

test('04R1-C9 合法送达后沉默：第二拍成功、rows 为沉默（不是失败），实收确实到达，retainable 只含已选 speak/act', async t => {
  const { stage, first, second } = await twoBeatFlow(t, { secondReplies: ALL_SILENT });
  assert.equal(second.ok, true);
  assert.equal(second.formalStateWritten, false);
  assert.equal(second.dispatched, 6);
  assert.equal(second.dispatch.billed, 'unknown');
  assert.deepEqual(second.rows.map(row => [row.actor, row.state]), [[C1, 'silent'], [C2, 'silent'], [C3, 'silent']]);
  assert.equal(second.rows.some(row => row.state === 'failed' || row.state === 'timeout'), false, '沉默不得标失败/超时');
  assert.deepEqual(second.retainable, [refOf(first, C1), refOf(first, C3)], '两拍确有真实请求，已选 speak/act 进入 retainable');
  assert.equal(stage.starts.length, 6);
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6);
  const render = stage.renderEntry({ action: 'respond' }, second);
  assert.ok(render.includes('本场人物试演第二拍已返回候选'), render);
  assert.ok(render.includes('沉默（不是失败）'), render);
  assert.equal(render.includes('第二拍没有被核实'), false, '合法沉默不是失败');
  const calls = secondCalls(stage, first);
  assert.deepEqual(callOf(calls, C1).packet.perceived, [{ channel: 'heard', fragment: C3_TEXT }]);
  assert.deepEqual(callOf(calls, C2).packet.perceived, [
    { channel: 'heard', fragment: C1_TEXT },
    { channel: 'heard', fragment: C3_TEXT },
  ], '冬儿确实实收 C1/C3，之后沉默是她的回包，不是没送达');
  assert.deepEqual(callOf(calls, C3).packet.perceived, [{ channel: 'heard', fragment: C1_TEXT }]);
});

test('04R1-C10 在途取消：已进入运行端的第二拍只作废，不说没有转送，不把取消当沉默/实收，不补发不重抽', async t => {
  const { stage, first } = await firstBeat(t, { second: ALL_SILENT });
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
  const controller = new AbortController();
  const pending = stage.raw('writing_entry_scene', { action: 'respond', ...args }, {
    signal: controller.signal,
    callId: 'full04-r1-c-cancel',
  });
  await entered.promise;
  await tick();
  assert.equal(stage.starts.length, 6, '取消前第二拍三人已真实启动');
  assert.equal(stage.prompts.length, 6);
  controller.abort();
  gate.resolve();
  const result = await pending;

  assertFailureShape(result, '在途取消');
  assert.equal(result.code, 'entry_scene_declined', `在途取消应 declined：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(Object.hasOwn(result, 'rows'), false, '取消不返回任何候选');
  for (const token of [
    '操作已取消或状态已失效',
    '第二拍已进入本地运行端 3 次（记录到的宿主启动尝试 3 次、已确认启动 3 次）',
    '已有确认启动为证，转送内容可能已被演员运行端读到',
    '不得把已启动写成必然送达、角色知情、结果可用或已扣费',
    '未保留第二拍候选', '不补发', '不重抽', '计费未知',
  ]) {
    assert.ok(result.message.includes(token), `在途取消说明应含「${token}」：${result.message}`);
  }
  assert.equal(result.message.includes('没有转送任何一条'), false, '在途取消失败不得说没有转送任何一条');
  assert.equal(result.message.includes('本地替身'), false, '在途取消文案不得出现“本地替身”');
  assert.equal(stage.starts.length, 6, '取消后不补发、不重抽');
  assert.equal(stage.prompts.length, 6);

  // 取消后旧状态已丢弃：重放/重开都拒且零新增。
  const retryRespond = await stage.entry('respond', args);
  assert.equal(retryRespond.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'].includes(retryRespond.code));
  assert.equal(stage.starts.length, 6);
  const retryRehearse = await stage.entry('rehearse');
  assert.equal(retryRehearse.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(retryRehearse.code));
  assert.equal(stage.starts.length, 6, '在途取消后重试仍零新增');
  assert.equal(stage.bookRows(), 0);
});
