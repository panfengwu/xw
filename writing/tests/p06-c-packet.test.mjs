/**
 * 并行 06 · C 线（本人材料）：绑定首拍材料包里的 priorActions 白名单组装。
 *
 * 黑盒测试：只从真实编译产物 `../dist/domain/actor-context.js` 组装材料包并走真实
 * `buildActorPacket → actorPrompt → packetOf`；046b 的 `projectTrialActions` 用来生成
 * 真实逐人投影。全部使用自造的合成编号、姓名与动作片段；不读任务附件、真实作品、
 * 账号、路径或日志，不写盘、不联网、不调用模型。
 *
 * priorActions 只表示主笔在本人那一版保留的动作与所见，不表示动作完成、现实发生、
 * 人物感受或世界后果；本场 perceived 与旧 priorScene 各自保持原规则。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { parseTrialActions, projectTrialActions } from '../dist/domain/trial-actions.js';
import { packetOf } from './support/fake-actor-runtime.mjs';

// ---- 本测试自用的合成人物与动作（不来自真实作品或任务附件） ----
const DOER = '甲一';
const NAMED = '乙二';
const ANON = '丙三';
const OTHER = '丁四';
const ABSENT = '己六';

const ACT_POUR = '动-10 提起铜壶，停在杯口上方';
const FRAG_HALF = '动-10 提起铜壶';
const FRAG_MID = '停在杯口上方';
const ACT_SECOND = '动-11 把灯芯拨亮，又移开灯罩';
const FRAG_SECOND = '动-11 把灯芯拨亮';
const ACT_THIRD = '动-12 把门帘掀起一角';
const OTHER_ACT = '动-13 把窗扇推开一条缝';
const OTHER_FRAG = '动-13 把窗扇';
const FOURTH_ACT = '动-14 把灯罩移开';
const FOURTH_FRAG = '动-14 把灯罩';
const SAME_TALK = '同一句旧话在本场再次出现';
const ACTION_ONLY = '动-40 只属于动作桶的原文';

const PREFIX = '只反应眼前这一拍。仅使用下面的本角色材料：\n';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

function baseInput(actor = DOER, extra = {}) {
  return {
    actor,
    location: '渡口',
    present: actor === NAMED ? [DOER] : [NAMED],
    ...extra,
  };
}

/** 真实 buildActorPacket → actorPrompt → packetOf。 */
function runPacket(input) {
  const built = buildActorPacket(input);
  const prompt = actorPrompt(built.packet);
  const packet = packetOf({ actor: input.actor, prompt });
  return { built, prompt, packet };
}

function withoutPriorActions(input) {
  const copy = { ...input };
  delete copy.priorActions;
  return copy;
}

/**
 * 删除唯一新增字段后，提示必须与“同一输入、没有新桶”严格相同。
 * 用真实请求里的后半个 JSON 反解材料包，删掉 priorActions 后再拼回提示比较。
 */
function assertRemovalIsStrictlyOld(input) {
  const withActions = runPacket(input);
  assert.equal(Object.hasOwn(withActions.packet, 'priorActions'), true, '新增字段应先出现');
  const old = runPacket(withoutPriorActions(input));
  assert.equal(Object.hasOwn(old.packet, 'priorActions'), false, '同输入无新桶不得出现 priorActions');
  assert.equal(old.prompt.includes('priorActions'), false, '旧提示不得夹带新字段名');
  const removed = JSON.parse(JSON.stringify(withActions.packet));
  delete removed.priorActions;
  assert.deepEqual(removed, old.packet, '只删除 priorActions 后，材料包应与无新桶逐项一致');
  assert.equal(actorPrompt(removed), old.prompt, '删除唯一新增字段后，提示应与同输入无新桶严格相同');
  return { withActions, old };
}

/* ------------------------------------------------------------------ */
/* C-01 无项：旧材料包与请求逐字不变；空双桶同样整个省略              */
/* ------------------------------------------------------------------ */

const OLD_INPUT = {
  actor: DOER,
  location: '渡口',
  doing: '两只空桶搁在脚边',
  present: [NAMED],
  knowledge: [
    { text: '甲一记得自己一早挑了两趟水。', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
  ],
  relationships: [
    { direction: 'self', person: NAMED, change: '他更信乙二当面说的话', cause: '乙二当面改了口' },
  ],
  priorScene: {
    said: [{ text: SAME_TALK }, { text: SAME_TALK }, { text: '旧话-另一句' }],
    heard: [
      { channel: 'heard', fragment: SAME_TALK },
      { channel: 'heard', fragment: SAME_TALK },
      { channel: 'half_heard', fragment: SAME_TALK },
    ],
  },
  perceptions: [
    { holder: DOER, channel: 'heard', fragment: SAME_TALK, basis: '当面听见' },
  ],
};

const OLD_PACKET = {
  version: 1,
  actor: DOER,
  situation: { location: '渡口', present: [NAMED], doing: '两只空桶搁在脚边' },
  memories: [
    { text: '甲一记得自己一早挑了两趟水。', channel: 'witnessed', belief: 'believes', memory: 'remembers' },
  ],
  relationships: [
    { direction: 'self', person: NAMED, change: '他更信乙二当面说的话', cause: '乙二当面改了口' },
  ],
  priorScene: {
    said: [{ text: SAME_TALK, times: 2 }, { text: '旧话-另一句', times: 1 }],
    heard: [
      { channel: 'heard', fragment: SAME_TALK, times: 2 },
      { channel: 'half_heard', fragment: SAME_TALK, times: 1 },
    ],
  },
  perceived: [{ channel: 'heard', fragment: SAME_TALK }],
};

test('C-01 无项：没有 priorActions 时旧材料包与请求逐字不变，空双桶同样省略', () => {
  const { prompt, packet } = runPacket(OLD_INPUT);
  assert.equal(prompt, PREFIX + JSON.stringify(OLD_PACKET, null, 2), '无新字段时最终提示须与 046b 旧形状逐字一致');
  assert.deepEqual(packet, OLD_PACKET);
  assert.equal(Object.hasOwn(packet, 'priorActions'), false);
  assert.equal(prompt.includes('priorActions'), false);
  assert.equal(Object.hasOwn(OLD_PACKET, 'priorActions'), false);

  const emptyBuckets = runPacket({ ...OLD_INPUT, priorActions: { did: [], saw: [] } });
  assert.equal(emptyBuckets.prompt, prompt, '两桶皆空须与没有新字段逐字相同');
  assert.equal(Object.hasOwn(emptyBuckets.packet, 'priorActions'), false, '两桶皆空省略整个 priorActions');
  assert.deepEqual(emptyBuckets.packet, OLD_PACKET);
});

/* ------------------------------------------------------------------ */
/* C-02 仅做：did 原样成桶，saw 空数组仍出现                           */
/* ------------------------------------------------------------------ */

test('C-02 仅做：did 按原文与顺序进入，saw 空数组仍出现，旧材料不变', () => {
  const input = baseInput(DOER, {
    priorScene: { said: [{ text: '旧说-只做对照' }], heard: [] },
    priorActions: { did: [{ text: ACT_POUR }, { text: ACT_SECOND }], saw: [] },
  });
  const { packet, prompt } = runPacket(input);
  assert.deepEqual(packet.priorActions, {
    did: [{ text: ACT_POUR }, { text: ACT_SECOND }],
    saw: [],
  });
  assert.deepEqual(Object.keys(packet.priorActions), ['did', 'saw'], '只要有一项，did 与 saw 两个数组键都要有');
  assert.deepEqual(Object.keys(packet.priorActions.did[0]), ['text']);
  assert.equal(Array.isArray(packet.priorActions.saw), true);
  assert.equal(packet.priorActions.saw.length, 0);
  assert.equal(JSON.stringify(packet.priorActions).includes('recognizedFrom'), false, '仅做不带认源');
  assert.deepEqual(packet.priorScene, { said: [{ text: '旧说-只做对照', times: 1 }], heard: [] });
  assert.deepEqual(packet.perceived, []);
  assert.equal(prompt.includes('"priorActions"'), true);
  assertRemovalIsStrictlyOld(input);
});

/* ------------------------------------------------------------------ */
/* C-03 仅见：did 空数组仍出现；匿名不补来源；不补动作全貌            */
/* ------------------------------------------------------------------ */

test('C-03 仅见：did 空数组仍出现，匿名所见不补 recognizedFrom，不补动作全貌', () => {
  const input = baseInput(DOER, {
    priorActions: {
      did: [],
      saw: [
        { fragment: FRAG_HALF, recognizedFrom: NAMED },
        { fragment: FRAG_MID },
      ],
    },
  });
  const { packet, prompt } = runPacket(input);
  assert.deepEqual(packet.priorActions, {
    did: [],
    saw: [
      { fragment: FRAG_HALF, recognizedFrom: NAMED },
      { fragment: FRAG_MID },
    ],
  });
  assert.deepEqual(Object.keys(packet.priorActions), ['did', 'saw']);
  assert.equal(Array.isArray(packet.priorActions.did), true);
  assert.equal(packet.priorActions.did.length, 0);
  assert.deepEqual(Object.keys(packet.priorActions.saw[0]), ['fragment', 'recognizedFrom']);
  assert.deepEqual(Object.keys(packet.priorActions.saw[1]), ['fragment']);
  assert.equal(Object.hasOwn(packet.priorActions.saw[1], 'recognizedFrom'), false, '匿名所见不得补认源键');
  assert.equal(JSON.stringify(packet.priorActions).includes(ACT_POUR), false, '不得补动作全貌');
  assert.equal(JSON.stringify(packet.priorActions).includes('holder'), false);
  assert.equal(JSON.stringify(packet.priorActions).includes('actor'), false);
  assert.equal(prompt.includes('"priorActions"'), true);
  assertRemovalIsStrictlyOld(input);
});

/* ------------------------------------------------------------------ */
/* C-04 两桶都有：各自保序，不拼全局先后，不串桶                      */
/* ------------------------------------------------------------------ */

test('C-04 两桶都有：did/saw 各自保序，不拼全局先后，不互相串桶', () => {
  const input = baseInput(DOER, {
    priorScene: {
      said: [{ text: '旧说-两桶对照' }, { text: '旧说-两桶对照' }],
      heard: [{ channel: 'heard', fragment: '旧听-两桶对照' }],
    },
    priorActions: {
      did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
      saw: [
        { fragment: FRAG_SECOND, recognizedFrom: NAMED },
        { fragment: OTHER_FRAG },
        { fragment: FOURTH_FRAG, recognizedFrom: OTHER },
      ],
    },
  });
  const { packet } = runPacket(input);
  assert.deepEqual(packet.priorActions, {
    did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
    saw: [
      { fragment: FRAG_SECOND, recognizedFrom: NAMED },
      { fragment: OTHER_FRAG },
      { fragment: FOURTH_FRAG, recognizedFrom: OTHER },
    ],
  });
  assert.deepEqual(packet.priorActions.did.map(item => item.text), [ACT_POUR, ACT_THIRD], 'did 按条目顺序');
  assert.deepEqual(packet.priorActions.saw.map(item => item.fragment), [FRAG_SECOND, OTHER_FRAG, FOURTH_FRAG], 'saw 按保留顺序');
  assert.deepEqual(packet.priorScene, {
    said: [{ text: '旧说-两桶对照', times: 2 }],
    heard: [{ channel: 'heard', fragment: '旧听-两桶对照', times: 1 }],
  }, '旧说听仍按原规则计数，不被动作吞掉或改写');

  const didJson = JSON.stringify(packet.priorActions.did);
  const sawJson = JSON.stringify(packet.priorActions.saw);
  assert.equal(didJson.includes(FRAG_SECOND), false, '所见片段不得混入 did');
  assert.equal(didJson.includes(ACT_SECOND), false, '别人的动作正文不得混入 did');
  assert.equal(sawJson.includes(ACT_POUR), false, '本人动作原文不得混入 saw');
  assert.equal(sawJson.includes(ACT_SECOND), false, 'saw 不得补动作全貌');
  assert.equal(sawJson.includes('又移开灯罩'), false, 'saw 不得补未见的后半段');
  assert.equal(sawJson.includes(ACT_THIRD), false);
  assert.equal(JSON.stringify(packet).includes('又移开灯罩'), false, '整包不得出现未保留的后半段');
  assertRemovalIsStrictlyOld(input);
});

/* ------------------------------------------------------------------ */
/* C-05 同字两次：同文两项保留两行，不去重、不计数                    */
/* ------------------------------------------------------------------ */

const SAME_ACT = '动-20 把门帘掀起一角';
const SAME_FRAG = '动-20 把门帘';

test('C-05 同字两次：同文动作与同文所见都保留两行，不计次、不按字去重', () => {
  const input = baseInput(DOER, {
    priorActions: {
      did: [{ text: SAME_ACT }, { text: SAME_ACT }, { text: SAME_ACT }],
      saw: [
        { fragment: SAME_FRAG, recognizedFrom: NAMED },
        { fragment: SAME_FRAG, recognizedFrom: NAMED },
        { fragment: SAME_FRAG },
      ],
    },
  });
  const { packet } = runPacket(input);
  assert.deepEqual(packet.priorActions, {
    did: [{ text: SAME_ACT }, { text: SAME_ACT }, { text: SAME_ACT }],
    saw: [
      { fragment: SAME_FRAG, recognizedFrom: NAMED },
      { fragment: SAME_FRAG, recognizedFrom: NAMED },
      { fragment: SAME_FRAG },
    ],
  });
  assert.equal(packet.priorActions.did.length, 3, '同人同字三次动作一个不少');
  assert.equal(packet.priorActions.saw.length, 3, '同人同字两次所见加一次匿名所见一个不少');
  assert.equal(packet.priorActions.did.filter(item => item.text === SAME_ACT).length, 3);
  assert.equal(packet.priorActions.saw.filter(item => item.fragment === SAME_FRAG).length, 3);
  for (const item of [...packet.priorActions.did, ...packet.priorActions.saw]) {
    assert.equal(Object.hasOwn(item, 'times'), false, '新桶不计次，不套用旧说听的 times');
    assert.equal(Object.hasOwn(item, 'count'), false);
    assert.equal(Object.hasOwn(item, 'candidateId'), false);
  }
  assert.deepEqual(Object.keys(packet.priorActions.saw[2]), ['fragment'], '第三项匿名所见不因同字补来源');
  assert.equal(JSON.stringify(packet.priorActions).includes('times'), false);
  assertRemovalIsStrictlyOld(input);
});

/* ------------------------------------------------------------------ */
/* C-06 匿名/具名半段：真实 046b 逐人投影直接进材料包                 */
/* ------------------------------------------------------------------ */

test('C-06 匿名/具名半段：真实 projectTrialActions 的逐人投影原样进入，旁观者只见自己半段', () => {
  const record = parseTrialActions({
    version: 1,
    entries: [
      {
        actor: DOER,
        text: ACT_POUR,
        saw: [
          { holder: NAMED, fragment: FRAG_HALF, recognizedFrom: DOER },
          { holder: ANON, fragment: FRAG_MID },
        ],
      },
      {
        actor: NAMED,
        text: ACT_SECOND,
        saw: [{ holder: DOER, fragment: FRAG_SECOND, recognizedFrom: NAMED }],
      },
    ],
  });
  assert.ok(record, '合成动作记录应可解析');
  const projections = {
    [DOER]: projectTrialActions(record, DOER),
    [NAMED]: projectTrialActions(record, NAMED),
    [ANON]: projectTrialActions(record, ANON),
    [ABSENT]: projectTrialActions(record, ABSENT),
  };
  assert.deepEqual(projections[DOER], { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_SECOND, recognizedFrom: NAMED }] });
  assert.deepEqual(projections[NAMED], { did: [{ text: ACT_SECOND }], saw: [{ fragment: FRAG_HALF, recognizedFrom: DOER }] });
  assert.deepEqual(projections[ANON], { did: [], saw: [{ fragment: FRAG_MID }] });
  assert.deepEqual(projections[ABSENT], { did: [], saw: [] });

  const doerPacket = runPacket(baseInput(DOER, { priorActions: projections[DOER] })).packet;
  assert.deepEqual(doerPacket.priorActions, {
    did: [{ text: ACT_POUR }],
    saw: [{ fragment: FRAG_SECOND, recognizedFrom: NAMED }],
  });
  assert.equal(JSON.stringify(doerPacket.priorActions).includes(ACT_SECOND), false, '甲一只见乙二的半段，不补动作全貌');
  assert.equal(JSON.stringify(doerPacket.priorActions).includes('又移开灯罩'), false);
  const doerSawJson = JSON.stringify(doerPacket.priorActions.saw);
  assert.equal(doerSawJson.includes(FRAG_HALF), false, '甲一的 saw 不沾乙二看见的半段');
  assert.equal(doerSawJson.includes(FRAG_MID), false, '甲一的 saw 不沾丙三匿名看见的后半段');
  assert.equal(doerSawJson.includes(ACT_POUR), false, '甲一的 saw 不夹带完整动作');

  const namedPacket = runPacket(baseInput(NAMED, { priorActions: projections[NAMED] })).packet;
  assert.deepEqual(namedPacket.priorActions, {
    did: [{ text: ACT_SECOND }],
    saw: [{ fragment: FRAG_HALF, recognizedFrom: DOER }],
  });
  assert.equal(JSON.stringify(namedPacket.priorActions).includes(ACT_POUR), false, '乙二只见前半段，不补动作全貌');
  assert.equal(JSON.stringify(namedPacket.priorActions).includes(FRAG_MID), false, '乙二不补未见的后半段');
  assert.equal(Object.hasOwn(namedPacket.priorActions.saw[0], 'holder'), false);
  assert.equal(Object.hasOwn(namedPacket.priorActions.saw[0], 'actor'), false);

  const anonPacket = runPacket(baseInput(ANON, { priorActions: projections[ANON] })).packet;
  assert.deepEqual(anonPacket.priorActions, { did: [], saw: [{ fragment: FRAG_MID }] });
  assert.equal(Object.hasOwn(anonPacket.priorActions.saw[0], 'recognizedFrom'), false, '匿名所见不得补来源');
  assert.equal(JSON.stringify(anonPacket.priorActions).includes(DOER), false, '匿名所见不得出现动作人姓名');
  assert.equal(JSON.stringify(anonPacket.priorActions).includes(ACT_POUR), false, '匿名所见不补动作全貌');
  assert.equal(JSON.stringify(anonPacket.priorActions).includes(FRAG_HALF), false, '匿名只见后半段，不补前半段');

  const absentPacket = runPacket(baseInput(ABSENT, { priorActions: projections[ABSENT] })).packet;
  assert.equal(Object.hasOwn(absentPacket, 'priorActions'), false, '投影两桶都空时整个字段省略');
  assert.equal(JSON.stringify(absentPacket).includes('priorActions'), false);
});

/* ------------------------------------------------------------------ */
/* C-07 同字旧听与当前线索：旧、新、动作三处并存，互不吞并            */
/* ------------------------------------------------------------------ */

test('C-07 同字旧听与当前线索：旧说听仍按原规则计数，当前 perceived 不被替换，动作不混入旧桶', () => {
  const input = baseInput(DOER, {
    priorScene: {
      said: [{ text: SAME_TALK }, { text: SAME_TALK }, { text: '另说一句' }],
      heard: [
        { channel: 'heard', fragment: SAME_TALK, recognizedFrom: NAMED },
        { channel: 'heard', fragment: SAME_TALK, recognizedFrom: NAMED },
        { channel: 'heard', fragment: SAME_TALK },
        { channel: 'half_heard', fragment: SAME_TALK },
      ],
    },
    priorActions: {
      did: [{ text: ACTION_ONLY }],
      saw: [{ fragment: SAME_TALK }],
    },
    perceptions: [
      { holder: DOER, channel: 'heard', fragment: SAME_TALK, basis: '本场当面听见' },
    ],
  });
  const { packet, prompt } = runPacket(input);

  assert.deepEqual(packet.perceived, [{ channel: 'heard', fragment: SAME_TALK }], '当前线索原样保留，不被旧动作替换或追加');
  assert.equal(packet.perceived.length, 1);
  assert.deepEqual(packet.priorScene, {
    said: [{ text: SAME_TALK, times: 2 }, { text: '另说一句', times: 1 }],
    heard: [
      { channel: 'heard', fragment: SAME_TALK, recognizedFrom: NAMED, times: 2 },
      { channel: 'heard', fragment: SAME_TALK, times: 1 },
      { channel: 'half_heard', fragment: SAME_TALK, times: 1 },
    ],
  }, '旧说听沿用原去重/计数规则，不因当前线索或同字动作改变');
  assert.deepEqual(packet.priorActions, {
    did: [{ text: ACTION_ONLY }],
    saw: [{ fragment: SAME_TALK }],
  }, '同字旧听与当前线索并存时，动作桶仍保持自己的两行');
  assert.equal(packet.priorActions.saw.length, 1, '不因同字把动作所见并入旧听或当前感知');
  assert.equal(packet.priorScene.heard.length, 3, '旧听按原三元组保留，不被当前线索吞并');

  assert.equal(JSON.stringify(packet.priorScene).includes(ACTION_ONLY), false, '旧动作不得进入 priorScene');
  assert.equal(JSON.stringify(packet.perceived).includes(ACTION_ONLY), false, '旧动作不得进入本场 perceived');
  assert.equal(JSON.stringify(packet.memories).includes(ACTION_ONLY), false, '旧动作不得进入 memories');
  assert.deepEqual(packet.memories, []);
  assert.deepEqual(packet.relationships, []);
  assert.equal(Object.hasOwn(packet, 'priorHeard'), false, '绑定首拍不混旧 priorHeard');
  assert.equal(Object.hasOwn(packet, 'priorSaid'), false, '绑定首拍不混旧 priorSaid');
  assert.equal(Object.hasOwn(packet, 'ownOutward'), false, '绑定首拍不混 ownOutward');
  assert.equal(prompt.includes('又看到了'), false, '不附加解释文字、不编造再次看见');
  assertRemovalIsStrictlyOld(input);
});

/* ------------------------------------------------------------------ */
/* C-08 删除唯一新增字段后，提示与同输入无新桶严格相同                */
/* ------------------------------------------------------------------ */

test('C-08 删除唯一新增字段后：四种输入下提示与同输入无新桶严格相同', () => {
  const cases = [
    {
      label: '仅做+旧材料',
      expected: { did: [{ text: ACT_POUR }], saw: [] },
      input: baseInput(DOER, {
        knowledge: [{ text: '旧记忆-仅做', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
        priorScene: { said: [{ text: '旧说-仅做' }], heard: [] },
        priorActions: { did: [{ text: ACT_POUR }], saw: [] },
      }),
    },
    {
      label: '仅见+旧感知',
      expected: { did: [], saw: [{ fragment: FRAG_HALF, recognizedFrom: NAMED }, { fragment: FRAG_MID }] },
      input: baseInput(DOER, {
        priorScene: { said: [], heard: [{ channel: 'heard', fragment: '旧听-仅见' }] },
        perceptions: [{ holder: DOER, channel: 'heard', fragment: '当前线索-仅见', basis: '当面听见' }],
        priorActions: {
          did: [],
          saw: [{ fragment: FRAG_HALF, recognizedFrom: NAMED }, { fragment: FRAG_MID }],
        },
      }),
    },
    {
      label: '两桶都有+旧材料',
      expected: {
        did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
        saw: [{ fragment: FRAG_SECOND, recognizedFrom: NAMED }],
      },
      input: baseInput(DOER, {
        knowledge: [{ text: '旧记忆-两桶', acquisition: 'heard', belief: 'believes', memory: 'remembers' }],
        priorScene: {
          said: [{ text: '旧说-两桶' }, { text: '旧说-两桶' }],
          heard: [{ channel: 'heard', fragment: '旧听-两桶' }],
        },
        priorActions: {
          did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
          saw: [{ fragment: FRAG_SECOND, recognizedFrom: NAMED }],
        },
      }),
    },
    {
      label: '只有新桶',
      expected: { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_MID }] },
      input: baseInput(DOER, {
        priorActions: { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_MID }] },
      }),
    },
  ];

  for (const item of cases) {
    const { withActions, old } = assertRemovalIsStrictlyOld(item.input);
    assert.deepEqual(withActions.packet.priorActions, item.expected, `${item.label}: 新桶内容应准确`);
    assert.notEqual(withActions.prompt, old.prompt, `${item.label}: 有个人项时提示应比旧提示多出新字段`);
    assert.equal(old.prompt.includes('priorActions'), false, `${item.label}: 无新桶提示不得出现字段名`);
    assert.equal(old.packet.priorActions, undefined);
  }
});

/* ------------------------------------------------------------------ */
/* C-09 上限与边界：每桶 8 项、文本 600 个 JS 单元、可选原认源精确     */
/* ------------------------------------------------------------------ */

const didItems = count => Array.from({ length: count }, (_, index) => ({ text: `动-限-${index + 1}` }));
const sawItems = count => Array.from({ length: count }, (_, index) => ({ fragment: `片-限-${index + 1}` }));

test('C-09 上限与边界：每桶 8 项、文本 600 个 JS 单元、可选 recognizedFrom 精确，越界即整桶省略', () => {
  const maxBoth = runPacket(baseInput(DOER, { priorActions: { did: didItems(8), saw: sawItems(8) } })).packet;
  assert.deepEqual(maxBoth.priorActions, { did: didItems(8), saw: sawItems(8) }, '每桶 8 项应完整保留');
  assert.equal(maxBoth.priorActions.did.length, 8);
  assert.equal(maxBoth.priorActions.saw.length, 8);

  const did9 = runPacket(baseInput(DOER, { priorActions: { did: didItems(9), saw: sawItems(1) } }));
  assert.equal(Object.hasOwn(did9.packet, 'priorActions'), false, 'did 9 项整桶省略，不截断、不半投');
  assert.equal(did9.prompt.includes('片-限-1'), false, 'did 越界时合法的 saw 也不得半投');
  assert.equal(did9.prompt.includes('动-限-1'), false);

  const saw9 = runPacket(baseInput(DOER, { priorActions: { did: didItems(1), saw: sawItems(9) } }));
  assert.equal(Object.hasOwn(saw9.packet, 'priorActions'), false, 'saw 9 项整桶省略');
  assert.equal(saw9.prompt.includes('动-限-1'), false, 'saw 越界时合法的 did 也不得半投');
  assert.equal(saw9.prompt.includes('片-限-1'), false);

  // 600 / 601 个 JS 单元：含代理对也按 UTF-16 单元计。
  const text600 = `${'动'.repeat(598)}😀`;
  const text601 = `${'动'.repeat(599)}😀`;
  const frag600 = `${'片'.repeat(598)}😀`;
  const frag601 = `${'片'.repeat(599)}😀`;
  assert.equal(text600.length, 600);
  assert.equal(text601.length, 601);
  assert.equal(frag600.length, 600);
  assert.equal(frag601.length, 601);

  const at600 = runPacket(baseInput(DOER, { priorActions: { did: [{ text: text600 }], saw: [{ fragment: frag600 }] } })).packet;
  assert.equal(at600.priorActions.did[0].text, text600, '文本 600 单元可，且原样保留');
  assert.equal(at600.priorActions.saw[0].fragment, frag600, '片段 600 单元可，且原样保留');
  assert.equal(Object.hasOwn(runPacket(baseInput(DOER, { priorActions: { did: [{ text: text601 }], saw: [{ fragment: frag600 }] } })).packet, 'priorActions'),
    false, '动作 601 单元整桶省略');
  assert.equal(Object.hasOwn(runPacket(baseInput(DOER, { priorActions: { did: [{ text: text600 }], saw: [{ fragment: frag601 }] } })).packet, 'priorActions'),
    false, '片段 601 单元整桶省略');

  // 精确字符保持：不 trim、不折叠空格；纯空白仍拒绝。
  const spaced = runPacket(baseInput(DOER, {
    priorActions: { did: [{ text: '  动作-首尾空格  ' }], saw: [{ fragment: '  片-首尾空格  ' }] },
  })).packet;
  assert.equal(spaced.priorActions.did[0].text, '  动作-首尾空格  ', '首尾空格不得 trim 改写');
  assert.equal(spaced.priorActions.saw[0].fragment, '  片-首尾空格  ', '所见首尾空格不得 trim 改写');

  // recognizedFrom：80 单元精确姓名可；81、首尾空白、控制字符、空值都整桶省略。
  const from80 = '源'.repeat(80);
  const from81 = '源'.repeat(81);
  assert.equal(from80.length, 80);
  assert.equal(from81.length, 81);
  const named80 = runPacket(baseInput(DOER, {
    priorActions: { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_HALF, recognizedFrom: from80 }] },
  })).packet;
  assert.deepEqual(named80.priorActions, {
    did: [{ text: ACT_POUR }],
    saw: [{ fragment: FRAG_HALF, recognizedFrom: from80 }],
  }, '80 单元精确认源原样保留');

  const badFroms = [
    ['81 单元', from81],
    ['首空格', ` ${NAMED}`],
    ['尾空格', `${NAMED} `],
    ['换行', `${NAMED}\n`],
    ['NUL', `${NAMED}\u0000`],
    ['U+2028', `${NAMED}\u2028`],
    ['空串', ''],
    ['纯空白', '   '],
    ['本人姓名（自认）', DOER],
    ['null', null],
    ['数字', 7],
    ['对象', { name: NAMED }],
    ['显式 undefined', undefined],
  ];
  for (const [label, value] of badFroms) {
    const input = baseInput(DOER, {
      priorActions: { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_HALF, recognizedFrom: value }] },
    });
    const result = runPacket(input);
    assert.equal(Object.hasOwn(result.packet, 'priorActions'), false, `${label}：认源不合法须整桶省略`);
    assert.equal(result.prompt.includes(ACT_POUR), false, `${label}：合法的 did 也不得半投`);
  }
});

/* ------------------------------------------------------------------ */
/* C-10 坏输入：不泄漏、不半投、不破坏旧材料；异常读取不抛           */
/* ------------------------------------------------------------------ */

const CANARY_ACT = 'CANARY-ACT-只应被省略的动作原文';
const CANARY_FRAG = 'CANARY-FRAG-只应被省略的所见片段';
const BAD_OLD = {
  knowledge: [{ text: '甲一记得旧材料仍然完整。', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
  relationships: [{ direction: 'self', person: NAMED, change: '旧关系仍在', cause: '旧原因' }],
  priorScene: {
    said: [{ text: '旧说-坏输入对照' }, { text: '旧说-坏输入对照' }],
    heard: [{ channel: 'heard', fragment: '旧听-坏输入对照' }],
  },
  perceptions: [{ holder: DOER, channel: 'heard', fragment: '当前线索-坏输入对照', basis: '当面听见' }],
};
const BASE_BAD_INPUT = baseInput(DOER, BAD_OLD);
const BASE_BAD = runPacket(BASE_BAD_INPUT);

function sparseDid() {
  const did = [];
  did.length = 2;
  did[0] = { text: CANARY_ACT };
  return { did, saw: [] };
}

function extraPropSaw() {
  const saw = [{ fragment: CANARY_FRAG }];
  saw.extra = 1;
  return { did: [], saw };
}

function hiddenKey() {
  const value = { did: [], saw: [{ fragment: CANARY_FRAG }] };
  Object.defineProperty(value, 'hidden', { value: 1, enumerable: false });
  return value;
}

class FakeProjection {
  constructor() {
    this.did = [{ text: CANARY_ACT }];
    this.saw = [];
  }
}

test('C-10 坏输入：缺字段、错类型、稀疏、额外字段、坏读取一律整桶省略，不泄漏、不半投、不破坏旧材料', () => {
  const badCases = [
    ['缺 saw 数组', { did: [{ text: CANARY_ACT }] }],
    ['缺 did 数组', { saw: [{ fragment: CANARY_FRAG }] }],
    ['顶层多余 holder', { did: [{ text: CANARY_ACT }], saw: [], holder: NAMED }],
    ['整份动作记录冒充投影', { version: 1, entries: [{ actor: DOER, text: CANARY_ACT, saw: [] }] }],
    ['did 条目多余 holder', { did: [{ text: CANARY_ACT, holder: NAMED }], saw: [] }],
    ['did 条目多余 candidateId', { did: [{ text: CANARY_ACT, candidateId: 'c-1' }], saw: [] }],
    ['did 条目多余 selectedIndex', { did: [{ text: CANARY_ACT, selectedIndex: 0 }], saw: [] }],
    ['saw 条目多余 actor', { did: [], saw: [{ fragment: CANARY_FRAG, actor: DOER }] }],
    ['saw 条目多余 holder', { did: [], saw: [{ fragment: CANARY_FRAG, holder: NAMED }] }],
    ['saw 条目缺 fragment', { did: [], saw: [{ recognizedFrom: NAMED }] }],
    ['did 条目缺 text', { did: [{}], saw: [] }],
    ['did 为对象', { did: { text: CANARY_ACT }, saw: [] }],
    ['saw 为字符串', { did: [], saw: 'x' }],
    ['did 条目为原始值', { did: [CANARY_ACT], saw: [] }],
    ['saw 条目为原始值', { did: [], saw: [CANARY_FRAG] }],
    ['text 为数字', { did: [{ text: 7 }], saw: [] }],
    ['fragment 为数字', { did: [], saw: [{ fragment: 7 }] }],
    ['recognizedFrom 为数字', { did: [], saw: [{ fragment: CANARY_FRAG, recognizedFrom: 7 }] }],
    ['匿名却显式带 undefined recognizedFrom', { did: [], saw: [{ fragment: CANARY_FRAG, recognizedFrom: undefined }] }],
    ['稀疏 did 数组', sparseDid()],
    ['saw 数组带额外属性', extraPropSaw()],
    ['顶层符号键', { did: [], saw: [], [Symbol('extra')]: 1 }],
    ['顶层不可枚举额外键', hiddenKey()],
    ['类实例', new FakeProjection()],
    ['Date 投影', new Date(0)],
    ['Map 投影', new Map([['did', []], ['saw', []]])],
    ['did 文本空串', { did: [{ text: '' }], saw: [] }],
    ['did 文本纯空白', { did: [{ text: '   ' }], saw: [] }],
    ['saw 片段纯空白', { did: [], saw: [{ fragment: ' \t ' }] }],
    ['一好一坏不半投', { did: [{ text: CANARY_ACT }, { text: '' }], saw: [{ fragment: CANARY_FRAG }] }],
    ['did 好 saw 坏不半投', { did: [{ text: CANARY_ACT }], saw: [{ fragment: CANARY_FRAG, holder: NAMED }] }],
    ['数组投影', []],
    ['null 投影', null],
    ['字符串投影', 'x'],
    ['数字投影', 7],
    ['布尔投影', true],
    ['函数投影', () => ({})],
  ];

  for (const [label, priorActions] of badCases) {
    const input = { ...BASE_BAD_INPUT, priorActions };
    let result;
    assert.doesNotThrow(() => { result = runPacket(input); }, `${label}：构建不得抛异常`);
    assert.equal(Object.hasOwn(result.packet, 'priorActions'), false, `${label}：畸形投影须省略整个新桶`);
    assert.deepEqual(result.packet, BASE_BAD.packet, `${label}：旧材料包不得被破坏或被半投内容污染`);
    assert.equal(result.prompt, BASE_BAD.prompt, `${label}：旧提示须逐字不变`);
    assert.equal(JSON.stringify(result.packet).includes('CANARY'), false, `${label}：坏内容不得泄漏到材料包`);
    assert.equal(result.prompt.includes('CANARY'), false, `${label}：坏内容不得泄漏到提示`);
  }

  // 异常读取（坏 getter / 代理）也只省略新桶，不抛到上层，不破坏旧材料。
  const hostile = [
    ['priorActions 自身 getter 抛错', () => {
      const input = { ...BASE_BAD_INPUT };
      Object.defineProperty(input, 'priorActions', {
        enumerable: true,
        get() { throw new Error('boom'); },
      });
      return input;
    }],
    ['priorActions.did getter 抛错', () => ({
      ...BASE_BAD_INPUT,
      priorActions: { get did() { throw new Error('boom'); }, saw: [{ fragment: CANARY_FRAG }] },
    })],
    ['did 条目 text getter 抛错', () => ({
      ...BASE_BAD_INPUT,
      priorActions: { did: [{ get text() { throw new Error('boom'); } }], saw: [{ fragment: CANARY_FRAG }] },
    })],
    ['saw 条目 fragment getter 抛错', () => ({
      ...BASE_BAD_INPUT,
      priorActions: { did: [{ text: CANARY_ACT }], saw: [{ get fragment() { throw new Error('boom'); } }] },
    })],
    ['priorActions 代理 ownKeys 抛错', () => ({
      ...BASE_BAD_INPUT,
      priorActions: new Proxy({ did: [{ text: CANARY_ACT }], saw: [] }, {
        ownKeys() { throw new Error('boom'); },
      }),
    })],
  ];
  for (const [label, makeInput] of hostile) {
    const input = makeInput();
    let result;
    assert.doesNotThrow(() => { result = runPacket(input); }, `${label}：构建不得抛异常`);
    assert.equal(Object.hasOwn(result.packet, 'priorActions'), false, `${label}：异常读取须省略整个新桶`);
    assert.deepEqual(result.packet, BASE_BAD.packet, `${label}：旧材料包须保持完整`);
    assert.equal(result.prompt, BASE_BAD.prompt, `${label}：旧提示须逐字不变`);
    assert.equal(result.prompt.includes('CANARY'), false, `${label}：坏内容不得泄漏`);
  }
});

/* ------------------------------------------------------------------ */
/* C-11 冻结值与副本隔离：只读输入可反复构建，输出互不共享            */
/* ------------------------------------------------------------------ */

test('C-11 冻结值与副本隔离：深冻结输入可构建，输出为独立值副本，改动不回写输入或影响再次调用', () => {
  const expected = {
    did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
    saw: [
      { fragment: FRAG_SECOND, recognizedFrom: NAMED },
      { fragment: FRAG_MID },
    ],
  };
  const frozenProjection = deepFreeze({
    did: [{ text: ACT_POUR }, { text: ACT_THIRD }],
    saw: [
      { fragment: FRAG_SECOND, recognizedFrom: NAMED },
      { fragment: FRAG_MID },
    ],
  });
  const frozenInput = deepFreeze(baseInput(DOER, {
    knowledge: [{ text: '冻结旧记忆', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
    relationships: [],
    priorScene: {
      said: [{ text: '冻结旧说' }, { text: '冻结旧说' }],
      heard: [{ channel: 'heard', fragment: '冻结旧听' }],
    },
    perceptions: [{ holder: DOER, channel: 'heard', fragment: '冻结当前线索', basis: '当面听见' }],
    priorActions: frozenProjection,
  }));
  assert.equal(Object.isFrozen(frozenInput), true);
  assert.equal(Object.isFrozen(frozenProjection), true);
  assert.equal(Object.isFrozen(frozenProjection.did[0]), true);
  const inputBefore = JSON.stringify(frozenInput);
  const projectionBefore = JSON.stringify(frozenProjection);

  const first = runPacket(frozenInput);
  assert.deepEqual(first.packet.priorActions, expected, '深冻结的只读投影可直接传入并完整组装');
  assert.deepEqual(first.packet.priorScene, {
    said: [{ text: '冻结旧说', times: 2 }],
    heard: [{ channel: 'heard', fragment: '冻结旧听', times: 1 }],
  }, '冻结输入下旧说听仍正常计数');
  assert.deepEqual(first.packet.memories, [
    { text: '冻结旧记忆', channel: 'witnessed', belief: 'believes', memory: 'remembers' },
  ]);

  // 输出是新的普通对象/数组，不与冻结输入共享引用，也不冻结。
  assert.notStrictEqual(first.packet.priorActions, frozenProjection);
  assert.notStrictEqual(first.packet.priorActions.did, frozenProjection.did);
  assert.notStrictEqual(first.packet.priorActions.did[0], frozenProjection.did[0]);
  assert.notStrictEqual(first.packet.priorActions.saw, frozenProjection.saw);
  assert.notStrictEqual(first.packet.priorActions.saw[0], frozenProjection.saw[0]);
  assert.notStrictEqual(first.packet.priorActions.saw[1], frozenProjection.saw[1]);
  assert.equal(Object.isFrozen(first.packet.priorActions), false, '输出须是自身可修改的副本');
  assert.equal(Object.isFrozen(first.packet.priorActions.did), false);
  assert.equal(Object.isFrozen(first.packet.priorActions.saw), false);
  assert.equal(Object.getPrototypeOf(first.packet.priorActions), Object.prototype);
  assert.deepEqual(Object.keys(first.packet.priorActions.saw[0]), ['fragment', 'recognizedFrom']);
  assert.deepEqual(Object.keys(first.packet.priorActions.saw[1]), ['fragment']);
  assert.equal(JSON.stringify(first.packet.priorActions), projectionBefore, '首次输出与只读输入逐字一致');

  const second = runPacket(frozenInput);
  assert.deepEqual(second.packet.priorActions, expected);
  assert.notStrictEqual(second.packet.priorActions, first.packet.priorActions, '两次构建不共享新桶对象');
  assert.notStrictEqual(second.packet.priorActions.did, first.packet.priorActions.did);
  assert.notStrictEqual(second.packet.priorActions.saw, first.packet.priorActions.saw);

  // 改动第一次输出：不得回写冻结输入，也不得影响第二次与后续构建。
  first.packet.priorActions.did[0].text = '篡改动作';
  first.packet.priorActions.did.push({ text: '追加动作' });
  first.packet.priorActions.saw[0].fragment = '篡改片段';
  first.packet.priorActions.saw[0].recognizedFrom = '篡改来源';
  first.packet.priorActions.saw.push({ fragment: '追加片段' });
  assert.equal(JSON.stringify(frozenInput), inputBefore, '改动输出不得回写深冻结输入');
  assert.equal(JSON.stringify(frozenProjection), projectionBefore, '改动输出不得回写冻结投影');
  assert.deepEqual(second.packet.priorActions, expected, '第二次输出不受第一次改动影响');
  assert.deepEqual(runPacket(frozenInput).packet.priorActions, expected, '后续构建仍得到原值');
  assert.equal(Object.hasOwn(frozenProjection.saw[0], 'recognizedFrom'), true);
  assert.equal(frozenProjection.did.length, 2);
  assert.equal(frozenProjection.saw.length, 2);
});

/* ------------------------------------------------------------------ */
/* C-12 来源隔离：只从 priorActions 白名单来，不从其他桶或 caller 参数抓取 */
/* ------------------------------------------------------------------ */

test('C-12 来源隔离：动作只从 priorActions 来，不从 knowledge/relationships/priorScene/perceived/ownOutward/args 抓取', () => {
  const actionCanary = '动-90 只该留在旧桶的同一句原文';
  const oldOnly = {
    knowledge: [{ text: actionCanary, acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
    relationships: [{ direction: 'self', person: NAMED, change: actionCanary }],
    priorScene: { said: [{ text: actionCanary }], heard: [] },
    perceptions: [{ holder: DOER, channel: 'saw', fragment: actionCanary, basis: '本场看见' }],
    ownOutward: [{ holder: DOER, kind: 'act', text: actionCanary }],
  };

  // 旧桶里有同字内容、caller 还夹带 args/record，也不得拼出 priorActions。
  const noActions = runPacket(baseInput(DOER, {
    ...oldOnly,
    args: { priorActions: { did: [{ text: actionCanary }], saw: [] } },
    record: { version: 1, entries: [{ actor: DOER, text: actionCanary, saw: [] }] },
  }));
  assert.equal(Object.hasOwn(noActions.packet, 'priorActions'), false, '旧桶同字与 caller 夹带不得生成 priorActions');
  assert.equal(noActions.prompt.includes('priorActions'), false);
  assert.ok(JSON.stringify(noActions.packet.memories).includes(actionCanary), '旧记忆仍按原规则进入 memories');
  assert.ok(JSON.stringify(noActions.packet.relationships).includes(actionCanary), '旧关系仍按原规则进入 relationships');
  assert.ok(JSON.stringify(noActions.packet.priorScene).includes(actionCanary), '旧说听仍按原规则进入 priorScene');
  assert.ok(JSON.stringify(noActions.packet.perceived).includes(actionCanary), '当前感知仍按原规则进入 perceived');
  assert.ok(JSON.stringify(noActions.packet.ownOutward).includes(actionCanary), 'ownOutward 仍按原规则保留');

  // 给出独立的新桶：新桶只含新桶内容，旧桶同字不得渗入，旧桶也保持原样。
  const input = baseInput(DOER, {
    ...oldOnly,
    priorActions: { did: [{ text: ACT_POUR }], saw: [{ fragment: FRAG_MID }] },
  });
  const { packet } = runPacket(input);
  assert.deepEqual(packet.priorActions, {
    did: [{ text: ACT_POUR }],
    saw: [{ fragment: FRAG_MID }],
  });
  assert.equal(JSON.stringify(packet.priorActions).includes(actionCanary), false, '旧桶同字不得渗入新桶');
  assert.equal(JSON.stringify(packet.priorActions).includes(NAMED), false, '旧关系人物名不得渗入新桶');
  assert.equal(JSON.stringify(packet.priorActions).includes('args'), false);
  assert.equal(JSON.stringify(packet.priorActions).includes('record'), false);
  assert.equal(JSON.stringify(packet.priorActions).includes('version'), false, '不夹带完整记录版本字段');
  assert.ok(JSON.stringify(packet.priorScene).includes(actionCanary), '旧说听不被新桶改写');
  assert.ok(JSON.stringify(packet.perceived).includes(actionCanary), '当前感知不被新桶替换');
  assert.ok(JSON.stringify(packet.ownOutward).includes(actionCanary), 'ownOutward 不被新桶改写');
  assertRemovalIsStrictlyOld(input);
});
