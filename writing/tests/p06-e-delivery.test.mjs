/**
 * 并行 06 E 线 · E1 目标组：绑定首拍按人投递 priorActions 的独立黑盒验收。
 *
 * 在 046b 上，每个用例都必须在完成“好来源 → 成功绑定 → 冷读正项 → 实际派发”的
 * 全部断言后，只因缺少 packet.priorActions 而在固定标记 P06_MISSING_PRIOR_ACTIONS
 * 上失败；在 047 上全部转绿。不 import 任何新模块或 A 的测试，不读任务书生成期望，
 * 不跳过、不空断言、不靠版本开关；正例不改工作记录伪造材料。
 *
 * 每个样本都建全新临时编号项目与合成角色；至少一条走生产插件 apply 实际注册。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROOM, SILENT, act, actionChoiceOf, actorPacket, assertActionRead, assertNoLeaks,
  assertOldMessageUnchanged, assertSpeechRead, beginContinuation, bindPreview,
  candidateOf, coldActions, coldSpeech, commonLeakMarkers, createEHost,
  createEPluginHost, createProject, dispatchBoundScene, dispatchRegisteredScene,
  expectedOldPacket, freezeDraft, mixed, nextBeat, openBoundScene,
  openRegisteredScene, packetOf, passReview, previewCard, priorSceneFromSpeech,
  readWork, roomScene, sawRefAt, selectCandidates, speak, workPathOf,
} from './support/p06-e-host.mjs';

const MARK = 'P06_MISSING_PRIOR_ACTIONS';
const quiet = note => ({ outcome: 'silent', text: '', privateNote: `P06-私念-${note}` });

/** 由 046b 旧字段独立构建每个演员的旧请求基线（不含 priorActions）。 */
function oldBaselines(actors, priorScenes, perceived = {}) {
  const map = {};
  for (const actor of actors) {
    map[actor] = expectedOldPacket({
      actor,
      present: actors.filter(name => name !== actor),
      priorScene: priorScenes[actor],
      perceived: perceived[actor] ?? [],
    });
  }
  return map;
}

/** 对照“好来源”绑定：选中卡、审、稿、源任务与原文都必须一一对应。 */
function assertGoodSource(binding, { continuationId, draft, review, preview, draftText }) {
  assert.equal(binding.ok, true, JSON.stringify(binding));
  assert.equal(binding.action, 'bind-trial-preview-source');
  assert.equal(binding.newTrialTaskCreated, true, '应为本次新建的绑定任务');
  assert.equal(binding.replayed, false);
  assert.match(binding.trialTaskId, /^trialbind-[0-9a-f]{24}$/u);
  assert.equal(binding.source.sourceContinuationId, continuationId);
  assert.equal(binding.source.draftId, draft.draftId);
  assert.equal(binding.source.reviewId, review.reviewId);
  assert.equal(binding.source.previewId, preview.previewId);
  assert.equal(binding.card.previewId, preview.previewId);
  assert.equal(binding.text, draftText);
}

/** 公共泄露标记：旧号、摘要、路径、后台 actor、私念、引用等一律不得进演员消息。 */
function assertNoCommonLeaks(request, packet, {
  root, binding, draft, review, preview, continuationId,
  actionRefs = [], sawRefs = [], candidateIds = [], extra = [], label,
}) {
  const markers = commonLeakMarkers(root, binding, {
    reviewId: review.reviewId,
    previewId: preview.previewId,
    draftId: draft.draftId,
    continuationId,
    versionId: binding.source.versionId,
    actionRefs,
    sawRefs,
    candidateIds,
    extra: ['P06-私念', ...extra],
  });
  assertNoLeaks(request, packet, markers, label);
}

/* ------------------------------------------------------------------ */
/* E1-01 · 本人：只有本人动作进入本人材料                               */
/* ------------------------------------------------------------------ */
test('E1-01 本人：主笔保留本人动作，只有做者本人收到 priorActions.did，旧说听与当前 perceived 不变', async t => {
  const A = 'P11甲';
  const B = 'P11乙';
  const C = 'P11丙';
  const title = '并行06-E1-01-本人';
  const root = (await createProject(t, { title })).root;
  const fullAction = 'P11甲伸手取包';
  const oldSpeech = 'P11甲发言';
  const quote = '窗台有灰';
  const draftText = `P11草稿：${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction, 'P06-私念-P11A-old'), quiet('P11A-bound')],
      [B]: [SILENT, quiet('P11B-bound')],
      [C]: [quiet('P11C-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
  ], [B]);
  const choice = actionChoiceOf(next, 0);
  assert.equal(choice.saw.length, 0, '本场没有保留旁观者所见');

  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });

  // 已存记录：只有本人 did；旧说听与在途原文照旧保存。
  const work = await readWork(workPathOf(root, continuationId));
  const storedReview = work.reviews.find(item => item.reviewId === review.reviewId);
  assert.deepEqual(storedReview.trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [] }],
  });
  assert.deepEqual(storedReview.trialInflight, { quote, offset: draftText.indexOf(quote) });

  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-01-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  // 冷读正项：本人 did，他人空；旧说听按人投影。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E1-01-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [] }, 'E1-01-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [] }, 'E1-01-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E1-01-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E1-01-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E1-01-C');

  // 实际派发：新会话打开绑定首拍，三人都被唤醒并各收到一次实际请求。
  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-01-open', callId: 'e1-01-open-call',
    scene: {
      location: ROOM,
      participants: [{ holder: A, feedback: 'now' }, { holder: B, feedback: 'now' }, { holder: C, feedback: 'now' }],
      perceptions: [
        { holder: B, channel: 'heard', fragment: 'P11甲本场新话', basis: 'B 本场听见 A', recognizedFrom: A },
      ],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.wake, [A, B, C]);
  assert.deepEqual(opened.trialInflight, { quote, offset: draftText.indexOf(quote) });
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-01-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  assert.deepEqual(dispatchedBound.rows.map(row => row.actor), [A, B, C]);
  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C], '实际派发必须三人都发到');
  for (const request of boundCalls) actorPacket(request, `E1-01-${request.actor}`);

  // 先把可独立核对的“来源、绑定、冷读、派发”全部断言完，再核对新增字段。
  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, { did: [{ text: fullAction }], saw: [] }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.deepEqual(packetB.priorActions, undefined, MARK);
  const packetC = packetOf(boundCalls[2]);
  assert.deepEqual(packetC.priorActions, undefined, MARK);

  // 删除新增字段后，旧消息与同伴材料都逐字不变；旧说听/感知仍在正确的人身上。
  const expectedPrior = { [A]: priorSceneFromSpeech(speechA), [B]: priorSceneFromSpeech(speechB), [C]: priorSceneFromSpeech(speechC) };
  const expectedPerceived = {
    [A]: [],
    [B]: [{ channel: 'heard', fragment: 'P11甲本场新话', recognizedFrom: A }],
    [C]: [],
  };
  const baselines = oldBaselines([A, B, C], expectedPrior, expectedPerceived);
  for (const request of boundCalls) {
    const label = `E1-01-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    assert.deepEqual(packet.perceived, expectedPerceived[request.actor], `${label}: 当前 perceived 不得被替换`);
    // 只对“不应收到”的内容设禁：A 本人应收到自己的动作与旧话；B 应收到旧话但不得收到他人动作；C 都没有。
    const extra = request.actor === A
      ? [quote]
      : request.actor === B
        ? [quote, fullAction]
        : [quote, fullAction, oldSpeech];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice.actionRef], candidateIds: [candA.candidateId],
      extra,
      label,
    });
  }
  assert.equal(Object.hasOwn(packetB, 'priorActions'), false, '同伴 B 不得收到他人动作');
  assert.equal(Object.hasOwn(packetC, 'priorActions'), false, '同伴 C 不得收到他人动作');
  assert.equal(JSON.stringify(packetB).includes(fullAction), false);
  assert.equal(JSON.stringify(packetC).includes(fullAction), false);
  assert.equal(JSON.stringify(packetC).includes(oldSpeech), false, 'C 未听见旧话，不得串入');
});

/* ------------------------------------------------------------------ */
/* E1-02 · 匿名只见半段：半段原样、不补名、不补全                        */
/* ------------------------------------------------------------------ */
test('E1-02 匿名只见半段：旁观者只收到自己看见的半段，不补后半段也不补来源名', async t => {
  const A = 'P12甲';
  const B = 'P12乙';
  const C = 'P12丙';
  const title = '并行06-E1-02-匿名半段';
  const root = (await createProject(t, { title })).root;
  const fullAction = '推开木门又退半步';
  const halfAction = '推开木门';
  const oldSpeech = 'P12甲喊话';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction, 'P06-私念-P12A-old'), quiet('P12A-bound')],
      [B]: [SILENT, quiet('P12B-bound')],
      [C]: [SILENT, quiet('P12C-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: halfAction, basis: 'C 看见 A 动作', channel: 'saw' },
  ], [B, C]);
  const choice = actionChoiceOf(next, 0);
  const sawRef = sawRefAt(choice, 1);
  assert.equal(JSON.stringify(next.actionChoices).includes(halfAction), false, '动作引用不夹带片段原文');

  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [sawRef] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [{ holder: C, fragment: halfAction }] }],
  }, '匿名所见不得写 recognizedFrom 或补全');
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-02-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E1-02-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [] }, 'E1-02-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [{ fragment: halfAction }] }, 'E1-02-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E1-02-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E1-02-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E1-02-C');

  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-02-open', callId: 'e1-02-open-call',
    scene: {
      location: ROOM,
      participants: [{ holder: A, feedback: 'now' }, { holder: B, feedback: 'now' }, { holder: C, feedback: 'now' }],
      perceptions: [
        { holder: B, channel: 'heard', fragment: 'P12本场新话', basis: 'B 本场听见 A', recognizedFrom: A },
        { holder: C, channel: 'saw', fragment: 'P12本场新见', basis: 'C 本场看见' },
      ],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-02-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C]);
  for (const request of boundCalls) actorPacket(request, `E1-02-${request.actor}`);

  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, { did: [{ text: fullAction }], saw: [] }, MARK);
  const packetC = packetOf(boundCalls[2]);
  assert.deepEqual(packetC.priorActions, { did: [], saw: [{ fragment: halfAction }] }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.deepEqual(packetB.priorActions, undefined, MARK);

  // 删除新增字段后旧消息/同伴材料不变；匿名半段不补名、不补全。
  const expectedPrior = { [A]: priorSceneFromSpeech(speechA), [B]: priorSceneFromSpeech(speechB), [C]: priorSceneFromSpeech(speechC) };
  const expectedPerceived = {
    [A]: [],
    [B]: [{ channel: 'heard', fragment: 'P12本场新话', recognizedFrom: A }],
    [C]: [{ channel: 'saw', fragment: 'P12本场新见' }],
  };
  const baselines = oldBaselines([A, B, C], expectedPrior, expectedPerceived);
  for (const request of boundCalls) {
    const label = `E1-02-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    assert.deepEqual(packet.perceived, expectedPerceived[request.actor], `${label}: 当前 perceived 不得被替换`);
    // A 本人应有完整动作与旧话；B 应有旧话但不得收到动作；C 只见半段、不得补全或串入旧话。
    const extra = request.actor === A
      ? [quote]
      : request.actor === B
        ? [quote, fullAction, halfAction]
        : [quote, fullAction, oldSpeech];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice.actionRef], sawRefs: [sawRef], candidateIds: [candA.candidateId],
      extra,
      label,
    });
  }
  // C 只看见半段：不得收到完整动作；priorActions 里不得补 recognizedFrom 或后台做者姓名。
  assert.equal(JSON.stringify(packetC).includes(fullAction), false, '匿名半段不得被补成完整动作');
  assert.equal(Object.hasOwn(packetC.priorActions.saw[0], 'recognizedFrom'), false, '匿名所见不得补来源');
  assert.equal(JSON.stringify(packetC.priorActions).includes(A), false, '匿名所见不得出现后台做者姓名');
  assert.equal(JSON.stringify(packetC.priorActions).includes('P12甲'), false);
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, '未选动作不得给同伴 B');
  assert.equal(JSON.stringify(packetB).includes(halfAction), false, '未保留的所见不得给 B');
});

/* ------------------------------------------------------------------ */
/* E1-03 · 具名与匿名不互补                                            */
/* ------------------------------------------------------------------ */
test('E1-03 具名与匿名不互补：匿名半段与具名半段各自保留，不互相借料、不拼成完整动作', async t => {
  const A = 'P13甲';
  const B = 'P13乙';
  const C = 'P13丙';
  const title = '并行06-E1-03-具名与匿名不互补';
  const root = (await createProject(t, { title })).root;
  const fullAction = '先抬手再放下';
  const halfAnonymous = '先抬手';
  const halfNamed = '再放下';
  const oldSpeech = 'P13甲低语';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction, 'P06-私念-P13A-old'), quiet('P13A-bound')],
      [B]: [SILENT, quiet('P13B-bound')],
      [C]: [SILENT, quiet('P13C-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: halfAnonymous, basis: 'B 看见 A 动作前半', channel: 'saw' },
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: halfNamed, basis: 'C 看见 A 动作后半', channel: 'saw', recognizedFrom: A },
  ], [B, C]);
  const choice = actionChoiceOf(next, 0);
  const sawAnonymous = sawRefAt(choice, 1);
  const sawNamed = sawRefAt(choice, 2);

  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [sawAnonymous, sawNamed] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1,
    entries: [{
      actor: A,
      text: fullAction,
      saw: [
        { holder: B, fragment: halfAnonymous },
        { holder: C, fragment: halfNamed, recognizedFrom: A },
      ],
    }],
  }, '匿名与具名所见必须分别保留，不得互补或补全');
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-03-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E1-03-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [{ fragment: halfAnonymous }] }, 'E1-03-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [{ fragment: halfNamed, recognizedFrom: A }] }, 'E1-03-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E1-03-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E1-03-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E1-03-C');

  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-03-open', callId: 'e1-03-open-call',
    scene: roomScene([A, B, C]),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-03-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C]);
  for (const request of boundCalls) actorPacket(request, `E1-03-${request.actor}`);

  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, { did: [{ text: fullAction }], saw: [] }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.deepEqual(packetB.priorActions, { did: [], saw: [{ fragment: halfAnonymous }] }, MARK);
  const packetC = packetOf(boundCalls[2]);
  assert.deepEqual(packetC.priorActions, { did: [], saw: [{ fragment: halfNamed, recognizedFrom: A }] }, MARK);

  const expectedPrior = { [A]: priorSceneFromSpeech(speechA), [B]: priorSceneFromSpeech(speechB), [C]: priorSceneFromSpeech(speechC) };
  const baselines = oldBaselines([A, B, C], expectedPrior, {});
  for (const request of boundCalls) {
    const label = `E1-03-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    // A 本人有完整动作与旧话；B 只看匿名前半并听见旧话；C 只看具名后半且未听见旧话。
    const extra = request.actor === A
      ? [quote]
      : request.actor === B
        ? [quote, fullAction, halfNamed]
        : [quote, fullAction, halfAnonymous, oldSpeech];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice.actionRef], sawRefs: [sawAnonymous, sawNamed], candidateIds: [candA.candidateId],
      extra,
      label,
    });
  }
  // 具名与匿名各只见自己那段：不互补、不拼成完整动作、不互相补来源。
  assert.equal(JSON.stringify(packetB).includes(halfNamed), false, '匿名 B 不得收到具名 C 的半段');
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, '匿名 B 不得收到完整动作');
  assert.equal(JSON.stringify(packetB.priorActions).includes('recognizedFrom'), false, '匿名 B 不得补来源');
  assert.equal(JSON.stringify(packetB.priorActions).includes(A), false, '匿名 B 的 priorActions 不得出现做者姓名');
  assert.equal(JSON.stringify(packetC).includes(halfAnonymous), false, '具名 C 不得收到匿名 B 的半段');
  assert.equal(JSON.stringify(packetC).includes(fullAction), false, '具名 C 不得收到完整动作');
  assert.equal(Object.hasOwn(packetC.priorActions.saw[0], 'recognizedFrom'), true, '具名 C 原有来源必须保留');
});

/* ------------------------------------------------------------------ */
/* E1-04 · 只选部分收件人                                              */
/* ------------------------------------------------------------------ */
test('E1-04 只选部分收件人：同拍两名所见只保留其中一名，未选者整场不出现 priorActions', async t => {
  const A = 'P14甲';
  const B = 'P14乙';
  const C = 'P14丙';
  const D = 'P14丁';
  const title = '并行06-E1-04-只选部分收件人';
  const root = (await createProject(t, { title })).root;
  const fullAction = '把灯芯剪短';
  const fragSelected = '把灯芯';
  const fragUnselected = '剪短';
  const oldSpeech = 'P14甲说';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction, 'P06-私念-P14A-old'), quiet('P14A-bound')],
      [B]: [SILENT, quiet('P14B-bound')],
      [C]: [SILENT, quiet('P14C-bound')],
      [D]: [quiet('P14D-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: fragSelected, basis: 'B 看见 A 动作前段', channel: 'saw', recognizedFrom: A },
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: fragUnselected, basis: 'C 看见 A 动作后段', channel: 'saw', recognizedFrom: A },
  ], [B, C]);
  const choice = actionChoiceOf(next, 0);
  const sawB = sawRefAt(choice, 1);
  assert.equal(choice.saw.some(view => view.viewIndex === 2), true, 'C 的所见当拍已核收，但本版不保留');

  // 只保留 B 的所见；C 的当拍收件不进入本版动作记录。
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [sawB] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [{ holder: B, fragment: fragSelected, recognizedFrom: A }] }],
  }, '只保留 B 的所见，C 的当拍视图不得进入记录');
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-04-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E1-04-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [{ fragment: fragSelected, recognizedFrom: A }] }, 'E1-04-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [] }, 'E1-04-C');
  assertActionRead(await coldActions(root, binding.trialTaskId, D), { did: [], saw: [] }, 'E1-04-D');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  const speechD = await coldSpeech(root, binding.trialTaskId, D);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E1-04-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E1-04-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E1-04-C');
  assertSpeechRead(speechD, { said: [], heard: [] }, 'E1-04-D');

  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-04-open', callId: 'e1-04-open-call',
    scene: roomScene([A, B, C, D]),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-04-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-4);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C, D]);
  for (const request of boundCalls) actorPacket(request, `E1-04-${request.actor}`);

  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, { did: [{ text: fullAction }], saw: [] }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.deepEqual(packetB.priorActions, { did: [], saw: [{ fragment: fragSelected, recognizedFrom: A }] }, MARK);
  // 未选收件人 C 与无个人项 D：整字段省略，不得出现 priorActions。
  const packetC = packetOf(boundCalls[2]);
  assert.equal(Object.hasOwn(packetC, 'priorActions'), false, '未选收件人不得出现 priorActions');
  const packetD = packetOf(boundCalls[3]);
  assert.equal(Object.hasOwn(packetD, 'priorActions'), false, '无个人项者不得出现 priorActions');
  assert.deepEqual(packetC.priorActions, undefined, MARK);
  assert.deepEqual(packetD.priorActions, undefined, MARK);

  const expectedPrior = {
    [A]: priorSceneFromSpeech(speechA),
    [B]: priorSceneFromSpeech(speechB),
    [C]: priorSceneFromSpeech(speechC),
    [D]: priorSceneFromSpeech(speechD),
  };
  const baselines = oldBaselines([A, B, C, D], expectedPrior, {});
  for (const request of boundCalls) {
    const label = `E1-04-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    // A 本人；B 保留前段并听见旧话；C 未选所见不收；D 全无。C/D 的 priorActions 整个字段都不得出现。
    const extra = request.actor === A
      ? [quote]
      : request.actor === B
        ? [quote, fullAction, fragUnselected]
        : [quote, fullAction, fragSelected, fragUnselected, oldSpeech, '"priorActions"'];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice.actionRef], sawRefs: [sawB], candidateIds: [candA.candidateId],
      extra,
      label,
    });
  }
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, '只看见前段的 B 不得收到完整动作');
  assert.equal(JSON.stringify(packetB).includes(fragUnselected), false, 'B 不得收到未保留的 C 半段');
  for (const packet of [packetC, packetD]) {
    assert.equal(JSON.stringify(packet).includes(fullAction), false, '未选收件人/无个人项者不得收到动作');
    assert.equal(JSON.stringify(packet).includes(fragSelected), false);
    assert.equal(JSON.stringify(packet).includes(fragUnselected), false);
    assert.equal(JSON.stringify(packet).includes(oldSpeech), false);
    assert.equal(JSON.stringify(packet).includes('priorActions'), false);
  }
});

/* ------------------------------------------------------------------ */
/* E1-05 · 同字独立两次                                                */
/* ------------------------------------------------------------------ */
test('E1-05 同字独立两次：同一人两次同字动作与两次同字所见都按两条独立保留，不计数合并', async t => {
  const A = 'P15甲';
  const B = 'P15乙';
  const C = 'P15丙';
  const title = '并行06-E1-05-同字独立两次';
  const root = (await createProject(t, { title })).root;
  const fullAction = '同字：端起杯子';
  const halfAction = '同字：端起';
  const oldSpeech = 'P15甲先开口';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction, 'P06-私念-P15A-old'), act(fullAction, 'P06-私念-P15A-old2'), quiet('P15A-bound')],
      [B]: [quiet('P15B-bound')],
      [C]: [SILENT, SILENT, quiet('P15C-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  // 两场各自独立做同字动作；引用独立。
  const scene1 = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatch1 = await dispatchRegisteredScene(h.call, scene1.scene.sceneId, [A]);
  const candA1 = candidateOf(dispatch1, A);
  await selectCandidates(h.call, scene1.scene.sceneId, [candA1.candidateId]);
  const next1 = await nextBeat(h.call, scene1.scene.sceneId, [
    { fromCandidateId: candA1.candidateId, toHolder: C, fragment: oldSpeech, basis: 'C 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA1.candidateId, toHolder: C, fragment: halfAction, basis: 'C 看见 A 第一次动作', channel: 'saw', recognizedFrom: A },
  ], [C]);
  const choice1 = actionChoiceOf(next1, 0);
  const saw1 = sawRefAt(choice1, 1);

  const scene2 = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatch2 = await dispatchRegisteredScene(h.call, scene2.scene.sceneId, [A]);
  const candA2 = candidateOf(dispatch2, A);
  await selectCandidates(h.call, scene2.scene.sceneId, [candA2.candidateId]);
  const next2 = await nextBeat(h.call, scene2.scene.sceneId, [
    { fromCandidateId: candA2.candidateId, toHolder: C, fragment: halfAction, basis: 'C 看见 A 第二次动作', channel: 'saw', recognizedFrom: A },
  ], [C]);
  const choice2 = actionChoiceOf(next2, 0);
  const saw2 = sawRefAt(choice2, 0);
  assert.notEqual(choice1.actionRef, choice2.actionRef, '两次同字动作必须各有独立引用');
  assert.notEqual(saw1, saw2, '两次同字所见必须各有独立引用');

  // 同一次审核同时保留两场的两条同字动作与两条同字所见。
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next1.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [
      { actionRef: choice1.actionRef, sawRefs: [saw1] },
      { actionRef: choice2.actionRef, sawRefs: [saw2] },
    ],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  const storedRecord = work.reviews.find(item => item.reviewId === review.reviewId).trialActions;
  assert.deepEqual(storedRecord, {
    version: 1,
    entries: [
      { actor: A, text: fullAction, saw: [{ holder: C, fragment: halfAction, recognizedFrom: A }] },
      { actor: A, text: fullAction, saw: [{ holder: C, fragment: halfAction, recognizedFrom: A }] },
    ],
  }, '同人两次同字必须保留两条独立记录，不得合并、不得计数');
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-05-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  // 冷读正项：同字两条都保留；再次核对次序与重复项。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), {
    did: [{ text: fullAction }, { text: fullAction }], saw: [],
  }, 'E1-05-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [] }, 'E1-05-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), {
    did: [],
    saw: [{ fragment: halfAction, recognizedFrom: A }, { fragment: halfAction, recognizedFrom: A }],
  }, 'E1-05-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E1-05-A');
  assertSpeechRead(speechB, { said: [], heard: [] }, 'E1-05-B');
  assertSpeechRead(speechC, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E1-05-C');

  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-05-open', callId: 'e1-05-open-call',
    scene: roomScene([A, B, C]),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-05-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C]);
  for (const request of boundCalls) actorPacket(request, `E1-05-${request.actor}`);

  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, {
    did: [{ text: fullAction }, { text: fullAction }], saw: [],
  }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.deepEqual(packetB.priorActions, undefined, MARK);
  const packetC = packetOf(boundCalls[2]);
  assert.deepEqual(packetC.priorActions, {
    did: [], saw: [{ fragment: halfAction, recognizedFrom: A }, { fragment: halfAction, recognizedFrom: A }],
  }, MARK);

  const expectedPrior = { [A]: priorSceneFromSpeech(speechA), [B]: priorSceneFromSpeech(speechB), [C]: priorSceneFromSpeech(speechC) };
  const baselines = oldBaselines([A, B, C], expectedPrior, {});
  for (const request of boundCalls) {
    const label = `E1-05-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    // A 本人两次同字与旧话都在；B 全无（含 priorActions 键）；C 有旧听闻与两次同字半段，但不得见完整动作。
    const extra = request.actor === A
      ? [quote]
      : request.actor === B
        ? [quote, fullAction, halfAction, oldSpeech, '"priorActions"']
        : [quote, fullAction];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice1.actionRef, choice2.actionRef], sawRefs: [saw1, saw2],
      candidateIds: [candA1.candidateId, candA2.candidateId],
      extra,
      label,
    });
  }
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, 'B 无个人项，不得收到任何动作/旧话');
  assert.equal(JSON.stringify(packetB).includes(oldSpeech), false);
  assert.equal(JSON.stringify(packetC).includes(fullAction), false, 'C 只见半段，不得收到完整动作');
});

/* ------------------------------------------------------------------ */
/* E1-06 · 仅某人无旧话但有动作                                        */
/* ------------------------------------------------------------------ */
test('E1-06 仅某人无旧话但有动作：本人没有 priorScene 仍可收到本人 priorActions，其他人各取各的', async t => {
  const A = 'P16甲';
  const B = 'P16乙';
  const C = 'P16丙';
  const D = 'P16丁';
  const title = '并行06-E1-06-无旧话但有动作';
  const root = (await createProject(t, { title })).root;
  const fullAction = 'P16甲把伞靠墙';
  const halfAction = 'P16甲把伞';
  const oldSpeech = 'P16乙报时';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [act(fullAction, 'P06-私念-P16A-old'), quiet('P16A-bound')],
      [B]: [speak(oldSpeech, 'P06-私念-P16B-old'), quiet('P16B-bound')],
      [C]: [SILENT, quiet('P16C-bound')],
      [D]: [quiet('P16D-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  // A 只做动作不说；B 负责说话；C 听见 B、看见 A 的匿名半段。本版说听合法，A 个人无旧话。
  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A, B]);
  const candA = candidateOf(dispatched, A);
  const candB = candidateOf(dispatched, B);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId, candB.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candB.candidateId, toHolder: C, fragment: oldSpeech, basis: 'C 听见 B 发言', channel: 'heard', recognizedFrom: B },
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: halfAction, basis: 'C 看见 A 动作', channel: 'saw' },
  ], [C]);
  assert.equal(typeof next.speechRef, 'string', '本版应有合法说听记录（B 发言）');
  const choice = actionChoiceOf(next, 0);
  const sawRef = sawRefAt(choice, 1);

  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [sawRef] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [{ holder: C, fragment: halfAction }] }],
  });
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-06-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E1-06-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [] }, 'E1-06-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [{ fragment: halfAction }] }, 'E1-06-C');
  assertActionRead(await coldActions(root, binding.trialTaskId, D), { did: [], saw: [] }, 'E1-06-D');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  const speechD = await coldSpeech(root, binding.trialTaskId, D);
  assertSpeechRead(speechA, { said: [], heard: [] }, 'E1-06-A');
  assertSpeechRead(speechB, { said: [{ text: oldSpeech }], heard: [] }, 'E1-06-B');
  assertSpeechRead(speechC, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: B }] }, 'E1-06-C');
  assertSpeechRead(speechD, { said: [], heard: [] }, 'E1-06-D');

  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-06-open', callId: 'e1-06-open-call',
    scene: roomScene([A, B, C, D]),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-06-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-4);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C, D]);
  for (const request of boundCalls) actorPacket(request, `E1-06-${request.actor}`);

  // A 没有旧话（无 priorScene），但必须有本人动作；B 有旧话无动作；C 有旧话与半段所见；D 全无。
  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, { did: [{ text: fullAction }], saw: [] }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.equal(Object.hasOwn(packetB, 'priorActions'), false, 'B 无动作不得出现 priorActions');
  const packetC = packetOf(boundCalls[2]);
  assert.deepEqual(packetC.priorActions, { did: [], saw: [{ fragment: halfAction }] }, MARK);
  const packetD = packetOf(boundCalls[3]);
  assert.equal(Object.hasOwn(packetD, 'priorActions'), false, 'D 无任何个人项不得出现 priorActions');

  // 关键：A 无 priorScene，但仍应收到 priorActions（不要求有旧话才能有动作）。
  assert.equal(Object.hasOwn(packetA, 'priorScene'), false, 'A 个人无旧话，priorScene 应省略');
  assert.equal(Object.hasOwn(packetB, 'priorScene'), true, 'B 旧话应仍在旧 priorScene');
  assert.equal(Object.hasOwn(packetC, 'priorScene'), true, 'C 旧听闻应仍在旧 priorScene');
  assert.equal(Object.hasOwn(packetD, 'priorScene'), false);

  const expectedPrior = {
    [A]: priorSceneFromSpeech(speechA),
    [B]: priorSceneFromSpeech(speechB),
    [C]: priorSceneFromSpeech(speechC),
    [D]: priorSceneFromSpeech(speechD),
  };
  assert.equal(expectedPrior[A], undefined);
  const baselines = oldBaselines([A, B, C, D], expectedPrior, {});
  for (const request of boundCalls) {
    const label = `E1-06-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    // A 本人有动作无旧话；B 有旧话无动作；C 有旧话与匿名半段；D 全无（含 priorActions 键）。
    const extra = request.actor === A
      ? [quote, oldSpeech]
      : request.actor === B
        ? [quote, fullAction, halfAction]
        : request.actor === C
          ? [quote, fullAction]
          : [quote, fullAction, halfAction, oldSpeech, '"priorActions"'];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice.actionRef], sawRefs: [sawRef], candidateIds: [candA.candidateId, candB.candidateId],
      extra,
      label,
    });
  }
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, 'B 不得收到 A 的动作');
  assert.equal(JSON.stringify(packetB).includes(halfAction), false);
  assert.equal(JSON.stringify(packetA).includes(oldSpeech), false, 'A 未听见 B 旧话，不得串入');
  assert.equal(JSON.stringify(packetC).includes(fullAction), false, 'C 只见半段，不得收到完整动作');
  assert.equal(JSON.stringify(packetD).includes(oldSpeech), false, 'D 无个人项，不得收到旧话');
  assert.equal(JSON.stringify(packetD).includes(fullAction), false);
});

/* ------------------------------------------------------------------ */
/* E1-07 · 生产插件 apply 实际注册路径                                 */
/* ------------------------------------------------------------------ */
test('E1-07 生产插件 apply 实际注册：经真实插件挂载与编号运行端替身，本人动作与匿名半段仍按人投递', async t => {
  const A = 'P17甲';
  const B = 'P17乙';
  const C = 'P17丙';
  const D = 'P17丁';
  const title = '并行06-E1-07-插件实际注册';
  const root = (await createProject(t, { title })).root;
  const fullAction = '推开木门又退半步';
  const halfAction = '推开木门';
  const oldSpeech = 'P17甲开口';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEPluginHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction, 'P06-私念-P17A-old'), quiet('P17A-bound')],
      [B]: [SILENT, quiet('P17B-bound')],
      [C]: [SILENT, quiet('P17C-bound')],
      [D]: [quiet('P17D-bound')],
    },
  });
  const continuationId = await beginContinuation(h.call);

  // 生产插件 apply 已实际注册写作与演员工具。
  assert.ok(h.host.registered.get('writing_actor_stage'), 'apply 应注册 writing_actor_stage');
  assert.ok(h.host.registered.get('writing_trial_bind'), 'apply 应注册 writing_trial_bind');
  assert.ok(h.host.registered.get('writing_review'), 'apply 应注册 writing_review');

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: halfAction, basis: 'C 看见 A 动作', channel: 'saw' },
  ], [B, C]);
  const choice = actionChoiceOf(next, 0);
  const sawRef = sawRefAt(choice, 1);

  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [sawRef] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [{ holder: C, fragment: halfAction }] }],
  });
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e1-07-bind');
  assertGoodSource(binding, { continuationId, draft, review, preview, draftText });

  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E1-07-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [] }, 'E1-07-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [{ fragment: halfAction }] }, 'E1-07-C');
  assertActionRead(await coldActions(root, binding.trialTaskId, D), { did: [], saw: [] }, 'E1-07-D');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  const speechD = await coldSpeech(root, binding.trialTaskId, D);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E1-07-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E1-07-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E1-07-C');
  assertSpeechRead(speechD, { said: [], heard: [] }, 'E1-07-D');

  // 绑定首拍由新会话打开；open 后经真实插件演员注册路径派发。
  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e1-07-open', callId: 'e1-07-open-call',
    scene: roomScene([A, B, C, D]),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e1-07-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  assert.deepEqual(dispatchedBound.rows.map(row => row.actor), [A, B, C, D]);
  const boundCalls = h.actorCalls.slice(-4);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C, D], '插件实际注册路径必须向四人各发一次真实请求');
  for (const request of boundCalls) actorPacket(request, `E1-07-${request.actor}`);

  const packetA = packetOf(boundCalls[0]);
  assert.deepEqual(packetA.priorActions, { did: [{ text: fullAction }], saw: [] }, MARK);
  const packetB = packetOf(boundCalls[1]);
  assert.equal(Object.hasOwn(packetB, 'priorActions'), false, 'B 无动作不得出现 priorActions');
  const packetC = packetOf(boundCalls[2]);
  assert.deepEqual(packetC.priorActions, { did: [], saw: [{ fragment: halfAction }] }, MARK);
  const packetD = packetOf(boundCalls[3]);
  assert.equal(Object.hasOwn(packetD, 'priorActions'), false, 'D 无个人项不得出现 priorActions');

  const expectedPrior = {
    [A]: priorSceneFromSpeech(speechA),
    [B]: priorSceneFromSpeech(speechB),
    [C]: priorSceneFromSpeech(speechC),
    [D]: priorSceneFromSpeech(speechD),
  };
  const baselines = oldBaselines([A, B, C, D], expectedPrior, {});
  for (const request of boundCalls) {
    const label = `E1-07-${request.actor}`;
    const packet = actorPacket(request, label);
    assertOldMessageUnchanged(request, baselines[request.actor], label);
    // 插件实际注册路径：A 本人动作与旧话；B 只听闻旧话；C 只见匿名半段；D 全无（含 priorActions 键）。
    const extra = request.actor === A
      ? [quote]
      : request.actor === B
        ? [quote, fullAction, halfAction, '"priorActions"']
        : request.actor === C
          ? [quote, fullAction, oldSpeech]
          : [quote, fullAction, halfAction, oldSpeech, '"priorActions"'];
    assertNoCommonLeaks(request, packet, {
      root, binding, draft, review, preview, continuationId,
      actionRefs: [choice.actionRef], sawRefs: [sawRef], candidateIds: [candA.candidateId],
      extra,
      label,
    });
  }
  assert.equal(JSON.stringify(packetC).includes(fullAction), false, '匿名 C 只见半段，不得收到完整动作');
  assert.equal(Object.hasOwn(packetC.priorActions.saw[0], 'recognizedFrom'), false, '匿名所见不得补来源');
  assert.equal(JSON.stringify(packetC.priorActions).includes(A), false);
  assert.equal(JSON.stringify(packetB).includes(fullAction), false);
  assert.equal(JSON.stringify(packetD).includes(fullAction), false);
  assert.equal(JSON.stringify(packetD).includes(oldSpeech), false);
});
