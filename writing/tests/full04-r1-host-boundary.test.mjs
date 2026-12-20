// 全线 04 · R1 宿主边界反例（A 线，task-10）。
//
// 独立于 B/C 的实现与测试：只用真实公开 apply + 公开 output.render + 现有离线替身。
// 目标不是“同一对象直接 render 看起来对”，而是真实宿主能无损拿到、能深冻结、能重放一致的
// 普通 JSON 业务结果：
//   1) 递归无损 JSON 校验（Reflect.ownKeys 全字符串、全可枚举数据属性、数组仅索引+length、
//      普通原型、无 Symbol/访问器/toJSON/循环/共享引用；JSON 往返 deepStrictEqual）；
//   2) 同一对象 render 成功不算过：JSON 快照 + 深冻结的分离副本必须与原件 render 逐字一致，
//      且四类 B 失败（缺句/多处/无权无来源/真实过期）的原因精确、无泄漏、旧安全码不变；
//   3) 并发同 callId 失败两份都要普通三键且一致；换参 conflict 不覆盖已存的 previous.refusal；
//   4) 无副作用、无错误推进：书位/正文/版本/持久记录/演员调用数不变。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  CHAPTER, ENTRY, FIRST, MD_PATH, MD_TEXT_CHANGED, PROGRESS, TEXTS,
  assertCause04, assertLosslessHost04, assertNoLeak04, chooseDraft, detachedFrozen04,
  entryMarkdownTwoBeat, entryTwoBeat, lastTraceContent04, oldScene, oldTwoBeat,
  renderPublic04, stateOf,
} from './support/full04-r1-host-boundary-fixture.mjs';

const THREE_KEYS = ['code', 'message', 'ok'];

/** 四类 B 失败 + 两种真实过期路径（书位漂移 / 资料变化）。 */
const SCENARIOS = [
  { key: 'missing', label: '缺句', expectedCode: 'trial_progress_stale', cause: 'missing' },
  { key: 'multiple', label: '同句多处', expectedCode: 'trial_progress_conflict', cause: 'multiple' },
  { key: 'unauthorized', label: '无权/无来源', expectedCode: 'trial_progress_stale', cause: 'unauthorized' },
  { key: 'stale-book', label: '真实过期（书位漂移）', expectedCode: 'trial_progress_stale', cause: 'stale' },
  { key: 'material-change-old', label: '资料变化（旧绑定）', expectedCode: 'trial_progress_stale', cause: 'stale' },
  { key: 'source-change-md', label: '来源资料变化（入场）', expectedCode: 'trial_progress_stale', cause: 'stale' },
];

/** 每个场景都在真实公开入口上走两拍，再提交带 retain 的 freeze 得到失败结果。 */
async function buildScenario(t, key) {
  if (key === 'missing') {
    const s = await entryTwoBeat(t);
    const before = await stateOf(s.f);
    const cardsBefore = s.f.fx.chapterCards().length;
    const result = await s.f.chapter('freeze', { chapterTitle: 'R1缺句', text: TEXTS.B2, retain: [s.rA, s.rB] });
    return { ...s, result, before, cardsBefore };
  }
  if (key === 'multiple') {
    const s = await entryTwoBeat(t);
    const before = await stateOf(s.f);
    const cardsBefore = s.f.fx.chapterCards().length;
    const result = await s.f.chapter('freeze', { chapterTitle: 'R1多处', text: TEXTS.B3, retain: [s.rA, s.rB] });
    return { ...s, result, before, cardsBefore };
  }
  if (key === 'unauthorized') {
    // 只选了 rA（respond 只带 rA、不转送），却 retain [rA, rB]：rB 未选，不能保留。
    const s = await entryTwoBeat(t, { selected: r => [r], deliveries: () => [] });
    assert.deepEqual(s.second.retainable, [s.rA], '未选的 rB 不在本场 retainable');
    const before = await stateOf(s.f);
    const cardsBefore = s.f.fx.chapterCards().length;
    const result = await s.f.chapter('freeze', { chapterTitle: 'R1无权', text: TEXTS.B1, retain: [s.rA, s.rB] });
    return { ...s, result, before, cardsBefore };
  }
  if (key === 'stale-book') {
    const s = await entryTwoBeat(t);
    // 同文只换书位（order 1→2，正文/修订一字未改），旧 refs 必须真实过期。
    const same = await s.f.chapter('freeze', { chapterTitle: 'R1同文换位', text: FIRST });
    assert.equal(same.ok, true, JSON.stringify(same));
    const chosen = await chooseDraft(s.f, same, 'R1同文换位');
    assert.equal(chosen.order, 2);
    const started = await s.f.chapter('start');
    assert.equal(started.order, 2);
    assert.equal(started.text, FIRST, '只改书位，已选正文不变');
    const before = await stateOf(s.f);
    const cardsBefore = s.f.fx.chapterCards().length;
    const result = await s.f.chapter('freeze', { chapterTitle: 'R1真实过期', text: TEXTS.B1, retain: [s.rA, s.rB] });
    return { ...s, result, before, cardsBefore };
  }
  if (key === 'material-change-old') {
    const s = await oldTwoBeat(t);
    const before = await stateOf(s.f);
    const cardsBefore = s.f.fx.chapterCards().length;
    const changed = oldScene();
    changed.author.locked = ['镇上改成了两家裁布铺'];
    await writeFile(join(s.f.root, '试读场景.json'), JSON.stringify(changed));
    const result = await s.f.chapter('freeze', { chapterTitle: 'R1资料变化', text: TEXTS.B1, retain: [s.rA, s.rB] });
    return { ...s, result, before, cardsBefore };
  }
  if (key === 'source-change-md') {
    const s = await entryMarkdownTwoBeat(t);
    const before = await stateOf(s.f);
    const cardsBefore = s.f.fx.chapterCards().length;
    await writeFile(join(s.f.root, MD_PATH), MD_TEXT_CHANGED, 'utf8');
    const result = await s.f.chapter('freeze', { chapterTitle: 'R1来源变化', text: TEXTS.B1, retain: [s.rA, s.rB] });
    return { ...s, result, before, cardsBefore };
  }
  throw new Error(`未知场景：${String(key)}`);
}

function assertThreeKeyFailure(result, expectedCode, label) {
  assert.equal(result?.ok, false, `${label}: 应是失败结果：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), THREE_KEYS, `${label}: 失败只应有 ok/code/message`);
  assert.equal(result.code, expectedCode, `${label}: 旧安全码应保持`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0, `${label}: 失败说明不能为空`);
}

function assertBookKept(setup, after, label) {
  assert.equal(after.text, setup.before.text, `${label}: 已选正文不应变化`);
  assert.equal(after.revision, setup.before.revision, `${label}: 已选版本不应变化`);
  assert.equal(after.records, setup.before.records, `${label}: 持久书位记录不应变化`);
  assert.equal(setup.actors.calls.length, 4, `${label}: 不得重派/重抽演员`);
  assert.equal(setup.f.fx.chapterCards().length, setup.cardsBefore, `${label}: 不得产生新展示卡/错误推进`);
}

async function currentBook(setup) {
  const resumed = await setup.f.progress('resume');
  assert.equal(resumed.ok, true, `resume 应成功：${JSON.stringify(resumed)}`);
  return {
    text: resumed.text,
    revision: resumed.revision,
    records: JSON.stringify([...setup.f.fx.backend.rowsOf(PROGRESS).values()]),
  };
}

/* -------------------------------------------------------------------------- */
/* 1. 严格递归无损 JSON（真实宿主拿到的必须是普通可枚举字符串键数据）           */
/* -------------------------------------------------------------------------- */

test('R1-HB-1 严格无损：缺句/多处/无权/真实过期都是普通可枚举字符串键三键，无 Symbol，JSON 往返 deepStrictEqual', async t => {
  for (const scenario of SCENARIOS) {
    const setup = await buildScenario(t, scenario.key);
    assertThreeKeyFailure(setup.result, scenario.expectedCode, scenario.label);
    // 递归 Reflect.ownKeys/可枚举数据属性/普通原型/无访问器/无 toJSON/无循环共享/数组仅索引+length。
    assertLosslessHost04(setup.result, scenario.label);
    assert.deepEqual(Reflect.ownKeys(setup.result).sort(), THREE_KEYS, `${scenario.label}: 自有键只能是三个普通字符串`);
    assert.equal(JSON.stringify(setup.result).includes('continuityCarryRenderHint'), false,
      `${scenario.label}: 原因不得靠 Symbol 名称/隐藏字段承载`);
  }
});

/* -------------------------------------------------------------------------- */
/* 2. 同一对象 render 成功 ≠ 宿主通过：JSON 快照深冻结副本必须逐字一致          */
/* -------------------------------------------------------------------------- */

test('R1-HB-2 同对象 render 成功不算过：JSON 快照深冻结分离副本 render 必须与原件逐字一致且分因精确', async t => {
  for (const scenario of SCENARIOS) {
    const setup = await buildScenario(t, scenario.key);
    const freezeArgs = { action: 'freeze' };

    // 同一对象直接 render（首交能“成功”，但真实宿主拿到的是 JSON，不是这个对象）。
    const originalRender = renderPublic04(setup.f, CHAPTER, freezeArgs, setup.result);
    assertCause04(originalRender, scenario.cause, `${scenario.label} 原件 render`);
    assert.ok(originalRender.includes(setup.result.code), `${scenario.label}: render 应带旧安全码`);
    assertNoLeak04(originalRender, `${scenario.label} 原件 render`);

    // 真实宿主边界：JSON 快照（丢掉一切非 JSON 细节）→ 深冻结 → 再调用公开 output.render。
    const detached = detachedFrozen04(setup.result);
    assert.equal(Object.isFrozen(detached), true, `${scenario.label}: 分离副本应已深冻结`);
    const detachedRender = renderPublic04(setup.f, CHAPTER, freezeArgs, detached);
    assert.equal(detachedRender, originalRender,
      `${scenario.label}: 同一对象 render 成功不能算宿主通过；JSON 快照/深冻结副本必须与原件逐字一致`);
    assertCause04(detachedRender, scenario.cause, `${scenario.label} 分离副本 render`);
    assertNoLeak04(detachedRender, `${scenario.label} 分离副本 render`);

    // a1a 替身实际记录到 host trace 的 content 也必须是同一份分离副本语义。
    const hostContent = lastTraceContent04(setup.f, CHAPTER, 'freeze');
    assert.equal(hostContent, detachedRender, `${scenario.label}: host trace content 应与分离副本 render 一致`);
    assert.equal(hostContent, originalRender, `${scenario.label}: host trace content 应与原件 render 一致`);

    // 渲染（含读取）不得改写原结果；JSON 快照仍应无损。
    assertLosslessHost04(setup.result, `${scenario.label} render 后`);
    assert.deepStrictEqual(detached, JSON.parse(JSON.stringify(setup.result)), `${scenario.label}: 深冻结副本应等于 JSON 快照`);
  }
});

/* -------------------------------------------------------------------------- */
/* 3. 失败边界保持：三键/旧安全码/无泄漏/无副作用/无错误推进                     */
/* -------------------------------------------------------------------------- */

test('R1-HB-3 失败边界保持：三键旧安全码、无泄漏、无副作用、无错误推进（六场景）', async t => {
  for (const scenario of SCENARIOS) {
    const setup = await buildScenario(t, scenario.key);
    assertThreeKeyFailure(setup.result, scenario.expectedCode, scenario.label);
    assertNoLeak04(setup.result.message, `${scenario.label} raw message`);
    assertNoLeak04(JSON.stringify(setup.result), `${scenario.label} raw 回包`);
    assertNoLeak04(renderPublic04(setup.f, CHAPTER, { action: 'freeze' }, setup.result), `${scenario.label} render`);

    const after = await currentBook(setup);
    assertBookKept(setup, after, `${scenario.label} 被拒后`);
    assert.equal(setup.f.fx.backend.rowsOf(PROGRESS).size, 1, `${scenario.label}: 仍只有一条试读进度记录`);
  }
});

/* -------------------------------------------------------------------------- */
/* 4. 并发同 callId 失败：inFlight 两份都普通三键且一致                          */
/* -------------------------------------------------------------------------- */

function rawExec(f, callId) {
  return {
    agent: f.agent,
    signal: new AbortController().signal,
    callId,
    log: { turn: 1, step: 1 },
  };
}

test('R1-HB-4 并发同 callId 失败：inFlight 两份都是普通三键且一致，重放一致，不重派/不推进', async t => {
  const setup = await entryTwoBeat(t);
  const before = await stateOf(setup.f);
  const definition = setup.f.fx.host.registered.get(CHAPTER);
  assert.ok(definition !== undefined);
  const args = { action: 'freeze', chapterTitle: 'R1并发缺句', text: TEXTS.B2, retain: [setup.rA, setup.rB] };
  const exec = () => rawExec(setup.f, 'r1-hb-inflight-fail');

  // 两个同 callId、同参调用同时起跑：一个领跑，一个在 inFlight 等同一结果。
  const [one, two] = await Promise.all([
    definition.execute(structuredClone(args), exec()),
    definition.execute(structuredClone(args), exec()),
  ]);
  for (const [label, value] of [['inFlight-1', one], ['inFlight-2', two]]) {
    assertThreeKeyFailure(value, 'trial_progress_stale', label);
    assertLosslessHost04(value, label);
    assert.deepEqual(Reflect.ownKeys(value).sort(), THREE_KEYS, `${label}: 只能是普通三键`);
    assertCause04(renderPublic04(setup.f, CHAPTER, { action: 'freeze' }, value), 'missing', `${label} render`);
    const detached = detachedFrozen04(value);
    assert.equal(renderPublic04(setup.f, CHAPTER, { action: 'freeze' }, detached),
      renderPublic04(setup.f, CHAPTER, { action: 'freeze' }, value), `${label}: 分离副本 render 应一致`);
  }
  assert.deepEqual(one, two, 'inFlight 的两个等待者必须拿到同一份普通三键失败');
  assert.equal(one.message, two.message);

  // 完成后同 callId 同参重放走 previous.refusal，同样无损且一致，不再派发。
  const replay = await definition.execute(structuredClone(args), exec());
  assert.deepEqual(replay, one, 'previous.refusal 重放应与原失败一致');
  assertLosslessHost04(replay, 'previous.refusal 重放');
  assertCause04(renderPublic04(setup.f, CHAPTER, { action: 'freeze' }, replay), 'missing', 'previous.refusal 渲染');

  const after = await currentBook({ ...setup, before });
  assert.equal(after.text, before.text);
  assert.equal(after.revision, before.revision);
  assert.equal(after.records, before.records, '并发/重放失败不得推进书位或改持久记录');
  assert.equal(setup.actors.calls.length, 4, '并发/重放失败不得重派演员');
  assert.equal(setup.f.fx.chapterCards().length, 0, '不得产生展示卡');
});

/* -------------------------------------------------------------------------- */
/* 5. 交错/换参/重放 previous.refusal                                           */
/* -------------------------------------------------------------------------- */

test('R1-HB-5 交错边界：同 callId 换参 conflict 不覆盖已存 refusal；在途换参、重放仍普通三键无损', async t => {
  const setup = await entryTwoBeat(t);
  const before = await stateOf(setup.f);
  const definition = setup.f.fx.host.registered.get(CHAPTER);
  const args = { action: 'freeze', chapterTitle: 'R1交错缺句', text: TEXTS.B2, retain: [setup.rA, setup.rB] };
  const changed = { ...args, chapterTitle: 'R1交错换参标题' };
  const exec = callId => () => rawExec(setup.f, callId);

  // 先留下一个真实失败，previous.refusal 里保存的应是它。
  const first = await definition.execute(structuredClone(args), exec('r1-hb-sequence')());
  assertThreeKeyFailure(first, 'trial_progress_stale', '交错初始失败');
  assertLosslessHost04(first, '交错初始失败');
  const replay = await definition.execute(structuredClone(args), exec('r1-hb-sequence')());
  assert.deepEqual(replay, first, '同 callId 同参重放 previous.refusal');

  // 同 callId 上「重放原参 + 换参」并发交错：原参拿旧失败，换参拿 conflict；不能把旧 refusal 覆盖。
  const [replayAgain, conflict] = await Promise.all([
    definition.execute(structuredClone(args), exec('r1-hb-sequence')()),
    definition.execute(structuredClone(changed), exec('r1-hb-sequence')()),
  ]);
  assert.deepEqual(replayAgain, first, '交错重放应仍拿到原失败');
  assertThreeKeyFailure(conflict, 'trial_progress_conflict', '同 ID 换参 conflict');
  assertLosslessHost04(conflict, '同 ID 换参 conflict');
  assert.deepEqual(Object.keys(conflict).sort(), THREE_KEYS);
  const replayAfterConflict = await definition.execute(structuredClone(args), exec('r1-hb-sequence')());
  assert.deepEqual(replayAfterConflict, first, '换参 conflict 不得覆盖已存 refusal');
  const conflictAgain = await definition.execute(structuredClone(changed), exec('r1-hb-sequence')());
  assertThreeKeyFailure(conflictAgain, 'trial_progress_conflict', '换参 conflict 再次');
  assertLosslessHost04(conflictAgain, '换参 conflict 再次');

  // 全新 callId：领跑失败尚在 inFlight 时，换参调用应拿普通 conflict；领跑结果无损且后续重放一致。
  const [leader, follower] = await Promise.all([
    definition.execute(structuredClone(args), exec('r1-hb-inflight-swap')()),
    definition.execute(structuredClone(changed), exec('r1-hb-inflight-swap')()),
  ]);
  assertThreeKeyFailure(leader, 'trial_progress_stale', '在途领跑失败');
  assertLosslessHost04(leader, '在途领跑失败');
  assertThreeKeyFailure(follower, 'trial_progress_conflict', '在途换参 follower');
  assertLosslessHost04(follower, '在途换参 follower');
  assert.deepEqual(leader, first, '同一缺句场景的在途失败应与顺序失败同形');
  const leaderReplay = await definition.execute(structuredClone(args), exec('r1-hb-inflight-swap')());
  assert.deepEqual(leaderReplay, leader, '在途失败完成后 previous.refusal 重放应一致');
  const leaderSwapAgain = await definition.execute(structuredClone(changed), exec('r1-hb-inflight-swap')());
  assertThreeKeyFailure(leaderSwapAgain, 'trial_progress_conflict', '在途后换参');

  const after = await currentBook({ ...setup, before });
  assert.equal(after.text, before.text);
  assert.equal(after.revision, before.revision);
  assert.equal(after.records, before.records, '交错/冲突/重放均不得错误推进或改持久记录');
  assert.equal(setup.actors.calls.length, 4, '交错/冲突/重放不得重派演员');
  assert.equal(setup.f.fx.chapterCards().length, 0);
});

/* -------------------------------------------------------------------------- */
/* 6. 正向对照：成功回包（含 rows 数组）的无损与深冻结 render 一致               */
/* -------------------------------------------------------------------------- */

test('R1-HB-6 正向对照：成功回包（含 rows 数组）递归无损；JSON 快照深冻结 render 与原件一致', async t => {
  const setup = await entryTwoBeat(t);
  for (const [label, args, value] of [
    ['rehearse 第一拍', { action: 'rehearse' }, setup.first],
    ['respond 第二拍', { action: 'respond' }, setup.second],
  ]) {
    const parsed = assertLosslessHost04(value, label);
    assert.deepStrictEqual(parsed, value);
    const original = renderPublic04(setup.f, ENTRY, args, value);
    assert.ok(original.length > 0, `${label}: render 不应为空`);
    const detached = detachedFrozen04(value);
    assert.equal(Object.isFrozen(detached), true);
    assert.equal(renderPublic04(setup.f, ENTRY, args, detached), original, `${label}: 分离副本 render 应一致`);
  }
});
