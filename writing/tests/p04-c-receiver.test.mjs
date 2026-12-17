/**
 * 并行 04 · C 线（收件人）：看见与收到一条请求不是同一个判断。
 *
 * 只验证 `traceReceiver` 与 045 当前真实材料：两场实际运行端请求里某位人物收到什么。
 * 合成编号、临时目录、确定性运行时替身与真实工具入口；不调用模型、不写正式状态、
 * 不读真实作品/账号/路径。C 只统计“实际发给本人的材料”，不签 `verified`：
 * 候选、045 回执、本人 did、本人答复都不是别人实收。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { packetOf } from './support/fake-actor-runtime.mjs';
import {
  bindTrial, callerFor, createActorHost, createProject, createVersion, installSpeech,
} from './support/bound-beat-fixture.mjs';
import { traceReceiver } from './support/p04-c.mjs';

// ---- 本测试自用的合成编号（不来自任务附件、样例或真实作品） ----
const DOER = 'A01';
const RECEIVER = 'R03';
const OTHER = 'R04';
const BYSTANDR = 'B02';
const ROOM = 'ROOM';
const TALK = 'Q11';
const ACTION = 'M62';
const DRAFT_TEXT = '同稿合成正文：柜边一行。\n';
const ZERO = { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 0 };
const SNAPSHOT_KEYS = ['did', 'heard', 'priorHeard', 'priorSaid', 'saw'];
const MATERIAL_MARKER = '仅使用下面的本角色材料：\n';

/** 用真实 buildActorPacket + actorPrompt 造一份“像运行端实际请求”的调用。 */
function callFor(input) {
  const { packet } = buildActorPacket(input);
  return { actor: packet.actor, prompt: actorPrompt(packet) };
}

function packetFor(input) {
  return buildActorPacket(input).packet;
}

function packetCall(packet) {
  return { actor: packet.actor, prompt: actorPrompt(packet) };
}

/** 仅用于坏包/错配：把一段 JSON 放进真实 packetOf 的标记后。 */
function rawCall(actor, packet) {
  return { actor, prompt: `${MATERIAL_MARKER}${JSON.stringify(packet)}` };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function assertPlainJson(value, label) {
  assert.equal(Object.getPrototypeOf(value), Object.prototype, `${label}: 只返回普通对象`);
  assert.deepEqual(JSON.parse(JSON.stringify(value)), value, `${label}: 普通 JSON 往返一致`);
}

function assertSnapshot(snapshot, expected, label) {
  assert.deepEqual(snapshot, expected, label);
  assert.equal(snapshot !== null && typeof snapshot === 'object' && !Array.isArray(snapshot), true, `${label}: 必须是普通对象`);
  assert.deepEqual(Object.keys(snapshot).sort(), SNAPSHOT_KEYS, `${label}: 只输出固定五项编号`);
  for (const [key, value] of Object.entries(snapshot)) {
    assert.equal(Number.isSafeInteger(value) && value >= 0, true, `${label}: ${key} 必须是非负整数`);
  }
  assert.equal(JSON.stringify(snapshot).includes('verified'), false, `${label}: C 不签 verified`);
}

function assertNoKey(text, keys, label) {
  const serialized = typeof text === 'string' ? text : JSON.stringify(text);
  for (const key of keys) {
    assert.equal(serialized.includes(key), false, `${label}: 不得出现 ${key}`);
  }
}

/** 绑定首拍场景里实际保留在旧版的说听项：只说听了 Q11，没有同刻动作 M62。 */
function retainedEntries() {
  return [{
    relation: 'keep',
    utterances: [{
      speaker: DOER,
      text: TALK,
      heard: [{ holder: RECEIVER, fragment: TALK, channel: 'heard', recognizedFrom: DOER }],
      heardState: 'complete',
    }],
  }];
}

/* ------------------------------------------------------------------ */
/* C-01 有请求且零感知                                                */
/* ------------------------------------------------------------------ */

test('C-01 有请求且零感知：有效空包五桶全零而非 null；无请求一侧为 null；只出普通 JSON', async t => {
  const fixture = await createProject(t, { title: '并行04-C-零感知' });
  const actorHost = createActorHost(t, fixture.root, {
    responses: { [DOER]: { outcome: 'silent' }, [RECEIVER]: { outcome: 'silent' } },
  });
  const { call } = callerFor(actorHost.host, fixture.root, { sessionId: 'p04-c-zero' });
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const opened = await call('writing_actor_stage', {
    action: 'open',
    continuationId: begun.continuationId,
    scene: { location: ROOM, participants: [{ holder: DOER, feedback: 'now' }, { holder: RECEIVER, feedback: 'now' }] },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.wake, [DOER, RECEIVER]);
  const dispatched = await call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(dispatched.rows.map(row => [row.actor, row.status]), [[DOER, 'silent'], [RECEIVER, 'silent']]);
  assert.equal(actorHost.runtime.calls.length, 2, '真实演员工具对两人各发一次实际请求');

  for (const request of actorHost.runtime.calls) {
    const packet = packetOf(request);
    assert.equal(packet.actor, request.actor);
    assert.deepEqual(packet.perceived, [], '本场没有给任何人的当前感知');
    assert.equal(Object.hasOwn(packet, 'ownOutward'), false, '首拍没有本人外显');
    assert.equal(Object.hasOwn(packet, 'priorScene'), false, '普通场没有 priorScene');
  }

  const calls = actorHost.runtime.calls;
  const result = traceReceiver({ first: calls, later: [], holder: RECEIVER });
  assertPlainJson(result, 'C-01 结果');
  assert.deepEqual(Object.keys(result).sort(), ['first', 'later']);
  assertSnapshot(result.first, ZERO, 'RECEIVER 有请求且零感知 → 全零，不是 null');
  assert.equal(result.later, null, '后场无请求 → null，不是全零');
  assertSnapshot(traceReceiver({ first: calls, later: [], holder: DOER }).first, ZERO, 'DOER 有请求且零感知');
  assert.deepEqual(traceReceiver({ first: calls, later: [], holder: OTHER }), { first: null, later: null },
    '没有请求的人 → 两侧 null');
  assert.deepEqual(traceReceiver({ first: [], later: [], holder: RECEIVER }), { first: null, later: null },
    '两侧都无请求 → 两侧 null');
  assertNoKey(result, [ROOM, 'silent', 'Q11', 'M62', '.writing', 'prompt', 'verified'], 'C-01 结果');
});

/* ------------------------------------------------------------------ */
/* C-02 未唤醒、错人、重复、坏包                                      */
/* ------------------------------------------------------------------ */

test('C-02 未唤醒、错人、重复、坏包：该侧 null，不用别人的包或全零顶替', async t => {
  // 真实演员工具：RECEIVER 在场但 feedback=later，本拍不被唤醒，没有实际调用。
  const fixture = await createProject(t, { title: '并行04-C-未唤醒' });
  const actorHost = createActorHost(t, fixture.root, { responses: { [DOER]: { outcome: 'silent' } } });
  const { call } = callerFor(actorHost.host, fixture.root, { sessionId: 'p04-c-not-woken' });
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const opened = await call('writing_actor_stage', {
    action: 'open',
    continuationId: begun.continuationId,
    scene: { location: ROOM, participants: [{ holder: DOER, feedback: 'now' }, { holder: RECEIVER, feedback: 'later' }] },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.wake, [DOER], '只唤醒 now');
  const dispatched = await call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(dispatched.rows.map(row => row.actor), [DOER]);
  assert.deepEqual(dispatched.inactive, [{ actor: RECEIVER, feedback: 'later' }]);
  assert.equal(actorHost.runtime.calls.length, 1, '未唤醒的 RECEIVER 没有实际请求');
  const notWoken = traceReceiver({ first: actorHost.runtime.calls, later: [], holder: RECEIVER });
  assert.equal(notWoken.first, null, '未唤醒：该侧没有实际调用 → null（不是全零）');
  assert.equal(notWoken.later, null);
  assertSnapshot(traceReceiver({ first: actorHost.runtime.calls, later: [], holder: DOER }).first, ZERO,
    '被唤醒的 DOER 仍是有效空桶');

  // 真实包构造的基准调用（有请求、有感知）。
  const validReceiver = callFor({
    actor: RECEIVER, location: ROOM, present: [DOER],
    perceptions: [{ holder: RECEIVER, channel: 'heard', fragment: TALK, basis: 'R03 听见 A01', recognizedFrom: DOER }],
  });
  const validOther = callFor({
    actor: OTHER, location: ROOM, present: [DOER],
    perceptions: [{ holder: OTHER, channel: 'heard', fragment: TALK, basis: 'R04 听见 A01', recognizedFrom: DOER }],
  });
  const expectOneHeard = { saw: 0, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 };

  // 别人的有效请求不占本人唯一匹配，也不替本人签收。
  assert.equal(traceReceiver({ first: [validOther], later: [], holder: RECEIVER }).first, null,
    '只有别人的请求 → 本人 null，不是全零');
  const withOther = traceReceiver({ first: [validOther, validReceiver], later: [], holder: RECEIVER });
  assertSnapshot(withOther.first, expectOneHeard, '别人请求不干扰本人唯一一份');

  // 错人：实际调用 actor===holder，但 packetOf(call).actor 是别人。
  const wrongPerson = { actor: RECEIVER, prompt: actorPrompt(packetFor({ actor: OTHER, location: ROOM, present: [DOER] })) };
  assert.equal(traceReceiver({ first: [wrongPerson], later: [], holder: RECEIVER }).first, null,
    '实际调用是 holder 但材料包属于别人 → 错人 → null');

  // 重复：同一人物一次以上（含把多拍混在一起）。
  const duplicate = { actor: RECEIVER, prompt: actorPrompt(packetFor({ actor: RECEIVER, location: ROOM, present: [DOER] })) };
  assert.equal(traceReceiver({ first: [validReceiver, validReceiver], later: [], holder: RECEIVER }).first, null,
    '同一 holder 两份相同调用 → 重复 → null');
  assert.equal(traceReceiver({ first: [validReceiver, duplicate], later: [], holder: RECEIVER }).first, null,
    '同一 holder 两份不同调用 → 重复 → null');

  // 包损坏：标记缺失、JSON 坏、结构不对、计数行坏，都让该侧 null。
  const badCalls = [
    ['无材料包标记', { actor: RECEIVER, prompt: '合成请求：没有材料包标记' }],
    ['标记后坏 JSON', { actor: RECEIVER, prompt: `${MATERIAL_MARKER}{"actor":"R03",` }],
    ['标记后为 null', { actor: RECEIVER, prompt: `${MATERIAL_MARKER}null` }],
    ['标记后为数组', { actor: RECEIVER, prompt: `${MATERIAL_MARKER}[]` }],
    ['标记后为数字', { actor: RECEIVER, prompt: `${MATERIAL_MARKER}7` }],
    ['缺 perceived', rawCall(RECEIVER, { actor: RECEIVER })],
    ['perceived 非数组', rawCall(RECEIVER, { actor: RECEIVER, perceived: 'heard' })],
    ['perceived 行 null', rawCall(RECEIVER, { actor: RECEIVER, perceived: [null] })],
    ['perceived 行 channel 非字符串', rawCall(RECEIVER, { actor: RECEIVER, perceived: [{ channel: 7, fragment: TALK }] })],
    ['ownOutward 非对象', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], ownOutward: [] })],
    ['ownOutward.items 非数组', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], ownOutward: { note: 'x', items: 'did' } })],
    ['ownOutward 行 null', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], ownOutward: { note: 'x', items: [null] } })],
    ['ownOutward kind 非字符串', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], ownOutward: { note: 'x', items: [{ kind: 7, text: ACTION }] } })],
    ['priorScene 为 null', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: null })],
    ['priorScene.said 非数组', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: 'x', heard: [] } })],
    ['priorScene.heard 非数组', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [], heard: {} } })],
    ['priorScene.said 行 null', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [null], heard: [] } })],
    ['priorScene.heard 行 null', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [], heard: [null] } })],
    ['times 缺失', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [{ text: TALK }], heard: [] } })],
    ['times 负数', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [], heard: [{ channel: 'heard', fragment: TALK, times: -1 }] } })],
    ['times 小数', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [], heard: [{ channel: 'heard', fragment: TALK, times: 1.5 }] } })],
    ['times 字符串', rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [{ text: TALK, times: '1' }], heard: [] } })],
  ];
  for (const [label, badCall] of badCalls) {
    const result = traceReceiver({ first: [badCall], later: [], holder: RECEIVER });
    assert.equal(result.first, null, `${label} → 该侧 null`);
    assert.equal(result.later, null, `${label} → 无请求一侧仍 null`);
  }

  // 别人那一份坏包不影响 holder 自己的有效请求；反过来也不行。
  assertSnapshot(traceReceiver({ first: [{ actor: OTHER, prompt: '坏包' }, validReceiver], later: [], holder: RECEIVER }).first,
    expectOneHeard, '别人的坏包不影响本人唯一一份');
  assert.equal(traceReceiver({ first: [validReceiver], later: [], holder: 'r03' }).first, null, 'holder 精确匹配：大小写不同 → null');
  assert.equal(traceReceiver({ first: [validReceiver], later: [], holder: 'R03 ' }).first, null, 'holder 精确匹配：多空白 → null');
  assert.equal(traceReceiver({ first: [validReceiver], later: [], holder: '' }).first, null, '空 holder → null');
  assert.equal(traceReceiver({ first: [validReceiver], later: [], holder: 42 }).first, null, '非字符串 holder → null');
  assert.equal(traceReceiver({ first: [validReceiver], later: [], holder: undefined }).first, null, '缺 holder → null');
});

/* ------------------------------------------------------------------ */
/* C-03 同字不同来源两行、认源与匿名、只计 saw/heard                   */
/* ------------------------------------------------------------------ */

test('C-03 同字不同来源两行、认源与匿名：只计 saw/heard，priorScene 按 times 另列不填回本场', () => {
  const SAME = 'W31';
  const OTHER_TEXT = 'W32';
  const priorInput = {
    said: [{ text: SAME }, { text: SAME }, { text: OTHER_TEXT }],
    heard: [
      { channel: 'heard', fragment: SAME, recognizedFrom: DOER },
      { channel: 'heard', fragment: SAME },
      { channel: 'half_heard', fragment: SAME },
      { channel: 'heard', fragment: SAME, recognizedFrom: DOER },
    ],
  };
  const packet = packetFor({
    actor: RECEIVER, location: ROOM, present: [DOER, BYSTANDR],
    priorScene: priorInput,
    perceptions: [
      { holder: RECEIVER, channel: 'heard', fragment: SAME, basis: 'A01 当面说', recognizedFrom: DOER },
      { holder: RECEIVER, channel: 'heard', fragment: SAME, basis: 'B02 当面说', recognizedFrom: BYSTANDR },
      { holder: RECEIVER, channel: 'heard', fragment: SAME, basis: '匿名听见' },
      { holder: RECEIVER, channel: 'saw', fragment: SAME, basis: '看见同字动作' },
      { holder: RECEIVER, channel: 'half_heard', fragment: SAME, basis: '只听见半句' },
      { holder: RECEIVER, channel: 'told', fragment: SAME, basis: '听人转述' },
      { holder: RECEIVER, channel: 'inferred', fragment: SAME, basis: '自己推断' },
    ],
  });

  // 原包：同字不同来源各占一行；匿名 heard/saw 不补 recognizedFrom，半听不升级。
  assert.deepEqual(packet.perceived.map(row => row.channel),
    ['heard', 'heard', 'heard', 'saw', 'half_heard', 'told', 'inferred'], '七行原样保留，不按文字合并');
  assert.deepEqual(packet.perceived[0], { channel: 'heard', fragment: SAME, recognizedFrom: DOER });
  assert.deepEqual(packet.perceived[1], { channel: 'heard', fragment: SAME, recognizedFrom: BYSTANDR });
  assert.deepEqual(packet.perceived[2], { channel: 'heard', fragment: SAME }, '匿名 heard 不补来源');
  assert.deepEqual(packet.perceived[3], { channel: 'saw', fragment: SAME }, '匿名 saw 不补来源');
  assert.deepEqual(packet.perceived[4], { channel: 'half_heard', fragment: SAME }, '半听保留半听频道，不补来源');
  for (const index of [2, 3, 4, 5, 6]) {
    assert.equal(Object.hasOwn(packet.perceived[index], 'recognizedFrom'), false, `第 ${index} 行匿名不得补认源`);
  }
  assert.deepEqual(packet.priorScene.said, [{ text: SAME, times: 2 }, { text: OTHER_TEXT, times: 1 }]);
  assert.deepEqual(packet.priorScene.heard, [
    { channel: 'heard', fragment: SAME, recognizedFrom: DOER, times: 2 },
    { channel: 'heard', fragment: SAME, times: 1 },
    { channel: 'half_heard', fragment: SAME, times: 1 },
  ], '旧 heard 按三元组分组计数，匿名与认源分行');
  assert.equal(Object.hasOwn(packet.priorScene.heard[1], 'recognizedFrom'), false, '匿名旧 heard 不得补认源');

  const call = packetCall(packet);
  const result = traceReceiver({ first: [call], later: [], holder: RECEIVER });
  assertPlainJson(result, 'C-03 结果');
  assertSnapshot(result.first, {
    saw: 1, heard: 3, did: 0, priorSaid: 3, priorHeard: 4,
  }, '同字不同来源两行：只计 saw/heard；旧说听按 times 加总');
  assert.equal(result.later, null);

  // 只有 priorScene、当前感知为空的有效包：旧事只进 priorSaid/priorHeard，不填回 heard/saw。
  const priorOnlyCall = callFor({
    actor: RECEIVER, location: ROOM, present: [DOER],
    priorScene: priorInput,
    perceptions: [],
  });
  assertSnapshot(traceReceiver({ first: [priorOnlyCall], later: [], holder: RECEIVER }).first, {
    saw: 0, heard: 0, did: 0, priorSaid: 3, priorHeard: 4,
  }, '旧事不得填回本场 saw/heard');

  // 反向：只有当前 heard/saw、没有 priorScene，旧桶为 0。
  const currentOnlyCall = callFor({
    actor: RECEIVER, location: ROOM, present: [DOER],
    perceptions: [
      { holder: RECEIVER, channel: 'heard', fragment: SAME, basis: 'A01 当面说', recognizedFrom: DOER },
      { holder: RECEIVER, channel: 'saw', fragment: ACTION, basis: '看见动作' },
    ],
  });
  assertSnapshot(traceReceiver({ first: [currentOnlyCall], later: [], holder: RECEIVER }).first, {
    saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0,
  }, '当前感知不填进旧桶');
});

/* ------------------------------------------------------------------ */
/* C-04 旧说听或本人 did 不等于别人 saw                               */
/* ------------------------------------------------------------------ */

test('C-04 旧说听或本人 did 不等于别人 saw：ownOutward 只列本人 did，不注入私念与旁人旧近况', () => {
  const SAME = 'W31';
  const doerPacket = packetFor({
    actor: DOER, location: ROOM, present: [RECEIVER],
    atCut: ['A01的旧近况'],
    ownOutward: [
      { holder: DOER, kind: 'speak', text: SAME },
      { holder: DOER, kind: 'act', text: ACTION },
      { holder: RECEIVER, kind: 'act', text: '旁人动作不入本人外显' },
    ],
    priorScene: {
      said: [{ text: SAME }, { text: SAME }],
      heard: [{ channel: 'heard', fragment: 'OLD-A01', recognizedFrom: BYSTANDR }],
    },
    perceptions: [],
    privateNote: 'CANARY-DOER',
  });
  const receiverPacket = packetFor({
    actor: RECEIVER, location: ROOM, present: [DOER],
    ownOutward: [{ holder: DOER, kind: 'act', text: ACTION }],
    priorScene: { said: [], heard: [{ channel: 'heard', fragment: SAME }] },
    perceptions: [{
      holder: RECEIVER, channel: 'heard', fragment: SAME, basis: 'R03 听见 A01',
      recognizedFrom: DOER, privateNote: 'CANARY-私念',
    }],
  });

  // 原包：本人外显只留本人、kind 分开；旁人动作被过滤；私念不注入。
  assert.deepEqual(doerPacket.ownOutward.items, [
    { kind: 'said', text: SAME },
    { kind: 'did', text: ACTION },
  ], 'ownOutward 只留本人 said/did，顺序不动');
  assert.deepEqual(doerPacket.situation.atCut.items, ['A01的旧近况'], '本人旧近况只进本人包');
  assert.equal(typeof doerPacket.situation.atCut.note, 'string');
  assert.equal(Object.hasOwn(receiverPacket, 'ownOutward'), false, '旁人的动作不进 RECEIVER 的 ownOutward');
  assert.equal(JSON.stringify(doerPacket).includes('旁人动作不入本人外显'), false, '别人外显不入本人包');
  assert.equal(JSON.stringify(doerPacket).includes('CANARY-DOER'), false, '顶层私念字段不进包');
  assert.equal(JSON.stringify(receiverPacket).includes('CANARY-私念'), false, '感知行私念不进包');
  assert.equal(JSON.stringify(receiverPacket).includes(ACTION), false, 'RECEIVER 包里没有 A01 的动作 M62');
  assert.equal(JSON.stringify(receiverPacket).includes('OLD-A01'), false, 'RECEIVER 包里没有 A01 的旧闻');
  assert.equal(JSON.stringify(receiverPacket).includes('A01的旧近况'), false, 'RECEIVER 包里没有 A01 的旧近况');
  assert.equal(JSON.stringify(receiverPacket).includes('旁人动作不入本人外显'), false);
  assert.deepEqual(receiverPacket.priorScene.heard, [{ channel: 'heard', fragment: SAME, times: 1 }],
    'RECEIVER 的旧 heard 保持匿名，不补 A01 来源');

  const calls = [packetCall(doerPacket), packetCall(receiverPacket)];
  const doer = traceReceiver({ first: calls, later: [], holder: DOER });
  const receiver = traceReceiver({ first: calls, later: [], holder: RECEIVER });
  assertPlainJson(doer, 'C-04 DOER 结果');
  assertSnapshot(doer.first, {
    saw: 0, heard: 0, did: 1, priorSaid: 2, priorHeard: 1,
  }, 'DOER：本人 did 单列，旧说/旧听另列，不混成本人 saw/heard');
  assertSnapshot(receiver.first, {
    saw: 0, heard: 1, did: 0, priorSaid: 0, priorHeard: 1,
  }, 'RECEIVER：本人 did 与旧说听都不是别人 saw；旧同字 heard 不填回本场');

  // 旧事与别人外显不能替没有 saw 的 RECEIVER 签“看见”；本人 did 也不等于别人 saw。
  assert.equal(doer.first.saw, 0, 'A01 的 M62 只在本人 ownOutward，不记作 A01 自己 saw');
  assert.equal(receiver.first.saw, 0, 'A01 做了 M62 不等于 R03 saw');
  assert.equal(receiver.first.heard, 1, 'R03 当前只收到一条 heard，旧 priorScene.heard 不算进来');
  assert.equal(receiver.first.priorHeard, 1, 'R03 的旧 heard 只进 priorHeard');
  // 只传 R03 的请求给 A01：错人，不能拿别人的包代签本人 did/saw。
  assert.equal(traceReceiver({ first: [packetCall(receiverPacket)], later: [], holder: DOER }).first, null,
    '只拿 R03 的请求不替 A01 计算 did/saw');
  assert.equal(traceReceiver({ first: [packetCall(doerPacket)], later: [], holder: RECEIVER }).first, null,
    '只拿 A01 的请求不替 R03 计算收件');
});

/* ------------------------------------------------------------------ */
/* C-05 真实下一拍：主动沉默与失败请求                                */
/* ------------------------------------------------------------------ */

test('C-05 真实下一拍：沉默仍可核收件、失败请求有发出材料但 045 回执 unknown；只取指定拍', async t => {
  const fixture = await createProject(t, { title: '并行04-C-沉默与失败' });
  const actorHost = createActorHost(t, fixture.root, {
    responses: {
      [DOER]: [{ outcome: 'speak', text: TALK, actionText: ACTION }, { outcome: 'silent' }],
      [RECEIVER]: { outcome: 'silent' },
      [OTHER]: { kind: 'failed', code: 'actor_failed', message: '合成失败' },
    },
  });
  const { call } = callerFor(actorHost.host, fixture.root, { sessionId: 'p04-c-silent-failed' });
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const opened = await call('writing_actor_stage', {
    action: 'open',
    continuationId: begun.continuationId,
    scene: {
      location: ROOM,
      participants: [
        { holder: DOER, feedback: 'now' },
        { holder: RECEIVER, feedback: 'later' },
        { holder: OTHER, feedback: 'later' },
      ],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));

  const beat1 = await call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
  assert.equal(beat1.ok, true, JSON.stringify(beat1));
  assert.deepEqual(beat1.rows.map(row => [row.actor, row.status]), [[DOER, 'candidate']]);
  const candidate = beat1.rows[0].candidate;
  assert.equal(candidate.outcome, 'speak');
  assert.equal(candidate.actionText, ACTION);
  const beat1Count = actorHost.runtime.calls.length;
  assert.equal(beat1Count, 1);

  const selected = await call('writing_actor_stage', {
    action: 'select', sceneId: opened.scene.sceneId, candidateIds: [candidate.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));

  const next = await call('writing_actor_stage', {
    action: 'next',
    sceneId: opened.scene.sceneId,
    views: [
      { fromCandidateId: candidate.candidateId, toHolder: RECEIVER, fragment: TALK, basis: 'R03 在场听见 A01 发言', channel: 'heard', recognizedFrom: DOER },
      { fromCandidateId: candidate.candidateId, toHolder: RECEIVER, fragment: ACTION, basis: 'R03 在场看见 A01 动作', channel: 'saw', recognizedFrom: DOER },
      { fromCandidateId: candidate.candidateId, toHolder: OTHER, fragment: ACTION, basis: 'R04 在场看见 A01 动作', channel: 'saw', recognizedFrom: DOER },
    ],
    wake: [RECEIVER, OTHER, DOER],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.deepEqual(next.rows.map(row => [row.actor, row.status]),
    [[RECEIVER, 'silent'], [OTHER, 'failed'], [DOER, 'silent']], '主动沉默与失败分开记录');

  // 045 回执：沉默仍可核“材料已核收到”；失败请求即使发出材料也只 unknown。
  assert.deepEqual(next.actionReceipt, {
    scope: 'stage_next_only',
    fromBeat: 1,
    toBeat: 2,
    unresolvedCount: 0,
    items: [{
      selectedIndex: 0,
      form: 'with_speech',
      origin: 'verified',
      saw: [
        { viewIndex: 1, receipt: 'verified' },
        { viewIndex: 2, receipt: 'unknown' },
      ],
    }],
  }, '045 回执：R03 沉默实收已核；R04 失败请求未核');

  const beat2Calls = actorHost.runtime.calls.slice(beat1Count);
  assert.deepEqual(beat2Calls.map(request => request.actor), [RECEIVER, OTHER, DOER],
    'next 按唤醒顺序发三份请求；只取这一拍');

  // 前场数组只传指定拍：把两拍混在一起时 DOER 出现两次 → 重复 → null。
  assert.equal(traceReceiver({ first: actorHost.runtime.calls, later: [], holder: DOER }).first, null,
    '把两拍混进同一数组 → DOER 重复 → 该侧 null');

  const receiverCall = beat2Calls.find(request => request.actor === RECEIVER);
  const otherCall = beat2Calls.find(request => request.actor === OTHER);
  const doerCall = beat2Calls.find(request => request.actor === DOER);
  const receiverPacket = packetOf(receiverCall);
  const otherPacket = packetOf(otherCall);
  const doerPacket = packetOf(doerCall);

  // R03 主动沉默：材料照常收到；自己没说过/做过，没有本人外显；别人的外显不进来。
  assert.deepEqual(receiverPacket.perceived, [
    { channel: 'heard', fragment: TALK, recognizedFrom: DOER },
    { channel: 'saw', fragment: ACTION, recognizedFrom: DOER },
  ], 'R03 的当前感知按 views 原序');
  assert.equal(Object.hasOwn(receiverPacket, 'ownOutward'), false, 'R03 本拍沉默且此前无外显');
  // R04 失败请求：材料确实发出（有 prompt），但没有本人外显；是否“实收”另看状态与回执。
  assert.deepEqual(otherPacket.perceived, [{ channel: 'saw', fragment: ACTION, recognizedFrom: DOER }]);
  assert.equal(Object.hasOwn(otherPacket, 'ownOutward'), false);
  // A01 本拍沉默，但上一拍已用于转送的本人言行进入 ownOutward（只给本人，kind 分开）。
  assert.deepEqual(doerPacket.perceived, []);
  assert.deepEqual(doerPacket.ownOutward.items, [
    { kind: 'said', text: TALK },
    { kind: 'did', text: ACTION },
  ], 'A01 的 ownOutward 只含本人上一拍已转送的言行');
  assert.equal(JSON.stringify(receiverPacket).includes('ownOutward'), false,
    'A01 的 did 不注入 R03 的外显');

  const receiver = traceReceiver({ first: beat2Calls, later: [], holder: RECEIVER });
  const other = traceReceiver({ first: beat2Calls, later: [], holder: OTHER });
  const doer = traceReceiver({ first: beat2Calls, later: [], holder: DOER });
  assertSnapshot(receiver.first, { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    'R03 沉默：实际收到 saw/heard 各一条，did 0');
  assertSnapshot(other.first, { saw: 1, heard: 0, did: 0, priorSaid: 0, priorHeard: 0 },
    'R04 失败请求：材料确实发出（saw 1），但这只是发出材料，不是实收');
  assertSnapshot(doer.first, { saw: 0, heard: 0, did: 1, priorSaid: 0, priorHeard: 0 },
    'A01：ownOutward 的 did 单列，不混入 saw/heard');
  assert.equal(traceReceiver({ first: beat2Calls, later: [], holder: 'A01' }).first.did, 1);

  // 处理状态与 045 回执另列：失败不能被 C 的“发出材料条数”或回执误报为实收。
  const rows = new Map(next.rows.map(row => [row.actor, row]));
  assert.equal(rows.get(RECEIVER).status, 'silent');
  assert.equal(rows.get(OTHER).status, 'failed');
  assert.equal(rows.get(OTHER).code, 'actor_failed');
  assert.equal(next.actionReceipt.items[0].saw[0].receipt, 'verified', 'R03 沉默仍核到材料实收');
  assert.equal(next.actionReceipt.items[0].saw[1].receipt, 'unknown', 'R04 失败 → 回执 unknown，不因发出材料改判');
  assert.equal(traceReceiver({ first: beat2Calls, later: [], holder: RECEIVER }).first.did, 0);
  t.diagnostic(JSON.stringify({
    case: '真实下一拍·沉默与失败',
    holder: RECEIVER,
    beat2RequestCount: beat2Calls.length,
    beat2Channels: { [RECEIVER]: receiverPacket.perceived.map(row => row.channel), [OTHER]: otherPacket.perceived.map(row => row.channel) },
    receiver: receiver.first,
    otherFailed: other.first,
    doer: doer.first,
    rows: next.rows.map(row => [row.actor, row.status]),
    receiptSaw: next.actionReceipt.items[0].saw,
  }));
});

/* ------------------------------------------------------------------ */
/* C-06 绑定首拍对照（甲不转动作 / 乙转动作）                         */
/* ------------------------------------------------------------------ */

async function runBoundTrialCase(t, { routeAction }) {
  const label = routeAction ? '乙·转动作' : '甲·不转动作';
  const fixture = await createProject(t, { title: `并行04-C-绑定-${routeAction ? '乙' : '甲'}` });

  // 旧场：真实演员工具；A01 同刻说 Q11、做 M62；R03 两拍都沉默。
  const old = createActorHost(t, fixture.root, {
    responses: {
      [DOER]: { outcome: 'speak', text: TALK, actionText: ACTION },
      [RECEIVER]: { outcome: 'silent' },
    },
    maxBeats: 2,
  });
  const oldCaller = callerFor(old.host, fixture.root, { sessionId: 'p04-c-old' });
  const begun = await oldCaller.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const openedOld = await oldCaller.call('writing_actor_stage', {
    action: 'open',
    continuationId: begun.continuationId,
    scene: {
      location: ROOM,
      participants: [{ holder: DOER, feedback: 'now' }, { holder: RECEIVER, feedback: 'now' }],
    },
  });
  assert.equal(openedOld.ok, true, JSON.stringify(openedOld));
  const beat1 = await oldCaller.call('writing_actor_stage', { action: 'dispatch', sceneId: openedOld.scene.sceneId });
  assert.equal(beat1.ok, true, JSON.stringify(beat1));
  assert.deepEqual(beat1.rows.map(row => [row.actor, row.status]), [[DOER, 'candidate'], [RECEIVER, 'silent']]);
  const candidate = beat1.rows.find(row => row.actor === DOER).candidate;
  const selected = await oldCaller.call('writing_actor_stage', {
    action: 'select', sceneId: openedOld.scene.sceneId, candidateIds: [candidate.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));

  const views = [
    { fromCandidateId: candidate.candidateId, toHolder: RECEIVER, fragment: TALK, basis: 'R03 在场听见 A01 发言', channel: 'heard', recognizedFrom: DOER },
    ...(routeAction
      ? [{ fromCandidateId: candidate.candidateId, toHolder: RECEIVER, fragment: ACTION, basis: 'R03 在场看见 A01 动作', channel: 'saw', recognizedFrom: DOER }]
      : []),
  ];
  const beforeNext = old.runtime.calls.length;
  const next = await oldCaller.call('writing_actor_stage', {
    action: 'next', sceneId: openedOld.scene.sceneId, views, wake: [RECEIVER],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.deepEqual(next.rows.map(row => [row.actor, row.status]), [[RECEIVER, 'silent']]);

  // 前场指定拍：只取 next 这一次实际发出的 R03 请求。
  const oldBeatCalls = old.runtime.calls.slice(beforeNext);
  assert.equal(oldBeatCalls.length, 1, '前场指定拍只含 R03 一次实际请求');
  assert.equal(oldBeatCalls[0].actor, RECEIVER);
  const oldPacket = packetOf(oldBeatCalls[0]);
  assert.equal(oldPacket.actor, RECEIVER);
  assert.deepEqual(oldPacket.perceived.map(row => row.channel), routeAction ? ['heard', 'saw'] : ['heard'],
    '前场 R03 实际请求的片段渠道');
  assert.deepEqual(oldPacket.perceived[0], { channel: 'heard', fragment: TALK, recognizedFrom: DOER });
  if (routeAction) {
    assert.deepEqual(oldPacket.perceived[1], { channel: 'saw', fragment: ACTION, recognizedFrom: DOER });
  }
  assert.equal(Object.hasOwn(oldPacket, 'ownOutward'), false, 'R03 两拍沉默，前场没有本人外显');

  // 045 回执：甲只说没转动作 → 无 saw 视图；乙转动作 → R03 该视图已核。
  assert.deepEqual(next.actionReceipt, {
    scope: 'stage_next_only',
    fromBeat: 1,
    toBeat: 2,
    unresolvedCount: 0,
    items: [{
      selectedIndex: 0,
      form: 'with_speech',
      origin: 'verified',
      saw: routeAction ? [{ viewIndex: 1, receipt: 'verified' }] : [],
    }],
  }, `${label} 前场 045 回执`);

  // 两组同稿：同一正文、同一 keep 说听项；留存只含说听（Q11），不含同刻动作（M62）。
  const version = await createVersion(oldCaller.call, { continuationId: begun.continuationId, text: DRAFT_TEXT, previews: 1 });
  const work = await installSpeech(version.workPath, retainedEntries(), { recordPreviewId: version.previewIds[0] });
  const record = work.previews.find(item => item.previewId === version.previewIds[0]);
  assert.ok(record?.stageSpeech, '同稿应记录说听');
  assert.deepEqual(record.stageSpeech.entries, retainedEntries());
  assert.equal(JSON.stringify(record.stageSpeech).includes(TALK), true, '留存项含旧话 Q11');
  assert.equal(JSON.stringify(record.stageSpeech).includes(ACTION), false, '说听留存不含同刻动作 M62');
  const retainedUtterances = record.stageSpeech.entries.flatMap(entry => entry.utterances ?? []);
  const retainedRows = {
    kinds: retainedUtterances.length === 0 ? [] : ['said', 'heard'],
    saidRows: retainedUtterances.length,
    heardRows: retainedUtterances.reduce((count, utterance) => count + utterance.heard.length, 0),
    actionRows: 0,
  };

  // 关闭旧工具实例；从同一临时磁盘新建宿主、换新会话并真实绑定试读卡。
  old.actor.dispose();
  const fresh = createActorHost(t, fixture.root, {
    responses: { [DOER]: { outcome: 'silent' }, [RECEIVER]: { outcome: 'silent' } },
  });
  const freshCaller = callerFor(fresh.host, fixture.root, { sessionId: 'p04-c-new' });
  const binding = await bindTrial(freshCaller.call, fresh.host, { callId: `p04-c-bind-${routeAction ? 'b' : 'a'}` });
  assert.equal(binding.ok, true, JSON.stringify(binding));

  // 绑定首拍：真实 open(trialTaskId) → dispatch；R04 只在场（none），不被唤醒。
  const openedNew = await freshCaller.call('writing_actor_stage', {
    action: 'open',
    trialTaskId: binding.trialTaskId,
    scene: {
      location: ROOM,
      participants: [
        { holder: DOER, feedback: 'now' },
        { holder: RECEIVER, feedback: 'now' },
        { holder: OTHER, feedback: 'none' },
      ],
    },
  });
  assert.equal(openedNew.ok, true, JSON.stringify(openedNew));
  assert.deepEqual(openedNew.wake, [DOER, RECEIVER], '绑定首拍只唤醒 now 的两人');
  const boundBeat = await freshCaller.call('writing_actor_stage', { action: 'dispatch', sceneId: openedNew.scene.sceneId });
  assert.equal(boundBeat.ok, true, JSON.stringify(boundBeat));
  assert.deepEqual(boundBeat.rows.map(row => [row.actor, row.status]), [[DOER, 'silent'], [RECEIVER, 'silent']]);
  assert.equal(boundBeat.requestsSent, true);
  assert.equal(Object.hasOwn(boundBeat, 'actionReceipt'), false, '绑定首拍不产生下一拍动作回执');
  const boundCalls = fresh.runtime.calls;
  assert.deepEqual(boundCalls.map(request => request.actor), [DOER, RECEIVER]);

  const newReceiverPacket = packetOf(boundCalls.find(request => request.actor === RECEIVER));
  const newDoerPacket = packetOf(boundCalls.find(request => request.actor === DOER));

  // 下一场 R03 本人材料：没有补写新场感知/外显；旧 heard Q11 只作 priorScene；动作 M62 不出现。
  assert.deepEqual(newReceiverPacket.perceived, [], '新场不给 R03 补写当前感知');
  assert.equal(Object.hasOwn(newReceiverPacket, 'ownOutward'), false);
  assert.equal(Object.hasOwn(newReceiverPacket, 'priorHeard'), false, '绑定首拍只走 priorScene，不混旧 priorHeard');
  assert.equal(Object.hasOwn(newReceiverPacket, 'priorSaid'), false);
  assert.deepEqual(newReceiverPacket.priorScene, {
    said: [],
    heard: [{ channel: 'heard', fragment: TALK, recognizedFrom: DOER, times: 1 }],
  }, 'R03 下一场只保留旧 heard Q11 一项');
  assert.equal(JSON.stringify(newReceiverPacket).includes(ACTION), false, '同刻动作不因旧 heard 进入下一场');

  // 下一场 A01 本人材料：只保留自己旧 said Q11；动作不出现。
  assert.deepEqual(newDoerPacket.perceived, []);
  assert.equal(Object.hasOwn(newDoerPacket, 'ownOutward'), false);
  assert.deepEqual(newDoerPacket.priorScene, { said: [{ text: TALK, times: 1 }], heard: [] },
    'A01 下一场只保留旧 said Q11');
  assert.equal(JSON.stringify(newDoerPacket).includes(ACTION), false);

  // 前场数组混入多拍 → R03 重复 → null；只传指定拍才有效。
  assert.equal(traceReceiver({ first: old.runtime.calls, later: boundCalls, holder: RECEIVER }).first, null,
    '前场混入多拍（R03 两次调用）→ 重复 → null');

  const receiverBoth = traceReceiver({ first: oldBeatCalls, later: boundCalls, holder: RECEIVER });
  assertPlainJson(receiverBoth, `${label} R03 结果`);
  assertSnapshot(receiverBoth.first, {
    saw: routeAction ? 1 : 0, heard: 1, did: 0, priorSaid: 0, priorHeard: 0,
  }, `${label} 前场 R03 实际请求`);
  assertSnapshot(receiverBoth.later, {
    saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1,
  }, `${label} 下一场 R03 实际请求`);

  const doerBoth = traceReceiver({ first: oldBeatCalls, later: boundCalls, holder: DOER });
  assert.equal(doerBoth.first, null, '前场指定拍里没有 A01 被唤醒（A01 的请求在上一拍）');
  assertSnapshot(doerBoth.later, {
    saw: 0, heard: 0, did: 0, priorSaid: 1, priorHeard: 0,
  }, `${label} 下一场 A01 实际请求`);

  // R04 绑定首拍没有被唤醒：没有实际调用 → 两侧 null，不是全零。
  assert.deepEqual(traceReceiver({ first: oldBeatCalls, later: boundCalls, holder: OTHER }),
    { first: null, later: null }, '未唤醒的 R04 没有请求 → 两侧 null');

  t.diagnostic(JSON.stringify({
    case: label,
    holder: RECEIVER,
    firstRequestCount: oldBeatCalls.length,
    firstChannels: oldPacket.perceived.map(row => row.channel),
    firstSnapshot: receiverBoth.first,
    laterSnapshot: receiverBoth.later,
    nextDoerSnapshot: doerBoth.later,
    otherSnapshot: { first: null, later: null },
    retained: retainedRows,
    receiptSaw: next.actionReceipt.items[0].saw,
  }));
  return {
    label, routeAction, old, fresh, oldBeatCalls, boundCalls, oldPacket, newReceiverPacket, newDoerPacket,
    next, binding, record, retainedRows, receiverBoth, doerBoth,
  };
}

test('C-06 绑定首拍对照：旧场 saw 差别不进入下一场；旧 heard 按 priorScene 留存、同刻动作不补进 saw', async t => {
  const jia = await runBoundTrialCase(t, { routeAction: false });
  const yi = await runBoundTrialCase(t, { routeAction: true });

  // 差别在前场 R03 的实际请求里：甲 saw 0，乙 saw 1；两组 heard 都是 1。
  assert.equal(jia.receiverBoth.first.saw, 0);
  assert.equal(yi.receiverBoth.first.saw, 1);
  assert.equal(jia.receiverBoth.first.heard, 1);
  assert.equal(yi.receiverBoth.first.heard, 1);
  assert.equal(jia.oldPacket.perceived.some(row => row.channel === 'saw'), false);
  assert.equal(yi.oldPacket.perceived.some(row => row.channel === 'saw'), true);

  // 下一场 R03 的实际材料两组相同：saw=0，当前 heard=0，只留旧 heard 1；动作 M62 不在任何下一场包里。
  assert.deepEqual(jia.receiverBoth.later, yi.receiverBoth.later, '下一场 R03 实际材料相同：旧 saw 差别已消失');
  assert.deepEqual(jia.receiverBoth.later, { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1 });
  assert.deepEqual(jia.doerBoth.later, yi.doerBoth.later, '下一场 A01 实际材料相同');
  assert.deepEqual(jia.doerBoth.later, { saw: 0, heard: 0, did: 0, priorSaid: 1, priorHeard: 0 });

  // 两组同稿同哈希；留存只有说听项（旧话 Q11），没有同刻动作 M62。
  assert.equal(jia.binding.textSha256, yi.binding.textSha256, '两组正文同一哈希');
  for (const item of [jia, yi]) {
    assert.equal(JSON.stringify(item.newReceiverPacket).includes(ACTION), false, '下一场 R03 包不含 M62');
    assert.equal(JSON.stringify(item.newDoerPacket).includes(ACTION), false, '下一场 A01 包不含 M62');
    assert.deepEqual(item.newReceiverPacket.priorScene.heard[0],
      { channel: 'heard', fragment: TALK, recognizedFrom: DOER, times: 1 }, '旧 heard 的认源只来自旧记录，没有补写');
    assert.equal(item.receiverBoth.first.did, 0, 'R03 沉默，前场 did 0');
    assert.equal(item.receiverBoth.later.did, 0, 'R03 下一场 did 0');
  }

  // 045 回执只覆盖前场下一拍动作：甲没有 saw 视图（无凭据）；乙 R03 该视图已核；绑定首拍不产生动作回执。
  assert.deepEqual(jia.next.actionReceipt.items[0].saw, []);
  assert.deepEqual(yi.next.actionReceipt.items[0].saw, [{ viewIndex: 1, receipt: 'verified' }]);
  assert.equal(Object.hasOwn(jia.fresh.runtime.calls[0], 'actionReceipt'), false);
  // C 只出计数，不签 verified；下一场 R03 的旧 heard 不能代替同刻动作的看见。
  assert.equal(JSON.stringify(jia.receiverBoth).includes('verified'), false);
  assert.equal(JSON.stringify(yi.receiverBoth).includes('verified'), false);
  t.diagnostic(JSON.stringify({
    cases: [jia.label, yi.label],
    oldP03Channels: [jia.oldPacket.perceived.map(row => row.channel), yi.oldPacket.perceived.map(row => row.channel)],
    oldP03Saw: [jia.receiverBoth.first.saw, yi.receiverBoth.first.saw],
    laterP03Same: JSON.stringify(jia.receiverBoth.later) === JSON.stringify(yi.receiverBoth.later),
    laterP03: jia.receiverBoth.later,
    laterP01: jia.doerBoth.later,
    sameDraftHash: jia.binding.textSha256 === yi.binding.textSha256,
    retainedKinds: jia.retainedRows,
    receiptSaw: [jia.next.actionReceipt.items[0].saw, yi.next.actionReceipt.items[0].saw],
  }));
});

/* ------------------------------------------------------------------ */
/* C-07 输入冻结、交叉调用无缓存、畸形不崩                            */
/* ------------------------------------------------------------------ */

test('C-07 输入冻结不变、交叉调用互不留缓存、畸形与恶意输入不崩', () => {
  const SAME = 'W31';
  const receiverCall = callFor({
    actor: RECEIVER, location: ROOM, present: [DOER],
    priorScene: { said: [], heard: [{ channel: 'heard', fragment: SAME }] },
    perceptions: [
      { holder: RECEIVER, channel: 'heard', fragment: SAME, basis: 'R03 听见 A01', recognizedFrom: DOER },
      { holder: RECEIVER, channel: 'saw', fragment: ACTION, basis: 'R03 看见动作' },
    ],
    ownOutward: [{ holder: RECEIVER, kind: 'act', text: ACTION }],
  });
  const otherCall = callFor({
    actor: OTHER, location: ROOM, present: [DOER],
    perceptions: [{ holder: OTHER, channel: 'heard', fragment: TALK, basis: 'R04 听见 A01', recognizedFrom: DOER }],
  });
  const laterCall = callFor({
    actor: RECEIVER, location: ROOM, present: [DOER],
    perceptions: [],
  });
  const frozenCalls = deepFreeze([receiverCall, otherCall]);
  const frozenFirst = deepFreeze([receiverCall, otherCall]);
  const frozenLater = deepFreeze([laterCall]);
  const before = JSON.stringify({ first: frozenFirst, later: frozenLater, holder: RECEIVER });
  assert.equal(Object.isFrozen(frozenCalls), true);
  assert.equal(Object.isFrozen(frozenFirst[0]), true);

  const first = traceReceiver({ first: frozenFirst, later: frozenLater, holder: RECEIVER });
  const second = traceReceiver({ first: frozenFirst, later: frozenLater, holder: RECEIVER });
  assert.deepEqual(first, second, '同一冻结输入重复调用结果稳定');
  assert.deepEqual(first.first, { saw: 1, heard: 1, did: 1, priorSaid: 0, priorHeard: 1 });
  assert.deepEqual(first.later, { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 0 },
    '后场有请求且零感知 → 有效全零');
  assert.equal(JSON.stringify({ first: frozenFirst, later: frozenLater, holder: RECEIVER }), before,
    '输入对象无新增、改写或重排');
  assert.equal(receiverCall.actor, RECEIVER);

  // 交叉调用：换 holder / 换顺序后回到原 holder，结果不串、不复用缓存对象。
  const interleavedSender = traceReceiver({ first: frozenFirst, later: frozenLater, holder: DOER });
  assert.deepEqual(interleavedSender, { first: null, later: null }, '交叉调用不因缓存把 R03 的包给 A01');
  const again = traceReceiver({ first: frozenFirst, later: frozenLater, holder: RECEIVER });
  assert.deepEqual(again, first);
  assert.notEqual(again.first, first.first, '每次返回新对象，不复用缓存');
  again.first.saw = 999;
  assert.equal(traceReceiver({ first: frozenFirst, later: frozenLater, holder: RECEIVER }).first.saw, 1,
    '改动上一次返回对象不影响下一次调用');
  assert.deepEqual(first.first, { saw: 1, heard: 1, did: 1, priorSaid: 0, priorHeard: 1 }, '上一次返回对象未被内部回写');

  // 明显畸形：不抛异常，返回两侧 null 或可解释的 null 侧。
  const malformedArgs = [undefined, null, 'x', 42, true, [], {}, { first: 'x', later: {}, holder: RECEIVER },
    { first: [null], later: [7], holder: RECEIVER }, { first: [receiverCall], later: 'x', holder: RECEIVER }];
  for (const arg of malformedArgs) {
    const result = traceReceiver(arg);
    assertPlainJson(result, '畸形输入结果');
    assert.deepEqual(Object.keys(result).sort(), ['first', 'later']);
    assert.equal(result.first === null || typeof result.first === 'object', true);
  }
  assert.deepEqual(traceReceiver(undefined), { first: null, later: null });
  assert.deepEqual(traceReceiver({ first: [null], later: [7], holder: RECEIVER }), { first: null, later: null });
  assert.deepEqual(traceReceiver({ first: [receiverCall], later: 'x', holder: RECEIVER }).later, null);
  assert.deepEqual(traceReceiver({ first: [receiverCall], later: 'x', holder: RECEIVER }).first,
    { saw: 1, heard: 1, did: 1, priorSaid: 0, priorHeard: 1 }, '一侧畸形不连累另一侧');
  assert.deepEqual(traceReceiver({ first: [laterCall], later: [receiverCall], holder: RECEIVER }),
    { first: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 0 }, later: { saw: 1, heard: 1, did: 1, priorSaid: 0, priorHeard: 1 } },
    '两侧都有效时各自读取，不混用');

  // 恶意 getter / 代理：读取 prompt 或 actor 抛错必须落回 null，不能崩。
  const hostilePrompt = { actor: RECEIVER, get prompt() { throw new Error('boom-prompt'); } };
  assert.deepEqual(traceReceiver({ first: [hostilePrompt], later: [], holder: RECEIVER }), { first: null, later: null });
  const hostileActor = { get actor() { throw new Error('boom-actor'); }, prompt: receiverCall.prompt };
  assert.deepEqual(traceReceiver({ first: [hostileActor], later: [], holder: RECEIVER }), { first: null, later: null });
  const hostileArray = new Proxy([], { get() { throw new Error('boom-array'); } });
  assert.deepEqual(traceReceiver({ first: hostileArray, later: [], holder: RECEIVER }), { first: null, later: null });
  const hostileInput = new Proxy({}, { get() { throw new Error('boom-input'); } });
  assert.deepEqual(traceReceiver(hostileInput), { first: null, later: null });
  const hostileRow = new Proxy({}, { get() { throw new Error('boom-row'); } });
  const hostileRowCall = rawCall(RECEIVER, { actor: RECEIVER, perceived: [null] });
  assert.equal(traceReceiver({ first: [hostileRowCall], later: [], holder: RECEIVER }).first, null);
  assert.equal(traceReceiver({ first: [hostileRow], later: [], holder: RECEIVER }).first, null);

  // 结果始终只含编号：没有原始请求、人物身份、正文、路径、版本号或私念。
  const combined = traceReceiver({
    first: [receiverCall, otherCall],
    later: [laterCall],
    holder: RECEIVER,
  });
  assertPlainJson(combined, 'C-07 结果');
  assertNoKey(combined, [ROOM, SAME, TALK, ACTION, DOER, RECEIVER, OTHER, 'prompt', 'Q11', '.writing', 'verified'], 'C-07 结果');
});

test('C-08 不把缺字、无效渠道或缺正文的 did 计为一条有效材料', () => {
  const good = callFor({ actor: RECEIVER, location: ROOM, present: [] });
  for (const fields of [
    { perceived: [{ channel: 'saw' }] }, { perceived: [{ channel: 'heard', fragment: ' ' }] },
    { perceived: [{ channel: 'bad', fragment: TALK }] },
    { ownOutward: { items: [{ kind: 'did', text: '' }] } },
    { ownOutward: { items: [{ kind: 'heard', text: TALK }] } },
  ]) {
    const bad = rawCall(RECEIVER, { actor: RECEIVER, perceived: [], ...fields });
    assert.deepEqual(traceReceiver({ first: [bad], later: [good], holder: RECEIVER }), { first: null, later: ZERO });
  }
});

test('C-09 旧说听不接受动作、具名半听、空行、零次或合计溢出', () => {
  const line = { channel: 'heard', fragment: TALK, times: 1 };
  for (const bad of [
    { heard: [{ ...line, channel: 'saw' }] },
    { heard: [{ ...line, channel: 'half_heard', recognizedFrom: DOER }] },
    { heard: [{ ...line, fragment: '' }] }, { heard: [{ ...line, times: 0 }] },
    { said: [{ times: 1 }] },
    { said: [{ times: Number.MAX_SAFE_INTEGER, text: TALK }, { times: 1, text: ACTION }] },
  ]) {
    const q = rawCall(RECEIVER, { actor: RECEIVER, perceived: [], priorScene: { said: [], heard: [], ...bad } });
    assert.equal(traceReceiver({ first: [q], later: [], holder: RECEIVER }).first, null);
  }
});

test('C-10 一边的属性或迭代器异常，不能使另一边的有效请求丢失', () => {
  const good = callFor({ actor: RECEIVER, location: ROOM, present: [] });
  const fail = () => { throw new Error('QA'); };
  assert.deepEqual(traceReceiver({ get first() { return fail(); }, later: [good], holder: RECEIVER }),
    { first: null, later: ZERO });
  assert.deepEqual(traceReceiver({ first: [good], later: new Proxy([], { get: fail }), holder: RECEIVER }),
    { first: ZERO, later: null });
});
