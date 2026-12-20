/**
 * 全线 04 R1 C 线｜分拍计数与生命周期（合成场景，离线，只走真实公开入口）。
 *
 * 修复目标：两拍成功后（三人 3+3=6、二人 2+2=4）再遇资料/书位/模式变化或再次
 * respond/rehearse，不得把本场累计 6/4 写成“本场第一拍累计”。改用已记录快照：
 *   本场累计：6；第一拍：3；此前第二拍：3；本次新增 0 次…
 * 首拍/首次在途/首次失败仍保留旧串（`本场第一拍累计：…；本次第二拍新增…`），
 * 只追加真实的 `本场累计`；未尝试第二拍写“未尝试”；state 已丢或无快照写未知。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIRST,
  firstBeat,
  refOf,
  countsOf,
  assertFailureShape,
} from './support/full04-c-fixture.mjs';
import {
  C1,
  C2,
  C3,
  C1_TEXT,
  C3_TEXT,
  MD_PATH,
  MD_TEXT,
  ALL_SILENT,
  oralBrief,
  markedTwoBeatFlow,
  twoBeatFlow,
  continuationTwoBeatFlow,
  changeMarkdown,
  clearPossiblyChangedBook,
} from './support/full04-r1-c-fixture.mjs';
import {
  rememberOpeningAs,
} from './support/entry-scene-r2-harness.mjs';

/** 两拍成功后的新分拍文案断言：每段数字紧跟标签，绝不把总数当第一拍。 */
function assertSplitCounts(message, expected, label) {
  const total = expected.total;
  for (const token of [
    `本场累计：进入本地运行端 ${total} 次；宿主演员启动 ${total} 次`,
    `第一拍：进入本地运行端 ${expected.first} 次；宿主演员启动 ${expected.first} 次`,
    `此前第二拍：进入本地运行端 ${expected.second} 次；宿主演员启动 ${expected.second} 次`,
    '本次新增 0 次',
    '未进入本地运行端',
    '未发送第二拍请求',
    '实际计费未知',
  ]) {
    assert.ok(message.includes(token), `${label}：新分拍说明应含「${token}」：${message}`);
  }
  assert.equal(message.includes('本场第一拍累计'), false, `${label}：两拍成功后不得称“本场第一拍累计”`);
  assert.equal(new RegExp(`第一拍[^。！\\n]*${total}`, 'u').test(message), false,
    `${label}：第一拍后同一句不得出现本场累计 ${total}：${message}`);
  assert.ok(message.includes('本场累计'), `${label}：应保留旧总数为“本场累计”`);
}

test('04R1-C1 三人两拍(3+3=6)后改资料：respond/rehearse 均报 本场累计6·第一拍3·此前第二拍3·本次0；再次提交未知', async t => {
  for (const action of ['respond', 'rehearse']) {
    const flow = await markedTwoBeatFlow(t);
    const { stage } = flow;
    assert.deepEqual(
      { starts: stage.starts.length, prompts: stage.prompts.length, replies: stage.replies.length, bookRows: stage.bookRows() },
      { starts: 6, prompts: 6, replies: 6, bookRows: 0 },
      `${action}：前提为三人两拍成功`,
    );
    await changeMarkdown(stage);
    const result = action === 'respond'
      ? await stage.entry('respond', flow.respondArgs)
      : await stage.entry('rehearse');
    assertFailureShape(result, `${action} 改资料后`);
    assert.equal(result.code, 'entry_scene_stale', `${action}：资料变化仍应 stale`);
    assert.equal(result.dispatched, 6, `${action}：dispatched 仍是累计宿主已确认启动 6 次`);
    assert.equal(Object.hasOwn(result, 'rows'), false);
    assertSplitCounts(result.message, { total: 6, first: 3, second: 3 }, `${action} 改资料后`);
    assert.ok(result.message.includes('资料、书位或工作区已变化'), `${action}：应说明资料/书位/工作区变化`);
    if (action === 'respond') {
      assert.ok(result.message.includes('本次未新增派发'), 'respond 旧串“本次未新增派发”保留');
    }
    assert.equal(stage.starts.length, 6, `${action}：被拒不新增启动`);
    assert.equal(stage.prompts.length, 6);
    assert.equal(stage.replies.length, 6);

    // 该次 stale 已丢弃 state；再来的调用没有快照，只能报未知，不能把 6 重新当第一拍。
    const again = action === 'respond'
      ? await stage.entry('respond', flow.respondArgs)
      : await stage.entry('rehearse');
    assert.equal(again.ok, false);
    assert.equal(again.code, 'entry_scene_stale');
    assert.ok(again.message.includes('本场累计：未知'), `${action} 再提交应明确未知：${again.message}`);
    assert.ok(again.message.includes('第一拍：未知'), `${action} 再提交第一拍未知：${again.message}`);
    assert.equal(again.message.includes('进入本地运行端 6 次'), false, `${action} 再提交不得反推 6`);
    assert.equal(Object.hasOwn(again, 'dispatched'), false, `${action} 状态已丢时不得虚报累计`);
    assert.equal(stage.starts.length, 6, `${action} 再提交仍零新增`);
  }
});

test('04R1-C2 二人两拍(2+2=4)后改资料：respond/rehearse 均报 累计4·第一拍2·此前第二拍2，不报成第一拍4', async t => {
  const people = [C1, C2];
  for (const action of ['respond', 'rehearse']) {
    const flow = await markedTwoBeatFlow(t, { people });
    const { stage } = flow;
    assert.equal(stage.starts.length, 4, '二人两拍共 4 次启动');
    await changeMarkdown(stage);
    const result = action === 'respond'
      ? await stage.entry('respond', flow.respondArgs)
      : await stage.entry('rehearse');
    assertFailureShape(result, `${action} 二人改资料`);
    assert.equal(result.code, 'entry_scene_stale');
    assert.equal(result.dispatched, 4, 'dispatched 是累计宿主启动 4 次');
    assertSplitCounts(result.message, { total: 4, first: 2, second: 2 }, `${action} 二人改资料`);
    assert.equal(result.message.includes('第一拍累计：进入本地运行端 4 次'), false,
      '绝不能把累计 4 写成第一拍累计');
    assert.equal(stage.starts.length, 4, '零新增');
    assert.equal(stage.bookRows(), 0);
  }
});

test('04R1-C3 两拍后改模式（另一根会话 remember）：respond/rehearse 报分拍 6/3/3，不用累计冒第一拍', async t => {
  for (const action of ['respond', 'rehearse']) {
    const flow = await twoBeatFlow(t);
    const { stage } = flow;
    await rememberOpeningAs(stage, stage.agent('s2'), '乙在完成后写定的首章：霜还没有落。\n');
    assert.equal(stage.bookRows(), 1);
    const result = action === 'respond'
      ? await stage.entry('respond', flow.respondArgs)
      : await stage.entry('rehearse');
    assertFailureShape(result, `${action} 改模式后`);
    assert.equal(result.code, 'entry_scene_stale');
    assert.equal(result.dispatched, 6);
    assertSplitCounts(result.message, { total: 6, first: 3, second: 3 }, `${action} 改模式后`);
    assert.equal(stage.starts.length, 6, '改模式被拒不新增启动');
    assert.equal(stage.prompts.length, 6);
  }
});

test('04R1-C4 两拍后改书位（续章 forget→另一会话 remember 新书，book mismatch）：respond/rehearse 报分拍 6/3/3', async t => {
  for (const action of ['respond', 'rehearse']) {
    const flow = await continuationTwoBeatFlow(t);
    const { stage } = flow;
    assert.equal(stage.bookRows(), 1);
    await clearPossiblyChangedBook(stage, flow.s1, stage.agent('s2'));
    const result = action === 'respond'
      ? await stage.entry('respond', flow.respondArgs)
      : await stage.entry('rehearse');
    assertFailureShape(result, `${action} 改书位后`);
    assert.equal(result.code, 'entry_scene_stale');
    assert.equal(result.dispatched, 6);
    assertSplitCounts(result.message, { total: 6, first: 3, second: 3 }, `${action} 改书位后`);
    assert.ok(result.message.includes('当前书位已经变化'), `${action} 应说明书位变化：${result.message}`);
    assert.equal(stage.starts.length, 6, '改书位被拒不新增启动');
    assert.equal(stage.bookRows(), 1, '未因试演而改另一场书位');
  }
});

test('04R1-C5 两拍成功后不改变更、再次 respond/rehearse：仍是已耗 conflict，报 6/3/3/0 且不重抽', async t => {
  const flow = await twoBeatFlow(t);
  const { stage } = flow;
  const retryRespond = await stage.entry('respond', flow.respondArgs);
  assertFailureShape(retryRespond, '两拍成功后再次 respond');
  assert.equal(retryRespond.code, 'entry_scene_conflict');
  assert.equal(retryRespond.dispatched, 6, '旧行为：成功场重试仍带累计 dispatched=6');
  assert.ok(retryRespond.message.includes('不能重抽'), retryRespond.message);
  assert.ok(retryRespond.message.includes('已耗事实'), retryRespond.message);
  assert.ok(retryRespond.message.includes('主动不用第二拍'), retryRespond.message);
  assertSplitCounts(retryRespond.message, { total: 6, first: 3, second: 3 }, '两拍成功后再次 respond');

  const retryRehearse = await stage.entry('rehearse');
  assertFailureShape(retryRehearse, '两拍成功后再次 rehearse');
  assert.equal(retryRehearse.code, 'entry_scene_conflict');
  assert.equal(retryRehearse.dispatched, 6);
  assert.ok(retryRehearse.message.includes('不能重抽'), retryRehearse.message);
  assert.ok(retryRehearse.message.includes('已耗事实'), retryRehearse.message);
  assertSplitCounts(retryRehearse.message, { total: 6, first: 3, second: 3 }, '两拍成功后再次 rehearse');

  assert.equal(stage.starts.length, 6, '冲突重试零新增启动');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6);
});

test('04R1-C6 未尝试第二拍：仅第一拍(3)后改资料/再 rehearse 明说“此前第二拍：未尝试”，本场累计=3，不报 6/4', async t => {
  // 仅第一拍 + 改资料 → respond stale：旧首拍串保留，追加本场累计与“未尝试”。
  {
    const { stage, first } = await firstBeat(t, {
      second: ALL_SILENT,
      markdown: MD_TEXT,
      sourcePath: MD_PATH,
    });
    assert.equal(stage.starts.length, 3);
    await changeMarkdown(stage);
    const c1 = refOf(first, C1);
    const c3 = refOf(first, C3);
    const result = await stage.entry('respond', {
      selected: [c1, c3],
      deliveries: [
        { ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT },
        { ref: c3, to: C2, channel: 'heard', fragment: C3_TEXT },
      ],
    });
    assertFailureShape(result, '仅第一拍后改资料 respond');
    assert.equal(result.code, 'entry_scene_stale');
    assert.equal(result.dispatched, 3, '仅第一拍累计宿主启动 3 次');
    for (const token of [
      '本场第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次',
      '本次第二拍新增 0 次', '未发送第二拍请求',
      '本场累计：进入本地运行端 3 次；宿主演员启动 3 次',
      '此前第二拍：未尝试', '本次未新增派发', '实际计费未知',
    ]) {
      assert.ok(result.message.includes(token), `仅首拍改资料应含「${token}」：${result.message}`);
    }
    assert.equal(result.message.includes('此前第二拍：进入本地运行端'), false, '未尝试不得捏造此前第二拍数字');
    assert.equal(stage.starts.length, 3, '零新增');
  }

  // 仅第一拍、不改资料再 rehearse：conflict 旧串 + 已耗事实 + 未尝试，不能报第二拍 3。
  {
    const { stage } = await firstBeat(t, { second: ALL_SILENT });
    const result = await stage.entry('rehearse');
    assertFailureShape(result, '仅第一拍后重开 rehearse');
    assert.equal(result.code, 'entry_scene_conflict');
    assert.equal(result.dispatched, 3);
    assert.ok(result.message.includes('不能重抽'), result.message);
    assert.ok(result.message.includes('已耗事实'), result.message);
    for (const token of [
      '本场第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次',
      '本次第二拍新增 0 次', '本场累计：进入本地运行端 3 次；宿主演员启动 3 次',
      '此前第二拍：未尝试',
    ]) {
      assert.ok(result.message.includes(token), `仅首拍重开 rehearse 应含「${token}」：${result.message}`);
    }
    assert.equal(result.message.includes('此前第二拍：进入本地运行端'), false);
    assert.equal(stage.starts.length, 3, '零新增');
  }
});
