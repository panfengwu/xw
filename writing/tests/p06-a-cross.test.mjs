/**
 * 并行 06 A 线：绑定试读首拍按人投递所选版动作/所见的接入、组合与端到端对照。
 *
 * 只用合成编号、临时项目、真实工具链与确定性编号运行端；不调用真实模型、演员、作品或凭据。
 * 046b 的旧说听/在途/绑定语义保持；新增只有绑定首拍收到本人的 priorActions。
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { trialActionsSha256Payload } from '../dist/application/trial-action-retention.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import {
  P01, P02, P03, P04, ROOM, X11, A32, A32_HALF, B42, B42_HALF, SAME,
  DRAFT, DRAFT_ACTION, DRAFT_SAME,
  actionChoiceFor, actorCallsOf, actorPacket, assertPlainFailure, bindCard, choiceView,
  createPluginStageHost, createProject, dispatchAndSelect, dispatchBound, freeze, nextBeat,
  openBound, openScene, packetsByActor, passReview, preview, readBoundInChild,
  review, shaText,
} from './support/p06-a-host.mjs';
import { createManualStageHost, begin, mixed, act, speak, SILENT } from './support/p05-a-host.mjs';
import { createEmptyRoot } from './support/bound-beat-fixture.mjs';
import {
  assertUnchanged, bindingPath, countFsReads, createFakeActorRuntime, draftOf, expectToolArgsError, previewOf,
  readBindingFile, readWorkFile, reviewOf, snapshot, wrapRuntime, writeWorkFile,
} from './support/trial-inflight-fixture.mjs';

const silentResponses = { [P01]: SILENT, [P02]: SILENT, [P03]: SILENT, [P04]: SILENT };

function stripPriorActions(packet) {
  const copy = structuredClone(packet);
  delete copy.priorActions;
  return copy;
}

function assertPromptWithoutPriorActions(call, baselineCall, label) {
  const packet = actorPacket(call);
  const baseline = actorPacket(baselineCall);
  delete packet.priorActions;
  assert.equal(actorPrompt(packet), actorPrompt(baseline), `${label}: 删除唯一新增字段后必须与旧请求逐字相同`);
}

function packetsOfHost(host) {
  return Object.fromEntries(actorCallsOf(host).map(call => [call.actor, call]));
}

async function coldSnapshot(root, trialTaskId, actors) {
  const backend = createNodeLocalBackend({ root });
  const service = new WritingService({
    author: {}, clock: backend.clock, ids: backend.ids, hasher: backend.hasher,
  }, { stageTrialOnly: true });
  return service.readStageTrialSceneSnapshot(
    { sessionId: 'p06-cold-snapshot', workspace: backend.workspace },
    { trialTaskId, actors },
  );
}

function assertOpenRefused(result, code, label, root, markers = []) {
  assert.equal(result?.ok, false, `${label}: 应失败：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label}: 错误码不符：${JSON.stringify(result)}`);
  assert.equal(result.action, 'open');
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
  assert.equal(Object.hasOwn(result, 'priorActions'), false, `${label}: 失败不得带动作字段`);
  assert.equal(JSON.stringify(result).includes(root), false, `${label}: 失败不得带路径`);
  for (const marker of markers) {
    assert.equal(JSON.stringify(result).includes(marker), false, `${label}: 失败不得回显 ${marker}`);
  }
}

/** 把选中动作改成一个仍然合法、所见片段仍为连续子串的新原文，并重算选中卡摘要（成对自洽改写）。 */
function rewriteActionSelfConsistently(work, previewId, reviewId, nextText) {
  const review = reviewOf(work, reviewId);
  const preview = previewOf(work, previewId);
  const versionId = preview.trialSource.versionId;
  review.trialActions.entries[0].text = nextText;
  const digest = shaText(trialActionsSha256Payload(versionId, review.trialActions));
  preview.trialActionsSha256 = digest;
  return digest;
}

async function writePairedActionChange(root, continuationId, previewId, reviewId, nextText) {
  const work = await readWorkFile(root, continuationId);
  const digest = rewriteActionSelfConsistently(work, previewId, reviewId, nextText);
  await writeWorkFile(root, continuationId, work);
  return digest;
}

/* ------------------------------------------------------------------ */
/* A1 · 插件正式注册全链路 + 独立子进程冷开 + 读盘/调用次数            */
/* ------------------------------------------------------------------ */
test('A1 插件 apply 全链路：本人动作/匿名半段所见只投本人，旧说听不变，冷子进程逐字一致', async t => {
  const fixture = await createProject(t, { title: '并行06-A1' });
  const root = fixture.root;
  const h = createPluginStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a1-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 看见 P01 伸手', channel: 'saw' },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [saw.sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a1', { hint: '纸包' });
  assert.equal(Object.hasOwn(binding, 'priorActions'), false);
  assert.equal(JSON.stringify(binding).includes(A32), false);
  const afterBind = await snapshot(root);

  // 独立 Node 子进程：从磁盘冷开绑定首拍并用生产插件 apply 路径实际 dispatch。
  // 插件正式注册默认绑定首拍并发上限为 2；子进程只唤醒两位，其余逐人对照由主进程完成。
  const child = readBoundInChild({
    root,
    trialTaskId: binding.trialTaskId,
    actors: [P01, P03, P04],
    wake: [P01, P04],
    responses: silentResponses,
    sessionId: 'p06-a1-child',
    openCallId: 'p06-a1-child-open',
    dispatchCallId: 'p06-a1-child-dispatch',
  });
  await assertUnchanged(root, afterBind, '冷子进程只读');
  assert.equal(child.open.ok, true, JSON.stringify(child.open));
  assert.equal(child.dispatch.ok, true, JSON.stringify(child.dispatch));
  assert.equal(child.dispatch.requestsSent, true);
  assert.deepEqual(child.dispatch.rows, [P01, P04]);
  assert.deepEqual(child.packets.map(item => item.actor), [P01, P04]);
  assert.equal(child.packets.length, 2, '只唤醒两位，不因无关在场者新增请求');

  // 新会话（同一临时根）再开：读盘计数与逐人材料。
  const bound = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a1-new-session' });
  const reads = countFsReads(bound.host, key => {
    if (key.endsWith('.trial.json')) return 'binding';
    if (key.endsWith(`/${continuationId}.json`)) return 'source';
    return undefined;
  });
  const opened = await openBound(bound.call, binding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' }, { holder: P04, feedback: 'now' },
  ], { callId: 'p06-a1-open' });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.deepEqual(reads.snapshot(), { binding: 1, source: 1 }, '单次 open 只读绑定与来源各一次');
  const dispatched = await dispatchBound(bound.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a1-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(dispatched.requestsSent, true);
  assert.deepEqual(reads.snapshot(), { binding: 4, source: 4 }, '成功 dispatch 三个原复核点各一次，不随人数增长');
  reads.restore();

  const calls = packetsOfHost(bound);
  assert.deepEqual(Object.keys(calls).sort(), [P01, P03, P04].sort());
  assert.equal(actorCallsOf(bound).length, 3);
  const p01 = actorPacket(calls[P01]);
  const p03 = actorPacket(calls[P03]);
  const p04 = actorPacket(calls[P04]);
  assert.deepEqual(p01.priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.deepEqual(p01.priorActions, { did: [{ text: A32 }], saw: [] });
  assert.deepEqual(p03.priorScene, { said: [], heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }] });
  assert.equal(Object.hasOwn(p03, 'priorActions'), false);
  assert.equal(Object.hasOwn(p04, 'priorScene'), false);
  assert.deepEqual(p04.priorActions, { did: [], saw: [{ fragment: A32_HALF }] });
  assert.equal(Object.hasOwn(p04.priorActions.saw[0], 'recognizedFrom'), false, '匿名所见不得补名');
  assert.equal(JSON.stringify(p04).includes(A32), false, '只见半段不得补全动作');
  assert.deepEqual(p01.perceived, []);
  assert.deepEqual(p03.perceived, []);
  assert.deepEqual(p04.perceived, []);
  for (const packet of [p01, p03, p04]) {
    assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
    assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
    assert.equal(Object.hasOwn(packet, 'ownOutward'), false);
    assert.deepEqual(packet.memories, [], '旧动作不得被改写成记忆/知识');
    assert.deepEqual(packet.relationships, [], '旧动作不得被改写成关系/情绪');
  }
  assert.equal(JSON.stringify(p01.priorScene).includes(A32), false, '旧动作不得混入旧说听');
  assert.equal(JSON.stringify(p03.priorScene).includes(A32), false, '旧动作不得混入旧说听');
  assert.equal(calls[P01].prompt, actorPrompt(p01));
  assert.equal(calls[P03].prompt, actorPrompt(p03));
  assert.equal(calls[P04].prompt, actorPrompt(p04));
  assert.equal(calls[P03].prompt.includes(A32_HALF), false, '未选所见不得投给 P03');

  // 独立进程与当前进程的最终请求逐字相同。
  const childPackets = Object.fromEntries(child.packets.map(item => [item.actor, item]));
  for (const actor of [P01, P04]) {
    assert.deepEqual(childPackets[actor].packet, actorPacket(calls[actor]), `${actor}: 冷子进程材料包一致`);
    assert.equal(childPackets[actor].prompt, calls[actor].prompt, `${actor}: 冷子进程请求逐字一致`);
  }

  // 工具回包/渲染不得回传旧动作材料；绑定文件不含旧动作字段。
  const rendered = bound.render('writing_actor_stage', dispatched);
  for (const marker of ['priorActions', A32, A32_HALF]) {
    assert.equal(JSON.stringify(dispatched).includes(marker), false, `dispatch 回包不得回传 ${marker}`);
    assert.equal(rendered.includes(marker), false, `dispatch 渲染不得回传 ${marker}`);
    assert.equal(JSON.stringify(opened).includes(marker), false, `open 回包不得回传 ${marker}`);
  }
  const bindingRecord = await readBindingFile(root, binding);
  assert.equal(JSON.stringify(bindingRecord).includes('priorActions'), false);
  assert.equal(JSON.stringify(bindingRecord).includes(A32), false);
  assert.equal(JSON.stringify(bindingRecord).includes(A32_HALF), false);
  assert.equal(JSON.stringify(reviewed).includes(A32), false);

  t.diagnostic(`P06-A1_OBS ${JSON.stringify({
    pluginApply: true,
    childColdRead: true,
    openReads: { binding: 1, source: 1 },
    dispatchReads: { binding: 3, source: 3, actors: 3 },
    actorCalls: 3,
    delivered: { P01: ['did'], P03: ['priorScene'], P04: ['saw-half'] },
    unproven: ['只证明绑定首拍材料按人投递与请求逐字一致；不证明动作完成、人物记得或演员如何反应。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A2 · 同稿同说听四版：不选/只本人/匿名旁人/再审不选 + 同版双卡/改选卡 */
/* ------------------------------------------------------------------ */
test('A2 同稿同说听四版对照：不选、只本人、选匿名旁人、再审不选；同版双卡与改选具体卡', async t => {
  const fixture = await createProject(t, { title: '并行06-A2' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P02]: act(B42), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a2-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P02, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P02], [P01, P02]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 看见 P01 伸手', channel: 'saw' },
    { fromCandidateId: candidateIds[1], toHolder: P04, fragment: B42_HALF, basis: 'P04 看见 P02 动作', channel: 'saw' },
  ], [P03, P04]);
  const own = actionChoiceFor(next, 0);
  const bystander = actionChoiceFor(next, 1);
  assert.deepEqual(next.actionChoices.map(choice => choice.selectedIndex), [0, 1]);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');

  // V0：同一稿、同一说听、不选动作。
  await passReview(h.call, continuationId, draft.draftId, undefined);
  const pv0 = await preview(h.call, continuationId, draft.draftId);
  const b0 = await bindCard(h.call, h.host, pv0.previewId, 'p06-bind-a2-v0', { hint: '纸包' });

  // V1：只选本人动作，不选任何所见；同版另出第二张卡。
  await passReview(h.call, continuationId, draft.draftId, [{ actionRef: own.actionRef, sawRefs: [] }]);
  const pv1a = await preview(h.call, continuationId, draft.draftId);
  const pv1b = await preview(h.call, continuationId, draft.draftId);
  const b1a = await bindCard(h.call, h.host, pv1a.previewId, 'p06-bind-a2-v1a', { hint: '纸包' });
  const b1b = await bindCard(h.call, h.host, pv1b.previewId, 'p06-bind-a2-v1b', { hint: '纸包' });
  assert.equal((await readBindingFile(root, b1a)).card.previewId, pv1a.previewId);
  assert.equal((await readBindingFile(root, b1b)).card.previewId, pv1b.previewId, '必须绑定明确点选的那张卡');

  // V2：选匿名旁人的动作及本人所见（P02 做、P04 只见半段且未认源）。
  await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: bystander.actionRef,
    sawRefs: [choiceView(bystander, 2).sawRef],
  }]);
  const pv2 = await preview(h.call, continuationId, draft.draftId);
  const b2 = await bindCard(h.call, h.host, pv2.previewId, 'p06-bind-a2-v2', { hint: 'SAME' });

  // V3：同稿再審，不选动作；不得继承上一审。
  await passReview(h.call, continuationId, draft.draftId, undefined);
  const pv3 = await preview(h.call, continuationId, draft.draftId);
  const b3 = await bindCard(h.call, h.host, pv3.previewId, 'p06-bind-a2-v3', { hint: '纸包' });

  const work = await readWorkFile(root, continuationId);
  const versions = [pv0, pv1a, pv2, pv3].map(item => previewOf(work, item.previewId).trialSource.versionId);
  assert.equal(new Set(versions).size, 4, '同文不同审必须是不同版本');
  assert.deepEqual([pv0, pv1a, pv2, pv3].map(item => item.draftId), [draft.draftId, draft.draftId, draft.draftId, draft.draftId]);
  assert.deepEqual([pv0, pv1a, pv2, pv3].map(item => item.draftTextSha256), versions.map(() => previewOf(work, pv1a.previewId).draftTextSha256));

  const beforeOpens = await snapshot(root);
  const open = async (binding, seed) => {
    const bh = createManualStageHost(t, { root, responses: silentResponses, sessionId: `p06-a2-${seed}` });
    const opened = await openBound(bh.call, binding.trialTaskId, [P01, P02, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
      callId: `p06-a2-${seed}-open`,
    });
    assert.equal(opened.ok, true, `${seed}: ${JSON.stringify(opened)}`);
    const dispatched = await dispatchBound(bh.call, opened.scene.sceneId, [P01, P02, P03, P04], `p06-a2-${seed}-dispatch`);
    assert.equal(dispatched.ok, true, `${seed}: ${JSON.stringify(dispatched)}`);
    assert.equal(dispatched.requestsSent, true);
    assert.equal(actorCallsOf(bh).length, 4, `${seed}: 每个收件人各一次请求`);
    assert.equal(bh.render('writing_actor_stage', dispatched).includes('priorActions'), false, `${seed}: 渲染不回传新字段`);
    return { bh, calls: packetsOfHost(bh) };
  };

  const v0 = await open(b0, 'v0');
  const v1a = await open(b1a, 'v1a');
  const v1b = await open(b1b, 'v1b');
  const v2 = await open(b2, 'v2');
  const v3 = await open(b3, 'v3');
  await assertUnchanged(root, beforeOpens, '四版绑定首拍读取与派发');

  // V0/V3：无动作记录，所有旧材料与旧请求保持原样。
  for (const actor of [P01, P02, P03, P04]) {
    assert.equal(Object.hasOwn(actorPacket(v0.calls[actor]), 'priorActions'), false, `V0 ${actor}`);
    assert.equal(Object.hasOwn(actorPacket(v3.calls[actor]), 'priorActions'), false, `V3 ${actor}`);
    assert.equal(actorPacket(v3.calls[actor]).priorScene === undefined
      ? actorPacket(v0.calls[actor]).priorScene === undefined
      : JSON.stringify(actorPacket(v3.calls[actor]).priorScene) === JSON.stringify(actorPacket(v0.calls[actor]).priorScene), true, `${actor}: 再审不选不得改旧说听`);
  }
  // 旧说听与原拍感知：每个 times 都保持 1，不因动作投递重算或去重。
  assert.deepEqual(actorPacket(v0.calls[P01]).priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.deepEqual(actorPacket(v0.calls[P03]).priorScene, {
    said: [], heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
  });
  assert.equal(Object.hasOwn(actorPacket(v0.calls[P04]), 'priorScene'), false);
  assert.equal(Object.hasOwn(actorPacket(v0.calls[P02]), 'priorScene'), false);

  // V1 只本人：P01 有 did；其他人无 priorActions；同版两张卡逐字一致。
  assert.deepEqual(actorPacket(v1a.calls[P01]).priorActions, { did: [{ text: A32 }], saw: [] });
  for (const actor of [P02, P03, P04]) {
    assert.equal(Object.hasOwn(actorPacket(v1a.calls[actor]), 'priorActions'), false, `V1 ${actor} 不应有动作`);
  }
  for (const actor of [P01, P02, P03, P04]) {
    assert.deepEqual(actorPacket(v1b.calls[actor]), actorPacket(v1a.calls[actor]), `${actor}: 同版双卡材料一致`);
    assert.equal(v1b.calls[actor].prompt, v1a.calls[actor].prompt, `${actor}: 同版双卡请求一致`);
  }
  for (const actor of [P01, P02, P03, P04]) {
    assertPromptWithoutPriorActions(v1a.calls[actor], v0.calls[actor], `V1 ${actor} 对 V0`);
  }

  // V2 选匿名旁人：P02 did、P04 只见半段且不补认源；P01/P03 仅旧说听。
  assert.deepEqual(actorPacket(v2.calls[P02]).priorActions, { did: [{ text: B42 }], saw: [] });
  assert.deepEqual(actorPacket(v2.calls[P04]).priorActions, { did: [], saw: [{ fragment: B42_HALF }] });
  assert.equal(Object.hasOwn(actorPacket(v2.calls[P04]).priorActions.saw[0], 'recognizedFrom'), false);
  for (const actor of [P01, P03]) {
    assert.equal(Object.hasOwn(actorPacket(v2.calls[actor]), 'priorActions'), false, `V2 ${actor}`);
    assert.deepEqual(actorPacket(v2.calls[actor]), actorPacket(v0.calls[actor]), `${actor}: 未选动作者请求逐字不变`);
  }
  for (const actor of [P01, P02, P03, P04]) {
    assertPromptWithoutPriorActions(v2.calls[actor], v0.calls[actor], `V2 ${actor} 对 V0`);
  }
  // V3 再审不选：同文新版，所有请求回到 V0；旧动作不继承。
  for (const actor of [P01, P02, P03, P04]) {
    assert.equal(v3.calls[actor].prompt, v0.calls[actor].prompt, `V3 ${actor}: 再审不选后与 V0 逐字相同`);
    assert.equal(v3.calls[actor].prompt.includes('priorActions'), false);
  }

  t.diagnostic(`P06-A2_OBS ${JSON.stringify({
    sameDraftVersions: 4,
    sameVersionCards: 2,
    selectedCards: { v1a: pv1a.previewId.slice(-6), v1b: pv1b.previewId.slice(-6) },
    perVersion: { v0: 'none', v1: 'self-did', v2: 'bystander-did+anonymous-saw', v3: 're-review-none' },
    callsPerVersion: 4,
    unproven: ['只证明显式取舍按版、按人、按卡生效；不判断主笔为何改选或演员如何理解动作。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A3 · 同版双卡共享摘要；改选具体卡、换版同文；另版新增不漂移          */
/* ------------------------------------------------------------------ */
test('A3 同版双卡共享整版摘要，改选具体卡与换版同文均按原卡/原版；无关新增不漂移', async t => {
  const fixture = await createProject(t, { title: '并行06-A3' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a3-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 看见 P01 伸手', channel: 'saw', recognizedFrom: P01 },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, [{ actionRef: choice.actionRef, sawRefs: [saw.sawRef] }]);
  const pvA = await preview(h.call, continuationId, draft.draftId);
  const pvB = await preview(h.call, continuationId, draft.draftId);
  const bA = await bindCard(h.call, h.host, pvA.previewId, 'p06-bind-a3-a', { hint: '纸包' });
  const bB = await bindCard(h.call, h.host, pvB.previewId, 'p06-bind-a3-b', { hint: '纸包' });
  assert.equal((await readBindingFile(root, bA)).card.previewId, pvA.previewId);
  assert.equal((await readBindingFile(root, bB)).card.previewId, pvB.previewId);

  const work0 = await readWorkFile(root, continuationId);
  const versionId = previewOf(work0, pvA.previewId).trialSource.versionId;
  assert.equal(previewOf(work0, pvB.previewId).trialSource.versionId, versionId, '同版双卡共享版本号');
  const record = reviewOf(work0, (await readWorkFile(root, continuationId)).reviews.find(item => item.trialActions !== undefined).reviewId).trialActions;
  const expectedDigest = shaText(trialActionsSha256Payload(versionId, record));
  assert.equal(previewOf(work0, pvA.previewId).trialActionsSha256, expectedDigest);
  assert.equal(previewOf(work0, pvB.previewId).trialActionsSha256, expectedDigest);
  for (const [label, binding] of [['cardA', bA], ['cardB', bB]]) {
    const read = await coldSnapshot(root, binding.trialTaskId, [P01, P03, P04]);
    assert.equal(read.ok, true, `${label}: ${JSON.stringify(read)}`);
    assert.equal(read.snapshot.actionDigest, expectedDigest, `${label}: 整版摘要与选中卡摘要同口径`);
    assert.deepEqual(read.snapshot.actors[P01].priorActions, { did: [{ text: A32 }], saw: [] });
    assert.deepEqual(read.snapshot.actors[P04].priorActions, { did: [], saw: [{ fragment: A32_HALF, recognizedFrom: P01 }] });
    assert.equal(Object.hasOwn(read.snapshot.actors[P03], 'priorActions'), false);
  }

  // 两张同版卡分别打开：动作/所见与旧说听完全一致；卡片号与展示时间不参与动作摘要。
  const open = async (binding, seed) => {
    const bh = createManualStageHost(t, { root, responses: silentResponses, sessionId: `p06-a3-${seed}` });
    const opened = await openBound(bh.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
      callId: `p06-a3-${seed}-open`,
    });
    assert.equal(opened.ok, true, `${seed}: ${JSON.stringify(opened)}`);
    const dispatched = await dispatchBound(bh.call, opened.scene.sceneId, [P01, P03, P04], `p06-a3-${seed}-dispatch`);
    assert.equal(dispatched.ok, true, `${seed}: ${JSON.stringify(dispatched)}`);
    return { bh, calls: packetsOfHost(bh) };
  };
  const openedA = await open(bA, 'card-a');
  const openedB = await open(bB, 'card-b');
  for (const actor of [P01, P03, P04]) {
    assert.deepEqual(actorPacket(openedB.calls[actor]), actorPacket(openedA.calls[actor]), `${actor}: 同版另一张卡材料一致`);
    assert.equal(openedB.calls[actor].prompt, openedA.calls[actor].prompt);
  }

  // 同一稿、同一动作再審：同文但新版本；摘要因版本 ID 不同而不同，不能拿卡号或时间代签。
  await passReview(h.call, continuationId, draft.draftId, [{ actionRef: choice.actionRef, sawRefs: [saw.sawRef] }]);
  const pvC = await preview(h.call, continuationId, draft.draftId);
  const bC = await bindCard(h.call, h.host, pvC.previewId, 'p06-bind-a3-c', { hint: '纸包' });
  const work1 = await readWorkFile(root, continuationId);
  const versionC = previewOf(work1, pvC.previewId).trialSource.versionId;
  assert.notEqual(versionC, versionId, '同文再審必须是新版本');
  assert.equal(draftOf(work1, pvC.draftId).text, draftOf(work0, pvA.draftId).text, '同文');
  const digestC = previewOf(work1, pvC.previewId).trialActionsSha256;
  assert.notEqual(digestC, expectedDigest, '相同动作在同文新版本下摘要不同');
  const readC = await coldSnapshot(root, bC.trialTaskId, [P01, P03, P04]);
  assert.equal(readC.ok, true, JSON.stringify(readC));
  assert.equal(readC.snapshot.actionDigest, digestC);
  assert.deepEqual(readC.snapshot.actors[P01].priorActions, { did: [{ text: A32 }], saw: [] });
  assert.deepEqual(readC.snapshot.actors[P04].priorActions, { did: [], saw: [{ fragment: A32_HALF, recognizedFrom: P01 }] });
  const openedC = await open(bC, 'version-c');
  for (const actor of [P01, P03, P04]) {
    assert.deepEqual(actorPacket(openedC.calls[actor]), actorPacket(openedA.calls[actor]), `${actor}: 换版同动作仍按本人读取`);
  }

  // 开场之后新增无关稿件/审核/卡：旧绑定仍按原版，不漂移、不误拒。
  const bh = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a3-unrelated' });
  const opened = await openBound(bh.call, bA.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a3-unrelated-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const unrelatedDraft = await freeze(bh.call, continuationId, '无关新版：这一段不应影响旧绑定。\n');
  const unrelatedReview = await review(bh.call, { continuationId, draftId: unrelatedDraft.draftId, verdict: 'pass', summary: '无关新版通过。' });
  assert.equal(unrelatedReview.ok, true, JSON.stringify(unrelatedReview));
  const unrelatedPreview = await preview(bh.call, continuationId, unrelatedDraft.draftId);
  assert.notEqual(unrelatedPreview.previewId, pvA.previewId);
  const beforeDispatch = await snapshot(root);
  const dispatched = await dispatchBound(bh.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a3-unrelated-dispatch');
  assert.equal(dispatched.ok, true, `无关新增不得让旧绑定漂移：${JSON.stringify(dispatched)}`);
  assert.equal(dispatched.requestsSent, true);
  await assertUnchanged(root, beforeDispatch, '无关新增后照旧派发不得写文件');
  const calls = packetsOfHost(bh);
  for (const actor of [P01, P03, P04]) {
    assert.deepEqual(actorPacket(calls[actor]), actorPacket(openedA.calls[actor]), `${actor}: 无关新增不改变旧版材料`);
  }

  t.diagnostic(`P06-A3_OBS ${JSON.stringify({
    sameVersionTwoCards: true,
    digestMatchesCard: true,
    sameTextNewVersionDigestChanged: true,
    unrelatedAfterOpen: 'no-drift',
    unproven: ['摘要只绑定版本与记录；不把卡号、展示时间或无关新稿当作签名或授权。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A4 · 两人同字：各自 did 与各自认源的 saw 不合并                      */
/* ------------------------------------------------------------------ */
test('A4 两人同字：同字动作与具名所见保留各自条目，不按字合并、不串认源', async t => {
  const fixture = await createProject(t, { title: '并行06-A4' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: act(SAME), [P02]: act(SAME), [P03]: SILENT, [P04]: speak(X11) },
    sessionId: 'p06-a4-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P02, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P02, P04], [P01, P02, P04]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: SAME, basis: 'P03 看见 P01 做了 SAME', channel: 'saw', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[1], toHolder: P03, fragment: SAME, basis: 'P03 看见 P02 做了 SAME', channel: 'saw', recognizedFrom: P02 },
  ], [P03]);
  const first = actionChoiceFor(next, 0);
  const second = actionChoiceFor(next, 1);
  assert.notEqual(first.actionRef, second.actionRef);
  assert.notEqual(choiceView(first, 0).sawRef, choiceView(second, 1).sawRef);
  const draft = await freeze(h.call, continuationId, DRAFT_SAME, next.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, [
    { actionRef: first.actionRef, sawRefs: [choiceView(first, 0).sawRef] },
    { actionRef: second.actionRef, sawRefs: [choiceView(second, 1).sawRef] },
  ]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a4', { hint: 'SAME' });

  const bound = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a4-bound' });
  const opened = await openBound(bound.call, binding.trialTaskId, [P01, P02, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a4-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchBound(bound.call, opened.scene.sceneId, [P01, P02, P03, P04], 'p06-a4-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const calls = packetsOfHost(bound);
  assert.deepEqual(actorPacket(calls[P01]).priorActions, { did: [{ text: SAME }], saw: [] });
  assert.deepEqual(actorPacket(calls[P02]).priorActions, { did: [{ text: SAME }], saw: [] });
  assert.deepEqual(actorPacket(calls[P03]).priorActions, {
    did: [],
    saw: [{ fragment: SAME, recognizedFrom: P01 }, { fragment: SAME, recognizedFrom: P02 }],
  });
  assert.equal(Object.hasOwn(actorPacket(calls[P04]), 'priorActions'), false);
  assert.deepEqual(actorPacket(calls[P04]).priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.equal(calls[P01].prompt.includes('"fragment"'), false, 'P01 不得收到任何人的所见桶');
  assert.equal(calls[P02].prompt.includes('"fragment"'), false, 'P02 不得收到任何人的所见桶');
  assert.equal(calls[P03].prompt.includes('"did": [{'), false, '只见者不得收到动作全文');
  for (const actor of [P01, P02, P03, P04]) {
    assert.equal(Object.hasOwn(actorPacket(calls[actor]), 'ownOutward'), false);
    assert.deepEqual(actorPacket(calls[actor]).perceived, []);
  }

  t.diagnostic(`P06-A4_OBS ${JSON.stringify({
    sameTextDifferentActors: true,
    p03Saw: 2,
    p03RecognizedFrom: [P01, P02],
    unproven: ['只证明同字不合并、认源不串人；不判断两人是否在演同一件事或 P03 如何理解。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A5 · 同人两次独立同字：跨两场两条记录保留                            */
/* ------------------------------------------------------------------ */
test('A5 同人两次独立同字：跨两场选出的同字动作与所见保留两条，不去重、不合并', async t => {
  const fixture = await createProject(t, { title: '并行06-A5' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: act(SAME), [P03]: SILENT, [P04]: speak(X11) },
    sessionId: 'p06-a5-stage',
  });
  const continuationId = await begin(h.call);
  const runs = [];
  for (const label of ['one', 'two']) {
    const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
    const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P04], [P01, P04]);
    const next = await nextBeat(h.call, sceneId, [
      { fromCandidateId: candidateIds[0], toHolder: P03, fragment: SAME, basis: `${label} 场 P03 看见 P01`, channel: 'saw', recognizedFrom: P01 },
    ], [P03]);
    runs.push({ label, next, choice: actionChoiceFor(next, 0) });
  }
  assert.notEqual(runs[0].choice.actionRef, runs[1].choice.actionRef, '不同场的同字动作不得共用引用');
  assert.notEqual(choiceView(runs[0].choice, 0).sawRef, choiceView(runs[1].choice, 0).sawRef);
  const draft = await freeze(h.call, continuationId, DRAFT_SAME, runs[1].next.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, runs.map(item => ({
    actionRef: item.choice.actionRef,
    sawRefs: [choiceView(item.choice, 0).sawRef],
  })));
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a5', { hint: 'SAME' });

  const bound = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a5-bound' });
  const opened = await openBound(bound.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a5-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchBound(bound.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a5-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const calls = packetsOfHost(bound);
  assert.deepEqual(actorPacket(calls[P01]).priorActions, { did: [{ text: SAME }, { text: SAME }], saw: [] });
  assert.deepEqual(actorPacket(calls[P03]).priorActions, {
    did: [],
    saw: [{ fragment: SAME, recognizedFrom: P01 }, { fragment: SAME, recognizedFrom: P01 }],
  });
  assert.equal(Object.hasOwn(actorPacket(calls[P01]), 'priorScene'), false, '仅动作项且本人没有旧话时 priorScene 仍省略');
  assert.equal(Object.hasOwn(actorPacket(calls[P03]), 'priorScene'), false);
  assert.deepEqual(actorPacket(calls[P04]).priorScene, { said: [{ text: X11, times: 1 }], heard: [] });

  t.diagnostic(`P06-A5_OBS ${JSON.stringify({
    independentSameTextActions: 2,
    didKeptTwoRows: 2,
    sawKeptTwoRows: 2,
    noPriorSceneForActionOnly: true,
    unproven: ['只证明独立同字条目不被合并；不表示两次动作在故事里一定不同或一定相同。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A6 · 本人既做又见：did 与 saw 同包分桶，互不冒充                    */
/* ------------------------------------------------------------------ */
test('A6 本人既做又见：P01 既保留自己的 did 又保留看见 P03 的 saw，不进入 perceived', async t => {
  const fixture = await createProject(t, { title: '并行06-A6' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: act(B42), [P04]: SILENT },
    sessionId: 'p06-a6-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P03], [P01, P03]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 看见 P01 伸手', channel: 'saw', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[1], toHolder: P01, fragment: B42, basis: 'P01 看见 P03 动作', channel: 'saw', recognizedFrom: P03 },
  ], [P04, P01]);
  const own = actionChoiceFor(next, 0);
  const other = actionChoiceFor(next, 1);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, [
    { actionRef: own.actionRef, sawRefs: [] },
    { actionRef: other.actionRef, sawRefs: [choiceView(other, 1).sawRef] },
  ]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a6', { hint: '纸包' });

  const bound = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a6-bound' });
  const opened = await openBound(bound.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a6-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchBound(bound.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a6-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const calls = packetsOfHost(bound);
  const p01 = actorPacket(calls[P01]);
  assert.deepEqual(p01.priorActions, {
    did: [{ text: A32 }],
    saw: [{ fragment: B42, recognizedFrom: P03 }],
  });
  assert.deepEqual(p01.priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.deepEqual(p01.perceived, [], '旧动作/所见不能冒充本场 perceived');
  assert.equal(Object.hasOwn(p01, 'ownOutward'), false, '旧动作不能进入 ownOutward');
  assert.deepEqual(actorPacket(calls[P03]).priorActions, { did: [{ text: B42 }], saw: [] });
  assert.equal(Object.hasOwn(actorPacket(calls[P04]), 'priorActions'), false, '未选的 P04 所见不得投递');
  assert.equal(calls[P01].prompt.includes(A32), true, 'P01 保留自己的动作全文');
  assert.equal(calls[P03].prompt.includes(A32), false, 'P03 不得收到 P01 动作全文');
  assert.equal(calls[P04].prompt.includes(A32), false, 'P04 未选所见，不得收到 P01 动作全文');

  t.diagnostic(`P06-A6_OBS ${JSON.stringify({
    didAndSawSamePerson: true,
    p01: { did: 1, saw: 1, perceived: 0 },
    unproven: ['只证明两个桶可同时出现且不冒充当前感知；不判断 P01 如何理解 P03 的动作。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A7 · 匿名半段、认源人不在新场、当前感知同字并存                      */
/* ------------------------------------------------------------------ */
test('A7 匿名半段与具名旧所见可同时存在；认源人不在新场仍保留原认源，当前同字感知并存', async t => {
  const fixture = await createProject(t, { title: '并行06-A7' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P02]: act(B42), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a7-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P02, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P02], [P01, P02]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 只见 P01 动作前半', channel: 'saw' },
    { fromCandidateId: candidateIds[1], toHolder: P04, fragment: B42, basis: 'P04 认出 P02 的动作', channel: 'saw', recognizedFrom: P02 },
  ], [P03, P04]);
  const first = actionChoiceFor(next, 0);
  const second = actionChoiceFor(next, 1);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, [
    { actionRef: first.actionRef, sawRefs: [choiceView(first, 1).sawRef] },
    { actionRef: second.actionRef, sawRefs: [choiceView(second, 2).sawRef] },
  ]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a7', { hint: '纸包' });

  // 新场只有 P03、P04：动作人 P01/P02（也是旧认源）均不在场；当前又看见与旧匿名半段同字的片段。
  const bound = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a7-bound' });
  const opened = await openBound(bound.call, binding.trialTaskId, [P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a7-open',
    perceptions: [{ holder: P04, channel: 'saw', fragment: A32_HALF, basis: 'P04 本场又看见同样的半段' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchBound(bound.call, opened.scene.sceneId, [P03, P04], 'p06-a7-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const calls = packetsOfHost(bound);
  const p03 = actorPacket(calls[P03]);
  const p04 = actorPacket(calls[P04]);
  assert.deepEqual(p03.priorScene, {
    said: [], heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
  });
  assert.equal(Object.hasOwn(p03, 'priorActions'), false);
  assert.equal(Object.hasOwn(p04, 'priorScene'), false);
  assert.deepEqual(p04.priorActions, {
    did: [],
    saw: [{ fragment: A32_HALF }, { fragment: B42, recognizedFrom: P02 }],
  });
  assert.equal(Object.hasOwn(p04.priorActions.saw[0], 'recognizedFrom'), false, '匿名半段不得补名');
  assert.equal(p04.priorActions.saw[1].recognizedFrom, P02, '旧具名来源保留，即使认源人不在新场');
  assert.equal(p03.priorScene.heard[0].recognizedFrom, P01, '旧听闻来源保留，即使说话人不在新场');
  assert.deepEqual(p04.perceived, [{ channel: 'saw', fragment: A32_HALF }], '当前同字感知保留，不与旧 saw 合并');
  assert.equal(p04.priorActions.saw[0].fragment, A32_HALF, '只见半段不补全');
  assert.equal(calls[P04].prompt.includes(A32), false, '匿名半段不得补成完整动作');
  assert.equal(actorCallsOf(bound).length, 2);
  assert.deepEqual(actorCallsOf(bound).map(call => call.actor).sort(), [P03, P04].sort());

  t.diagnostic(`P06-A7_OBS ${JSON.stringify({
    recognizerAbsentFromNewScene: true,
    anonymousHalfKept: true,
    currentSameTextCoexists: true,
    unproven: ['只证明旧所见/旧听闻按原认源保留且不冒充当前感知；不判断 P04 是否把两段视为同一事件。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A8 · 仅动作无旧话 / 仅旧话无动作 / 未唤醒：三桶互不补写              */
/* ------------------------------------------------------------------ */
test('A8 仅动作无旧话、仅旧话无动作与未唤醒：本人只取自己的桶，不补写不唤醒者', async t => {
  const fixture = await createProject(t, { title: '并行06-A8' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: act(A32), [P03]: speak(X11), [P04]: SILENT },
    sessionId: 'p06-a8-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P03], [P01, P03]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: A32, basis: 'P03 看见 P01 动作', channel: 'saw', recognizedFrom: P01 },
  ], [P03]);
  const choice = actionChoiceFor(next, 0);
  const draft = await freeze(h.call, continuationId, DRAFT_ACTION, next.speechRef, 'keep');
  // 只保留 P01 的动作，不选 P03 的所见；P03 只保留自己的旧话。
  await passReview(h.call, continuationId, draft.draftId, [{ actionRef: choice.actionRef, sawRefs: [] }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a8', { hint: 'A32-A33' });

  // 第一场：P03 为 later，明确只唤醒 P01；P03 不得被请求，也不得把旧话/动作补投。
  const quiet = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a8-quiet' });
  const quietOpen = await openBound(quiet.call, binding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'later' },
  ], { callId: 'p06-a8-quiet-open' });
  assert.equal(quietOpen.ok, true, JSON.stringify(quietOpen));
  const quietDispatch = await dispatchBound(quiet.call, quietOpen.scene.sceneId, [P01], 'p06-a8-quiet-dispatch');
  assert.equal(quietDispatch.ok, true, JSON.stringify(quietDispatch));
  assert.equal(quietDispatch.requestsSent, true);
  assert.deepEqual(actorCallsOf(quiet).map(call => call.actor), [P01], '未唤醒者零请求');
  const quietP01 = actorPacket(actorCallsOf(quiet)[0]);
  assert.deepEqual(quietP01.priorActions, { did: [{ text: A32 }], saw: [] });
  assert.equal(Object.hasOwn(quietP01, 'priorScene'), false, 'P01 没有旧话，priorScene 省略');
  assert.equal(actorCallsOf(quiet)[0].prompt.includes(X11), false, 'P01 不得收到 P03 的旧话');

  // 第二场：两人都 now；P03 只有旧话，P01 只有动作，彼此不补。
  const both = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a8-both' });
  const bothOpen = await openBound(both.call, binding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' },
  ], { callId: 'p06-a8-both-open' });
  assert.equal(bothOpen.ok, true, JSON.stringify(bothOpen));
  const bothDispatch = await dispatchBound(both.call, bothOpen.scene.sceneId, [P01, P03], 'p06-a8-both-dispatch');
  assert.equal(bothDispatch.ok, true, JSON.stringify(bothDispatch));
  const calls = packetsOfHost(both);
  const p01 = actorPacket(calls[P01]);
  const p03 = actorPacket(calls[P03]);
  assert.deepEqual(p01.priorActions, { did: [{ text: A32 }], saw: [] });
  assert.equal(Object.hasOwn(p01, 'priorScene'), false);
  assert.deepEqual(p03.priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.equal(Object.hasOwn(p03, 'priorActions'), false, 'P03 只保留旧话，不自动补动作或所见');
  assert.equal(calls[P01].prompt.includes('"priorScene"'), false);
  assert.equal(calls[P03].prompt.includes('"priorActions"'), false);
  assert.equal(calls[P03].prompt.includes(A32), false, '未保留的所见不得投给 P03');

  t.diagnostic(`P06-A8_OBS ${JSON.stringify({
    actionOnlyNoPriorScene: true,
    speechOnlyNoPriorActions: true,
    unawakenedCalls: 0,
    unproven: ['只证明旧说听与本人动作分桶、按人投递；不表示没有旧话的人物就没有经历或情绪。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A9 · 纯动作不得绕过缺说听旧门槛；普通续写/首章不得投 priorActions    */
/* ------------------------------------------------------------------ */
test('A9 纯动作无说听仍按 stage_trial_speech_missing 拒绝；普通与首章不投 priorActions', async t => {
  // 1) 只保留动作、没有说听：旧门槛仍拒绝绑定首拍，动作不补说听。
  const actionFixture = await createProject(t, { title: '并行06-A9-action' });
  const actionRoot = actionFixture.root;
  const ah = createManualStageHost(t, {
    root: actionRoot,
    responses: { [P01]: act(A32), [P03]: SILENT },
    sessionId: 'p06-a9-action-stage',
  });
  const actionContinuation = await begin(ah.call);
  const { sceneId } = await openScene(ah.call, actionContinuation, [P01, P03]);
  const { candidateIds } = await dispatchAndSelect(ah.call, sceneId, [P01], [P01]);
  const actionNext = await nextBeat(ah.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: A32, basis: 'P03 看见 P01 动作', channel: 'saw', recognizedFrom: P01 },
  ], [P03]);
  const actionChoice = actionChoiceFor(actionNext, 0);
  const actionDraft = await freeze(ah.call, actionContinuation, DRAFT_ACTION, undefined);
  await passReview(ah.call, actionContinuation, actionDraft.draftId, [{ actionRef: actionChoice.actionRef, sawRefs: [] }]);
  const actionPv = await preview(ah.call, actionContinuation, actionDraft.draftId);
  const actionBinding = await bindCard(ah.call, ah.host, actionPv.previewId, 'p06-bind-a9-action', { hint: 'A32-A33' });

  const refused = createManualStageHost(t, { root: actionRoot, responses: silentResponses, sessionId: 'p06-a9-refused' });
  const beforeRefused = await snapshot(actionRoot);
  const refusedOpen = await openBound(refused.call, actionBinding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' },
  ], { callId: 'p06-a9-refused-open' });
  assert.equal(refusedOpen.ok, false, JSON.stringify(refusedOpen));
  assert.equal(refusedOpen.code, 'stage_trial_speech_missing');
  assert.equal(actorCallsOf(refused).length, 0, '缺说听拒绝必须在请求前，零演员请求');
  await assertUnchanged(actionRoot, beforeRefused, '缺说听拒绝不得写文件');
  assert.equal(JSON.stringify(refusedOpen).includes(A32), false);
  assert.equal(JSON.stringify(refusedOpen).includes(actionRoot), false, '安全错误不带路径');
  assert.equal(Object.hasOwn(refusedOpen, 'requestsSent'), false, '绑定场 open 失败不在错误里造请求事实');

  // 2) 普通续写与未登记首章：注入材料夹带 priorActions 也只能被忽略。
  const normalFixture = await createProject(t, { title: '并行06-A9-normal' });
  const normalRoot = normalFixture.root;
  const loads = [];
  const injected = {
    async load({ actor }) {
      loads.push(actor);
      return {
        ok: true,
        knowledge: [{ text: `注入知识-${actor}`, acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
        relationships: [{ direction: 'incoming', person: '旁人', perception: `注入感知-${actor}` }],
        atCut: [`注入近况-${actor}`],
        priorHeard: [{ timing: '旧时点', channel: 'heard', fragment: `注入旧闻-${actor}`, from: '旁人' }],
        priorSaid: [{ timing: '旧时点', text: `注入旧话-${actor}` }],
        priorActions: { did: [{ text: `FAKE-${actor}` }], saw: [{ fragment: `FAKE-${actor}` }] },
      };
    },
  };
  const nh = createManualStageHost(t, {
    root: normalRoot,
    responses: { [P01]: SILENT, [P03]: SILENT },
    materials: injected,
    sessionId: 'p06-a9-normal',
  });
  const normalContinuation = await begin(nh.call);
  const normalOpened = await openScene(nh.call, normalContinuation, [P01, P03]);
  const normalDispatched = await nh.call('writing_actor_stage', { action: 'dispatch', sceneId: normalOpened.sceneId, wake: [P01, P03] });
  assert.equal(normalDispatched.ok, true, JSON.stringify(normalDispatched));
  // 未登记首章使用独立空目录；不能拿已登记项目冒充临时首章。
  const openingRoot = await createEmptyRoot(t, 'p06-a9-opening-');
  const oh = createManualStageHost(t, {
    root: openingRoot,
    responses: { [P01]: SILENT, [P03]: SILENT },
    materials: injected,
    sessionId: 'p06-a9-opening',
  });
  const opening = await oh.call('writing_actor_stage', {
    action: 'open',
    opening: true,
    scene: { location: ROOM, participants: [{ holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' }] },
  });
  assert.equal(opening.ok, true, JSON.stringify(opening));
  const openingDispatched = await oh.call('writing_actor_stage', { action: 'dispatch', sceneId: opening.scene.sceneId, wake: [P01, P03] });
  assert.equal(openingDispatched.ok, true, JSON.stringify(openingDispatched));
  const normalCalls = actorCallsOf(nh);
  const openingCalls = actorCallsOf(oh);
  assert.equal(normalCalls.length, 2, '普通 2 人各一次请求');
  assert.equal(openingCalls.length, 2, '首章 2 人各一次请求');
  assert.deepEqual(loads, [P01, P03, P01, P03]);
  for (const call of [...normalCalls, ...openingCalls]) {
    const packet = actorPacket(call);
    assert.equal(Object.hasOwn(packet, 'priorActions'), false, `${call.actor}: 非绑定场不得投 priorActions`);
    assert.equal(Object.hasOwn(packet, 'priorScene'), false, `${call.actor}: 非绑定场不得投 priorScene`);
    assert.equal(JSON.stringify(packet).includes('FAKE'), false, `${call.actor}: 注入的假 priorActions 不得泄漏`);
    assert.equal(JSON.stringify(packet).includes('注入知识'), true, `${call.actor}: 旧注入知识契约保持`);
  }

  t.diagnostic(`P06-A9_OBS ${JSON.stringify({
    pureActionOpen: refusedOpen.code,
    normalAndOpeningPriorActions: 0,
    oldSpeechGatePreserved: true,
    unproven: ['只证明旧缺说听门槛未被动作绕过、非绑定场不投 priorActions；不改变既有说听/前章规则。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A10 · 伪造输入拒绝；注入材料不能覆盖/伪装/删除本人动作               */
/* ------------------------------------------------------------------ */
test('A10 绑定场伪造 priorActions 一律拒绝；注入材料只补知识关系近况，不覆盖真实动作', async t => {
  const fixture = await createProject(t, { title: '并行06-A10' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a10-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 只见 P01 动作前半', channel: 'saw' },
  ], [P04]);
  const choice = actionChoiceFor(next, 0);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [choiceView(choice, 0).sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a10', { hint: '纸包' });

  // 1) 注入材料：knowledge/relationships/atCut 生效；注入的假 priorActions 不得覆盖或补写真实动作。
  const loads = [];
  const injected = {
    async load({ actor }) {
      loads.push(actor);
      return {
        ok: true,
        knowledge: [{ text: `注入知识-${actor}`, acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
        relationships: [{ direction: 'incoming', person: '旁人', perception: `注入感知-${actor}` }],
        atCut: [`注入近况-${actor}`],
        priorActions: { did: [{ text: `FAKE-${actor}` }], saw: [{ fragment: `FAKE-${actor}` }] },
      };
    },
  };
  const bh = createManualStageHost(t, {
    root,
    responses: silentResponses,
    materials: injected,
    sessionId: 'p06-a10-bound',
  });
  const opened = await openBound(bh.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a10-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchBound(bh.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a10-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(loads, [P01, P03, P04], '注入材料只在本场每人备料时合并一次');
  const calls = packetsOfHost(bh);
  for (const actor of [P01, P03, P04]) {
    const packet = actorPacket(calls[actor]);
    assert.equal(JSON.stringify(packet).includes('FAKE'), false, `${actor}: 注入假动作不得进入请求`);
    assert.equal(JSON.stringify(packet).includes(`注入知识-${actor}`), true, `${actor}: 注入知识保持`);
    assert.equal(JSON.stringify(packet).includes(`注入感知-${actor}`), true, `${actor}: 注入关系保持`);
    assert.equal(JSON.stringify(packet).includes(`注入近况-${actor}`), true, `${actor}: 注入近况保持`);
  }
  assert.deepEqual(actorPacket(calls[P01]).priorActions, { did: [{ text: A32 }], saw: [] });
  assert.equal(Object.hasOwn(actorPacket(calls[P03]), 'priorActions'), false, '真实无项者不得被注入材料补出假动作');
  assert.deepEqual(actorPacket(calls[P04]).priorActions, { did: [], saw: [{ fragment: A32_HALF }] });

  // 2) 绑定首拍伪造字段：工具参数层拒绝，零请求、不建场。
  const forged = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a10-forged' });
  const forgedScene = (extra = {}) => ({
    location: ROOM,
    participants: [{ holder: P01, feedback: 'now' }],
    ...extra,
  });
  const forgedCases = [
    ['顶层 priorActions', () => forged.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId, scene: forgedScene(),
      priorActions: { did: [{ text: A32 }], saw: [] },
    })],
    ['scene.priorActions', () => forged.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId,
      scene: forgedScene({ priorActions: { did: [{ text: A32 }], saw: [] } }),
    })],
    ['participant.priorActions', () => forged.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId,
      scene: { location: ROOM, participants: [{ holder: P01, feedback: 'now', priorActions: { did: [{ text: A32 }], saw: [] } }] },
    })],
    ['perception.priorActions', () => forged.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId,
      scene: forgedScene({ perceptions: [{ holder: P01, channel: 'saw', fragment: A32, basis: '伪造', priorActions: { did: [{ text: A32 }], saw: [] } }] }),
    })],
    ['scene.actionDigest', () => forged.call('writing_actor_stage', {
      action: 'open', trialTaskId: binding.trialTaskId,
      scene: forgedScene({ actionDigest: shaText('fake') }),
    })],
  ];
  for (const [label, run] of forgedCases) {
    await expectToolArgsError(run, label);
  }
  assert.equal(actorCallsOf(forged).length, 0, '伪造输入必须零演员请求');
  const beforeBound = await snapshot(root);
  const validOpen = await openBound(forged.call, binding.trialTaskId, [{ holder: P01, feedback: 'now' }], { callId: 'p06-a10-valid-open' });
  assert.equal(validOpen.ok, true, `伪造拒绝后真实绑定仍可用：${JSON.stringify(validOpen)}`);
  await assertUnchanged(root, beforeBound, '伪造拒绝与真实读取不得写文件');

  t.diagnostic(`P06-A10_OBS ${JSON.stringify({
    injectionPriorActionsIgnored: true,
    knowledgeRelationshipAtCutKept: true,
    forgedRejected: forgedCases.map(item => item[0]),
    unproven: ['只证明注入材料不能伪造/覆盖动作；不证明外部宿主一定不会构造其他注入路径。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A11 · 开场前损坏/冲突/原卡失效：坏记录整场拒绝，不回退旧话或普通知识 */
/* ------------------------------------------------------------------ */
test('A11 开场前单侧损坏、错摘要、同版卡冲突、原卡缺失：固定失败、零请求、零写回', async t => {
  const fixture = await createProject(t, { title: '并行06-A11' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a11-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 只见 P01 动作前半', channel: 'saw' },
  ], [P04]);
  const choice = actionChoiceFor(next, 0);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [choiceView(choice, 0).sawRef],
  }]);
  const pvA = await preview(h.call, continuationId, draft.draftId);
  const pvB = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pvA.previewId, 'p06-bind-a11', { hint: '纸包' });
  const original = await readWorkFile(root, continuationId);
  const reviewId = reviewed.reviewId;
  const versionId = previewOf(original, pvA.previewId).trialSource.versionId;

  // 健康基线：整版摘要与逐人投影都可用。
  const healthy = await coldSnapshot(root, binding.trialTaskId, [P01, P03, P04]);
  assert.equal(healthy.ok, true, JSON.stringify(healthy));
  assert.deepEqual(healthy.snapshot.actors[P04].priorActions, { did: [], saw: [{ fragment: A32_HALF }] });
  assert.equal(healthy.snapshot.actionDigest, shaText(trialActionsSha256Payload(versionId, reviewOf(original, reviewId).trialActions)));

  const cases = [
    {
      label: '审核侧单缺（卡有摘要、审核无记录）',
      code: 'stage_trial_actor_actions_partial',
      mutate: work => { delete reviewOf(work, reviewId).trialActions; },
    },
    {
      label: '卡侧单缺（审核有记录、卡无摘要）',
      code: 'stage_trial_actor_actions_partial',
      mutate: work => { delete previewOf(work, pvA.previewId).trialActionsSha256; },
    },
    {
      label: '选中卡摘要为别的合法 sha（错摘要）',
      code: 'stage_trial_actor_actions_checksum_mismatch',
      mutate: work => { previewOf(work, pvA.previewId).trialActionsSha256 = shaText('other-action-record'); },
    },
    {
      label: '同版另一张卡摘要冲突',
      code: 'stage_trial_actor_actions_card_conflict',
      mutate: work => { previewOf(work, pvB.previewId).trialActionsSha256 = shaText('other-card'); },
    },
    {
      label: '所选原卡被撤换（只剩同版另一张卡）',
      code: 'stage_trial_bind_stale',
      mutate: work => { work.previews = work.previews.filter(item => item.previewId !== pvA.previewId); },
    },
  ];

  for (const item of cases) {
    const changed = structuredClone(original);
    item.mutate(changed);
    await writeWorkFile(root, continuationId, changed);
    const before = await snapshot(root);
    const refused = createManualStageHost(t, { root, responses: silentResponses, sessionId: `p06-a11-${item.label}` });
    const result = await openBound(refused.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
      callId: `p06-a11-${item.label}-open`,
    });
    assertOpenRefused(result, item.code, item.label, root, [A32, A32_HALF, 'trialActions', 'priorActions']);
    assert.equal(actorCallsOf(refused).length, 0, `${item.label}: 坏记录不得发出任何演员请求`);
    await assertUnchanged(root, before, `${item.label}: 失败前后不得写文件`);
    await writeWorkFile(root, continuationId, structuredClone(original));
  }

  // 恢复健康后仍可正常开绑定首拍，说明失败不破坏原记录。
  const recovered = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a11-recovered' });
  const opened = await openBound(recovered.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a11-recovered-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchBound(recovered.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a11-recovered-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.deepEqual(actorPacket(packetsOfHost(recovered)[P04]).priorActions, { did: [], saw: [{ fragment: A32_HALF }] });

  t.diagnostic(`P06-A11_OBS ${JSON.stringify({
    cases: cases.map(item => ({ label: item.label, code: item.code })),
    callsOnFailure: 0,
    recovered: true,
    unproven: ['只证明开场前坏记录/坏卡/缺卡不被当作无项或换卡；不评价记录为何损坏。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A12 · 开场后单侧损坏与成对自洽变化：复核仍拒绝，发前零请求           */
/* ------------------------------------------------------------------ */
test('A12 开场后单侧损坏与成对自洽改写：旧快照仍核出变化，发前拒绝且零请求', async t => {
  const fixture = await createProject(t, { title: '并行06-A12' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a12-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 只见 P01 动作前半', channel: 'saw' },
  ], [P04]);
  const choice = actionChoiceFor(next, 0);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [choiceView(choice, 0).sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a12', { hint: '纸包' });
  const original = await readWorkFile(root, continuationId);
  const reviewId = reviewed.reviewId;
  const versionId = previewOf(original, pv.previewId).trialSource.versionId;

  // 1) 开场后单侧损坏：审核记录被删、卡摘要仍在。
  const one = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a12-single' });
  const openedOne = await openBound(one.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a12-single-open',
  });
  assert.equal(openedOne.ok, true, JSON.stringify(openedOne));
  const singleChanged = structuredClone(original);
  delete reviewOf(singleChanged, reviewId).trialActions;
  await writeWorkFile(root, continuationId, singleChanged);
  const beforeSingle = await snapshot(root);
  const singleDispatched = await dispatchBound(one.call, openedOne.scene.sceneId, [P01, P03, P04], 'p06-a12-single-dispatch');
  assert.equal(singleDispatched.ok, false, JSON.stringify(singleDispatched));
  assert.equal(singleDispatched.code, 'stage_trial_actor_actions_partial');
  assert.equal(singleDispatched.requestsSent, false, '发前复核失败必须零新增运行请求');
  assert.equal(actorCallsOf(one).length, 0);
  await assertUnchanged(root, beforeSingle, '开场后单侧损坏发前拒绝不得写文件');
  assert.equal(JSON.stringify(singleDispatched).includes(A32), false);

  // 2) 开场后成对自洽改写：动作原文与选中卡摘要一起改，B/单卡都可自洽，但旧快照仍应核出动作变化。
  await writeWorkFile(root, continuationId, structuredClone(original));
  const two = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a12-paired' });
  const openedTwo = await openBound(two.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a12-paired-open',
  });
  assert.equal(openedTwo.ok, true, JSON.stringify(openedTwo));
  const pairedChanged = structuredClone(original);
  const newDigest = rewriteActionSelfConsistently(pairedChanged, pv.previewId, reviewId, `${A32}·改`);
  assert.notEqual(newDigest, previewOf(original, pv.previewId).trialActionsSha256, '成对改写后摘要必须变化');
  await writeWorkFile(root, continuationId, pairedChanged);
  const beforePaired = await snapshot(root);
  const pairedDispatched = await dispatchBound(two.call, openedTwo.scene.sceneId, [P01, P03, P04], 'p06-a12-paired-dispatch');
  assert.equal(pairedDispatched.ok, false, JSON.stringify(pairedDispatched));
  assert.equal(pairedDispatched.code, 'stage_trial_bind_stale', '成对自洽变化只能由整版动作摘要对比发现');
  assert.equal(pairedDispatched.requestsSent, false);
  assert.equal(actorCallsOf(two).length, 0, '旧快照拒绝前不得发出请求');
  await assertUnchanged(root, beforePaired, '成对自洽变化发前拒绝不得写文件');
  assert.equal(JSON.stringify(pairedDispatched).includes(A32), false);
  assert.equal(JSON.stringify(pairedDispatched).includes(root), false);

  // 恢复原版后，重新开新场仍可读回原动作；旧场已撤换，不复用。
  await writeWorkFile(root, continuationId, structuredClone(original));
  const fresh = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a12-fresh' });
  const freshOpened = await openBound(fresh.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a12-fresh-open',
  });
  assert.equal(freshOpened.ok, true, JSON.stringify(freshOpened));
  assert.notEqual(freshOpened.scene.sceneId, openedTwo.scene.sceneId);
  const freshDispatched = await dispatchBound(fresh.call, freshOpened.scene.sceneId, [P01, P03, P04], 'p06-a12-fresh-dispatch');
  assert.equal(freshDispatched.ok, true, JSON.stringify(freshDispatched));
  assert.deepEqual(actorPacket(packetsOfHost(fresh)[P04]).priorActions, { did: [], saw: [{ fragment: A32_HALF }] });

  t.diagnostic(`P06-A12_OBS ${JSON.stringify({
    afterOpenSingleSide: { code: singleDispatched.code, requestsSent: false },
    afterOpenPaired: { code: pairedDispatched.code, requestsSent: false, actorCalls: 0 },
    oldSnapshotNotSigned: true,
    unproven: ['只证明旧快照能发现开场后的单侧/成对动作变化；不声称能发现开场前就已成对自洽的改写。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A13 · 发前最后一次复核 / 发后迟到变化 / 不重派 / 读取失败安全         */
/* ------------------------------------------------------------------ */
test('A13 发前最后复核拦截、发后迟到变化丢弃候选且不重派、读取失败安全错误', async t => {
  const fixture = await createProject(t, { title: '并行06-A13' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a13-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 只见 P01 动作前半', channel: 'saw' },
  ], [P04]);
  const choice = actionChoiceFor(next, 0);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [choiceView(choice, 0).sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a13', { hint: '纸包' });
  const original = await readWorkFile(root, continuationId);
  const reviewId = reviewed.reviewId;
  const originalDigest = previewOf(original, pv.previewId).trialActionsSha256;

  // 1) 发前最后一次复核：备料期间成对改写；初始 requireScene 已过，但进入运行端前的 revalidate 必须拦住。
  let mutatedInLoad = false;
  const lateInjection = {
    async load() {
      if (!mutatedInLoad) {
        mutatedInLoad = true;
        await writePairedActionChange(root, continuationId, pv.previewId, reviewId, `${A32}·改`);
      }
      return { ok: true, knowledge: [], relationships: [] };
    },
  };
  const lastCheck = createManualStageHost(t, {
    root,
    responses: silentResponses,
    materials: lateInjection,
    sessionId: 'p06-a13-last-check',
  });
  const openedLast = await openBound(lastCheck.call, binding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' },
  ], { callId: 'p06-a13-last-open' });
  assert.equal(openedLast.ok, true, JSON.stringify(openedLast));
  const beforeLast = await snapshot(root);
  const lastDispatched = await dispatchBound(lastCheck.call, openedLast.scene.sceneId, [P01, P03], 'p06-a13-last-dispatch');
  assert.equal(mutatedInLoad, true, '备料期间必须确实发生改写，才能证明最后复核生效');
  assert.equal(lastDispatched.ok, false, JSON.stringify(lastDispatched));
  assert.equal(lastDispatched.code, 'stage_trial_bind_stale');
  assert.equal(lastDispatched.requestsSent, false, '最后复核失败必须零请求');
  assert.equal(actorCallsOf(lastCheck).length, 0, '不得进入运行端');
  // 本次变化由测试夹具在备料时故意写入来源记录；dispatch 自身不得再写任何别的文件。
  const afterLast = await snapshot(root);
  const changedByDispatch = [...new Set([...Object.keys(beforeLast), ...Object.keys(afterLast)])]
    .filter(key => beforeLast[key] !== afterLast[key]);
  assert.deepEqual(changedByDispatch, [`.writing/work/${continuationId}.json`], '除夹具故意改写外，最后复核失败不得写回其它文件');
  assert.equal(JSON.stringify(lastDispatched).includes(A32), false);

  // 2) 发后迟到变化：请求已进入运行端并交回候选，回包后复核发现动作已变；requestsSent=true，候选丢弃，不重抽。
  await writeWorkFile(root, continuationId, structuredClone(original));
  const baseRuntime = createFakeActorRuntime({ responses: { [P01]: speak('LATE-CANDIDATE'), [P03]: SILENT } });
  let mutatedAfter = false;
  const driftingRuntime = wrapRuntime(baseRuntime, {
    afterRun: async outcome => {
      if (!mutatedAfter) {
        mutatedAfter = true;
        await writePairedActionChange(root, continuationId, pv.previewId, reviewId, `${A32}·迟到改`);
      }
      return outcome;
    },
  });
  const late = createManualStageHost(t, {
    root,
    runtime: driftingRuntime,
    sessionId: 'p06-a13-late',
  });
  const openedLate = await openBound(late.call, binding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'later' },
  ], { callId: 'p06-a13-late-open' });
  assert.equal(openedLate.ok, true, JSON.stringify(openedLate));
  const lateDispatched = await dispatchBound(late.call, openedLate.scene.sceneId, [P01], 'p06-a13-late-dispatch');
  assert.equal(mutatedAfter, true, '运行端确实已发出请求并发生迟到改写');
  assert.equal(lateDispatched.ok, false, JSON.stringify(lateDispatched));
  assert.equal(lateDispatched.code, 'stage_trial_bind_stale');
  assert.equal(lateDispatched.requestsSent, true, '已进入运行端的请求必须如实标已发');
  assert.equal(actorCallsOf(late).length, 1, '只发一次，不重抽');
  assert.equal(Object.hasOwn(lateDispatched, 'rows'), false, '迟到候选不得作为本拍结果交出');
  assert.equal(Object.hasOwn(lateDispatched, 'evidence'), false, '绑定场不交出完整证据');
  assert.equal(JSON.stringify(lateDispatched).includes('LATE-CANDIDATE'), false, '候选文本不得泄漏');
  // 已撤换的旧场再次 dispatch：不重派、零新请求。
  const again = await dispatchBound(late.call, openedLate.scene.sceneId, [P01], 'p06-a13-again');
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(again.requestsSent, false, '旧场已作废，不重派');
  assert.equal(actorCallsOf(late).length, 1, '不重抽、不补发');

  // 3) 开场后绑定文件读取失败：安全错误、零请求。
  await writeWorkFile(root, continuationId, structuredClone(original));
  const readFail = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a13-read-fail' });
  const openedRead = await openBound(readFail.call, binding.trialTaskId, [
    { holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' },
  ], { callId: 'p06-a13-read-open' });
  assert.equal(openedRead.ok, true, JSON.stringify(openedRead));
  const bpath = bindingPath(root, binding);
  const rawBinding = await readFile(bpath, 'utf8');
  await writeFile(bpath, '{', 'utf8');
  const beforeRead = await snapshot(root);
  const readDispatched = await dispatchBound(readFail.call, openedRead.scene.sceneId, [P01, P03], 'p06-a13-read-dispatch');
  assert.equal(readDispatched.ok, false, JSON.stringify(readDispatched));
  assert.equal(readDispatched.code, 'stage_trial_bind_invalid');
  assert.equal(readDispatched.requestsSent, false);
  assert.equal(actorCallsOf(readFail).length, 0);
  assert.equal(JSON.stringify(readDispatched).includes(root), false, '读取失败不得带路径');
  assert.equal(JSON.stringify(readDispatched).includes('SyntaxError'), false, '不得带原生异常');
  await assertUnchanged(root, beforeRead, '读取失败不得写文件');
  await writeFile(bpath, rawBinding, 'utf8');
  assert.equal(previewOf(await readWorkFile(root, continuationId), pv.previewId).trialActionsSha256, originalDigest);

  t.diagnostic(`P06-A13_OBS ${JSON.stringify({
    lastCheck: { blocked: true, requestsSent: false, actorCalls: 0 },
    afterDispatch: { requestsSent: true, actorCalls: 1, candidateDiscarded: true, redispatch: false },
    readFailure: readDispatched.code,
    unproven: ['只证明本场在发前/发后复核能发现变化并丢弃候选；不证明外部调度器不会另行重试。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A14 · 结果/渲染/错误/证据/卡/绑定不泄漏；时间改动不能代签；演员新话     */
/* ------------------------------------------------------------------ */
test('A14 工具回包/渲染/证据/卡/绑定不泄漏旧动作；时间改动不能代签；演员新话不等于程序泄漏', async t => {
  const fixture = await createProject(t, { title: '并行06-A14' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a14-stage',
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 只见 P01 动作前半', channel: 'saw' },
  ], [P04]);
  const choice = actionChoiceFor(next, 0);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [choiceView(choice, 0).sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p06-bind-a14', { hint: '纸包' });
  const original = await readWorkFile(root, continuationId);
  const reviewId = reviewed.reviewId;
  const originalDigest = previewOf(original, pv.previewId).trialActionsSha256;

  // 1) 静默派发：回包、渲染、证据、卡、绑定都不得带出旧动作/新字段。
  const bound = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a14-bound' });
  const opened = await openBound(bound.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a14-open',
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(Object.hasOwn(opened, 'priorActions'), false);
  assert.equal(JSON.stringify(opened).includes(A32), false);
  const dispatched = await dispatchBound(bound.call, opened.scene.sceneId, [P01, P03, P04], 'p06-a14-dispatch');
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(Object.hasOwn(dispatched, 'priorActions'), false);
  assert.equal(Object.hasOwn(dispatched, 'evidence'), false, '绑定场回包不交出完整 evidence');
  assert.equal(Object.hasOwn(dispatched, 'actionDigest'), false);
  assert.equal(JSON.stringify(dispatched).includes(A32), false);
  const renderedOpen = bound.render('writing_actor_stage', opened);
  const renderedDispatch = bound.render('writing_actor_stage', dispatched);
  for (const text of [renderedOpen, renderedDispatch]) {
    for (const marker of ['priorActions', A32, A32_HALF, 'actionDigest']) {
      assert.equal(text.includes(marker), false, `渲染不得回传 ${marker}`);
    }
  }
  const bindingRecord = await readBindingFile(root, binding);
  assert.equal(JSON.stringify(bindingRecord).includes('priorActions'), false);
  assert.equal(JSON.stringify(bindingRecord).includes(A32), false);
  const bindingBuilt = bindingPath(root, binding);
  assert.equal((await readFile(bindingBuilt, 'utf8')).includes('A32'), false, '绑定文件不含旧动作原文');
  const previewRecord = previewOf(original, pv.previewId);
  assert.equal(Object.hasOwn(previewRecord, 'trialActions'), false, '卡只存 046b 摘要，不存整表');
  assert.equal(JSON.stringify(previewRecord).includes(A32), false, '卡面不得泄漏动作原文');
  assert.equal(previewRecord.trialActionsSha256, originalDigest);
  const reviewRecord = reviewOf(original, reviewId);
  assert.equal(Object.hasOwn(reviewRecord, 'priorActions'), false);
  assert.equal(Object.hasOwn(reviewRecord, 'trialActions'), true, '046b 既有审核记录保留');
  assert.equal(JSON.stringify(reviewRecord).includes('priorActions'), false);

  // 2) 演员基于材料说出旧动作：这是演员输出，不是程序把旧动作挂回新字段。
  const talkative = createManualStageHost(t, {
    root,
    responses: { [P01]: speak('我提起 A32-A33 这件事。'), [P03]: SILENT, [P04]: SILENT },
    sessionId: 'p06-a14-talk',
  });
  const talkOpened = await openBound(talkative.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a14-talk-open',
  });
  assert.equal(talkOpened.ok, true, JSON.stringify(talkOpened));
  const talkDispatched = await dispatchBound(talkative.call, talkOpened.scene.sceneId, [P01, P03, P04], 'p06-a14-talk-dispatch');
  assert.equal(talkDispatched.ok, true, JSON.stringify(talkDispatched));
  const talkRow = talkDispatched.rows.find(row => row.actor === P01);
  assert.equal(talkRow.candidate.text, '我提起 A32-A33 这件事。', '演员自己的新话按候选保留');
  const talkP03 = talkDispatched.rows.find(row => row.actor === P03);
  assert.equal(talkP03.status, 'silent');
  assert.equal(Object.hasOwn(talkP03, 'candidate'), false, '未说者不受 P01 新话影响');
  assert.equal(Object.hasOwn(talkDispatched, 'priorActions'), false);
  assert.equal(Object.hasOwn(talkDispatched, 'evidence'), false);
  assert.equal(JSON.stringify(talkDispatched).includes('trialActions'), false, '回包不得夹带动作记录字段');
  assert.equal(JSON.stringify(talkDispatched).includes('actionDigest'), false);
  const talkRender = talkative.render('writing_actor_stage', talkDispatched);
  assert.equal(talkRender.includes('priorActions'), false);
  assert.equal(talkRender.includes('actionDigest'), false);
  assert.equal(talkRender.includes('我提起 A32-A33 这件事。'), true, '演员新话按候选正常显示');

  // 3) 开场后只改审核时间：动作/摘要一字未变，但旧快照的绑定摘要仍应核出变化，不能拿时间代签。
  const stamp = createManualStageHost(t, { root, responses: silentResponses, sessionId: 'p06-a14-stamp' });
  const stampOpened = await openBound(stamp.call, binding.trialTaskId, [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })), {
    callId: 'p06-a14-stamp-open',
  });
  assert.equal(stampOpened.ok, true, JSON.stringify(stampOpened));
  const timeChanged = structuredClone(original);
  reviewOf(timeChanged, reviewId).reviewedAt = '2030-01-01T00:00:00.000Z';
  assert.equal(previewOf(timeChanged, pv.previewId).trialActionsSha256, originalDigest, '只改时间不改动作摘要');
  await writeWorkFile(root, continuationId, timeChanged);
  const beforeTime = await snapshot(root);
  const timeDispatched = await dispatchBound(stamp.call, stampOpened.scene.sceneId, [P01, P03, P04], 'p06-a14-stamp-dispatch');
  assert.equal(timeDispatched.ok, false, JSON.stringify(timeDispatched));
  assert.equal(timeDispatched.code, 'stage_trial_bind_stale');
  assert.equal(timeDispatched.requestsSent, false, '时间改动不能代签放行');
  assert.equal(actorCallsOf(stamp).length, 0);
  await assertUnchanged(root, beforeTime, '时间改动拒绝不得写文件');
  assert.equal(JSON.stringify(timeDispatched).includes(A32), false);

  t.diagnostic(`P06-A14_OBS ${JSON.stringify({
    resultRenderEvidenceLeak: 0,
    cardBindingRecordLeak: 0,
    actorNewSpeechEchoAllowed: true,
    timestampAloneRejected: timeDispatched.code,
    unproven: ['只证明程序字段不回挂旧动作、时间改动不能代签；演员新话是否合理属于内容判断，不在本测试断言范围。'],
  })}`);
});
