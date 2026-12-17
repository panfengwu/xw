/**
 * 并行 06 E 线 · E0 对照组：绑定首拍投递的旧行为对照。
 *
 * 046b 与 047 都必须全过。只经真实工具入口（writing_actor_stage / 冻结 / 审核 /
 * 试读 / writing_trial_bind）与确定性演员替身，使用全新临时编号项目与合成角色；
 * 不 import 任何 0.2.47 新模块、不读任务书生成期望、不跳过、不靠版本开关。
 * 本文件只核对 046b 已成立的旧行为，以及删除新增 priorActions 后旧消息仍逐字不变。
 */
import { writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROOM, SILENT, act, actionChoiceOf, actorPacket, assertActionRead, assertNoLeaks,
  assertOldMessageUnchanged, assertSpeechRead, beginContinuation, bindPreview,
  candidateOf, coldActions, coldSpeech, createEHost, createProject,
  dispatchBoundScene, dispatchRegisteredScene, expectedOldPacket, expectToolArgsError,
  freezeDraft, mixed, nextBeat, openBoundScene, openRegisteredScene, packetOf,
  passReview, previewCard, priorSceneFromSpeech, readWork, roomScene, sawRefAt,
  selectCandidates, snapshot, speak, workPathOf, withoutPriorActions,
} from './support/p06-e-host.mjs';

/** 断言安全拒绝：固定错误码 + 不夹带材料/路径/异常。 */
function assertSafeRejected(result, render, expectedCode, markers, label) {
  assert.equal(result?.ok, false, `${label}: 应明确拒绝：${JSON.stringify(result)}`);
  assert.equal(result.code, expectedCode, `${label}: 错误码不符：${JSON.stringify(result)}`);
  for (const key of ['scene', 'wake', 'rows', 'evidence', 'text', 'trialInflight', 'trialBinding']) {
    assert.equal(Object.hasOwn(result, key), false, `${label}: 失败不得带 ${key}`);
  }
  const serialized = `${JSON.stringify(result)}\n${render}`;
  for (const marker of markers) {
    assert.equal(serialized.includes(marker), false, `${label}: 失败回包/渲染不得夹带 ${marker}`);
  }
  for (const forbidden of ['.writing', 'SyntaxError', 'Unexpected token', 'finalMessage', 'requestVerified']) {
    assert.equal(serialized.includes(forbidden), false, `${label}: 失败不得含 ${forbidden}`);
  }
  assert.ok(render.includes(expectedCode), `${label}: 渲染应显示错误码`);
}

/* ------------------------------------------------------------------ */
/* E0-01 · 同文无取舍 + 旧版与无个人项旧请求逐字不变 + 当前 perceived   */
/* ------------------------------------------------------------------ */
test('E0-01 同文无取舍：两人做同字动作但一个也不保留；旧请求逐字不变、当前 perceived 与旧说听并存、在途原文不变', async t => {
  const A = 'C11甲';
  const B = 'C12乙';
  const C = 'C13丙';
  const D = 'C14丁';
  const title = '并行06-E0-01-同文无取舍';
  const root = (await createProject(t, { title })).root;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed('C11低声问', 'C11伸手取包'), SILENT],
      [B]: [act('C11伸手取包'), SILENT],
      [C]: [SILENT, SILENT],
      [D]: SILENT,
    },
  });
  const continuationId = await beginContinuation(h.call);

  // 旧场：A 说+做、B 做同一动作，C 同时听见 A、看见两人的同字动作。
  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B, C]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A, B]);
  const candA = candidateOf(dispatched, A);
  const candB = candidateOf(dispatched, B);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId, candB.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: 'C11低声问', basis: 'C 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA.candidateId, toHolder: C, fragment: 'C11伸手取包', basis: 'C 看见 A 动作', channel: 'saw', recognizedFrom: A },
    { fromCandidateId: candB.candidateId, toHolder: C, fragment: 'C11伸手取包', basis: 'C 看见 B 动作', channel: 'saw', recognizedFrom: B },
  ], [C]);

  // 同文动作由两人各自做出，引用独立；主笔一个也不保留。
  assert.equal(next.actionChoices.length, 2, `两人同字动作应各有一个独立引用：${JSON.stringify(next.actionChoices)}`);
  assert.notEqual(next.actionChoices[0].actionRef, next.actionChoices[1].actionRef, '同字不同人的动作引用不得复用');
  assert.equal(JSON.stringify(next.actionChoices).includes('C11伸手取包'), false, '动作引用不夹带动作原文');

  const draftText = 'C11伸手取包。\n窗台有灰。\n';
  const quote = '窗台有灰';
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, { continuationId, draftId: draft.draftId, trialInflight: quote });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });

  // 未保留动作：审核不写 trialActions、试读卡无动作摘要；在途原文按旧规则保存。
  const work = await readWork(workPathOf(root, continuationId));
  const storedReview = work.reviews.find(item => item.reviewId === review.reviewId);
  const storedPreview = work.previews.find(item => item.previewId === preview.previewId);
  assert.equal(Object.hasOwn(storedReview, 'trialActions'), false, '未保留动作时审核不得写动作记录');
  assert.equal(Object.hasOwn(storedPreview, 'trialActionsSha256'), false, '未保留动作时试读卡不得带动作摘要');
  assert.deepEqual(storedReview.trialInflight, { quote, offset: draftText.indexOf(quote) });
  assert.equal(typeof storedPreview.trialActionsSha256 === 'undefined', true);

  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e0-01-bind');
  assert.equal(binding.source.previewId, preview.previewId);
  assert.equal(binding.source.reviewId, review.reviewId);
  assert.equal(binding.text, draftText);
  const storedReviewJson = JSON.stringify(storedReview);

  // 冷读：没有动作记录时动作读口为 unknown；旧说听照常按人投影。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { status: 'unknown' }, 'E0-01-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { status: 'unknown' }, 'E0-01-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { status: 'unknown' }, 'E0-01-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  const speechD = await coldSpeech(root, binding.trialTaskId, D);
  assertSpeechRead(speechA, { said: [{ text: 'C11低声问' }], heard: [] }, 'E0-01-A');
  assertSpeechRead(speechC, { said: [], heard: [{ channel: 'heard', fragment: 'C11低声问', recognizedFrom: A }] }, 'E0-01-C');
  assertSpeechRead(speechD, { said: [], heard: [] }, 'E0-01-D');

  // 新会话打开绑定首拍：当前又听见同一句必须带有效新来路；旧 priorScene 与当前 perceived 并存。
  const boundScene = {
    location: ROOM,
    participants: [
      { holder: A, feedback: 'now' },
      { holder: C, feedback: 'now' },
      { holder: D, feedback: 'now' },
    ],
    perceptions: [
      { holder: C, channel: 'heard', fragment: 'C11低声问', basis: 'C 本场又听见 A 发言', recognizedFrom: A },
      { holder: D, channel: 'heard', fragment: 'C11低声问', basis: 'D 本场听见 A 发言', recognizedFrom: A },
    ],
  };
  const beforeOpen = await snapshot(root);
  const opened = await openBoundScene(h.call, { trialTaskId: binding.trialTaskId, sessionId: 'e0-01-open', callId: 'e0-01-open-call', scene: boundScene });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.trialInflight, { quote, offset: draftText.indexOf(quote) }, '绑定 open 顶层的在途原文必须原样保留');
  assert.equal(h.runtime.calls.length, 3, 'open 不得派发演员');
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e0-01-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));

  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, C, D], '只唤醒本场 now 且各请求一次');
  const expectedPrior = {
    [A]: priorSceneFromSpeech(speechA),
    [C]: priorSceneFromSpeech(speechC),
    [D]: priorSceneFromSpeech(speechD),
  };
  const expectedPerceived = {
    [A]: [],
    [C]: [{ channel: 'heard', fragment: 'C11低声问', recognizedFrom: A }],
    [D]: [{ channel: 'heard', fragment: 'C11低声问', recognizedFrom: A }],
  };
  const presentOf = actor => [A, C, D].filter(name => name !== actor);
  for (const request of boundCalls) {
    const label = `E0-01-${request.actor}`;
    const packet = actorPacket(request, label);
    const baseline = expectedOldPacket({
      actor: request.actor,
      present: presentOf(request.actor),
      priorScene: expectedPrior[request.actor],
      perceived: expectedPerceived[request.actor],
    });
    assertOldMessageUnchanged(request, baseline, label);
    assert.equal(Object.hasOwn(packet, 'priorActions'), false, `${label}: 未保留任何动作时不得出现 priorActions`);
    assert.deepEqual(packet.perceived, expectedPerceived[request.actor], `${label}: 当前 perceived 不得被旧说听替换或并删`);
    if (request.actor !== A) {
      assert.equal(JSON.stringify(packet).includes('C11伸手取包'), false, `${label}: 未选动作不得投给其他演员`);
    }
  }
  // C 的旧听仍保留在 priorScene，当前同字新听独立在 perceived，二者都没有被删行/替换。
  const packetC = packetOf(boundCalls.find(call => call.actor === C));
  assert.deepEqual(packetC.priorScene, expectedPrior[C]);
  assert.deepEqual(packetC.perceived, expectedPerceived[C]);
  assert.equal(JSON.stringify(packetC).includes('C11伸手取包'), false, 'C 未保留任何动作，不得收到动作原文');

  // 文书记录、绑定、在途原文、旧审核逐字不变。
  const afterOpen = await snapshot(root);
  assert.deepEqual(afterOpen, beforeOpen, '绑定首拍 open/dispatch 不得改动工作记录、绑定或在途原文');
  const workAfter = await readWork(workPathOf(root, continuationId));
  assert.equal(JSON.stringify(workAfter.reviews.find(item => item.reviewId === review.reviewId)), storedReviewJson, '旧审核记录与在途原文必须逐字不变');
});

/* ------------------------------------------------------------------ */
/* E0-02 · 仅本人 / 匿名半句 / 非绑定不投                              */
/* ------------------------------------------------------------------ */
test('E0-02 仅本人与匿名半句：只保留本人动作；匿名半句不补名也不投递；非绑定场不投旧动作与旧说听', async t => {
  const A = 'C21甲';
  const B = 'C22乙';
  const C = 'C23丙';
  const title = '并行06-E0-02-仅本人与匿名半句';
  const root = (await createProject(t, { title })).root;
  const fullAction = 'C21伸手取包';
  const halfAction = 'C21伸手';
  const oldSpeech = 'C21低声问';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction), SILENT, SILENT],
      [B]: [SILENT, SILENT, SILENT],
      [C]: [SILENT, SILENT],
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

  // 只保留本人动作，不选匿名旁观者的半段所见；C 的所见仍是合法的当拍收件，只是不进入本版保留。
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [] }],
  }, '只选本人动作时记录里只见本人 did，不得带匿名半段');
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e0-02-bind');
  assert.equal(binding.source.reviewId, review.reviewId);
  assert.equal(binding.text, draftText);

  // 冷读正项：只有本人动作；C 的匿名半段没有被保留；旧说听按人投影。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E0-02-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [] }, 'E0-02-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { did: [], saw: [] }, 'E0-02-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E0-02-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E0-02-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E0-02-C');

  // 绑定首拍：当前感知与原旧说听互不替换。
  const expectedPerceived = {
    [A]: [],
    [B]: [{ channel: 'heard', fragment: 'C21本场新话', recognizedFrom: A }],
    [C]: [{ channel: 'saw', fragment: 'C23本场新见' }],
  };
  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e0-02-open', callId: 'e0-02-open-call',
    scene: {
      location: ROOM,
      participants: [{ holder: A, feedback: 'now' }, { holder: B, feedback: 'now' }, { holder: C, feedback: 'now' }],
      perceptions: [
        { holder: B, channel: 'heard', fragment: 'C21本场新话', basis: 'B 本场听见 A', recognizedFrom: A },
        { holder: C, channel: 'saw', fragment: 'C23本场新见', basis: 'C 本场看见', },
      ],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e0-02-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C]);
  const expectedPrior = {
    [A]: priorSceneFromSpeech(speechA),
    [B]: priorSceneFromSpeech(speechB),
    [C]: priorSceneFromSpeech(speechC),
  };
  const presentOf = actor => [A, B, C].filter(name => name !== actor);
  for (const request of boundCalls) {
    const label = `E0-02-${request.actor}`;
    const packet = actorPacket(request, label);
    const baseline = expectedOldPacket({
      actor: request.actor,
      present: presentOf(request.actor),
      priorScene: expectedPrior[request.actor],
      perceived: expectedPerceived[request.actor],
    });
    assertOldMessageUnchanged(request, baseline, label);
    assert.deepEqual(packet.perceived, expectedPerceived[request.actor], `${label}: 当前 perceived 不得被旧材料替换`);
    if (request.actor !== A) {
      assert.equal(Object.hasOwn(packet, 'priorActions'), false, `${label}: 未保留他人动作时不得出现 priorActions`);
      assert.equal(JSON.stringify(packet).includes(fullAction), false, `${label}: 他人完整动作不得投递`);
      assert.equal(JSON.stringify(packet).includes(halfAction), false, `${label}: 未保留的匿名半段不得投递`);
    }
  }
  const packetB = packetOf(boundCalls.find(call => call.actor === B));
  assert.equal(JSON.stringify(packetB).includes(oldSpeech), true, 'B 的旧听闻属于旧 priorScene，应原样保留');
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, 'B 不得收到动作');
  const packetC = packetOf(boundCalls.find(call => call.actor === C));
  assert.equal(JSON.stringify(packetC).includes(oldSpeech), false, 'C 未听见旧话，不得串入');
  assert.equal(JSON.stringify(packetC).includes(halfAction), false, 'C 的匿名半段未保留，不出现在任何材料');

  // 非绑定场：普通续写场景不投旧动作/旧说听，旧材料仍等于无 personal 项的旧基线。
  const beforeNonBound = await snapshot(root);
  const nonBound = await openRegisteredScene(h.call, continuationId, [A, B], {
    options: { sessionId: 'e0-02-nonbound' },
    extra: {
      perceptions: [
        { holder: A, channel: 'heard', fragment: 'C22本场句', basis: 'A 本场听见 B', recognizedFrom: B },
      ],
    },
  });
  assert.equal(nonBound.ok, true, JSON.stringify(nonBound));
  const dispatchedNonBound = await dispatchRegisteredScene(h.call, nonBound.scene.sceneId, [A, B], { sessionId: 'e0-02-nonbound' });
  assert.equal(dispatchedNonBound.ok, true, JSON.stringify(dispatchedNonBound));
  const nonBoundCalls = h.runtime.calls.slice(-2);
  assert.deepEqual(nonBoundCalls.map(call => call.actor), [A, B]);
  const nonBoundExpected = {
    [A]: expectedOldPacket({ actor: A, present: [B], perceived: [{ channel: 'heard', fragment: 'C22本场句', recognizedFrom: B }] }),
    [B]: expectedOldPacket({ actor: B, present: [A], perceived: [] }),
  };
  for (const request of nonBoundCalls) {
    const label = `E0-02-nonbound-${request.actor}`;
    const packet = actorPacket(request, label);
    assert.deepEqual(withoutPriorActions(packet), nonBoundExpected[request.actor], `${label}: 非绑定场材料应等于旧基线`);
    assert.equal(request.prompt, `只反应眼前这一拍。仅使用下面的本角色材料：\n${JSON.stringify(nonBoundExpected[request.actor], null, 2)}`, `${label}: 非绑定场旧消息应逐字不变`);
    assert.equal(Object.hasOwn(packet, 'priorScene'), false, `${label}: 非绑定场不得出现 priorScene`);
    assert.equal(Object.hasOwn(packet, 'priorActions'), false, `${label}: 非绑定场不得出现 priorActions`);
    assertNoLeaks(request, packet, [fullAction, halfAction, oldSpeech, quote], label);
  }
  assert.deepEqual(await snapshot(root), beforeNonBound, '非绑定场 open/dispatch 不得写文件');
});

/* ------------------------------------------------------------------ */
/* E0-03 · 错号 / 跨场 / 过期 / 伪造 args                                */
/* ------------------------------------------------------------------ */
test('E0-03 过期与跨场错号、伪造参数：一律安全拒绝、零新增请求、不写文件、不泄露动作与在途原文', async t => {
  const A = 'C31甲';
  const B = 'C32乙';
  const title = '并行06-E0-03-过期与错号';
  const root = (await createProject(t, { title })).root;
  const fullAction = 'C31推门';
  const oldSpeech = 'C31开口';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: { [A]: [mixed(oldSpeech, fullAction)], [B]: [SILENT] },
  });
  const continuationId = await beginContinuation(h.call);
  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
  ], [B]);
  const choice = actionChoiceOf(next, 0);
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, { continuationId, draftId: draft.draftId, trialInflight: quote });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e0-03-bind');
  assert.equal(binding.source.previewId, preview.previewId);
  assert.equal(binding.source.reviewId, review.reviewId);

  // 冷读正项：源与记录仍可读（在破坏过期副本之前）。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { status: 'unknown' }, 'E0-03-A');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E0-03-A');
  assert.equal(choice.actionRef.length > 0, true);

  const workBefore = await readWork(workPathOf(root, continuationId));
  const reviewJsonBefore = JSON.stringify(workBefore.reviews.find(item => item.reviewId === review.reviewId));
  const askedBefore = h.host.asks.length;
  const callsBefore = h.runtime.calls.length;
  const scene = { location: ROOM, participants: [{ holder: A, feedback: 'now' }] };
  const markers = [fullAction, oldSpeech, quote, root, '.writing', 'C31'];
  const before = await snapshot(root);

  // 1) 合法形状但不存在的错号：明确失败，零请求。
  const bogus = await openBoundScene(h.call, {
    trialTaskId: `trialbind-${'0'.repeat(24)}`, sessionId: 'e0-03-bogus', callId: 'e0-03-bogus-call', scene,
  });
  assertSafeRejected(bogus, h.render('writing_actor_stage', bogus), 'stage_trial_bind_not_found', markers, 'E0-03-错号');

  // 2) 非法形状的绑定号：明确失败，零请求。
  const badShape = await openBoundScene(h.call, {
    trialTaskId: 'trialbind-not-a-real-id', sessionId: 'e0-03-badshape', callId: 'e0-03-badshape-call', scene,
  });
  assertSafeRejected(badShape, h.render('writing_actor_stage', badShape), 'stage_trial_bind_invalid', markers, 'E0-03-非法号');

  // 3) 伪造参数：open 顶层/场景/参与者都不得自填 priorActions、priorScene 或版本材料。
  const forged = [
    ['顶层 priorActions', { action: 'open', trialTaskId: binding.trialTaskId, priorActions: { did: [], saw: [] }, scene }],
    ['顶层 priorScene', { action: 'open', trialTaskId: binding.trialTaskId, priorScene: { said: [], heard: [] }, scene }],
    ['场景 priorActions', { action: 'open', trialTaskId: binding.trialTaskId, scene: { ...scene, priorActions: { did: [], saw: [] } } }],
    ['场景 priorScene', { action: 'open', trialTaskId: binding.trialTaskId, scene: { ...scene, priorScene: { said: [], heard: [] } } }],
    ['参与者夹带 priorActions', { action: 'open', trialTaskId: binding.trialTaskId, scene: { location: ROOM, participants: [{ holder: A, feedback: 'now', priorActions: { did: [], saw: [] } }] } }],
    ['参与者夹带 priorScene', { action: 'open', trialTaskId: binding.trialTaskId, scene: { location: ROOM, participants: [{ holder: A, feedback: 'now', priorScene: { said: [], heard: [] } }] } }],
  ];
  for (const [label, args] of forged) {
    await expectToolArgsError(() => h.call('writing_actor_stage', args, { sessionId: 'e0-03-forge', callId: 'e0-03-forge-call' }), `E0-03-${label}`);
  }
  assert.equal(h.runtime.calls.length, callsBefore, '错号/伪造参数均不得派发演员');
  assert.equal(h.host.asks.length, askedBefore, '错号/伪造参数均不得追加作者问答');
  assert.deepEqual(await snapshot(root), before, '错号/伪造参数均不得写任何文件');

  // 4) 跨场错号：同一绑定号拿到另一作品根目录，读不到该绑定。
  const other = await createProject(t, { title: '并行06-E0-03-另一作品' });
  const hOther = createEHost(t, { root: other.root, responses: {} });
  const otherBefore = await snapshot(other.root);
  const cross = await openBoundScene(hOther.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e0-03-cross', callId: 'e0-03-cross-call', scene,
  });
  assertSafeRejected(cross, hOther.render('writing_actor_stage', cross), 'stage_trial_bind_not_found', markers, 'E0-03-跨场');
  assert.equal(hOther.runtime.calls.length, 0, '跨场错号不得派发演员');
  assert.deepEqual(await snapshot(other.root), otherBefore, '跨场错号不得写另一作品文件');

  // 5) 过期：自建临时副本里撤掉原试读卡，旧绑定来源失效；不自动换同版卡、不退回旧材料。
  const work = await readWork(workPathOf(root, continuationId));
  work.previews = work.previews.filter(item => item.previewId !== preview.previewId);
  await writeFile(workPathOf(root, continuationId), `${JSON.stringify(work, null, 2)}\n`, 'utf8');
  const beforeStale = await snapshot(root);
  const stale = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e0-03-stale', callId: 'e0-03-stale-call', scene,
  });
  assertSafeRejected(stale, h.render('writing_actor_stage', stale), 'stage_trial_bind_stale', markers, 'E0-03-过期');
  assert.equal(h.runtime.calls.length, callsBefore, '过期绑定不得派发演员');
  assert.equal(h.host.asks.length, askedBefore, '过期绑定不得追加作者问答');
  assert.deepEqual(await snapshot(root), beforeStale, '过期绑定拒绝不得写回或改接文件');

  // 原审核记录（含在途原文）与旧绑定仍在，未因失败被改写；源卡已不在，但审核记录逐字未变。
  const workAfter = await readWork(workPathOf(root, continuationId));
  assert.equal(JSON.stringify(workAfter.reviews.find(item => item.reviewId === review.reviewId)), reviewJsonBefore, '说听/在途原文/审核记录必须逐字不变');
  assert.equal(workAfter.previews.some(item => item.previewId === preview.previewId), false);
});

/* ------------------------------------------------------------------ */
/* E0-04 · 纯动作无说听仍拒绝；动作冷读独立；在途原文不变               */
/* ------------------------------------------------------------------ */
test('E0-04 纯动作无说听：动作记录与冷读独立成立，绑定首拍仍按 stage_trial_speech_missing 拒绝，在途原文与动作不变', async t => {
  const A = 'C41甲';
  const B = 'C42乙';
  const title = '并行06-E0-04-纯动作无说听';
  const root = (await createProject(t, { title })).root;
  const fullAction = 'C41拉开门';
  const halfAction = 'C41拉开';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: { [A]: [act(fullAction)], [B]: [SILENT] },
  });
  const continuationId = await beginContinuation(h.call);

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: halfAction, basis: 'B 看见 A 动作', channel: 'saw' },
  ], [B]);
  assert.equal(Object.hasOwn(next, 'speechRef'), false, '纯动作不得伪造说听引用');
  const choice = actionChoiceOf(next, 0);
  const sawRef = sawRefAt(choice, 0);

  // 纯动作：不写说听，只写动作记录与在途原文。
  const draft = await freezeDraft(h.call, { continuationId, text: draftText });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [sawRef] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  const storedReview = work.reviews.find(item => item.reviewId === review.reviewId);
  const storedPreview = work.previews.find(item => item.previewId === preview.previewId);
  assert.equal(Object.hasOwn(work.drafts.find(item => item.draftId === draft.draftId), 'stageSpeechPending'), false, '纯动作不得写待核说听');
  assert.equal(Object.hasOwn(storedPreview, 'stageSpeech'), false, '纯动作不得生成版本说听');
  assert.equal(Object.hasOwn(storedReview, 'stageSpeech'), false);
  assert.deepEqual(storedReview.trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [{ holder: B, fragment: halfAction }] }],
  });
  assert.deepEqual(storedReview.trialInflight, { quote, offset: draftText.indexOf(quote) });
  assert.equal(typeof storedPreview.trialActionsSha256, 'string', '有动作记录时试读卡应存动作摘要');
  assert.equal(typeof storedPreview.trialInflightSha256, 'string', '有在途原文时试读卡应存校验值');
  const storedReviewJson = JSON.stringify(storedReview);
  const storedPreviewJson = JSON.stringify(storedPreview);
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e0-04-bind');
  assert.equal(binding.source.previewId, preview.previewId);

  // 动作冷读独立成立；说听冷读为 missing。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E0-04-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [{ fragment: halfAction }] }, 'E0-04-B');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  assertSpeechRead(speechA, { status: 'missing', said: [], heard: [] }, 'E0-04-A');
  assertSpeechRead(speechB, { status: 'missing', said: [], heard: [] }, 'E0-04-B');

  // 旧口径仍按缺说听拒绝：零请求、不建场、不写回、不泄露动作或在途原文。
  const scene = { location: ROOM, participants: [{ holder: A, feedback: 'now' }, { holder: B, feedback: 'now' }] };
  const callsBefore = h.runtime.calls.length;
  const beforeOpen = await snapshot(root);
  const opened = await openBoundScene(h.call, { trialTaskId: binding.trialTaskId, sessionId: 'e0-04-open', callId: 'e0-04-open-call', scene });
  assertSafeRejected(opened, h.render('writing_actor_stage', opened), 'stage_trial_speech_missing', [fullAction, halfAction, quote, root, '.writing'], 'E0-04-缺说听');
  assert.equal(h.runtime.calls.length, callsBefore, '缺说听拒绝不得派发演员');
  assert.deepEqual(await snapshot(root), beforeOpen, '缺说听拒绝不得改写工作记录、绑定或在途原文');

  // 失败后已存记录与冷读仍保持原样。
  const workAfter = await readWork(workPathOf(root, continuationId));
  assert.equal(JSON.stringify(workAfter.reviews.find(item => item.reviewId === review.reviewId)), storedReviewJson, '动作记录与在途原文必须逐字不变');
  assert.equal(JSON.stringify(workAfter.previews.find(item => item.previewId === preview.previewId)), storedPreviewJson, '试读卡摘要与在途校验必须逐字不变');
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E0-04-A-after');
});

/* ------------------------------------------------------------------ */
/* E0-05 · 同字独立两次只选一次：已存投影只一条；不夹带完整动作          */
/* ------------------------------------------------------------------ */
test('E0-05 同字独立两次只选一次：已存本人投影只保留所选一条，旧字段与旧请求不变，旁观者不见完整动作', async t => {
  const A = 'C51甲';
  const B = 'C52乙';
  const title = '并行06-E0-05-同字两次只选一次';
  const root = (await createProject(t, { title })).root;
  const fullAction = '同字伸手取包';
  const halfAction = '同字伸手';
  const oldSpeech = 'C51开口';
  const quote = '窗台有灰';
  const draftText = `${fullAction}。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [mixed(oldSpeech, fullAction), act(fullAction), SILENT],
      [B]: [SILENT, SILENT, SILENT],
    },
  });
  const continuationId = await beginContinuation(h.call);

  // 两场各自独立做同字动作；两处引用不得合并。
  const scene1 = await openRegisteredScene(h.call, continuationId, [A, B]);
  const dispatch1 = await dispatchRegisteredScene(h.call, scene1.scene.sceneId, [A]);
  const candA1 = candidateOf(dispatch1, A);
  await selectCandidates(h.call, scene1.scene.sceneId, [candA1.candidateId]);
  const next1 = await nextBeat(h.call, scene1.scene.sceneId, [
    { fromCandidateId: candA1.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
    { fromCandidateId: candA1.candidateId, toHolder: B, fragment: halfAction, basis: 'B 看见 A 第一次动作', channel: 'saw', recognizedFrom: A },
  ], [B]);
  const choice1 = actionChoiceOf(next1, 0);
  const saw1 = sawRefAt(choice1, 1);

  const scene2 = await openRegisteredScene(h.call, continuationId, [A, B]);
  const dispatch2 = await dispatchRegisteredScene(h.call, scene2.scene.sceneId, [A]);
  const candA2 = candidateOf(dispatch2, A);
  await selectCandidates(h.call, scene2.scene.sceneId, [candA2.candidateId]);
  const next2 = await nextBeat(h.call, scene2.scene.sceneId, [
    { fromCandidateId: candA2.candidateId, toHolder: B, fragment: halfAction, basis: 'B 看见 A 第二次动作', channel: 'saw', recognizedFrom: A },
  ], [B]);
  const choice2 = actionChoiceOf(next2, 0);
  const saw2 = sawRefAt(choice2, 0);
  assert.notEqual(choice1.actionRef, choice2.actionRef, '两场同字动作必须各有独立引用');
  assert.notEqual(saw1, saw2, '两场同字所见必须各有独立引用');

  // 两场同字中只选第一场。
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next1.speechRef, relation: 'keep' });
  const review = await passReview(h.call, {
    continuationId, draftId: draft.draftId, trialInflight: quote,
    actionRetentions: [{ actionRef: choice1.actionRef, sawRefs: [saw1] }],
  });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.deepEqual(work.reviews.find(item => item.reviewId === review.reviewId).trialActions, {
    version: 1, entries: [{ actor: A, text: fullAction, saw: [{ holder: B, fragment: halfAction, recognizedFrom: A }] }],
  }, '只选第一场时记录只应有该一条，不因同字再合并或补第二条');
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e0-05-bind');
  assert.equal(binding.source.reviewId, review.reviewId);

  // 冷读：本人只一条 did，旁观者只一条 saw；旧说听照常。
  assertActionRead(await coldActions(root, binding.trialTaskId, A), { did: [{ text: fullAction }], saw: [] }, 'E0-05-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { did: [], saw: [{ fragment: halfAction, recognizedFrom: A }] }, 'E0-05-B');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E0-05-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E0-05-B');

  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e0-05-open', callId: 'e0-05-open-call',
    scene: roomScene([A, B]),
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e0-05-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-2);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B]);
  const expectedPrior = { [A]: priorSceneFromSpeech(speechA), [B]: priorSceneFromSpeech(speechB) };
  const presentOf = actor => [A, B].filter(name => name !== actor);
  for (const request of boundCalls) {
    const label = `E0-05-${request.actor}`;
    const packet = actorPacket(request, label);
    const baseline = expectedOldPacket({
      actor: request.actor, present: presentOf(request.actor), priorScene: expectedPrior[request.actor], perceived: [],
    });
    assertOldMessageUnchanged(request, baseline, label);
  }
  // 旁观者只被保留半段：无论 046b 还是 047，都不得收到完整动作原文。
  const packetB = packetOf(boundCalls.find(call => call.actor === B));
  assert.equal(JSON.stringify(packetB).includes(fullAction), false, '旁观者不得收到完整动作原文');
  assert.equal(JSON.stringify(packetB).includes(oldSpeech), true, '旁观者的旧听闻应保留在旧 priorScene，不因删新字段丢失');
});

/* ------------------------------------------------------------------ */
/* E0-06 · 纯旧话说听、无任何动作引用：旧版/无个人项旧请求逐字不变      */
/* ------------------------------------------------------------------ */
test('E0-06 纯旧话说听且无动作：动作读口 unknown，旧版请求与无个人项旧请求逐字不变，在途原文照旧', async t => {
  const A = 'C61甲';
  const B = 'C62乙';
  const C = 'C63丙';
  const title = '并行06-E0-06-纯旧话说听';
  const root = (await createProject(t, { title })).root;
  const oldSpeech = 'C61旧话';
  const quote = '窗台有灰';
  const draftText = `旧话稿。\n${quote}。\n`;
  const h = createEHost(t, {
    root,
    responses: {
      [A]: [speak(oldSpeech), SILENT],
      [B]: [SILENT, SILENT],
      [C]: SILENT,
    },
  });
  const continuationId = await beginContinuation(h.call);

  const oldScene = await openRegisteredScene(h.call, continuationId, [A, B]);
  const dispatched = await dispatchRegisteredScene(h.call, oldScene.scene.sceneId, [A]);
  const candA = candidateOf(dispatched, A);
  await selectCandidates(h.call, oldScene.scene.sceneId, [candA.candidateId]);
  const next = await nextBeat(h.call, oldScene.scene.sceneId, [
    { fromCandidateId: candA.candidateId, toHolder: B, fragment: oldSpeech, basis: 'B 听见 A 发言', channel: 'heard', recognizedFrom: A },
  ], [B]);
  assert.equal(typeof next.speechRef, 'string', '纯说话场应有说听引用');
  assert.equal(Object.hasOwn(next, 'actionChoices'), false, '没有动作时 next 不得给动作引用');

  // 旧版路径：不传任何动作取舍；也不催生动作读口记录。
  const draft = await freezeDraft(h.call, { continuationId, text: draftText, speechRef: next.speechRef, relation: 'keep' });
  const review = await passReview(h.call, { continuationId, draftId: draft.draftId, trialInflight: quote });
  const preview = await previewCard(h.call, { continuationId, draftId: draft.draftId });
  const work = await readWork(workPathOf(root, continuationId));
  assert.equal(Object.hasOwn(work.reviews.find(item => item.reviewId === review.reviewId), 'trialActions'), false);
  assert.equal(Object.hasOwn(work.previews.find(item => item.previewId === preview.previewId), 'trialActionsSha256'), false);
  const binding = await bindPreview(h.call, h.host, preview.previewId, 'e0-06-bind');
  assert.equal(binding.source.reviewId, review.reviewId);

  assertActionRead(await coldActions(root, binding.trialTaskId, A), { status: 'unknown' }, 'E0-06-A');
  assertActionRead(await coldActions(root, binding.trialTaskId, B), { status: 'unknown' }, 'E0-06-B');
  assertActionRead(await coldActions(root, binding.trialTaskId, C), { status: 'unknown' }, 'E0-06-C');
  const speechA = await coldSpeech(root, binding.trialTaskId, A);
  const speechB = await coldSpeech(root, binding.trialTaskId, B);
  const speechC = await coldSpeech(root, binding.trialTaskId, C);
  assertSpeechRead(speechA, { said: [{ text: oldSpeech }], heard: [] }, 'E0-06-A');
  assertSpeechRead(speechB, { said: [], heard: [{ channel: 'heard', fragment: oldSpeech, recognizedFrom: A }] }, 'E0-06-B');
  assertSpeechRead(speechC, { said: [], heard: [] }, 'E0-06-C');

  // 绑定首拍：A/B 有旧说听，C 无个人项；三人旧请求都得与 046b 基线逐字一致。
  const expectedPerceived = {
    [A]: [],
    [B]: [{ channel: 'heard', fragment: 'C61本场新话', recognizedFrom: A }],
    [C]: [],
  };
  const opened = await openBoundScene(h.call, {
    trialTaskId: binding.trialTaskId, sessionId: 'e0-06-open', callId: 'e0-06-open-call',
    scene: {
      location: ROOM,
      participants: [{ holder: A, feedback: 'now' }, { holder: B, feedback: 'now' }, { holder: C, feedback: 'now' }],
      perceptions: [
        { holder: B, channel: 'heard', fragment: 'C61本场新话', basis: 'B 本场听见 A', recognizedFrom: A },
      ],
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(opened.trialInflight, { quote, offset: draftText.indexOf(quote) }, '在途原文必须原样返回');
  const dispatchedBound = await dispatchBoundScene(h.call, opened.scene.sceneId, 'e0-06-open');
  assert.equal(dispatchedBound.ok, true, JSON.stringify(dispatchedBound));
  const boundCalls = h.runtime.calls.slice(-3);
  assert.deepEqual(boundCalls.map(call => call.actor), [A, B, C]);
  const expectedPrior = {
    [A]: priorSceneFromSpeech(speechA),
    [B]: priorSceneFromSpeech(speechB),
    [C]: priorSceneFromSpeech(speechC),
  };
  const presentOf = actor => [A, B, C].filter(name => name !== actor);
  for (const request of boundCalls) {
    const label = `E0-06-${request.actor}`;
    const packet = actorPacket(request, label);
    const baseline = expectedOldPacket({
      actor: request.actor,
      present: presentOf(request.actor),
      priorScene: expectedPrior[request.actor],
      perceived: expectedPerceived[request.actor],
    });
    assertOldMessageUnchanged(request, baseline, label);
    assert.equal(Object.hasOwn(packet, 'priorActions'), false, `${label}: 旧版/无动作场景不得出现 priorActions`);
    assert.deepEqual(packet.perceived, expectedPerceived[request.actor], `${label}: 当前 perceived 不得被替换`);
    assertNoLeaks(request, packet, ['actionChoices', 'actionRetentions', 'trialActions', 'trialInflight', quote, root, '.writing'], label);
  }
  // 无个人项的 C：材料包等于无旧话基线；A/B 的旧说听不串给 C。
  const packetC = packetOf(boundCalls.find(call => call.actor === C));
  assert.equal(Object.hasOwn(packetC, 'priorScene'), false, '无个人项者整字段省略 priorScene');
  assert.equal(JSON.stringify(packetC).includes(oldSpeech), false, '他人旧话不得给无个人项者');
  assert.equal(packetC.priorScene, undefined);
});
