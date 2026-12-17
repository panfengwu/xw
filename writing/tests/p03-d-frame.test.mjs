/**
 * 0.2.45｜D 线：相邻拍身份与未决数（readActionFrame）的独立黑盒测试。
 *
 * 全部使用合成编号与确定性内存数据；不调用模型、不读写真实作品/会话/索引、不联网。
 * 用真实 openStageScene → advanceStageScene 与既有 world-sandbox 纯函数核对边界；
 * 测试数量只说明覆盖范围，不代表真实模型效果，也不代表动作已入稿或世界后果已发生。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceStageScene,
  openStageScene,
  recordStageBeat,
  sceneBindingKey,
  selectStageCandidates,
  validateDeliveries,
  withdrawStageScene,
} from '../dist/domain/actor-stage.js';
import { readActionFrame } from '../dist/domain/action-frame.js';
import {
  addWorldAnchor,
  emptyWorldSandbox,
  establishWorldEvent,
  perceptionsFor,
  proposeWorldEvent,
  withdrawWorldEvent,
} from '../dist/domain/world-sandbox.js';

const NOW = '2026-01-01T00:00:00.000Z';
const NEXT = '2026-01-01T00:00:01.000Z';
const LATER = '2026-01-01T00:00:02.000Z';
const SHA_A = `sha256:${'a'.repeat(64)}`;
const SHA_B = `sha256:${'b'.repeat(64)}`;
const TRIAL_A = `trialbind-${'1'.repeat(24)}`;
const TRIAL_B = `trialbind-${'2'.repeat(24)}`;

const ordinaryIdentity = {
  sceneId: 'scene-d-1',
  sessionId: 'session-d',
  workspaceKey: 'C:/work/p03-d',
  registered: true,
  opening: false,
  projectId: 'project-d',
  branchId: 'main',
  continuationId: 'cont-d',
  predecessor: { chapterId: 'ch-8', revisionId: SHA_A, order: 8 },
};

const openingIdentity = {
  sceneId: 'scene-d-open',
  sessionId: 'session-d',
  workspaceKey: 'C:/work/p03-d',
  registered: false,
  opening: true,
};

function inputOf(unresolved) {
  return {
    location: '编号场地',
    participants: [
      { holder: 'P01', feedback: 'now' },
      { holder: 'P02', feedback: 'now' },
      { holder: 'P03', feedback: 'none' },
    ],
    unresolved,
  };
}

function openOrdinary({ sceneId = 'scene-d-1', unresolved = ['U01'], identity = {}, input = {}, now = NOW } = {}) {
  const opened = openStageScene({ ...ordinaryIdentity, ...identity, sceneId }, { ...inputOf(unresolved), ...input }, now);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return opened.scene;
}

function openOpening({ sceneId = 'scene-d-open', unresolved = ['U01'], now = NOW } = {}) {
  const opened = openStageScene({ ...openingIdentity, sceneId }, inputOf(unresolved), now);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return opened.scene;
}

function beatFor(scene, { createdAt = NOW } = {}) {
  const recorded = recordStageBeat(scene, [], createdAt);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  return recorded.beat;
}

function advance(scene, { now = NEXT, wake = ['P01'] } = {}) {
  const advanced = advanceStageScene(scene, [], wake, now);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  return advanced.scene;
}

function validFrame({ sceneId = 'scene-d-1', unresolved = ['U01'], identity = {}, now = NOW, nextNow = NEXT } = {}) {
  const before = openOrdinary({ sceneId, unresolved, identity, now });
  const beat = beatFor(before, { createdAt: now });
  const after = advance(before, { now: nextNow });
  return { before, beat, after };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

function bindingOf(trialTaskId) {
  return {
    trialTaskId,
    projectDir: 'C:/work/p03-d',
    sourceContinuationId: 'cont-source-d',
    versionId: 'version-d1',
    previewId: 'preview-d1',
    draftId: 'draft-d1',
    reviewId: 'review-d1',
    textSha256: SHA_B,
  };
}

function openBound(trialTaskId, sceneId) {
  const opened = openStageScene({
    sceneId,
    sessionId: 'session-d',
    workspaceKey: 'C:/work/p03-d',
    kind: 'stage-trial-bind',
    registered: false,
    opening: false,
    projectId: 'project-d',
    branchId: 'main',
    predecessor: { chapterId: 'ch-8', revisionId: SHA_A, order: 8 },
    trialBinding: bindingOf(trialTaskId),
  }, inputOf(['U01']), NOW);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return opened.scene;
}

/** 真实 open → 记录拍 → 选用 act → 校验转送 → advance；P03 在下一拍实际收到动作片段 M66。 */
function stageNextWithAction() {
  const before = openOrdinary({ sceneId: 'scene-d-12', unresolved: ['U01', 'U02'] });
  const recorded = recordStageBeat(before, [
    { actor: 'P02', status: 'candidate', candidate: { candidateId: 'ignored', actor: 'P02', outcome: 'act', text: 'M66' } },
  ], NOW);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const candidate = recorded.beat.rows[0].candidate;
  const selected = selectStageCandidates(recorded.beat, [candidate.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const validated = validateDeliveries(before, selected.beat, [
    { fromCandidateId: candidate.candidateId, toHolder: 'P03', fragment: 'M66', basis: 'P03 在门边看见', channel: 'saw' },
  ]);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  const advanced = advanceStageScene(before, validated.perceptions, ['P03'], NEXT);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  return { before, beat: selected.beat, after: advanced.scene, candidate, validated };
}

/** 合成世界：一条已发生基准事件 + 一条仍是假设的动作事件；不涉及真实索引、文件或时钟。 */
function worldWithHypothesis() {
  const anchored = addWorldAnchor(emptyWorldSandbox(), {
    id: 'A-DIR', kind: 'direction', text: '这一卷写得慢一些。', basis: '合成作者方向',
  });
  assert.equal('ok' in anchored, false, JSON.stringify(anchored));
  const base = proposeWorldEvent(anchored, {
    id: 'W-BASE', node: 'node-d', title: '基准已发生', summary: '基准事件：P01 先到场地。', timing: '本拍之前',
    cause: '合成', effects: ['P01 已经在场'], scope: { places: ['编号场地'], holders: ['P01', 'P03'], window: '本拍之前' },
    perceptions: [{ holder: 'P01', channel: 'saw', fragment: 'P01 先到场地' }],
  }, NOW);
  assert.equal(base.ok, true, JSON.stringify(base));
  const action = proposeWorldEvent(base.sandbox, {
    id: 'W-ACT', node: 'node-d', title: '动作 M66 只是假设', summary: '假设 P02 做出动作 M66：门被推开。', timing: '本拍',
    cause: '合成', effects: ['M66'], scope: { places: ['编号场地'], holders: ['P02', 'P03'], window: '本拍' },
    perceptions: [{ holder: 'P03', channel: 'saw', fragment: 'M66', basis: 'P03 在门边看见' }],
  }, NEXT);
  assert.equal(action.ok, true, JSON.stringify(action));
  const establishedBase = establishWorldEvent(action.sandbox, 'W-BASE');
  assert.equal(establishedBase.ok, true, JSON.stringify(establishedBase));
  return establishedBase.sandbox;
}

/* ------------------------------------------------------------------ */
/* 正向：真实同场相邻两拍与未决计数                                     */
/* ------------------------------------------------------------------ */

test('D1 同场真实 open→advance：beat 属于 before，after 恰好 +1，未决重复逐条计数', () => {
  const before = openOrdinary({ unresolved: ['U01', 'U01', 'U02'] });
  const recorded = recordStageBeat(before, [
    { actor: 'P02', status: 'candidate', candidate: { candidateId: 'ignored', actor: 'P02', outcome: 'act', text: 'M66' } },
  ], NOW);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const candidate = recorded.beat.rows[0].candidate;
  const selected = selectStageCandidates(recorded.beat, [candidate.candidateId]);
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const validated = validateDeliveries(before, selected.beat, [
    { fromCandidateId: candidate.candidateId, toHolder: 'P03', fragment: 'M66', basis: 'P03 在门边看见', channel: 'saw' },
  ]);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  const advanced = advanceStageScene(before, validated.perceptions, ['P03'], NEXT);
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const after = advanced.scene;

  const beforeSnapshot = structuredClone(before);
  const beatSnapshot = structuredClone(selected.beat);
  const afterSnapshot = structuredClone(after);
  const frame = readActionFrame(before, selected.beat, after);
  assert.deepEqual(frame, { fromBeat: 1, toBeat: 2, unresolvedCount: 3 });
  assert.equal(frame.fromBeat, selected.beat.beat);
  assert.equal(frame.toBeat, after.beat);
  assert.deepEqual(Object.keys(frame).sort(), ['fromBeat', 'toBeat', 'unresolvedCount']);
  assert.deepEqual(readActionFrame(before, selected.beat, after), frame);
  assert.deepEqual(before, beforeSnapshot, 'before 不被改写');
  assert.deepEqual(selected.beat, beatSnapshot, 'beat 不被改写');
  assert.deepEqual(after, afterSnapshot, 'after 不被改写');

  // 真实换拍事实：同场同身份，下一拍 P03 的感知里确已含被转送的动作片段；未决项不因换拍去重或消失。
  assert.equal(after.sceneId, before.sceneId);
  assert.deepEqual(after.unresolved, ['U01', 'U01', 'U02']);
  assert.deepEqual(after.perceptions.map(item => [item.holder, item.channel, item.fragment, item.sourceId]), [
    ['P03', 'saw', 'M66', candidate.candidateId],
  ]);
});

test('D2 未决为空/重复与 after.unresolved 变化：只数 before 原数组，不推断解决', () => {
  const empty = validFrame({ unresolved: [] });
  assert.deepEqual(readActionFrame(empty.before, empty.beat, empty.after), { fromBeat: 1, toBeat: 2, unresolvedCount: 0 });

  // 普通续写场也接受显式 kind='continuation'；重复文本逐条计数，不按文本去重。
  const repeated = validFrame({
    sceneId: 'scene-d-2',
    unresolved: ['U01', 'U02', 'U01', 'U01'],
    identity: { kind: 'continuation' },
  });
  const expected = { fromBeat: 1, toBeat: 2, unresolvedCount: 4 };
  assert.deepEqual(readActionFrame(repeated.before, repeated.beat, repeated.after), expected);
  for (const nextUnresolved of [[], ['U02'], ['U01', 'U02', 'U01', 'U01', 'U09']]) {
    const afterChanged = { ...repeated.after, unresolved: nextUnresolved };
    assert.deepEqual(readActionFrame(repeated.before, repeated.beat, afterChanged), expected, 'after.unresolved 不参与计数或解决推断');
  }
  assert.deepEqual(repeated.before.unresolved, ['U01', 'U02', 'U01', 'U01'], 'before 未决原序与重复保持不变');
  assert.deepEqual(repeated.after.unresolved, ['U01', 'U02', 'U01', 'U01']);
});

/* ------------------------------------------------------------------ */
/* 身份边界：不同场/接点/支线/任务、绑定场、首章与冒称                   */
/* ------------------------------------------------------------------ */

test('D3 不同场/工作区/会话/项目/支线/续写任务/前章任一不同：undefined', () => {
  const { before, beat, after } = validFrame({ sceneId: 'scene-d-3' });
  assert.deepEqual(readActionFrame(before, beat, after), { fromBeat: 1, toBeat: 2, unresolvedCount: 1 });
  const mismatches = [
    ['场 sceneId', { sceneId: 'scene-d-other' }],
    ['工作区 workspaceKey', { workspaceKey: 'C:/work/p03-other' }],
    ['会话 sessionId', { sessionId: 'session-other' }],
    ['项目 projectId', { projectId: 'project-other' }],
    ['支线 branchId', { branchId: 'side' }],
    ['续写任务 continuationId', { continuationId: 'cont-other' }],
    ['前章 chapterId', { predecessor: { ...before.predecessor, chapterId: 'ch-9' } }],
    ['前章 revisionId', { predecessor: { ...before.predecessor, revisionId: SHA_B } }],
    ['前章 order', { predecessor: { ...before.predecessor, order: 9 } }],
  ];
  for (const [label, patch] of mismatches) {
    assert.equal(readActionFrame(before, beat, { ...after, ...patch }), undefined, `after ${label} 不同`);
    assert.equal(readActionFrame({ ...before, ...patch }, beat, after), undefined, `before ${label} 不同`);
  }
  // 另一场的真实开场与推进也不能借来当下一拍。
  const other = openOrdinary({
    sceneId: 'scene-d-other',
    identity: {
      projectId: 'project-other',
      branchId: 'side',
      continuationId: 'cont-other',
      predecessor: { chapterId: 'ch-9', revisionId: SHA_B, order: 9 },
    },
  });
  assert.equal(readActionFrame(before, beat, advance(other)), undefined);
});

test('D7 绑定场与 trialBinding/trialTaskId 冒称普通场：一律不通过，不同 trialTaskId 不互认', () => {
  const boundBefore = openBound(TRIAL_A, 'scene-d-bound-a');
  const boundBeat = beatFor(boundBefore);
  const boundAfter = { ...boundBefore, beat: 2, epoch: 2 };
  assert.equal(boundBefore.kind, 'stage-trial-bind');
  assert.equal(boundBefore.registered, false);
  assert.equal(boundBefore.opening, false);
  assert.notEqual(boundBefore.trialBinding, undefined);
  assert.equal(readActionFrame(boundBefore, boundBeat, boundAfter), undefined, '真实绑定场不是普通续写场');

  const boundOther = openBound(TRIAL_B, 'scene-d-bound-a');
  assert.notEqual(sceneBindingKey(boundBefore), sceneBindingKey(boundOther), '不同 trialTaskId 的绑定键互相隔离');
  assert.equal(readActionFrame(boundBefore, boundBeat, { ...boundOther, beat: 2, epoch: 2 }), undefined, '不同 trialTaskId 的绑定场不互认');
  assert.equal(readActionFrame(boundOther, boundBeat, boundAfter), undefined, '反向也不互认');

  const { before, beat, after } = validFrame({ sceneId: 'scene-d-7' });
  assert.deepEqual(readActionFrame(before, beat, after), { fromBeat: 1, toBeat: 2, unresolvedCount: 1 });

  // 绑定场去掉 kind 与绑定材料、补上 registered/opening 后仍缺续写任务号；不能借项目/前章混入普通续写。
  const launderedBefore = { ...boundBefore, kind: 'continuation', registered: true, trialBinding: undefined };
  assert.equal(readActionFrame(launderedBefore, boundBeat, { ...launderedBefore, beat: 2, epoch: 2 }), undefined, '绑定场去掉绑定材料仍缺 continuationId');

  // 普通场夹带完整 trialBinding（即使 kind=continuation 且已登记）不是普通续写场。
  const ordinaryWithBinding = { ...before, kind: 'continuation', registered: true, trialBinding: bindingOf(TRIAL_A) };
  assert.equal(readActionFrame(ordinaryWithBinding, beat, after), undefined, 'before 夹带完整 trialBinding');
  assert.equal(readActionFrame(before, beat, { ...ordinaryWithBinding, beat: 2, epoch: 2 }), undefined, 'after 夹带完整 trialBinding');

  // 绑定场 sceneView 形状：顶层带 trialTaskId，trialBinding 不含 projectDir。
  const { projectDir: _projectDir, ...bindingView } = bindingOf(TRIAL_A);
  const viewBefore = {
    ...boundBefore,
    sceneId: 'scene-d-view',
    kind: 'continuation',
    registered: true,
    opening: false,
    continuationId: 'cont-d',
    trialBinding: bindingView,
    trialTaskId: TRIAL_A,
  };
  const viewAfter = { ...viewBefore, beat: 2, epoch: 2 };
  const viewBeat = { ...boundBeat, sceneId: 'scene-d-view' };
  assert.equal(readActionFrame(viewBefore, viewBeat, viewAfter), undefined, '带 trialTaskId 的 sceneView 冒称普通场');
  assert.equal(readActionFrame(viewBefore, viewBeat, { ...viewAfter, trialTaskId: TRIAL_B }), undefined, '不同 trialTaskId 也不互认');

  // 只带 trialTaskId，或夹带空/假绑定标记，同样不是普通续写场。
  assert.equal(readActionFrame({ ...before, trialTaskId: TRIAL_A }, beat, after), undefined, 'before 带 trialTaskId');
  assert.equal(readActionFrame(before, beat, { ...after, trialTaskId: TRIAL_B }), undefined, 'after 带不同 trialTaskId');
  for (const patch of [{ trialTaskId: '' }, { trialTaskId: null }, { trialBinding: {} }, { trialBinding: null }]) {
    assert.equal(readActionFrame({ ...before, ...patch }, beat, after), undefined, `before 夹带 ${JSON.stringify(patch)}`);
    assert.equal(readActionFrame(before, beat, { ...after, ...patch }), undefined, `after 夹带 ${JSON.stringify(patch)}`);
  }
});

test('D8 未登记首章与冒称已登记：opening 场不得当普通续写场', () => {
  const openingBefore = openOpening();
  const openingBeat = beatFor(openingBefore);
  const openingAfter = advance(openingBefore);
  assert.equal(openingBefore.registered, false);
  assert.equal(openingBefore.opening, true);
  assert.equal(readActionFrame(openingBefore, openingBeat, openingAfter), undefined, '真实未登记首章');

  const claimedFields = {
    projectId: 'project-d',
    branchId: 'main',
    continuationId: 'cont-d',
    predecessor: { chapterId: 'ch-8', revisionId: SHA_A, order: 8 },
  };
  const claimedBefore = { ...openingBefore, ...claimedFields };
  const claimedAfter = { ...openingAfter, ...claimedFields };
  assert.equal(readActionFrame(claimedBefore, openingBeat, claimedAfter), undefined, '首章补上项目/支线/任务/前章仍不算已登记续写');
  assert.equal(
    readActionFrame({ ...claimedBefore, registered: true, opening: true }, openingBeat, { ...claimedAfter, registered: true, opening: true }),
    undefined,
    'registered=true 但 opening=true',
  );
  assert.equal(
    readActionFrame(
      { ...claimedBefore, registered: true, opening: false, kind: 'opening' },
      openingBeat,
      { ...claimedAfter, registered: true, opening: false, kind: 'opening' },
    ),
    undefined,
    'kind=opening 明确首章',
  );
  assert.equal(readActionFrame({ ...claimedBefore, kind: 'opening' }, openingBeat, { ...claimedAfter, kind: 'opening' }), undefined, 'opening=true 且 kind=opening');

  // 只把 registered 改成 true、opening 改成 false，却缺已登记四件：不能因此变成普通续写。
  const bareBefore = { ...openingBefore, registered: true, opening: false, kind: 'continuation' };
  const bareAfter = { ...openingAfter, registered: true, opening: false, kind: 'continuation' };
  assert.equal(readActionFrame(bareBefore, openingBeat, bareAfter), undefined, '缺项目/支线/任务/前章');
  for (const [field, patch] of [
    ['projectId', { projectId: 'project-d' }],
    ['branchId', { branchId: 'main' }],
    ['continuationId', { continuationId: 'cont-d' }],
    ['predecessor', { predecessor: { chapterId: 'ch-8', revisionId: SHA_A, order: 8 } }],
  ]) {
    assert.equal(readActionFrame({ ...bareBefore, ...patch }, openingBeat, { ...bareAfter, ...patch }), undefined, `只补 ${field} 仍不完整`);
  }
});

/* ------------------------------------------------------------------ */
/* 拍次、纪元、撤回与时间                                              */
/* ------------------------------------------------------------------ */

test('D4 跳拍/逆序/借号/旧代次/溢出：after 的 beat 与 epoch 必须恰好各 +1', () => {
  const first = openOrdinary({ sceneId: 'scene-d-4' });
  const beat1 = beatFor(first);
  const second = advance(first, { now: NEXT });
  const beat2 = beatFor(second, { createdAt: NEXT });
  const third = advance(second, { now: LATER });
  assert.deepEqual(readActionFrame(first, beat1, second), { fromBeat: 1, toBeat: 2, unresolvedCount: 1 });
  assert.deepEqual(readActionFrame(second, beat2, third), { fromBeat: 2, toBeat: 3, unresolvedCount: 1 });
  assert.equal(readActionFrame(second, beat2, first), undefined, '把更早的场当下一拍（逆序）');

  const badAfters = [
    ['跳拍 +2', { beat: 3, epoch: 2 }],
    ['同拍不前进', { beat: 1, epoch: 1 }],
    ['逆序（沿用更早拍号）', { beat: 0, epoch: 2 }],
    ['旧代次（epoch 未涨）', { beat: 2, epoch: 1 }],
    ['epoch 多涨', { beat: 2, epoch: 3 }],
    ['纪元涨而拍号未涨', { beat: 1, epoch: 2 }],
    ['beat 浮点', { beat: 2.5, epoch: 2 }],
    ['epoch 浮点', { beat: 2, epoch: 2.5 }],
    ['beat 字符串', { beat: '2', epoch: 2 }],
    ['epoch 字符串', { beat: 2, epoch: '2' }],
    ['beat NaN', { beat: Number.NaN, epoch: 2 }],
    ['epoch Infinity', { beat: 2, epoch: Number.POSITIVE_INFINITY }],
    ['beat 负数', { beat: -2, epoch: 2 }],
    ['epoch 为零', { beat: 2, epoch: 0 }],
    ['beat 取安全整数上界', { beat: Number.MAX_SAFE_INTEGER, epoch: 2 }],
    ['epoch 取安全整数上界', { beat: 2, epoch: Number.MAX_SAFE_INTEGER }],
    ['beat 为不安全整数', { beat: Number.MAX_SAFE_INTEGER + 1, epoch: 2 }],
  ];
  for (const [label, patch] of badAfters) {
    assert.equal(readActionFrame(first, beat1, { ...second, ...patch }), undefined, label);
  }

  // 溢出：before 已在安全整数上界，+1 不再是可安全表示的整数，不能通过。
  const maxBeatBefore = { ...first, beat: Number.MAX_SAFE_INTEGER, epoch: 1 };
  const maxBeat = { ...beat1, beat: Number.MAX_SAFE_INTEGER };
  assert.equal(
    readActionFrame(maxBeatBefore, maxBeat, { ...second, beat: Number.MAX_SAFE_INTEGER + 1, epoch: 2 }),
    undefined,
    '拍号溢出',
  );
  assert.equal(
    readActionFrame(maxBeatBefore, maxBeat, { ...second, beat: Number.MAX_SAFE_INTEGER, epoch: 2 }),
    undefined,
    '拍号已在上界，只涨纪元也不成',
  );
  const maxEpochBefore = { ...first, beat: 1, epoch: Number.MAX_SAFE_INTEGER };
  const maxEpoch = { ...beat1, epoch: Number.MAX_SAFE_INTEGER };
  assert.equal(
    readActionFrame(maxEpochBefore, maxEpoch, { ...second, beat: 2, epoch: Number.MAX_SAFE_INTEGER + 1 }),
    undefined,
    '纪元溢出',
  );
});

test('D5 撤回：before/beat/after 任一撤回或真实撤场产物都不算相邻推进', () => {
  const { before, beat, after } = validFrame({ sceneId: 'scene-d-5', unresolved: ['U01', 'U02'] });
  assert.deepEqual(readActionFrame(before, beat, after), { fromBeat: 1, toBeat: 2, unresolvedCount: 2 });
  assert.equal(readActionFrame({ ...before, withdrawn: true }, beat, after), undefined, 'before 已撤换');
  assert.equal(readActionFrame(before, { ...beat, withdrawn: true }, after), undefined, 'beat 已撤换');
  assert.equal(readActionFrame(before, beat, { ...after, withdrawn: true }), undefined, 'after 已撤换');

  const withdrawnBefore = withdrawStageScene(before);
  assert.equal(withdrawnBefore.withdrawn, true);
  assert.equal(withdrawnBefore.beat, before.beat, '撤场不推进拍次');
  assert.equal(withdrawnBefore.epoch, before.epoch + 1);
  assert.equal(readActionFrame(before, beat, withdrawnBefore), undefined, '撤场后的场不能当下一拍');
  assert.equal(readActionFrame(withdrawnBefore, beat, after), undefined, '撤场后的场不能当上一拍');
  assert.equal(readActionFrame(before, beat, withdrawStageScene(after)), undefined, '下一拍再撤场也不能通过');
  assert.equal(
    readActionFrame(before, beat, { ...withdrawnBefore, withdrawn: false }),
    undefined,
    '撤场只涨 epoch、拍次未动，即使去掉撤换标记也不是推进',
  );
});

test('D9 同一时刻与倒序 createdAt：不按时间或回包顺序判断故事先后', () => {
  const { before, beat, after } = validFrame({ sceneId: 'scene-d-9' });
  const expected = { fromBeat: 1, toBeat: 2, unresolvedCount: 1 };
  const stamp = '2026-02-02T02:02:02.000Z';
  assert.deepEqual(
    readActionFrame({ ...before, createdAt: stamp }, { ...beat, createdAt: stamp }, { ...after, createdAt: stamp }),
    expected,
    '同一时刻',
  );
  assert.deepEqual(
    readActionFrame(
      { ...before, createdAt: '2026-03-03T03:03:03.000Z' },
      { ...beat, createdAt: '2025-12-31T23:59:59.000Z' },
      { ...after, createdAt: '2026-01-01T00:00:00.000Z' },
    ),
    expected,
    '上一拍时间晚于下一拍、回包时间更早的倒序',
  );
  for (const value of ['2026-01-01T00:00:00.000Z', '2030-12-31T23:59:59.000Z']) {
    assert.deepEqual(
      readActionFrame({ ...before, createdAt: value }, { ...beat, createdAt: value }, { ...after, createdAt: value }),
      expected,
    );
  }
});

/* ------------------------------------------------------------------ */
/* 缺失、类型异常、越界与只读输入                                       */
/* ------------------------------------------------------------------ */

test('D6 after 缺失字段与两侧同缺的 header：不串身份、不通过', () => {
  const { before, beat, after } = validFrame({ sceneId: 'scene-d-6' });
  const missingAfter = [
    ['sceneId', { sceneId: undefined }],
    ['workspaceKey', { workspaceKey: undefined }],
    ['sessionId', { sessionId: undefined }],
    ['projectId', { projectId: undefined }],
    ['branchId', { branchId: undefined }],
    ['continuationId', { continuationId: undefined }],
    ['predecessor', { predecessor: undefined }],
    ['predecessor.chapterId', { predecessor: { ...after.predecessor, chapterId: undefined } }],
    ['predecessor.revisionId', { predecessor: { ...after.predecessor, revisionId: undefined } }],
    ['predecessor.order', { predecessor: { ...after.predecessor, order: undefined } }],
    ['registered', { registered: undefined }],
    ['opening', { opening: undefined }],
    ['withdrawn', { withdrawn: undefined }],
    ['beat', { beat: undefined }],
    ['epoch', { epoch: undefined }],
  ];
  for (const [label, patch] of missingAfter) {
    assert.equal(readActionFrame(before, beat, { ...after, ...patch }), undefined, `after 缺 ${label}`);
  }
  for (const key of ['sceneId', 'workspaceKey', 'sessionId', 'projectId', 'branchId', 'continuationId', 'predecessor', 'registered', 'opening', 'withdrawn', 'beat', 'epoch']) {
    const removed = { ...after };
    delete removed[key];
    assert.equal(readActionFrame(before, beat, removed), undefined, `after 删除 ${key}`);
  }

  // header 同缺不得因两边都是 undefined/空串而互相匹配。
  for (const key of ['sceneId', 'workspaceKey', 'sessionId', 'projectId', 'branchId', 'continuationId']) {
    const noBefore = { ...before };
    const noAfter = { ...after };
    delete noBefore[key];
    delete noAfter[key];
    assert.equal(readActionFrame(noBefore, beat, noAfter), undefined, `两侧同缺 ${key} 不串身份`);
    assert.equal(readActionFrame({ ...before, [key]: '' }, beat, { ...after, [key]: '' }), undefined, `两侧同为空串 ${key} 不串身份`);
  }
  const noPredBefore = { ...before };
  const noPredAfter = { ...after };
  delete noPredBefore.predecessor;
  delete noPredAfter.predecessor;
  assert.equal(readActionFrame(noPredBefore, beat, noPredAfter), undefined, '两侧同缺 predecessor');
  for (const field of ['chapterId', 'revisionId']) {
    assert.equal(
      readActionFrame(
        { ...before, predecessor: { ...before.predecessor, [field]: '' } },
        beat,
        { ...after, predecessor: { ...after.predecessor, [field]: '' } },
      ),
      undefined,
      `两侧 predecessor.${field} 同为空`,
    );
  }
  assert.equal(
    readActionFrame(
      { ...before, predecessor: { ...before.predecessor, order: 0 } },
      beat,
      { ...after, predecessor: { ...after.predecessor, order: 0 } },
    ),
    undefined,
    '两侧 predecessor.order 同为 0',
  );

  // beat 缺身份/拍次字段也不通过（不靠 undefined===undefined）。
  for (const key of ['sceneId', 'beat', 'epoch', 'withdrawn']) {
    const removed = { ...beat };
    delete removed[key];
    assert.equal(readActionFrame(before, removed, after), undefined, `beat 缺 ${key}`);
  }

  // 身份字段存在但类型不对。
  assert.equal(readActionFrame({ ...before, registered: 'true' }, beat, { ...after, registered: 'true' }), undefined, 'registered 非布尔');
  assert.equal(readActionFrame({ ...before, opening: 'false' }, beat, { ...after, opening: 'false' }), undefined, 'opening 非布尔');
  assert.equal(readActionFrame({ ...before, withdrawn: 'false' }, beat, { ...after, withdrawn: 'false' }), undefined, 'withdrawn 非布尔');
});

test('D10 输入缺失、类型异常、越界与 unresolved 非法：一律 undefined 且不抛异常', () => {
  const { before, beat, after } = validFrame({ sceneId: 'scene-d-10' });
  const expected = { fromBeat: 1, toBeat: 2, unresolvedCount: 1 };

  // 整体不是普通对象。
  const nonObjects = [undefined, null, 0, 1, 'x', true, [], [before], () => before];
  for (const value of nonObjects) {
    assert.doesNotThrow(() => readActionFrame(value, beat, after));
    assert.equal(readActionFrame(value, beat, after), undefined, `before=${String(value)}`);
    assert.equal(readActionFrame(before, value, after), undefined, `beat=${String(value)}`);
    assert.equal(readActionFrame(before, beat, value), undefined, `after=${String(value)}`);
  }

  const beforeBad = [
    ['sceneId 缺失', { sceneId: undefined }],
    ['sceneId 非字符串', { sceneId: 1 }],
    ['workspaceKey 缺失', { workspaceKey: undefined }],
    ['workspaceKey 空白', { workspaceKey: '  ' }],
    ['sessionId 缺失', { sessionId: undefined }],
    ['projectId 缺失', { projectId: undefined }],
    ['branchId 缺失', { branchId: undefined }],
    ['continuationId 缺失', { continuationId: undefined }],
    ['predecessor 非对象', { predecessor: 'ch-8' }],
    ['predecessor 为数组', { predecessor: [] }],
    ['predecessor.order 为 0', { predecessor: { ...before.predecessor, order: 0 } }],
    ['predecessor.order 为负', { predecessor: { ...before.predecessor, order: -1 } }],
    ['predecessor.order 为浮点', { predecessor: { ...before.predecessor, order: 8.5 } }],
    ['predecessor.order 为字符串', { predecessor: { ...before.predecessor, order: '8' } }],
    ['predecessor.order 超安全整数', { predecessor: { ...before.predecessor, order: Number.MAX_SAFE_INTEGER + 1 } }],
    ['beat 为 0', { beat: 0 }],
    ['beat 为负', { beat: -1 }],
    ['beat 为浮点', { beat: 1.5 }],
    ['beat 为字符串', { beat: '1' }],
    ['beat 为 NaN', { beat: Number.NaN }],
    ['epoch 为 0', { epoch: 0 }],
    ['epoch 缺失', { epoch: undefined }],
    ['registered 缺失', { registered: undefined }],
    ['registered 为 1', { registered: 1 }],
    ['opening 缺失', { opening: undefined }],
    ['withdrawn 缺失', { withdrawn: undefined }],
    ['unresolved 缺失', { unresolved: undefined }],
    ['unresolved 非数组', { unresolved: 'U01' }],
    ['unresolved 为对象', { unresolved: {} }],
    ['unresolved 含数字', { unresolved: ['U01', 2] }],
    ['unresolved 含 undefined', { unresolved: ['U01', undefined] }],
    ['unresolved 含 null', { unresolved: ['U01', null] }],
  ];
  for (const [label, patch] of beforeBad) {
    assert.doesNotThrow(() => readActionFrame({ ...before, ...patch }, beat, after));
    assert.equal(readActionFrame({ ...before, ...patch }, beat, after), undefined, `before ${label}`);
  }

  const beatBad = [
    ['sceneId 缺失', { sceneId: undefined }],
    ['sceneId 不同', { sceneId: 'scene-d-other' }],
    ['beat 缺失', { beat: undefined }],
    ['beat 不同', { beat: 2 }],
    ['beat 类型错误', { beat: '1' }],
    ['epoch 缺失', { epoch: undefined }],
    ['epoch 不同', { epoch: 2 }],
    ['epoch 类型错误', { epoch: '1' }],
    ['withdrawn 缺失', { withdrawn: undefined }],
    ['withdrawn 为 true', { withdrawn: true }],
    ['withdrawn 类型错误', { withdrawn: 'false' }],
  ];
  for (const [label, patch] of beatBad) {
    assert.equal(readActionFrame(before, { ...beat, ...patch }, after), undefined, `beat ${label}`);
  }

  const afterBad = [
    ['sceneId 非字符串', { sceneId: 1 }],
    ['registered 非布尔', { registered: 'true' }],
    ['opening 非布尔', { opening: 0 }],
    ['withdrawn 非布尔', { withdrawn: 0 }],
    ['beat 非数字', { beat: '2' }],
    ['epoch 非数字', { epoch: '2' }],
    ['predecessor 非对象', { predecessor: null }],
    ['predecessor.order 为 0', { predecessor: { ...after.predecessor, order: 0 } }],
  ];
  for (const [label, patch] of afterBad) {
    assert.equal(readActionFrame(before, beat, { ...after, ...patch }), undefined, `after ${label}`);
  }

  // 合法基线仍成功，确认不是全盘拒绝。
  assert.deepEqual(readActionFrame(before, beat, after), expected);
});

test('D11 只读输入与确定性：冻结 before/beat/after 不被改写，重复调用结果一致', () => {
  const before = openOrdinary({ sceneId: 'scene-d-11', unresolved: ['U01', 'U01', 'U02'] });
  const beat = beatFor(before);
  const after = advance(before);
  const snapshots = {
    before: structuredClone(before),
    beat: structuredClone(beat),
    after: structuredClone(after),
  };
  deepFreeze(before);
  deepFreeze(beat);
  deepFreeze(after);

  const first = readActionFrame(before, beat, after);
  const second = readActionFrame(before, beat, after);
  assert.deepEqual(first, { fromBeat: 1, toBeat: 2, unresolvedCount: 3 });
  assert.deepEqual(second, first);
  assert.notEqual(first, second, '每次返回独立对象，不共享可变状态');
  first.unresolvedCount = 99;
  assert.deepEqual(readActionFrame(before, beat, after), { fromBeat: 1, toBeat: 2, unresolvedCount: 3 }, '修改返回值不影响后续读取');
  assert.deepEqual(before, snapshots.before);
  assert.deepEqual(beat, snapshots.beat);
  assert.deepEqual(after, snapshots.after);

  // 失败路径同样只读、不抛。
  const badAfter = deepFreeze({ ...after, beat: 3 });
  assert.doesNotThrow(() => readActionFrame(before, beat, badAfter));
  assert.equal(readActionFrame(before, beat, badAfter), undefined);
  assert.deepEqual(before, snapshots.before);
  assert.deepEqual(beat, snapshots.beat);
  assert.deepEqual(after, snapshots.after);
});

/* ------------------------------------------------------------------ */
/* 世界沙盘：换拍不 establish/withdraw；收件不等于动作完成               */
/* ------------------------------------------------------------------ */

test('D12 世界沙盘：换拍与读帧不 establish/withdraw；试演收件不等于动作完成', () => {
  const sandbox = worldWithHypothesis();
  const sandboxSnapshot = structuredClone(sandbox);
  assert.deepEqual(sandbox.events.map(event => [event.id, event.status]), [['W-BASE', 'established'], ['W-ACT', 'hypothesis']]);
  assert.deepEqual(perceptionsFor(sandbox, 'P03'), [], '假设尚未建立，P03 从世界拿不到 M66');

  const { before, beat, after, candidate } = stageNextWithAction();
  const beforeSnapshot = structuredClone(before);
  const beatSnapshot = structuredClone(beat);
  const afterSnapshot = structuredClone(after);

  const frame = readActionFrame(before, beat, after);
  assert.deepEqual(frame, { fromBeat: 1, toBeat: 2, unresolvedCount: 2 });
  assert.equal(after.perceptions.some(item => item.holder === 'P03' && item.channel === 'saw' && item.fragment === 'M66'), true);
  assert.deepEqual(after.perceptions.map(item => [item.holder, item.channel, item.fragment, item.sourceId]), [
    ['P03', 'saw', 'M66', candidate.candidateId],
  ]);

  // 换拍（真实 open→advance）与 readActionFrame 都没有动世界沙盘：假设未 establish，已发生未 withdraw。
  assert.deepEqual(sandbox, sandboxSnapshot, '世界沙盘逐项不变');
  assert.equal(sandbox.events.length, 2, '换拍没有新增世界事件');
  assert.equal(sandbox.anchors.length, sandboxSnapshot.anchors.length, '锚点不变');
  assert.deepEqual(sandbox.events.map(event => [event.id, event.status]), [['W-BASE', 'established'], ['W-ACT', 'hypothesis']]);
  assert.deepEqual(perceptionsFor(sandbox, 'P03'), [], 'P03 在试演里收到 M66，不等于世界事件已发生');
  assert.deepEqual(perceptionsFor(sandbox, 'P01').map(item => item.eventId), ['W-BASE']);
  assert.equal(sandbox.events.find(event => event.id === 'W-ACT').createdAt, NEXT, '事件时间字段未被改写');

  // 真实世界索引/沙盘/时间字段：读帧与换拍不修改场景或拍记录的时间字段，也不改沙盘。
  assert.deepEqual(before, beforeSnapshot, 'before 时间与全部字段不变');
  assert.deepEqual(beat, beatSnapshot, 'beat 时间与全部字段不变');
  assert.deepEqual(after, afterSnapshot, 'after 时间与全部字段不变');
  assert.equal(before.createdAt, NOW);
  assert.equal(beat.createdAt, NOW);
  assert.equal(after.createdAt, NEXT);
  assert.deepEqual(Object.keys(frame).sort(), ['fromBeat', 'toBeat', 'unresolvedCount']);
  assert.equal(JSON.stringify(frame).includes('M66'), false, '帧结果不夹带动作或收件内容');
  assert.equal(JSON.stringify(frame).includes('W-ACT'), false, '帧结果不夹带世界事件');
});

test('D13 显式世界操作与读帧分离：establish/withdraw 只由调用方发起，readActionFrame 不看世界状态', () => {
  const sandbox = worldWithHypothesis();
  const snapshot = structuredClone(sandbox);
  const { before, beat, after } = stageNextWithAction();
  const frame = readActionFrame(before, beat, after);
  assert.deepEqual(frame, { fromBeat: 1, toBeat: 2, unresolvedCount: 2 });

  // 收件已在试演里发生，但动作对应的世界事件仍是假设；读帧结果不含世界信息。
  assert.equal(after.perceptions.some(item => item.holder === 'P03' && item.channel === 'saw' && item.fragment === 'M66'), true);
  assert.equal(sandbox.events.find(event => event.id === 'W-ACT').status, 'hypothesis');
  assert.deepEqual(perceptionsFor(sandbox, 'P03'), []);
  assert.deepEqual(sandbox, snapshot);

  // 只有显式 establishWorldEvent 才把假设变成已发生；读帧结果不变，原沙盘对象也不被改写。
  const establishedAct = establishWorldEvent(sandbox, 'W-ACT');
  assert.equal(establishedAct.ok, true, JSON.stringify(establishedAct));
  assert.equal(establishedAct.sandbox.events.find(event => event.id === 'W-ACT').status, 'established');
  assert.deepEqual(perceptionsFor(establishedAct.sandbox, 'P03').map(item => [item.eventId, item.channel, item.fragment]), [
    ['W-ACT', 'saw', 'M66'],
  ]);
  assert.deepEqual(readActionFrame(before, beat, after), frame, '显式建立世界事件不改变两拍身份帧');
  assert.deepEqual(sandbox, snapshot, '显式建立不改写原沙盘对象');
  assert.equal(sandbox.events.find(event => event.id === 'W-ACT').status, 'hypothesis');

  // 显式撤回同样只由调用方发起；撤回后事件不再投递，读帧结果仍不受影响。
  const withdrawnAct = withdrawWorldEvent(establishedAct.sandbox, 'W-ACT');
  assert.equal('ok' in withdrawnAct, false, JSON.stringify(withdrawnAct));
  assert.equal(withdrawnAct.events.find(event => event.id === 'W-ACT').status, 'withdrawn');
  assert.deepEqual(perceptionsFor(withdrawnAct, 'P03'), []);
  assert.deepEqual(readActionFrame(before, beat, after), frame, '显式撤回世界事件不改变两拍身份帧');
  assert.deepEqual(sandbox, snapshot);

  // 帧结果不含动作/世界/收件内容，只有两拍拍次与 before 的未决条数。
  assert.deepEqual(Object.keys(frame).sort(), ['fromBeat', 'toBeat', 'unresolvedCount']);
  assert.equal(JSON.stringify(frame).includes('M66'), false);
  assert.equal(JSON.stringify(frame).includes('W-ACT'), false);
  assert.equal(JSON.stringify(frame).includes('W-BASE'), false);
});
