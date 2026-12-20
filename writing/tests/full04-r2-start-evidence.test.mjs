// 全线 04 R2 · A 线（task-15）：一人/二人/三人独立合成场的 C1 启动证据反例。
//
// 独立夹具（本文件自造 Markdown 来源/人物/台词，不用 C 的夹具）：
//  - 可控 Promise gate 挂在 native actor runtime `run()` 内部 preflight（调用栈含 Object.run +
//    runActor）；此时已进入本地运行端，尚未到启动前复核/尚未发起宿主启动。不是 resolveCallConfig
//    （第二拍复用配置），不 sleep，不数 fs 读源次数。
//  - 五种状态必须分清：未尝试 / 只进本地(attempts=started=unknown=0) / 启动尝试未确认 /
//    已确认启动 / 存在未知项；有未知不反推 0；已启动不反说没发、不称必然送达/知情/可用/扣费。
//  - 只进本地不得称“有启动尝试/已确认启动为证”“可能被演员读到”或出现生产“本地替身”。
//  - 全部经真实公开 writing_entry_scene + 公开 output.render；无 rows/无错误推进/零补发/不重抽。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ENTRY, PROGRESS, R2_MD_PATH, R2_PEOPLE, R2_QUOTE,
  assertNoDeliveredClaim, assertNoLocalDouble, assertNotClaimedReadByActor,
  changeSource, firstBeatMarkdown, gateRuntimeRunPreflight, respondArgsFor, tick,
} from './support/full04-r2-a-fixture.mjs';

const SOURCE_CHANGE_MARK = 'R2A_SOURCE_CHANGE_PRIVATE_MARK';
const SIZES_ONE_TWO = [['one', 1], ['two', 2]];
const SIZES_ALL = [['one', 1], ['two', 2], ['three', 3]];

function renderResult(f, result) {
  const definition = f.fx.host.registered.get(ENTRY);
  assert.ok(definition !== undefined, 'writing_entry_scene 应已注册');
  return definition.output.render({ action: 'respond' }, result)
    .map(block => block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : '')
    .join('');
}

function countsOf(actors) {
  return {
    starts: actors.starts.length,
    prompts: actors.prompts.length,
    replies: actors.replies.length,
    handles: actors.handles.length,
  };
}

function assertDispatch(fields, expected, label) {
  assert.equal(fields.runtimeEntered, expected.runtimeEntered, `${label}: runtimeEntered`);
  assert.equal(fields.hostStartAttempts, expected.hostStartAttempts, `${label}: hostStartAttempts`);
  assert.equal(fields.hostStarted, expected.hostStarted, `${label}: hostStarted`);
  assert.equal(fields.hostStartUnknown, expected.hostStartUnknown, `${label}: hostStartUnknown`);
}

function assertNoRowsFailure(result, label) {
  assert.equal(result?.ok, false, `${label}: 应为失败回执：${JSON.stringify(result).slice(0, 600)}`);
  assert.equal(Object.hasOwn(result, 'rows'), false, `${label}: 整批作废不得返回任何 rows`);
  assert.equal(Object.hasOwn(result, 'retainable'), false, `${label}: 整批作废不得返回 retainable`);
}

function assertNoSourceLeak(result, render, label) {
  const text = `${String(result?.message ?? '')}\n${render}\n${JSON.stringify(result ?? null)}`;
  for (const token of [SOURCE_CHANGE_MARK, R2_MD_PATH, '资料/合成', ...Object.values(R2_QUOTE)]) {
    assert.equal(text.includes(token), false, `${label}: 不得泄漏合成来源内容/路径 ${JSON.stringify(token)}`);
  }
}

async function captureBook(f) {
  const resumed = await f.progress('resume');
  assert.equal(resumed.ok, true, `resume 应成功：${JSON.stringify(resumed)}`);
  return {
    rows: JSON.stringify([...f.fx.backend.rowsOf(PROGRESS).values()]),
    text: resumed.text,
    revision: resumed.revision,
    asks: f.fx.host.asks.length,
    cards: f.fx.chapterCards().length,
  };
}

async function assertBookHeld(f, before, label) {
  const resumed = await f.progress('resume');
  assert.equal(resumed.ok, true, `${label}: resume 应成功`);
  assert.equal(JSON.stringify([...f.fx.backend.rowsOf(PROGRESS).values()]), before.rows,
    `${label}: 持久书位记录不应变化`);
  assert.equal(resumed.text, before.text, `${label}: 已选正文不应变化`);
  assert.equal(resumed.revision, before.revision, `${label}: 已选版本不应变化`);
  assert.equal(f.fx.host.asks.length, before.asks, `${label}: 不得新增作者提问`);
  assert.equal(f.fx.chapterCards().length, before.cards, `${label}: 不得新增展示卡/错误推进`);
}

/** 失败后再次 respond / rehearse 不得补发、重抽、追问或推进；所有真实调用计数不变。 */
async function assertZeroRefillOrReroll(f, actors, args, label) {
  const frozen = countsOf(actors);
  const retry = await f.entry('respond', args);
  assert.equal(retry.ok, false, `${label}: 失败后重提仍应被拒：${JSON.stringify(retry).slice(0, 400)}`);
  const rehearse = await f.entry('rehearse');
  assert.equal(rehearse.ok, false, `${label}: 失败后 rehearse 仍应被拒：${JSON.stringify(rehearse).slice(0, 400)}`);
  assert.deepEqual(countsOf(actors), frozen, `${label}: 重提/rehearse 不得补发或重抽（零新增 starts/prompts/replies/handles）`);
}

/* -------------------------------------------------------------------------- */
/* 0. 正例对照：一人/二人正常两拍仍成立，调用事实与旧可见边界不变               */
/* -------------------------------------------------------------------------- */

test('R2A-0 正例对照（一人/二人）：合法两拍成功、计数 N+N 与落定回执正常，不出现生产“本地替身”', async t => {
  for (const [size, n] of SIZES_ONE_TWO) {
    const setup = await firstBeatMarkdown(t, { people: R2_PEOPLE[size] });
    const second = await setup.f.entry('respond', respondArgsFor(setup));
    assert.equal(second.ok, true, `${size}: 合法两拍应成功：${JSON.stringify(second).slice(0, 600)}`);
    assert.equal(second.formalStateWritten, false);
    assert.equal(second.dispatched, 2 * n);
    assertDispatch(second.dispatch, {
      runtimeEntered: 2 * n, hostStartAttempts: 2 * n, hostStarted: 2 * n, hostStartUnknown: 0,
    }, `${size} 正例第二拍`);
    assert.deepEqual(second.rows.map(row => [row.actor, row.state]), setup.people.map(name => [name, 'silent']));
    assert.deepEqual(countsOf(setup.actors), { starts: 2 * n, prompts: 2 * n, replies: 2 * n, handles: 2 * n });
    const render = renderResult(setup.f, second);
    assert.ok(render.includes(`进入本地运行端 ${2 * n} 次`), `${size}: 调用事实应报真实累计：${render}`);
    assert.ok(render.includes(`宿主演员启动 ${2 * n} 次`), `${size}: 调用事实应报已确认启动：${render}`);
    assert.equal(render.includes('本地替身'), false, `${size}: 生产文案不得出现“本地替身”`);
    assert.equal(render.includes('可能'), false, `${size}: 合法成功回执不称可能被读到`);
  }
});

/* -------------------------------------------------------------------------- */
/* 1. 只进本地：runtimeEntered>0，hostStartAttempts=hostStarted=hostStartUnknown=0 */
/* -------------------------------------------------------------------------- */

test('R2A-1 只进本地（一人/二人/三人）：runtimeEntered>0 而宿主启动尝试/已确认/未知全 0；回执不得称启动证据或可能被演员读到', async t => {
  for (const [size, n] of SIZES_ALL) {
    const label = `${size} 只进本地`;
    const setup = await firstBeatMarkdown(t, { people: R2_PEOPLE[size] });
    assertDispatch(setup.first.dispatch, {
      runtimeEntered: n, hostStartAttempts: n, hostStarted: n, hostStartUnknown: 0,
    }, `${label} 第一拍`);
    const before = await captureBook(setup.f);
    const baseCounts = countsOf(setup.actors);
    assert.deepEqual(baseCounts, { starts: n, prompts: n, replies: n, handles: n });

    // 真实 gate：进入本地运行端后（run() 内部 preflight），在启动前复核前暂停。
    const gate = gateRuntimeRunPreflight(setup.f, n);
    const args = respondArgsFor(setup);
    const pending = setup.f.entry('respond', args);
    await gate.entered;
    assert.equal(gate.count(), n, `${label}: 本地运行端应只进入 N 次`);
    assert.equal(setup.actors.starts.length, n, `${label}: gate 时第二拍尚未出现宿主启动尝试`);
    await changeSource(setup.f, setup.people, `\n${SOURCE_CHANGE_MARK}\n`);
    gate.release.resolve();
    const result = await pending;

    assertNoRowsFailure(result, label);
    assert.equal(result.code, 'entry_scene_stale', `${label}: 旧安全码应保持`);
    assert.equal(result.dispatched, n, `${label}: dispatched 仍只累计第一拍已确认启动 N 次`);
    assert.equal(Object.hasOwn(result, 'dispatch'), false, `${label}: 失败回执不冒充成功 dispatch`);
    assert.deepEqual(countsOf(setup.actors), baseCounts,
      `${label}: 第二拍绝不能有 startActivation/prompt/reply/handle（宿主启动尝试=0，已确认=0）`);
    assert.equal(setup.actors.starts.length - baseCounts.starts, 0);
    assert.equal(gate.count(), n, `${label}: 仅本地进入 N 次`);

    const message = result.message;
    const render = renderResult(setup.f, result);
    assertNoLocalDouble(message, `${label} message`);
    assertNoLocalDouble(render, `${label} render`);
    assertNotClaimedReadByActor(message, `${label} message`);
    assertNotClaimedReadByActor(render, `${label} render`);
    assertNoDeliveredClaim(message, `${label} message`);
    assertNoSourceLeak(result, render, label);

    // 只进本地：明说 0 尝试/0 确认，仅本地进入；不得出现任何“可能/无法确认/为证”或旧派发前否定话术。
    for (const text of [message, render]) {
      assert.ok(text.includes(`第二拍已进入本地运行端 ${n} 次`), `${label}: 应明说只进入本地运行端：${text}`);
      assert.ok(text.includes('记录到的宿主启动尝试 0 次、已确认启动 0 次'), `${label}: 应明说启动尝试/已确认均 0：${text}`);
      assert.ok(text.includes('只有本地运行端进入'), `${label}: 应明说只有本地进入：${text}`);
      assert.ok(text.includes('还没有任何宿主启动尝试'), `${label}: 应明说没有宿主启动尝试：${text}`);
      assert.ok(text.includes('尚未向宿主发出启动请求'), `${label}: 应明说尚未向宿主发出启动请求：${text}`);
      assert.ok(text.includes('不能认定已发送、已送达或任何演员已读到转送内容'), `${label}: 不得认定发送/送达/已读：${text}`);
      assert.ok(text.includes('整批作废，不保留候选或实收'), `${label}: 应说明整批作废：${text}`);
      assert.equal(text.includes('本地替身'), false, `${label}: 生产文案不得出现“本地替身”`);
      assert.equal(text.includes('为证'), false, `${label}: 只进本地不得称“为证”：${text}`);
      assert.equal(text.includes('无法确认'), false, `${label}: 只进本地无未知项，不得出现“无法确认”：${text}`);
      assert.equal(text.includes('可能'), false, `${label}: 只进本地不得称“可能”被读到：${text}`);
      assert.equal(text.includes('未发送第二拍请求'), false, `${label}: 不得把已进入本地写成“未发送第二拍请求”`);
      assert.equal(text.includes('没有转送任何一条'), false, `${label}: 不得写成“没有转送任何一条”`);
    }
    assert.equal(message.includes('已有确认启动为证'), false, `${label}: 没有已确认启动`);
    assert.equal(message.includes('有启动尝试或已确认启动为证'), false, `${label}: 不得沿用旧错误主张`);

    await assertBookHeld(setup.f, before, label);
    await assertZeroRefillOrReroll(setup.f, setup.actors, args, label);
    await assertBookHeld(setup.f, before, `${label} 重提/rehearse 后`);
  }
});

/* -------------------------------------------------------------------------- */
/* 2. 未尝试：所有第二拍计数为 0，沿用派发前否定话术                             */
/* -------------------------------------------------------------------------- */

test('R2A-2 未尝试（一人/二人）：派发前拒绝第二拍计数全 0，沿用“未发送第二拍请求/没有转送任何一条”，不得称已进入/启动尝试', async t => {
  for (const [size, n] of SIZES_ONE_TWO) {
    const label = `${size} 未尝试`;
    const setup = await firstBeatMarkdown(t, { people: R2_PEOPLE[size] });
    const before = await captureBook(setup.f);
    const baseCounts = countsOf(setup.actors);
    assert.deepEqual(baseCounts, { starts: n, prompts: n, replies: n, handles: n });
    const args = { selected: ['entry-beat-not-a-real-ref'], deliveries: [] };
    const result = await setup.f.entry('respond', args);

    assertNoRowsFailure(result, label);
    assert.equal(result.code, 'entry_scene_invalid', `${label}: 旧安全码应保持`);
    assert.equal(result.dispatched, n, `${label}: dispatched 仍只累计第一拍已确认启动`);
    assert.deepEqual(countsOf(setup.actors), baseCounts, `${label}: 未尝试不得调用 startActivation/prompt/reply`);
    const message = result.message;
    const render = renderResult(setup.f, result);
    assertNoLocalDouble(message, `${label} message`);
    assertNoSourceLeak(result, render, label);

    for (const text of [message, render]) {
      assert.ok(text.includes('没有转送任何一条'), `${label}: 派发前拒绝应沿用“没有转送任何一条”：${text}`);
      assert.ok(text.includes('未发送第二拍请求'), `${label}: 应沿用“未发送第二拍请求”：${text}`);
      assert.ok(text.includes('本次第二拍新增 0 次'), `${label}: 应明说本次新增 0 次：${text}`);
      assert.ok(text.includes('进入本地运行端 0 次'), `${label}: 应明说本次本地进入 0 次：${text}`);
      assert.equal(text.includes('第二拍已进入本地运行端'), false, `${label}: 未尝试不得称已进入运行端：${text}`);
      assert.equal(text.includes('启动尝试'), false, `${label}: 未尝试不得称启动尝试：${text}`);
      assert.equal(text.includes('已有确认启动为证'), false, `${label}: 未尝试不得称已确认启动：${text}`);
      assert.equal(text.includes('本地替身'), false, `${label}: 生产文案不得出现“本地替身”`);
    }
    await assertBookHeld(setup.f, before, label);
    await assertZeroRefillOrReroll(setup.f, setup.actors, respondArgsFor(setup), label);
    await assertBookHeld(setup.f, before, `${label} 重提/rehearse 后`);
  }
});

/* -------------------------------------------------------------------------- */
/* 3. 启动尝试未确认：hostStartAttempts>0, started=0（unknown>0）                 */
/* -------------------------------------------------------------------------- */

test('R2A-3 启动尝试未确认（一人/二人）：有启动尝试但无已确认；不得说未发送/没有转送，不得称已确认启动或送达/知情/可用/已扣费', async t => {
  for (const [size, n] of SIZES_ONE_TWO) {
    const label = `${size} 尝试未确认`;
    const setup = await firstBeatMarkdown(t, { people: R2_PEOPLE[size] });
    const before = await captureBook(setup.f);
    const baseStarts = setup.actors.starts.length;
    const allStarted = Promise.withResolvers();
    const release = Promise.withResolvers();
    setup.actors.control.beforeActivation = async () => {
      if (setup.actors.starts.length === baseStarts + n) allStarted.resolve();
      await release.promise;
      throw new Error('synthetic_start_not_confirmed');
    };
    const args = respondArgsFor(setup);
    const pending = setup.f.entry('respond', args);
    await allStarted.promise;
    // 所有 N 个 startActivation 已被调用（start-attempted 已记），但尚未返回句柄=未确认启动。
    assert.equal(setup.actors.starts.length, baseStarts + n);
    assert.equal(setup.actors.handles.length, n, `${label}: 第二拍尚无已确认启动句柄`);
    await changeSource(setup.f, setup.people, `\n${SOURCE_CHANGE_MARK}\n`);
    release.resolve();
    const result = await pending;

    assertNoRowsFailure(result, label);
    assert.equal(result.code, 'entry_scene_stale', `${label}: 旧安全码应保持`);
    assert.equal(result.dispatched, n, `${label}: dispatched 只算已确认启动（仅第一拍 N 次）`);
    assert.deepEqual(countsOf(setup.actors), {
      starts: 2 * n, prompts: 2 * n, replies: n, handles: n,
    }, `${label}: 第二次 N 次 startActivation 已发起但无回复/句柄（尝试未确认）`);

    const message = result.message;
    const render = renderResult(setup.f, result);
    assertNoLocalDouble(message, `${label} message`);
    assertNoLocalDouble(render, `${label} render`);
    assertNoDeliveredClaim(message, `${label} message`);
    assertNoSourceLeak(result, render, label);

    for (const text of [message, render]) {
      assert.ok(text.includes(`第二拍已进入本地运行端 ${n} 次`), `${label}: 应明说本地进入 N 次：${text}`);
      assert.ok(text.includes(`记录到的宿主启动尝试 ${n} 次、已确认启动 0 次，另有 ${n} 次无法确认`),
        `${label}: 应明说启动尝试 N 次、已确认 0 次、另有 N 次无法确认：${text}`);
      assert.ok(text.includes('尚无已确认启动'), `${label}: 应明说尚未有已确认启动：${text}`);
      assert.ok(text.includes('不能把无法确认反推为未尝试或 0 次'), `${label}: 不得反推 0/未尝试：${text}`);
      assert.ok(text.includes('不能断言未发送'), `${label}: 不得断言未发送：${text}`);
      assert.ok(text.includes('不得写成必然送达、角色知情、结果可用或已扣费'), `${label}: 不得称送达/知情/可用/扣费：${text}`);
      assert.equal(text.includes('已有确认启动为证'), false, `${label}: 未确认时不得称已有确认启动为证：${text}`);
      assert.equal(text.includes('没有转送任何一条'), false, `${label}: 有启动尝试不得说“没有转送任何一条”：${text}`);
      assert.equal(text.includes('未发送第二拍请求'), false, `${label}: 有启动尝试不得说“未发送第二拍请求”：${text}`);
      assert.equal(text.includes('本地替身'), false, `${label}: 生产文案不得出现“本地替身”`);
    }
    assert.equal(message.includes('为证'), false, `${label}: 未确认启动不得出现“为证”`);

    await assertBookHeld(setup.f, before, label);
    await assertZeroRefillOrReroll(setup.f, setup.actors, args, label);
    await assertBookHeld(setup.f, before, `${label} 重提/rehearse 后`);
  }
});

/* -------------------------------------------------------------------------- */
/* 4. 已确认启动：started>0；不得反说没发，也不得称送达/知情/可用/已扣费          */
/* -------------------------------------------------------------------------- */

test('R2A-4 已确认启动（一人/二人）：已有确认启动为证、不得反说没发；不得称必然送达/知情/可用/已扣费', async t => {
  for (const [size, n] of SIZES_ONE_TWO) {
    const label = `${size} 已确认启动`;
    const setup = await firstBeatMarkdown(t, { people: R2_PEOPLE[size] });
    const before = await captureBook(setup.f);
    const baseHandles = setup.actors.handles.length;
    const allHandles = Promise.withResolvers();
    const release = Promise.withResolvers();
    setup.actors.control.resultGate = async () => { await release.promise; };
    setup.actors.control.onHandle = () => {
      if (setup.actors.handles.length === baseHandles + n) allHandles.resolve();
    };
    const args = respondArgsFor(setup);
    const pending = setup.f.entry('respond', args);
    await allHandles.promise;
    await tick(); // 让 activationPromise.then 的 started 事件落定（已确认启动 N 次）
    await changeSource(setup.f, setup.people, `\n${SOURCE_CHANGE_MARK}\n`);
    release.resolve();
    const result = await pending;

    assertNoRowsFailure(result, label);
    assert.equal(result.code, 'entry_scene_stale', `${label}: 旧安全码应保持`);
    assert.equal(result.dispatched, 2 * n, `${label}: dispatched 应为第一拍 N + 第二拍 N 次已确认启动`);
    assert.deepEqual(countsOf(setup.actors), {
      starts: 2 * n, prompts: 2 * n, replies: 2 * n, handles: 2 * n,
    }, `${label}: 第二拍 N 次已发起、已起句柄、已回包`);

    const message = result.message;
    const render = renderResult(setup.f, result);
    assertNoLocalDouble(message, `${label} message`);
    assertNoLocalDouble(render, `${label} render`);
    assertNoDeliveredClaim(message, `${label} message`);
    assertNoSourceLeak(result, render, label);

    for (const text of [message, render]) {
      assert.ok(text.includes(`第二拍已进入本地运行端 ${n} 次`), `${label}: 应明说本地进入 N 次：${text}`);
      assert.ok(text.includes(`记录到的宿主启动尝试 ${n} 次、已确认启动 ${n} 次`),
        `${label}: 应明说启动尝试 N 次、已确认 N 次：${text}`);
      assert.ok(text.includes('已有确认启动为证'), `${label}: 已确认启动应说“已有确认启动为证”：${text}`);
      assert.ok(text.includes('转送内容可能已被演员运行端读到'), `${label}: 已确认启动才可称可能被演员运行端读到：${text}`);
      assert.ok(text.includes('但不得把已启动写成必然送达、角色知情、结果可用或已扣费'),
        `${label}: 不得把已启动写成送达/知情/可用/扣费：${text}`);
      assert.equal(text.includes('尚无已确认启动'), false, `${label}: 不得反说尚无已确认启动：${text}`);
      assert.equal(text.includes('没有转送任何一条'), false, `${label}: 已启动不得反说“没有转送任何一条”：${text}`);
      assert.equal(text.includes('未发送第二拍请求'), false, `${label}: 已启动不得反说“未发送第二拍请求”：${text}`);
      assert.equal(text.includes('本地替身'), false, `${label}: 生产文案不得出现“本地替身”`);
    }

    await assertBookHeld(setup.f, before, label);
    await assertZeroRefillOrReroll(setup.f, setup.actors, args, label);
    await assertBookHeld(setup.f, before, `${label} 重提/rehearse 后`);
  }
});

/* -------------------------------------------------------------------------- */
/* 5. 存在未知项：attempts=0, started=0, unknown>0，不反推 0 / 未发送            */
/* -------------------------------------------------------------------------- */

test('R2A-5 存在未知项（一人/二人，短 actorTimeout）：有未知不得反推 0 或未发送；不得称已确认启动/为证', async t => {
  for (const [size, n] of SIZES_ONE_TWO) {
    const label = `${size} 存在未知`;
    const setup = await firstBeatMarkdown(t, {
      people: R2_PEOPLE[size],
      actorStage: { timeoutMs: 1000 },
    });
    const before = await captureBook(setup.f);
    const gate = gateRuntimeRunPreflight(setup.f, n);
    const args = respondArgsFor(setup);
    const pending = setup.f.entry('respond', args);
    await gate.entered;
    assert.equal(setup.actors.starts.length, n, `${label}: gate 时无第二拍 startActivation`);
    await changeSource(setup.f, setup.people, `\n${SOURCE_CHANGE_MARK}\n`);
    // 不释放 gate：run() 内 preflight 被 guard 超时 → row timeout；unknown 保留，不反推 0。
    const result = await pending;

    assertNoRowsFailure(result, label);
    assert.equal(result.code, 'entry_scene_stale', `${label}: 旧安全码应保持`);
    assert.equal(result.dispatched, n, `${label}: dispatched 只算第一拍已确认启动`);
    assert.deepEqual(countsOf(setup.actors), { starts: n, prompts: n, replies: n, handles: n },
      `${label}: 第二拍未 startActivation/prompt/reply；只有本地进入 N 次与 N 个未知槽`);
    assert.equal(gate.count(), n, `${label}: 本地运行端进入 N 次`);

    const message = result.message;
    const render = renderResult(setup.f, result);
    assertNoLocalDouble(message, `${label} message`);
    assertNoLocalDouble(render, `${label} render`);
    assertNoDeliveredClaim(message, `${label} message`);
    assertNoSourceLeak(result, render, label);

    for (const text of [message, render]) {
      assert.ok(text.includes(`第二拍已进入本地运行端 ${n} 次`), `${label}: 应明说本地进入 N 次：${text}`);
      assert.ok(text.includes(`已确认启动 0 次，另有 ${n} 次无法确认`),
        `${label}: 应明说已确认 0 次、另有 N 次无法确认：${text}`);
      assert.ok(text.includes('尚无已确认启动'), `${label}: 应明说尚无已确认启动：${text}`);
      assert.ok(text.includes('不能把无法确认反推为未尝试或 0 次'), `${label}: 有未知不得反推 0/未尝试：${text}`);
      assert.ok(text.includes('不能断言未发送'), `${label}: 有未知不得断言未发送：${text}`);
      assert.ok(text.includes('不得写成必然送达、角色知情、结果可用或已扣费'),
        `${label}: 不得称送达/知情/可用/扣费：${text}`);
      assert.equal(text.includes('记录到的宿主启动尝试'), false, `${label}: attempts=0 时不得伪造启动尝试计数：${text}`);
      assert.equal(text.includes('为证'), false, `${label}: 未确认时不得称“为证”：${text}`);
      assert.equal(text.includes('未发送第二拍请求'), false, `${label}: 有未知不得说“未发送第二拍请求”：${text}`);
      assert.equal(text.includes('没有转送任何一条'), false, `${label}: 有未知不得说“没有转送任何一条”：${text}`);
      assert.equal(text.includes('本地替身'), false, `${label}: 生产文案不得出现“本地替身”`);
    }
    assert.ok(!/本次第二拍新增：进入本地运行端 \d+ 次；宿主演员启动 0 次（未发送）/.test(message),
      `${label}: 有未知不得反推本次为 0 次已启动/未发送：${message}`);

    // 清理挂起的 gate；canStart 应看到已中止（guard timeout）而不启动演员。
    gate.release.resolve();
    await tick();
    assert.deepEqual(countsOf(setup.actors), { starts: n, prompts: n, replies: n, handles: n },
      `${label}: 释放 gate 后也不得补发/启动演员`);

    await assertBookHeld(setup.f, before, label);
    await assertZeroRefillOrReroll(setup.f, setup.actors, args, label);
    await assertBookHeld(setup.f, before, `${label} 重提/rehearse 后`);
  }
});
