/**
 * 并行 10 C｜同一场景两批请求，只有获准的本人多一条。
 *
 * 只使用合成编号、原 buildActorPacket/actorPrompt、既有绑定首拍夹具与临时目录；
 * 不读真实作品、会话、账号、密钥或其它工作树，不联网、不安装。
 * 最少 12 项：交换顺序、双向换人、同文不同信念、同文旧闻、前后缀、现场变化、
 * 缺同伴、重复、另一人夹带、A/A、来源字段、坏输入；另有一处运行端实收。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { compareActorInputs } from '../scripts/trial-audit-inputs.mjs';
import {
  P01, P02, P03,
  bindSingleProject,
  injectionMaterials,
} from './support/bound-beat-fixture.mjs';

const ACTORS = [P01, P02];
const ROOM = 'L10';
const GRANT = { actor: P01, text: 'W10', belief: 'doubts' };
const BELIEFS = ['believes', 'doubts', 'rejects', 'unknown'];

const INVALID = { ok: false, code: 'invalid' };
const SCOPE = { ok: false, code: 'scope' };
const DELTA = { ok: false, code: 'delta' };

/** 一条本人记忆的 buildActorPacket 输入形状（acquired=witnessed）。 */
function knowledgeFor(grant) {
  return [{ text: grant.text, acquisition: 'witnessed', belief: grant.belief, memory: 'remembers' }];
}

/** 只用原 buildActorPacket 造一位演员的材料包；默认两人互见、无记忆、无关系。 */
function packetFor(actor, options = {}) {
  const present = options.present ?? (actor === P01 ? [P02] : actor === P02 ? [P01] : []);
  return buildActorPacket({
    actor,
    location: options.location ?? ROOM,
    present,
    ...(options.doing === undefined ? {} : { doing: options.doing }),
    knowledge: options.knowledge ?? [],
    relationships: [],
    ...(options.priorScene === undefined ? {} : { priorScene: options.priorScene }),
    ...(options.priorActions === undefined ? {} : { priorActions: options.priorActions }),
    perceptions: options.perceived ?? [],
  }).packet;
}

function promptFor(actor, options = {}) {
  return actorPrompt(packetFor(actor, options));
}

/** 一臂请求：按给定 actors 顺序构造，选项按 actor 给。 */
function arm(optionsByActor = {}, actors = ACTORS) {
  return actors.map((actor) => ({ actor, prompt: promptFor(actor, optionsByActor[actor] ?? {}) }));
}

/** variant 臂：仅 grant.actor 多出 grant 指定的那一条记忆。 */
function variantArm(grant, optionsByActor = {}, actors = ACTORS) {
  const target = optionsByActor[grant.actor] ?? {};
  return arm({ ...optionsByActor, [grant.actor]: { ...target, knowledge: knowledgeFor(grant) } }, actors);
}

/** 结果形状断言：成功恰为 ok/changedIndex，失败恰为 ok/code。 */
function assertResult(result, expected, label = '') {
  assert.deepEqual(result, expected, label);
  const keys = Object.keys(result).sort();
  if (result.ok === true) {
    assert.deepEqual(keys, ['changedIndex', 'ok'], `${label}：成功结果必须恰为 ok/changedIndex`);
  } else {
    assert.deepEqual(keys, ['code', 'ok'], `${label}：失败结果必须恰为 ok/code`);
    assert.equal(['invalid', 'scope', 'delta'].includes(result.code), true, `${label}：未知失败码 ${result.code}`);
  }
}

function assertInvalid(input, label) {
  assertResult(compareActorInputs(input), INVALID, label);
}

/** 一份可用的基线输入（P01 获准，variant 只多 P01 一条）。 */
function validInput() {
  const grant = { ...GRANT };
  return { actors: [...ACTORS], grant, control: arm(), variant: variantArm(grant) };
}

/** 取运行端实收提示中的材料包（测试自己的独立解析，不复用被测脚本）。 */
function payloadOf(prompt) {
  const index = prompt.indexOf('\n');
  assert.ok(index > 0, '提示应有首行分隔');
  return JSON.parse(prompt.slice(index + 1));
}

function deepFreeze(value) {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return value;
}

/* ------------------------------------------------------------------ */
/* 正向与归位                                                          */
/* ------------------------------------------------------------------ */

test('C01 A/A：grant 为 null 且两臂逐字相同时 changedIndex 为 null；到达顺序不同仍按 actor 归位', () => {
  const control = arm();
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: null, control, variant: arm() }),
    { ok: true, changedIndex: null },
    'A/A 同序',
  );
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: null, control, variant: arm({}, [P02, P01]) }),
    { ok: true, changedIndex: null },
    'A/A 到达顺序不同',
  );
  // 成功结果只有两键，不回显提示、姓名或材料。
  const fresh = compareActorInputs({ actors: [...ACTORS], grant: null, control: arm(), variant: arm() });
  const text = JSON.stringify(fresh);
  for (const canary of [P01, P02, GRANT.text, '只反应眼前这一拍', 'memories', 'priorScene']) {
    assert.equal(text.includes(canary), false, `结果不得回显 ${canary}`);
  }
});

test('C02 交换顺序：两臂到达顺序不同，仍按 actor 归位；仅 P01 多出获准记忆 → changedIndex 0', () => {
  const grant = { ...GRANT };
  const control = arm({}, [P02, P01]);
  const variant = arm({ [P01]: { knowledge: knowledgeFor(grant) } }, [P01, P02]);
  // 独立确认两臂确实只有 P01 的 memories 不同，P02 逐字相同。
  const c = new Map(control.map((entry) => [entry.actor, entry.prompt]));
  const v = new Map(variant.map((entry) => [entry.actor, entry.prompt]));
  assert.equal(c.get(P02), v.get(P02), 'P02 提示应逐字相同');
  assert.notEqual(c.get(P01), v.get(P01), 'P01 提示应不同');
  assert.equal(c.get(P01).includes('"text": "W10"'), false, '控制臂 P01 不应出现获准文本');
  assert.equal(v.get(P01).includes('"text": "W10"'), true, '变量臂 P01 应出现获准文本');
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant }),
    { ok: true, changedIndex: 0 },
    '目标 P01',
  );
});

test('C03 双向换人：目标 P02 得 changedIndex 1；actors 顺序改为 [P02,P01] 时同一人取 0', () => {
  const grant = { actor: P02, text: 'W10', belief: 'believes' };
  const control = arm({}, [P02, P01]);
  const variant = arm({ [P02]: { knowledge: knowledgeFor(grant) } }, [P01, P02]);
  assertResult(
    compareActorInputs({ actors: [P01, P02], grant, control, variant }),
    { ok: true, changedIndex: 1 },
    'P02 在 actors 下标 1',
  );
  // 名单顺序反过来后，同一人仍按 actors 取新下标，而不是按请求位置硬配。
  const control2 = arm({}, [P02, P01]);
  const variant2 = arm({ [P02]: { knowledge: knowledgeFor(grant) } }, [P01, P02]);
  assertResult(
    compareActorInputs({ actors: [P02, P01], grant, control: control2, variant: variant2 }),
    { ok: true, changedIndex: 0 },
    'P02 在 actors 下标 0',
  );
});

test('C04 同文旧闻：获准片段同时出现在 priorScene/priorActions 中仍可识别；只有旧闻不等于已新增', () => {
  const grant = { actor: P01, text: 'W10', belief: 'rejects' };
  const options = {
    [P01]: {
      priorScene: { said: [{ text: 'W10' }], heard: [] },
      priorActions: { did: [{ text: 'A10' }], saw: [{ fragment: 'S10', recognizedFrom: P02 }] },
    },
    [P02]: {
      priorScene: { said: [], heard: [{ channel: 'heard', fragment: 'W10', recognizedFrom: P01 }] },
      priorActions: { did: [{ text: 'A10' }], saw: [{ fragment: 'S10', recognizedFrom: P01 }] },
    },
  };
  const control = arm(options);
  const variant = variantArm(grant, options);
  const ctrlP01 = payloadOf(control.find((entry) => entry.actor === P01).prompt);
  const varP01 = payloadOf(variant.find((entry) => entry.actor === P01).prompt);
  // 旧闻与旧动作里确实已有同一文本；新增记忆仍必须单独存在并被精确核对。
  assert.deepEqual(ctrlP01.priorScene.said, [{ text: 'W10', times: 1 }]);
  assert.deepEqual(ctrlP01.priorActions.did, [{ text: 'A10' }]);
  assert.deepEqual(ctrlP01.memories, []);
  assert.deepEqual(varP01.memories, [{ text: 'W10', channel: 'witnessed', belief: 'rejects', memory: 'remembers' }]);
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant }),
    { ok: true, changedIndex: 0 },
    '同文旧闻 + 新增一条',
  );
  // 只有旧闻、没有新增记忆：不能把旧闻当成本人已多收一条。
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant: arm(options) }),
    DELTA,
    '只有旧闻没有新增',
  );
});

test('C05 同文不同信念：同一文本按 grant.belief 原值核对；信念不符 → delta', () => {
  for (const belief of BELIEFS) {
    const grant = { actor: P01, text: 'W10', belief };
    assertResult(
      compareActorInputs({ actors: [...ACTORS], grant, control: arm(), variant: variantArm(grant) }),
      { ok: true, changedIndex: 0 },
      `belief=${belief}`,
    );
  }
  // 文本相同（也出现在旧闻），但记忆中的信念与 grant 不一致。
  const grant = { actor: P01, text: 'W10', belief: 'doubts' };
  const options = {
    [P01]: { priorScene: { said: [{ text: 'W10' }], heard: [] } },
    [P02]: { priorScene: { said: [], heard: [{ channel: 'heard', fragment: 'W10', recognizedFrom: P01 }] } },
  };
  const control = arm(options);
  const variant = arm({
    ...options,
    [P01]: {
      ...options[P01],
      knowledge: [{ text: 'W10', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
    },
  });
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant }),
    DELTA,
    '同文不同信念',
  );
});

/* ------------------------------------------------------------------ */
/* 提示形式与现场                                                      */
/* ------------------------------------------------------------------ */

test('C06 前后缀：提示前后附文、同一行前后缀、尾注均不是真实 actorPrompt → invalid', () => {
  const grant = { ...GRANT };
  const control = arm();
  const variant = variantArm(grant);
  const base = control[0].prompt;
  const badPrompts = [
    ['前导空格', ' ' + base],
    ['尾随空格', base + ' '],
    ['尾注', base + '\n附文'],
    ['前置段', '附文\n' + base],
    ['首行前缀', base.replace('\n', 'X\n')],
    ['尾随换行', base + '\n'],
  ];
  for (const [label, prompt] of badPrompts) {
    const bad = [{ actor: P01, prompt }, control[1]];
    assertInvalid({ actors: [...ACTORS], grant, control: bad, variant }, `控制臂提示${label}`);
  }
  // 变量臂目标提示带尾注同样无效；不因目标记忆正确而放过。
  const badVariant = [{ actor: P01, prompt: variant[0].prompt + '\n附文' }, variant[1]];
  assertInvalid({ actors: [...ACTORS], grant, control, variant: badVariant }, '变量臂尾注');
});

test('C07 现场变化：地点、在场、doing、当前感知或非目标人现场变化 → delta', () => {
  const grant = { ...GRANT };
  const control = arm();
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant: variantArm(grant) }),
    { ok: true, changedIndex: 0 },
    '基线',
  );
  const cases = [
    ['目标地点变', variantArm(grant, { [P01]: { location: 'L11' } })],
    ['目标在场缺同伴', variantArm(grant, { [P01]: { present: [] } })],
    ['目标 doing 变', variantArm(grant, { [P01]: { doing: 'D10' } })],
    ['目标当前感知变', variantArm(grant, {
      [P01]: { perceived: [{ holder: P01, channel: 'heard', fragment: 'NOW-02', basis: 'P02 当面说', recognizedFrom: P02 }] },
    })],
    ['非目标地点变', variantArm(grant, { [P02]: { location: 'L11' } })],
    ['非目标在场变', variantArm(grant, { [P02]: { present: [] } })],
    ['非目标当前感知变', variantArm(grant, {
      [P02]: { perceived: [{ holder: P02, channel: 'heard', fragment: 'NOW-01', basis: 'P01 当面说', recognizedFrom: P01 }] },
    })],
  ];
  for (const [label, badVariant] of cases) {
    assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: badVariant }), DELTA, label);
  }
  // 无授权时，现场/旧说听任何变化也不能通过。
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: null, control, variant: arm({ [P01]: { location: 'L11' } }) }),
    DELTA,
    '无授权现场变化',
  );
});

test('C08 旧说听变化：priorScene/priorActions 与 control 不同 → delta', () => {
  const grant = { ...GRANT };
  const ps1 = { said: [{ text: 'W10' }], heard: [] };
  const ps2 = { said: [], heard: [{ channel: 'heard', fragment: 'W10', recognizedFrom: P01 }] };
  const pa1 = { did: [{ text: 'A10' }], saw: [{ fragment: 'S10', recognizedFrom: P02 }] };
  const pa2 = { did: [{ text: 'A10' }], saw: [{ fragment: 'S10', recognizedFrom: P01 }] };
  const options = {
    [P01]: { priorScene: ps1, priorActions: pa1 },
    [P02]: { priorScene: ps2, priorActions: pa2 },
  };
  const control = arm(options);
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant: variantArm(grant, options) }),
    { ok: true, changedIndex: 0 },
    '基线',
  );
  const cases = [
    ['旧说次数变', variantArm(grant, { ...options, [P01]: { priorScene: { said: [{ text: 'W10' }, { text: 'W10' }], heard: [] }, priorActions: pa1 } })],
    ['旧说内容变', variantArm(grant, { ...options, [P01]: { priorScene: { said: [{ text: 'W11' }], heard: [] }, priorActions: pa1 } })],
    ['旧动作变', variantArm(grant, { ...options, [P01]: { priorScene: ps1, priorActions: { did: [{ text: 'A11' }], saw: pa1.saw } } })],
    ['非目标旧听变', variantArm(grant, { ...options, [P02]: { priorScene: { said: [], heard: [{ channel: 'heard', fragment: 'W11', recognizedFrom: P01 }] }, priorActions: pa2 } })],
    ['非目标旧动作变', variantArm(grant, { ...options, [P02]: { priorScene: ps2, priorActions: { did: [{ text: 'A11' }], saw: pa2.saw } } })],
  ];
  for (const [label, badVariant] of cases) {
    assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: badVariant }), DELTA, label);
  }
});

/* ------------------------------------------------------------------ */
/* 名单与夹带                                                          */
/* ------------------------------------------------------------------ */

test('C09 缺同伴：任一臂缺人、空臂或名单人数不足 → scope', () => {
  const grant = { ...GRANT };
  const control = arm();
  const variant = variantArm(grant);
  assertResult(compareActorInputs({ actors: [P01, P02, P03], grant, control, variant }), SCOPE, '两臂都缺 P03');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: [control[0]], variant }), SCOPE, '控制臂缺 P02');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: [variant[0]] }), SCOPE, '变量臂缺 P02');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: [], variant }), SCOPE, '控制臂空');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: [] }), SCOPE, '变量臂空');
});

test('C10 重人：同一人出现两次、以多补少或请求数多于名单 → scope；actors 自身重名是 invalid', () => {
  const grant = { ...GRANT };
  const control = arm();
  const variant = variantArm(grant);
  const p01 = control[0];
  const p02 = control[1];
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: [p01, p02, p01], variant }), SCOPE, '控制臂 P01 重复');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: [variant[0], variant[1], variant[1]] }), SCOPE, '变量臂 P02 重复');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: [p01, p01], variant }), SCOPE, '重复顶替缺人');
  assertResult(compareActorInputs({ actors: [P01, P01], grant, control: [p01, p01], variant }), INVALID, 'actors 自身重名');
});

test('C11 另一人夹带：目标本人没多、别人多，或目标正确但别人也夹带 → delta', () => {
  const grant = { ...GRANT };
  const control = arm();
  // 目标 P01 没多，P02 多了。
  const onlyOther = arm({ [P02]: { knowledge: knowledgeFor(grant) } });
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: onlyOther }), DELTA, '只 P02 多');
  // 目标正确，但 P02 也夹带同一条。
  const both = arm({ [P01]: { knowledge: knowledgeFor(grant) }, [P02]: { knowledge: knowledgeFor(grant) } });
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: both }), DELTA, '两人都多');
  // 目标正确，P02 夹带另一条。
  const otherText = arm({
    [P01]: { knowledge: knowledgeFor(grant) },
    [P02]: { knowledge: [{ text: 'W11', acquisition: 'heard', belief: 'believes', memory: 'remembers' }] },
  });
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: otherText }), DELTA, 'P02 夹带另一条');
  // 反向：grant 指 P02，P01 夹带。
  const grant2 = { actor: P02, text: 'W10', belief: 'believes' };
  const reverse = arm({ [P01]: { knowledge: knowledgeFor(grant2) } });
  assertResult(compareActorInputs({ actors: [...ACTORS], grant: grant2, control, variant: reverse }), DELTA, '反向换人夹带');
  // 基线：只有 P01 正确多一条。
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant: variantArm(grant) }),
    { ok: true, changedIndex: 0 },
    '基线',
  );
});

test('C12 空基线与 A/A：grant 非空却两端相同、grant=null 却有记忆、control 自带记忆 → delta', () => {
  const grant = { ...GRANT };
  const control = arm();
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: arm() }), DELTA, 'grant 非空但两端相同');
  assertResult(compareActorInputs({ actors: [...ACTORS], grant: null, control, variant: variantArm(grant) }), DELTA, 'grant 为空却有新增');
  const controlMem = arm({ [P01]: { knowledge: knowledgeFor(grant) } });
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: null, control: controlMem, variant: arm({ [P01]: { knowledge: knowledgeFor(grant) } }) }),
    DELTA,
    'grant 为空但两臂同带记忆',
  );
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: controlMem, variant: controlMem }), DELTA, 'grant 非空但 control 自带记忆');
  // 非目标臂的 control 也必须是空 memories。
  const controlOther = arm({ [P02]: { knowledge: knowledgeFor(grant) } });
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control: controlOther, variant: variantArm(grant, { [P02]: { knowledge: knowledgeFor(grant) } }) }),
    DELTA,
    '非目标 control 自带记忆',
  );
  // 目标 control 已有同一条记忆，variant 仍只有一条。
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: controlMem, variant: variantArm(grant) }), DELTA, '目标 control 已有记忆');
});

test('C13 来源字段与夹带第二条：多来源字段、第二条、错渠道、错记忆状态、错文本 → delta', () => {
  const grant = { ...GRANT };
  const control = arm();
  const variantWithTarget = (mutate) => {
    const packet = packetFor(P01, { knowledge: knowledgeFor(grant) });
    mutate(packet);
    return arm().map((entry) => (entry.actor === P01 ? { actor: P01, prompt: actorPrompt(packet) } : entry));
  };
  const cases = [
    ['多 source 字段', (packet) => { packet.memories[0].source = P01; }],
    ['多 acquisition 字段', (packet) => { packet.memories[0].acquisition = 'witnessed'; }],
    ['多 from 与 holder 字段', (packet) => { packet.memories[0].from = P02; packet.memories[0].holder = P01; }],
    ['夹带第二条', (packet) => {
      packet.memories.push({ text: 'W11', channel: 'heard', belief: 'believes', memory: 'remembers' });
    }],
    ['渠道改成 heard', (packet) => { packet.memories[0].channel = 'heard'; }],
    ['记忆状态改 uncertain', (packet) => { packet.memories[0].memory = 'uncertain'; }],
    ['信念改 believes', (packet) => { packet.memories[0].belief = 'believes'; }],
    ['文本被裁边', (packet) => { packet.memories[0].text = 'W10 '; }],
    ['文本改 W11', (packet) => { packet.memories[0].text = 'W11'; }],
  ];
  for (const [label, mutate] of cases) {
    assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: variantWithTarget(mutate) }), DELTA, label);
  }
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant: variantArm(grant) }),
    { ok: true, changedIndex: 0 },
    '基线',
  );
});

/* ------------------------------------------------------------------ */
/* 边界与坏输入                                                        */
/* ------------------------------------------------------------------ */

test('C14 边界与不裁边：grant.text 保留首尾空白、600 单元可核、601 invalid；非 BMP 按 JS 单元；单人场景可用', () => {
  const control = arm();
  // 带首尾空白的 grant 原样保留，不裁边。
  const padded = { actor: P01, text: ' W10 ', belief: 'doubts' };
  const paddedVariant = arm({ [P01]: { knowledge: [{ text: ' W10 ', acquisition: 'witnessed', belief: 'doubts', memory: 'remembers' }] } });
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: padded, control, variant: paddedVariant }),
    { ok: true, changedIndex: 0 },
    '带边空白的 grant 原样保留',
  );
  const trimmedVariant = variantArm({ actor: P01, text: 'W10', belief: 'doubts' });
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: padded, control, variant: trimmedVariant }),
    DELTA,
    '记忆被裁边后与 grant 不符',
  );
  // 600 个 JS 单元可核，601 个越限。
  const maxText = '甲'.repeat(600);
  const maxGrant = { actor: P01, text: maxText, belief: 'believes' };
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: maxGrant, control, variant: variantArm(maxGrant) }),
    { ok: true, changedIndex: 0 },
    '600 单元可核',
  );
  const overGrant = { actor: P01, text: maxText + '甲', belief: 'believes' };
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: overGrant, control, variant: arm() }),
    INVALID,
    '601 单元 invalid',
  );
  // 非 BMP 按两个 JS 单元计，合法代理对可用。
  const emojiGrant = { actor: P01, text: '\u{1F600}', belief: 'unknown' };
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant: emojiGrant, control, variant: variantArm(emojiGrant) }),
    { ok: true, changedIndex: 0 },
    '非 BMP 合法代理对',
  );
  // 空串、纯空白、孤立高/低代理项均不能作为 grant.text。
  for (const text of ['', '   ', '\uD800', '\uDE00', '甲\uD800', '\uDE00甲']) {
    assertInvalid(
      { actors: [...ACTORS], grant: { actor: P01, text, belief: 'doubts' }, control, variant: arm() },
      `grant.text ${JSON.stringify(text)}`,
    );
  }
  // 单人场景：present 为空、无变量为 null；有变量时 changedIndex 0。
  const soloControl = [{ actor: P01, prompt: promptFor(P01, { present: [] }) }];
  const soloVariant = [{ actor: P01, prompt: promptFor(P01, { present: [], knowledge: knowledgeFor(GRANT) }) }];
  assertResult(
    compareActorInputs({ actors: [P01], grant: null, control: soloControl, variant: soloControl }),
    { ok: true, changedIndex: null },
    '单人 A/A',
  );
  assertResult(
    compareActorInputs({ actors: [P01], grant: { ...GRANT }, control: soloControl, variant: soloVariant }),
    { ok: true, changedIndex: 0 },
    '单人新增',
  );
});

test('C15 坏输入（根/actors/grant）：结构、类型、白名单、越限、继承、访问器与稀疏均 invalid', () => {
  const base = validInput();
  const rootCases = [
    ['输入为 null', null],
    ['输入为 undefined', undefined],
    ['输入为数组', []],
    ['输入为字符串', 'x'],
    ['缺 actors', { grant: base.grant, control: base.control, variant: base.variant }],
    ['缺 grant', { actors: base.actors, control: base.control, variant: base.variant }],
    ['缺 control', { actors: base.actors, grant: base.grant, variant: base.variant }],
    ['缺 variant', { actors: base.actors, grant: base.grant, control: base.control }],
    ['多顶层键', { ...base, extra: 1 }],
    ['原型不是 Object/null', Object.create(base)],
  ];
  for (const [label, input] of rootCases) assertInvalid(input, label);

  // 根上的额外不可枚举键、symbol 键、访问器、类实例。
  const hidden = { ...base };
  Object.defineProperty(hidden, 'note', { value: 1, enumerable: false });
  assertInvalid(hidden, '根额外不可枚举键');
  const symbolic = { ...base };
  symbolic[Symbol('note')] = 1;
  assertInvalid(symbolic, '根 symbol 键');
  const accessor = { ...base };
  Object.defineProperty(accessor, 'grant', {
    get() { throw new Error('不应读取访问器'); }, enumerable: true, configurable: true,
  });
  assertInvalid(accessor, '根访问器');
  class Root {
    constructor() { Object.assign(this, base); }
  }
  assertInvalid(new Root(), '根类实例');

  // actors：1–8 个互异合法姓名、有序稠密数组。
  const actorCases = [
    ['actors 非数组', 'P01'],
    ['actors 为空', []],
    ['actors 9 人', Array.from({ length: 9 }, (_, index) => `P${String(index + 1).padStart(2, '0')}`)],
    ['actors 重名', [P01, P01]],
    ['actor 非字符串', [P01, 7]],
    ['actor 带首尾空白', [' P01', P02]],
    ['actor 带换行', ['P01\n', P02]],
    ['actor 带 U+2028', ['P01\u2028', P02]],
    ['actor 含孤立代理项', [P01, 'P02\uD800']],
    ['actor 超 80 单元', ['甲'.repeat(81), P02]],
    ['actor 为空串', ['', P02]],
  ];
  for (const [label, actors] of actorCases) assertInvalid({ ...base, actors }, label);
  const sparseActors = [P01, , P02];
  assertInvalid({ ...base, actors: sparseActors }, 'actors 稀疏');
  const extraActors = [...ACTORS];
  extraActors.note = 'x';
  assertInvalid({ ...base, actors: extraActors }, 'actors 数组额外键');
  const accessorActors = [...ACTORS];
  Object.defineProperty(accessorActors, 0, {
    get() { throw new Error('不应读取访问器'); }, enumerable: true, configurable: true,
  });
  assertInvalid({ ...base, actors: accessorActors }, 'actors 下标访问器');
  const hiddenActors = [...ACTORS];
  Object.defineProperty(hiddenActors, 0, { value: P01, enumerable: false, configurable: true });
  assertInvalid({ ...base, actors: hiddenActors }, 'actors 下标不可枚举');

  // grant：null 或精确 {actor,text,belief}；非空时须为名单本人。
  const grantCases = [
    ['grant 为 undefined', undefined],
    ['grant 为数组', []],
    ['grant 为字符串', 'W10'],
    ['grant 缺 text', { actor: P01, belief: 'doubts' }],
    ['grant 缺 belief', { actor: P01, text: 'W10' }],
    ['grant 多键', { ...GRANT, channel: 'witnessed' }],
    ['grant.actor 非字符串', { ...GRANT, actor: 7 }],
    ['grant.actor 为空', { ...GRANT, actor: '' }],
    ['grant.actor 带空白', { ...GRANT, actor: ' P01 ' }],
    ['grant.actor 带换行', { ...GRANT, actor: 'P01\n' }],
    ['grant.actor 含孤立代理项', { ...GRANT, actor: 'P01\uD800' }],
    ['grant.text 非字符串', { ...GRANT, text: 7 }],
    ['grant.text 为空串', { ...GRANT, text: '' }],
    ['grant.text 纯空白', { ...GRANT, text: '   ' }],
    ['grant.text 超 600', { ...GRANT, text: '甲'.repeat(601) }],
    ['grant.text 含孤立代理项', { ...GRANT, text: 'W10\uD800' }],
    ['grant.belief 不在白名单', { ...GRANT, belief: 'trusts' }],
    ['grant.belief 非字符串', { ...GRANT, belief: 1 }],
    ['grant.belief 缺失', { actor: P01, text: 'W10' }],
  ];
  for (const [label, grant] of grantCases) assertInvalid({ ...base, grant }, label);
  const grantAccessor = { ...GRANT };
  Object.defineProperty(grantAccessor, 'text', {
    get() { throw new Error('不应读取访问器'); }, enumerable: true, configurable: true,
  });
  assertInvalid({ ...base, grant: grantAccessor }, 'grant 访问器');
  const grantSymbol = { ...GRANT };
  grantSymbol[Symbol('source')] = 'x';
  assertInvalid({ ...base, grant: grantSymbol }, 'grant symbol 键');
  const grantHidden = { ...GRANT };
  Object.defineProperty(grantHidden, 'source', { value: 'x', enumerable: false });
  assertInvalid({ ...base, grant: grantHidden }, 'grant 不可枚举额外键');
});

test('C16 坏输入（请求项与提示形式）：形状、类型、稀疏、访问器、前后缀以外的改写、重键、截断、第二段 → invalid', () => {
  const grant = { ...GRANT };
  const control = arm();
  const variant = variantArm(grant);
  const p01 = promptFor(P01);
  const itemCases = [
    ['控制臂非数组', { ...validInput(), control: {} }],
    ['变量臂非数组', { ...validInput(), variant: 'x' }],
    ['控制臂空槽', { ...validInput(), control: [control[0], , control[1]] }],
    ['项为 null', { ...validInput(), control: [null, control[1]] }],
    ['项为数组', { ...validInput(), control: [[P01, p01], control[1]] }],
    ['项多键', { ...validInput(), control: [{ ...control[0], note: 'x' }, control[1]] }],
    ['项缺 prompt', { ...validInput(), control: [{ actor: P01 }, control[1]] }],
    ['项缺 actor', { ...validInput(), control: [{ prompt: p01 }, control[1]] }],
    ['项 actor 非字符串', { ...validInput(), control: [{ actor: 1, prompt: p01 }, control[1]] }],
    ['项 actor 带空白', { ...validInput(), control: [{ actor: ' P01', prompt: p01 }, control[1]] }],
    ['项 prompt 非字符串', { ...validInput(), control: [control[0], { actor: P02, prompt: 5 }] }],
    ['项 prompt 超长', { ...validInput(), control: [control[0], { actor: P02, prompt: 'x'.repeat(1_000_001) }] }],
    ['项 prompt 含原始孤立代理项', { ...validInput(), control: [control[0], { actor: P02, prompt: promptFor(P02) + '\uD800' }] }],
  ];
  for (const [label, input] of itemCases) assertInvalid(input, label);

  // 请求项的访问器、不可枚举额外键、数组额外属性。
  const itemAccessor = { ...control[0] };
  Object.defineProperty(itemAccessor, 'prompt', {
    get() { throw new Error('不应读取访问器'); }, enumerable: true, configurable: true,
  });
  assertInvalid({ ...validInput(), control: [itemAccessor, control[1]] }, '项访问器');
  const itemHidden = { ...control[0] };
  Object.defineProperty(itemHidden, 'note', { value: 1, enumerable: false });
  assertInvalid({ ...validInput(), control: [itemHidden, control[1]] }, '项不可枚举额外键');
  const extraControl = [...control];
  extraControl.note = 'x';
  assertInvalid({ ...validInput(), control: extraControl }, '请求数组额外键');
  const accessorControl = [...control];
  Object.defineProperty(accessorControl, 0, {
    get() { throw new Error('不应读取访问器'); }, enumerable: true, configurable: true,
  });
  assertInvalid({ ...validInput(), control: accessorControl }, '请求数组下标访问器');

  // 提示形式：必须是原 actorPrompt(packet) 的逐字输出，不能前置/尾注/截断/改缩进/重键/第二段。
  const base = promptFor(P01);
  const promptCases = [
    ['无换行', base.replace('\n', '')],
    ['首行不符', base.replace('只反应眼前这一拍。', '只反应。')],
    ['前置段', '附文\n' + base],
    ['首行前缀', base.replace('\n', 'X\n')],
    ['尾注', base + '\n附文'],
    ['尾随换行', base + '\n'],
    ['截断', base.slice(0, -2)],
    ['缩进改变', base.replace('  "version": 1', '    "version": 1')],
    ['重键', base.replace('"memories": [],', '"memories": [], "memories": [],')],
    ['第二段', base + '\n\n第二段'],
    ['数字改写', base.replace('"version": 1', '"version": 1.0')],
    ['Unicode 转义改写', base.replace('"actor": "P01"', '"actor": "\\u0050\\u0030\\u0031"')],
    ['CRLF 首行', base.replace('\n', '\r\n')],
  ];
  for (const [label, prompt] of promptCases) {
    assertInvalid({ ...validInput(), control: [{ actor: P01, prompt }, control[1]] }, `提示${label}`);
  }
});

test('C17 坏输入（材料包结构）：版本、必含/禁用键、数组、位置、在场、旧说听桶与孤立代理项 → invalid', () => {
  const grant = { ...GRANT };
  const variant = variantArm(grant);
  const controlWithMutated = (mutate) => {
    const packet = packetFor(P01);
    mutate(packet);
    return [{ actor: P01, prompt: actorPrompt(packet) }, { actor: P02, prompt: promptFor(P02) }];
  };
  const cases = [
    ['version 改为 2', (packet) => { packet.version = 2; }],
    ['version 改为字符串', (packet) => { packet.version = '1'; }],
    ['缺 version', (packet) => { delete packet.version; }],
    ['缺 actor', (packet) => { delete packet.actor; }],
    ['actor 非字符串', (packet) => { packet.actor = 1; }],
    ['缺 situation', (packet) => { delete packet.situation; }],
    ['situation 非对象', (packet) => { packet.situation = null; }],
    ['缺 location', (packet) => { delete packet.situation.location; }],
    ['location 为空', (packet) => { packet.situation.location = ''; }],
    ['location 纯空白', (packet) => { packet.situation.location = '   '; }],
    ['location 非字符串', (packet) => { packet.situation.location = 7; }],
    ['location 含孤立代理项', (packet) => { packet.situation.location = 'L\uD800'; }],
    ['缺 present', (packet) => { delete packet.situation.present; }],
    ['present 非数组', (packet) => { packet.situation.present = P02; }],
    ['present 含本人', (packet) => { packet.situation.present = [P01, P02]; }],
    ['present 重复', (packet) => { packet.situation.present = [P02, P02]; }],
    ['present 名单外', (packet) => { packet.situation.present = [P03]; }],
    ['present 非字符串项', (packet) => { packet.situation.present = [7]; }],
    ['doing 非字符串', (packet) => { packet.situation.doing = 7; }],
    ['situation 多 atCut', (packet) => { packet.situation.atCut = { note: 'x', items: ['y'] }; }],
    ['situation 多键', (packet) => { packet.situation.note = 'x'; }],
    ['顶层多键', (packet) => { packet.note = 'x'; }],
    ['顶层 atCut', (packet) => { packet.atCut = { note: 'x', items: ['y'] }; }],
    ['顶层 priorHeard', (packet) => { packet.priorHeard = []; }],
    ['顶层 priorSaid', (packet) => { packet.priorSaid = []; }],
    ['顶层 ownOutward', (packet) => { packet.ownOutward = { note: 'x', items: [] }; }],
    ['缺 memories', (packet) => { delete packet.memories; }],
    ['memories 非数组', (packet) => { packet.memories = {}; }],
    ['缺 relationships', (packet) => { delete packet.relationships; }],
    ['relationships 非数组', (packet) => { packet.relationships = {}; }],
    ['relationships 非空', (packet) => {
      packet.relationships = [{ direction: 'self', person: P02, change: 'x' }];
    }],
    ['缺 perceived', (packet) => { delete packet.perceived; }],
    ['perceived 非数组', (packet) => { packet.perceived = {}; }],
    ['priorScene 非对象', (packet) => { packet.priorScene = 'x'; }],
    ['priorScene 缺 heard', (packet) => { packet.priorScene = { said: [] }; }],
    ['priorScene said 非数组', (packet) => { packet.priorScene = { said: 'x', heard: [] }; }],
    ['priorScene 多键', (packet) => { packet.priorScene = { said: [], heard: [], note: 'x' }; }],
    ['priorActions 非对象', (packet) => { packet.priorActions = null; }],
    ['priorActions 缺 saw', (packet) => { packet.priorActions = { did: [] }; }],
    ['priorActions saw 非数组', (packet) => { packet.priorActions = { did: [], saw: 'x' }; }],
    ['priorActions 多键', (packet) => { packet.priorActions = { did: [], saw: [], note: 'x' }; }],
  ];
  for (const [label, mutate] of cases) {
    assertInvalid({ actors: [...ACTORS], grant, control: controlWithMutated(mutate), variant }, label);
  }
});

test('C18 scope：名单外的请求项、grant 非名单本人、提示内 actor 与外层或名单不一致 → scope', () => {
  const grant = { ...GRANT };
  const control = arm();
  const variant = variantArm(grant);
  // 请求项 actor 是合法姓名但不在名单。
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control: [control[0], { actor: P03, prompt: promptFor(P03) }], variant }),
    SCOPE,
    '控制臂名单外',
  );
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control, variant: [variant[0], { actor: P03, prompt: promptFor(P03) }] }),
    SCOPE,
    '变量臂名单外',
  );
  // grant 指向名单外（姓名本身合法）。
  assertResult(compareActorInputs({ actors: [...ACTORS], grant: { ...GRANT, actor: P03 }, control, variant }), SCOPE, 'grant 名单外');
  // 提示内 actor 与外层不一致：把另一个人的完整真实提示挂到 P01 名下。
  const mismatchControl = [{ actor: P01, prompt: promptFor(P02) }, control[1]];
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: mismatchControl, variant }), SCOPE, '控制臂提示换人');
  const mismatchVariant = [{ actor: P01, prompt: promptFor(P02) }, variant[1]];
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control, variant: mismatchVariant }), SCOPE, '变量臂提示换人');
  // 提示内 actor 是名单外姓名（提示本身仍是合法 actorPrompt）。
  const outsider = [{ actor: P01, prompt: promptFor(P03) }, control[1]];
  assertResult(compareActorInputs({ actors: [...ACTORS], grant, control: outsider, variant }), SCOPE, '提示内 actor 名单外');
  // 外层 actor 带首尾空白属于坏编号，不是 scope。
  assertResult(
    compareActorInputs({ actors: [...ACTORS], grant, control: [{ actor: ' P01', prompt: promptFor(P01) }, control[1]], variant }),
    INVALID,
    '外层 actor 带空白',
  );
});

test('C19 纯函数：深冻结输入可核且不被修改；结果只有约定键且不回显提示；重复调用不缓存', () => {
  const grant = { ...GRANT };
  const input = { actors: [...ACTORS], grant, control: arm(), variant: variantArm(grant) };
  const snapshot = JSON.stringify(input);
  deepFreeze(input);
  assert.equal(JSON.stringify(input), snapshot, '冻结不应改变内容');
  const result = compareActorInputs(input);
  assertResult(result, { ok: true, changedIndex: 0 }, '冻结输入');
  assert.equal(JSON.stringify(input), snapshot, '成功路径不得修改输入');
  assert.deepEqual(compareActorInputs(input), result, '重复调用结果一致');

  // 失败路径也不得修改输入，且只返回 ok/code。
  const bad = { actors: [...ACTORS], grant: null, control: arm(), variant: variantArm(grant) };
  const badSnapshot = JSON.stringify(bad);
  deepFreeze(bad);
  const failure = compareActorInputs(bad);
  assertResult(failure, DELTA, '失败路径');
  assert.equal(JSON.stringify(bad), badSnapshot, '失败路径不得修改输入');

  // 结果不含提示、姓名、获准文本或材料字段。
  for (const value of [result, failure, compareActorInputs({ actors: [...ACTORS], grant, control: arm(), variant: arm() })]) {
    const text = JSON.stringify(value);
    for (const canary of [P01, P02, GRANT.text, '只反应眼前这一拍', 'memories', 'priorScene', 'relationships']) {
      assert.equal(text.includes(canary), false, `结果不得回显 ${canary}: ${text}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* 运行端实收                                                          */
/* ------------------------------------------------------------------ */

test('C20 运行端实收：真实绑定首拍 open→dispatch 记录的两人最终 prompt 只差获准本人的一条记忆；缺授权则 delta', async (t) => {
  const grant = { actor: P01, text: 'W10', belief: 'doubts' };
  // 合成编号说听：P01 旧话说 W10，P02 旧话听到 W10；获准文本因此也出现在旧闻里。
  const entries = [{
    relation: 'keep',
    utterances: [{
      speaker: P01,
      text: 'W10',
      heard: [{ holder: P02, fragment: 'W10', channel: 'heard', recognizedFrom: P01 }],
      heardState: 'complete',
    }],
  }];
  const runArm = async (label, materials) => {
    const s = await bindSingleProject(t, {
      entries,
      callId: `c-${label}-bind`,
      materials,
      responses: {
        [P01]: { outcome: 'silent', text: '' },
        [P02]: { outcome: 'silent', text: '' },
      },
    });
    const opened = await s.c.call('writing_actor_stage', {
      action: 'open',
      trialTaskId: s.binding.trialTaskId,
      scene: {
        location: 'L10',
        participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
      },
    });
    assert.equal(opened.ok, true, `${label}：open 失败 ${JSON.stringify(opened)}`);
    const dispatched = await s.c.call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId });
    assert.equal(dispatched.ok, true, `${label}：dispatch 失败 ${JSON.stringify(dispatched)}`);
    // 运行端实收：不是测试自己拼的 packet，而是 048b 真正发给运行端的请求记录。
    assert.equal(s.runtime.calls.length, 2, `${label}：运行端应收到两人各一次请求`);
    assert.deepEqual(
      s.runtime.calls.map((call) => call.actor).sort(),
      [P01, P02].sort(),
      `${label}：运行端实收的 actor`,
    );
    const receipts = s.runtime.calls.map((call) => ({ actor: call.actor, prompt: call.prompt }));
    for (const receipt of receipts) {
      assert.equal(typeof receipt.prompt, 'string');
      assert.equal(
        receipt.prompt,
        actorPrompt(payloadOf(receipt.prompt)),
        `${label}：运行端实收必须正好是 actorPrompt(packet)`,
      );
      assert.equal(receipt.prompt.startsWith('只反应眼前这一拍。仅使用下面的本角色材料：\n'), true);
    }
    return receipts;
  };

  const control = await runArm('control', injectionMaterials({}));
  const variant = await runArm('variant', injectionMaterials({ [P01]: { knowledge: knowledgeFor(grant) } }));

  // 只按 actor 归位：旧闻 W10 在两臂 priorScene 中都有；只有 variant 的 P01 多一条 witnessed 记忆。
  const ctrl = new Map(control.map((entry) => [entry.actor, entry.prompt]));
  const vari = new Map(variant.map((entry) => [entry.actor, entry.prompt]));
  assert.equal(ctrl.get(P02), vari.get(P02), 'P02 最终提示应逐字一致');
  assert.notEqual(ctrl.get(P01), vari.get(P01), 'P01 最终提示应只多一条记忆');
  assert.equal(ctrl.get(P01).includes('"priorScene"'), true, '控制臂 P01 应已有旧说听');
  assert.equal(ctrl.get(P01).includes('"text": "W10"'), true, '旧闻里应有获准文本');
  assert.equal(ctrl.get(P01).includes('"memory": "remembers"'), false, '控制臂 P01 不应有记忆条目');
  assert.equal(vari.get(P01).includes('"channel": "witnessed"'), true);
  assert.equal(vari.get(P01).includes('"belief": "doubts"'), true);
  assert.equal(vari.get(P01).includes('"memory": "remembers"'), true);
  const ctrlP01 = payloadOf(ctrl.get(P01));
  const variP01 = payloadOf(vari.get(P01));
  assert.deepEqual(ctrlP01.memories, []);
  assert.deepEqual(variP01.memories, [{ text: 'W10', channel: 'witnessed', belief: 'doubts', memory: 'remembers' }]);
  assert.deepEqual(variP01.priorScene, ctrlP01.priorScene, '旧闻两臂应相同');

  // 到达顺序打乱后，按 actor 归位仍只差 P01 一条。
  const controlItems = [...control];
  const variantItems = [variant[1], variant[0]];
  assertResult(
    compareActorInputs({ actors: [P01, P02], grant, control: controlItems, variant: variantItems }),
    { ok: true, changedIndex: 0 },
    '运行端实收',
  );
  // 没有作者授权时，同一批运行端实收不能当作两臂一致。
  assertResult(
    compareActorInputs({ actors: [P01, P02], grant: null, control: controlItems, variant: variantItems }),
    DELTA,
    '无授权时的运行端实收',
  );
});
