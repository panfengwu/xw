/**
 * 0.2.45 C 线：本人实际收件核对（checkActionReceipt）与本人近况隔离对照。
 *
 * 全部使用合成编号与确定性数据；不调用模型，不读真实作品/聊天/凭据/文件/环境/时间/随机数，
 * 不联网。收件结果只证明：这段已转送（saw）的可见动作片段进入了该人物本次已核的请求材料。
 * 它不证明角色理解、情绪、记忆或正文采用，也不能从主动沉默推断心理。
 *
 * 最后两例用真实 buildActorPacket 对照本人近况隔离：atCut 只覆盖上一处交接时
 * 本人可用的旧材料；它不证明本人收到本拍新动作，也不解决跨章情感连续性问题。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTOR_CUT_NOTE } from '../dist/domain/actor-cut.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { checkActionReceipt } from '../dist/domain/action-receipt.js';

// ---- 合成编号（只在本测试内使用；不来自真实会话/作品） ----
const SCENE_ID = 'stage-synth-01';
const SOURCE_A = `${SCENE_ID}:b1:S01`; // 上一拍 S01 的动作候选
const SOURCE_B = `${SCENE_ID}:b1:S02`; // 上一拍 S02 的同字动作候选
const TARGET_REACTION = `${SCENE_ID}:b2:R01`; // R01 本拍新反应，不是上一拍 sourceId
const ACTION = 'M66'; // 合成可见动作片段
const SPEECH = 'X11'; // 合成听到的发言片段
const RECIPIENT = 'R01';
const DOER = 'S01';

// ---- 合成视图/事实工厂（每次返回新对象，测试互不共享状态） ----

function view(overrides = {}) {
  return {
    holder: RECIPIENT,
    channel: 'saw',
    fragment: ACTION,
    basis: 'R01 在场看见 S01 的动作',
    sourceId: SOURCE_A,
    ...overrides,
  };
}

function sawEntry(overrides = {}) {
  return { channel: 'saw', fragment: ACTION, sourceId: SOURCE_A, ...overrides };
}

function fact(overrides = {}) {
  return {
    actor: RECIPIENT,
    status: 'candidate',
    requestVerified: true,
    candidateId: TARGET_REACTION,
    perceived: [sawEntry()],
    ...overrides,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * 真实 buildActorPacket 的近况隔离夹具：
 * 甲（J01）带自己的先前心情/牵挂/旧闻与合成私念字段，乙（Y01）只带自己的少量近况；
 * 两人都看到 S01 的同一段动作 M66。所有编号与内容均为合成。
 */
function isolatedPackets() {
  const JIA = 'J01';
  const YI = 'Y01';
  const JIA_PRIVATE = {
    atCut: ['J01双手还在抖', 'J01心里发紧', 'J01记挂着没送完的货'],
    knowledge: 'J01记得的旧事',
    relationship: 'J01对S01起了戒心',
    incoming: 'J01听说S01欠了债',
    priorHeard: 'S01先前的旧话',
    priorSaid: 'J01先前说过的话',
    ownOutward: 'J01先前的外显',
    withheld: 'J01不愿被人知道的事',
    forgotten: 'J01已经忘掉的事',
    privateNote: 'J01的私下顾虑',
    doing: 'J01正按住桌角',
  };
  const YI_PRIVATE = {
    atCut: ['Y01手背上旧伤还在疼'],
    knowledge: 'Y01自己知道的事',
    relationship: 'Y01不太信J01',
    priorHeard: 'J01先前的旧话',
    priorSaid: 'Y01先前说过的话',
    ownOutward: 'Y01先前的外显',
    privateNote: 'Y01的私下顾虑',
    doing: 'Y01正靠着门框',
  };
  // privateNote 是合成附加字段：真实链路里私念在候选上，不进材料包；这里一并核对 C 与白名单都不读它。
  const currentView = (holder, privateNote) => ({
    holder,
    channel: 'saw',
    fragment: ACTION,
    basis: `${holder} 在场看见 S01 抬手`,
    sourceId: SOURCE_A,
    recognizedFrom: DOER,
    privateNote,
  });
  const viewJia = currentView(JIA, JIA_PRIVATE.privateNote);
  const viewYi = currentView(YI, YI_PRIVATE.privateNote);

  const builtJia = buildActorPacket({
    actor: JIA,
    location: '渡口',
    doing: JIA_PRIVATE.doing,
    present: [YI, DOER],
    atCut: JIA_PRIVATE.atCut,
    knowledge: [
      { text: JIA_PRIVATE.knowledge, acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
      { text: JIA_PRIVATE.withheld, acquisition: 'witnessed', belief: 'believes', memory: 'remembers', withheld: '作者保留，不交给角色' },
      { text: JIA_PRIVATE.forgotten, acquisition: 'witnessed', belief: 'believes', memory: 'forgot' },
    ],
    relationships: [
      { direction: 'self', person: DOER, change: JIA_PRIVATE.relationship, cause: '旧事' },
      { direction: 'incoming', person: DOER, perception: JIA_PRIVATE.incoming },
    ],
    priorHeard: [{ from: DOER, timing: '先前', fragment: JIA_PRIVATE.priorHeard }],
    priorSaid: [{ timing: '先前', text: JIA_PRIVATE.priorSaid }],
    ownOutward: [
      { holder: JIA, kind: 'speak', text: JIA_PRIVATE.ownOutward },
      { holder: YI, kind: 'act', text: YI_PRIVATE.ownOutward },
    ],
    perceptions: [viewJia, viewYi],
  });

  const builtYi = buildActorPacket({
    actor: YI,
    location: '渡口',
    doing: YI_PRIVATE.doing,
    present: [JIA, DOER],
    atCut: YI_PRIVATE.atCut,
    knowledge: [
      { text: YI_PRIVATE.knowledge, acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
    ],
    relationships: [
      { direction: 'self', person: JIA, change: YI_PRIVATE.relationship, cause: '旧事' },
    ],
    priorHeard: [{ from: JIA, timing: '先前', fragment: YI_PRIVATE.priorHeard }],
    priorSaid: [{ timing: '先前', text: YI_PRIVATE.priorSaid }],
    ownOutward: [{ holder: YI, kind: 'act', text: YI_PRIVATE.ownOutward }],
    perceptions: [viewJia, viewYi],
  });

  return { JIA, YI, DOER, viewJia, viewYi, builtJia, builtYi, JIA_PRIVATE, YI_PRIVATE };
}

/** 按 runBeat 生成 request fact 的形状，从真实最终材料（packet.perceived）构造本次请求事实。 */
function requestFactFor(actor, packet, status, extra = {}) {
  return {
    actor,
    status,
    requestVerified: true,
    ...(status === 'candidate' ? { candidateId: `${SCENE_ID}:b2:${actor}` } : {}),
    perceived: packet.perceived.map(item => ({
      channel: item.channel,
      fragment: item.fragment,
      ...(item.recognizedFrom === undefined ? {} : { recognizedFrom: item.recognizedFrom }),
      sourceId: SOURCE_A,
    })),
    ...extra,
  };
}

// ---- 收件核对：正向与缺条件 ----

test('C01 可见动作进入已核请求：候选与主动沉默都可 verified；目标 candidateId 不参与来源匹配', () => {
  const candidate = fact();
  assert.equal(candidate.candidateId, TARGET_REACTION);
  assert.notEqual(candidate.candidateId, view().sourceId, '目标新反应 ID 与上一拍 sourceId 不同');
  assert.equal(checkActionReceipt(view(), [candidate]), 'verified');

  // 主动沉默也可以核对材料实收；不推断为何沉默。
  const silent = {
    actor: RECIPIENT,
    status: 'silent',
    requestVerified: true,
    perceived: [sawEntry()],
  };
  assert.equal(checkActionReceipt(view(), [silent]), 'verified');

  // candidateId 不是来源匹配依据：换一个本人新反应号、或候选行缺 candidateId，都不改变收件核对。
  assert.equal(checkActionReceipt(view(), [fact({ candidateId: 'another-new-reaction' })]), 'verified');
  const { candidateId: _candidateId, ...withoutCandidateId } = fact();
  assert.equal(checkActionReceipt(view(), [withoutCandidateId]), 'verified');

  // 不能拿目标自己的 candidateId 当上一拍 sourceId 去定位 saw 片段。
  assert.equal(checkActionReceipt(view({ sourceId: TARGET_REACTION }), [fact()]), 'unknown');
});

test('C02 没唤醒或仅填 views：current 没有本人请求事实时 unknown，不用别人的收件代签', () => {
  assert.equal(checkActionReceipt(view(), []), 'unknown', '只填了 views、没有本拍请求事实');
  assert.equal(checkActionReceipt(view(), [fact({ actor: 'R02', candidateId: `${SCENE_ID}:b2:R02` })]), 'unknown', '只有别人的请求事实');
  assert.equal(checkActionReceipt(view({ holder: 'R03' }), [fact()]), 'unknown', '同一片段发给 R03，但 R03 本拍没被唤醒');
  assert.equal(checkActionReceipt(view({ holder: 'R04' }), [fact({ actor: 'R03' })]), 'unknown', '不能从同字动作的另一接收者推给 R04');
});

test('C03 缺料、超时、失败、取消、未核与非法状态：片段对得上也不能算收件', () => {
  for (const status of [
    'missing_material', 'timeout', 'failed', 'cancelled', 'unavailable', 'unverified',
    'propose', 'pending', 'Candidate', 'candidate ', '',
  ]) {
    assert.equal(checkActionReceipt(view(), [fact({ status })]), 'unknown', `status=${JSON.stringify(status)} 不算收件`);
  }
  for (const status of [42, null, undefined, ['candidate'], { status: 'candidate' }]) {
    assert.equal(checkActionReceipt(view(), [fact({ status })]), 'unknown', `非法 status=${JSON.stringify(status)}`);
  }

  // requestVerified 必须严格为 true；'true'/1/对象等都不算。
  assert.equal(checkActionReceipt(view(), [fact({ requestVerified: false })]), 'unknown', '候选状态但请求未核');
  for (const requestVerified of [1, 'true', {}, [], null, undefined]) {
    assert.equal(checkActionReceipt(view(), [fact({ requestVerified })]), 'unknown',
      `requestVerified=${JSON.stringify(requestVerified)} 不是严格 true`);
  }
  const { requestVerified: _requestVerified, ...withoutVerified } = fact();
  assert.equal(checkActionReceipt(view(), [withoutVerified]), 'unknown', '缺 requestVerified 字段不算已核');
  assert.equal(checkActionReceipt(view(), [{
    actor: RECIPIENT, status: 'silent', requestVerified: false, perceived: [sawEntry()],
  }]), 'unknown', '沉默但请求未核');
  // 超时/失败即便带了看似完整的 perceived，也不能当沉默或收件。
  assert.equal(checkActionReceipt(view(), [fact({ status: 'timeout', requestVerified: true })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ status: 'failed', requestVerified: true })]), 'unknown');
});

test('C04 holder 精确匹配与唯一性：错人、多份同 holder、大小写或空白不同都 unknown', () => {
  assert.equal(checkActionReceipt(view(), [fact({ actor: 'R02' })]), 'unknown', '错人：holder 与 fact.actor 不同');
  assert.equal(checkActionReceipt(view(), [fact({ actor: 'r01' })]), 'unknown', 'holder 匹配区分大小写');
  assert.equal(checkActionReceipt(view(), [fact({ actor: 'R01 ' })]), 'unknown', 'holder 不做 trim 后匹配');
  assert.equal(checkActionReceipt(view({ holder: 'R01 ' }), [fact()]), 'unknown', 'view holder 多出空白不匹配');
  assert.equal(checkActionReceipt(view(), [fact(), fact()]), 'unknown', 'current 两份同 holder 即重复');
  assert.equal(checkActionReceipt(view(), [fact(), fact({ status: 'timeout', requestVerified: false })]), 'unknown',
    '同 holder 一份能核、一份超时，仍是重复匹配');
  assert.equal(checkActionReceipt(view(), [fact({ actor: 'R02' }), fact()]), 'verified', '其他 holder 的行不占本人唯一匹配');
  assert.equal(checkActionReceipt(view(), [fact({ actor: 'R02' }), fact({ actor: 'R03' }), fact()]), 'verified');
});

test('C05 sourceId 精确定位：同字不同来源、缺 ID、空的或非字符串 ID 都 unknown', () => {
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_B }), [fact()]), 'unknown', '同字但来源号不同');
  // 两份同字动作分别来自 SOURCE_A / SOURCE_B：按来源号分别认定，不按文字合并。
  const twoSources = fact({
    perceived: [
      sawEntry({ sourceId: SOURCE_A }),
      sawEntry({ sourceId: SOURCE_B }),
    ],
  });
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_A }), [twoSources]), 'verified');
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_B }), [twoSources]), 'verified');
  // SOURCE_A 的片段不同、SOURCE_B 才是 M66：不能拿同字的另一来源顶替。
  const mismatched = fact({
    perceived: [
      sawEntry({ fragment: 'M66-另一段', sourceId: SOURCE_A }),
      sawEntry({ fragment: ACTION, sourceId: SOURCE_B }),
    ],
  });
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_A }), [mismatched]), 'unknown');
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_B }), [mismatched]), 'verified');

  // view 缺 sourceId、空串、纯空白或非字符串。
  const { sourceId: _sourceId, ...withoutSourceId } = view();
  assert.equal(checkActionReceipt(withoutSourceId, [fact()]), 'unknown', 'view 缺 sourceId');
  for (const sourceId of ['', '   ', '\t\n', 42, null, {}, ['SC-1'], undefined]) {
    assert.equal(checkActionReceipt(view({ sourceId }), [fact()]), 'unknown', `view sourceId=${JSON.stringify(sourceId)} 无效`);
  }

  // fact 的 saw 片段缺 sourceId 或 sourceId 无效：不能确认是这条来源。
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [{ channel: 'saw', fragment: ACTION }] })]), 'unknown', 'saw 片段缺 sourceId');
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [{ channel: 'saw', fragment: ACTION, sourceId: SOURCE_B }] })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [{ channel: 'saw', fragment: ACTION, sourceId: '' }] })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [{ channel: 'saw', fragment: ACTION, sourceId: '   ' }] })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [{ channel: 'saw', fragment: ACTION, sourceId: 42 }] })]), 'unknown');

  // 同一 sourceId 只有 heard、没有 saw：不能把听到当看见。
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [{ channel: 'heard', fragment: ACTION, sourceId: SOURCE_A }] })]), 'unknown');
});

test('C06 同源 heard/half_heard 与 saw 并存不重复；同源两条 saw 即重复', () => {
  const mixed = fact({
    perceived: [
      { channel: 'heard', fragment: SPEECH, sourceId: SOURCE_A, recognizedFrom: DOER },
      { channel: 'half_heard', fragment: 'X1', sourceId: SOURCE_A },
      { channel: 'heard', fragment: ACTION, sourceId: SOURCE_A, recognizedFrom: DOER },
      { channel: 'saw', fragment: ACTION, sourceId: SOURCE_A },
    ],
  });
  assert.equal(checkActionReceipt(view(), [mixed]), 'verified', '同源另有 heard/half_heard（哪怕同字）不算 saw 重复');
  assert.equal(checkActionReceipt(view({ fragment: ` ${ACTION} ` }), [mixed]), 'verified');

  const oneSawManyHeard = fact({
    perceived: [
      { channel: 'heard', fragment: '半句', sourceId: SOURCE_A },
      { channel: 'heard', fragment: '半句', sourceId: SOURCE_A },
      { channel: 'half_heard', fragment: '半', sourceId: SOURCE_A },
      { channel: 'saw', fragment: ACTION, sourceId: SOURCE_A },
    ],
  });
  assert.equal(checkActionReceipt(view(), [oneSawManyHeard]), 'verified');

  // 同一 sourceId 出现两条 saw，即使内容完全相同也重复 → unknown。
  assert.equal(checkActionReceipt(view(), [fact({
    perceived: [
      sawEntry({ sourceId: SOURCE_A }),
      sawEntry({ sourceId: SOURCE_A }),
    ],
  })]), 'unknown', '同源两条相同 saw 是重复');
  // 同源两条 saw 内容不同：仍不能确定本人看见的是哪一段。
  assert.equal(checkActionReceipt(view(), [fact({
    perceived: [
      sawEntry({ fragment: 'M66-前半', sourceId: SOURCE_A }),
      sawEntry({ fragment: ACTION, sourceId: SOURCE_A }),
    ],
  })]), 'unknown', '同源两条不同 saw 也是重复');
  // 不同 sourceId 各一条 saw 不算同源重复。
  const differentSources = fact({
    perceived: [
      sawEntry({ sourceId: SOURCE_A }),
      sawEntry({ sourceId: SOURCE_B }),
    ],
  });
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_A }), [differentSources]), 'verified');
  assert.equal(checkActionReceipt(view({ sourceId: SOURCE_B }), [differentSources]), 'verified');
  // 同源 saw 与 heard 都带 ACTION 时，saw 只算一条。
  const sawPlusHeard = fact({
    perceived: [
      sawEntry({ sourceId: SOURCE_A }),
      { channel: 'heard', fragment: ACTION, sourceId: SOURCE_A },
    ],
  });
  assert.equal(checkActionReceipt(view(), [sawPlusHeard]), 'verified');
});

test('C07 片段只按 view 首尾 trim 后逐字比较：内部空白、包含关系与事实侧带空白都不相符', () => {
  assert.equal(checkActionReceipt(view({ fragment: `  ${ACTION} \n\t` }), [fact()]), 'verified', 'view 首尾空白 trim 后完全相符');
  assert.equal(checkActionReceipt(view({ fragment: `\u3000${ACTION}\u3000` }), [fact()]), 'verified', '全角空格也只 trim 首尾');
  // 事实侧片段本身不额外 trim：与 view.fragment.trim() 完全相符（上游映射了来源的最终材料片段已是 trim 后的值）。
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [sawEntry({ fragment: ` ${ACTION} ` })] })]), 'unknown', '事实侧带首尾空白不等于 view.trim()');
  assert.equal(checkActionReceipt(view(), [fact({ perceived: [sawEntry({ fragment: `${ACTION} ` })] })]), 'unknown');

  for (const [label, fragment] of [
    ['内部多空格', 'M 66'],
    ['内部换行', 'M6\n6'],
    ['少一段', 'M6'],
    ['多一段', `${ACTION}，抬手`],
    ['前缀包含', `前${ACTION}`],
    ['不同标点', `${ACTION}。`],
  ]) {
    assert.equal(checkActionReceipt(view({ fragment }), [fact()]), 'unknown', `${label} 应不相符（view=${JSON.stringify(fragment)}）`);
  }
  // 包含关系：view 是 fact 前缀或反之，都不算。
  assert.equal(checkActionReceipt(view({ fragment: 'M6' }), [fact({ perceived: [sawEntry({ fragment: 'M66' })] })]), 'unknown', 'view 是 fact 片段前缀不算');
  assert.equal(checkActionReceipt(view({ fragment: 'M66' }), [fact({ perceived: [sawEntry({ fragment: 'M6' })] })]), 'unknown', 'view 包含 fact 片段不算');

  for (const fragment of ['', '   ', '\n\t', 42, null, undefined, ['M66'], { text: ACTION }]) {
    assert.equal(checkActionReceipt(view({ fragment }), [fact()]), 'unknown', `view fragment=${JSON.stringify(fragment)} 无效`);
  }
});

test('C08 recognizedFrom 严格相符：双方同名或都缺省；单边、错名、空名与坏类型都 unknown', () => {
  const recognizedView = view({ recognizedFrom: DOER });
  const recognizedFact = fact({ perceived: [sawEntry({ recognizedFrom: DOER })] });
  assert.equal(checkActionReceipt(recognizedView, [recognizedFact]), 'verified', '双方都明确认出同一来源');
  assert.equal(checkActionReceipt(view(), [fact()]), 'verified', '双方都没有认源');

  // 单边认源：不能因后台知道来源给匿名接收者补名，也不能凭视图单方补名。
  assert.equal(checkActionReceipt(view(), [recognizedFact]), 'unknown', 'view 匿名、fact 有认源：不给匿名接收者补名');
  assert.equal(checkActionReceipt(recognizedView, [fact()]), 'unknown', 'view 有认源、fact 缺：不能凭 view 单方补');
  assert.equal(checkActionReceipt(view({ recognizedFrom: DOER }), [fact({ perceived: [sawEntry({ recognizedFrom: 'S02' })] })]), 'unknown', '认成别人');
  assert.equal(checkActionReceipt(view({ recognizedFrom: 's02' }), [fact({ perceived: [sawEntry({ recognizedFrom: DOER })] })]), 'unknown', '认源逐字比较，区分大小写');
  assert.equal(checkActionReceipt(view({ recognizedFrom: ` ${DOER} ` }), [recognizedFact]), 'unknown', 'view 认源不 trim');
  assert.equal(checkActionReceipt(recognizedView, [fact({ perceived: [sawEntry({ recognizedFrom: ` ${DOER} ` })] })]), 'unknown', '事实侧认源带空白也不相符');

  // 认源只看被核对的那条 saw 片段：同源 heard 的认源不能替 saw 补名，也不影响 saw 的两边同名。
  const heardRecognizedSawAnonymous = fact({
    perceived: [
      { channel: 'heard', fragment: SPEECH, sourceId: SOURCE_A, recognizedFrom: DOER },
      sawEntry(),
    ],
  });
  assert.equal(checkActionReceipt(view(), [heardRecognizedSawAnonymous]), 'verified', 'view 与 saw 都匿名；同源 heard 有认源不补到 saw 上');
  const heardDifferentSawRecognized = fact({
    perceived: [
      { channel: 'heard', fragment: SPEECH, sourceId: SOURCE_A, recognizedFrom: 'S02' },
      sawEntry({ recognizedFrom: DOER }),
    ],
  });
  assert.equal(checkActionReceipt(recognizedView, [heardDifferentSawRecognized]), 'verified');

  // 空名不是有效认源；类型异常按 unknown。
  assert.equal(checkActionReceipt(view({ recognizedFrom: '' }), [fact()]), 'unknown', 'view 空串认源');
  assert.equal(checkActionReceipt(view({ recognizedFrom: '   ' }), [fact()]), 'unknown', 'view 空白认源');
  assert.equal(checkActionReceipt(view({ recognizedFrom: '' }), [fact({ perceived: [sawEntry({ recognizedFrom: '' })] })]), 'unknown', '双方空串也不构成认源');
  for (const recognizedFrom of [42, null, {}, ['S01'], true]) {
    assert.equal(checkActionReceipt(view({ recognizedFrom }), [fact()]), 'unknown', `view recognizedFrom=${JSON.stringify(recognizedFrom)} 类型异常`);
  }
  for (const recognizedFrom of [42, null, '', '   ', {}, ['S01']]) {
    assert.equal(checkActionReceipt(recognizedView, [fact({ perceived: [sawEntry({ recognizedFrom })] })]), 'unknown',
      `fact recognizedFrom=${JSON.stringify(recognizedFrom)} 类型或内容异常`);
  }
});

test('C09 只有 view.channel===\'saw\' 才核对：heard/half_heard/told/inferred 与非法渠道一律 unknown', () => {
  const factWithSaw = fact();
  for (const channel of ['heard', 'half_heard', 'told', 'inferred', 'saw ', 'SAW', '', 42, null, undefined]) {
    assert.equal(checkActionReceipt(view({ channel }), [factWithSaw]), 'unknown', `channel=${JSON.stringify(channel)} 不算看见`);
  }
  const { channel: _channel, ...withoutChannel } = view();
  assert.equal(checkActionReceipt(withoutChannel, [factWithSaw]), 'unknown', '缺少 channel');
  // 即便请求里有同字、同源、已核的 heard 片段，view 是 heard 时也不是本函数的“看见动作”。
  const heardFact = fact({ perceived: [{ channel: 'heard', fragment: ACTION, sourceId: SOURCE_A }] });
  assert.equal(checkActionReceipt(view({ channel: 'heard' }), [heardFact]), 'unknown');
});

test('C10 perceived 非法、字段类型异常与恶意输入：一律 unknown 且不抛异常', () => {
  // fact.perceived 不是数组 / 缺失。
  for (const perceived of [undefined, null, {}, 'saw', 42, true]) {
    assert.equal(checkActionReceipt(view(), [fact({ perceived })]), 'unknown', `perceived=${JSON.stringify(perceived)} 非法`);
  }
  // perceived 内条目字段类型异常：不得把坏行当没看见或跳过。
  const badEntries = [
    ['null 条目', null],
    ['字符串条目', 'saw'],
    ['数组条目', []],
    ['数字条目', 7],
    ['channel 非字符串', { channel: 42, fragment: ACTION, sourceId: SOURCE_A }],
    ['fragment 非字符串', { channel: 'saw', fragment: 42, sourceId: SOURCE_A }],
    ['sourceId 非字符串', { channel: 'saw', fragment: ACTION, sourceId: 42 }],
    ['sourceId 为 null', { channel: 'saw', fragment: ACTION, sourceId: null }],
    ['recognizedFrom 非字符串', { channel: 'saw', fragment: ACTION, sourceId: SOURCE_A, recognizedFrom: 42 }],
    ['recognizedFrom 为 null', { channel: 'saw', fragment: ACTION, sourceId: SOURCE_A, recognizedFrom: null }],
    ['缺 channel', { fragment: ACTION, sourceId: SOURCE_A }],
    ['缺 fragment', { channel: 'saw', sourceId: SOURCE_A }],
    ['空 fragment', { channel: 'saw', fragment: '   ', sourceId: SOURCE_A }],
  ];
  for (const [label, entry] of badEntries) {
    assert.equal(checkActionReceipt(view(), [fact({ perceived: [entry] })]), 'unknown', `${label} 应 unknown`);
  }
  // 同源 heard 行坏字段也会让整份事实不可信，不能只挑能用的 saw。
  assert.equal(checkActionReceipt(view(), [fact({
    perceived: [
      { channel: 'heard', fragment: SPEECH, sourceId: SOURCE_A, recognizedFrom: 42 },
      sawEntry(),
    ],
  })]), 'unknown', 'perceived 中有坏行时整份事实不可信');

  // fact 顶层字段类型异常。
  assert.equal(checkActionReceipt(view(), [fact({ actor: 42 })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ actor: null })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ status: 42 })]), 'unknown');
  assert.equal(checkActionReceipt(view(), [fact({ status: ['candidate'] })]), 'unknown');
  // current / view 本身非法或缺失关键字段。
  for (const current of [null, undefined, {}, 'facts', 42, true]) {
    assert.equal(checkActionReceipt(view(), current), 'unknown', `current=${JSON.stringify(current)} 非法`);
  }
  for (const badView of [null, undefined, 'saw', 42, [], true]) {
    assert.equal(checkActionReceipt(badView, [fact()]), 'unknown', `view=${JSON.stringify(badView)} 非法`);
  }
  assert.equal(checkActionReceipt({ ...view(), channel: undefined }, [fact()]), 'unknown');
  assert.equal(checkActionReceipt({ ...view(), holder: 42 }, [fact()]), 'unknown');
  assert.equal(checkActionReceipt({ ...view(), holder: '' }, [fact()]), 'unknown');
  assert.equal(checkActionReceipt({ ...view(), holder: '   ' }, [fact()]), 'unknown');
  // 额外字段（atCut/私念/旧材料）不能代替当前请求事实。
  assert.equal(checkActionReceipt(view(), [{
    actor: RECIPIENT,
    status: 'candidate',
    requestVerified: true,
    atCut: ['R01 的旧近况'],
    mood: 'R01 心里发紧',
    privateNote: 'R01 的私下顾虑',
    ownOutward: [{ kind: 'did', text: ACTION }],
    priorScene: { said: [], heard: [] },
  }]), 'unknown', '没有 perceived 时，旧材料/私念不能代签');

  // 恶意 getter 抛错也要落回 unknown，不把异常抛出。
  const hostileView = new Proxy({}, { get() { throw new Error('boom'); } });
  assert.equal(checkActionReceipt(hostileView, []), 'unknown');
  const hostileFacts = new Proxy([], { get() { throw new Error('boom'); } });
  assert.equal(checkActionReceipt(view(), hostileFacts), 'unknown');
  const hostileFact = new Proxy({}, { get() { throw new Error('boom'); } });
  assert.equal(checkActionReceipt(view(), [hostileFact]), 'unknown');
});

test('C11 冻结输入无修改、重复调用结果稳定', () => {
  const frozenView = deepFreeze(view({ fragment: ` ${ACTION} `, recognizedFrom: DOER }));
  const frozenFacts = deepFreeze([fact({
    perceived: [
      { channel: 'heard', fragment: SPEECH, sourceId: SOURCE_A, recognizedFrom: DOER },
      sawEntry({ recognizedFrom: DOER }),
    ],
  })]);
  const snapshot = JSON.stringify({ view: frozenView, current: frozenFacts });
  assert.equal(Object.isFrozen(frozenView), true);
  assert.equal(Object.isFrozen(frozenFacts), true);
  assert.equal(Object.isFrozen(frozenFacts[0]), true);
  assert.equal(Object.isFrozen(frozenFacts[0].perceived), true);
  assert.equal(Object.isFrozen(frozenFacts[0].perceived[0]), true);
  for (let round = 0; round < 3; round += 1) {
    assert.equal(checkActionReceipt(frozenView, frozenFacts), 'verified', `第 ${round + 1} 次调用结果稳定`);
  }
  assert.equal(frozenView.fragment, ` ${ACTION} `, '输入不被就地 trim');
  assert.equal(frozenView.recognizedFrom, DOER);
  assert.equal(frozenFacts[0].candidateId, TARGET_REACTION);
  assert.equal(JSON.stringify({ view: frozenView, current: frozenFacts }), snapshot, '输入对象无新增/改写/重排');

  // 冻结的 unknown 输入也稳定：同 holder 重复。
  const frozenDuplicates = deepFreeze([fact(), fact()]);
  const duplicateSnapshot = JSON.stringify(frozenDuplicates);
  assert.equal(checkActionReceipt(frozenView, frozenDuplicates), 'unknown');
  assert.equal(JSON.stringify(frozenDuplicates), duplicateSnapshot);
});

test('C12 同一动作多接收人：各按本人请求事实独立核对；仅转话时同字动作不算看见', () => {
  // 合成场景：S01、S02 同拍都选用了同字动作 M66，来源候选号不同；S01 同刻还说 X11。
  const viewP03Saw = { holder: 'P03', channel: 'saw', fragment: ACTION, basis: 'P03看见S02的动作', sourceId: SOURCE_B };
  const viewP04Saw = { holder: 'P04', channel: 'saw', fragment: ACTION, basis: 'P04看见S01的动作', sourceId: SOURCE_A };
  const viewP03Heard = { holder: 'P03', channel: 'heard', fragment: SPEECH, basis: 'P03听见S01的话', sourceId: SOURCE_A };
  const factP03 = {
    actor: 'P03',
    status: 'silent', // 主动沉默，仍可核对材料实收；不推断为何沉默
    requestVerified: true,
    perceived: [
      { channel: 'heard', fragment: SPEECH, sourceId: SOURCE_A },
      { channel: 'saw', fragment: ACTION, sourceId: SOURCE_B },
    ],
  };
  const factP04 = {
    actor: 'P04',
    status: 'candidate',
    requestVerified: true,
    candidateId: `${SCENE_ID}:b2:P04`,
    perceived: [],
  };
  assert.equal(checkActionReceipt(viewP03Saw, [factP03, factP04]), 'verified', 'P03 沉默但已核收到 S02 的动作');
  assert.equal(checkActionReceipt(viewP04Saw, [factP03, factP04]), 'unknown', 'P04 的请求里没有这段可见动作');
  assert.equal(checkActionReceipt(viewP04Saw, [factP03]), 'unknown', 'P04 没被唤醒，不能从 P03 收到同字动作推给 P04');
  assert.equal(checkActionReceipt(viewP03Heard, [factP03, factP04]), 'unknown', 'view 是 heard 时不是可见动作收件');

  // 同字不同来源：P04 收到的是 S01 的动作，不能拿 P03 收到的 S02 同字动作代签。
  const factP04WrongSource = {
    actor: 'P04',
    status: 'candidate',
    requestVerified: true,
    perceived: [{ channel: 'saw', fragment: ACTION, sourceId: SOURCE_B }],
  };
  assert.equal(checkActionReceipt(viewP04Saw, [factP04WrongSource]), 'unknown', '同字但来源号是 S02，不能算 P04 看见 S01 的动作');
  const factP04Saw = {
    actor: 'P04',
    status: 'candidate',
    requestVerified: true,
    perceived: [{ channel: 'saw', fragment: ACTION, sourceId: SOURCE_A }],
  };
  assert.equal(checkActionReceipt(viewP04Saw, [factP03, factP04Saw]), 'verified', 'P04 自己有对应来源的 saw 事实才 verified');

  // 同刻说做但只转话：即使话与动作同字，只有 heard 的请求不算看见动作。
  const viewP05Saw = { holder: 'P05', channel: 'saw', fragment: ACTION, basis: 'P05看见S01做的动作', sourceId: SOURCE_A };
  const factP05OnlySpeech = {
    actor: 'P05',
    status: 'candidate',
    requestVerified: true,
    perceived: [{ channel: 'heard', fragment: ACTION, sourceId: SOURCE_A }],
  };
  assert.equal(checkActionReceipt(viewP05Saw, [factP05OnlySpeech]), 'unknown', '只转话（即使话与动作同字）不算看见动作');
  // 同一动作多接收人，各自有已核事实才各自算；缺一份就只缺那一位。
  const factP05Timeout = {
    actor: 'P05',
    status: 'timeout',
    requestVerified: false,
    perceived: [{ channel: 'saw', fragment: ACTION, sourceId: SOURCE_A }],
  };
  assert.equal(checkActionReceipt(viewP05Saw, [factP05Timeout]), 'unknown', 'P05 超时属于未核收件');
  assert.equal(checkActionReceipt(viewP03Saw, [factP03, factP05Timeout]), 'verified', 'P05 超时不影响 P03 自己的已核收件');
});

// ---- 真实 buildActorPacket：本人近况隔离与收件判定独立性 ----

test('C13 真实 buildActorPacket：甲带本人先前心情/牵挂，乙拿不到甲的私念与近况（atCut 只是上一处旧材料）', () => {
  const { JIA, YI, DOER: doer, viewJia, viewYi, builtJia, builtYi, JIA_PRIVATE, YI_PRIVATE } = isolatedPackets();
  const packetJia = builtJia.packet;
  const packetYi = builtYi.packet;
  const jsonJia = JSON.stringify(packetJia);
  const jsonYi = JSON.stringify(packetYi);

  // 甲拿到自己的上一处近况、普通记忆、关系、旧闻/旧话、先前外显与当前可见动作。
  assert.deepEqual(packetJia.situation.atCut, { note: ACTOR_CUT_NOTE, items: JIA_PRIVATE.atCut });
  assert.equal(packetJia.situation.doing, JIA_PRIVATE.doing);
  assert.deepEqual(packetJia.situation.present, [YI, doer]);
  assert.deepEqual(packetJia.memories, [{
    text: JIA_PRIVATE.knowledge, channel: 'witnessed', belief: 'believes', memory: 'remembers',
  }]);
  assert.deepEqual(packetJia.relationships, [
    { direction: 'self', person: doer, change: JIA_PRIVATE.relationship, cause: '旧事' },
    { direction: 'incoming', person: doer, perception: JIA_PRIVATE.incoming },
  ]);
  assert.deepEqual(packetJia.priorHeard, [{ from: doer, timing: '先前', fragment: JIA_PRIVATE.priorHeard }]);
  assert.deepEqual(packetJia.priorSaid, [{ timing: '先前', text: JIA_PRIVATE.priorSaid }]);
  assert.deepEqual(packetJia.ownOutward.items, [{ kind: 'said', text: JIA_PRIVATE.ownOutward }]);
  assert.deepEqual(packetJia.perceived, [{ channel: 'saw', fragment: ACTION, recognizedFrom: doer }]);
  // withheld / 已忘内容不交给演员，连标记一起丢弃；乙的视图不进甲的包。
  assert.equal(packetJia.memories.some(item => item.text === JIA_PRIVATE.withheld), false);
  assert.equal(packetJia.memories.some(item => item.text === JIA_PRIVATE.forgotten), false);
  assert.equal(builtJia.drops.some(drop => drop.reason === 'withheld_upstream'), true);
  assert.equal(builtJia.drops.some(drop => drop.reason === 'forgotten'), true);
  assert.equal(builtJia.drops.some(drop => drop.kind === 'perception' && drop.reason === 'not_mine'), true);

  // 乙拿到自己的近况与同一段当前可见动作，但没有甲的私念、心情、牵挂、旧闻或先前外显。
  assert.deepEqual(packetYi.situation.atCut, { note: ACTOR_CUT_NOTE, items: YI_PRIVATE.atCut });
  assert.deepEqual(packetYi.perceived, [{ channel: 'saw', fragment: ACTION, recognizedFrom: doer }], '同一可见动作各进本人包');
  assert.deepEqual(packetYi.situation.present, [JIA, doer]);
  assert.deepEqual(packetYi.memories, [{
    text: YI_PRIVATE.knowledge, channel: 'witnessed', belief: 'believes', memory: 'remembers',
  }]);
  assert.deepEqual(packetYi.relationships, [
    { direction: 'self', person: JIA, change: YI_PRIVATE.relationship, cause: '旧事' },
  ]);
  assert.deepEqual(packetYi.priorHeard, [{ from: JIA, timing: '先前', fragment: YI_PRIVATE.priorHeard }]);
  assert.deepEqual(packetYi.priorSaid, [{ timing: '先前', text: YI_PRIVATE.priorSaid }]);
  assert.deepEqual(packetYi.ownOutward.items, [{ kind: 'did', text: YI_PRIVATE.ownOutward }]);
  assert.equal(builtYi.drops.some(drop => drop.kind === 'perception' && drop.reason === 'not_mine'), true);

  for (const [label, text] of Object.entries({
    甲atCut身体: 'J01双手还在抖',
    甲atCut心情: 'J01心里发紧',
    甲atCut牵挂: 'J01记挂着没送完的货',
    甲普通记忆: JIA_PRIVATE.knowledge,
    甲withheld私念: JIA_PRIVATE.withheld,
    甲已忘内容: JIA_PRIVATE.forgotten,
    甲关系变化: JIA_PRIVATE.relationship,
    甲incoming认知: JIA_PRIVATE.incoming,
    甲旧闻: JIA_PRIVATE.priorHeard,
    甲旧话: JIA_PRIVATE.priorSaid,
    甲先前外显: JIA_PRIVATE.ownOutward,
    甲doing: JIA_PRIVATE.doing,
    甲合成私念字段: JIA_PRIVATE.privateNote,
    甲视图basis: '在场看见 S01 抬手',
  })) {
    assert.equal(jsonYi.includes(text), false, `乙的包不得包含${label}`);
  }
  for (const [label, text] of Object.entries({
    乙atCut: 'Y01手背上旧伤还在疼',
    乙普通记忆: YI_PRIVATE.knowledge,
    乙关系变化: YI_PRIVATE.relationship,
    乙旧闻: YI_PRIVATE.priorHeard,
    乙旧话: YI_PRIVATE.priorSaid,
    乙先前外显: YI_PRIVATE.ownOutward,
    乙doing: YI_PRIVATE.doing,
    乙合成私念字段: YI_PRIVATE.privateNote,
    乙占位动作: YI_PRIVATE.ownOutward,
    乙视图basis: '在场看见 S01 抬手',
  })) {
    assert.equal(jsonJia.includes(text), false, `甲的包不得包含${label}`);
  }

  // 材料包白名单：不出现来源号、内部保留标记、withheld 标记或视图上的合成私念。
  for (const [name, json] of [['甲', jsonJia], ['乙', jsonYi]]) {
    assert.equal(json.includes(SOURCE_A), false, `${name} 包不得包含上一拍 sourceId`);
    assert.equal(json.includes('@cut:'), false, `${name} 包不得包含内部保留标记`);
    assert.equal(json.includes('withheld'), false, `${name} 包不得包含 withheld 标记`);
    assert.equal(json.includes('J01的私下顾虑'), false, `${name} 包不得包含甲合成私念`);
    assert.equal(json.includes('Y01的私下顾虑'), false, `${name} 包不得包含乙合成私念`);
  }
  // 甲、乙的视图与当前可见动作相同，但本人近况各归各的。
  assert.deepEqual(packetJia.perceived, packetYi.perceived);
  assert.notDeepEqual(packetJia.situation.atCut, packetYi.situation.atCut);
});

test('C14 checkActionReceipt 不受 atCut/私念/情绪材料左右；甲乙各自按本人已核请求认定收件', () => {
  const { JIA, YI, DOER: doer, viewJia, viewYi, builtJia, builtYi, JIA_PRIVATE, YI_PRIVATE } = isolatedPackets();

  // 按 runBeat 形状从真实最终材料构造本次请求事实：甲的视图/请求里带本人近况，乙只有自己的。
  const factJia = requestFactFor(JIA, builtJia.packet, 'candidate');
  const factYi = requestFactFor(YI, builtYi.packet, 'silent');
  const current = [factJia, factYi];
  assert.equal(checkActionReceipt(viewJia, current), 'verified', '甲：候选已核收件');
  assert.equal(checkActionReceipt(viewYi, current), 'verified', '乙：主动沉默也可核对材料实收，不推断为何沉默');

  // 在请求事实里附加甲的 atCut/情绪/私念字段（或乙自己的近况），收件结果不变。
  const withPrivate = [
    { ...factJia, atCut: JIA_PRIVATE.atCut, mood: 'J01心里发紧', privateNote: JIA_PRIVATE.privateNote, knowledge: [JIA_PRIVATE.knowledge] },
    { ...factYi, atCut: [...JIA_PRIVATE.atCut, ...YI_PRIVATE.atCut], mood: YI_PRIVATE.atCut[0], privateNote: YI_PRIVATE.privateNote },
  ];
  assert.equal(checkActionReceipt(viewJia, withPrivate), 'verified', '甲的收件判定不被本人 atCut/情绪材料左右');
  assert.equal(checkActionReceipt(viewYi, withPrivate), 'verified', '乙的收件判定不被甲/乙的 atCut/情绪材料左右');

  // 近况再丰富也不能替没有当前请求事实的人代签。
  assert.equal(checkActionReceipt(viewJia, []), 'unknown', '甲有 atCut 不等于本拍收到动作');
  assert.equal(checkActionReceipt(viewJia, [factYi]), 'unknown', '甲只有乙的请求事实，不能代签');
  assert.equal(checkActionReceipt(viewYi, [{ ...factJia, atCut: JIA_PRIVATE.atCut, mood: 'J01心里发紧' }]), 'unknown', '甲的 atCut/情绪/已核事实不能替乙签收');
  const yiUnverified = { ...factYi, requestVerified: false, atCut: YI_PRIVATE.atCut };
  assert.equal(checkActionReceipt(viewYi, [factJia, yiUnverified]), 'unknown', '乙的请求未核时，甲乙的近况都不能把 unknown 变成 verified');
  const yiTimeout = { ...yiUnverified, status: 'timeout' };
  assert.equal(checkActionReceipt(viewYi, [factJia, yiTimeout]), 'unknown');
  const jiaAtCutOnly = {
    actor: JIA,
    status: 'candidate',
    requestVerified: true,
    atCut: JIA_PRIVATE.atCut,
    mood: 'J01心里发紧',
    privateNote: JIA_PRIVATE.privateNote,
  };
  assert.equal(checkActionReceipt(viewJia, [jiaAtCutOnly]), 'unknown', 'atCut/情绪/私念不能代替实际请求里的 perceived');

  // 改变甲的 atCut 内容（换成另一套本人近况），甲、乙的收件结果都不变。
  const builtJiaOtherMood = buildActorPacket({
    actor: JIA,
    location: '渡口',
    present: [YI, doer],
    atCut: ['J01眼下已经平静'],
    perceptions: [viewJia, viewYi],
  });
  const factJiaOther = requestFactFor(JIA, builtJiaOtherMood.packet, 'candidate');
  assert.equal(checkActionReceipt(viewJia, [factJiaOther, factYi]), 'verified', '甲换一套本人近况，收件核对不变');
  assert.equal(checkActionReceipt(viewYi, [factJiaOther, factYi]), 'verified', '甲换一套本人近况，不影响乙的收件核对');

  // atCut 的既有覆盖与缺口：只覆盖上一处交接时本人可用的旧材料，只放在本人包里；
  // 它不证明本拍收到新动作，不是本拍 perceived，也不解决跨章情感连续性问题。
  // 本测试不检验“角色应该害怕/平静”；真实收件也不证明情绪、理解或记忆改变。
  assert.deepEqual(builtJia.packet.situation.atCut, { note: ACTOR_CUT_NOTE, items: JIA_PRIVATE.atCut });
  assert.deepEqual(builtYi.packet.situation.atCut, { note: ACTOR_CUT_NOTE, items: YI_PRIVATE.atCut });
  assert.deepEqual(builtJia.packet.perceived, [{ channel: 'saw', fragment: ACTION, recognizedFrom: doer }]);
  assert.deepEqual(builtYi.packet.perceived, [{ channel: 'saw', fragment: ACTION, recognizedFrom: doer }]);
  for (const item of JIA_PRIVATE.atCut) {
    assert.equal(builtJia.packet.perceived.some(perceived => perceived.fragment === item), false, 'atCut 旧近况不是本拍 perceived');
    assert.equal(builtJia.packet.memories.some(memory => memory.text === item), false, 'atCut 不混入普通记忆');
  }
  assert.equal(JSON.stringify(builtYi.packet).includes(JIA_PRIVATE.atCut[0]), false, '乙的包没有甲的 atCut');
  assert.equal(JSON.stringify(builtJia.packet).includes(YI_PRIVATE.atCut[0]), false, '甲的包没有乙的 atCut');
});
