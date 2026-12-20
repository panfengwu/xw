// 全线 04 R2 · B 线独立反例｜失败重提 / 重放的历史分列、此次 0、快照失据与同 callId 隔离。
//
// 只经真实公开入口（普通写作 apply + entryScene:true）与离线黑盒宿主替身，不使用生产内部捷径；
// 独立合成场：秦舟 / 闻溪 / 白榆、资料 `资料/R2B合成.md`（离线短句，不是作品）。
// 三人首拍全 speak 成功后：
//   · 第二拍只启动 1 人（agentPresets.resolve gate）或启动 3 人（actorReply gate）后改本场资料失效；
//   · 首个失败回执保留当次真实增量（1 或 3）/ 首拍 3 / 累计 4 或 6 / dispatched / 不冒充实收；
//   · 换新 callId 重提同一请求：新增启动 0，必须历史分列（第一拍 3、此前第二拍 1 或 3、累计 4 或 6、
//     此次新增 0），不得同时说“本次未新增派发”和“本次第二拍新增 1/3”，不得把上轮算进本次；再重提仍同；
//   · 失败后 rehearse 的已耗事实同样分列历史、此次 0，不后接正向“本次第二拍新增”；
//   · 同 callId 同参重放＝旧失败回执原样（不读新状态、不新增）；同 callId 换参＝请求身份 conflict；
//   · 历史/快照丢失（discard 后）只标未知，不反推 3/4/6；不按人数乘拍数、不把未收当未启动、
//     不把已启动当已收到；失败结果保持安全三键（可带累计 dispatched）+ 无损普通数据 + 同文 render。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tick } from './support/entry-scene-r2-harness.mjs';
import {
  ENTRY,
  PEOPLE,
  openFirstBeat,
  changeMaterial,
  gateAfterFirstHostStart,
  gateSecondBeatReplies,
  snap,
  assertEntryFailureEnvelope,
  assertNoLeak,
  assertFailureRender,
  assertFirstIncrement,
  assertHistorySplit,
  assertNoPositiveThisRound,
  assertUnknownHistory,
  assertZeroDeltaHistory,
} from './support/full04-r2-b-fixture.mjs';

/* -------------------------------------------------------------------------- */
/* 1. 一人启动后改资料失效：首失败真实增量 1；新 callId 重提历史分列 3/1/4/0   */
/* -------------------------------------------------------------------------- */

test('R2-B C2 一人启动：首失败保留真实增量1/首拍3/累计4/dispatched4，实收不混；新 callId 重提历史分列此次0，再重提仍同', async t => {
  const { stage, args } = await openFirstBeat(t);
  const release = gateAfterFirstHostStart(stage);
  const request = { action: 'respond', ...args };
  const pending = stage.raw(ENTRY, request, { callId: 'r2b-one-first' });
  await stage.waitForStarts(4);
  await tick();

  // 只启动 1 人：首拍 3 + 第二拍确认启动 1；另一人启动被阻止（不是未收当未启动）。
  assert.equal(stage.starts.length, 4, '第二拍只确认启动 1 人（首拍 3 + 第二拍 1）');
  assert.equal(stage.prompts.length, 4);
  const beforeMaterial = snap(stage);
  assert.deepEqual(beforeMaterial, {
    starts: 4, prompts: 4, replies: 4, resolveCalls: 1, asks: 3, bookRows: 0,
  }, '改资料前：1 个第二拍演员已启动且已回包（回包不等于实收）');

  await changeMaterial(stage);
  release.resolve();
  const first = await pending;

  assertEntryFailureEnvelope(first, '一人启动首失败');
  assert.equal(first.code, 'entry_scene_stale');
  assert.equal(first.dispatched, 4, 'dispatched=首拍3+第二拍确认启动1（不是 3×2）');
  assertFirstIncrement(first.message, 1, '一人启动首失败');
  assert.equal(first.message.includes('未保留任何候选或实收'), true, '整批作废，不冒充实收');
  assert.equal(first.message.includes('不冒充实收'), true);
  assert.equal(first.message.includes('没有转送任何一条'), false, '已进入运行端不得说没有转送');
  assert.equal(first.message.includes('整批作废'), true);
  assert.equal(first.message.includes('不补发'), true);
  assertNoLeak(first.message, '一人启动首失败 message');

  const afterFirst = snap(stage);
  assert.deepEqual(afterFirst, beforeMaterial, '首失败前后无新启动、无补发、无新问答、无书位');
  assert.deepEqual([afterFirst.starts, afterFirst.prompts, afterFirst.replies, afterFirst.asks, afterFirst.bookRows],
    [4, 4, 4, 3, 0]);
  await assertFailureRender(stage, request, first, '一人启动首失败');

  // 换新 callId 重提同一请求：新增 0；历史分列 第一拍3 / 此前第二拍1 / 累计4 / 此次新增0。
  const retry1 = await stage.raw(ENTRY, request, { callId: 'r2b-one-retry-1' });
  assertEntryFailureEnvelope(retry1, '一人启动新 callId 重提1');
  assert.equal(retry1.code, 'entry_scene_stale');
  assertHistorySplit(retry1.message, { second: 1, label: '一人启动新 callId 重提1' });
  if (Object.hasOwn(retry1, 'dispatched')) assert.equal(retry1.dispatched, 4, '若带 dispatched 应为累计 4');
  assertNoLeak(retry1.message, '一人启动新 callId 重提1 message');
  await assertFailureRender(stage, request, retry1, '一人启动新 callId 重提1');
  assert.deepEqual(snap(stage), afterFirst, '新 callId 重提不得新增启动、回包、问答或书位');

  // 再重提：首轮重提的 stateLive 失败已 dropState（旧安全行为）；仍须拒绝、零新增，不得假报历史
  // （可报未知/无快照；若快照仍在才报同一历史分列+此次0），不得出现正向本次增量。
  const retry2 = await stage.raw(ENTRY, request, { callId: 'r2b-one-retry-2' });
  assertEntryFailureEnvelope(retry2, '一人启动再重提2');
  assert.equal(retry2.ok, false);
  assert.equal(retry2.code, 'entry_scene_stale');
  if (Object.hasOwn(retry2, 'dispatched')) assert.equal(retry2.dispatched, 4);
  assertNoPositiveThisRound(retry2.message, '一人启动再重提2');
  if (retry2.message.includes('本场累计：未知')) {
    assertUnknownHistory(retry2.message, '一人启动再重提2');
  } else {
    assertHistorySplit(retry2.message, { second: 1, label: '一人启动再重提2' });
  }
  await assertFailureRender(stage, request, retry2, '一人启动再重提2');
  assert.deepEqual(snap(stage), afterFirst, '再重提仍零新增');
});

/* -------------------------------------------------------------------------- */
/* 2. 三人启动后改资料失效：首失败 3/3/6；同 callId 重放原样、换参 conflict、  */
/*    新 callId 重提历史 3/6/0、旧 callId 重放不受新状态影响                   */
/* -------------------------------------------------------------------------- */

test('R2-B C2 三人启动：首失败 3/首拍3/累计6/dispatched6；同 callId 同参重放原样、换参 conflict；新 callId 重提历史3/6/0', async t => {
  const { stage, args } = await openFirstBeat(t);
  const { entered, release } = gateSecondBeatReplies(stage);
  const request = { action: 'respond', ...args };
  const callId = 'r2b-three-first';
  const pending = stage.raw(ENTRY, request, { callId });
  await entered.promise;
  await tick();

  assert.equal(stage.starts.length, 6, '首拍 3 + 第二拍 3 均已确认启动');
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 3, '第二拍 3 个回包尚在途（未落定）');
  const beforeMaterial = snap(stage);

  await changeMaterial(stage);
  release.resolve();
  const first = await pending;

  assertEntryFailureEnvelope(first, '三人启动首失败');
  assert.equal(first.code, 'entry_scene_stale');
  assert.equal(first.dispatched, 6, 'dispatched=首拍3+第二拍3');
  assertFirstIncrement(first.message, 3, '三人启动首失败');
  assert.equal(first.message.includes('未保留任何候选或实收'), true);
  assertNoLeak(first.message, '三人启动首失败 message');

  const afterFirst = snap(stage);
  assert.deepEqual(afterFirst, {
    starts: 6, prompts: 6, replies: 6, resolveCalls: 1, asks: 3, bookRows: 0,
  }, '三人启动首失败前后：6 次启动/6 个回包，无候选行、无书位、无新问答');
  await assertFailureRender(stage, request, first, '三人启动首失败');

  // 同 callId 同参重放：旧失败回执原样（逐字段含 dispatched），不读新状态、不新增。
  const replay = await stage.raw(ENTRY, request, { callId });
  assert.deepEqual(replay, first, '同 callId 同参重放应逐字段等于旧失败回执');
  assert.equal(JSON.stringify(replay), JSON.stringify(first));
  assert.deepEqual(snap(stage), afterFirst, '同 callId 重放不新增');

  // 同 callId 换参：请求身份 conflict（不是新分因、不是新的派发事实）。
  const changed = { action: 'respond', selected: args.selected, deliveries: args.deliveries.slice(0, 1) };
  const conflict = await stage.raw(ENTRY, changed, { callId });
  assertEntryFailureEnvelope(conflict, '同 callId 换参');
  assert.equal(conflict.code, 'entry_scene_conflict');
  assert.equal(conflict.message, '同一调用号不能提交不同请求');
  assert.equal(Object.hasOwn(conflict, 'dispatched'), false, '换参 conflict 不属于本轮派发事实');
  await assertFailureRender(stage, changed, conflict, '同 callId 换参');
  assert.deepEqual(snap(stage), afterFirst, '同 callId 换参不新增');

  // 换参 conflict 之后，原同 callId 同参重放仍是旧失败回执（旧回执不被改写）。
  const replayAfterConflict = await stage.raw(ENTRY, request, { callId });
  assert.deepEqual(replayAfterConflict, first, '换参 conflict 不改写旧失败回执');

  // 换新 callId 重提：新增 0；历史分列 第一拍3 / 此前第二拍3 / 累计6 / 此次新增0。
  const retry1 = await stage.raw(ENTRY, request, { callId: 'r2b-three-retry-1' });
  assertEntryFailureEnvelope(retry1, '三人启动新 callId 重提1');
  assert.equal(retry1.code, 'entry_scene_stale');
  assertHistorySplit(retry1.message, { second: 3, label: '三人启动新 callId 重提1' });
  if (Object.hasOwn(retry1, 'dispatched')) assert.equal(retry1.dispatched, 6, '若带 dispatched 应为累计 6');
  assertNoLeak(retry1.message, '三人启动新 callId 重提1 message');
  await assertFailureRender(stage, request, retry1, '三人启动新 callId 重提1');
  assert.deepEqual(snap(stage), afterFirst, '新 callId 重提不新增');

  // 新 callId 重提之后，旧 callId 同参重放仍原样（不读新状态、不随 state 变化）。
  const replayAfterRetry = await stage.raw(ENTRY, request, { callId });
  assert.deepEqual(replayAfterRetry, first, '新 callId 重提后旧 callId 重放仍原样');

  // 再重提：首轮重提已 dropState（旧安全行为）；仍拒绝、零新增，可报未知但不得假报历史或正向本次增量。
  const retry2 = await stage.raw(ENTRY, request, { callId: 'r2b-three-retry-2' });
  assertEntryFailureEnvelope(retry2, '三人启动再重提2');
  assert.equal(retry2.ok, false);
  assert.equal(retry2.code, 'entry_scene_stale');
  if (Object.hasOwn(retry2, 'dispatched')) assert.equal(retry2.dispatched, 6);
  assertNoPositiveThisRound(retry2.message, '三人启动再重提2');
  if (retry2.message.includes('本场累计：未知')) {
    assertUnknownHistory(retry2.message, '三人启动再重提2');
  } else {
    assertHistorySplit(retry2.message, { second: 3, label: '三人启动再重提2' });
  }
  await assertFailureRender(stage, request, retry2, '三人启动再重提2');
  assert.deepEqual(snap(stage), afterFirst, '再重提仍零新增');
});

/* -------------------------------------------------------------------------- */
/* 3. 失败后 rehearse：已耗事实分列历史、此次 0，不后接正向“本次第二拍新增”    */
/* -------------------------------------------------------------------------- */

test('R2-B 失败后 rehearse 已耗事实：分列第一拍3/此前第二拍3/累计6/此次0，不把上轮写成本次新增；不补发、不重抽', async t => {
  const { stage, args } = await openFirstBeat(t);
  const { entered, release } = gateSecondBeatReplies(stage);
  const request = { action: 'respond', ...args };
  const pending = stage.raw(ENTRY, request, { callId: 'r2b-reh-first' });
  await entered.promise;
  await tick();
  await changeMaterial(stage);
  release.resolve();
  const first = await pending;
  assert.equal(first.dispatched, 6);
  const afterFirst = snap(stage);

  // 失败后直接 rehearse：已耗事实按历史分列（第一拍3/此前第二拍3/累计6/本次0），
  // 不得再写正向“本次第二拍新增：…宿主演员启动 3 次”，也不得重抽。
  const rehearse = await stage.raw(ENTRY,
    { action: 'rehearse', people: [], selected: [], deliveries: [] },
    { callId: 'r2b-reh-rehearse' });
  assertEntryFailureEnvelope(rehearse, '失败后 rehearse');
  assert.equal(rehearse.ok, false);
  assert.equal(rehearse.code, 'entry_scene_stale');
  assertHistorySplit(rehearse.message, { second: 3, label: '失败后 rehearse' });
  assertNoLeak(rehearse.message, '失败后 rehearse message');
  await assertFailureRender(stage, { action: 'rehearse' }, rehearse, '失败后 rehearse');
  assert.deepEqual(snap(stage), afterFirst, '失败后 rehearse 不新增启动、回包、问答或书位');

  // rehearse 之后再 respond：已耗与已丢状态都不得被写成正向本次增量；只许历史分列或未知。
  const retry = await stage.raw(ENTRY, request, { callId: 'r2b-reh-retry-after' });
  assertEntryFailureEnvelope(retry, 'rehearse 后重提');
  assert.equal(retry.ok, false);
  assertNoPositiveThisRound(retry.message, 'rehearse 后重提');
  if (retry.message.includes('本场累计：未知')) {
    assertUnknownHistory(retry.message, 'rehearse 后重提');
  } else {
    assertHistorySplit(retry.message, { second: 3, label: 'rehearse 后重提' });
  }
  assert.deepEqual(snap(stage), afterFirst, 'rehearse 后重提仍零新增');
});

test('R2-B 先新 callId 重提再 rehearse：不得把已耗第二拍写成本次新增；未知则标未知', async t => {
  const { stage, args } = await openFirstBeat(t);
  const { entered, release } = gateSecondBeatReplies(stage);
  const request = { action: 'respond', ...args };
  const pending = stage.raw(ENTRY, request, { callId: 'r2b-reh2-first' });
  await entered.promise;
  await tick();
  await changeMaterial(stage);
  release.resolve();
  const first = await pending;
  assert.equal(first.dispatched, 6);
  const afterFirst = snap(stage);

  const retry = await stage.raw(ENTRY, request, { callId: 'r2b-reh2-retry' });
  assertEntryFailureEnvelope(retry, 'rehearse 前置重提');
  assert.equal(retry.ok, false);
  assertHistorySplit(retry.message, { second: 3, label: 'rehearse 前置重提' });
  assert.deepEqual(snap(stage), afterFirst, '重提不新增');

  const rehearse = await stage.raw(ENTRY,
    { action: 'rehearse', people: [], selected: [], deliveries: [] },
    { callId: 'r2b-reh2-rehearse' });
  assertEntryFailureEnvelope(rehearse, '重提后 rehearse');
  assert.equal(rehearse.ok, false);
  assertNoPositiveThisRound(rehearse.message, '重提后 rehearse');
  if (rehearse.message.includes('本场累计：未知')) {
    assertUnknownHistory(rehearse.message, '重提后 rehearse');
  } else {
    assertHistorySplit(rehearse.message, { second: 3, label: '重提后 rehearse' });
  }
  assertNoLeak(rehearse.message, '重提后 rehearse message');
  assert.deepEqual(snap(stage), afterFirst, '重提后 rehearse 不新增');
});

test('R2-B 一人启动失败后 rehearse：已耗事实分列第一拍3/此前第二拍1/累计4/此次0，不后接本次非零', async t => {
  const { stage, args } = await openFirstBeat(t);
  const release = gateAfterFirstHostStart(stage);
  const request = { action: 'respond', ...args };
  const pending = stage.raw(ENTRY, request, { callId: 'r2b-reh-one-first' });
  await stage.waitForStarts(4);
  await tick();
  await changeMaterial(stage);
  release.resolve();
  const first = await pending;
  assert.equal(first.dispatched, 4);
  const afterFirst = snap(stage);

  const rehearse = await stage.raw(ENTRY,
    { action: 'rehearse', people: [], selected: [], deliveries: [] },
    { callId: 'r2b-reh-one-rehearse' });
  assertEntryFailureEnvelope(rehearse, '一人启动失败后 rehearse');
  assert.equal(rehearse.ok, false);
  assert.equal(rehearse.code, 'entry_scene_stale');
  assertHistorySplit(rehearse.message, { second: 1, label: '一人启动失败后 rehearse' });
  assertNoLeak(rehearse.message, '一人启动失败后 rehearse message');
  await assertFailureRender(stage, { action: 'rehearse' }, rehearse, '一人启动失败后 rehearse');
  assert.deepEqual(snap(stage), afterFirst, '失败后 rehearse 不新增（不重抽、不补发）');
});

test('R2-B 派发前拒绝未丢 state：新 callId 重提1与重提2都分列历史（第一拍3/此前第二拍0/累计3）、此次0', async t => {
  const { stage, args } = await openFirstBeat(t);
  // 第二拍 heard 片段不是整句 → 领域在派发前拒绝（零进入运行端、不丢 state）。
  const badRequest = {
    action: 'respond',
    selected: args.selected,
    deliveries: [{ ref: args.selected[0], to: PEOPLE[1], channel: 'heard', fragment: '不是原句的片段。', recognized: true }],
  };
  const first = await stage.raw(ENTRY, badRequest, { callId: 'r2b-pre-first' });
  assertEntryFailureEnvelope(first, '派发前拒绝首失败');
  assert.equal(first.ok, false);
  assert.equal(first.code, 'entry_scene_invalid');
  assert.equal(first.dispatched, 3, '首拍 3 已启动；第二拍派发前拒绝未新增');
  assert.equal(first.message.includes('没有转送任何一条'), true, '派发前拒绝确实未发送');
  assert.equal(stage.starts.length, 3, '第二拍未进入运行端/未 host 启动');
  assert.equal(stage.prompts.length, 3);
  const afterFirst = snap(stage);

  // state 未丢：新 callId 重提1 → 历史分列 + 此次 0（第一拍3 / 此前第二拍0 / 累计3），不再正向本次新增。
  const retry1 = await stage.raw(ENTRY, { action: 'respond', ...args }, { callId: 'r2b-pre-retry-1' });
  assertEntryFailureEnvelope(retry1, '派发前拒绝后新 callId 重提1');
  assert.equal(retry1.ok, false);
  assert.equal(retry1.code, 'entry_scene_conflict');
  // 第二拍 delta 全 0（未进入运行端）→ R2 沿用旧零增量口径：第一拍 3、本次第二拍新增 0、此前第二拍 0。
  assertZeroDeltaHistory(retry1.message, '派发前拒绝后新 callId 重提1');
  assertNoLeak(retry1.message, '派发前拒绝后新 callId 重提1 message');
  await assertFailureRender(stage, { action: 'respond', ...args }, retry1, '派发前拒绝后新 callId 重提1');
  assert.deepEqual(snap(stage), afterFirst, '重提1不新增');

  // state 仍存 → 再重提2 与重提1 同历史分列、同此次 0；仍零新增。
  const retry2 = await stage.raw(ENTRY, { action: 'respond', ...args }, { callId: 'r2b-pre-retry-2' });
  assertEntryFailureEnvelope(retry2, '派发前拒绝后再重提2');
  assert.equal(retry2.ok, false);
  assert.equal(retry2.code, 'entry_scene_conflict');
  assert.equal(retry2.message, retry1.message, 'state 尚在时重提1与重提2都报同一零增量历史+此次0');
  assertZeroDeltaHistory(retry2.message, '派发前拒绝后再重提2');
  assert.deepEqual(snap(stage), afterFirst, '重提2不新增');

  // 派发前拒绝本来零新增：rehearse 若报已耗事实，只能报 0（旧逐字 0 或历史分列 0），不得正向本次增量。
  const rehearse = await stage.raw(ENTRY,
    { action: 'rehearse', people: [], selected: [], deliveries: [] },
    { callId: 'r2b-pre-rehearse' });
  assertEntryFailureEnvelope(rehearse, '派发前拒绝后 rehearse');
  assert.equal(rehearse.ok, false);
  assertNoPositiveThisRound(rehearse.message, '派发前拒绝后 rehearse');
  assert.ok(rehearse.message.includes('本次新增 0 次') || rehearse.message.includes('本次第二拍新增 0 次'),
    `派发前拒绝后 rehearse 只能报本次 0：${rehearse.message}`);
  assert.deepEqual(snap(stage), afterFirst, '派发前拒绝后 rehearse 不新增');
});

/* -------------------------------------------------------------------------- */
/* 4. 历史/快照丢失：discard 后标未知不假报；旧 callId 重放仍原样、换参仍 conflict */
/* -------------------------------------------------------------------------- */

test('R2-B 快照丢失：discard 后新 callId 标未知不反推 3/4/6；旧同 callId 重放仍原样、换参仍 conflict', async t => {
  const { stage, args } = await openFirstBeat(t);
  const { entered, release } = gateSecondBeatReplies(stage);
  const request = { action: 'respond', ...args };
  const callId = 'r2b-lost-first';
  const pending = stage.raw(ENTRY, request, { callId });
  await entered.promise;
  await tick();
  await changeMaterial(stage);
  release.resolve();
  const first = await pending;
  assert.equal(first.dispatched, 6);
  const afterFirst = snap(stage);

  const discarded = await stage.raw(ENTRY, { action: 'discard' }, { callId: 'r2b-lost-discard' });
  assert.equal(discarded.ok, true, 'discard 应成功（丢弃临时状态，不撤回已发生事实）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(snap(stage), afterFirst, 'discard 不新增演员启动/回包/问答');

  // 旧 callId 同参重放：即使状态已丢弃，也仍返回旧失败回执（不读新状态、不新增）。
  const replay = await stage.raw(ENTRY, request, { callId });
  assert.deepEqual(replay, first, 'discard 后旧 callId 同参重放仍返回旧失败回执');
  assert.deepEqual(snap(stage), afterFirst, 'discard 后重放不新增');

  // 同 callId 换参仍走请求身份 conflict。
  const changed = { action: 'respond', selected: args.selected, deliveries: args.deliveries.slice(0, 1) };
  const conflict = await stage.raw(ENTRY, changed, { callId });
  assertEntryFailureEnvelope(conflict, '快照丢失后同 callId 换参');
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'entry_scene_conflict');
  assert.equal(conflict.message, '同一调用号不能提交不同请求');
  assert.deepEqual(snap(stage), afterFirst, '换参 conflict 不新增');

  // 新 callId：state 已丢弃 → 历史只能标未知，不假报 3/4/6，也不得出现正向本次增量。
  const retry = await stage.raw(ENTRY, request, { callId: 'r2b-lost-retry' });
  assertEntryFailureEnvelope(retry, 'discard 后新 callId 重提');
  assert.equal(retry.ok, false);
  assert.equal(retry.code, 'entry_scene_stale');
  assertUnknownHistory(retry.message, 'discard 后新 callId 重提');
  assertNoLeak(retry.message, 'discard 后新 callId 重提 message');
  await assertFailureRender(stage, request, retry, 'discard 后新 callId 重提');
  assert.deepEqual(snap(stage), afterFirst, 'discard 后重提不新增');

  const rehearsed = await stage.raw(ENTRY,
    { action: 'rehearse', people: [], selected: [], deliveries: [] },
    { callId: 'r2b-lost-rehearse' });
  assertEntryFailureEnvelope(rehearsed, 'discard 后 rehearse');
  assert.equal(rehearsed.ok, false);
  assertUnknownHistory(rehearsed.message, 'discard 后 rehearse');
  await assertFailureRender(stage, { action: 'rehearse' }, rehearsed, 'discard 后 rehearse');
  assert.deepEqual(snap(stage), afterFirst, 'discard 后 rehearse 不新增');
});
