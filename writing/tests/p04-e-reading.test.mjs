/**
 * 并行 04｜E 原文与取舍：traceQuote 的独立单测（只用合成编号与合成文本）。
 *
 * 只导入现有 dist、本组两件与 Node 内建；不调用模型、不读真实作品/聊天/凭据/文件/环境/时间/随机数，
 * 不联网、不写盘、不引用机器路径。所有 P01/P02/P03、X11/M66、W8 与短句均为合成夹具。
 *
 * 本线只核对两件事：
 * 1. traceQuote 是否按 045 旧规则在同版原文中给出原句位置（points/more），版本门禁、空白、截断、
 *    多处、换行、emoji、畸形输入不崩；
 * 2. 位置能说明什么、不能说明什么：同字同位置可跨版、同句可由不同人说出/做出、同一词可被否定/回想/改写；
 *    甲乙原文一样也不代表转送一样；改稿也不代表试演跟着改。原文定位是给人回读的依据，不是语义机。
 *
 * 真实产品对照只读既有 045 函数：open/record/select/validate/advance、selectActionSources、
 * checkActionReceipt、buildStageActionReceipt、renderActionReceipt、buildActorPacket、
 * buildPreviewBasisCheck、renderPreviewBasisHint 与 locatePreviewBasis。本测试不改任何产品、提示词或旧件。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderActionReceipt } from '../dist/adapters/desktop/action-receipt-hint.js';
import { buildPreviewBasisCheck, renderPreviewBasisHint } from '../dist/adapters/desktop/preview-basis.js';
import { buildStageActionReceipt } from '../dist/application/stage-action-receipt.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { checkActionReceipt } from '../dist/domain/action-receipt.js';
import { selectActionSources } from '../dist/domain/action-sources.js';
import {
  advanceStageScene,
  openStageScene,
  recordStageBeat,
  selectStageCandidates,
  validateDeliveries,
} from '../dist/domain/actor-stage.js';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';
import { traceQuote } from './support/p04-e.mjs';

const LF = text => text.replace(/\r\n?/gu, '\n');
const RESULT_KEYS = ['more', 'points'];
const POINT_KEYS = ['line', 'offset'];

const P01 = 'P01';
const P03 = 'P03';
const SPEECH = 'X11';
const ACTION = 'M66';
const NOW = '2026-01-01T00:00:00.000Z';
const NEXT = '2026-01-01T00:00:01.000Z';

/** 合成旧场正文：P01 说 X11、同刻做 M66；P03 在柜边。甲乙两案共用同一版文字。 */
const OLD_TEXT = 'P01说：“X11。”\nP01做了M66。P03在柜边。';

/** 两案共有的合成取舍条件：保留说听项；它不是版本身份，也不由 E 的结果推出。 */
const SPEECH_RELATION = 'keep';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** 结果形状：只有 points/more；points 最多 3 个、按 offset 严格递增；more 真时必已给满 3 点。 */
function assertResultShape(result) {
  assert.notEqual(result, null, '合法调用不应返回 null');
  assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS);
  assert.equal(Array.isArray(result.points), true);
  assert.equal(typeof result.more, 'boolean');
  assert.equal(result.points.length <= 3, true, '最多只给前 3 个起点');
  let previousOffset = -1;
  for (const point of result.points) {
    assert.deepEqual(Object.keys(point).sort(), POINT_KEYS);
    assert.equal(Number.isInteger(point.offset) && point.offset >= 0, true, 'offset 须为 0 起整数');
    assert.equal(Number.isInteger(point.line) && point.line >= 1, true, 'line 须为 1 起整数');
    assert.equal(point.offset > previousOffset, true, '起点须按正文顺序严格递增');
    previousOffset = point.offset;
  }
  assert.equal(result.more && result.points.length !== 3, false, 'more 为真时须已给满前 3 点');
}

/**
 * 合法调用：核对形状、普通 JSON 圆环，并与 045 原函数直接对照 points/more。
 * 版本门禁、类型错误与空版本另行直接调用 traceQuote 检查，不走这里。
 */
function trace(text, quote, versionId = 'V-E', expectedVersionId = versionId) {
  const result = traceQuote({ text, quote, versionId, expectedVersionId });
  assertResultShape(result);
  const direct = locatePreviewBasis(text, quote);
  assert.deepEqual(
    result,
    { points: direct.points, more: direct.more },
    '结果须只含 045 原函数的 points/more',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, '结果须是普通 JSON 数据');
  return result;
}

function obs(id, scope, observed, note) {
  console.log('OBS', JSON.stringify({ id, scope, observed, note }));
}

/* ------------------------------------------------------------------ */
/* 合成试演夹具：真实 open → record → select → validate → advance      */
/* ------------------------------------------------------------------ */

/** 普通续写场：P01 在场说话，P03 在柜边；未决两条。 */
function openOldScene() {
  const opened = openStageScene({
    sceneId: 'scene-e-1',
    sessionId: 'session-e',
    workspaceKey: 'synthetic-workspace-e',
    registered: true,
    opening: false,
    projectId: 'project-e',
    branchId: 'main',
    continuationId: 'cont-e',
    predecessor: { chapterId: 'ch-e1', revisionId: 'rev-e1', order: 1 },
  }, {
    location: '编号柜边',
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P03, feedback: 'none' },
    ],
    unresolved: ['U01', 'U02'],
  }, NOW);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return opened.scene;
}

/**
 * 真实走一遍 045 试演：P01 的 speak 候选带同刻 actionText=M66 并被选用；
 * deliverAction=false（甲）只把 heard X11 转给 P03，true（乙）再加 saw M66；
 * 下一拍 P03 提交 silent 候选（主动沉默）。返回真实产物供回执/材料/动作来源核对。
 */
function makeTrial({ deliverAction }) {
  const before = openOldScene();
  const recorded = recordStageBeat(before, [
    {
      actor: P01,
      status: 'candidate',
      candidate: { candidateId: 'ignored', actor: P01, outcome: 'speak', text: SPEECH, actionText: ACTION },
    },
  ], NOW);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const p01Candidate = recorded.beat.rows[0].candidate;
  assert.equal(p01Candidate.outcome, 'speak');
  assert.equal(p01Candidate.actionText, ACTION);
  const selected = selectStageCandidates(recorded.beat, [p01Candidate.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));

  const deliveries = [
    {
      fromCandidateId: p01Candidate.candidateId,
      toHolder: P03,
      fragment: SPEECH,
      basis: 'P03 当面听见 P01',
      channel: 'heard',
      recognizedFrom: P01,
    },
    ...(deliverAction ? [{
      fromCandidateId: p01Candidate.candidateId,
      toHolder: P03,
      fragment: ACTION,
      basis: 'P03 在柜边看见 P01',
      channel: 'saw',
      recognizedFrom: P01,
    }] : []),
  ];
  const validated = validateDeliveries(before, selected.beat, deliveries);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  const advanced = advanceStageScene(before, validated.perceptions, [P03], NEXT);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const after = advanced.scene;

  // P03 的下一拍候选：主动沉默（沉默候选不进 selected，这里只要求真实记录到它）。
  const silenceRecorded = recordStageBeat(after, [
    {
      actor: P03,
      status: 'candidate',
      candidate: { candidateId: 'ignored', actor: P03, outcome: 'silent', text: '' },
    },
  ], NEXT);
  assert.equal(silenceRecorded.ok, true, JSON.stringify(silenceRecorded));
  const p03Silent = silenceRecorded.beat.rows[0].candidate;
  assert.equal(p03Silent.actor, P03);
  assert.equal(p03Silent.outcome, 'silent');

  // 本拍实际请求事实：P03 收到 X11（两案都有）；乙还收到 M66。
  const current = [{
    actor: P03,
    status: 'candidate',
    requestVerified: true,
    candidateId: p03Silent.candidateId,
    perceived: validated.perceptions.map(view => ({
      channel: view.channel,
      fragment: view.fragment,
      ...(view.recognizedFrom === undefined ? {} : { recognizedFrom: view.recognizedFrom }),
      ...(view.sourceId === undefined ? {} : { sourceId: view.sourceId }),
    })),
  }];
  // 上一拍实际请求事实：P01 的候选请求已核。
  const prior = [{
    actor: P01,
    status: 'candidate',
    requestVerified: true,
    candidateId: p01Candidate.candidateId,
    perceived: [],
  }];
  return {
    before, beat: selected.beat, after, p01Candidate, p03Silent,
    views: validated.perceptions, prior, current,
  };
}

/** 真实组合回执，并在成功 next 回包上渲染；返回组合结果与渲染文本。 */
function receiptOf(trial) {
  const receipt = buildStageActionReceipt({
    before: trial.before,
    beat: trial.beat,
    after: trial.after,
    prior: trial.prior,
    views: trial.views,
    current: trial.current,
  });
  assert.notEqual(receipt, undefined, '组合回执应成立');
  assert.equal(receipt.scope, 'stage_next_only');
  const rendered = renderActionReceipt({
    ok: true,
    action: 'next',
    beat: trial.after.beat,
    unresolved: trial.after.unresolved,
    candidatesOnly: true,
    stateWritten: false,
    actionReceipt: receipt,
  });
  assert.equal(typeof rendered, 'string', '真实回执应在成功 next 回包上渲染');
  return { receipt, rendered };
}

/** 真实材料包：P03 本拍实际拿到的材料（按人白名单裁剪）。 */
function packetOf(trial) {
  return buildActorPacket({
    actor: P03,
    location: '编号柜边',
    present: [P01],
    perceptions: trial.views,
  }).packet;
}

/* ------------------------------------------------------------------ */
/* E01 同字同位置异版与版本门禁                                        */
/* ------------------------------------------------------------------ */

test('E01 同字同位置异版与版本门禁：同句同偏移、错版不定位；空版本、缺省与畸形入参都返回 null', () => {
  const V1 = 'P01留下W8。\nP01说：“X11。”';
  const V2 = 'P01带走W8。\nP01说：“X11。”';
  const QUOTE = 'P01说：“X11。”';
  assert.equal(V1.length, 20);
  assert.equal(V2.length, 20);
  assert.equal(V1.indexOf(QUOTE), 9);
  assert.equal(V2.indexOf(QUOTE), 9);
  assert.equal(V1.indexOf('W8'), 5);
  assert.equal(V2.indexOf('W8'), 5);
  assert.equal(V1.slice(3, 5), '留下');
  assert.equal(V2.slice(3, 5), '带走');

  // 同一句、同一偏移（第 2 行第 9 个 UTF-16 单元），前后事件相反；各自同版时 E 给出完全相同的位置。
  const v1 = trace(V1, QUOTE, 'V1', 'V1');
  const v2 = trace(V2, QUOTE, 'V2', 'V2');
  assert.deepEqual(v1, { points: [{ offset: 9, line: 2 }], more: false });
  assert.deepEqual(v2, v1);
  assert.notEqual(V1, V2);

  // 同一个词 W8 也落在同一偏移，但“留下/带走”不同；E 只报位置，不判哪一版为真。
  const w8v1 = trace(V1, 'W8', 'V1', 'V1');
  const w8v2 = trace(V2, 'W8', 'V2', 'V2');
  assert.deepEqual(w8v1, { points: [{ offset: 5, line: 1 }], more: false });
  assert.deepEqual(w8v2, w8v1);

  // 版本门禁：两个 versionId 任一方向不同或只差首尾空白都返回 null，不给位置、不调原函数。
  for (const [label, input] of [
    ['所查 V2、实际 V1', { text: V1, quote: QUOTE, versionId: 'V2', expectedVersionId: 'V1' }],
    ['所查 V1、实际 V2', { text: V1, quote: QUOTE, versionId: 'V1', expectedVersionId: 'V2' }],
    ['版本首尾空白不相等', { text: V1, quote: QUOTE, versionId: 'V1 ', expectedVersionId: 'V1' }],
    ['版本大小写不相等', { text: V1, quote: QUOTE, versionId: 'v1', expectedVersionId: 'V1' }],
  ]) {
    assert.equal(traceQuote(input), null, label);
  }

  // 版本标识一致时 E 只比较调用方给出的两个标识，不认证正文属于该版（没有哈希输入，见 OBS 未证实项）。
  const identifierOnly = trace(V1, QUOTE, 'V2', 'V2');
  assert.deepEqual(identifierOnly, v1);

  // 入参不是对象 / 缺字段 / 类型不合法：一律 null，不抛错。
  for (const [label, input] of [
    ['无参数', undefined],
    ['null', null],
    ['数组', [V1]],
    ['字符串', V1],
    ['数字', 1],
    ['布尔', true],
    ['函数', () => V1],
    ['空对象', {}],
    ['缺 text', { quote: QUOTE, versionId: 'V1', expectedVersionId: 'V1' }],
    ['缺 quote', { text: V1, versionId: 'V1', expectedVersionId: 'V1' }],
    ['缺 versionId', { text: V1, quote: QUOTE, expectedVersionId: 'V1' }],
    ['缺 expectedVersionId', { text: V1, quote: QUOTE, versionId: 'V1' }],
    ['text 为 null', { text: null, quote: QUOTE, versionId: 'V1', expectedVersionId: 'V1' }],
    ['text 为数字', { text: 1, quote: QUOTE, versionId: 'V1', expectedVersionId: 'V1' }],
    ['text 为对象', { text: { value: V1 }, quote: QUOTE, versionId: 'V1', expectedVersionId: 'V1' }],
    ['quote 为 null', { text: V1, quote: null, versionId: 'V1', expectedVersionId: 'V1' }],
    ['quote 为数字', { text: V1, quote: 1, versionId: 'V1', expectedVersionId: 'V1' }],
    ['quote 为数组', { text: V1, quote: [QUOTE], versionId: 'V1', expectedVersionId: 'V1' }],
    ['versionId 为空串', { text: V1, quote: QUOTE, versionId: '', expectedVersionId: '' }],
    ['versionId 纯空白', { text: V1, quote: QUOTE, versionId: '   ', expectedVersionId: '   ' }],
    ['versionId 为 null', { text: V1, quote: QUOTE, versionId: null, expectedVersionId: 'V1' }],
    ['versionId 为数字', { text: V1, quote: QUOTE, versionId: 1, expectedVersionId: 1 }],
    ['versionId 为对象', { text: V1, quote: QUOTE, versionId: {}, expectedVersionId: {} }],
    ['expectedVersionId 为空白', { text: V1, quote: QUOTE, versionId: 'V1', expectedVersionId: '\t\n' }],
    ['versionId 为 String 对象', { text: V1, quote: QUOTE, versionId: new String('V1'), expectedVersionId: 'V1' }],
  ]) {
    assert.equal(traceQuote(input), null, label);
  }

  // 空白引文与空正文是合法字符串：不补点、不退回全稿；非字符串引文才是类型不合法。
  for (const blank of ['', ' ', '\t\r\n', '\u3000']) {
    assert.deepEqual(trace(V1, blank, 'V1', 'V1'), { points: [], more: false }, `空白引文不应命中：${JSON.stringify(blank)}`);
  }
  assert.deepEqual(trace('', QUOTE, 'V1', 'V1'), { points: [], more: false });
  assert.deepEqual(trace('   ', QUOTE, 'V1', 'V1'), { points: [], more: false });

  // 输入冻结不改写；重复调用稳定，返回新对象；改一次返回不污染后续调用。
  const frozenInput = deepFreeze({ text: V2, quote: QUOTE, versionId: 'V2', expectedVersionId: 'V2', extra: 'ignored' });
  const snapshot = structuredClone(frozenInput);
  const first = traceQuote(frozenInput);
  const second = traceQuote(frozenInput);
  assert.deepEqual(first, v2);
  assert.deepEqual(second, v2);
  assert.deepEqual(frozenInput, snapshot);
  assert.notEqual(first, second);
  assert.notEqual(first.points, second.points);
  assert.notEqual(first.points[0], second.points[0]);
  first.points[0].offset = 999;
  first.more = true;
  first.points.push({ offset: 0, line: 1 });
  assert.deepEqual(trace(V2, QUOTE, 'V2', 'V2'), v2, '返回结果被改动后新调用仍须重新定位');

  // 恶意 Proxy / 抛错 getter：不崩，按 null 处理。
  const throwingProxy = new Proxy({}, { get() { throw new Error('CANARY_PROXY_GET'); } });
  assert.equal(traceQuote(throwingProxy), null);
  const throwingGetter = { text: V1, quote: QUOTE, expectedVersionId: 'V1' };
  Object.defineProperty(throwingGetter, 'versionId', {
    enumerable: true,
    configurable: true,
    get() { throw new Error('CANARY_VERSION_GETTER'); },
  });
  assert.equal(traceQuote(throwingGetter), null);

  // 只输出 points/more：不回显正文、人物、版本号、路径或命中类别。
  for (const result of [v1, v2, w8v1, identifierOnly]) {
    const serialized = JSON.stringify(result);
    assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS);
    for (const forbidden of ['P01', 'W8', 'X11', 'V1', 'V2', 'match', 'unique', '\\', '/']) {
      assert.equal(serialized.includes(forbidden), false, `结果不应包含 ${JSON.stringify(forbidden)}`);
    }
  }

  obs('E01', 'same-word-same-position-different-version', {
    quoteOffsets: [v1.points[0].offset, v2.points[0].offset],
    quoteLines: [v1.points[0].line, v2.points[0].line],
    wordOffsets: [w8v1.points[0].offset, w8v2.points[0].offset],
    surroundingVerbs: ['留下', '带走'],
    mismatchReturnsNull: true,
    emptyVersionReturnsNull: true,
    identifierOnlyComparison: true,
    outputOnlyPointsMore: true,
  }, '同句同偏移、同词同偏移都可跨版相同；E 只比较调用方给出的两个版本标识，不认证真实文件；哪一版为真须主笔判断。');
});

/* ------------------------------------------------------------------ */
/* E02 重复句不同人                                                    */
/* ------------------------------------------------------------------ */

test('E02 重复句不同人：同句由不同人说出/做出时各出现处都列出，不归属到某个人', () => {
  const REPEAT = 'P01说：“X11。”\nP02说：“X11。”\nP03站在柜边。';
  const both = trace(REPEAT, 'X11', 'V-REP', 'V-REP');
  assert.deepEqual(both, { points: [{ offset: 6, line: 1 }, { offset: 18, line: 2 }], more: false });
  assert.equal(both.points.length, 2, '两处都给出，不默认第一条或最后一条');

  // 只去掉主语时，同一句仍有两处；E 不把其中一处当“本意”。
  const shared = trace(REPEAT, '说：“X11。”', 'V-REP', 'V-REP');
  assert.deepEqual(shared, { points: [{ offset: 3, line: 1 }, { offset: 15, line: 2 }], more: false });

  // 把主语写进引文才各自唯一；结果仍只有偏移/行号，不含人名。
  const first = trace(REPEAT, 'P01说：“X11。”', 'V-REP', 'V-REP');
  const second = trace(REPEAT, 'P02说：“X11。”', 'V-REP', 'V-REP');
  assert.deepEqual(first, { points: [{ offset: 0, line: 1 }], more: false });
  assert.deepEqual(second, { points: [{ offset: 12, line: 2 }], more: false });

  // 两版同字同位置、说话人不同：E 的结果完全一样，不能据此认定是谁说的。
  const BY_P01 = 'P01说：“X11。”';
  const BY_P02 = 'P02说：“X11。”';
  const p01 = trace(BY_P01, 'X11', 'V-P01', 'V-P01');
  const p02 = trace(BY_P02, 'X11', 'V-P02', 'V-P02');
  assert.deepEqual(p01, { points: [{ offset: 6, line: 1 }], more: false });
  assert.deepEqual(p02, p01);

  // 同一动作词由不同人做出：两处都给出；整句才各自唯一，不能把同字当同一件事。
  const ACTION_REPEAT = 'P01做了M66。\nP02做了M66。';
  const m66 = trace(ACTION_REPEAT, 'M66', 'V-ACT', 'V-ACT');
  assert.deepEqual(m66, { points: [{ offset: 5, line: 1 }, { offset: 15, line: 2 }], more: false });
  const p01act = trace(ACTION_REPEAT, 'P01做了M66。', 'V-ACT', 'V-ACT');
  const p02act = trace(ACTION_REPEAT, 'P02做了M66。', 'V-ACT', 'V-ACT');
  assert.deepEqual(p01act, { points: [{ offset: 0, line: 1 }], more: false });
  assert.deepEqual(p02act, { points: [{ offset: 10, line: 2 }], more: false });

  // 结果只含 offset/line/more，不含说话人、动作人或归属字段。
  for (const result of [both, shared, first, second, p01, p02, m66, p01act, p02act]) {
    const serialized = JSON.stringify(result);
    for (const forbidden of ['P01', 'P02', 'P03', 'X11', 'M66', 'actor', 'speaker', 'holder', 'owner']) {
      assert.equal(serialized.includes(forbidden), false, `结果不应包含 ${JSON.stringify(forbidden)}`);
    }
  }

  obs('E02', 'repeated-sentence-different-people', {
    speechOffsets: both.points.map(point => point.offset),
    speechLines: both.points.map(point => point.line),
    sameQuoteDifferentSpeakers: { offsets: [p01.points[0].offset, p02.points[0].offset], identicalResult: true },
    actionOffsets: m66.points.map(point => point.offset),
    attributedSpeaker: false,
    attributedActor: false,
    wholeSentenceDistinguishes: true,
  }, '程序能列出所有出现处并保留主语不同的两种整句；仅凭短句/同字命中不能确定是谁说、谁做，更不能把同字当同一事件。');
});

/* ------------------------------------------------------------------ */
/* E03 多处与截断                                                      */
/* ------------------------------------------------------------------ */

test('E03 多处与截断：超过三处只给前三点并标 more；正文截断或引文改写不补点，空白引文返回空', () => {
  // 5 处：只给前 3 点并标 more；第 4 处确实存在但不返回。
  const MULTI = '甲说：“M66。”\n乙说：“M66。”\n丙说：“M66。”\n丁说：“M66。”\n戊说：“M66。”';
  const multi = trace(MULTI, 'M66', 'V-MULTI', 'V-MULTI');
  assert.deepEqual(multi, { points: [{ offset: 4, line: 1 }, { offset: 14, line: 2 }, { offset: 24, line: 3 }], more: true });
  assert.equal(multi.points.length, 3);
  assert.equal(MULTI.indexOf('M66', 25) >= 0, true, '第 4 处确实存在，但不得进入 points');

  // 正好 4 处：前 3 点 + more 真；正好 3 处：more 假。
  const four = trace('M66。M66。M66。M66。', 'M66', 'V-FOUR', 'V-FOUR');
  assert.deepEqual(four, { points: [{ offset: 0, line: 1 }, { offset: 4, line: 1 }, { offset: 8, line: 1 }], more: true });
  const three = trace('M66。M66。M66。', 'M66', 'V-THREE', 'V-THREE');
  assert.deepEqual(three, { points: [{ offset: 0, line: 1 }, { offset: 4, line: 1 }, { offset: 8, line: 1 }], more: false });

  // 重叠起点计入：5 个“甲”里“甲甲”有 4 个起点，只给前 3 个且 more 真。
  const overlap = trace('甲甲甲甲甲', '甲甲', 'V-OV', 'V-OV');
  assert.deepEqual(overlap, { points: [{ offset: 0, line: 1 }, { offset: 1, line: 1 }, { offset: 2, line: 1 }], more: true });

  // 正文截断：少尾字、少标点、少动作名时，逐字引文不命中；不按前缀/近似位置补点。
  assert.deepEqual(trace('P01说：“X11。', 'P01说：“X11。”', 'V-TR', 'V-TR'), { points: [], more: false });
  assert.deepEqual(trace('P01做了M66', 'P01做了M66。', 'V-TR', 'V-TR'), { points: [], more: false });
  assert.deepEqual(trace('P01做了一个动', 'P01做了一个动作', 'V-TR', 'V-TR'), { points: [], more: false });

  // 大小写、内部空格、标点不模糊匹配；一个词的相同不能当同一件事。
  for (const quote of ['m66', 'M 66', 'M66.', 'M66']) {
    const expected = quote === 'M66'
      ? { points: [{ offset: 5, line: 1 }], more: false }
      : { points: [], more: false };
    assert.deepEqual(trace('P01做了M66。', quote, 'V-EX', 'V-EX'), expected, `逐字口径：${JSON.stringify(quote)}`);
  }

  // 空白引文与空正文：不补点，也不把空串当作全稿的每个位置。
  for (const blank of ['', ' ', '\t\r\n', '\u3000', '\u3000 \n']) {
    assert.deepEqual(trace('P01做了M66。', blank, 'V-BL', 'V-BL'), { points: [], more: false });
  }
  assert.deepEqual(trace('', 'M66', 'V-EMPTY', 'V-EMPTY'), { points: [], more: false });
  assert.deepEqual(trace('   \r\n\t', 'M66', 'V-EMPTY', 'V-EMPTY'), { points: [], more: false });

  // 引文比正文长、完全不同的正文：同样不补点。
  assert.deepEqual(trace('P01做了M66。', 'P01做了M66。P02做了M66。', 'V-LONG', 'V-LONG'), { points: [], more: false });
  assert.deepEqual(trace('完全不同的正文。', 'P01做了M66。', 'V-LONG', 'V-LONG'), { points: [], more: false });

  obs('E03', 'multiple-and-truncation', {
    fiveOccurrencesReturned: multi.points.length,
    fiveOccurrencesMore: multi.more,
    fiveOccurrencesOffsets: multi.points.map(point => point.offset),
    exactlyFourMore: four.more,
    exactlyThreeMore: three.more,
    overlappingStartsReturned: overlap.points.length,
    overlappingStartsMore: overlap.more,
    truncatedTextMissing: true,
    blankQuoteReturnsNoPoints: true,
    fuzzyOrFallbackUsed: false,
  }, '程序只按 045 口径列出前 3 点并标是否还有更多；截断/改写/空白不补点。多处中哪一处是主笔本意，仍须主笔判断。');
});

/* ------------------------------------------------------------------ */
/* E04 换行与 emoji                                                    */
/* ------------------------------------------------------------------ */

test('E04 换行与 emoji：正文 CRLF/CR 归一为 LF 后计偏移与行号；emoji 按 UTF-16 计；引文只 trim', () => {
  // CRLF、emoji 与重叠：规范化后首处 4、5（第 2 行），不是原始 CRLF 文本里的 5。
  const EMOJI = 'T😀\r\n甲甲甲';
  assert.equal(EMOJI.length, 8);
  assert.equal(LF(EMOJI).length, 7);
  assert.equal(EMOJI.indexOf('甲甲'), 5);
  assert.equal(Array.from(LF(EMOJI)).indexOf('甲'), 3, '按码点计首处是 3；按 UTF-16 计“甲甲”首处是 4');
  const overlap = trace(EMOJI, '甲甲', 'V-E1', 'V-E1');
  assert.deepEqual(overlap, { points: [{ offset: 4, line: 2 }, { offset: 5, line: 2 }], more: false });
  assert.equal(EMOJI.indexOf('甲甲') - overlap.points[0].offset, 1, 'CRLF 规范成一个 LF 后少一个单元');
  assert.equal(overlap.points.length, 2, '重叠起点都计入，不跳过也不去重');

  // emoji 占 2 个 UTF-16 单元、换行占 1 个；跨 emoji 与换行的引文起点 1、行 1。
  const emojiSpan = trace(EMOJI, '😀\n甲', 'V-E1', 'V-E1');
  assert.deepEqual(emojiSpan, { points: [{ offset: 1, line: 1 }], more: false });

  // 两个 emoji 各占 2 单元、两个 LF 各占 1 单元：第三个“甲”在偏移 6、第 3 行。
  assert.deepEqual(trace('😀\n😀\n甲', '甲', 'V-E2', 'V-E2'), { points: [{ offset: 6, line: 3 }], more: false });

  // CRLF 正文 + LF 跨行引文命中；引文内部换行不转换，CRLF/CR 引文在 LF 正文里不算逐字相符。
  const CRLF = 'P05取牌\r\nP05放牌';
  assert.deepEqual(trace(CRLF, '取牌\nP05', 'V-E3', 'V-E3'), { points: [{ offset: 3, line: 1 }], more: false });
  assert.deepEqual(trace(CRLF, '取牌\r\nP05', 'V-E3', 'V-E3'), { points: [], more: false });
  assert.deepEqual(trace(CRLF, '取牌\rP05', 'V-E3', 'V-E3'), { points: [], more: false });

  // 单独的 CR 与 CRLF 都归一为一个 LF。
  assert.deepEqual(trace('一\r二\r\n三', '一\n二\n三', 'V-E4', 'V-E4'), { points: [{ offset: 0, line: 1 }], more: false });

  // 整段跨 emoji 与 CRLF：位置按规范化后的正文计，行号按 LF 计。
  const SCENE = '序😀\r\nP01说：“X11。”\r\nP03在柜边。';
  assert.equal(SCENE.length, 25);
  assert.equal(LF(SCENE).length, 23);
  assert.deepEqual(trace(SCENE, '😀\nP01', 'V-E5', 'V-E5'), { points: [{ offset: 1, line: 1 }], more: false });
  assert.deepEqual(trace(SCENE, 'P01说：“X11。”', 'V-E5', 'V-E5'), { points: [{ offset: 4, line: 2 }], more: false });
  assert.deepEqual(trace(SCENE, 'P03在柜边。', 'V-E5', 'V-E5'), { points: [{ offset: 16, line: 3 }], more: false });

  // 引文只 trim 首尾（含制表符与 CRLF），正文不裁边：偏移仍从正文原起点算。
  const PAD = '  甲合上本子。  ';
  assert.equal(PAD.indexOf('甲合上本子。'), 2);
  assert.deepEqual(trace(PAD, ' \t甲合上本子。\r\n ', 'V-E6', 'V-E6'), { points: [{ offset: 2, line: 1 }], more: false });
  assert.deepEqual(trace(PAD, '甲合上本子。', 'V-E6', 'V-E6'), { points: [{ offset: 2, line: 1 }], more: false });
  // 引文内部空白不 trim、不合并；正文首尾空格不裁。
  assert.deepEqual(trace(PAD, '甲 合上本子。', 'V-E6', 'V-E6'), { points: [], more: false });
  assert.deepEqual(trace('甲合上本子。', ' 甲合上本子。 ', 'V-E6', 'V-E6'), { points: [{ offset: 0, line: 1 }], more: false });

  // 空白引文在 emoji/CRLF 正文里同样不补点。
  assert.deepEqual(trace(EMOJI, ' \t\r\n ', 'V-E1', 'V-E1'), { points: [], more: false });

  obs('E04', 'newlines-and-emoji', {
    emojiTextRawLength: EMOJI.length,
    emojiTextLfLength: LF(EMOJI).length,
    rawFirstOverlapOffset: 5,
    normalizedOverlapOffsets: overlap.points.map(point => point.offset),
    normalizedOverlapLines: overlap.points.map(point => point.line),
    emojiSpanOffset: emojiSpan.points[0].offset,
    emojiLineOffset: 6,
    emojiLine: 3,
    crlfSpanOffset: 3,
    crlfQuoteMissing: true,
    crQuoteNormalized: true,
    trimmedQuoteOffset: 2,
    trimmedTextUsed: false,
  }, '偏移按归一 LF 后的 UTF-16 单元计，行号按 LF 计；引文只 trim 首尾、内部换行不改，CRLF 引文不算逐字相符（与 045 旧函数一致）。');
});

/* ------------------------------------------------------------------ */
/* E05 甲乙原文一样却转送不同                                          */
/* ------------------------------------------------------------------ */

test('E05 甲乙原文一样却转送不同：同文同偏移，E 看不出转送；无实收凭据不等于没看到，保留一句话不等于保留同刻动作', () => {
  const jia = { label: '甲', text: OLD_TEXT, speechRelation: SPEECH_RELATION, trial: makeTrial({ deliverAction: false }) };
  const yi = { label: '乙', text: OLD_TEXT, speechRelation: SPEECH_RELATION, trial: makeTrial({ deliverAction: true }) };
  assert.equal(jia.text, yi.text, '甲乙原文完全一致');
  assert.equal(jia.speechRelation, 'keep');
  assert.equal(yi.speechRelation, 'keep');
  assert.equal(jia.speechRelation, yi.speechRelation, '两案都保留说听项（合成条件）');

  // ---- 原文层：E 只看文字；同文同版同偏移，甲乙结果完全一致 ----
  const traceOld = text => ({
    speech: trace(text, SPEECH, 'V-OLD', 'V-OLD'),
    actionWord: trace(text, ACTION, 'V-OLD', 'V-OLD'),
    actionSentence: trace(text, 'P01做了M66。', 'V-OLD', 'V-OLD'),
    present: trace(text, 'P03在柜边。', 'V-OLD', 'V-OLD'),
    speechSentence: trace(text, 'P01说：“X11。”', 'V-OLD', 'V-OLD'),
  });
  const jiaAt = traceOld(jia.text);
  const yiAt = traceOld(yi.text);
  assert.deepEqual(jiaAt, yiAt);
  assert.deepEqual(jiaAt.speech, { points: [{ offset: 6, line: 1 }], more: false });
  assert.deepEqual(jiaAt.actionWord, { points: [{ offset: 17, line: 2 }], more: false });
  assert.deepEqual(jiaAt.actionSentence, { points: [{ offset: 12, line: 2 }], more: false });
  assert.deepEqual(jiaAt.present, { points: [{ offset: 21, line: 2 }], more: false });
  assert.deepEqual(jiaAt.speechSentence, { points: [{ offset: 0, line: 1 }], more: false });
  // 原句定位结果没有转送、收件、看见、听见或人物经验字段；它看不出甲/乙差别。
  for (const result of Object.values(jiaAt)) {
    assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS);
    const serialized = JSON.stringify(result);
    for (const forbidden of ['saw', 'heard', 'seen', 'receipt', 'views', 'transfer', 'P01', 'P03', 'M66', 'X11']) {
      assert.equal(serialized.includes(forbidden), false, `E 结果不应包含 ${JSON.stringify(forbidden)}`);
    }
  }

  // ---- 转送层：甲只有 heard X11；乙还有 saw M66（真实 validateDeliveries 结果）----
  assert.deepEqual(
    jia.trial.views.map(view => [view.holder, view.channel, view.fragment]),
    [[P03, 'heard', SPEECH]],
  );
  assert.deepEqual(
    yi.trial.views.map(view => [view.holder, view.channel, view.fragment]),
    [[P03, 'heard', SPEECH], [P03, 'saw', ACTION]],
  );

  // 真实 B 线：同一动作项在两案的可见转送下标不同；记录到的 heard 视图不算动作转送。
  const jiaSources = selectActionSources(jia.trial.beat, jia.trial.prior, jia.trial.views);
  const yiSources = selectActionSources(yi.trial.beat, yi.trial.prior, yi.trial.views);
  assert.deepEqual(jiaSources, [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [] }]);
  assert.deepEqual(yiSources, [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [1] }]);
  assert.equal(jia.trial.views[0].channel, 'heard');
  assert.equal(jiaSources[0].viewIndexes.includes(0), false, '说听项的 heard 视图不是动作转送');

  // 真实回执：甲“本次无可见转送”，乙“视图#2 已核实收”；两案都说同一句话。
  const jiaNext = receiptOf(jia.trial);
  const yiNext = receiptOf(yi.trial);
  assert.deepEqual(jiaNext.receipt.items, [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [] }]);
  assert.deepEqual(yiNext.receipt.items, [{
    selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }],
  }]);
  assert.equal(jiaNext.rendered, [
    '动作交接',
    '第1拍→第2拍 · 未决备注 2 项',
    '- 选用#1 · 同刻动作 · 来源已核 · 本次无可见转送',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n'));
  assert.equal(yiNext.rendered, [
    '动作交接',
    '第1拍→第2拍 · 未决备注 2 项',
    '- 选用#1 · 同刻动作 · 来源已核 · 视图#2 已核实收',
    '只核对试演收件，不证明动作完成或人物感受。',
  ].join('\n'));
  for (const text of [jiaNext.rendered, yiNext.rendered]) {
    assert.equal(text.endsWith('只核对试演收件，不证明动作完成或人物感受。'), true);
    for (const phrase of ['没看到', '未看见', '没有看见', '不在意', '在意']) {
      assert.equal(text.includes(phrase), false, `回执不得写成“${phrase}”`);
    }
  }

  // ---- 无实收凭据不等于没看到：甲未核收件，但原文仍写着 P03 在柜边、P01 做了 M66 ----
  const m66View = {
    holder: P03,
    channel: 'saw',
    fragment: ACTION,
    basis: 'P03 在柜边看见',
    sourceId: jia.trial.p01Candidate.candidateId,
    recognizedFrom: P01,
  };
  assert.equal(m66View.sourceId, yi.trial.p01Candidate.candidateId);
  assert.equal(checkActionReceipt(m66View, jia.trial.current), 'unknown', '甲没有 M66 的已核收件');
  assert.equal(checkActionReceipt(m66View, yi.trial.current), 'verified', '乙有 M66 的已核实收');
  // 甲的回执是“本次无可见转送”，不是“没看到”；原文里“她在柜边”和“他做了 M66”都还在。
  assert.equal(jiaNext.rendered.includes('本次无可见转送'), true);
  assert.deepEqual(jiaAt.present, { points: [{ offset: 21, line: 2 }], more: false });
  assert.deepEqual(jiaAt.actionSentence, { points: [{ offset: 12, line: 2 }], more: false });

  // 真实材料包：甲 P03 没拿到 M66，乙拿到；两包都知道 P03 在柜边、P01 在场。缺材料不等于没看见。
  const packetJia = packetOf(jia.trial);
  const packetYi = packetOf(yi.trial);
  assert.deepEqual(packetJia.perceived, [{ channel: 'heard', fragment: SPEECH, recognizedFrom: P01 }]);
  assert.deepEqual(packetYi.perceived, [
    { channel: 'heard', fragment: SPEECH, recognizedFrom: P01 },
    { channel: 'saw', fragment: ACTION, recognizedFrom: P01 },
  ]);
  assert.deepEqual(packetJia.situation.present, [P01]);
  assert.deepEqual(packetYi.situation.present, [P01]);
  assert.equal(packetJia.situation.location, '编号柜边');
  assert.equal(JSON.stringify(packetJia).includes(ACTION), false);
  assert.equal(JSON.stringify(packetYi).includes(ACTION), true);
  assert.equal(JSON.stringify(packetJia).includes('没有看见'), false);

  // ---- 两组 P03 都收 X11 后主动沉默；沉默不说明原因，也不是没看到 ----
  assert.equal(jia.trial.p03Silent.outcome, 'silent');
  assert.equal(yi.trial.p03Silent.outcome, 'silent');
  for (const trial of [jia.trial, yi.trial]) {
    const received = trial.current[0].perceived;
    assert.equal(received.some(item => item.channel === 'heard' && item.fragment === SPEECH), true, '两案 P03 都实收 X11');
  }
  for (const result of [jiaNext.receipt, yiNext.receipt]) {
    const serialized = JSON.stringify(result);
    for (const forbidden of ['care', 'concern', 'why', 'emotion', 'P01', 'P03', 'M66', 'X11']) {
      assert.equal(serialized.includes(forbidden), false, `回执不应包含 ${JSON.stringify(forbidden)}`);
    }
  }

  obs('E05', 'same-original-text-different-transfer', {
    sameText: jia.text === yi.text,
    speechRelationBoth: SPEECH_RELATION,
    eResultsIdentical: JSON.stringify(jiaAt) === JSON.stringify(yiAt),
    jiaSawViews: jia.trial.views.filter(view => view.channel === 'saw').length,
    yiSawViews: yi.trial.views.filter(view => view.channel === 'saw').length,
    jiaActionViewIndexes: jiaSources[0].viewIndexes,
    yiActionViewIndexes: yiSources[0].viewIndexes,
    jiaReceipt: '本次无可见转送',
    yiReceipt: '视图#2 已核实收',
    jiaActionReceiptCheck: 'unknown',
    yiActionReceiptCheck: 'verified',
    jiaPacketHasAction: JSON.stringify(packetJia).includes(ACTION),
    yiPacketHasAction: JSON.stringify(packetYi).includes(ACTION),
    bothSilent: true,
    differenceLayer: 'transfer-views-receipt-packet',
    eCanTellTransfer: false,
  }, '甲乙原文完全一样，E 的结果逐项相同；差别在转送/收件/下一场材料层。甲无实收凭据、材料里没有 M66，不等于 P03 没看到；两案都保留说听 X11，也不等于都保留同刻动作 M66。');
});

/* ------------------------------------------------------------------ */
/* E06 表述改了但试演相同：动作被否定／回想／改写                       */
/* ------------------------------------------------------------------ */

test('E06 表述改了但试演相同：动作被否定／回想／改写与肯定同字同位，词命中不辨语义；改稿不改试演回执与材料', () => {
  const PREFIX = 'P01说：“X11。”\n';
  const SUFFIX = 'P03在柜边。';
  const cases = [
    { name: '肯定', version: 'V-AFF', sentence: 'P01做了M66。' },
    { name: '否定', version: 'V-NEG', sentence: 'P01没做M66。' },
    { name: '回想', version: 'V-REC', sentence: 'P01回想M66。' },
    { name: '改写', version: 'V-REW', sentence: 'P01改写M66。' },
  ].map(item => ({ ...item, text: `${PREFIX}${item.sentence}${SUFFIX}` }));

  // 四份正文等长：只有 M66 前两个字不同；M66 同在偏移 17，P03 句同在偏移 21。
  for (const item of cases) {
    assert.equal(item.text.length, 28, item.name);
    assert.equal(item.text.indexOf(ACTION), 17, item.name);
    assert.equal(item.text.indexOf('P03在柜边。'), 21, item.name);
    assert.equal(item.text.indexOf('P01说：“X11。”'), 0, item.name);
  }
  assert.equal(new Set(cases.map(item => item.text)).size, 4, '四种表述确实是四份不同正文');

  // 词命中：四份正文里的 M66 结果完全相同——同一个词、同一个位置，意义却分别是做了/没做/回想/改写。
  const wordHits = cases.map(item => trace(item.text, ACTION, item.version, item.version));
  for (const result of wordHits) {
    assert.deepEqual(result, { points: [{ offset: 17, line: 2 }], more: false });
  }
  assert.equal(new Set(wordHits.map(result => JSON.stringify(result))).size, 1, '四种表述的 M66 命中逐字相同');

  // 整句命中：只在对应版本命中；其他版本不能用词命中或近似句来补。
  for (const item of cases) {
    for (const other of cases) {
      const result = trace(item.text, other.sentence, item.version, item.version);
      if (other === item) {
        assert.deepEqual(result, { points: [{ offset: 12, line: 2 }], more: false }, `${item.name}应命中自己的动作句`);
      } else {
        assert.deepEqual(result, { points: [], more: false }, `${item.name}不应命中${other.name}句`);
      }
    }
    // 两案共有的话与在场句仍在同一位置：E 只能确认文字，不解释动作是否发生。
    assert.deepEqual(trace(item.text, 'P01说：“X11。”', item.version, item.version), {
      points: [{ offset: 0, line: 1 }], more: false,
    });
    assert.deepEqual(trace(item.text, 'P03在柜边。', item.version, item.version), {
      points: [{ offset: 21, line: 2 }], more: false,
    });
  }

  // 试演相同：真实 open→record→select→validate→advance（乙案含 saw M66）；改稿不进入试演输入。
  const trial = makeTrial({ deliverAction: true });
  const baseline = receiptOf(trial);
  const baselinePacket = packetOf(trial);
  assert.equal(baseline.rendered.includes('视图#2 已核实收'), true, '试演回执仍记录 M66 已核实收');
  assert.equal(JSON.stringify(baselinePacket).includes(ACTION), true, '试演材料仍含 M66');

  // 四种表述使用同一份试演：回执、材料与动作来源逐项相同；改稿不改试演。
  const trialViews = cases.map(() => ({
    rendered: receiptOf(trial).rendered,
    packet: JSON.stringify(packetOf(trial)),
    sources: selectActionSources(trial.beat, trial.prior, trial.views),
  }));
  for (const view of trialViews) {
    assert.equal(view.rendered, baseline.rendered, '改稿后试演回执不变');
    assert.equal(view.packet, JSON.stringify(baselinePacket), '改稿后试演材料不变');
    assert.deepEqual(view.sources, [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', viewIndexes: [1] }]);
  }
  // 回执仍只核对试演收件，不证明动作完成、人物感受或世界后果；四种表述也不自动改写它。
  assert.equal(baseline.rendered.includes('不证明动作完成或人物感受'), true);
  assert.equal(baseline.rendered.includes('P01没做M66'), false);
  assert.equal(baseline.rendered.includes('P01回想M66'), false);
  assert.equal(baseline.rendered.includes('P01改写M66'), false);

  obs('E06', 'wording-changed-trial-same', {
    word: ACTION,
    variants: cases.map(item => item.name),
    wordOffsets: wordHits.map(result => result.points[0].offset),
    wordHitsIdentical: true,
    exactSentenceOffsets: [12, 12, 12, 12],
    exactSentenceOnlyInOwnVersion: true,
    trialViewsSaw: trial.views.filter(view => view.channel === 'saw').map(view => view.fragment),
    trialReceipt: '视图#2 已核实收',
    trialReceiptIdenticalAcrossVariants: true,
    trialMaterialHasAction: true,
    trialReadsDraftText: false,
    wordHitProvesAction: false,
    programReconcilesWordingWithTrial: false,
  }, '四种表述下 M66 同词同位置，但整句分别是否定/回想/改写；试演回执与下一场材料全程相同。程序不把同词当同一事件，也不自动按新表述改写试演；以哪种表述、哪条试演为准须主笔另作取舍。');
});

/* ------------------------------------------------------------------ */
/* E07 认知边界与回读步骤                                              */
/* ------------------------------------------------------------------ */

test('E07 认知边界与回读步骤：站在旁边不等于看见，没说话不等于在意；最小取舍落在回读同一版，不新增表格/禁令/自动采纳', () => {
  const BOUNDARY = 'P03站在柜边。\nP03没有说话。\nP01做了M66。';
  const stand = trace(BOUNDARY, '站在柜边', 'V-BN', 'V-BN');
  const silent = trace(BOUNDARY, '没有说话', 'V-BN', 'V-BN');
  const action = trace(BOUNDARY, 'P01做了M66。', 'V-BN', 'V-BN');
  assert.deepEqual(stand, { points: [{ offset: 3, line: 1 }], more: false });
  assert.deepEqual(silent, { points: [{ offset: 12, line: 2 }], more: false });
  assert.deepEqual(action, { points: [{ offset: 18, line: 3 }], more: false });

  // 原文没有写“看见/听见/在意”：这些推断不做，也不能靠 E 补出来。
  for (const inference of ['P03看见M66', 'P03听见M66', 'P03在意', 'P03心里']) {
    assert.deepEqual(trace(BOUNDARY, inference, 'V-BN', 'V-BN'), { points: [], more: false }, `不应命中推断句：${inference}`);
  }
  assert.equal(BOUNDARY.includes('看见'), false);
  assert.equal(BOUNDARY.includes('听见'), false);
  assert.equal(BOUNDARY.includes('在意'), false);

  // 任务书里的两种最小心态推断逐字再核对：站在旁边只写“站”，没说话只写“没说”。
  const NEAR = 'P03站在旁边。\nP03没说话。';
  assert.deepEqual(trace(NEAR, '站在旁边', 'V-NEAR', 'V-NEAR'), { points: [{ offset: 3, line: 1 }], more: false });
  assert.deepEqual(trace(NEAR, '没说话', 'V-NEAR', 'V-NEAR'), { points: [{ offset: 12, line: 2 }], more: false });
  for (const inference of ['P03看见', 'P03听见', 'P03在意']) {
    assert.deepEqual(trace(NEAR, inference, 'V-NEAR', 'V-NEAR'), { points: [], more: false }, `不应从“站/没说”推出：${inference}`);
  }
  for (const result of [stand, silent, action]) {
    assert.deepEqual(Object.keys(result).sort(), RESULT_KEYS);
    const serialized = JSON.stringify(result);
    for (const forbidden of ['看见', '听见', '在意', 'saw', 'heard', 'care', 'concern', 'mind', 'feeling', 'P03', 'M66']) {
      assert.equal(serialized.includes(forbidden), false, `结果不应包含 ${JSON.stringify(forbidden)}`);
    }
  }

  // 与 045 预览依据同一口径：traceQuote 给的位置就是 buildPreviewBasisCheck 的 at 的 points/more。
  const plan = {
    knowledgeChanges: [{
      holder: P03,
      acquisition: 'heard',
      source: P01,
      content: SPEECH,
      perceivedText: 'P01说：“X11。”',
      basisQuote: 'P01说：“X11。”',
    }],
    stateChanges: [],
  };
  const basisCheck = buildPreviewBasisCheck(OLD_TEXT, plan);
  assert.notEqual(basisCheck, undefined);
  assert.equal(basisCheck.scope, 'plan_only');
  assert.equal(basisCheck.heard.length, 1);
  assert.equal(basisCheck.heard[0].fragment, 'whole_basis');
  assert.deepEqual(basisCheck.heard[0].at, {
    match: 'unique', points: [{ offset: 0, line: 1 }], more: false,
  });
  const eAt = trace(OLD_TEXT, 'P01说：“X11。”', 'V-PRE', 'V-PRE');
  assert.deepEqual(eAt, { points: basisCheck.heard[0].at.points, more: basisCheck.heard[0].at.more });

  // 真实回读提示（045 既有固定文案）：位置只是线索，请主笔回读同一版；不要求填表、不新增调用、不改正式采用。
  const hint = renderPreviewBasisHint({ ok: true, plan, basisCheck }, 'format');
  assert.equal(hint, [
    '依据核对（仅核对提案，不证明听见或兑现；下列位置是正文内线索，不是作者要输入的偏移）：',
    '- 听闻#1：片段同引文；依据第1行。',
    '请用 writing_read_draft 回读同一版冻结正文，核对实际收件或兑现动作；这只是回读线索，不要求作者填表或确认，不新增工具调用，不改正式采用。',
  ].join('\n'));
  for (const phrase of ['仅核对提案，不证明听见或兑现', '下列位置是正文内线索，不是作者要输入的偏移', '不要求作者填表或确认', '不新增工具调用', '不改正式采用', '回读同一版冻结正文']) {
    assert.equal(hint.includes(phrase), true, `回读提示应包含：${phrase}`);
  }
  // 提示只给位置线索，不回显正文、不写成禁令或自动采纳。
  for (const raw of [ACTION, SPEECH, 'P03在柜边', 'P01说']) {
    assert.equal(hint.includes(raw), false, `提示不应回显正文：${raw}`);
  }
  for (const forbidden of ['必须填', '禁止', '自动采用', '自动采纳', '必须保留']) {
    assert.equal(hint.includes(forbidden), false, `回读提示不应新增：${forbidden}`);
  }

  obs('E07', 'cognitive-boundary-and-readback', {
    standOffset: stand.points[0].offset,
    silentOffset: silent.points[0].offset,
    unwrittenInferencesMissed: 7,
    outputHasSemanticFields: false,
    previewAtEqualsE: true,
    hintReadbackSameVersion: true,
    authorFormRequired: false,
    autoAdopt: false,
    promptChanged: false,
  }, '原文写“站在柜边”“没有说话”只能定位到这两句；不能推出看见、听见或在意。位置是回读线索，最小主笔取舍落在既有回读/预览一步：不设作者必填表格、不写禁令、不自动采纳，也不改提示词。');
});
