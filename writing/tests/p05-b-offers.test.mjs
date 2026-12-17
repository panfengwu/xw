/**
 * 并行 05｜B 有据选择：基于 045 已核相邻两拍结构与本次回执建立候选清单（collectActionOffers）。
 *
 * 全部使用合成编号与手造材料；不调用模型/真实演员，不读真实作品、会话、账户、日志或外部数据，不联网。
 * 输入经真实 045 纯函数 openStageScene/recordStageBeat/selectStageCandidates/validateDeliveries/
 * advanceStageScene 与 buildStageActionReceipt 构造；测试只按真实 ../dist/... 导入编译产物。
 *
 * 口径：动作完整文本只供内部本人项；可见项只能来自本次确实进入该人已核请求的同候选号、同向 saw，
 * 取实际发送的 trim 后片段；不按听见、推测、同字、旧拍、私念、候选反应或本人旧事补项。
 * 本套测试不证明动作完成、人物感受、正文采用或世界后果。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectActionOffers } from '../dist/application/action-offers.js';
import { buildStageActionReceipt } from '../dist/application/stage-action-receipt.js';
import {
  advanceStageScene,
  openStageScene,
  recordStageBeat,
  selectStageCandidates,
  validateDeliveries,
  withdrawStageScene,
} from '../dist/domain/actor-stage.js';

const NOW = '2026-01-01T00:00:00.000Z';
const IDENTITY = {
  sceneId: 'scn-p05b-syn-1',
  sessionId: 'sess-p05b-syn-1',
  workspaceKey: 'C:/syn/book-p05b',
  registered: true,
  opening: false,
  projectId: 'proj-p05b-syn',
  branchId: 'main',
  continuationId: 'cont-p05b-syn',
  predecessor: { chapterId: 'ch-p05b-syn-1', revisionId: `sha256:${'b'.repeat(64)}`, order: 1 },
};

/* ------------------------------------------------------------------ */
/* 合成批次辅助：只搭 045 已核结构；人物、片段与候选号均为合成编号       */
/* ------------------------------------------------------------------ */

function candidateOf(actor, outcome, text, extra = {}) {
  return { actor, outcome, text, ...extra };
}

/** 当前拍的候选号由 recordStageBeat 定为 场景:拍次:人物；首拍可确定推得。 */
function bid(actor, { beat = 1, identity = IDENTITY } = {}) {
  return `${identity.sceneId}:b${beat}:${actor}`;
}

/** 合成一条转送；channel 省略时保持缺省，交给 045 原规则补齐（单动作补 saw）。 */
function d(fromCandidateId, toHolder, fragment, channel, recognizedFrom) {
  return {
    fromCandidateId,
    toHolder,
    fragment,
    basis: '合成依据',
    ...(channel === undefined ? {} : { channel }),
    ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
  };
}

function openScene(identity, holders, { unresolved = [], perceptions = [] } = {}) {
  const opened = openStageScene(identity, {
    location: '合成场地',
    participants: holders.map(holder => ({ holder, feedback: 'now' })),
    unresolved,
    ...(perceptions.length === 0 ? {} : { perceptions }),
  }, NOW);
  assert.equal(opened.ok, true, `开场合法的合成场：${JSON.stringify(opened)}`);
  return opened.scene;
}

function recordBeat(scene, candidates) {
  const rows = scene.participants.map(participant => {
    const found = candidates.find(item => item.actor === participant.holder);
    if (found === undefined) return { actor: participant.holder, status: 'silent' };
    return {
      actor: participant.holder,
      status: 'candidate',
      candidate: {
        candidateId: 'pending',
        actor: participant.holder,
        outcome: found.outcome,
        text: found.text,
        ...(found.actionText === undefined ? {} : { actionText: found.actionText }),
        ...(found.privateNote === undefined ? {} : { privateNote: found.privateNote }),
      },
    };
  });
  const recorded = recordStageBeat(scene, rows, NOW);
  assert.equal(recorded.ok, true, `记录合法的一拍：${JSON.stringify(recorded)}`);
  return recorded.beat;
}

function idOf(beat, actor) {
  const row = beat.rows.find(item => item.actor === actor);
  assert.ok(row?.candidate, `缺少 ${actor} 的候选：${JSON.stringify(beat.rows)}`);
  return row.candidate.candidateId;
}

function selectBeat(beat, actorNames) {
  const selected = selectStageCandidates(beat, actorNames.map(actor => idOf(beat, actor)));
  assert.equal(selected.ok, true, `合法选用：${JSON.stringify(selected)}`);
  return selected.beat;
}

/** 上一拍已核请求事实：只有来源已核的候选行可被 origin 认领。 */
function priorFacts(beat, { unverified = [], omitted = [], perceived = {} } = {}) {
  return beat.rows
    .filter(row => row.candidate !== undefined && !omitted.includes(row.actor))
    .map(row => ({
      actor: row.actor,
      status: 'candidate',
      requestVerified: !unverified.includes(row.actor),
      candidateId: row.candidate.candidateId,
      perceived: perceived[row.actor] ?? [],
    }));
}

/** 本拍实际发送到某人身前的片段：按最终材料口径 trim 首尾，内部空白保留，认源按请求原样。 */
function sentOfView(view) {
  const fragment = typeof view.fragment === 'string' ? view.fragment.trim() : view.fragment;
  const rawRecognized = view.recognizedFrom;
  const recognizedFrom = typeof rawRecognized === 'string' && rawRecognized.trim().length > 0
    ? rawRecognized.trim()
    : undefined;
  return {
    channel: view.channel,
    fragment,
    ...(recognizedFrom === undefined ? {} : { recognizedFrom }),
    ...(view.sourceId === undefined ? {} : { sourceId: view.sourceId }),
  };
}

function currentFacts({
  views,
  actors,
  after,
  unverified = [],
  status = {},
  perceivedOverrides = {},
  candidateIds = {},
}) {
  return actors.map(actor => {
    const perceived = perceivedOverrides[actor] ?? views.filter(view => view.holder === actor).map(sentOfView);
    const candidateId = candidateIds[actor] ?? `${after.sceneId}:b${String(after.beat)}:${actor}`;
    return {
      actor,
      status: status[actor] ?? 'candidate',
      requestVerified: !unverified.includes(actor),
      candidateId,
      perceived,
    };
  });
}

/**
 * 用真实 045 函数搭一组合法批次，并返回输入、重建回执、视图与事实。
 * 手造 views/current 只用于显式测试 B 的额外防御（如 045 正常转送不会产生的重复接收者）。
 */
function makeBatch({
  identity = IDENTITY,
  holders = ['P01', 'P02', 'P03', 'P04', 'P05'],
  initialPerceptions = [],
  unresolved = [],
  candidates,
  selectedActors,
  deliveries = [],
  wake,
  views: rawViews,
  prior: priorOverride,
  current: currentOverride,
  priorUnverified = [],
  priorOmitted = [],
  priorPerceived = {},
  currentUnverified = [],
  currentStatus = {},
  currentActors,
  currentPerceived = {},
  currentCandidateIds = {},
  ownOutward = [],
  maxAwake = 8,
  allowNoReceipt = false,
} = {}) {
  const before = openScene(identity, holders, { unresolved, perceptions: initialPerceptions });
  const recorded = recordBeat(before, candidates);
  const selectedBeat = selectBeat(recorded, selectedActors ?? candidates.map(item => item.actor));

  let views;
  if (rawViews !== undefined) {
    views = rawViews;
  } else {
    const validated = validateDeliveries(before, selectedBeat, deliveries);
    assert.equal(validated.ok, true, `合法转送：${JSON.stringify(validated)}`);
    views = validated.perceptions;
  }
  const advanced = advanceStageScene(before, views, wake, NOW, maxAwake, ownOutward);
  assert.equal(advanced.ok, true, `合法推进：${JSON.stringify(advanced)}`);
  const after = advanced.scene;

  const prior = priorOverride ?? priorFacts(selectedBeat, {
    unverified: priorUnverified,
    omitted: priorOmitted,
    perceived: priorPerceived,
  });
  const targets = currentActors ?? wake ?? [...new Set(views.map(view => view.holder))];
  const current = currentOverride ?? currentFacts({
    views,
    actors: targets,
    after,
    unverified: currentUnverified,
    status: currentStatus,
    perceivedOverrides: currentPerceived,
    candidateIds: currentCandidateIds,
  });

  const input = { before, beat: selectedBeat, after, prior, views, current };
  const receipt = buildStageActionReceipt(input);
  if (!allowNoReceipt) assert.notEqual(receipt, undefined, '本批应有 045 组合回执');
  return { input, receipt, before, beat: selectedBeat, after, views, prior, current, ids: { idOf: actor => idOf(selectedBeat, actor) } };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* 正向：编号、反序同字、文本来源、缺省渠道、同刻只转话、trim 与匿名     */
/* ------------------------------------------------------------------ */

test('B01 反序同字：按候选号与选用原序归属，同字纯说不列项，动作本人不必在下一拍被唤醒', () => {
  const batch = makeBatch({
    holders: ['P01', 'P02', 'P03', 'P04', 'P05'],
    candidates: [
      candidateOf('P01', 'act', 'A-SAME'),
      candidateOf('P02', 'act', 'A-SAME'),
      candidateOf('P03', 'speak', 'A-SAME'), // 与动作同字的纯说
      candidateOf('P04', 'act', 'A-UNSELECTED'), // 未选
    ],
    // 选用顺序与派发顺序相反：selectedIndex 0=P02，1=P03（纯说），2=P01。
    selectedActors: ['P02', 'P03', 'P01'],
    deliveries: [
      d(bid('P01'), 'P04', 'A-SAME', 'saw'), // 0 属于 selectedIndex 2（P01）
      d(bid('P02'), 'P03', 'A-SAME', 'saw'), // 1 属于 selectedIndex 0（P02）
      d(bid('P01'), 'P03', 'A-SAME', 'saw'), // 2 属于 selectedIndex 2（P01）
      d(bid('P03'), 'P05', 'A-SAME', 'heard'), // 3 同字纯说 heard，不归属任何动作
    ],
    wake: ['P03', 'P04', 'P05'],
  });

  assert.deepEqual(batch.receipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [
      { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
      {
        selectedIndex: 2, form: 'act', origin: 'verified',
        saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 2, receipt: 'verified' }],
      },
    ],
  });

  const offers = collectActionOffers(batch.input, batch.receipt);
  assert.deepEqual(offers, [
    {
      selectedIndex: 0, actor: 'P02', text: 'A-SAME',
      saw: [{ holder: 'P03', fragment: 'A-SAME', viewIndex: 1 }],
    },
    {
      selectedIndex: 2, actor: 'P01', text: 'A-SAME',
      saw: [
        { holder: 'P04', fragment: 'A-SAME', viewIndex: 0 },
        { holder: 'P03', fragment: 'A-SAME', viewIndex: 2 },
      ],
    },
  ]);

  // 保留过滤前原序：纯说 selectedIndex 1 与未选 P04 都不列项，不能把下标压成 [0,1]。
  assert.deepEqual(offers.map(item => item.selectedIndex), [0, 2]);
  assert.equal(offers.some(item => item.actor === 'P03' || item.actor === 'P04'), false);
  // 动作本人 P01 不在下一拍 current 中，仍因来源已核列出本人项；不要求再次被唤醒。
  assert.equal(batch.current.some(fact => fact.actor === 'P01'), false);
  // 同字纯说 P03 的 heard 不进入任何 saw；P05 只收到听到的纯说，不出现正选。
  assert.equal(offers.some(item => item.saw.some(entry => entry.viewIndex === 3)), false);
  assert.equal(JSON.stringify(offers).includes('P05'), false);
  // 输出不回显候选号。
  const serialized = JSON.stringify(offers);
  for (const id of [bid('P01'), bid('P02'), bid('P03'), bid('P04')]) {
    assert.equal(serialized.includes(id), false, `候选输出不应包含 ${id}`);
  }
});

test('B02 act.text 与 speak.actionText 不混：纯说、propose、未选不出项', () => {
  const batch = makeBatch({
    holders: ['P01', 'P02', 'P03', 'P04', 'P05'],
    candidates: [
      candidateOf('P01', 'act', 'ACT-ONLY'),
      candidateOf('P02', 'speak', 'SAY-ONLY', { actionText: 'DO-WITH' }),
      candidateOf('P03', 'speak', 'PURE-SAY'),
      candidateOf('P04', 'propose', 'PROP-ONLY'),
      candidateOf('P05', 'act', 'ACT-UNSELECTED'),
    ],
    selectedActors: ['P01', 'P02', 'P03', 'P04'],
    deliveries: [
      d(bid('P01'), 'P04', 'ACT-ONLY', 'saw'), // 0 单动作
      d(bid('P02'), 'P03', 'DO-WITH', 'saw'), // 1 同刻动作
      d(bid('P02'), 'P05', 'SAY-ONLY', 'heard'), // 2 同刻的话，不是动作
      d(bid('P03'), 'P05', 'PURE-SAY', 'heard'), // 3 纯说
      d(bid('P04'), 'P05', 'PROP-ONLY', 'heard'), // 4 propose
    ],
    wake: ['P03', 'P04', 'P05'],
  });

  assert.deepEqual(batch.receipt.items, [
    { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] },
    { selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
  ]);

  const offers = collectActionOffers(batch.input, batch.receipt);
  assert.deepEqual(offers, [
    {
      selectedIndex: 0, actor: 'P01', text: 'ACT-ONLY',
      saw: [{ holder: 'P04', fragment: 'ACT-ONLY', viewIndex: 0 }],
    },
    {
      selectedIndex: 1, actor: 'P02', text: 'DO-WITH',
      saw: [{ holder: 'P03', fragment: 'DO-WITH', viewIndex: 1 }],
    },
  ]);
  // 同刻动作只取 actionText；话只在 heard 里，不混入 seen，也不作为动作文本。
  assert.equal(offers[1].text, 'DO-WITH');
  const serialized = JSON.stringify(offers);
  for (const token of ['SAY-ONLY', 'PURE-SAY', 'PROP-ONLY', 'ACT-UNSELECTED', 'P05']) {
    assert.equal(serialized.includes(token), false, `输出不应包含 ${token}`);
  }
  // 纯说、propose、未选均不产生动作项；选中的纯说/提案不得被当成动作。
  assert.equal(offers.some(item => ['P03', 'P04', 'P05'].includes(item.actor)), false);
  assert.equal(offers.some(item => item.saw.some(entry => entry.viewIndex >= 2)), false);
});

test('B03 act 缺渠道：045 原规则补 saw；手造缺渠道视图不算 saw，伪造回执被拒', () => {
  // 情形一：真实转送省略 channel —— 单动作按 045 原规则补 saw；显式 heard 不算看见。
  const real = makeBatch({
    holders: ['P01', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    deliveries: [
      d(bid('P01'), 'P04', 'M66', undefined), // 缺省 channel → 045 补 saw
      d(bid('P01'), 'P03', 'M66', 'heard'), // 显式 heard，不是看见
    ],
    wake: ['P03', 'P04'],
  });
  assert.equal(real.views[0].channel, 'saw');
  assert.equal(real.views[1].channel, 'heard');
  assert.deepEqual(real.receipt.items[0].saw, [{ viewIndex: 0, receipt: 'verified' }]);
  assert.deepEqual(collectActionOffers(real.input, real.receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P04', fragment: 'M66', viewIndex: 0 }],
  }]);

  // 情形二：手造一条根本没有 channel 的视图；selectActionSources 不把它列为 saw，
  // 即使请求事实里写了同源 saw，也不能当可见项；把回执补成 verified 属于伪造。
  const before = openScene(IDENTITY, ['P01', 'P03', 'P04']);
  const beat = recordBeat(before, [candidateOf('P01', 'act', 'M66')]);
  const selectedBeat = selectBeat(beat, ['P01']);
  const views = [
    { holder: 'P04', fragment: 'M66', basis: '合成：手造未写渠道', sourceId: bid('P01') },
    { holder: 'P03', channel: 'saw', fragment: 'M66', basis: '合成：看见动作', sourceId: bid('P01') },
  ];
  const advanced = advanceStageScene(before, views, ['P03', 'P04'], NOW, 8);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const current = [
    { actor: 'P03', status: 'candidate', requestVerified: true, candidateId: '合成-下一拍-P03', perceived: [{ channel: 'saw', fragment: 'M66', sourceId: bid('P01') }] },
    { actor: 'P04', status: 'candidate', requestVerified: true, candidateId: '合成-下一拍-P04', perceived: [{ channel: 'saw', fragment: 'M66', sourceId: bid('P01') }] },
  ];
  const input = { before, beat: selectedBeat, after: advanced.scene, prior: priorFacts(selectedBeat), views, current };
  const receipt = buildStageActionReceipt(input);
  assert.deepEqual(receipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  assert.deepEqual(collectActionOffers(input, receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P03', fragment: 'M66', viewIndex: 1 }],
  }]);
  const forged = {
    ...receipt,
    items: [{
      ...receipt.items[0],
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }],
    }],
  };
  assert.deepEqual(collectActionOffers(input, forged), []);
});

test('B04 同刻只转话：动作本人可列，绝无可见项；纯说、propose 不列项', () => {
  const batch = makeBatch({
    holders: ['P01', 'P02', 'P03', 'P04'],
    candidates: [
      candidateOf('P01', 'speak', 'S31', { actionText: 'A32-A33' }),
      candidateOf('P02', 'speak', 'PURE-SAY'),
    ],
    selectedActors: ['P01', 'P02'],
    deliveries: [
      d(bid('P01'), 'P03', 'S31', 'heard'), // 0 同刻只把话转给 P03
      d(bid('P02'), 'P04', 'PURE-SAY', 'heard'), // 1 纯说
    ],
    wake: ['P03', 'P04'],
  });

  assert.deepEqual(batch.receipt.items, [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [] },
  ]);
  const offers = collectActionOffers(batch.input, batch.receipt);
  assert.deepEqual(offers, [{
    selectedIndex: 0, actor: 'P01', text: 'A32-A33', saw: [],
  }]);
  // 只转话不产生可见项；话 S31 不混入动作文本；纯说 P02 不列项；动作本人未被唤醒仍可列。
  assert.equal(batch.current.some(fact => fact.actor === 'P01'), false);
  const serialized = JSON.stringify(offers);
  for (const token of ['S31', 'PURE-SAY', 'P03', 'P04']) {
    assert.equal(serialized.includes(token), false, `输出不应包含 ${token}`);
  }
  assert.equal(offers[0].saw.length, 0);
});

test('B05 编号示例：P03 只听见话、P04 只看见半段且匿名，本人项只含完整动作', () => {
  const batch = makeBatch({
    holders: ['P01', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'speak', 'S31', { actionText: 'A32-A33' })],
    selectedActors: ['P01'],
    deliveries: [
      d(bid('P01'), 'P03', 'S31', 'heard'), // 0 只听话
      d(bid('P01'), 'P04', 'A32', 'saw'), // 1 只见半段，匿名（无 recognizedFrom）
    ],
    wake: ['P03', 'P04'],
  });

  assert.deepEqual(batch.receipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  const offers = collectActionOffers(batch.input, batch.receipt);
  assert.deepEqual(offers, [{
    selectedIndex: 0, actor: 'P01', text: 'A32-A33',
    saw: [{ holder: 'P04', fragment: 'A32', viewIndex: 1 }],
  }]);
  // 匿名必须缺字段，不能由后台补来源名；P03 的 heard 不得变成可见项。
  assert.equal(Object.hasOwn(offers[0].saw[0], 'recognizedFrom'), false);
  assert.equal(offers[0].saw.length, 1);
  assert.equal(offers[0].saw.some(entry => entry.holder === 'P03'), false);
  // 本人项仍是完整动作而非片段或话；P01 不在下一拍 current 中。
  assert.equal(offers[0].text, 'A32-A33');
  assert.equal(batch.current.some(fact => fact.actor === 'P01'), false);
  assert.equal(JSON.stringify(offers).includes('P03'), false);
});

test('B06 片段 trim 与内部空白、具名认源：只用实际发送片段，不改写内部空格', () => {
  const batch = makeBatch({
    holders: ['P01', 'P03', 'P04', 'P05'],
    candidates: [candidateOf('P01', 'act', 'X  M6  6  Y')],
    selectedActors: ['P01'],
    deliveries: [
      d(bid('P01'), 'P04', '  M6  ', 'saw'), // 0 首尾空白，匿名；trim 后 M6
      d(bid('P01'), 'P03', 'X', 'heard'), // 1 听见，不是看见
      d(bid('P01'), 'P05', 'M6  6', 'saw', 'P01'), // 2 内部双空格，明确认出 P01
    ],
    wake: ['P03', 'P04', 'P05'],
  });

  assert.equal(batch.views[0].fragment, '  M6  ');
  assert.deepEqual(batch.receipt.items[0].saw, [
    { viewIndex: 0, receipt: 'verified' },
    { viewIndex: 2, receipt: 'verified' },
  ]);
  const offers = collectActionOffers(batch.input, batch.receipt);
  assert.deepEqual(offers, [{
    selectedIndex: 0, actor: 'P01', text: 'X  M6  6  Y',
    saw: [
      { holder: 'P04', fragment: 'M6', viewIndex: 0 },
      { holder: 'P05', fragment: 'M6  6', recognizedFrom: 'P01', viewIndex: 2 },
    ],
  }]);
  // 匿名保持缺字段；具名按请求原样保留；内部空白与 viewIndex 原序都不得重排。
  assert.equal(Object.hasOwn(offers[0].saw[0], 'recognizedFrom'), false);
  assert.equal(offers[0].saw[1].recognizedFrom, 'P01');
  assert.equal(offers[0].saw[1].fragment, 'M6  6');
  assert.equal(offers[0].text.includes('M6  6'), true);
  assert.deepEqual(offers[0].saw.map(entry => entry.viewIndex), [0, 2]);
  assert.equal(offers[0].saw.some(entry => entry.holder === 'P03'), false);
});

/* ------------------------------------------------------------------ */
/* 反例：多人部分未核、未核来源但他人已收、异场/撤场、错原序、伪造       */
/* ------------------------------------------------------------------ */

test('B07 多人部分未核：只列已进入本人已核请求的 saw；未唤醒或请求未核者不列', () => {
  const config = {
    holders: ['P01', 'P02', 'P03', 'P04', 'P05'],
    candidates: [candidateOf('P01', 'act', 'M66'), candidateOf('P02', 'act', 'M67')],
    selectedActors: ['P01', 'P02'],
    deliveries: [
      d(bid('P01'), 'P03', 'M66', 'saw'), // 0
      d(bid('P01'), 'P04', 'M66', 'saw'), // 1
      d(bid('P02'), 'P04', 'M67', 'saw'), // 2
      d(bid('P02'), 'P05', 'M67', 'saw'), // 3
    ],
  };

  // 情形一：P05 未被唤醒；P04 同时收到两项动作的 saw。
  const unwoken = makeBatch({ ...config, wake: ['P03', 'P04'] });
  assert.deepEqual(unwoken.receipt.items, [
    {
      selectedIndex: 0, form: 'act', origin: 'verified',
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }],
    },
    {
      selectedIndex: 1, form: 'act', origin: 'verified',
      saw: [{ viewIndex: 2, receipt: 'verified' }, { viewIndex: 3, receipt: 'unknown' }],
    },
  ]);
  assert.deepEqual(collectActionOffers(unwoken.input, unwoken.receipt), [
    {
      selectedIndex: 0, actor: 'P01', text: 'M66',
      saw: [
        { holder: 'P03', fragment: 'M66', viewIndex: 0 },
        { holder: 'P04', fragment: 'M66', viewIndex: 1 },
      ],
    },
    {
      selectedIndex: 1, actor: 'P02', text: 'M67',
      saw: [{ holder: 'P04', fragment: 'M67', viewIndex: 2 }],
    },
  ]);
  assert.equal(JSON.stringify(collectActionOffers(unwoken.input, unwoken.receipt)).includes('P05'), false);

  // 情形二：P04 被唤醒但本次请求未核；P05 被唤醒且已核 —— 各自独立。
  const unverified = makeBatch({ ...config, wake: ['P03', 'P04', 'P05'], currentUnverified: ['P04'] });
  assert.deepEqual(unverified.receipt.items, [
    {
      selectedIndex: 0, form: 'act', origin: 'verified',
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'unknown' }],
    },
    {
      selectedIndex: 1, form: 'act', origin: 'verified',
      saw: [{ viewIndex: 2, receipt: 'unknown' }, { viewIndex: 3, receipt: 'verified' }],
    },
  ]);
  assert.deepEqual(collectActionOffers(unverified.input, unverified.receipt), [
    {
      selectedIndex: 0, actor: 'P01', text: 'M66',
      saw: [{ holder: 'P03', fragment: 'M66', viewIndex: 0 }],
    },
    {
      selectedIndex: 1, actor: 'P02', text: 'M67',
      saw: [{ holder: 'P05', fragment: 'M67', viewIndex: 3 }],
    },
  ]);
});

test('B08 未核来源但他人已收：整项省略，即使另一侧收件已核；其他已核项保留', () => {
  // 单动作：P01 来源未核（缺 prior 或请求未核），但 P03/P04 都已核收到 saw。
  for (const [label, override] of [
    ['缺来源事实', { priorOmitted: ['P01'] }],
    ['来源请求未核', { priorUnverified: ['P01'] }],
  ]) {
    const batch = makeBatch({
      holders: ['P01', 'P03', 'P04'],
      candidates: [candidateOf('P01', 'act', 'M66')],
      selectedActors: ['P01'],
      deliveries: [
        d(bid('P01'), 'P03', 'M66', 'saw'),
        d(bid('P01'), 'P04', 'M66', 'saw'),
      ],
      wake: ['P03', 'P04'],
      ...override,
    });
    assert.deepEqual(batch.receipt.items, [{
      selectedIndex: 0, form: 'act', origin: 'unknown',
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }],
    }], label);
    assert.deepEqual(collectActionOffers(batch.input, batch.receipt), [], `${label}：整项省略`);
  }

  // 多动作：P01 来源未核，P02 来源已核；只留下 P02，且 selectedIndex 保留原序 1。
  const mixed = makeBatch({
    holders: ['P01', 'P02', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'act', 'M66'), candidateOf('P02', 'act', 'M67')],
    selectedActors: ['P01', 'P02'],
    deliveries: [
      d(bid('P01'), 'P03', 'M66', 'saw'), // 0
      d(bid('P01'), 'P04', 'M66', 'saw'), // 1
      d(bid('P02'), 'P03', 'M67', 'saw'), // 2
    ],
    wake: ['P03', 'P04'],
    priorOmitted: ['P01'],
  });
  assert.deepEqual(mixed.receipt.items, [
    {
      selectedIndex: 0, form: 'act', origin: 'unknown',
      saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 1, receipt: 'verified' }],
    },
    { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'verified' }] },
  ]);
  assert.deepEqual(collectActionOffers(mixed.input, mixed.receipt), [{
    selectedIndex: 1, actor: 'P02', text: 'M67',
    saw: [{ holder: 'P03', fragment: 'M67', viewIndex: 2 }],
  }]);
});

test('B09 同拍号异场或撤场：两拍身份不相邻/不同场/已撤，整批无候选', () => {
  const batch = makeBatch({
    holders: ['P01', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    deliveries: [d(bid('P01'), 'P04', 'M66', 'saw')],
    wake: ['P04'],
  });
  const receipt = batch.receipt;
  const receiptBefore = structuredClone(receipt);
  assert.deepEqual(collectActionOffers(batch.input, receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P04', fragment: 'M66', viewIndex: 0 }],
  }]);

  const variants = [
    ['after 整场撤换', { ...batch.input, after: withdrawStageScene(batch.input.after) }],
    ['before 整场撤换', { ...batch.input, before: withdrawStageScene(batch.input.before) }],
    ['after 只标 withdrawn', { ...batch.input, after: { ...batch.input.after, withdrawn: true } }],
    ['before 只标 withdrawn', { ...batch.input, before: { ...batch.input.before, withdrawn: true } }],
    ['beat 已撤场', { ...batch.input, beat: { ...batch.input.beat, withdrawn: true } }],
    ['after 同拍号异场', { ...batch.input, after: { ...batch.input.after, sceneId: 'scn-p05b-other' } }],
    ['before 同拍号异场（项目不同）', { ...batch.input, before: { ...batch.input.before, projectId: 'proj-p05b-other' } }],
    ['beat 来自同拍号异场', { ...batch.input, beat: { ...batch.input.beat, sceneId: 'scn-p05b-other' } }],
    ['after 与 before 同拍号', { ...batch.input, after: { ...batch.input.after, beat: batch.input.before.beat } }],
    ['after 跳纪元', { ...batch.input, after: { ...batch.input.after, epoch: batch.input.after.epoch + 1 } }],
    ['before 与 after 同一场快照', { ...batch.input, after: batch.input.before }],
  ];
  for (const [label, variant] of variants) {
    let result = 'not-called';
    assert.doesNotThrow(() => { result = collectActionOffers(variant, receipt); }, label);
    assert.deepEqual(result, [], label);
  }
  // 原回执未被改写。
  assert.deepEqual(receipt, receiptBefore);
});

test('B10 错原序：回执倒序/错位/改下标/旧选择顺序一律不符本批', () => {
  const config = {
    holders: ['P01', 'P02', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'act', 'A-ONE'), candidateOf('P02', 'act', 'A-TWO')],
    selectedActors: ['P02', 'P01'], // 与原派发顺序相反：selectedIndex 0=P02，1=P01
    deliveries: [
      d(bid('P02'), 'P03', 'A-TWO', 'saw'), // 0
      d(bid('P02'), 'P04', 'A-TWO', 'saw'), // 1
      d(bid('P01'), 'P03', 'A-ONE', 'saw'), // 2
    ],
    wake: ['P03', 'P04'],
  };
  const batch = makeBatch(config);
  const receipt = batch.receipt;
  const expectedOffers = [
    {
      selectedIndex: 0, actor: 'P02', text: 'A-TWO',
      saw: [
        { holder: 'P03', fragment: 'A-TWO', viewIndex: 0 },
        { holder: 'P04', fragment: 'A-TWO', viewIndex: 1 },
      ],
    },
    {
      selectedIndex: 1, actor: 'P01', text: 'A-ONE',
      saw: [{ holder: 'P03', fragment: 'A-ONE', viewIndex: 2 }],
    },
  ];
  assert.deepEqual(collectActionOffers(batch.input, receipt), expectedOffers);

  const wrongReceipts = [
    ['回执两项倒序', { ...receipt, items: [receipt.items[1], receipt.items[0]] }],
    ['selectedIndex 对调', {
      ...receipt,
      items: [
        { ...receipt.items[0], selectedIndex: 1 },
        { ...receipt.items[1], selectedIndex: 0 },
      ],
    }],
    ['第一项 saw 倒序', {
      ...receipt,
      items: [{ ...receipt.items[0], saw: [receipt.items[0].saw[1], receipt.items[0].saw[0]] }, receipt.items[1]],
    }],
    ['第一项 saw 下标被改', {
      ...receipt,
      items: [{ ...receipt.items[0], saw: [{ viewIndex: 2, receipt: 'verified' }, receipt.items[0].saw[1]] }, receipt.items[1]],
    }],
    ['漏掉第二项', { ...receipt, items: [receipt.items[0]] }],
  ];
  for (const [label, badReceipt] of wrongReceipts) {
    let result = 'not-called';
    assert.doesNotThrow(() => { result = collectActionOffers(batch.input, badReceipt); }, label);
    assert.deepEqual(result, [], label);
  }

  // 输入最后选用顺序被换掉，但回执仍对应旧顺序：重建回执不同 → 拒绝。
  const swappedInput = {
    ...batch.input,
    beat: { ...batch.input.beat, selected: [batch.input.beat.selected[1], batch.input.beat.selected[0]] },
  };
  assert.deepEqual(collectActionOffers(swappedInput, receipt), []);

  // 用另一种选用顺序重建的回执，不能套到本批输入上。
  const otherOrder = makeBatch({ ...config, selectedActors: ['P01', 'P02'] });
  assert.deepEqual(collectActionOffers(batch.input, otherOrder.receipt), []);
  // 对照：两份输入各配自己的回执都成立，只是归属按各自最后选用原序。
  assert.deepEqual(collectActionOffers(otherOrder.input, otherOrder.receipt), [
    {
      selectedIndex: 0, actor: 'P01', text: 'A-ONE',
      saw: [{ holder: 'P03', fragment: 'A-ONE', viewIndex: 2 }],
    },
    {
      selectedIndex: 1, actor: 'P02', text: 'A-TWO',
      saw: [
        { holder: 'P03', fragment: 'A-TWO', viewIndex: 0 },
        { holder: 'P04', fragment: 'A-TWO', viewIndex: 1 },
      ],
    },
  ]);
});

test('B11 裸伪造与夹带：不符本批、增删键、改 origin/receipt 或未知字段一律拒绝', () => {
  // 来源未核的批：真实回执为 origin unknown，即使 saw 已核，手写“已核”回执不得成立。
  const config = {
    holders: ['P01', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    deliveries: [d(bid('P01'), 'P04', 'M66', 'saw')],
    wake: ['P04'],
  };
  const bareReceipt = {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  };
  for (const [label, override] of [
    ['缺来源事实', { priorOmitted: ['P01'] }],
    ['来源请求未核', { priorUnverified: ['P01'] }],
  ]) {
    const batch = makeBatch({ ...config, ...override });
    assert.deepEqual(batch.receipt.items, [{
      selectedIndex: 0, form: 'act', origin: 'unknown', saw: [{ viewIndex: 0, receipt: 'verified' }],
    }], label);
    assert.deepEqual(collectActionOffers(batch.input, batch.receipt), [], `${label}：真实回执无正项`);
    assert.deepEqual(collectActionOffers(batch.input, bareReceipt), [], `${label}：裸伪造已核回执`);
  }

  // 已核批的对照与夹带/改值反例。
  const verified = makeBatch(config);
  const receipt = verified.receipt;
  const expected = [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P04', fragment: 'M66', viewIndex: 0 }],
  }];
  assert.deepEqual(collectActionOffers(verified.input, receipt), expected);

  const hidden = structuredClone(receipt);
  Object.defineProperty(hidden, 'hidden', { value: 'CANARY_HIDDEN', enumerable: false });
  const symboled = structuredClone(receipt);
  symboled[Symbol('CANARY_SYMBOL')] = 1;
  const missingItems = structuredClone(receipt);
  delete missingItems.items;

  const badReceipts = [
    ['多顶层键（自称已核）', { ...receipt, origin: 'verified' }],
    ['多顶层 verified', { ...receipt, verified: true }],
    ['项内夹带 text', { ...receipt, items: [{ ...receipt.items[0], text: 'CANARY-TEXT' }] }],
    ['项内夹带 verified', { ...receipt, items: [{ ...receipt.items[0], verified: true }] }],
    ['saw 内夹带 verified', {
      ...receipt,
      items: [{ ...receipt.items[0], saw: [{ ...receipt.items[0].saw[0], verified: true }] }],
    }],
    ['不可枚举夹带键', hidden],
    ['符号夹带键', symboled],
    ['缺 items 键', missingItems],
    ['scope 不符', { ...receipt, scope: 'stage_all' }],
    ['fromBeat 不符', { ...receipt, fromBeat: 2 }],
    ['toBeat 不符', { ...receipt, toBeat: 3 }],
    ['unresolvedCount 不符', { ...receipt, unresolvedCount: 1 }],
    ['saw receipt 被改成 unknown', {
      ...receipt,
      items: [{ ...receipt.items[0], saw: [{ viewIndex: 0, receipt: 'unknown' }] }],
    }],
    ['items 为空', { ...receipt, items: [] }],
    ['多出一项', { ...receipt, items: [...receipt.items, { ...receipt.items[0] }] }],
    ['receipt 为 null', null],
    ['receipt 为 undefined', undefined],
    ['receipt 为数组', []],
    ['receipt 为字符串', 'stage_next_only'],
  ];
  for (const [label, badReceipt] of badReceipts) {
    let result = 'not-called';
    assert.doesNotThrow(() => { result = collectActionOffers(verified.input, badReceipt); }, label);
    assert.deepEqual(result, [], label);
  }

  // 本批无动作（只选纯说）：buildStageActionReceipt 不返回回执，任何手写动作回执都不成立。
  const noAction = makeBatch({
    holders: ['P01', 'P04'],
    candidates: [candidateOf('P01', 'speak', 'PURE')],
    selectedActors: ['P01'],
    deliveries: [d(bid('P01'), 'P04', 'PURE', 'heard')],
    wake: ['P04'],
    allowNoReceipt: true,
  });
  assert.equal(noAction.receipt, undefined);
  assert.deepEqual(collectActionOffers(noAction.input, bareReceipt), []);
  assert.deepEqual(collectActionOffers(noAction.input, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [] }],
  }), []);

  // 另一批的回执（origin unknown）不能套到已核批上。
  const other = makeBatch({ ...config, priorOmitted: ['P01'] });
  assert.deepEqual(collectActionOffers(verified.input, other.receipt), []);
});

/* ------------------------------------------------------------------ */
/* 额外防御：认源/重复接收者/自身旁观者、旧拍与夹带、只读与值副本       */
/* ------------------------------------------------------------------ */

test('B12 自身当旁观者与重复接收者：动作本人和重复接收者都不出正选，其余仍可列', () => {
  // 情形一（真实转送）：P01 收到自己动作的 saw，也仍只作为本人项出现，不作可见项。
  const selfBatch = makeBatch({
    holders: ['P01', 'P04', 'P05'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    deliveries: [
      d(bid('P01'), 'P01', 'M66', 'saw'), // 0 动作本人当旁观者
      d(bid('P01'), 'P04', 'M66', 'saw'), // 1
      d(bid('P01'), 'P05', 'M66', 'saw'), // 2
    ],
    wake: ['P01', 'P04', 'P05'],
  });
  assert.deepEqual(selfBatch.receipt.items[0].saw, [
    { viewIndex: 0, receipt: 'verified' },
    { viewIndex: 1, receipt: 'verified' },
    { viewIndex: 2, receipt: 'verified' },
  ]);
  assert.deepEqual(collectActionOffers(selfBatch.input, selfBatch.receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [
      { holder: 'P04', fragment: 'M66', viewIndex: 1 },
      { holder: 'P05', fragment: 'M66', viewIndex: 2 },
    ],
  }]);
  assert.equal(
    collectActionOffers(selfBatch.input, selfBatch.receipt)[0].saw.some(entry => entry.holder === 'P01'),
    false,
    '本人不得成为自己动作的可见接收者',
  );

  // 只有动作本人收到自己动作的 saw（无其他接收者）：本人项仍保留，可见项为空。
  const selfOnly = makeBatch({
    holders: ['P01', 'P04'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    deliveries: [d(bid('P01'), 'P01', 'M66', 'saw')],
    wake: ['P01'],
  });
  assert.deepEqual(selfOnly.receipt.items[0].saw, [{ viewIndex: 0, receipt: 'verified' }]);
  assert.deepEqual(collectActionOffers(selfOnly.input, selfOnly.receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66', saw: [],
  }]);

  // 情形二（手造防御）：同一动作、同一接收者 P04 有两条已核 saw（045 正常转送不会产生）；
  // 同动作同 holder 非唯一，整组不出正选；P05 唯一，仍可列。
  const buildDuplicateBatch = (secondFragment) => {
    const before = openScene(IDENTITY, ['P01', 'P04', 'P05']);
    const beat = recordBeat(before, [candidateOf('P01', 'act', 'M66')]);
    const selectedBeat = selectBeat(beat, ['P01']);
    const views = [
      { holder: 'P04', channel: 'saw', fragment: 'M66', basis: '合成：P04 第一次', sourceId: bid('P01') },
      { holder: 'P04', channel: 'saw', fragment: secondFragment, basis: '合成：P04 第二次', sourceId: bid('P01') },
      { holder: 'P05', channel: 'saw', fragment: 'M66', basis: '合成：P05 看见', sourceId: bid('P01') },
    ];
    const advanced = advanceStageScene(before, views, ['P04', 'P05'], NOW, 8);
    assert.equal(advanced.ok, true, JSON.stringify(advanced));
    const current = [
      { actor: 'P04', status: 'candidate', requestVerified: true, perceived: [{ channel: 'saw', fragment: 'M66', sourceId: bid('P01') }] },
      { actor: 'P05', status: 'candidate', requestVerified: true, perceived: [{ channel: 'saw', fragment: 'M66', sourceId: bid('P01') }] },
    ];
    const input = { before, beat: selectedBeat, after: advanced.scene, prior: priorFacts(selectedBeat), views, current };
    return { input, receipt: buildStageActionReceipt(input) };
  };

  const duplicates = buildDuplicateBatch('M66');
  assert.deepEqual(duplicates.receipt.items[0].saw, [
    { viewIndex: 0, receipt: 'verified' },
    { viewIndex: 1, receipt: 'verified' },
    { viewIndex: 2, receipt: 'verified' },
  ]);
  assert.deepEqual(collectActionOffers(duplicates.input, duplicates.receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P05', fragment: 'M66', viewIndex: 2 }],
  }]);

  // 同一重复接收者一条已核、一条未核：仍不把该接收者列为正选。
  const mixedDuplicates = buildDuplicateBatch('M6');
  assert.deepEqual(mixedDuplicates.receipt.items[0].saw, [
    { viewIndex: 0, receipt: 'verified' },
    { viewIndex: 1, receipt: 'unknown' },
    { viewIndex: 2, receipt: 'verified' },
  ]);
  assert.deepEqual(collectActionOffers(mixedDuplicates.input, mixedDuplicates.receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P05', fragment: 'M66', viewIndex: 2 }],
  }]);
});

test('B13 认源与匿名按请求原样：认成别人不出正选，单边认源不算实收，不给匿名补名', () => {
  // 情形一：P04 认成别人（P02），P05 认出动作本人（P01）；两者都进了已核请求。
  const wrongSource = makeBatch({
    holders: ['P01', 'P02', 'P04', 'P05'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    views: [
      { holder: 'P04', channel: 'saw', fragment: 'M66', basis: '合成：认成 P02', sourceId: bid('P01'), recognizedFrom: 'P02' },
      { holder: 'P05', channel: 'saw', fragment: 'M66', basis: '合成：认出 P01', sourceId: bid('P01'), recognizedFrom: 'P01' },
    ],
    wake: ['P04', 'P05'],
  });
  assert.deepEqual(wrongSource.receipt.items[0].saw, [
    { viewIndex: 0, receipt: 'verified' },
    { viewIndex: 1, receipt: 'verified' },
  ]);
  assert.deepEqual(collectActionOffers(wrongSource.input, wrongSource.receipt), [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P05', fragment: 'M66', recognizedFrom: 'P01', viewIndex: 1 }],
  }]);

  // 情形二：单边认源。视图匿名而请求事实有来源、或视图有来源而事实匿名，都不算已核实收；
  // 双方都认 P01 才是正选；匿名接收者不得被后台补名。
  const oneSided = makeBatch({
    holders: ['P01', 'P04', 'P05', 'P06'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    views: [
      { holder: 'P04', channel: 'saw', fragment: 'M66', basis: '合成：视图匿名', sourceId: bid('P01') },
      { holder: 'P05', channel: 'saw', fragment: 'M66', basis: '合成：视图认源', sourceId: bid('P01'), recognizedFrom: 'P01' },
      { holder: 'P06', channel: 'saw', fragment: 'M66', basis: '合成：双方认源', sourceId: bid('P01'), recognizedFrom: 'P01' },
    ],
    wake: ['P04', 'P05', 'P06'],
    currentPerceived: {
      P04: [{ channel: 'saw', fragment: 'M66', sourceId: bid('P01'), recognizedFrom: 'P01' }],
      P05: [{ channel: 'saw', fragment: 'M66', sourceId: bid('P01') }],
    },
  });
  assert.deepEqual(oneSided.receipt.items[0].saw, [
    { viewIndex: 0, receipt: 'unknown' },
    { viewIndex: 1, receipt: 'unknown' },
    { viewIndex: 2, receipt: 'verified' },
  ]);
  const oneSidedOffers = collectActionOffers(oneSided.input, oneSided.receipt);
  assert.deepEqual(oneSidedOffers, [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P06', fragment: 'M66', recognizedFrom: 'P01', viewIndex: 2 }],
  }]);
  assert.equal(oneSidedOffers[0].saw.some(entry => entry.holder === 'P04' || entry.holder === 'P05'), false);
});

test('B14 不补项：听见、同字旧拍、私念、候选反应与他人旧事都不补成可见项', () => {
  const oldPerception = {
    holder: 'P04', channel: 'saw', fragment: 'M66', basis: 'CANARY-OLD-BASIS', sourceId: 'old-canary-source',
  };
  const batch = makeBatch({
    holders: ['P01', 'P02', 'P03', 'P04', 'P05'],
    initialPerceptions: [oldPerception],
    candidates: [
      candidateOf('P01', 'act', 'M66', { privateNote: 'CANARY-PRIVATE-NOTE' }),
      candidateOf('P02', 'speak', 'CANARY-PURE-SPEECH'),
    ],
    selectedActors: ['P01', 'P02'],
    deliveries: [
      d(bid('P01'), 'P05', 'M66', 'saw'), // 0 新拍动作只给 P05
      d(bid('P02'), 'P03', 'CANARY-PURE-SPEECH', 'heard'), // 1 纯说只给 P03
    ],
    wake: ['P03', 'P04', 'P05'],
    // P04 被唤醒且本拍请求里有旧拍同字 saw，但本拍没有来自新动作的视图。
    currentPerceived: {
      P04: [{ channel: 'saw', fragment: 'M66', sourceId: 'old-canary-source' }],
    },
    currentCandidateIds: {
      P03: 'CANARY-NEXT-REACTION-P03',
      P04: 'CANARY-NEXT-REACTION-P04',
      P05: 'CANARY-NEXT-REACTION-P05',
    },
    ownOutward: [{ holder: 'P01', kind: 'act', text: 'CANARY-OWN-OUTWARD' }],
  });

  assert.deepEqual(batch.receipt.items, [{
    selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }],
  }]);
  const offers = collectActionOffers(batch.input, batch.receipt);
  assert.deepEqual(offers, [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [{ holder: 'P05', fragment: 'M66', viewIndex: 0 }],
  }]);
  // P04 的请求里有旧拍同字 M66，仍不被当作本拍可见；P03 只听见纯说；P02 不列动作项。
  assert.equal(offers[0].saw.some(entry => entry.holder === 'P04' || entry.holder === 'P03'), false);
  assert.equal(offers.some(item => item.actor === 'P02'), false);

  const serialized = JSON.stringify(offers);
  for (const token of [
    'CANARY-PRIVATE-NOTE', 'CANARY-OLD-BASIS', 'old-canary-source', 'CANARY-PURE-SPEECH',
    'CANARY-NEXT-REACTION', 'CANARY-OWN-OUTWARD', bid('P01'), bid('P02'),
  ]) {
    assert.equal(serialized.includes(token), false, `输出不应包含 ${token}`);
  }
});

test('B15 只读、值副本与坏输入：冻结输入可用、输出互不共享、异常不抛出', () => {
  const batch = makeBatch({
    holders: ['P01', 'P03', 'P04'],
    candidates: [candidateOf('P01', 'act', 'M66')],
    selectedActors: ['P01'],
    deliveries: [
      d(bid('P01'), 'P03', 'M66', 'saw'), // 0
      d(bid('P01'), 'P04', 'M66', 'saw'), // 1
    ],
    wake: ['P03', 'P04'],
  });
  const expected = [{
    selectedIndex: 0, actor: 'P01', text: 'M66',
    saw: [
      { holder: 'P03', fragment: 'M66', viewIndex: 0 },
      { holder: 'P04', fragment: 'M66', viewIndex: 1 },
    ],
  }];
  const inputBefore = structuredClone(batch.input);
  const receiptBefore = structuredClone(batch.receipt);

  // 深度冻结输入与回执后调用：若函数写入任何输入，严格模式下会抛错。
  const frozenInput = deepFreeze(structuredClone(batch.input));
  const frozenReceipt = deepFreeze(structuredClone(batch.receipt));
  const first = collectActionOffers(frozenInput, frozenReceipt);
  assert.deepEqual(first, expected);
  const second = collectActionOffers(frozenInput, frozenReceipt);
  assert.deepEqual(second, expected);
  // 输入与回执没有被改写。
  assert.deepEqual(structuredClone(frozenInput), inputBefore);
  assert.deepEqual(structuredClone(frozenReceipt), receiptBefore);
  assert.deepEqual(structuredClone(batch.input), inputBefore);
  assert.deepEqual(structuredClone(batch.receipt), receiptBefore);

  // 每次调用返回全新对象/数组，与输入、回执和上次结果都不共享可变引用。
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.notEqual(first[0].saw, second[0].saw);
  assert.notEqual(first[0].saw[0], second[0].saw[0]);
  assert.notEqual(first[0].saw[0], batch.input.views[0]);
  assert.notEqual(first[0], batch.input.beat);
  // 改写结果不回写输入，也不影响后续调用。
  first[0].actor = 'TAMPER';
  first[0].text = 'TAMPER';
  first[0].saw[0].holder = 'TAMPER';
  first[0].saw.push({ holder: 'TAMPER', fragment: 'TAMPER', viewIndex: 99 });
  assert.deepEqual(collectActionOffers(batch.input, batch.receipt), expected);
  assert.deepEqual(structuredClone(frozenInput), inputBefore);
  assert.deepEqual(structuredClone(frozenReceipt), receiptBefore);

  // 普通克隆回执（值相同）仍成立：不依赖对象身份或隐藏字段。
  assert.deepEqual(collectActionOffers(batch.input, structuredClone(batch.receipt)), expected);

  // 坏输入、异常 getter/Proxy 一律 []，不抛异常。
  const throwing = new Proxy({}, { get() { throw new Error('boom'); } });
  const badPairs = [
    ['input=null', null, batch.receipt],
    ['input=undefined', undefined, batch.receipt],
    ['receipt=null', batch.input, null],
    ['receipt=undefined', batch.input, undefined],
    ['两者皆空对象', {}, {}],
    ['input 为数组', [], batch.receipt],
    ['receipt 为数组', batch.input, []],
    ['input 取值抛异常', { get before() { throw new Error('boom'); } }, batch.receipt],
    ['views 条目异常代理', { ...batch.input, views: [throwing] }, batch.receipt],
    ['receipt 异常代理', batch.input, throwing],
    ['receipt 取值抛异常', batch.input, { get items() { throw new Error('boom'); } }],
  ];
  for (const [label, badInput, badReceipt] of badPairs) {
    let result = 'not-called';
    assert.doesNotThrow(() => { result = collectActionOffers(badInput, badReceipt); }, label);
    assert.deepEqual(result, [], label);
  }
});

test('B16 第二拍→第三拍：拍号不写死、重复未决按条数计，动作本人未再被唤醒仍可列', () => {
  // 先真实推进：第 1 拍 → 第 2 拍（未决备注重复两条，按条数计）。
  const before1 = openScene(IDENTITY, ['P01', 'P03', 'P04'], { unresolved: ['U01', 'U01'] });
  const beat1 = recordBeat(before1, [candidateOf('P01', 'act', 'A-OLD')]);
  const selected1 = selectBeat(beat1, ['P01']);
  const validated1 = validateDeliveries(before1, selected1, [
    d(bid('P01', { beat: 1 }), 'P03', 'A-OLD', 'saw'),
    d(bid('P01', { beat: 1 }), 'P04', 'A-OLD', 'saw'),
  ]);
  assert.equal(validated1.ok, true, JSON.stringify(validated1));
  const advanced1 = advanceStageScene(before1, validated1.perceptions, ['P01', 'P03'], NOW, 8);
  assert.equal(advanced1.ok, true, JSON.stringify(advanced1));
  const scene2 = advanced1.scene;
  assert.equal(scene2.beat, 2);
  assert.deepEqual(scene2.unresolved, ['U01', 'U01']);

  // 第 2 拍：反序选用 P03、P01；两项动作的 saw 都投给 P04，另把 P03 的动作投给 P01。
  const beat2 = recordBeat(scene2, [candidateOf('P01', 'act', 'A-NEW'), candidateOf('P03', 'act', 'A-THREE')]);
  const selected2 = selectBeat(beat2, ['P03', 'P01']);
  const deliveries2 = [
    d(bid('P03', { beat: 2 }), 'P04', 'A-THREE', 'saw'), // 0
    d(bid('P01', { beat: 2 }), 'P04', 'A-NEW', 'saw'), // 1
    d(bid('P03', { beat: 2 }), 'P01', 'A-THREE', 'saw'), // 2
  ];
  const validated2 = validateDeliveries(scene2, selected2, deliveries2);
  assert.equal(validated2.ok, true, JSON.stringify(validated2));
  const advanced2 = advanceStageScene(scene2, validated2.perceptions, ['P04', 'P01'], NOW, 8);
  assert.equal(advanced2.ok, true, JSON.stringify(advanced2));
  const scene3 = advanced2.scene;

  const input = {
    before: scene2,
    beat: selected2,
    after: scene3,
    prior: priorFacts(selected2),
    views: validated2.perceptions,
    current: currentFacts({ views: validated2.perceptions, actors: ['P04', 'P01'], after: scene3 }),
  };
  const receipt = buildStageActionReceipt(input);
  assert.deepEqual(receipt, {
    scope: 'stage_next_only', fromBeat: 2, toBeat: 3, unresolvedCount: 2,
    items: [
      {
        selectedIndex: 0, form: 'act', origin: 'verified',
        saw: [{ viewIndex: 0, receipt: 'verified' }, { viewIndex: 2, receipt: 'verified' }],
      },
      { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
    ],
  });
  const offers = collectActionOffers(input, receipt);
  assert.deepEqual(offers, [
    {
      selectedIndex: 0, actor: 'P03', text: 'A-THREE',
      saw: [
        { holder: 'P04', fragment: 'A-THREE', viewIndex: 0 },
        { holder: 'P01', fragment: 'A-THREE', viewIndex: 2 },
      ],
    },
    {
      selectedIndex: 1, actor: 'P01', text: 'A-NEW',
      saw: [{ holder: 'P04', fragment: 'A-NEW', viewIndex: 1 }],
    },
  ]);
  // P03 是第 2 拍动作本人，第 3 拍未被再次唤醒（current 只有 P04、P01），仍因来源已核列出本人项。
  assert.deepEqual(input.current.map(fact => fact.actor), ['P04', 'P01']);
  assert.equal(offers.some(item => item.actor === 'P03'), true);
  assert.equal(input.current.some(fact => fact.actor === 'P03'), false);
});
