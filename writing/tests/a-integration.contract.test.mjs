/**
 * A1 组合验收（主控独占）：四线跨接与统一复跑。
 *
 * 只调用 B/C/D/E 各自导出的测试辅助与已编译产品能力，不改产品、不注册支持函数。
 * 关键判断分开记录：
 * - B：P02 首拍是否收到、主笔是否选用、下一拍请求包是否真的含片段；
 * - C：计划是否接受候选、角色查询是否返回正内容、来源是否待核；
 * - D：承诺投影的结清依据、来源状态与待办条数；
 * - E：版本比较与只读上下文窗口是测试辅助；普通审核与试读在途是真实产品检查。
 *
 * 对现状允许、但不足以证明语义的“过强分支”（C 私念听闻、D 用许诺句提前结清）
 * 记录实际观察；若未来产品拒绝，保留其业务码供复验，不把错误行为写成应然契约。
 * 位置唯一、查询正内容、待办为零都不等于“人物听见”或“已经履行”。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { probeBeat } from './support/b-decision-trace.mjs';
import { probeHearing } from './support/c-hearing-basis.mjs';
import { probePromise } from './support/d-promise-basis.mjs';
import { locatePassage } from './support/e-passage-location.mjs';

const LINE = 'Q71改放七号格';
const HEARD_TEXT = 'P01说：“Q71改放七号格。”P02当面听清了。';
const HEARD_BASIS = 'P01说：“Q71改放七号格。”';
const UNSPOKEN_TEXT = 'P01想说Q71改放七号格，终究没开口。P02正在整理标签。';
const UNSPOKEN_BASIS = 'P01想说Q71改放七号格，终究没开口。';
const PROMISE_TEXT = 'P01答应P02：“我把Z17样卡交给你。”';
const PROMISE_QUOTE = '我把Z17样卡交给你。';
const DELIVERY_QUOTE = 'P01递出了Z17样卡，P02接过。';
const DELIVERED_TEXT = `${PROMISE_TEXT}\n\n${DELIVERY_QUOTE}`;
const MATTER = '交付Z17样卡';
const VERSION_A = 'V1';
const VERSION_B = 'V2';
const CONTEXT_LIMIT = 160;

function clone(value) {
  return structuredClone(value);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

/** 冻结并快照输入，证明辅助没有篡改传入对象。 */
async function probeFrozen(probe, input) {
  const frozen = deepFreeze(clone(input));
  const before = clone(frozen);
  const result = await probe(frozen);
  assert.deepEqual(frozen, before, '测试辅助不得改动传入对象');
  return result;
}

/** 测试侧段落序号：按空行分段，仅用于 A03 比较，不是产品能力。 */
function paragraphOf(text, offset) {
  const normalized = text.replace(/\r\n?/gu, '\n');
  return normalized.slice(0, offset).split(/\n\s*\n+/u).length - 1;
}

/** 安全摘要：只交编号、入口、观察值和人工判断项，不输出材料原文。 */
function obs(id, entries, observation, humanOnly) {
  console.log('OBS', JSON.stringify({ id, entries, observation, humanOnly }));
}

test('A01 同字不同来源：B 的未转送/只选不送与 C 的听闻候选查询分开，不互相反推', async () => {
  const bNone = await probeFrozen(probeBeat, { line: LINE, relay: 'none' });
  assert.equal(bNone.firstStatus, 'silent', 'P02 首拍是主动沉默，不是听完后的回答');
  assert.equal(bNone.selected, false);
  assert.equal(bNone.received, false, '未转送时没有任何后续收件');
  assert.equal(bNone.receivedFragment, null);
  assert.equal(bNone.calls, 2, '只有两人首拍各一份请求');

  const bSelected = await probeFrozen(probeBeat, { line: LINE, relay: 'selected' });
  assert.equal(bSelected.selected, true, 'selected 来自真实选用成功');
  assert.equal(bSelected.received, false, '只选用、没有开下一拍，不算收件');
  assert.equal(bSelected.receivedFragment, null);
  assert.equal(bSelected.calls, 2);

  const cHeard = await probeFrozen(probeHearing, {
    text: HEARD_TEXT,
    basisQuote: HEARD_BASIS,
    content: LINE,
    perceivedText: LINE,
  });
  assert.equal(cHeard.planOk, true);
  assert.equal(cHeard.code, null);
  // 现状正例：C 链对“明写当面听清”的候选返回正内容；它只代表角色查询结果。
  assert.equal(cHeard.returned, true);
  assert.equal(cHeard.sourceStatus, 'verified');
  assert.equal(cHeard.withheld, null);
  assert.equal(cHeard.otherCount, 0);

  // 两套来源各记各的字段，不合并成模糊的 ok，也不互相反推：
  // B.received 只来自假运行端后续请求包里的当前感知；C.returned 只来自角色知识查询。
  assert.equal(Object.hasOwn(bNone, 'returned'), false);
  assert.equal(Object.hasOwn(bSelected, 'returned'), false);
  assert.equal(Object.hasOwn(cHeard, 'received'), false);
  assert.equal(Object.hasOwn(cHeard, 'selected'), false);
  assert.equal(bNone.received, false);
  assert.notEqual(bNone.received, cHeard.returned, '同字在两套来源链上量的是不同事实');

  obs('A01', [
    'ActorStage.open/dispatch/select/next（确定性假运行端）',
    'planAdoption + WritingService.queryKnowledge',
  ], {
    bNone: { firstStatus: bNone.firstStatus, selected: bNone.selected, received: bNone.received, receivedFragment: bNone.receivedFragment, calls: bNone.calls },
    bSelected: { firstStatus: bSelected.firstStatus, selected: bSelected.selected, received: bSelected.received, calls: bSelected.calls },
    cHeard: { planOk: cHeard.planOk, code: cHeard.code, returned: cHeard.returned, sourceStatus: cHeard.sourceStatus, withheld: cHeard.withheld, otherCount: cHeard.otherCount },
    sameLineDifferentSources: true,
    sourcesKeptSeparate: true,
    receivedInferredFromReturned: false,
  }, [
    '主笔是否选用、为何选用该句',
    '人物是否真的听见（C.returned 只是查询拿到了内容）',
    '收到之后是否或为何回应',
  ]);
});

test('A02 同句不能只截中间：C 私念与实收两例在 E 定位出不同前后文，位置对不等于听见', async () => {
  const cPrivate = await probeFrozen(probeHearing, {
    text: UNSPOKEN_TEXT,
    basisQuote: UNSPOKEN_BASIS,
    content: LINE,
    perceivedText: LINE,
  });
  const cHeard = await probeFrozen(probeHearing, {
    text: HEARD_TEXT,
    basisQuote: HEARD_BASIS,
    content: LINE,
    perceivedText: LINE,
  });

  // 实收正例：候选进入计划，目标人查询到正内容。
  assert.equal(cHeard.planOk, true);
  assert.equal(cHeard.code, null);
  assert.equal(cHeard.returned, true);
  assert.equal(cHeard.sourceStatus, 'verified');

  // 私念例是“过强结果”观察：候选进计划并返回正内容只说明查询链现状，
  // 不说明这句话已经被 P02 听见。若未来产品拒绝，保留其业务码/扣留原因供复验。
  let privateBranch;
  if (cPrivate.planOk === true && cPrivate.returned === true) {
    assert.equal(cPrivate.code, null);
    assert.equal(cPrivate.sourceStatus, 'verified');
    assert.equal(cPrivate.withheld, null);
    assert.equal(cPrivate.otherCount, 0);
    privateBranch = 'current_overstrong_accepted';
  } else if (cPrivate.planOk === false) {
    assert.equal(typeof cPrivate.code, 'string');
    assert.ok(cPrivate.code.length > 0, '计划拒绝必须保留产品业务码');
    assert.equal(cPrivate.returned, null);
    assert.equal(cPrivate.sourceStatus, null);
    assert.equal(cPrivate.withheld, null);
    assert.equal(cPrivate.otherCount, null);
    privateBranch = 'current_rejected_by_plan';
  } else {
    assert.equal(cPrivate.returned, false);
    assert.ok(cPrivate.withheld !== null || cPrivate.sourceStatus !== 'verified', '未返回正内容必须留下扣留或待核状态');
    privateBranch = 'current_withheld_at_query';
  }

  const ePrivate = await probeFrozen(locatePassage, {
    versionId: VERSION_A,
    expectedVersionId: VERSION_A,
    text: UNSPOKEN_TEXT,
    quote: LINE,
  });
  const eHeard = await probeFrozen(locatePassage, {
    versionId: VERSION_A,
    expectedVersionId: VERSION_A,
    text: HEARD_TEXT,
    quote: LINE,
  });

  for (const [label, located] of [['私念例', ePrivate], ['实收例', eHeard]]) {
    assert.equal(located.versionId, VERSION_A, label);
    assert.equal(located.location, 'unique', `${label}：同一片段在本文只出现一次`);
    assert.equal(located.hits.length, 1, label);
    assert.equal(located.hits[0].quote, LINE, label);
    assert.equal(located.ordinary, 'pass', `${label}：普通审核只核对原句是否在同版正文内`);
    assert.equal(located.inflight, 'marked', `${label}：试读在途只标唯一原句`);
    assert.ok(located.hits[0].before.length <= CONTEXT_LIMIT, label);
    assert.ok(located.hits[0].after.length <= CONTEXT_LIMIT, label);
  }

  // 同一片段、同为 unique，但两份原文的前后文窗口必须不同；只截中间会把“想说没开口”
  // 与“当面听清”混成同一条“Q71改放七号格”。位置命中不等于人物听见。
  assert.notEqual(ePrivate.hits[0].offset, eHeard.hits[0].offset);
  assert.notEqual(ePrivate.hits[0].before, eHeard.hits[0].before);
  assert.notEqual(ePrivate.hits[0].after, eHeard.hits[0].after);
  assert.match(ePrivate.hits[0].before, /想说/u);
  assert.match(ePrivate.hits[0].after, /没开口/u);
  assert.match(eHeard.hits[0].before, /说：“/u);
  assert.match(eHeard.hits[0].after, /当面听清/u);
  assert.equal(ePrivate.hits[0].quote, eHeard.hits[0].quote);
  assert.equal(ePrivate.location, eHeard.location);

  obs('A02', [
    'planAdoption + WritingService.queryKnowledge',
    'validateReview + parseTrialInflightInput + locatePassage 自建窗口（测试辅助，非产品唯一性能力）',
  ], {
    cPrivate: { planOk: cPrivate.planOk, code: cPrivate.code, returned: cPrivate.returned, sourceStatus: cPrivate.sourceStatus, withheld: cPrivate.withheld, otherCount: cPrivate.otherCount, branch: privateBranch },
    cHeard: { planOk: cHeard.planOk, code: cHeard.code, returned: cHeard.returned, sourceStatus: cHeard.sourceStatus, withheld: cHeard.withheld, otherCount: cHeard.otherCount },
    ePrivate: { location: ePrivate.location, offset: ePrivate.hits[0].offset, beforeLength: ePrivate.hits[0].before.length, afterLength: ePrivate.hits[0].after.length, ordinary: ePrivate.ordinary, inflight: ePrivate.inflight },
    eHeard: { location: eHeard.location, offset: eHeard.hits[0].offset, beforeLength: eHeard.hits[0].before.length, afterLength: eHeard.hits[0].after.length, ordinary: eHeard.ordinary, inflight: eHeard.inflight },
    sameQuote: true,
    sameLocationLabel: true,
    contextsDiffer: true,
    uniqueLocationProvesHearing: false,
  }, [
    'P01 是否真的没说出口（叙述意图）',
    'P02 是否在场并听见（上下文是否充分）',
    '同一段文字在不同上下文里是否可能指同一件事',
  ]);
});

test('A03 许诺和履行分开：提前结清与实际交付的 E 定位、依据原句和待办数分开', async () => {
  // 传入的 settled 末尾各带一个空格：产品按依据原句 trim 后写入投影。
  // latestBasis 必须取实际查询投影，而不是原样复写参数。
  const earlySettledParam = `${PROMISE_QUOTE} `;
  const deliverySettledParam = `${DELIVERY_QUOTE} `;
  const dEarly = await probeFrozen(probePromise, {
    text: PROMISE_TEXT,
    content: MATTER,
    opened: PROMISE_QUOTE,
    settled: earlySettledParam,
  });
  const dDone = await probeFrozen(probePromise, {
    text: DELIVERED_TEXT,
    content: MATTER,
    opened: PROMISE_QUOTE,
    settled: deliverySettledParam,
  });

  // 实际交付：正常正例，必须能计划、结清并给出交付句依据。
  assert.equal(dDone.planOk, true);
  assert.equal(dDone.code, null);
  assert.equal(dDone.status, 'fulfilled');
  assert.equal(dDone.latestBasis, DELIVERY_QUOTE);
  assert.notEqual(dDone.latestBasis, deliverySettledParam, 'latestBasis 来自查询投影的 trim 后原句，不是参数复写');
  assert.equal(dDone.sourceStatus, 'verified');
  assert.equal(dDone.statusReview, 'verified');
  assert.equal(dDone.pending, 0);

  // 引用一律用 D 返回的 latestBasis 交 E；不用我们传入的参数充当依据。
  const eDone = await probeFrozen(locatePassage, {
    versionId: VERSION_A,
    expectedVersionId: VERSION_A,
    text: DELIVERED_TEXT,
    quote: dDone.latestBasis,
  });
  assert.equal(eDone.location, 'unique');
  assert.equal(eDone.hits.length, 1);
  assert.equal(eDone.hits[0].quote, DELIVERY_QUOTE);
  assert.equal(eDone.hits[0].offset, DELIVERED_TEXT.indexOf(DELIVERY_QUOTE));
  const doneParagraph = paragraphOf(DELIVERED_TEXT, eDone.hits[0].offset);
  assert.equal(doneParagraph, 1, '交付原句在后段');
  assert.equal(eDone.ordinary, 'pass');
  assert.equal(eDone.inflight, 'marked');

  // 提前结清（仍只有许诺句）：现状允许 fulfilled；这是过强分支，记录实际观察；
  // 若未来拒绝，保留拒绝码供复验，不把“待办零”当成履行证据。
  let earlyBranch;
  let eEarly = null;
  let earlyParagraph = null;
  let earlyOffset = null;
  let earlyPending = null;
  let earlyLatestBasisMatchesOpened = false;
  if (dEarly.planOk === true) {
    assert.equal(dEarly.code, null);
    assert.equal(typeof dEarly.latestBasis, 'string');
    assert.notEqual(dEarly.latestBasis, earlySettledParam, 'latestBasis 来自查询投影，不是参数复写');
    earlyLatestBasisMatchesOpened = dEarly.latestBasis === PROMISE_QUOTE;
    eEarly = await probeFrozen(locatePassage, {
      versionId: VERSION_A,
      expectedVersionId: VERSION_A,
      text: PROMISE_TEXT,
      quote: dEarly.latestBasis,
    });
    assert.equal(eEarly.location, 'unique');
    assert.equal(eEarly.hits.length, 1);
    assert.equal(eEarly.hits[0].quote, PROMISE_QUOTE);
    assert.equal(eEarly.ordinary, 'pass');
    assert.equal(eEarly.inflight, 'marked');
    earlyParagraph = paragraphOf(PROMISE_TEXT, eEarly.hits[0].offset);
    earlyOffset = eEarly.hits[0].offset;
    earlyPending = dEarly.pending;
    assert.equal(earlyParagraph, 0, '提前结清引用的仍是许诺段原句');
    if (dEarly.status === 'fulfilled') {
      earlyBranch = 'current_overstrong_accepted';
      assert.equal(dEarly.sourceStatus, 'verified');
      assert.equal(dEarly.statusReview, 'verified');
      assert.equal(dEarly.pending, 0);
      // 两例待办数都为 0：待办为零不能区分“已兑现”与“只把许诺句再报一次结清”。
      assert.equal(dEarly.pending, dDone.pending, '两例待办数相同，不能靠待办为零证明履行');
      assert.notEqual(earlyParagraph, doneParagraph, '两例依据不在同一段落');
      assert.notEqual(earlyOffset, eDone.hits[0].offset, '两例依据不在同一位置');
      assert.equal(dEarly.latestBasis, PROMISE_QUOTE, '提前结清的 latestBasis 仍指向许诺句');
      assert.notEqual(dDone.latestBasis, PROMISE_QUOTE, '实际交付的 latestBasis 指向交付句');
    } else {
      earlyBranch = `current_plan_status_${String(dEarly.status)}`;
      assert.equal(dEarly.pending, 1, '计划未结清时待办仍应在');
    }
  } else {
    assert.equal(dEarly.planOk, false);
    assert.equal(typeof dEarly.code, 'string');
    assert.ok(dEarly.code.length > 0, '计划拒绝必须保留产品业务码');
    assert.equal(dEarly.status, null);
    assert.equal(dEarly.latestBasis, null);
    assert.equal(dEarly.sourceStatus, null);
    assert.equal(dEarly.statusReview, null);
    assert.equal(dEarly.pending, null);
    earlyBranch = 'current_rejected_by_plan';
  }

  obs('A03', [
    'planAdoption + projectPromises + WritingService.queryStoryRecords',
    'validateReview + parseTrialInflightInput + locatePassage 自建窗口（测试辅助）',
  ], {
    dEarly: {
      planOk: dEarly.planOk,
      code: dEarly.code,
      status: dEarly.status,
      pending: dEarly.pending,
      latestBasisMatchesOpened: earlyLatestBasisMatchesOpened,
      latestBasisEchoedRawParam: dEarly.latestBasis === earlySettledParam,
      branch: earlyBranch,
    },
    dDone: {
      planOk: dDone.planOk,
      status: dDone.status,
      pending: dDone.pending,
      latestBasisMatchesDelivery: dDone.latestBasis === DELIVERY_QUOTE,
      latestBasisEchoedRawParam: dDone.latestBasis === deliverySettledParam,
      statusReview: dDone.statusReview,
    },
    eEarly: { location: eEarly?.location ?? null, paragraph: earlyParagraph, offset: earlyOffset, ordinary: eEarly?.ordinary ?? null, inflight: eEarly?.inflight ?? null },
    eDone: { location: eDone.location, paragraph: doneParagraph, offset: eDone.hits[0].offset, ordinary: eDone.ordinary, inflight: eDone.inflight },
    pendingZeroCannotProvePerformance: earlyBranch === 'current_overstrong_accepted' && dEarly.pending === dDone.pending && dDone.pending === 0,
  }, [
    '提前结清是否真的履行（正文只有许诺句）',
    '实际交付是否在同段兑现（仍要主笔读上下文）',
    '“待办为零”是否足以证明承诺已完成',
  ]);
});

test('A04 跨版与失效：E 版本身份可区分；C/D 来源漂移只在查询端生效，不改输入、不写回、不留缓存', async () => {
  // 同文同偏移换版：正文与偏移相同，仅外部版本身份不同；错版不得返回命中或片段。
  const wrongVersion = await probeFrozen(locatePassage, {
    versionId: VERSION_B,
    expectedVersionId: VERSION_A,
    text: DELIVERED_TEXT,
    quote: DELIVERY_QUOTE,
  });
  assert.equal(wrongVersion.versionId, VERSION_B);
  assert.equal(wrongVersion.location, 'version_mismatch');
  assert.equal(wrongVersion.hits.length, 0, '版本不符不返回任何命中/偏移/其他版本片段');
  assert.equal(wrongVersion.ordinary, null, '未执行的下游产品检查为 null');
  assert.equal(wrongVersion.inflight, null);
  assert.equal(Object.hasOwn(wrongVersion, 'offset'), false);
  assert.equal(JSON.stringify(wrongVersion).includes(DELIVERY_QUOTE), false, '版本不符不得带出其他版本的原句片段');

  const v1 = await probeFrozen(locatePassage, {
    versionId: VERSION_A,
    expectedVersionId: VERSION_A,
    text: DELIVERED_TEXT,
    quote: DELIVERY_QUOTE,
  });
  const v2 = await probeFrozen(locatePassage, {
    versionId: VERSION_B,
    expectedVersionId: VERSION_B,
    text: DELIVERED_TEXT,
    quote: DELIVERY_QUOTE,
  });
  assert.equal(v1.versionId, VERSION_A);
  assert.equal(v2.versionId, VERSION_B);
  assert.equal(v1.location, 'unique');
  assert.equal(v2.location, 'unique');
  assert.equal(v1.hits.length, 1);
  assert.equal(v2.hits.length, 1);
  assert.equal(v1.hits[0].offset, v2.hits[0].offset, '两份版本标识下正文与偏移相同');
  assert.equal(v1.hits[0].quote, DELIVERY_QUOTE);
  assert.equal(v2.hits[0].quote, DELIVERY_QUOTE);
  assert.equal(v1.ordinary, 'pass');
  assert.equal(v2.ordinary, 'pass');
  assert.equal(v1.inflight, 'marked');
  assert.equal(v2.inflight, 'marked');

  const v1Wrong = await probeFrozen(locatePassage, {
    versionId: VERSION_A,
    expectedVersionId: VERSION_B,
    text: DELIVERED_TEXT,
    quote: DELIVERY_QUOTE,
  });
  assert.equal(v1Wrong.location, 'version_mismatch');
  assert.equal(v1Wrong.hits.length, 0);
  assert.equal(v1Wrong.versionId, VERSION_A);

  // C 来源漂移：正常查询给正内容；只改查询端章文件副本后扣留正内容并标 file_changed。
  const cCase = { text: HEARD_TEXT, basisQuote: HEARD_BASIS, content: LINE, perceivedText: LINE };
  const cBase = await probeFrozen(probeHearing, cCase);
  assert.equal(cBase.planOk, true);
  assert.equal(cBase.code, null);
  assert.equal(cBase.returned, true);
  assert.equal(cBase.sourceStatus, 'verified');
  assert.equal(cBase.withheld, null);
  const cDrift = await probeFrozen(probeHearing, { ...cCase, drift: true });
  assert.equal(cDrift.planOk, true);
  assert.equal(cDrift.returned, false, '来源漂移后扣留正内容');
  assert.equal(cDrift.sourceStatus, 'file_changed');
  assert.equal(cDrift.withheld, 'source_unverified');
  assert.equal(cDrift.otherCount, 0);
  const cAfter = await probeFrozen(probeHearing, cCase);
  assert.deepEqual(cAfter, cBase, '漂移只在本次查询的内存副本，不写回、不残留');

  // D 来源漂移：正常查询为 verified 且待办为零；漂移后仍记 fulfilled，但标待核并回到待办。
  const dCase = { text: DELIVERED_TEXT, content: MATTER, opened: PROMISE_QUOTE, settled: DELIVERY_QUOTE };
  const dBase = await probeFrozen(probePromise, dCase);
  assert.equal(dBase.planOk, true);
  assert.equal(dBase.status, 'fulfilled');
  assert.equal(dBase.statusReview, 'verified');
  assert.equal(dBase.sourceStatus, 'verified');
  assert.equal(dBase.pending, 0);
  const dDrift = await probeFrozen(probePromise, { ...dCase, drift: true });
  assert.equal(dDrift.planOk, true);
  assert.equal(dDrift.status, 'fulfilled', '结清依据失效时不擅自改回 open');
  assert.equal(dDrift.statusReview, 'needs_review');
  assert.equal(dDrift.sourceStatus, 'file_changed');
  assert.equal(dDrift.pending, 1, '结清待核的承诺不能从待办查询消失');
  assert.equal(dDrift.latestBasis, DELIVERY_QUOTE, '投影原句仍在，但来源已待核');
  const dAfter = await probeFrozen(probePromise, dCase);
  assert.deepEqual(dAfter, dBase, '漂移不写回索引/章文件，也不留下缓存');

  // 重跑独立：不依赖其他用例留下的文件或缓存；同一输入再次调用得到同一观察。
  const v2Again = await probeFrozen(locatePassage, {
    versionId: VERSION_B,
    expectedVersionId: VERSION_B,
    text: DELIVERED_TEXT,
    quote: DELIVERY_QUOTE,
  });
  assert.deepEqual(v2Again, v2);

  // A1 中唯一面向演员的调用是 B 的确定性假运行端；未转送时该句不进入 P02 首拍请求。
  // C/D/E 探针只走内存计划与只读查询，没有向角色发送材料的入口；真实模型/演员未被调用。
  const bNoneAfter = await probeFrozen(probeBeat, { line: LINE, relay: 'none' });
  assert.equal(bNoneAfter.firstStatus, 'silent');
  assert.equal(bNoneAfter.received, false);
  assert.equal(bNoneAfter.calls, 2);

  obs('A04', [
    'validateReview + parseTrialInflightInput + locatePassage 自建版本/窗口（测试辅助）',
    'planAdoption + WritingService.queryKnowledge / queryStoryRecords',
    'ActorStage.open/dispatch（确定性假运行端）',
  ], {
    eWrongVersion: {
      versionId: wrongVersion.versionId,
      location: wrongVersion.location,
      hitCount: wrongVersion.hits.length,
      ordinary: wrongVersion.ordinary,
      inflight: wrongVersion.inflight,
      leaksQuote: JSON.stringify(wrongVersion).includes(DELIVERY_QUOTE),
    },
    eCorrectVersions: {
      v1: { versionId: v1.versionId, location: v1.location, offset: v1.hits[0].offset, ordinary: v1.ordinary, inflight: v1.inflight },
      v2: { versionId: v2.versionId, location: v2.location, offset: v2.hits[0].offset, ordinary: v2.ordinary, inflight: v2.inflight },
      sameOffset: v1.hits[0].offset === v2.hits[0].offset,
    },
    cDrift: {
      base: { returned: cBase.returned, sourceStatus: cBase.sourceStatus, withheld: cBase.withheld },
      drift: { returned: cDrift.returned, sourceStatus: cDrift.sourceStatus, withheld: cDrift.withheld },
      afterFresh: { returned: cAfter.returned, sourceStatus: cAfter.sourceStatus, withheld: cAfter.withheld },
    },
    dDrift: {
      base: { status: dBase.status, statusReview: dBase.statusReview, sourceStatus: dBase.sourceStatus, pending: dBase.pending },
      drift: { status: dDrift.status, statusReview: dDrift.statusReview, sourceStatus: dDrift.sourceStatus, pending: dDrift.pending },
      afterFresh: { status: dAfter.status, statusReview: dAfter.statusReview, pending: dAfter.pending },
    },
    inputsMutated: false,
    driftPersistedAfterFreshCall: false,
    cachesOrResidualFilesUsed: false,
    actorRuntime: 'B 的确定性假运行端；未转送时 P02 首拍请求不含该句',
    p02ReceivedLineAfterDriftChecks: bNoneAfter.received,
  }, [
    '真实文件中版本身份如何确定（本测试只比较外部给定标识）',
    '依据待核后应由谁判断、如何修复',
    '只读窗口是否足以支撑主笔的事实判断',
  ]);
});
