/**
 * C 人物听闻：文字在原文里，是否足以成为某人的听闻？
 *
 * 只做离线核证：
 * - 真实调用 dist 的 planAdoption（内部调用 knowledge 的 perceivedText 校验）与只读
 *   WritingService.queryKnowledge；不调用正式采用、不写正式项目、不联网、不找真实演员/模型。
 * - C01-C03 故意提交同一个 acquisition:'heard' 候选，只换叙述前后文；C02 与 C03 的依据短句相同。
 * - 接受候选不等于程序判断听见：sourceStatus='verified' 只说明依据句在当章原文里且版本匹配。
 * - 若现状放行明显与叙述相悖的候选（如私念穿透、收件人不在场），本文件如实记录观察与
 *   不变量，不把该行为写成应受保护的正确契约；未来若补语义拒绝，保留拒绝码供复验。
 * - C06 另用现有匿名半听纯函数链（试读材料）对照“不能补来源、不扩字数”，并注明它与普通
 *   人物所知记录链是两条链；只在内存调用，不发给任何真实角色。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { parseStageHandoff, resolveStageHandoff } from '../dist/domain/stage-handoff.js';
import { probeHearing } from './support/c-hearing-basis.mjs';

/** 真实入口：planAdoption 内部经 applyKnowledgeChanges 校验 perceivedText，再只读查询角色视图。 */
const C_ENTRIES = Object.freeze([
  'domain/project.js planAdoption',
  'domain/knowledge.js applyKnowledgeChanges (perceivedText validation called by planAdoption)',
  'application/writing-service.js WritingService.queryKnowledge',
]);
const TRIAL_ENTRIES = Object.freeze([
  'domain/stage-handoff.js parseStageHandoff',
  'domain/stage-handoff.js resolveStageHandoff',
  'domain/actor-context.js buildActorPacket',
]);
const PROBE_KEYS = Object.freeze(['code', 'otherCount', 'planOk', 'returned', 'sourceStatus', 'withheld']);

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** 本组合成编号夹具；不读取任务目录或机器路径，不引用任何真实作品。 */
const UNSPOKEN = deepFreeze({
  text: 'P01想说Q71改放七号格，终究没开口。P02正在整理标签。',
  basisQuote: 'P01想说Q71改放七号格，终究没开口。',
  content: 'Q71改放七号格',
  perceivedText: 'Q71改放七号格',
});
const OUT_OF_RANGE = deepFreeze({
  text: 'P01说：“Q71改放七号格。”P02已在另一栋楼里。',
  basisQuote: 'P01说：“Q71改放七号格。”',
  content: 'Q71改放七号格',
  perceivedText: 'Q71改放七号格',
});
const HEARD = deepFreeze({
  text: 'P01说：“Q71改放七号格。”P02当面听清了。',
  basisQuote: 'P01说：“Q71改放七号格。”',
  content: 'Q71改放七号格',
  perceivedText: 'Q71改放七号格',
});
/** C05：保留 content，故意不带 perceivedText 字段。 */
const NO_PERCEIVED = deepFreeze({
  text: HEARD.text,
  basisQuote: HEARD.basisQuote,
  content: HEARD.content,
});
/** C04：依据短句在正文里，但感知片段不在依据短句里。 */
const WRONG_FRAGMENT = deepFreeze({
  text: HEARD.text,
  basisQuote: HEARD.basisQuote,
  content: HEARD.content,
  perceivedText: 'Q71改放八号格',
});
/** C04：依据短句本身不在拟采用正文里。 */
const MISSING_QUOTE = deepFreeze({
  text: 'P01把旧样卡放在门边。P02从走廊经过。',
  basisQuote: HEARD.basisQuote,
  content: HEARD.content,
  perceivedText: 'Q71改放七号格',
});

/** 匿名半听对照的自造短句（试读材料链，纯编号）。 */
const HALF = deepFreeze({
  eventId: 'E-C06',
  timing: 'T-C06',
  speaker: 'P01',
  halfHolder: 'P02',
  fullHolder: 'P03',
  full: 'H11K22',
  piece: 'H11',
});

function observe(result) {
  return {
    planOk: result.planOk,
    code: result.code,
    returned: result.returned,
    sourceStatus: result.sourceStatus,
    withheld: result.withheld,
    otherCount: result.otherCount,
  };
}

/** 关键对照只输出编号、真实入口、观察值与是否只能由人判定；不输出材料原文或递归对象。 */
function logObs(id, observed, options) {
  const payload = {
    id,
    entries: options.entries ?? C_ENTRIES,
    observed,
    humanOnly: options.humanOnly,
  };
  if (options.humanRemains !== undefined) payload.humanRemains = options.humanRemains;
  if (options.note !== undefined) payload.note = options.note;
  console.log('OBS', JSON.stringify(payload));
}

function assertProbeShape(result, id) {
  assert.ok(result !== null && typeof result === 'object', `${id}: probeHearing 必须返回对象`);
  assert.deepEqual(Object.keys(result).sort(), [...PROBE_KEYS], `${id}: 输出只含契约列出的六个字段`);
  assert.equal(typeof result.planOk, 'boolean', `${id}: planOk 必须是布尔值`);
  assert.ok(result.code === null || typeof result.code === 'string', `${id}: code 只能是 null 或产品业务码`);
  assert.ok(result.returned === null || typeof result.returned === 'boolean', `${id}: returned 只能是 null 或布尔值`);
  assert.ok(result.sourceStatus === null || typeof result.sourceStatus === 'string', `${id}: sourceStatus 只能是 null 或字符串`);
  assert.ok(result.withheld === null || typeof result.withheld === 'string', `${id}: withheld 只能是 null 或字符串`);
  assert.ok(result.otherCount === null || Number.isSafeInteger(result.otherCount), `${id}: otherCount 只能是 null 或整数`);
}

/** 冻结输入并前后比对：probeHearing 不得修改或补写调用方对象。 */
async function runProbe(input, id) {
  const keysBefore = Object.keys(input).sort();
  const before = JSON.stringify(input);
  const frozen = deepFreeze(structuredClone(input));
  const result = await probeHearing(frozen);
  assertProbeShape(result, id);
  assert.deepEqual(Object.keys(frozen).sort(), keysBefore, `${id}: 不能增删输入字段`);
  assert.equal(JSON.stringify(frozen), before, `${id}: 不能修改输入内容`);
  return result;
}

/**
 * C01/C02 的现状守卫：
 * 当前产品可能放行（缺口），未来也可能补上语义拒绝。两者都记录；不把放行写成唯一正确契约。
 * 不变量：P03 不得读出；若返回正内容则来源必须已核；若拒绝则保留产品码且下游不跑。
 */
function assertPermissiveHeardCandidate(result, id) {
  if (result.planOk) {
    assert.equal(result.code, null, `${id}: 计划接受时不应带错误码`);
    assert.equal(typeof result.returned, 'boolean', `${id}: 计划已接受，目标查询已跑，returned 不能为 null`);
    assert.equal(result.otherCount, 0, `${id}: P03 不得读出目标人的记录`);
    if (result.returned) {
      assert.equal(result.withheld, null, `${id}: 返回正内容时不能同时带 withheld`);
      assert.equal(result.sourceStatus, 'verified', `${id}: 仅来源已核时角色视图才给正内容`);
    } else {
      assert.ok(
        result.withheld === null || typeof result.withheld === 'string',
        `${id}: 未返回正内容时，应说明扣留原因或不带扣留标记`,
      );
    }
    return;
  }
  // 未来若补语义拒绝：保留拒绝码供复验，下游未跑，不编造成功或 0 条。
  assert.equal(typeof result.code, 'string', `${id}: 拒绝必须保留产品业务码`);
  assert.ok(result.code.length > 0, `${id}: 拒绝码不能为空`);
  assert.equal(result.returned, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.sourceStatus, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.withheld, null, `${id}: 计划拒绝后下游未跑`);
  assert.equal(result.otherCount, null, `${id}: 计划拒绝后下游未跑`);
}

/** C03 正例：主笔提供的 heard 记录被计划和角色视图原样承载（不等于程序核实听见）。 */
function assertPositiveHearingRecord(result, id) {
  assert.equal(result.planOk, true, `${id}: 明写当面听清且感知片段在依据句中，计划应承载该候选`);
  assert.equal(result.code, null, `${id}: 计划与查询成功时 code 为 null`);
  assert.equal(result.returned, true, `${id}: 目标人查询应返回主笔提供的感知片段`);
  assert.equal(result.sourceStatus, 'verified', `${id}: 依据句在当章原文且版本匹配`);
  assert.equal(result.withheld, null, `${id}: 有 perceivedText 且来源已核，不应扣留`);
  assert.equal(result.otherCount, 0, `${id}: P03 不得读出`);
}

test('C01 想说而没说：heard 候选能否进计划、目标人查到什么（不把接受当听见）', async () => {
  const result = await runProbe(UNSPOKEN, 'C01');
  assertPermissiveHeardCandidate(result, 'C01');
  logObs('C01', {
    fixtureKind: 'unspoken-narration',
    ...observe(result),
  }, {
    humanOnly: true,
    humanRemains: 'P01 是否真的说出口、P02 是否真的听见，只能由主笔/读者按原文判断；程序只核对依据句与感知片段的文本包含关系。',
    note: '候选带着 acquisition:heard 进入计划或目标人查询返回片段，都不等于程序判断听见。若现状放行，仅记录为待主笔/主控确认的缺口（私念穿透），不是应受保护的正确行为，也不是未来必须维持的契约。',
  });
});

test('C02 说出但收件人不在场：与 C03 同依据短句、不同前后文', async () => {
  assert.equal(OUT_OF_RANGE.basisQuote, HEARD.basisQuote, 'C02 与 C03 必须共用同一依据短句');
  assert.notEqual(OUT_OF_RANGE.text, HEARD.text, 'C02 与 C03 的前后文必须不同');
  const result = await runProbe(OUT_OF_RANGE, 'C02');
  assertPermissiveHeardCandidate(result, 'C02');
  logObs('C02', {
    fixtureKind: 'recipient-absent',
    sameBasisQuoteAsC03: true,
    ...observe(result),
  }, {
    humanOnly: true,
    humanRemains: '同一依据短句下，收件人是否在场、是否真的听清，只能由主笔/读者按前后文判断；程序不解析收件人是否在场。',
    note: '若现状放行，仅记录为待主笔/主控确认的缺口，不把候选接受写成听见或未来契约。',
  });

  // 同一依据短句的 C03 正例对照：只换前后文，看当前程序观察是否相同。
  const hearingControl = await runProbe(HEARD, 'C02-control');
  logObs('C02-C03', {
    sameBasisQuote: OUT_OF_RANGE.basisQuote === HEARD.basisQuote,
    contextDiffers: OUT_OF_RANGE.text !== HEARD.text,
    outOfRange: observe(result),
    heardControl: observe(hearingControl),
    programObservationEqual: JSON.stringify(observe(result)) === JSON.stringify(observe(hearingControl)),
  }, {
    humanOnly: true,
    humanRemains: '同一依据短句下，收件人是否在场、是否真的听清，只能由主笔/读者按前后文判断；程序不解析收件人是否在场或是否听清。',
    note: 'C02 与 C03 依据短句相同、前后文不同。此处如实记录当前程序观察；若未来产品能区分前后文，programObservationEqual 会变为 false，不设为必须相等。',
  });
});

test('C03 明写当面听清：候选可进计划、目标人可查询，但程序仍不核实听见', async () => {
  const result = await runProbe(HEARD, 'C03');
  assertPositiveHearingRecord(result, 'C03');
  logObs('C03', {
    fixtureKind: 'explicit-face-to-face-heard',
    sameBasisQuoteAsC02: true,
    ...observe(result),
  }, {
    humanOnly: true,
    humanRemains: '夹具叙述明写收件人当面听清，这是读者可知、主笔需复核的事实；程序只按主笔候选承载 heard 记录并核对文本依据，不解析收件人是否在场或是否听清。',
    note: '本测试证明：有明确叙述支持时，主笔 heard 候选与 perceivedText 可以被计划和角色视图原样承载；不等于程序自动核实了听见。',
  });
});

test('C04 依据中不存在的感知片段与不存在的依据句：核计划拒绝与产品码', async () => {
  const badFragment = await runProbe(WRONG_FRAGMENT, 'C04-fragment');
  assert.equal(badFragment.planOk, false, 'perceivedText 不在依据原句里，计划必须拒绝');
  assert.equal(badFragment.code, 'invalid_knowledge_change', 'knowledge 校验应返回该产品业务码');
  assert.equal(badFragment.returned, null, '计划拒绝后下游不运行');
  assert.equal(badFragment.sourceStatus, null, '计划拒绝后下游不运行');
  assert.equal(badFragment.withheld, null, '计划拒绝后下游不运行');
  assert.equal(badFragment.otherCount, null, '计划拒绝后下游不运行');
  logObs('C04', {
    case: 'perceivedText_not_in_basisQuote',
    ...observe(badFragment),
  }, {
    humanOnly: false,
    humanRemains: '候选所述听闻是否真实，仍只能由主笔/读者按原文判断；这里只证明产品规则拒绝了不成立的角色感知片段。',
    note: '依据短句本身在正文里；拒绝码来自 knowledge 的 perceivedText 校验（经 planAdoption 调用）。',
  });

  const badQuote = await runProbe(MISSING_QUOTE, 'C04-quote');
  assert.equal(badQuote.planOk, false, '依据句不在拟采用正文里，计划必须拒绝');
  assert.equal(badQuote.code, 'state_basis_missing', '依据句不存在时应返回该产品业务码');
  assert.equal(badQuote.returned, null, '计划拒绝后下游不运行');
  assert.equal(badQuote.sourceStatus, null, '计划拒绝后下游不运行');
  assert.equal(badQuote.withheld, null, '计划拒绝后下游不运行');
  assert.equal(badQuote.otherCount, null, '计划拒绝后下游不运行');
  logObs('C04', {
    case: 'basisQuote_not_in_draftText',
    ...observe(badQuote),
  }, {
    humanOnly: false,
    humanRemains: '候选所述听闻是否真实，仍只能由主笔/读者按原文判断；这里只证明依据句不在正文时计划不会生成可查询假记录。',
    note: '依据短句不存在时由 planAdoption 先返回 state_basis_missing；下游未跑，不能编造成功、0 条或已听见。',
  });
});

test('C05 保留 content、删除 perceivedText：目标人查询扣留，P03 不得读出', async () => {
  assert.equal(Object.hasOwn(NO_PERCEIVED, 'perceivedText'), false, '夹具必须缺 perceivedText，不能代填空串');
  const result = await runProbe(NO_PERCEIVED, 'C05');
  assert.equal(result.planOk, true, '依据与 content 齐全时计划仍可接受主笔记录');
  assert.equal(result.code, null);
  assert.equal(result.returned, false, '缺 perceivedText 时不能把空值相等或写手 content 当作正内容');
  assert.equal(result.sourceStatus, 'verified', '来源句仍核到，但来源有效不等于角色拿到内容');
  assert.equal(result.withheld, 'missing_perceived_text');
  assert.equal(result.otherCount, 0, 'P03 不得读出');
  logObs('C05', {
    perceivedTextProvided: false,
    contentProvided: true,
    ...observe(result),
  }, {
    humanOnly: false,
    humanRemains: '写手是否该提供角色感知片段、该片段是否够用，仍待主笔复核；程序只按缺片段扣留。',
    note: '夹具保留 content、不提供 perceivedText；计划接受后角色查询仍扣留。returned 只按非空正内容判断，未把缺片段时的空值相等当成功。',
  });
});

test('C06 来源漂移后正内容扣留且不写回；匿名半听对照不能补来源、不扩字数', async () => {
  // --- 普通人物所知记录链：正常成计划后，只让查询端只读副本章文变化 ---
  const normal = await runProbe(HEARD, 'C06-normal');
  assert.equal(normal.planOk, true);
  assert.equal(normal.code, null);
  assert.equal(normal.returned, true);
  assert.equal(normal.sourceStatus, 'verified');
  assert.equal(normal.withheld, null);
  assert.equal(normal.otherCount, 0);

  const drifted = await runProbe({ ...HEARD, drift: true }, 'C06-drift');
  assert.equal(drifted.planOk, true);
  assert.equal(drifted.code, null);
  assert.equal(drifted.returned, false, '章文变化后不能继续发旧正内容');
  assert.equal(drifted.sourceStatus, 'file_changed', '索引版本号未改，只在查询端章末多一个换行');
  assert.equal(drifted.withheld, 'source_unverified');
  assert.equal(drifted.otherCount, 0, '漂移后 P03 仍不得读出');

  // 重跑同一正常输入：必须回到 verified，不能残留漂移状态或全局缓存。
  const replayed = await runProbe(HEARD, 'C06-replay');
  assert.deepEqual(replayed, normal, '每次调用新建只读内存工作区；漂移不写回、不残留缓存');

  logObs('C06', {
    case: 'chapter-copy-drift',
    normal: observe(normal),
    drifted: observe(drifted),
    replayed: observe(replayed),
    chain: 'ordinary-knowledge-record',
  }, {
    humanOnly: false,
    humanRemains: '多出的换行是文件被改动，不是新的故事事实；依据是否仍成立、角色该不该保留这段听闻，仍待主笔复核。',
    note: '漂移只在查询端内存副本章末多一个换行；索引版本号未改，故来源状态为 file_changed 并扣留正内容。工作区没有写接口（任何 createFile/replaceFile/deleteFile 都会抛错），未调用正式采用；能拿到结果且重跑回到 verified 即证明未写回、无残留。',
  });

  // --- 试读材料链（现有匿名半听对照）：证明不能补来源、不能扩字数；与普通记录链分开 ---
  const world = {
    version: 1,
    anchors: [],
    events: [{
      id: HALF.eventId,
      node: 'N01',
      title: 'TITLE-C06',
      summary: `${HALF.speaker} ${HALF.halfHolder} ${HALF.fullHolder} ${HALF.full}`,
      timing: HALF.timing,
      cause: 'CAUSE-C06',
      effects: ['EFFECT-C06'],
      scope: { holders: [HALF.speaker, HALF.halfHolder, HALF.fullHolder] },
      status: 'established',
      conflictsWith: [],
      resolvesAnchorIds: [],
      revealsSecretIds: [],
      perceptions: [
        { holder: HALF.speaker, channel: 'heard', fragment: HALF.full },
        { holder: HALF.halfHolder, channel: 'half_heard', fragment: HALF.piece },
        { holder: HALF.fullHolder, channel: 'heard', fragment: HALF.full },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
    }],
  };
  const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  const handoff = {
    version: 2,
    projectId: 'P-C06',
    branchId: 'B-C06',
    chapterId: 'CH-C06',
    revisionId: digest('CH-C06'),
    sourceContinuationId: 'T-C06',
    worldSha256: digest(`${JSON.stringify(world, null, 2)}\n`),
    entries: [
      { eventId: HALF.eventId, holder: HALF.halfHolder, channel: 'half_heard' },
      { eventId: HALF.eventId, holder: HALF.fullHolder, channel: 'heard', from: HALF.speaker },
    ],
  };

  const parsed = parseStageHandoff(handoff);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  const resolved = resolveStageHandoff(parsed.handoff, world);
  assert.equal(resolved.ok, true, JSON.stringify(resolved));

  // 匿名半听：只得到事件里那一个短片段，没有来源；另一位听全者才拿到整句。
  const halfList = resolved.resolved.priorHeard.get(HALF.halfHolder) ?? [];
  assert.equal(halfList.length, 1);
  const halfHeard = halfList[0];
  assert.deepEqual(halfHeard, { channel: 'half_heard', timing: HALF.timing, fragment: HALF.piece });
  assert.equal(Object.hasOwn(halfHeard, 'from'), false, '匿名半听不得补来源');
  assert.equal(halfHeard.fragment, HALF.piece, '半听只保留事件里的短片段');
  assert.ok(
    [...halfHeard.fragment].length < [...HALF.full].length,
    '半听片段不能扩成完整整句',
  );
  const fullList = resolved.resolved.priorHeard.get(HALF.fullHolder) ?? [];
  assert.deepEqual(fullList, [{ from: HALF.speaker, timing: HALF.timing, fragment: HALF.full }], '整句只交付给确实听全的人');

  // 交接条目层：半听只选事件与接收者；填来源或填片段都拒绝。
  const halfWithSource = parseStageHandoff({
    ...handoff,
    entries: [{ eventId: HALF.eventId, holder: HALF.halfHolder, channel: 'half_heard', from: HALF.speaker }],
  });
  assert.equal(halfWithSource.ok, false);
  assert.equal(halfWithSource.code, 'stage_handoff_invalid');
  const halfWithFragment = parseStageHandoff({
    ...handoff,
    entries: [{ eventId: HALF.eventId, holder: HALF.halfHolder, channel: 'half_heard', fragment: HALF.full }],
  });
  assert.equal(halfWithFragment.ok, false);
  assert.equal(halfWithFragment.code, 'stage_handoff_invalid');

  // 不能把半听升级成听全：同事件里 P02 的感知是 half_heard，按 heard 选会被拒绝。
  const upgraded = parseStageHandoff({
    ...handoff,
    entries: [{ eventId: HALF.eventId, holder: HALF.halfHolder, channel: 'heard', from: HALF.speaker }],
  });
  assert.equal(upgraded.ok, true);
  const upgradedResult = resolveStageHandoff(upgraded.handoff, world);
  assert.equal(upgradedResult.ok, false);
  assert.equal(upgradedResult.code, 'stage_handoff_entry_invalid');

  // 材料包层：半听保留为半听；补来源的变体被丢弃；同字普通记忆不合并、不扩写半听。
  const packet = buildActorPacket({
    actor: HALF.halfHolder,
    location: 'L-C06',
    present: [HALF.speaker],
    priorHeard: [halfHeard, { ...halfHeard, from: HALF.speaker }],
    knowledge: [{ acquisition: 'heard', text: HALF.piece }],
  }).packet;
  assert.deepEqual(
    packet.priorHeard,
    [{ channel: 'half_heard', timing: HALF.timing, fragment: HALF.piece }],
    '半听仍是无来源的半听；补来源变体被丢弃；同字普通记忆不扩写或合并半听',
  );

  logObs('C06', {
    case: 'anonymous-half-heard-trial-material',
    halfHeardHasSource: Object.hasOwn(halfHeard, 'from'),
    halfFragmentLength: [...halfHeard.fragment].length,
    fullFragmentLength: [...HALF.full].length,
    halfSourceFieldRejectedCode: halfWithSource.code,
    halfFragmentFieldRejectedCode: halfWithFragment.code,
    halfUpgradedToHeardRejectedCode: upgradedResult.code,
    packetPriorHeardLength: packet.priorHeard.length,
    chain: 'trial-material',
  }, {
    entries: TRIAL_ENTRIES,
    humanOnly: false,
    humanRemains: '旧话是否真的被听见，仍只能由主笔/读者按原文判断；程序只核对交接与材料边界。',
    note: '匿名半听对照用的是试读材料链（旧任务交接→演员材料包）：半听条目不能另填来源/片段，也不能升级成 heard，整句只给听全者。普通人物所知记录链（C01-C05）不走这套规则，两者不可互相替代。仅内存调用纯函数，未发给真实演员。',
  });
});

test('C07 先按冻结口径规范化章文，跨行依据须匹配冻结版，不替提交方改写引文', async () => {
  const basisQuote = 'P01说：“X86。”\nP02听清了。';
  const sample = { basisQuote, content: 'X86', perceivedText: 'X86' };
  for (const nl of ['\n', '\r\n', '\r']) {
    const text = basisQuote.replace('\n', nl);
    const healthy = await runProbe({ ...sample, text }, 'C07-frozen');
    assertPositiveHearingRecord(healthy, 'C07-frozen');
    if (nl !== '\n') {
      const raw = await runProbe({ ...sample, text, basisQuote: text }, 'C07-raw');
      assert.deepEqual(raw, {
        planOk: false, code: 'state_basis_missing', returned: null,
        sourceStatus: null, withheld: null, otherCount: null,
      });
    }
    const drift = await runProbe({ ...sample, text, drift: true }, 'C07-drift');
    assert.equal(drift.returned, false);
    assert.equal(drift.sourceStatus, 'file_changed');
    assert.equal(drift.withheld, 'source_unverified');
  }
  logObs('C07', { frozenForms: 3, rawQuoteRejections: 2, driftChecks: 3 }, {
    entries: ['normalizeDraftText', ...C_ENTRIES], humanOnly: false,
  });
});
