/**
 * 全线 03｜R1-actor：ActorPacket 的变化字段（noticedChanges / audible）、currentDoing 与 unknown doing 语义。
 *
 * 只走公开装配入口 buildActorPacket → actorPrompt 的最终产物；全部为合成材料，不联网、不读真实资料。
 * 覆盖 R1-4：unknown-basis doing 不进 situation.doing，但完整留在 entryLife.doing（带 basis）；
 * 以及 R1-3 的 packet 层接口：currentDoing 覆盖/清空、noticedChanges/audible 白名单逐项复制、
 * 旧无 entry 路径逐字段不变。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { ENTRY_LIFE_NOTE } from '../dist/domain/entry-scene.js';

/* ------------------------------------------------------------------ */
/* 合成夹具                                                            */
/* ------------------------------------------------------------------ */

const AS_OF = '第三日申时末';
const PLACE = '渡口茶棚';
const ACTOR = '周衡';
const OTHER = '白露';
const THIRD = '老掌柜';
const PROMPT_PREFIX = '只反应眼前这一拍。仅使用下面的本角色材料：\n';
const OLD_OUTWARD_NOTE = '以下是你自己在本场已经说出/做出的外显言行；不是听见别人说的，也不表示事实已成立或正文已采用。';
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function fact(text, basis = 'fixed') {
  return { text, basis };
}

function saying(text, over = {}) {
  return {
    text,
    basis: 'rumor',
    heard: 'whole',
    origin: 'in-world',
    sourceKnown: false,
    meaningKnown: false,
    belief: 'unknown',
    ...over,
  };
}

function obligation(text, over = {}) {
  return {
    text,
    basis: 'fixed',
    debtKind: 'debt',
    role: 'debtor',
    counterparty: OTHER,
    status: 'open',
    ...over,
  };
}

function entryLife(over = {}) {
  return {
    asOf: AS_OF,
    history: [],
    feelings: [],
    plans: [],
    doing: [],
    sayings: [],
    obligations: [],
    unknowns: [],
    note: ENTRY_LIFE_NOTE,
    ...over,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** 最终 prompt = 统一前缀 + packet 的 2 空格 JSON；解析回来证明发给演员的正是这份材料包。 */
function promptOf(packet) {
  const prompt = actorPrompt(packet);
  assert.equal(prompt, `${PROMPT_PREFIX}${JSON.stringify(packet, null, 2)}`, '最终 prompt 必须正好是 actorPrompt(packet)');
  assert.ok(prompt.startsWith(PROMPT_PREFIX));
  const parsed = JSON.parse(prompt.slice(PROMPT_PREFIX.length));
  assert.deepEqual(parsed, packet, 'prompt 里的 JSON 与 packet 逐字段相同');
  return { prompt, parsed };
}

/* ------------------------------------------------------------------ */
/* 1. R1-4：unknown-basis doing 不冒充现状，但完整留在 entryLife.doing   */
/* ------------------------------------------------------------------ */

test('R1-4｜unknown-basis doing 不进 situation.doing，完整留在 entryLife.doing；fixed/proposal 默认仍进', () => {
  const life = entryLife({
    history: [fact('H_周衡小时候在渡口落过水。')],
    feelings: [fact('F_周衡先前心里发紧。', 'proposal')],
    plans: [fact('P_周衡原打算天亮离岸。', 'unknown')],
    doing: [
      fact('D1_周衡正在补渔网。', 'fixed'),
      fact('D2_周衡脚边放着一盏灯。', 'proposal'),
      fact('D3_周衡也许已经离开渡口。', 'unknown'),
      fact('D4_周衡可能正在岸上等人。', 'unknown'),
    ],
    sayings: [saying('S_周衡听过渡口人说河神要收人。', { basis: 'rumor' })],
    obligations: [obligation('O_周衡欠白露三文钱。')],
    unknowns: ['U_周衡不知谁在夜里敲钟。'],
  });
  const before = JSON.stringify(life);
  deepFreeze(life);

  const { packet } = buildActorPacket({ actor: ACTOR, location: PLACE, present: [OTHER], entryLife: life });

  assert.equal(
    packet.situation.doing,
    'D1_周衡正在补渔网。；D2_周衡脚边放着一盏灯。',
    'situation.doing 只 join basis !== unknown 的条目：fixed/proposal 按原顺序保留',
  );
  assert.equal(packet.situation.doing.includes('D3_'), false, 'unknown-basis doing 不得冒充此刻现状');
  assert.equal(packet.situation.doing.includes('D4_'), false);

  assert.deepEqual(packet.entryLife.doing, [
    { text: 'D1_周衡正在补渔网。', basis: 'fixed' },
    { text: 'D2_周衡脚边放着一盏灯。', basis: 'proposal' },
    { text: 'D3_周衡也许已经离开渡口。', basis: 'unknown' },
    { text: 'D4_周衡可能正在岸上等人。', basis: 'unknown' },
  ], 'unknown doing 完整留在 entryLife.doing（带 basis:unknown），不删不改；fixed/proposal 也在');
  assert.deepEqual(packet.entryLife.unknowns, ['U_周衡不知谁在夜里敲钟。'], '未决问题/疑惑照常只投给本人');
  assert.equal(JSON.stringify(life), before, '不修改调用方输入');
  assert.equal(Object.hasOwn(packet.situation, 'noticedChanges'), false, '没有变化就不出现 noticedChanges');
  assert.equal(Object.hasOwn(packet.situation, 'audible'), false, '未给 audible 就不出现');

  // 最终 prompt 证据：不是只查字段，实际发给演员的 JSON 里 situation.doing 与 entryLife.doing 分开。
  const { prompt, parsed } = promptOf(packet);
  assert.equal(parsed.situation.doing, 'D1_周衡正在补渔网。；D2_周衡脚边放着一盏灯。');
  assert.ok(prompt.includes('"doing": "D1_周衡正在补渔网。；D2_周衡脚边放着一盏灯。"'));
  assert.ok(prompt.includes('"text": "D3_周衡也许已经离开渡口。"'), 'unknown doing 的原文仍在 prompt 的 entryLife.doing 里');
  assert.ok(prompt.includes('U_周衡不知谁在夜里敲钟。'));
});

test('R1-4｜entryLife.doing 全是 unknown（或为空）时 situation.doing 不出现，也不从旧 input.doing 偷渡', () => {
  const onlyUnknown = entryLife({ doing: [fact('D5_也许正往码头去。', 'unknown')] });
  const { packet } = buildActorPacket({
    actor: ACTOR,
    location: PLACE,
    present: [],
    // 旧 series-beat 曾把全部 entryLife.doing 拼进 input.doing；这条输入不得把 unknown 送回 situation。
    doing: 'D5_也许正往码头去。',
    entryLife: onlyUnknown,
  });

  assert.equal(Object.hasOwn(packet.situation, 'doing'), false, '没有非 unknown 的 entryLife.doing 就不造 situation.doing');
  assert.equal(JSON.stringify(packet.situation).includes('D5_'), false, 'unknown doing 不得经 input.doing 混进 situation');
  assert.deepEqual(packet.entryLife.doing, [{ text: 'D5_也许正往码头去。', basis: 'unknown' }],
    'unknown doing 完整留在 entryLife.doing（带 basis）');
  const { prompt, parsed } = promptOf(packet);
  assert.equal(Object.hasOwn(parsed.situation, 'doing'), false);
  assert.ok(prompt.includes('D5_也许正往码头去。'), 'unknown doing 只留在 entryLife.doing 里给本人');

  const emptyDoing = entryLife({ doing: [], history: [fact('H_仍有历史。')] });
  const empty = buildActorPacket({
    actor: ACTOR, location: PLACE, present: [], doing: '旧路径的 doing 文本', entryLife: emptyDoing,
  }).packet;
  assert.equal(Object.hasOwn(empty.situation, 'doing'), false, 'entryLife.doing 为空时不从 input.doing 补');
  assert.deepEqual(empty.entryLife.history, [{ text: 'H_仍有历史。', basis: 'fixed' }]);
});

test('默认 doing 的 600 上限、省略号与不拆代理对，在过滤 unknown 后仍成立；截断不动 entryLife.doing 原文', () => {
  const exact = entryLife({ doing: [fact('A'.repeat(299), 'fixed'), fact('B'.repeat(300), 'proposal')] });
  const exactPacket = buildActorPacket({ actor: ACTOR, location: PLACE, present: [], entryLife: exact }).packet;
  assert.equal(exactPacket.situation.doing.length, 600);
  assert.equal(exactPacket.situation.doing, `${'A'.repeat(299)}；${'B'.repeat(300)}`);
  assert.equal(exactPacket.situation.doing.includes('…'), false, '恰好 600 不截断');

  const longA = '甲'.repeat(400);
  const longB = '乙'.repeat(400);
  const long = entryLife({
    doing: [fact(longA, 'fixed'), fact(longB, 'proposal'), fact('Z'.repeat(500), 'unknown')],
  });
  const longPacket = buildActorPacket({ actor: ACTOR, location: PLACE, present: [], entryLife: long }).packet;
  assert.equal(longPacket.situation.doing.length, 600);
  assert.equal(longPacket.situation.doing.endsWith('…'), true);
  assert.equal(longPacket.situation.doing.includes('Z'.repeat(10)), false, 'unknown 条目不进 doing，也不占 600 预算');
  assert.deepEqual(longPacket.entryLife.doing, [
    { text: longA, basis: 'fixed' }, { text: longB, basis: 'proposal' }, { text: 'Z'.repeat(500), basis: 'unknown' },
  ], 'doing 原文与依据不因拼接截断而丢失');

  const emoji = '😀'.repeat(400);
  const emojiPacket = buildActorPacket({
    actor: ACTOR, location: PLACE, present: [], entryLife: entryLife({ doing: [fact(emoji, 'fixed')] }),
  }).packet;
  assert.ok(emojiPacket.situation.doing.length <= 600);
  assert.equal(LONE_SURROGATE.test(emojiPacket.situation.doing), false, '截断不得拆开代理对');
  assert.equal(emojiPacket.entryLife.doing[0].text, emoji, '原文不因 situation.doing 截断而丢失');

  // 非 unknown 条目原样连接，不因中间夹着 unknown 而断开。
  const mixed = entryLife({
    doing: [fact('短句一。', 'fixed'), fact('未知的长句'.repeat(100), 'unknown'), fact('短句二。', 'proposal')],
  });
  assert.equal(buildActorPacket({ actor: ACTOR, location: PLACE, present: [], entryLife: mixed }).packet.situation.doing,
    '短句一。；短句二。');
});

/* ------------------------------------------------------------------ */
/* 2. currentDoing：null 清空、字符串覆盖并 clamp 600                     */
/* ------------------------------------------------------------------ */

test('currentDoing：null/空串清空 situation.doing；字符串覆盖 entryLife 并 clamp 到 600；entryLife.doing 始终保留', () => {
  const life = entryLife({
    doing: [fact('D0_周衡正在内柜摊着账册算账。', 'fixed')],
    unknowns: ['U_周衡不知门外动静。'],
  });
  const before = JSON.stringify(life);

  const cleared = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, currentDoing: null,
  }).packet;
  assert.equal(Object.hasOwn(cleared.situation, 'doing'), false, 'null 清空 situation.doing（即使 entryLife.doing 有内容）');
  assert.deepEqual(cleared.entryLife.doing, [{ text: 'D0_周衡正在内柜摊着账册算账。', basis: 'fixed' }],
    'entryLife.doing 是入场当初，仍原样保留');
  assert.equal(cleared.situation.location, '门外', 'location 仍由 input 传入（actor-context 不重算）');
  assert.deepEqual(cleared.situation.present, []);
  const clearedPrompt = promptOf(cleared).prompt;
  const clearedParsed = JSON.parse(clearedPrompt.slice(PROMPT_PREFIX.length));
  assert.equal(Object.hasOwn(clearedParsed.situation, 'doing'), false, '最终 prompt 的 situation 里没有 doing');
  assert.ok(clearedPrompt.includes('D0_周衡正在内柜摊着账册算账。'), '当初的手头事只在 entryLife.doing 里仍然可见');

  for (const empty of ['', '   ', '\t\n']) {
    const packet = buildActorPacket({
      actor: ACTOR, location: '门外', present: [], entryLife: life, currentDoing: empty,
    }).packet;
    assert.equal(Object.hasOwn(packet.situation, 'doing'), false, `空串 ${JSON.stringify(empty)} 等同没有可报 doing`);
    assert.deepEqual(packet.entryLife.doing, [{ text: 'D0_周衡正在内柜摊着账册算账。', basis: 'fixed' }]);
  }

  const overridden = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, currentDoing: '站在门外，反手掩上门。',
  }).packet;
  assert.equal(overridden.situation.doing, '站在门外，反手掩上门。');
  assert.equal(overridden.situation.doing.includes('内柜算账'), false, '字符串覆盖 entryLife 的默认 doing');
  assert.deepEqual(overridden.entryLife.doing, [{ text: 'D0_周衡正在内柜摊着账册算账。', basis: 'fixed' }],
    '入场当初仍留在 entryLife.doing');
  assert.equal(overridden.situation.location, '门外');
  assert.ok(promptOf(overridden).prompt.includes('"doing": "站在门外，反手掩上门。"'));

  // 恰好 600 不截断；超 600 截到 600 以内并带省略号；emoji 不拆代理对。
  const exact600 = '账'.repeat(600);
  assert.equal(buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, currentDoing: exact600,
  }).packet.situation.doing, exact600);
  const tooLong = '账'.repeat(700);
  const clamped = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, currentDoing: tooLong,
  }).packet;
  assert.equal(clamped.situation.doing.length, 600);
  assert.equal(clamped.situation.doing, `${'账'.repeat(599)}…`);
  assert.equal(clamped.entryLife.doing[0].text, 'D0_周衡正在内柜摊着账册算账。', 'currentDoing 的截断不改 entryLife');
  const emoji = '😀'.repeat(400);
  const emojiPacket = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, currentDoing: emoji,
  }).packet;
  assert.ok(emojiPacket.situation.doing.length <= 600);
  assert.equal(LONE_SURROGATE.test(emojiPacket.situation.doing), false, 'currentDoing 截断不得拆开代理对');
  assert.equal(emojiPacket.situation.doing.endsWith('…'), true);

  // currentDoing 只改 situation.doing：不触碰其他字段，也不擅自加 noticedChanges/audible。
  assert.equal(Object.hasOwn(overridden.situation, 'noticedChanges'), false);
  assert.equal(Object.hasOwn(overridden.situation, 'audible'), false);
  assert.deepEqual(overridden.entryLife.unknowns, ['U_周衡不知门外动静。']);
  assert.equal(JSON.stringify(life), before, '不修改调用方输入');
});

/* ------------------------------------------------------------------ */
/* 3. noticedChanges / audible：白名单逐项复制                            */
/* ------------------------------------------------------------------ */

test('noticedChanges：非空才出现；只按 actor/from/to 白名单逐项复制成新数组/新对象；空数组不出现', () => {
  const life = entryLife({ doing: [fact('D_周衡正在内柜摊着账册算账。')] });
  const noticed = [
    { actor: ACTOR, from: '内柜', to: '门外', basis: '本拍：周衡→周衡 saw', noticedBy: [OTHER], note: 'LEAK_NOTICE_NOTE' },
    { actor: OTHER, from: '外间', to: '柜台旁', reach: 'LEAK_REACH' },
  ];
  const built = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, noticedChanges: noticed,
  }).packet;

  assert.deepEqual(built.situation.noticedChanges, [
    { actor: ACTOR, from: '内柜', to: '门外' },
    { actor: OTHER, from: '外间', to: '柜台旁' },
  ], '只保留 actor/from/to，保持原顺序；basis/noticedBy/note/reach 全部剥掉');
  for (const item of built.situation.noticedChanges) {
    assert.deepEqual(Object.keys(item).sort(), ['actor', 'from', 'to']);
  }

  const situationJson = JSON.stringify(built.situation);
  for (const leak of ['LEAK_NOTICE_NOTE', 'LEAK_REACH', 'noticedBy', '"basis"']) {
    assert.equal(situationJson.includes(leak), false, `situation.noticedChanges 不得带 ${leak}`);
  }
  const prompt = promptOf(built).prompt;
  assert.equal(prompt.includes('LEAK_NOTICE_NOTE'), false);
  assert.equal(prompt.includes('noticedBy'), false);

  // 新数组/新对象：装配后改输入，不影响已生成的包。
  assert.notEqual(built.situation.noticedChanges, noticed);
  assert.notEqual(built.situation.noticedChanges[0], noticed[0]);
  noticed.push({ actor: THIRD, from: '甲地', to: '乙地' });
  noticed[0].to = '被改过';
  assert.deepEqual(built.situation.noticedChanges, [
    { actor: ACTOR, from: '内柜', to: '门外' },
    { actor: OTHER, from: '外间', to: '柜台旁' },
  ], '装配后改输入不影响已生成的包');

  // 空数组 = 没有注意到的变化 → 字段不出现。
  const empty = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, noticedChanges: [],
  }).packet;
  assert.equal(Object.hasOwn(empty.situation, 'noticedChanges'), false, 'noticedChanges 为空时不出现');
  const emptyPrompt = actorPrompt(empty);
  assert.equal(JSON.parse(emptyPrompt.slice(PROMPT_PREFIX.length)).situation.noticedChanges, undefined);
  // 说明文字（ENTRY_LIFE_NOTE）可能提到 noticedChanges 这个字段名；这里只查 situation 的 JSON。
  assert.equal(JSON.stringify(empty.situation).includes('noticedChanges'), false);

  // 半坏的行不投；合法行照投（白名单逐项）。
  const partial = buildActorPacket({
    actor: ACTOR,
    location: '门外',
    present: [],
    entryLife: life,
    noticedChanges: [
      { actor: ACTOR, from: '内柜', to: '门外', extra: 'LEAK_PARTIAL' },
      { actor: ACTOR, from: '内柜' },
      null,
      { actor: ACTOR, from: 7, to: '门外' },
    ],
  }).packet;
  assert.deepEqual(partial.situation.noticedChanges, [{ actor: ACTOR, from: '内柜', to: '门外' }]);
  assert.equal(JSON.stringify(partial.situation).includes('LEAK_PARTIAL'), false);
});

test('audible：给了就出现（空数组=此刻听不见任何人）；逐项复制成新数组；未给不出现', () => {
  const life = entryLife({ doing: [fact('D_周衡正在内柜摊着账册算账。')] });
  const input = [OTHER, THIRD];
  const built = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, audible: input,
  }).packet;

  assert.deepEqual(built.situation.audible, [OTHER, THIRD]);
  assert.notEqual(built.situation.audible, input, '必须是新数组');
  input.push(ACTOR);
  input[0] = '被改过';
  assert.deepEqual(built.situation.audible, [OTHER, THIRD], '新数组副本：装配后改输入不影响包');
  assert.deepEqual(Object.keys(built.situation).sort(), ['audible', 'doing', 'location', 'present']);

  const silent = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, audible: [],
  }).packet;
  assert.equal(Object.hasOwn(silent.situation, 'audible'), true, 'audible=[] 与未给不同：必须出现');
  assert.deepEqual(silent.situation.audible, []);
  assert.ok(actorPrompt(silent).includes('"audible": []'));

  const omitted = buildActorPacket({ actor: ACTOR, location: '门外', present: [], entryLife: life }).packet;
  assert.equal(Object.hasOwn(omitted.situation, 'audible'), false, '未给 audible 不出现');
  // 说明文字（ENTRY_LIFE_NOTE）可能提到 audible 这个字段名；这里只查 situation 的 JSON。
  assert.equal(JSON.stringify(omitted.situation).includes('audible'), false);

  // 只留合法姓名；坏项不投，合法项按原顺序复制。
  const filtered = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: life, audible: [OTHER, 42, '', null, THIRD],
  }).packet;
  assert.deepEqual(filtered.situation.audible, [OTHER, THIRD]);
});

/* ------------------------------------------------------------------ */
/* 4. 出现范围：合法 entry 路径才出现；旧路径逐字段不变                    */
/* ------------------------------------------------------------------ */

test('变化字段只在合法 entry 路径出现：坏 entryLife 或旧无 entry 路径都不出现', () => {
  const bad = entryLife({ doing: [fact('D_坏包不该出现。')] });
  delete bad.note;
  const built = buildActorPacket({
    actor: ACTOR,
    location: '门外',
    present: [],
    entryLife: bad,
    currentDoing: '此刻正在门外。',
    noticedChanges: [{ actor: ACTOR, from: '内柜', to: '门外' }],
    audible: [OTHER],
  }).packet;

  assert.equal(Object.hasOwn(built, 'entryLife'), false, '坏 entryLife 整份不采信（原有规则）');
  assert.equal(Object.hasOwn(built.situation, 'doing'), false, '坏 entryLife 不得半投 currentDoing');
  assert.equal(Object.hasOwn(built.situation, 'noticedChanges'), false);
  assert.equal(Object.hasOwn(built.situation, 'audible'), false);
  const prompt = actorPrompt(built);
  for (const leaked of ['D_坏包不该出现。', '此刻正在门外。', 'noticedChanges', 'audible']) {
    assert.equal(prompt.includes(leaked), false, `坏 entry 路径不得出现 ${leaked}`);
  }
});

test('旧无 entry 路径逐字段不变：键序/JSON 原样；currentDoing/noticedChanges/audible 不侵入', () => {
  const oldInput = {
    actor: '甲',
    location: '渡口',
    present: ['乙'],
    doing: '整理绳索',
    knowledge: [
      { text: '甲记得小时候落过水。', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
      { text: '不应出现的保留记忆', acquisition: 'witnessed', withheld: 'reserved' },
    ],
    relationships: [{ direction: 'self', person: '乙', change: '更信任' }],
    priorHeard: [{ timing: '先前', from: '乙', fragment: '旧时传闻' }],
    priorSaid: [{ timing: '先前', text: '旧时自己说过' }],
    perceptions: [{ holder: '甲', channel: 'heard', fragment: '乙咳了一声', basis: '同处一室' }],
    ownOutward: [{ holder: '甲', kind: 'speak', text: '甲开口说了一句话' }, { holder: '乙', kind: 'speak', text: '别人的话' }],
  };
  const built = buildActorPacket(oldInput);
  const expected = {
    version: 1,
    actor: '甲',
    situation: { location: '渡口', present: ['乙'], doing: '整理绳索' },
    memories: [{ text: '甲记得小时候落过水。', channel: 'witnessed', belief: 'believes', memory: 'remembers' }],
    relationships: [{ direction: 'self', person: '乙', change: '更信任' }],
    priorHeard: [{ from: '乙', timing: '先前', fragment: '旧时传闻' }],
    priorSaid: [{ timing: '先前', text: '旧时自己说过' }],
    perceived: [{ channel: 'heard', fragment: '乙咳了一声' }],
    ownOutward: { note: OLD_OUTWARD_NOTE, items: [{ kind: 'said', text: '甲开口说了一句话' }] },
  };
  assert.deepEqual(built.packet, expected);
  assert.deepEqual(Object.keys(built.packet), [
    'version', 'actor', 'situation', 'memories', 'relationships', 'priorHeard', 'priorSaid', 'perceived', 'ownOutward',
  ]);
  assert.equal(JSON.stringify(built.packet), JSON.stringify(expected), '旧输出 JSON 逐字不变（含键序）');
  assert.equal(Object.hasOwn(built.packet, 'entryLife'), false);
  assert.equal(Object.hasOwn(built.packet.situation, 'doing'), true);
  for (const key of ['noticedChanges', 'audible']) {
    assert.equal(Object.hasOwn(built.packet.situation, key), false);
  }

  // 即使调用方误传新字段，旧路径（无 entryLife）也不出现它们，doing 也不被 currentDoing 改掉。
  const withNew = buildActorPacket({
    ...oldInput,
    currentDoing: '新路径的此刻 doing',
    noticedChanges: [{ actor: '甲', from: '渡口', to: '门外' }],
    audible: ['乙'],
  });
  assert.equal(JSON.stringify(withNew.packet), JSON.stringify(built.packet), '旧无 entry 路径不因新字段而改变');
  for (const key of ['noticedChanges', 'audible', 'currentDoing']) {
    assert.equal(Object.hasOwn(withNew.packet.situation, key), false);
  }

  // 最简旧输入：没有 doing 就不造 doing；没有 entryLife 就不造 entryLife。
  const bare = buildActorPacket({ actor: '甲', location: '渡口', present: [] });
  assert.equal(
    JSON.stringify(bare.packet),
    '{"version":1,"actor":"甲","situation":{"location":"渡口","present":[]},"memories":[],"relationships":[],"perceived":[]}',
  );
  assert.equal(Object.hasOwn(bare.packet, 'entryLife'), false);
  assert.equal(Object.hasOwn(bare.packet.situation, 'doing'), false);

  // 旧路径的 input.doing 原样保留，不套 entry 的 600 clamp。
  const longOld = '旧'.repeat(700);
  assert.equal(buildActorPacket({ actor: '甲', location: '渡口', present: [], doing: longOld }).packet.situation.doing, longOld);
});

/* ------------------------------------------------------------------ */
/* 5. 完整 prompt/packet 证据（R1-4 正例）                               */
/* ------------------------------------------------------------------ */

test('完整 prompt/packet 证据（R1-4 正例）：unknowns 只给本人；rumor/半听/real-world/家里话原样保留；unknown doing 只在 entryLife', () => {
  const HALF_REAL = 'S_A1_听过半句书外掌故：车到山前必有路。';
  const FAMILY_SAYING = 'S_A2_家里老人说：夜里有人叫门，先别应声。';
  const RUMOR = 'S_A3_渡口人说河神夜里要收人。';

  const aLife = entryLife({
    history: [fact('H_A_周衡十二岁随船，在渡口落过水。')],
    feelings: [fact('F_A_周衡先前心里发紧，不想再欠人情。', 'proposal')],
    plans: [fact('P_A_周衡原打算天亮离岸。', 'unknown')],
    doing: [
      fact('D_A1_周衡正在内柜摊着账册算账。', 'fixed'),
      fact('D_A2_周衡手边放着一盏灯。', 'proposal'),
      fact('D_A3_周衡也许已让伙计先走。', 'unknown'),
    ],
    sayings: [
      { ...saying(HALF_REAL, { basis: 'rumor', heard: 'half', origin: 'real-world', belief: 'doubts' }), quote: 'QUOTE_LEAK_A1' },
      {
        ...saying(FAMILY_SAYING, {
          basis: 'fixed', heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: true, belief: 'believes',
        }),
        quote: 'QUOTE_LEAK_A2',
      },
      { ...saying(RUMOR, { basis: 'rumor', heard: 'whole', origin: 'in-world', belief: 'rejects' }), quote: 'QUOTE_LEAK_A3' },
    ],
    obligations: [
      {
        ...obligation('O_A1_周衡欠白露三文钱。', { basis: 'fixed', debtKind: 'debt', role: 'debtor', counterparty: OTHER, status: 'open' }),
        quote: 'QUOTE_LEAK_A4',
      },
      obligation('O_A2_周衡答应替老掌柜看灯。', {
        basis: 'proposal', debtKind: 'promise', role: 'promisor', counterparty: THIRD, status: 'claimed',
      }),
    ],
    unknowns: ['U_A1_周衡不知谁在夜里敲钟。', 'U_A2_周衡不知白露为何不肯离岸。'],
  });
  aLife.owner = 'OWNER_LEAK_A';
  aLife.reserved = ['RESERVED_LEAK_A'];
  aLife.locked = ['LOCKED_LEAK_A'];
  aLife.sourcePath = 'PATH_LEAK_A.md';
  aLife.authorComment = 'AUTHOR_LEAK_A';
  aLife.history[0].quote = 'QUOTE_LEAK_H';
  aLife.doing[0].quote = 'QUOTE_LEAK_D';

  const bLife = entryLife({
    history: [fact('H_B_白露跟祖母学过认药。')],
    doing: [fact('D_B1_白露正把药包收进袖子。')],
    sayings: [saying('S_B1_白露听过一句：欠债还钱，天经地义。', { basis: 'rumor', heard: 'whole', origin: 'in-world' })],
    unknowns: ['U_B1_白露不知周衡为何总躲着老掌柜。'],
  });
  bLife.reserved = ['RESERVED_LEAK_B'];

  const cLife = entryLife({
    doing: [fact('D_C1_老掌柜正在擦柜台。')],
    unknowns: ['U_C1_老掌柜不知账册里少了哪一页。'],
  });

  deepFreeze(aLife);
  deepFreeze(bLife);
  deepFreeze(cLife);

  const a = buildActorPacket({ actor: ACTOR, location: '内柜', present: [OTHER, THIRD], entryLife: aLife }).packet;
  const b = buildActorPacket({ actor: OTHER, location: '内柜', present: [ACTOR, THIRD], entryLife: bLife }).packet;
  const c = buildActorPacket({ actor: THIRD, location: '内柜', present: [ACTOR, OTHER], entryLife: cLife }).packet;

  const ap = promptOf(a);
  const bp = promptOf(b);
  const cp = promptOf(c);

  // 甲的未知/存疑只给甲；乙、丙的 prompt 里一个字都没有。
  for (const own of ['U_A1_周衡不知谁在夜里敲钟。', 'U_A2_周衡不知白露为何不肯离岸。', 'D_A3_周衡也许已让伙计先走。']) {
    assert.ok(ap.prompt.includes(own), `甲的 prompt 必须含本人的 ${own}`);
    assert.equal(bp.prompt.includes(own), false, `乙的 prompt 不得含甲的 ${own}`);
    assert.equal(cp.prompt.includes(own), false, `丙的 prompt 不得含甲的 ${own}`);
  }
  assert.deepEqual(ap.parsed.entryLife.unknowns, ['U_A1_周衡不知谁在夜里敲钟。', 'U_A2_周衡不知白露为何不肯离岸。']);
  assert.ok(bp.prompt.includes('U_B1_白露不知周衡为何总躲着老掌柜。'));
  assert.equal(ap.prompt.includes('U_B1_'), false);
  assert.equal(cp.prompt.includes('U_B1_'), false);
  assert.ok(cp.prompt.includes('U_C1_老掌柜不知账册里少了哪一页。'));
  assert.equal(ap.prompt.includes('U_C1_'), false);
  assert.equal(bp.prompt.includes('U_C1_'), false);

  // unknown doing 不进 situation.doing，但仍原样在 entryLife.doing（带 basis）；fix/proposal 进 situation.doing。
  assert.equal(ap.parsed.situation.doing, 'D_A1_周衡正在内柜摊着账册算账。；D_A2_周衡手边放着一盏灯。');
  assert.deepEqual(ap.parsed.entryLife.doing, [
    { text: 'D_A1_周衡正在内柜摊着账册算账。', basis: 'fixed' },
    { text: 'D_A2_周衡手边放着一盏灯。', basis: 'proposal' },
    { text: 'D_A3_周衡也许已让伙计先走。', basis: 'unknown' },
  ]);
  assert.equal(ap.prompt.includes('"doing": "D_A1_周衡正在内柜摊着账册算账。；D_A2_周衡手边放着一盏灯。"'), true);

  // 说法的属性一个不丢：半听书外掌故、家里话、本地传闻原样进本人材料。
  assert.deepEqual(ap.parsed.entryLife.sayings, [
    { text: HALF_REAL, basis: 'rumor', heard: 'half', origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'doubts' },
    { text: FAMILY_SAYING, basis: 'fixed', heard: 'whole', origin: 'in-world', sourceKnown: true, meaningKnown: true, belief: 'believes' },
    { text: RUMOR, basis: 'rumor', heard: 'whole', origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'rejects' },
  ]);
  for (const piece of [
    HALF_REAL, FAMILY_SAYING, RUMOR,
    '"heard": "half"', '"origin": "real-world"', '"sourceKnown": false', '"meaningKnown": false', '"belief": "doubts"',
    '"belief": "believes"', '"belief": "rejects"', '"origin": "in-world"',
  ]) {
    assert.ok(ap.prompt.includes(piece), `甲 prompt 缺：${piece}`);
  }

  // 欠付/承诺方向原样，不得说反。
  assert.deepEqual(ap.parsed.entryLife.obligations, [
    { text: 'O_A1_周衡欠白露三文钱。', basis: 'fixed', debtKind: 'debt', role: 'debtor', counterparty: OTHER, status: 'open' },
    { text: 'O_A2_周衡答应替老掌柜看灯。', basis: 'proposal', debtKind: 'promise', role: 'promisor', counterparty: THIRD, status: 'claimed' },
  ]);
  for (const piece of [
    '"debtKind": "debt"', '"role": "debtor"', '"counterparty": "白露"', '"status": "open"',
    '"debtKind": "promise"', '"role": "promisor"', '"counterparty": "老掌柜"', '"status": "claimed"',
  ]) {
    assert.ok(ap.prompt.includes(piece), `甲 prompt 缺：${piece}`);
  }

  // 说明仍带全部旧关键词（若上游追加“此刻/当初”澄清，只许多不许少）。
  assert.equal(ap.parsed.entryLife.note, ENTRY_LIFE_NOTE);
  for (const piece of [
    'history 是你本人的经历', 'feelings、plans 是你先前的情绪和打算', '不等于已经做成',
    'doing 是你入场时手头正在做的事', '不等于必须继续', 'sayings 只是你听过的说法或典故',
    '读过原书', '知道出处', '懂得隐意', 'origin=real-world 是书外掌故，不是本世界已发生的历史',
    'obligations 的 debtKind', 'role', 'counterparty', 'status', '不得说反或换人',
    'basis=fixed 仅指材料已定', 'proposal 是经作者本场确认的提议、不是既有史实', 'rumor 未经核实',
    'unknown 不得自行补全', 'perceived 才是本拍之前现场实际听见、看见的片段',
    '未列出的不要当作你经历过或听说过',
  ]) {
    assert.ok(ap.parsed.entryLife.note.includes(piece), `ENTRY_LIFE_NOTE 缺旧关键词：${piece}`);
  }

  // quote/owner/reserved/locked/作者点评/来源路径一律不进最终 prompt 与 packet。
  for (const { prompt } of [ap, bp, cp]) {
    for (const leak of [
      'QUOTE_LEAK', 'OWNER_LEAK', 'RESERVED_LEAK', 'LOCKED_LEAK', 'PATH_LEAK', 'AUTHOR_LEAK',
    ]) {
      assert.equal(prompt.includes(leak), false, `最终 prompt 泄漏了 ${leak}`);
    }
    assert.equal(prompt.includes('"quote"'), false, 'quote 不得进材料包');
  }
  assert.equal(JSON.stringify(a).includes('QUOTE_LEAK'), false);
  assert.equal(Object.hasOwn(a.entryLife, 'owner'), false);
  assert.equal(Object.hasOwn(a.entryLife, 'reserved'), false);
  assert.equal(Object.hasOwn(a.entryLife, 'sourcePath'), false);
});

/* ------------------------------------------------------------------ */
/* 6. 变化后的三份最终 prompt：按人分离、未注意者看不到变化               */
/* ------------------------------------------------------------------ */

test('变化后三份最终 prompt：noticedChanges/audible 按人进 situation；未注意者看不到变化；当前 doing 与入场当初分开', () => {
  const doingA = 'D_A1_周衡正在内柜摊着账册算账。';
  const aLife = entryLife({ doing: [fact(doingA)], unknowns: ['U_A1_周衡不知谁在夜里敲钟。'] });
  const bLife = entryLife({
    doing: [fact('D_B1_白露正把药包收进袖子。')],
    unknowns: ['U_B1_白露不知周衡为何总躲着老掌柜。'],
  });
  const cLife = entryLife({
    doing: [fact('D_C1_老掌柜正在擦柜台。')],
    unknowns: ['U_C1_老掌柜不知账册里少了哪一页。'],
  });

  const notice = {
    actor: ACTOR,
    from: '内柜',
    to: '门外',
    basis: '本拍：周衡→白露 saw',
    noticedBy: [OTHER],
    reach: 'LEAK_NOTICE_REACH',
    privateNote: 'LEAK_NOTICE_NOTE',
  };

  const a = buildActorPacket({
    actor: ACTOR, location: '门外', present: [], entryLife: aLife,
    currentDoing: '站在门外，反手掩上门。',
    noticedChanges: [notice],
    audible: [OTHER],
  }).packet;
  const b = buildActorPacket({
    actor: OTHER, location: '内柜', present: [THIRD], entryLife: bLife,
    noticedChanges: [notice],
    audible: [ACTOR, THIRD],
  }).packet;
  const c = buildActorPacket({
    actor: THIRD, location: '内柜', present: [ACTOR, OTHER], entryLife: cLife,
    noticedChanges: [],
    audible: [ACTOR, OTHER],
  }).packet;

  const ap = promptOf(a);
  const bp = promptOf(b);
  const cp = promptOf(c);

  // 甲：此刻 doing 覆盖；当初手头事仍在 entryLife.doing；注意到的变化与可听者出现。
  assert.deepEqual(ap.parsed.situation, {
    location: '门外',
    present: [],
    doing: '站在门外，反手掩上门。',
    noticedChanges: [{ actor: ACTOR, from: '内柜', to: '门外' }],
    audible: [OTHER],
  });
  assert.deepEqual(ap.parsed.entryLife.doing, [{ text: doingA, basis: 'fixed' }], '入场当初仍保留在 entryLife.doing');
  assert.ok(ap.prompt.includes('"doing": "站在门外，反手掩上门。"'));
  assert.ok(ap.prompt.includes(doingA), '当初的手头事仍只在 entryLife.doing 里');
  assert.ok(ap.prompt.includes('"noticedChanges"'));
  assert.ok(ap.prompt.includes('"audible"'));

  // 乙：看见了同一变化；present/location 由上层 input 给（actor-context 不重算）。
  assert.deepEqual(bp.parsed.situation.noticedChanges, [{ actor: ACTOR, from: '内柜', to: '门外' }]);
  assert.deepEqual(bp.parsed.situation.audible, [ACTOR, THIRD]);
  assert.equal(bp.parsed.situation.location, '内柜');
  assert.deepEqual(bp.parsed.situation.present, [THIRD]);
  assert.equal(bp.parsed.situation.doing, 'D_B1_白露正把药包收进袖子。');

  // 丙：没注意到变化 → 没有 noticedChanges；不得在 prompt 里看到变化内容/依据/别人注意到。
  assert.equal(Object.hasOwn(cp.parsed.situation, 'noticedChanges'), false, '未注意者的 situation 不出现 noticedChanges');
  assert.deepEqual(cp.parsed.situation.audible, [ACTOR, OTHER], 'audible 仍按上层给出的可听范围');
  assert.equal(cp.parsed.situation.location, '内柜');
  assert.deepEqual(cp.parsed.situation.present, [ACTOR, OTHER], 'present 仍由 input 提供，不在 actor-context 重算');
  assert.equal(cp.prompt.includes('门外'), false, '未注意者不得得知甲已到门外');
  assert.equal(cp.prompt.includes('"noticedChanges"'), false);
  for (const leak of ['LEAK_NOTICE_REACH', 'LEAK_NOTICE_NOTE', '本拍：周衡→白露 saw']) {
    assert.equal(cp.prompt.includes(leak), false, `未注意者 prompt 不得含 ${leak}`);
  }

  // 丙仍然只拿到自己的 unknown；甲、乙的 unknown 不在丙包里。
  assert.ok(cp.prompt.includes('U_C1_老掌柜不知账册里少了哪一页。'));
  assert.equal(cp.prompt.includes('U_A1_'), false);
  assert.equal(cp.prompt.includes('U_B1_'), false);
  assert.equal(ap.prompt.includes('U_B1_'), false);
  assert.equal(ap.prompt.includes('U_C1_'), false);
  assert.equal(bp.prompt.includes('U_A1_'), false);
  assert.equal(bp.prompt.includes('U_C1_'), false);

  // 变化依据/别人的注意名单/私注绝不进任何最终 prompt。
  for (const { prompt } of [ap, bp, cp]) {
    for (const leak of ['LEAK_NOTICE_REACH', 'LEAK_NOTICE_NOTE', 'noticedBy', '本拍：周衡→白露 saw']) {
      assert.equal(prompt.includes(leak), false, `最终 prompt 泄漏了 ${leak}`);
    }
  }
  assert.deepEqual(Object.keys(ap.parsed.situation.noticedChanges[0]).sort(), ['actor', 'from', 'to']);
});
