/**
 * 全线 04 C 线｜第一拍转送边界导读、正例投送与旧行为（合成场景，离线）。
 *
 * 全部经普通公开入口 writing_entry_scene（propose → rehearse → respond）与 output.render；
 * 材料、人名、台词均为本文件自造合成短句，不是真实作品；不联网、不写真实书稿、不改演员预设。
 *
 * 覆盖：
 *  - 第一拍回执机器可读 `forwarding` 与 render 导读：逐人 outcome / 可达 channel 上限 /
 *    propose 仅提议不能 heard / silent 不是失败；不泄露私念或原文；
 *  - 可达上限与领域条件一致：单字台词没有合法 half_heard；speak 有非空 actionText 才 saw；
 *    act 只 saw；半听需 partial|clear；不自称授权；
 *  - 正例：保留 C2 propose（不转送），只把 C1/C3 按 heard 送给另两人；收件人只见实收；
 *    retainable 只含 C1/C3；不泄漏未转送提议；
 *  - 对照：同一段字若真是 C2 的 speak，则六条 heard 全部可合法投送；
 *  - 旧行为：act 被 saw、speak 同刻动作被 saw、半听不补全不认源、未识别 saw 无来源；
 *  - 第二拍在途失效：整批作废、第一拍累计与第二拍新增分开报、不重抽、不再启动。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PEOPLE,
  FIRST,
  firstBeat,
  refOf,
  countsOf,
  sameCounts,
  secondCalls,
  callOf,
} from './support/full04-c-fixture.mjs';
import {
  makeStage,
  tick,
  rememberOpeningAs,
} from './support/entry-scene-r2-harness.mjs';

const C1 = '吉顺';
const C2 = '冬儿';
const C3 = '陆婶';
const C1_TEXT = FIRST[C1].text;
const C2_TEXT = FIRST[C2].text;
const C3_TEXT = FIRST[C3].text;
const C2_PRIVATE = FIRST[C2].privateNote;

function assertForwardingShape(forwarding, expectedActors) {
  assert.ok(Array.isArray(forwarding), '第一拍回执应有机器可读 forwarding 数组');
  assert.deepEqual(forwarding.map(item => item.actor), expectedActors, 'forwarding 应与 rows 同序、逐人覆盖');
  for (const item of forwarding) {
    assert.equal(typeof item.state, 'string');
    assert.equal(typeof item.canSelect, 'boolean');
    assert.equal(typeof item.canRetainAfterRespond, 'boolean');
    assert.ok(item.channels !== null && typeof item.channels === 'object' && !Array.isArray(item.channels));
    assert.deepEqual(Object.keys(item.channels).sort(), ['halfHeard', 'heard', 'saw'], 'channels 固定三键');
    for (const key of ['halfHeard', 'heard', 'saw']) {
      assert.ok(Array.isArray(item.channels[key]), `channels.${key} 应为数组`);
      for (const target of item.channels[key]) assert.equal(typeof target, 'string');
    }
    assert.equal(typeof item.note, 'string');
    assert.ok(item.note.length > 0, `${item.actor} 应有可读说明`);
  }
}

test('04C-F1 第一拍导读：逐人 outcome/可达上限/仅提议/silent 不是失败；跨同形独立场一致且不含私念或 ref', async t => {
  const { stage, first } = await firstBeat(t);
  assert.deepEqual(first.rows.map(row => [row.actor, row.state, row.outcome]), [
    [C1, 'candidate', 'speak'], [C2, 'candidate', 'propose'], [C3, 'candidate', 'speak'],
  ]);
  assert.deepEqual(first.retainable, [], '第一拍 retainable 仍为空，未因导读改变');
  assertForwardingShape(first.forwarding, PEOPLE);

  const [c1, c2, c3] = first.forwarding;
  assert.deepEqual(c1.channels, { heard: [C2, C3], halfHeard: [C2, C3], saw: [] },
    'C1 speak 无同刻动作：可 heard/half_heard 给另两人，不能 saw');
  assert.equal(c1.canSelect, true);
  assert.equal(c1.canRetainAfterRespond, true);
  assert.ok(c1.note.includes('可 heard→冬儿、陆婶'), c1.note);
  assert.ok(c1.note.includes('可 half_heard→冬儿、陆婶'), c1.note);
  assert.ok(c1.note.includes('没有同刻动作，不能按 saw 转送'), c1.note);
  assert.ok(c1.note.includes('可达上限') && c1.note.includes('最终仍以领域校验为准'), c1.note);

  assert.equal(c2.outcome, 'propose');
  assert.equal(c2.canSelect, true, 'propose 可明选但不转送');
  assert.equal(c2.canRetainAfterRespond, false, 'propose 即使明选也不进入 retainable');
  assert.deepEqual(c2.channels, { heard: [], halfHeard: [], saw: [] }, 'propose 的 channels 必须全空');
  for (const token of ['仅提议', '不是已说出口', 'channels 全空', '不能按 heard 当已说转送', 'half_heard', 'saw', '可保留 ref（retainable）']) {
    assert.ok(c2.note.includes(token), `propose 导读应含「${token}」：${c2.note}`);
  }

  assert.deepEqual(c3.channels, { heard: [C1, C2], halfHeard: [C1, C2], saw: [] });

  // 机器可读摘要不得含 ref、原文、私念或依据；rows/refs/retainable 保持原样。
  const guard = JSON.stringify(first.forwarding);
  for (const ref of first.rows.map(row => row.ref)) assert.equal(guard.includes(ref), false, 'forwarding 不应含随机 ref');
  for (const text of [C1_TEXT, C2_TEXT, C3_TEXT]) assert.equal(guard.includes(text), false, 'forwarding 不应含候选原文');
  assert.equal(guard.includes(C2_PRIVATE), false, 'forwarding 不得含私念');
  assert.equal(guard.includes('合成入场前经历'), false, 'forwarding 不得带出未公开的入场材料');
  assert.equal(typeof first.rows[1].ref, 'string', 'rows 原有 ref 不得被改动');
  assert.equal(first.rows[1].text, C2_TEXT, 'rows 原有候选文本保持（propose 仍标 propose）');

  const rendered = stage.renderEntry({ action: 'rehearse' }, first);
  for (const token of [
    '第二拍转送参考', '可达上限', '不是授权', '最终仍以领域校验为准',
    `- ${C1}（speak）：发言：可 heard→${C2}、${C3}`, `可 half_heard→${C2}、${C3}`,
    `- ${C2}（propose）：仅提议，不是已说出口`, 'channels 全空', '不会进入可保留 ref（retainable）',
    'canSelect/canRetainAfterRespond 只是上限', '明选且第二拍确有真实请求后才可能进入可保留 ref',
    '同次 changes 只改变化后处境，不追认本拍转送', '不重抽、不自动删项补送、不把提议改写成发言',
  ]) {
    assert.ok(rendered.includes(token), `rehearse render 导读应含「${token}」：${rendered}`);
  }
  assert.equal(rendered.includes(C2_PRIVATE), false, 'render 不得泄露私念');
  assert.equal(rendered.includes('资料、书位或工作区已变化'), false, '第一拍导读不应误称过期');

  // 不含随机 ref 的 forwarding 在两个同形独立场应逐字段一致（旧跨形状 deepEqual 依赖确定性）。
  const { first: secondRun } = await firstBeat(t);
  assert.deepEqual(secondRun.forwarding, first.forwarding, '同形独立场的 forwarding 应逐字段相同');
});

test('04C-F2 可达上限：单字台词不列 half_heard；speak 有非空同刻动作才 saw；act 只 saw；可达按方向', async t => {
  const cast = ['阿青', '阿白', '阿禾', '阿灯'];
  const texts = {
    阿青: { outcome: 'speak', text: '先把伞收了。', actionText: '把伞往门口挪了挪。' },
    阿白: { outcome: 'act', text: '把门闩上。' },
    阿禾: { outcome: 'speak', text: '嗯' },
    阿灯: { outcome: 'propose', text: '今天不出摊了。', privateNote: '合成私念-阿灯' },
  };
  const reach = [
    { from: '阿青', to: '阿白', sight: true, hearing: 'partial' },
    { from: '阿青', to: '阿禾', sight: false, hearing: 'clear' },
    { from: '阿青', to: '阿灯', sight: false, hearing: 'none' },
    { from: '阿白', to: '阿青', sight: true, hearing: 'none' },
    { from: '阿白', to: '阿禾', sight: false, hearing: 'clear' },
    { from: '阿白', to: '阿灯', sight: true, hearing: 'none' },
    { from: '阿禾', to: '阿青', sight: true, hearing: 'clear' },
    { from: '阿禾', to: '阿白', sight: true, hearing: 'partial' },
    { from: '阿禾', to: '阿灯', sight: true, hearing: 'clear' },
  ];
  const { stage, first } = await firstBeat(t, { people: cast, first: texts, reach });
  assertForwardingShape(first.forwarding, cast);
  const byActor = new Map(first.forwarding.map(item => [item.actor, item]));

  // 阿青 speak 带非空 actionText：heard 只给听清（阿禾），half_heard 给 partial|clear（阿白、阿禾），saw 只给看得见（阿白）。
  assert.equal(byActor.get('阿青').outcome, 'speak');
  assert.deepEqual(byActor.get('阿青').channels, { heard: ['阿禾'], halfHeard: ['阿白', '阿禾'], saw: ['阿白'] });

  // 阿白 act：只能 saw（看得见的是阿青、阿灯）；不能 heard/half_heard。
  assert.equal(byActor.get('阿白').outcome, 'act');
  assert.deepEqual(byActor.get('阿白').channels, { heard: [], halfHeard: [], saw: ['阿青', '阿灯'] });

  // 阿禾 speak 但只有单字「嗯」：虽然 partial/clear 可达，也不存在非空且短于整句的连续半听片段 → halfHeard 必须为空。
  assert.equal(byActor.get('阿禾').outcome, 'speak');
  assert.deepEqual(byActor.get('阿禾').channels, { heard: ['阿青', '阿灯'], halfHeard: [], saw: [] },
    '单字台词不得被列成可 half_heard');
  assert.equal(byActor.get('阿禾').canRetainAfterRespond, true);

  // 阿灯 propose：channels 全空，不可保留。
  assert.equal(byActor.get('阿灯').outcome, 'propose');
  assert.deepEqual(byActor.get('阿灯').channels, { heard: [], halfHeard: [], saw: [] });
  assert.equal(byActor.get('阿灯').canRetainAfterRespond, false);

  const rendered = stage.renderEntry({ action: 'rehearse' }, first);
  const lineOf = actor => rendered.split('\n').find(line => line.includes(`- ${actor}（`));
  assert.ok(lineOf('阿青').includes('可 heard→阿禾'), lineOf('阿青'));
  assert.ok(lineOf('阿青').includes('可 half_heard→阿白、阿禾'), lineOf('阿青'));
  assert.ok(lineOf('阿青').includes('有同刻动作，可 saw→阿白'), lineOf('阿青'));
  assert.ok(lineOf('阿白').includes('仅可 saw→阿青、阿灯'), lineOf('阿白'));
  assert.ok(lineOf('阿白').includes('不能按 heard 或 half_heard 转送'), lineOf('阿白'));
  assert.ok(lineOf('阿禾').includes('可 half_heard→（无）'), lineOf('阿禾'));
  assert.ok(lineOf('阿禾').includes('单字台词没有合法半听片段'), lineOf('阿禾'));
  assert.ok(lineOf('阿禾').includes('没有同刻动作，不能按 saw 转送'), lineOf('阿禾'));
  assert.ok(lineOf('阿灯').includes('channels 全空'), lineOf('阿灯'));

  const guard = JSON.stringify(first.forwarding);
  for (const text of ['先把伞收了。', '把伞往门口挪了挪。', '把门闩上。', '今天不出摊了。', '合成私念-阿灯']) {
    assert.equal(guard.includes(text), false, `forwarding 不应含文本/私念：${text}`);
  }
});

test('04C-F3 正例：保留 C2 propose 不转送，只把 C1/C3 按 heard 送另两人；收件人只见实收，retainable 只含 C1/C3', async t => {
  const { stage, first } = await firstBeat(t);
  const c1 = refOf(first, C1);
  const c2 = refOf(first, C2);
  const c3 = refOf(first, C3);
  const before = countsOf(stage);
  const args = {
    selected: [c1, c3],
    deliveries: [
      { ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT, recognized: true },
      { ref: c1, to: C3, channel: 'heard', fragment: C1_TEXT },
      { ref: c3, to: C1, channel: 'heard', fragment: C3_TEXT, recognized: true },
      { ref: c3, to: C2, channel: 'heard', fragment: C3_TEXT, recognized: false },
    ],
  };
  const second = await stage.entry('respond', args);
  assert.equal(second.ok, true, `合法正例应成功：${JSON.stringify(second).slice(0, 800)}`);
  assert.equal(second.action, 'respond');
  assert.equal(second.formalStateWritten, false);
  assert.deepEqual(second.rows.map(row => [row.actor, row.state]), [[C1, 'silent'], [C2, 'silent'], [C3, 'silent']]);
  assert.deepEqual(second.retainable, [c1, c3], 'retainable 只含明选的 C1/C3，propose 不入');
  assert.equal(second.retainable.includes(c2), false, 'C2 propose 即使可明选也不能进入 retainable');
  assert.equal(second.dispatched, 6, 'dispatched 只报累计已确认宿主启动：第一拍 3 + 第二拍 3');
  assert.deepEqual(second.dispatch, {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  }, '计费只报 unknown；不得虚报实发或金额');

  const after = countsOf(stage);
  assert.deepEqual({
    starts: after.starts, prompts: after.prompts, replies: after.replies,
    asks: after.asks, bookRows: after.bookRows,
  }, { starts: 6, prompts: 6, replies: 6, asks: 2, bookRows: 0 }, '两拍各 3 人，仅作者两问，不建书位');
  assert.equal(after.resolveCalls >= before.resolveCalls, true);
  assert.equal(stage.ledger.filter(row => row.kind === 'startActivation').length, 6);
  assert.deepEqual(stage.starts.filter(call => call.actor === C2).map(call => call.n), [2, 5],
    'C2 只在第一拍被启动一次、第二拍作为收件人被启动一次');

  const calls = secondCalls(stage, first);
  assert.deepEqual(calls.map(call => call.actor), PEOPLE, '第二拍仍按人顺序各调用一次');
  const ji = callOf(calls, C1).packet;
  const dong = callOf(calls, C2).packet;
  const lu = callOf(calls, C3).packet;

  // 收件人只看到实际投给本人的 heard 片段与认源状态。
  assert.deepEqual(dong.perceived, [
    { channel: 'heard', fragment: C1_TEXT, recognizedFrom: C1 },
    { channel: 'heard', fragment: C3_TEXT },
  ], '冬儿只收到 C1/C3 实收；recognized:false 不补来源');
  assert.deepEqual(ji.perceived, [
    { channel: 'heard', fragment: C3_TEXT, recognizedFrom: C3 },
  ]);
  assert.deepEqual(lu.perceived, [
    { channel: 'heard', fragment: C1_TEXT },
  ], '未写 recognized 的 heard 不冒认来源');

  // 已选者自己的外显只在本人 ownOutward；未选的 propose 不成为任何人的已说/已听。
  assert.deepEqual(ji.ownOutward.items, [{ kind: 'said', text: C1_TEXT }]);
  assert.deepEqual(lu.ownOutward.items, [{ kind: 'said', text: C3_TEXT }]);
  assert.equal(dong.ownOutward, undefined, 'C2 的 propose 未明选，不得变成 ownOutward 的已说');

  for (const call of calls) {
    const packetText = JSON.stringify(call.packet);
    assert.equal(packetText.includes(C2_TEXT), false, `${call.actor} 的 packet 不得凭空出现未转送的提议原文`);
    assert.equal(packetText.includes(C2_PRIVATE), false, `${call.actor} 的 packet 不得出现 C2 私念`);
    assert.equal(call.prompt.includes(C2_TEXT), false, `${call.actor} 的完整 prompt 不得出现未转送的提议原文`);
  }
  assert.equal(JSON.stringify(second).includes(C2_TEXT), false, '第二拍回执不得回显未投送的提议原文');
  assert.equal(JSON.stringify(second).includes(C2_PRIVATE), false, '第二拍回执不得泄露私念');
  assert.equal(JSON.stringify(first).includes(C2_PRIVATE), false, '第一拍回执本身也不得含私念');
  assert.equal(stage.prompts.slice(3).some(prompt => prompt.includes(C2_PRIVATE)), false, '第二拍 prompt 不得含私念');
  assert.equal(stage.prompts.slice(0, 3).some(prompt => prompt.includes(C2_PRIVATE)), false, '第一拍 prompt 不得含私念');
});

test('04C-F4 对照：C2 同一段字若真正是 speak，六条 heard 全部合法投送；propose 与 speak 只由 outcome 区分', async t => {
  const speakFirst = {
    [C1]: { outcome: 'speak', text: C1_TEXT },
    [C2]: { outcome: 'speak', text: C2_TEXT },
    [C3]: { outcome: 'speak', text: C3_TEXT },
  };
  const { stage, first } = await firstBeat(t, { first: speakFirst });
  assert.deepEqual(first.rows.map(row => row.outcome), ['speak', 'speak', 'speak']);
  const c1 = refOf(first, C1);
  const c2 = refOf(first, C2);
  const c3 = refOf(first, C3);
  const second = await stage.entry('respond', {
    selected: [c1, c2, c3],
    deliveries: [
      { ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT, recognized: true },
      { ref: c1, to: C3, channel: 'heard', fragment: C1_TEXT, recognized: true },
      { ref: c2, to: C1, channel: 'heard', fragment: C2_TEXT, recognized: true },
      { ref: c2, to: C3, channel: 'heard', fragment: C2_TEXT, recognized: true },
      { ref: c3, to: C1, channel: 'heard', fragment: C3_TEXT, recognized: true },
      { ref: c3, to: C2, channel: 'heard', fragment: C3_TEXT, recognized: true },
    ],
  });
  assert.equal(second.ok, true, `同字作为真正 speak 应允许六条 heard：${JSON.stringify(second).slice(0, 800)}`);
  assert.deepEqual(second.retainable, [c1, c2, c3]);
  assert.equal(second.dispatched, 6);
  assert.equal(second.dispatch.billed, 'unknown');
  const calls = secondCalls(stage, first);
  const byActor = new Map(calls.map(call => [call.actor, call.packet]));
  assert.deepEqual(byActor.get(C1).perceived, [
    { channel: 'heard', fragment: C2_TEXT, recognizedFrom: C2 },
    { channel: 'heard', fragment: C3_TEXT, recognizedFrom: C3 },
  ], '吉顺听到 C2、C3 的实收');
  assert.deepEqual(byActor.get(C2).perceived, [
    { channel: 'heard', fragment: C1_TEXT, recognizedFrom: C1 },
    { channel: 'heard', fragment: C3_TEXT, recognizedFrom: C3 },
  ]);
  assert.deepEqual(byActor.get(C3).perceived, [
    { channel: 'heard', fragment: C1_TEXT, recognizedFrom: C1 },
    { channel: 'heard', fragment: C2_TEXT, recognizedFrom: C2 },
  ]);
  assert.equal(stage.starts.length, 6);
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.bookRows(), 0);
});

test('04C-F5 旧行为保留：act 被 saw、speak 同刻动作被 saw、半听不补全不认源、未识别 saw 无来源、已选外显只归本人', async t => {
  const first = {
    [C1]: { outcome: 'speak', text: C1_TEXT },
    [C2]: { outcome: 'act', text: '把门闩上。' },
    [C3]: { outcome: 'speak', text: C3_TEXT, actionText: '把账本合上。' },
  };
  const reach = [
    { from: C1, to: C2, sight: true, hearing: 'partial' },
    { from: C1, to: C3, sight: true, hearing: 'clear' },
    { from: C2, to: C1, sight: true, hearing: 'none' },
    { from: C2, to: C3, sight: false, hearing: 'clear' },
    { from: C3, to: C1, sight: true, hearing: 'partial' },
    { from: C3, to: C2, sight: false, hearing: 'none' },
  ];
  const { stage, first: beat } = await firstBeat(t, { first, reach });
  const c1 = refOf(beat, C1);
  const c2 = refOf(beat, C2);
  const c3 = refOf(beat, C3);
  const second = await stage.entry('respond', {
    selected: [c1, c2, c3],
    deliveries: [
      // 半听：只给原句连续、非空、短于整句的片段，且不认源。
      { ref: c1, to: C2, channel: 'half_heard', fragment: '先把伞' },
      // 整句 heard 给听得清的人，可认源。
      { ref: c1, to: C3, channel: 'heard', fragment: C1_TEXT, recognized: true },
      // act 只能 saw；看全并认出。
      { ref: c2, to: C1, channel: 'saw', fragment: '把门闩上。', recognized: true },
      // speak 的同刻动作可按 saw 转；不写 recognized 则未识别、无来源。
      { ref: c3, to: C1, channel: 'saw', fragment: '把账本合上' },
    ],
  });
  assert.equal(second.ok, true, `旧行为正例应成功：${JSON.stringify(second).slice(0, 800)}`);
  assert.deepEqual(second.retainable, [c1, c2, c3], '已选 speak/act 进入 retainable（实际有请求）');
  assert.equal(second.dispatched, 6);

  const calls = secondCalls(stage, beat);
  const ji = callOf(calls, C1).packet;
  const dong = callOf(calls, C2).packet;
  const lu = callOf(calls, C3).packet;

  // 半听：冬儿只拿到短片段，不补全、不认源；整句原文不得进入她的材料。
  assert.deepEqual(dong.perceived, [{ channel: 'half_heard', fragment: '先把伞' }],
    '半听不补全、不认源、不带 recognizedFrom');
  assert.equal(callOf(calls, C2).prompt.includes(C1_TEXT), false, '半听者 prompt 不得被补成整句原文');

  // 已选动作（act）按 saw 投给看得见并认出的吉顺。
  // 同刻 speak 的 actionText 按 saw 投给吉顺，但未写 recognized → 无来源；不是整段也能看见。
  assert.deepEqual(ji.perceived, [
    { channel: 'saw', fragment: '把门闩上。', recognizedFrom: C2 },
    { channel: 'saw', fragment: '把账本合上' },
  ], 'saw 实收逐条保留；未识别者不冒认来源');
  assert.deepEqual(ji.ownOutward.items, [{ kind: 'said', text: C1_TEXT }], '已选 speak 只作为本人已说外显');

  // 陆婶：听到 C1 整句（认出），ownOutward 含自己已说 + 同刻动作；未转送的内容不出现。
  assert.deepEqual(lu.perceived, [{ channel: 'heard', fragment: C1_TEXT, recognizedFrom: C1 }]);
  assert.deepEqual(lu.ownOutward.items, [
    { kind: 'said', text: C3_TEXT },
    { kind: 'did', text: '把账本合上。' },
  ], '已选 speak 的同刻动作进入本人 ownOutward 的 did');
  assert.deepEqual(dong.ownOutward.items, [{ kind: 'did', text: '把门闩上。' }],
    '已选 act 只作为本人 ownOutward 的已做外显；冬儿的 perceived 里没有该动作（上面已逐条核）');
  assert.equal(JSON.stringify(lu).includes('把门闩上。'), false, '不可见者不得收到动作');
  assert.equal(JSON.stringify(lu).includes(C2_TEXT), false, '陆婶未收到 C1 半听之外的任何 C2 内容');
  void c2;
});

test('04C-F6 第二拍在途失效仍是 stale：整批作废、第一拍累计 3 与第二拍新增 3 分开报、不重抽', async t => {
  const stage = await makeStage(t);
  stage.actorReply = packet => FIRST[packet.actor] ?? { outcome: 'silent', text: '' };
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', {
    owner: '合成作者', cutoff: '入场前·合成', at: '同一入场时点·午后', place: '合成杂货铺门口',
    protagonist: C1, locked: ['合成约束：只是测试短句'], reserved: ['合成保留：不在本场揭开'],
    people: PEOPLE.map(name => ({ name, life: [{ kind: 'history', basis: 'proposal', text: `${name}的合成入场前经历。` }] })),
  });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, JSON.stringify(first));
  const c1 = refOf(first, C1);
  const c3 = refOf(first, C3);
  assert.equal(stage.host.asks.length, 2, '第一拍只有 brief + actors 两次作者确认');

  // 第二拍：三人均真实启动后挂起回包；在途期间另一根会话 remember，使旧场失效。
  const entered = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let enteredCount = 0;
  stage.actorReply = async () => {
    enteredCount += 1;
    if (enteredCount === 3) entered.resolve();
    await gate.promise;
    return { outcome: 'silent', text: '' };
  };
  const pending = stage.entry('respond', {
    selected: [c1, c3],
    deliveries: [
      { ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT },
      { ref: c3, to: C2, channel: 'heard', fragment: C3_TEXT },
    ],
  });
  await entered.promise;
  await tick();
  assert.equal(stage.starts.length, 6, '第一拍 3 次 + 第二拍 3 次均确认宿主启动');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 3, '第二拍三个回包尚在途');

  const s2 = stage.agent('s2');
  await rememberOpeningAs(stage, s2, '乙在第二拍在途时写定的首章：雾还没有散。\n');
  assert.equal(stage.bookRows(), 1, '另一根会话的书位提交成功');
  assert.equal(stage.host.asks.length, 3, 's2 remember 另新增一次 trial-progress-consent 作者问答（与本场拒绝无关）');
  gate.resolve();
  const result = await pending;

  assert.equal(result.ok, false, `在途失效必须整批拒绝：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(result.code, 'entry_scene_stale', `在途失效应仍为 stale：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(Object.hasOwn(result, 'rows'), false, '迟到回包不得作为第二拍候选返回');
  assert.equal(Object.hasOwn(result, 'dispatch'), false, '失败回执不冒充成功 dispatch');
  assert.equal(result.dispatched, 6, 'dispatched=累计已确认宿主启动 6 次（第一拍 3 + 第二拍 3）');
  for (const token of [
    '第二拍执行期间（在途或送达后复核）资料、书位或工作区已变化',
    '第一拍累计', '本次第二拍新增', '不重抽', '主动不用第二拍',
    '计费未知',
  ]) {
    assert.ok(result.message.includes(token), `在途 stale 说明应含「${token}」：${result.message}`);
  }
  assert.ok(result.message.includes('第一拍累计：进入本地运行端 3 次；宿主演员启动 3 次'), result.message);
  assert.ok(result.message.includes('本次第二拍新增：进入本地运行端 3 次；宿主演员启动 3 次'), result.message);
  assert.equal(result.message.includes('候选类型不可转送'), false, '在途失效不混成候选类型错误');
  assert.equal(stage.starts.length, 6, '失效后不补发、不重抽');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6, '在途回包确实到达但整批作废');
  assert.equal(stage.host.asks.length, 3, '在途失效本身不新增作者问答（3 问 = 第一拍 2 问 + s2 remember 的 1 次 consent）');

  // 旧场已失效：后续 respond / rehearse 仍是拒绝、零新增。
  const retryRespond = await stage.entry('respond', {
    selected: [c1, c3],
    deliveries: [{ ref: c1, to: C2, channel: 'heard', fragment: C1_TEXT }],
  });
  assert.equal(retryRespond.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict', 'entry_scene_declined'].includes(retryRespond.code),
    String(retryRespond.code));
  const retryRehearse = await stage.entry('rehearse');
  assert.equal(retryRehearse.ok, false);
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(retryRehearse.code), String(retryRehearse.code));
  assert.equal(stage.starts.length, 6, '失效后重试仍零新增');
  assert.equal(stage.bookRows(), 1, '本场试演不增删另一根会话的书位');
  sameCounts({ ...countsOf(stage), starts: 6, prompts: 6, replies: 6 }, {
    starts: 6, prompts: 6, replies: 6, resolveCalls: stage.resolveCalls.length,
    asks: 3, bookRows: 1,
  }, '在途失效后终态');
});
