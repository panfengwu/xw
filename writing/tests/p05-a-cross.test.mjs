/**
 * 并行 05 A 线：动作按版留证的接入、组合与端到端黑盒对照。
 *
 * 只用合成编号、临时项目、真实工具与确定性演员替身；不调用真实模型、演员、
 * 作品、会话、账户或外部服务。动作取舍只表示主笔在这一版明确保留了什么，
 * 不证明动作完成、人物感受、记忆、正文采用或世界后果。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { renderActionReceipt } from '../dist/adapters/desktop/action-receipt-hint.js';
import { renderActionChoices } from '../dist/adapters/desktop/action-retention.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { trialActionsSha256Payload } from '../dist/application/trial-action-retention.js';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { TRIAL_PREVIEW_CANCEL_LABEL } from '../dist/domain/continuation.js';
import {
  P01, P02, P03, P04, ROOM, bindTrial, byCardTail, byText, callerFor, createProject, expectToolArgsError,
  packetOf, readWorkFile, writeWorkFile, mutateWorkFile, workPath, previewOf, reviewOf, draftOf,
  bindingPath, readBindingFile, snapshot, assertUnchanged,
} from './support/trial-inflight-fixture.mjs';
import { createEmptyRoot } from './support/bound-beat-fixture.mjs';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import {
  SILENT, act, begin, createManualStageHost, createPluginStageHost, mixed, participants, speak,
} from './support/p05-a-host.mjs';

const X11 = 'X11';
const A32 = 'A32-A33';
const A32_HALF = 'A32';
const A33 = 'A33-A34';
const SAME = 'SAME';
const QUOTE = 'P01伸手去够柜台上的纸包';
const DRAFT = 'P01说：“X11。”\nP01伸手去够柜台上的纸包。\n';
const DRAFT_MENTION = 'P01说：“X11。”\nP01伸手去够 A32-A33。\n';
const DRAFT_ACTION = 'P01伸手去够 A32-A33。\n';
const DRAFT_SAME = '有人做了一次 SAME。\n';

const shaHex = text => createHash('sha256').update(text, 'utf8').digest('hex');
const shaText = text => `sha256:${shaHex(text)}`;
const digestOfActions = (versionId, record) => shaText(trialActionsSha256Payload(versionId, record));

function candidateOf(result, actor) {
  const row = result.rows?.find(item => item.actor === actor);
  assert.ok(row?.candidate, `缺少 ${actor} 候选：${JSON.stringify(result.rows)}`);
  return row.candidate;
}

function actionChoiceFor(next, selectedIndex = 0) {
  assert.equal(Array.isArray(next.actionChoices), true, `next 应有 actionChoices：${JSON.stringify(next)}`);
  const choice = next.actionChoices.find(item => item.selectedIndex === selectedIndex);
  assert.ok(choice, `缺少 selectedIndex=${String(selectedIndex)} 的动作引用：${JSON.stringify(next.actionChoices)}`);
  assert.match(choice.actionRef, /^act-[0-9a-f]{32}$/u);
  assert.deepEqual(Object.keys(choice).sort(), ['actionRef', 'saw', 'selectedIndex']);
  for (const saw of choice.saw) {
    assert.match(saw.sawRef, /^saw-[0-9a-f]{32}$/u);
    assert.deepEqual(Object.keys(saw).sort(), ['sawRef', 'viewIndex']);
  }
  return choice;
}

function choiceView(choice, viewIndex) {
  const view = choice.saw.find(item => item.viewIndex === viewIndex);
  assert.ok(view, `动作引用缺少 viewIndex=${String(viewIndex)}：${JSON.stringify(choice.saw)}`);
  return view;
}

function assertPlainFailure(result, code, label = '') {
  assert.equal(result?.ok, false, `${label}: 应失败：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label}: 错误码不符：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${label}: 私有错误只能有固定 code/message`);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
}

function assertUnknownActions(result, label = '') {
  assert.equal(result?.ok, true, `${label}: 旧版应可读为 unknown：${JSON.stringify(result)}`);
  assert.equal(result.action, 'read-trial-actor-actions');
  assert.equal(result.readOnly, true);
  assert.equal(result.experiencesReady, false);
  assert.equal(result.actionsPinnedAtBind, false);
  assert.equal(result.actionStatus, 'unknown');
  assert.deepEqual(result.did, []);
  assert.deepEqual(result.saw, []);
}

function assertRecordedActions(result, expected, label = '') {
  assert.equal(result?.ok, true, `${label}: 冷读应成功：${JSON.stringify(result)}`);
  assert.equal(result.action, 'read-trial-actor-actions');
  assert.equal(result.readOnly, true);
  assert.equal(result.experiencesReady, false);
  assert.equal(result.actionsPinnedAtBind, false);
  assert.equal(result.actionStatus, 'recorded');
  assert.deepEqual(result.did, expected.did ?? []);
  assert.deepEqual(result.saw, expected.saw ?? []);
  assert.deepEqual(Object.keys(result).sort(), [
    'action', 'actionStatus', 'actionsPinnedAtBind', 'actor', 'did', 'experiencesReady', 'ok', 'readOnly', 'saw', 'trialTaskId',
  ], `${label}: 冷读成功形状不得夹带引用、scope 或原文`);
}

function actorPacket(call) {
  const packet = packetOf(call);
  assert.equal(call.prompt, actorPrompt(packet), '最终请求必须逐字等于该材料包提示');
  return packet;
}

async function openScene(call, continuationId, holders, extra = {}) {
  const opened = await call('writing_actor_stage', {
    action: 'open',
    continuationId,
    scene: { location: ROOM, participants: participants(holders), ...extra },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return { opened, sceneId: opened.scene.sceneId };
}

async function dispatchAndSelect(call, sceneId, wake, actors) {
  const dispatched = await call('writing_actor_stage', { action: 'dispatch', sceneId, wake });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const candidateIds = actors.map(actor => candidateOf(dispatched, actor).candidateId);
  const selected = await call('writing_actor_stage', { action: 'select', sceneId, candidateIds });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.actor), actors);
  return { dispatched, selected, candidateIds };
}

async function nextBeat(call, sceneId, views, wake) {
  const next = await call('writing_actor_stage', { action: 'next', sceneId, views, wake });
  assert.equal(next.ok, true, JSON.stringify(next));
  return next;
}

async function freeze(call, continuationId, text, speechRef, relation = 'keep') {
  const args = {
    continuationId,
    text,
    ...(speechRef === undefined ? {} : { speechRetentions: [{ speechRef, relation }] }),
  };
  const draft = await call('writing_draft', args);
  assert.equal(draft.ok, true, JSON.stringify(draft));
  return draft;
}

async function review(call, request) {
  const result = await call('writing_review', {
    continuationId: request.continuationId,
    draftId: request.draftId,
    verdict: request.verdict ?? 'pass',
    summary: request.summary ?? '同版回读通过。',
    findings: request.findings ?? [],
    ...(request.trialInflight === undefined ? {} : { trialInflight: request.trialInflight }),
    ...(request.actionRetentions === undefined ? {} : { actionRetentions: request.actionRetentions }),
    ...(request.projectDir === undefined ? {} : { projectDir: request.projectDir }),
  }, request.options);
  return result;
}

async function passReview(call, continuationId, draftId, actionRetentions, extra = {}) {
  const reviewed = await review(call, {
    continuationId,
    draftId,
    actionRetentions,
    ...extra,
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  return reviewed;
}

async function preview(call, continuationId, draftId) {
  const result = await call('writing_preview', { continuationId, draftId });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

function chooseBindOption(options, { previewId, hint }) {
  const usable = options.filter(option => option.label !== TRIAL_PREVIEW_CANCEL_LABEL);
  const tail6 = previewId.slice(-6);
  const byTail = usable.find(option => option.label.includes(`卡尾${tail6}`));
  if (byTail !== undefined) return byTail;
  if (usable.length === 1) return usable[0];
  if (hint !== undefined) {
    const byHint = usable.filter(option => option.label.includes(hint));
    if (byHint.length === 1) return byHint[0];
  }
  return undefined;
}

/** 通过真实宿主作者问答选择指定试读卡并创建绑定任务。 */
async function bindCard(call, host, previewId, callId, { hint } = {}) {
  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-preview-bind');
    const option = chooseBindOption(question.options, { previewId, hint });
    assert.ok(option, `没有匹配的绑定选项：${JSON.stringify(question.options)}`);
    return { selected: [option.label] };
  });
  const binding = await call('writing_trial_bind', {}, { callId });
  assert.equal(binding.ok, true, `绑定失败：${JSON.stringify(binding)}`);
  return binding;
}

function versionOf(work, previewId) {
  const found = previewOf(work, previewId);
  assert.ok(found.trialSource, '试读卡应带 trialSource');
  return { preview: found, versionId: found.trialSource.versionId };
}

async function coldService(root) {
  const backend = createNodeLocalBackend({ root });
  return {
    service: new WritingService({
      author: {},
      clock: backend.clock,
      ids: backend.ids,
      hasher: backend.hasher,
    }, { stageTrialOnly: true }),
    ctx: { sessionId: 'p05-cold-reader', workspace: backend.workspace },
  };
}

async function coldActions(root, trialTaskId, actor) {
  const { service, ctx } = await coldService(root);
  return service.readStageTrialActorActions(ctx, { trialTaskId, actor });
}

async function coldSpeech(root, trialTaskId, actor) {
  const { service, ctx } = await coldService(root);
  return service.readStageTrialActorSpeech(ctx, { trialTaskId, actor });
}

/* ------------------------------------------------------------------ */
/* 独立子进程：只从临时目录读盘，不共享父进程登记器或内存。            */
/* ------------------------------------------------------------------ */
const CHILD_SCRIPT = String.raw`
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const input = JSON.parse(process.argv[1] ?? '{}');
const load = async path => import(pathToFileURL(join(input.repoRoot, path)).href);
const { createNodeLocalBackend } = await load('dist/adapters/node-local/workspace.js');
const { WritingService } = await load('dist/application/writing-service.js');
const backend = createNodeLocalBackend({ root: input.root });
const service = new WritingService({
  author: {}, clock: backend.clock, ids: backend.ids, hasher: backend.hasher,
}, { stageTrialOnly: true });
const reads = {};
for (const actor of input.actors) {
  reads[actor] = await service.readStageTrialActorActions(
    { sessionId: 'p05-child-reader', workspace: backend.workspace },
    { trialTaskId: input.trialTaskId, actor },
  );
}
let open = null;
if (input.open === true) {
  const { createFakeDshHost } = await load('tests/support/fake-dsh-host.mjs');
  const { apply } = await load('dist/adapters/desktop/plugin.js');
  const host = createFakeDshHost({ root: input.root });
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  apply(host.ctx, { stageTrialOnly: true });
  const exec = host.exec({ id: 'p05-child-open', session: { id: 'p05-child-open', header: { cwd: input.root } } });
  const tool = host.registered.get('writing_actor_stage');
  const result = await tool.execute({
    action: 'open',
    trialTaskId: input.trialTaskId,
    scene: { location: '栈桥', participants: input.actors.map(holder => ({ holder, feedback: 'now' })) },
  }, exec);
  open = { ok: result.ok, code: typeof result.code === 'string' ? result.code : null };
  for (const dispose of host.disposers.splice(0).reverse()) {
    try { dispose(); } catch { /* 子进程收尾 */ }
  }
  // 不调用 host.dispose()：它会删除父进程仍在使用的临时项目根目录。
}
console.log('P05_CHILD_JSON:' + JSON.stringify({ reads, open }));
`;

function readInChild({ root, trialTaskId, actors, open = false }) {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'windir', 'PATHEXT', 'ComSpec', 'SystemDrive', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.NO_COLOR = '1';
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', CHILD_SCRIPT, JSON.stringify({ repoRoot, root, trialTaskId, actors, open })],
    { cwd: root, env, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  assert.equal(child.status, 0, `子进程只读失败：${child.stdout}\n${child.stderr}`);
  const marker = 'P05_CHILD_JSON:';
  const line = child.stdout.split(/\r?\n/u).find(item => item.startsWith(marker));
  assert.ok(line, `子进程缺少结果标记：${child.stdout}`);
  return JSON.parse(line.slice(marker.length));
}

function normalizedViews(views) {
  return views.map(view => ({
    to: view.toHolder,
    channel: view.channel,
    fragment: view.fragment,
    ...(view.recognizedFrom === undefined ? {} : { recognizedFrom: view.recognizedFrom }),
  }));
}

/* ------------------------------------------------------------------ */
/* A1 · 插件正式注册：混合动作+说听、匿名半段、旧前缀与请求、双卡、子进程 */
/* ------------------------------------------------------------------ */
test('A1 插件正式注册：混合动作与说听、匿名半段所见保留、旧请求/旧前缀不变、同版双卡与独立进程冷读', async t => {
  const fixture = await createProject(t, { title: '并行05-A1' });
  const root = fixture.root;
  const h = createPluginStageHost(t, {
    root,
    responses: {
      [P01]: mixed(X11, A32),
      [P03]: SILENT,
      [P04]: SILENT,
    },
  });
  const continuationId = await begin(h.call);
  const { opened, sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  assert.deepEqual(opened.wake, [P01, P03, P04]);
  const { dispatched, candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const p01Id = candidateIds[0];
  const views = [
    { fromCandidateId: p01Id, toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    // 只看见动作前半段，且不写认源：所见不补全，匿名不补姓名。
    { fromCandidateId: p01Id, toHolder: P04, fragment: A32_HALF, basis: 'P04 看见 P01 伸手', channel: 'saw' },
  ];
  const next = await nextBeat(h.call, sceneId, views, [P03, P04]);

  // 045 旧回执只核当拍，仍只含原键与原枚举。
  assert.deepEqual(next.actionReceipt, {
    scope: 'stage_next_only',
    fromBeat: 1,
    toBeat: 2,
    unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  assert.equal(Object.keys(next.actionReceipt).length, 5);
  assert.equal(next.rows.find(row => row.actor === P03)?.status, 'silent');
  assert.equal(next.rows.find(row => row.actor === P04)?.status, 'silent');
  assert.equal(typeof next.speechRef, 'string');

  // 动作引用只含选用号、视图号与真实短引用，不夹带姓名、原文、holder、片段。
  assert.equal(next.actionChoices.length, 1);
  const choice = actionChoiceFor(next, 0);
  const viewChoice = choiceView(choice, 1);
  assert.equal(JSON.stringify(next.actionChoices).includes(P01), false);
  assert.equal(JSON.stringify(next.actionChoices).includes(P04), false);
  assert.equal(JSON.stringify(next.actionChoices).includes(A32), false);
  assert.equal(JSON.stringify(next.actionChoices).includes(A32_HALF), false);
  assert.equal(choice.saw.length, 1);

  // 旧 045 最终逐人请求与调用次数不变：dispatch 1 次 + next 2 次，材料包逐字一致。
  assert.equal(h.actorCalls.length, 3);
  const calls = Object.fromEntries(h.actorCalls.map(call => [call.actor, call]));
  assert.deepEqual(Object.keys(calls).sort(), [P01, P03, P04].sort());
  const p01Packet = actorPacket(calls[P01]);
  const p03Packet = actorPacket(calls[P03]);
  const p04Packet = actorPacket(calls[P04]);
  assert.deepEqual(p03Packet.perceived, [{ channel: 'heard', fragment: X11, recognizedFrom: P01 }]);
  assert.deepEqual(p04Packet.perceived, [{ channel: 'saw', fragment: A32_HALF }], 'P04 只见半段，匿名不补名');
  assert.equal(JSON.stringify(p01Packet).includes('actionChoices'), false);
  assert.equal(h.actorCalls.some(call => call.prompt.includes(choice.actionRef)), false, '引用不得投给演员');

  // 旧展示前缀逐字保留；新段只追加在其后，且新段不显示姓名/原文/内部下标。
  const withoutChoices = { ...next };
  delete withoutChoices.actionChoices;
  const renderedOld = h.render('writing_actor_stage', withoutChoices);
  const rendered = h.render('writing_actor_stage', next);
  const oldHint = renderActionReceipt(next);
  const newHint = renderActionChoices(next);
  assert.equal(typeof oldHint, 'string');
  assert.equal(typeof newHint, 'string');
  assert.ok(rendered.startsWith(renderedOld), '旧展示前缀必须逐字保留');
  assert.ok(rendered.includes(oldHint));
  assert.ok(rendered.includes(newHint));
  assert.ok(newHint.includes('本版可选动作'));
  assert.ok(newHint.includes('writing_review.actionRetentions'));
  assert.ok(newHint.includes(choice.actionRef), '新段应给出可复制的动作短引用');
  assert.ok(newHint.includes(viewChoice.sawRef), '新段应给出可复制的视图短引用');
  assert.equal(newHint.includes('动作交接'), false, 'E 只返回新段，旧段由原渲染器保留');
  assert.equal(renderActionChoices(withoutChoices), undefined, '旧 045 回执不产生新段');
  for (const marker of [P01, P03, P04, X11, A32, A32_HALF, 'selectedIndex', 'viewIndex']) {
    assert.equal(newHint.includes(marker), false, `新段不得出现 ${marker}`);
  }

  // 同稿审核同时带在途原文与动作取舍；回包不夹带动作原文、引用或新字段。
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [viewChoice.sawRef],
  }], { trialInflight: QUOTE });
  assert.equal(Object.hasOwn(reviewed, 'trialActions'), false);
  assert.equal(Object.hasOwn(reviewed, 'trialActionsSha256'), false);
  assert.equal(Object.hasOwn(reviewed, 'text'), false);
  assert.equal(JSON.stringify(reviewed).includes(A32), false);

  // 同版双卡：每张卡都带相同动作摘要；只有审核存 trialActions。
  const first = await preview(h.call, continuationId, draft.draftId);
  const second = await preview(h.call, continuationId, draft.draftId);
  assert.notEqual(first.previewId, second.previewId);
  assert.equal(Object.hasOwn(first, 'trialActionsSha256'), false);
  assert.equal(Object.hasOwn(second, 'trialActionsSha256'), false);
  const work = await readWorkFile(root, continuationId);
  const reviewRecord = reviewOf(work, reviewed.reviewId);
  assert.deepEqual(reviewRecord.trialActions, {
    version: 1,
    entries: [{ actor: P01, text: A32, saw: [{ holder: P04, fragment: A32_HALF }] }],
  });
  assert.equal(Object.hasOwn(reviewRecord, 'trialActionsSha256'), false);
  const firstRecord = previewOf(work, first.previewId);
  const secondRecord = previewOf(work, second.previewId);
  const firstVersion = versionOf(work, first.previewId);
  const secondVersion = versionOf(work, second.previewId);
  assert.equal(firstVersion.versionId, secondVersion.versionId);
  const expectedDigest = digestOfActions(firstVersion.versionId, reviewRecord.trialActions);
  assert.equal(firstRecord.trialActionsSha256, expectedDigest);
  assert.equal(secondRecord.trialActionsSha256, expectedDigest);
  assert.equal(Object.hasOwn(firstRecord, 'trialActions'), false);

  // stage 卡面只展示原正文元数据，不展示新记录或摘要。
  const meta = h.host.registered.get('writing_preview').output.presentationMeta({}, first);
  assert.ok(meta !== null && typeof meta === 'object');
  assert.equal(JSON.stringify(meta).includes('trialActions'), false);
  assert.equal(JSON.stringify(meta).includes('trialActionsSha256'), false);

  // 绑定两张同版卡中的第一张；独立 Node 进程只读动作并重开绑定首拍。
  const binding = await bindCard(h.call, h.host, first.previewId, 'p05-bind-a1', { hint: '纸包' });
  const beforeChild = await snapshot(root);
  const child = readInChild({ root, trialTaskId: binding.trialTaskId, actors: [P01, P03, P04], open: true });
  const afterChild = await snapshot(root);
  assert.deepEqual(afterChild, beforeChild, '独立进程只读不得改文件');
  assert.equal(child.open.ok, true, '该版说听已保留，旧绑定首拍仍可打开');
  assertRecordedActions(child.reads[P01], { did: [{ text: A32 }], saw: [] }, 'A1-P01');
  assertRecordedActions(child.reads[P04], { did: [], saw: [{ fragment: A32_HALF }] }, 'A1-P04');
  assertRecordedActions(child.reads[P03], { did: [], saw: [] }, 'A1-P03');
  assert.equal(JSON.stringify(child).includes(root), false);
  assert.equal(JSON.stringify(child).includes('actionChoices'), false);
  assert.equal(JSON.stringify(child).includes('trialActionsSha256'), false);
  assert.equal(child.reads[P04].saw[0].recognizedFrom, undefined, '匿名所见仍不得补名');
  assert.equal(child.reads[P04].saw[0].fragment, A32_HALF, '所见不得补成完整动作');

  // 两卡共享同一摘要，绑定哪张同一套读口；另一张也可读（不再另建绑定，只核记录）。
  assert.equal(firstRecord.trialActionsSha256, secondRecord.trialActionsSha256);
  t.diagnostic(`P05-A1_OBS ${JSON.stringify({
    receipt: next.actionReceipt,
    choice: { selectedIndex: choice.selectedIndex, saw: choice.saw.map(item => item.viewIndex) },
    oldPrefixPreserved: true,
    actorCalls: h.actorCalls.map(call => call.actor),
    versionId: firstVersion.versionId,
    digest: expectedDigest,
    read: { P01: { did: 1, saw: 0 }, P04: { did: 0, saw: 1, named: false }, P03: { did: 0, saw: 0 } },
    unproven: ['动作在旧场确实被转送且被主笔保留，不等于动作已完成、人物已记住或正文必须写成动作。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A2 · 同动作不选 / 仅本人 / 指定所见；正文提及与换版不继承            */
/* ------------------------------------------------------------------ */
test('A2 同动作不选、仅本人与指定所见三版对照；正文提及不算保留，换版不继承旧选择', async t => {
  const fixture = await createProject(t, { title: '并行05-A2' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const views = [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见 P01 动作', channel: 'saw', recognizedFrom: P01 },
  ];
  const next = await nextBeat(h.call, sceneId, views, [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);

  // 版本 1：正文提及了动作，但主笔不选；审核不写、卡无摘要、旧版读口 unknown，旧说听照常可读。
  const draft1 = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const review1 = await passReview(h.call, continuationId, draft1.draftId, undefined);
  const preview1 = await preview(h.call, continuationId, draft1.draftId);
  const work1 = await readWorkFile(root, continuationId);
  assert.equal(Object.hasOwn(reviewOf(work1, review1.reviewId), 'trialActions'), false);
  assert.equal(Object.hasOwn(previewOf(work1, preview1.previewId), 'trialActionsSha256'), false);
  const bind1 = await bindCard(h.call, h.host, preview1.previewId, 'p05-bind-a2-v1', { hint: 'A32-A33' });
  assertUnknownActions(await coldActions(root, bind1.trialTaskId, P01), 'A2-v1-P01');
  assertUnknownActions(await coldActions(root, bind1.trialTaskId, P04), 'A2-v1-P04');
  const speech1 = await coldSpeech(root, bind1.trialTaskId, P01);
  assert.equal(speech1.ok, true, JSON.stringify(speech1));
  assert.equal(speech1.speechStatus, 'recorded', '旧版回退仍能读旧说听');
  assert.equal(speech1.speechPartial, false);

  // 版本 2：只选本人；同一动作引用仍可用，不消费。
  const draft2 = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const review2 = await passReview(h.call, continuationId, draft2.draftId, [{ actionRef: choice.actionRef, sawRefs: [] }]);
  const preview2 = await preview(h.call, continuationId, draft2.draftId);
  const work2 = await readWorkFile(root, continuationId);
  assert.deepEqual(reviewOf(work2, review2.reviewId).trialActions, {
    version: 1,
    entries: [{ actor: P01, text: A32, saw: [] }],
  });
  const bind2 = await bindCard(h.call, h.host, preview2.previewId, 'p05-bind-a2-v2', { hint: '纸包' });
  assertRecordedActions(await coldActions(root, bind2.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A2-v2-P01');
  assertRecordedActions(await coldActions(root, bind2.trialTaskId, P04), { did: [], saw: [] }, 'A2-v2-P04');
  assertRecordedActions(await coldActions(root, bind2.trialTaskId, P03), { did: [], saw: [] }, 'A2-v2-P03');

  // 版本 3：同一引用另选具名旁观者；同字同文但新稿新审，摘要随 versionId 变化。
  const draft3 = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const review3 = await passReview(h.call, continuationId, draft3.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [saw.sawRef],
  }]);
  const preview3 = await preview(h.call, continuationId, draft3.draftId);
  const work3 = await readWorkFile(root, continuationId);
  assert.deepEqual(reviewOf(work3, review3.reviewId).trialActions, {
    version: 1,
    entries: [{ actor: P01, text: A32, saw: [{ holder: P04, fragment: A32, recognizedFrom: P01 }] }],
  });
  const bind3 = await bindCard(h.call, h.host, preview3.previewId, 'p05-bind-a2-v3', { hint: 'A32-A33' });
  assertRecordedActions(await coldActions(root, bind3.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A2-v3-P01');
  assertRecordedActions(await coldActions(root, bind3.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A2-v3-P04');
  assertRecordedActions(await coldActions(root, bind3.trialTaskId, P03), { did: [], saw: [] }, 'A2-v3-P03');

  // 版本 4：同文本、新稿新审，不传动作取舍；旧版不继承，版本 3 仍保持自己的记录。
  const draft4 = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const review4 = await passReview(h.call, continuationId, draft4.draftId, undefined);
  const preview4 = await preview(h.call, continuationId, draft4.draftId);
  const work4 = await readWorkFile(root, continuationId);
  assert.equal(Object.hasOwn(reviewOf(work4, review4.reviewId), 'trialActions'), false);
  assert.equal(Object.hasOwn(previewOf(work4, preview4.previewId), 'trialActionsSha256'), false);
  const bind4 = await bindCard(h.call, h.host, preview4.previewId, 'p05-bind-a2-v4', { hint: 'A32-A33' });
  assertUnknownActions(await coldActions(root, bind4.trialTaskId, P04), 'A2-v4-P04');
  assertRecordedActions(await coldActions(root, bind3.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A2-old-v3');
  assert.notEqual(versionOf(work4, preview3.previewId).versionId, versionOf(work4, preview4.previewId).versionId);

  t.diagnostic(`P05-A2_OBS ${JSON.stringify({
    versions: [1, 2, 3, 4].map(index => ({ index, actionStatus: [1, 4].includes(index) ? 'unknown' : 'recorded' })),
    draftMentionsAction: DRAFT_MENTION.includes(A32),
    noSelectionNotAutomatic: true,
    sameRefReused: true,
    changedVersionDoesNotInherit: true,
    unproven: ['正文提到动作不等于主笔保留；换版不继承旧选择。只证明记录内容与冷读结果。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A3 · 纯动作无说听：内部动作冷读独立成立，绑定首拍仍按缺说听拒绝      */
/* ------------------------------------------------------------------ */
test('A3 纯动作无说听：内部动作冷读独立成立，旧绑定首拍仍按 stage_trial_speech_missing 拒绝，不伪造说听', async t => {
  const fixture = await createProject(t, { title: '并行05-A3' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: act(A32), [P03]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const views = [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: A32_HALF, basis: 'P03 看见 P01 动作', channel: 'saw' },
  ];
  const next = await nextBeat(h.call, sceneId, views, [P03]);
  assert.equal(Object.hasOwn(next, 'speechRef'), false, '纯动作不得伪造说听引用');
  assert.deepEqual(next.actionReceipt, {
    scope: 'stage_next_only',
    fromBeat: 1,
    toBeat: 2,
    unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] }],
  });
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 0);

  // 只留本人动作：不选 P03 的所见；动作冷读与说听完全无关。
  const draft = await freeze(h.call, continuationId, DRAFT_ACTION, undefined);
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [],
  }]);
  const previewResult = await preview(h.call, continuationId, draft.draftId);
  const work = await readWorkFile(root, continuationId);
  assert.equal(Object.hasOwn(draftOf(work, draft.draftId), 'stageSpeechPending'), false, '纯动作不得写待核说听');
  assert.equal(Object.hasOwn(previewOf(work, previewResult.previewId), 'stageSpeech'), false, '纯动作不得生成版本说听');
  assert.equal(Object.hasOwn(reviewOf(work, reviewed.reviewId), 'stageSpeech'), false);
  assert.deepEqual(reviewOf(work, reviewed.reviewId).trialActions, {
    version: 1,
    entries: [{ actor: P01, text: A32, saw: [] }],
  });
  const version = versionOf(work, previewResult.previewId);
  assert.equal(previewOf(work, previewResult.previewId).trialActionsSha256, digestOfActions(version.versionId, reviewOf(work, reviewed.reviewId).trialActions));

  const binding = await bindCard(h.call, h.host, previewResult.previewId, 'p05-bind-a3', { hint: 'A32-A33' });
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A3-P01');
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P03), { did: [], saw: [] }, 'A3-P03');

  // 独立进程重开旧绑定首拍：本版没有说听，旧口径仍按 stage_trial_speech_missing 拒绝。
  const beforeChild = await snapshot(root);
  const child = readInChild({ root, trialTaskId: binding.trialTaskId, actors: [P01, P03], open: true });
  const afterChild = await snapshot(root);
  assert.deepEqual(afterChild, beforeChild, '子进程只读不得改文件');
  assert.equal(child.open.ok, false, '纯动作版不得因动作被保留就放开绑定首拍');
  assert.equal(child.open.code, 'stage_trial_speech_missing');
  assertRecordedActions(child.reads[P01], { did: [{ text: A32 }], saw: [] }, 'A3-child-P01');
  assertRecordedActions(child.reads[P03], { did: [], saw: [] }, 'A3-child-P03');
  assert.equal(JSON.stringify(child).includes('stageSpeech'), false);

  // 即使 P03 确实被转送并可被选，未选所见不自动补；这里同时确认动作冷读不依赖说听。
  assert.equal(JSON.stringify(work.reviews).includes('stageSpeechPending'), false);
  t.diagnostic(`P05-A3_OBS ${JSON.stringify({
    receipt: next.actionReceipt,
    speechFabricated: false,
    actionReadIndependent: true,
    bindOpen: child.open,
    records: { P01: { did: 1, saw: 0 }, P03: { did: 0, saw: 0 } },
    unproven: ['只证明动作版块可不依赖说听；绑定首拍仍按旧规则缺说听拒绝，不证明动作完成或人物经历就绪。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A4 · 只转话、未唤醒与未核：本人动作可留，但无可见项                */
/* ------------------------------------------------------------------ */
test('A4 只转话、未唤醒与未核请求：动作本人仍可选，未经核实的所见一律不补', async t => {
  async function setupCase({ label, unverified = false, unawakened = false }) {
    const fixture = await createProject(t, { title: `并行05-A4-${label}` });
    const responses = { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT };
    const base = createFakeActorRuntime({ responses });
    let p04Calls = 0;
    const runtime = unverified
      ? {
        calls: base.calls,
        preflight: input => base.preflight(input),
        async run(request) {
          const outcome = await base.run(request);
          if (request.actor === P04) {
            p04Calls += 1;
            if (outcome.status === 'candidate') {
              return { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } };
            }
          }
          return outcome;
        },
      }
      : undefined;
    const h = createManualStageHost(t, {
      root: fixture.root,
      responses,
      ...(runtime === undefined ? {} : { runtime }),
    });
    const continuationId = await begin(h.call);
    const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
    const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
    const views = [
      { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
      ...(label === 'only-talk' ? [] : [{
        fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04 看见 P01 伸手', channel: 'saw',
      }]),
    ];
    const next = await nextBeat(h.call, sceneId, views, unawakened ? [P03] : [P03, P04]);
    return { fixture, root: fixture.root, h, continuationId, next, p04Calls: () => p04Calls };
  }

  // 1) 只转话：P03 只听见，动作无可见项，P01 本人仍可选。
  const onlyTalk = await setupCase({ label: 'only-talk' });
  assert.deepEqual(onlyTalk.next.actionReceipt.items, [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [] },
  ]);
  assert.equal(onlyTalk.next.actionChoices.length, 1);
  assert.deepEqual(onlyTalk.next.actionChoices[0].saw, []);
  assert.equal(onlyTalk.next.rows.find(row => row.actor === P03)?.status, 'silent');

  // 2) 未唤醒：P04 收到了转送但本拍没有实际请求，回执只能是 unknown，不能列作可选视图。
  const unawakened = await setupCase({ label: 'unawakened', unawakened: true });
  assert.deepEqual(unawakened.next.actionReceipt.items, [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'unknown' }] },
  ]);
  assert.deepEqual(unawakened.next.actionChoices[0].saw, []);
  assert.deepEqual(unawakened.next.rows.map(row => row.actor), [P03]);
  assert.equal(unawakened.next.actionChoices.length, 1);

  // 3) 请求未核：P04 确实沉默收到材料，但请求未核；不能拿“实际有材料”或沉默代签。
  const unverified = await setupCase({ label: 'unverified', unverified: true });
  assert.equal(unverified.next.rows.find(row => row.actor === P04)?.status, 'silent');
  assert.equal(unverified.next.evidence.find(item => item.actor === P04)?.requestVerified, false);
  assert.equal(unverified.p04Calls(), 1);
  assert.deepEqual(unverified.next.actionReceipt.items, [
    { selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'unknown' }] },
  ]);
  assert.deepEqual(unverified.next.actionChoices[0].saw, []);

  // 三案都可只留本人动作；未选的无可见项不自动出现。
  for (const [label, item] of [['only-talk', onlyTalk], ['unawakened', unawakened], ['unverified', unverified]]) {
    const choice = actionChoiceFor(item.next, 0);
    const draft = await freeze(item.h.call, item.continuationId, DRAFT, item.next.speechRef, 'keep');
    await passReview(item.h.call, item.continuationId, draft.draftId, [{ actionRef: choice.actionRef, sawRefs: [] }]);
    const pv = await preview(item.h.call, item.continuationId, draft.draftId);
    const binding = await bindCard(item.h.call, item.h.host, pv.previewId, `p05-bind-a4-${label}`, { hint: '纸包' });
    assertRecordedActions(await coldActions(item.root, binding.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, `A4-${label}-P01`);
    assertRecordedActions(await coldActions(item.root, binding.trialTaskId, P04), { did: [], saw: [] }, `A4-${label}-P04`);
  }

  t.diagnostic(`P05-A4_OBS ${JSON.stringify({
    onlyTalk: { actions: 1, saw: 0 },
    unawakened: { actions: 1, saw: 0, receipt: 'unknown' },
    unverified: { actions: 1, saw: 0, p04Silent: true, requestVerified: false },
    unproven: ['只证明未核/未唤醒/只转话不产生可选所见；不证明 P04 是否看见、记得或主笔应如何写。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A5 · 错人/错组/重复/伪造/跨范围：整次拒绝且不新增审核或写文件        */
/* ------------------------------------------------------------------ */
test('A5 错人错组、重复、伪造引用与跨任务/跨会话：整批拒绝且不新增审核或写文件', async t => {
  const fixture = await createProject(t, { title: '并行05-A5' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: {
      [P01]: mixed(X11, A32),
      [P02]: act(A33),
      [P03]: SILENT,
      [P04]: SILENT,
    },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P02, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P02], [P01, P02]);
  const views = [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见 P01 伸手', channel: 'saw', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[1], toHolder: P04, fragment: A33, basis: 'P04 看见 P02 动手', channel: 'saw', recognizedFrom: P02 },
  ];
  const next = await nextBeat(h.call, sceneId, views, [P03, P04]);
  const first = actionChoiceFor(next, 0);
  const second = actionChoiceFor(next, 1);
  const firstSaw = choiceView(first, 1);
  const secondSaw = choiceView(second, 2);
  assert.notEqual(first.actionRef, second.actionRef);
  assert.notEqual(firstSaw.sawRef, secondSaw.sawRef);

  const draft = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const baseArgs = {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
  };
  const forbidden = [
    ['裸伪造 actionRef', [{ actionRef: `act-${'0'.repeat(32)}`, sawRefs: [] }], 'stage_trial_actions_invalid'],
    ['跨动作偷接 sawRef（错人/错组）', [{ actionRef: first.actionRef, sawRefs: [secondSaw.sawRef] }], 'stage_trial_actions_invalid'],
    ['伪造 sawRef', [{ actionRef: first.actionRef, sawRefs: [`saw-${'f'.repeat(32)}`] }], 'stage_trial_actions_invalid'],
    ['一批混入一个坏项', [{ actionRef: first.actionRef, sawRefs: [] }, { actionRef: `act-${'a'.repeat(32)}`, sawRefs: [] }], 'stage_trial_actions_invalid'],
  ];
  const before = await snapshot(root);
  for (const [label, actionRetentions, code] of forbidden) {
    const result = await review(h.call, { ...baseArgs, actionRetentions });
    assertPlainFailure(result, code, label);
    assert.equal(JSON.stringify(result).includes(first.actionRef), false);
    assert.equal(JSON.stringify(result).includes(A32), false);
    await assertUnchanged(root, before, `${label}: 失败不得写文件`);
  }

  // 执行层与解析层：重复、夹带额外键、重复 sawRef 均在工具层拒绝。
  for (const [label, actionRetentions] of [
    ['重复 actionRef', [{ actionRef: first.actionRef, sawRefs: [] }, { actionRef: first.actionRef, sawRefs: [] }]],
    ['重复 sawRef', [{ actionRef: first.actionRef, sawRefs: [firstSaw.sawRef, firstSaw.sawRef] }]],
    ['夹带额外键', [{ actionRef: first.actionRef, sawRefs: [], text: A32 }]],
    ['夹带确认/哈希', [{ actionRef: first.actionRef, sawRefs: [firstSaw.sawRef], confirmed: true }]],
  ]) {
    await expectToolArgsError(() => h.call('writing_review', { ...baseArgs, actionRetentions }), label);
    await assertUnchanged(root, before, `${label}: 工具层拒绝不得写文件`);
  }
  await assertUnchanged(root, before, '无效引用全部拒绝后工作区应不变');

  // 跨任务：同一 D 内的引用不能挪到另一个 continuation。
  const begun2 = await h.call('writing_begin', {});
  assert.equal(begun2.ok, true);
  const other = begun2.continuationId;
  const draft2 = await freeze(h.call, other, DRAFT, undefined);
  const beforeOther = await snapshot(root);
  assertPlainFailure(await review(h.call, {
    continuationId: other,
    draftId: draft2.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    actionRetentions: [{ actionRef: first.actionRef, sawRefs: [firstSaw.sawRef] }],
  }), 'stage_trial_actions_invalid', '跨任务引用');
  await assertUnchanged(root, beforeOther, '跨任务拒绝不得写文件');

  // 跨会话：同一工作记录但不同写手会话，作用域不匹配。
  const beforeSession = await snapshot(root);
  assertPlainFailure(await review(h.call, {
    ...baseArgs,
    actionRetentions: [{ actionRef: first.actionRef, sawRefs: [firstSaw.sawRef] }],
    options: { sessionId: 'p05-other-session' },
  }), 'stage_trial_actions_invalid', '跨会话引用');
  await assertUnchanged(root, beforeSession, '跨会话拒绝不得写文件');

  // 整次失败后没有新增任何 review。
  const work = await readWorkFile(root, continuationId);
  assert.equal(work.reviews.length, 0);
  assert.equal(work.previews.length, 0);

  // 对照：同批合法项仍可成功（错项不污染合法引用）。
  const good = await review(h.call, {
    ...baseArgs,
    actionRetentions: [
      { actionRef: first.actionRef, sawRefs: [firstSaw.sawRef] },
      { actionRef: second.actionRef, sawRefs: [secondSaw.sawRef] },
    ],
  });
  assert.equal(good.ok, true, JSON.stringify(good));
  const afterGood = await readWorkFile(root, continuationId);
  assert.deepEqual(reviewOf(afterGood, good.reviewId).trialActions.entries.map(entry => entry.actor), [P01, P02]);

  t.diagnostic(`P05-A5_OBS ${JSON.stringify({
    rejected: forbidden.map(item => item[0]),
    toolRejected: ['重复 actionRef', '重复 sawRef', '夹带额外键', '夹带确认/哈希'],
    crossScope: ['跨任务', '跨会话'],
    noReviewWrittenOnFailure: true,
    validBatchStillWorks: true,
    unproven: ['只证明引用归属和范围核对严格；不判断主笔取舍意图或人物心理。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A6 · 撤场与运行后失败作废：未保存失效，已保存仍可冷读              */
/* ------------------------------------------------------------------ */
test('A6 撤场与运行后失败作废：未保存引用失效，已成功提交的记录仍可独立冷读', async t => {
  // 撤场：引用尚未保存，撤场后不能再用。
  const fixtureW = await createProject(t, { title: '并行05-A6-withdraw' });
  const withdrawHost = createManualStageHost(t, {
    root: fixtureW.root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT },
  });
  const cidW = await begin(withdrawHost.call);
  const sceneW = await openScene(withdrawHost.call, cidW, [P01, P03]);
  const selectedW = await dispatchAndSelect(withdrawHost.call, sceneW.sceneId, [P01], [P01]);
  const nextW = await nextBeat(withdrawHost.call, sceneW.sceneId, [
    { fromCandidateId: selectedW.candidateIds[0], toHolder: P03, fragment: A32_HALF, basis: 'P03 看见', channel: 'saw' },
  ], [P03]);
  const draftW = await freeze(withdrawHost.call, cidW, DRAFT, nextW.speechRef, 'keep');
  const choiceW = actionChoiceFor(nextW, 0);
  const withdrawn = await withdrawHost.call('writing_actor_stage', { action: 'withdraw', sceneId: sceneW.sceneId });
  assert.equal(withdrawn.ok, true, JSON.stringify(withdrawn));
  const beforeW = await snapshot(fixtureW.root);
  assertPlainFailure(await review(withdrawHost.call, {
    continuationId: cidW,
    draftId: draftW.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    actionRetentions: [{ actionRef: choiceW.actionRef, sawRefs: [] }],
  }), 'stage_trial_actions_invalid', '撤场后引用');
  await assertUnchanged(fixtureW.root, beforeW, '撤场后失败不得写文件');

  // 运行后失败：先保存一版成功记录，再让下一拍在发出请求后失败，检查内存引用作废而落盘记录仍可读。
  const fixture = await createProject(t, { title: '并行05-A6-fail' });
  const root = fixture.root;
  const base = createFakeActorRuntime({
    responses: {
      [P01]: [mixed(X11, A32), mixed('X12', A33)],
      [P03]: SILENT,
    },
  });
  let p03Calls = 0;
  const runtime = {
    calls: base.calls,
    preflight: input => base.preflight(input),
    async run(request) {
      if (request.actor === P03) {
        p03Calls += 1;
        if (p03Calls === 2) throw new Error('p05 simulated failure after dispatch');
      }
      return base.run(request);
    },
  };
  const h = createManualStageHost(t, { root, runtime });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03]);
  const firstBeat = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next1 = await nextBeat(h.call, sceneId, [
    { fromCandidateId: firstBeat.candidateIds[0], toHolder: P03, fragment: A32, basis: 'P03 看见', channel: 'saw', recognizedFrom: P01 },
  ], [P01, P03]);
  const choice1 = actionChoiceFor(next1, 0);
  const saw1 = choiceView(choice1, 0);
  const draft = await freeze(h.call, continuationId, DRAFT, next1.speechRef, 'keep');
  await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice1.actionRef,
    sawRefs: [saw1.sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p05-bind-a6', { hint: '纸包' });
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P04), { did: [], saw: [] }, 'A6-before-fail-P04');
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A6-before-fail-P01');
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P03), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A6-before-fail-P03');

  // 第二拍：next1 已同时开出第二拍并拿到 P01 候选；选用后让下一拍在发出 P03 请求后失败。
  const secondCandidate = candidateOf(next1, P01).candidateId;
  const secondSelected = await h.call('writing_actor_stage', { action: 'select', sceneId, candidateIds: [secondCandidate] });
  assert.equal(secondSelected.ok, true, JSON.stringify(secondSelected));
  const failed = await h.call('writing_actor_stage', {
    action: 'next',
    sceneId,
    views: [{ fromCandidateId: secondCandidate, toHolder: P03, fragment: A33, basis: 'P03 看见', channel: 'saw', recognizedFrom: P01 }],
    wake: [P03],
  });
  assert.equal(failed.ok, false, JSON.stringify(failed));
  assert.equal(failed.code, 'stage_dispatch_failed');
  assert.equal(p03Calls, 2, '第二拍确实在发出后失败，不是发前拒绝');

  // 失败后旧引用不能再用于新审核，且不写文件。
  const beforeRetry = await snapshot(root);
  assertPlainFailure(await review(h.call, {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    actionRetentions: [{ actionRef: choice1.actionRef, sawRefs: [] }],
  }), 'stage_trial_actions_invalid', '失败拍作废旧引用');
  await assertUnchanged(root, beforeRetry, '失败拍后重审不得写文件');

  // 已经成功提交的审核与卡不因内存失效而消失：独立冷读仍读到同一记录。
  const afterFail = await readWorkFile(root, continuationId);
  assert.equal(afterFail.reviews.length, 1);
  assert.equal(afterFail.previews.length, 1);
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A6-after-fail-P01');
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P03), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A6-after-fail-P03');

  t.diagnostic(`P05-A6_OBS ${JSON.stringify({
    withdrawInvalidatesUnsaved: true,
    postDispatchFailureInvalidatesUnsaved: true,
    savedRecordStillReadable: true,
    failurePreserved: { ok: failed.ok, code: failed.code },
    unproven: ['只证明场内未持久引用随撤场/失败作废；不改变旧调度、预检或迟到语义，也不证明失败原因属于人物。'],
  })}`);
});
/* ------------------------------------------------------------------ */
/* A7 · 重新审核与同文不同版：新版本不继承，旧版仍按自己的审核读        */
/* ------------------------------------------------------------------ */
test('A7 重新审核与同文不同版：显式选择不继承，旧绑定仍按原审核读动作与所见', async t => {
  const fixture = await createProject(t, { title: '并行05-A7' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见', channel: 'saw', recognizedFrom: P01 },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);

  // 同一份冻结稿；第一次审核明确保留所见。
  const draft = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const review1 = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [saw.sawRef],
  }]);
  const p1 = await preview(h.call, continuationId, draft.draftId);
  const b1 = await bindCard(h.call, h.host, p1.previewId, 'p05-bind-a7-v1', { hint: 'A32-A33' });
  assertRecordedActions(await coldActions(root, b1.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A7-v1-P04');

  // 重审同一稿但不显式给出动作取舍：新审核/新版本，没有正记录，不继承上一审。
  const review2 = await passReview(h.call, continuationId, draft.draftId, undefined);
  const p2 = await preview(h.call, continuationId, draft.draftId);
  const b2 = await bindCard(h.call, h.host, p2.previewId, 'p05-bind-a7-v2', { hint: 'A32-A33' });
  assertUnknownActions(await coldActions(root, b2.trialTaskId, P04), 'A7-v2-P04');
  assertUnknownActions(await coldActions(root, b2.trialTaskId, P01), 'A7-v2-P01');

  // 再次重审同一稿，只选本人：不得继承上一审的 P04 所见。
  const review3 = await passReview(h.call, continuationId, draft.draftId, [{ actionRef: choice.actionRef, sawRefs: [] }]);
  const p3 = await preview(h.call, continuationId, draft.draftId);
  const b3 = await bindCard(h.call, h.host, p3.previewId, 'p05-bind-a7-v3', { hint: 'A32-A33' });
  assertRecordedActions(await coldActions(root, b3.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A7-v3-P01');
  assertRecordedActions(await coldActions(root, b3.trialTaskId, P04), { did: [], saw: [] }, 'A7-v3-P04');

  // 三份审核同稿同文但不同 versionId；旧绑定仍按旧审核读，不跟着最新审核漂移。
  const work = await readWorkFile(root, continuationId);
  const v1 = versionOf(work, p1.previewId).versionId;
  const v2 = versionOf(work, p2.previewId).versionId;
  const v3 = versionOf(work, p3.previewId).versionId;
  assert.equal(new Set([v1, v2, v3]).size, 3, '同文不同审必须得到不同 versionId');
  assert.equal(Object.hasOwn(reviewOf(work, review2.reviewId), 'trialActions'), false);
  assert.equal(Object.hasOwn(previewOf(work, p2.previewId), 'trialActionsSha256'), false);
  assertRecordedActions(await coldActions(root, b1.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A7-v1-after-reviews');
  assertRecordedActions(await coldActions(root, b1.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A7-v1-P01-after-reviews');
  assert.equal(reviewOf(work, review1.reviewId).draftTextSha256, reviewOf(work, review3.reviewId).draftTextSha256);

  t.diagnostic(`P05-A7_OBS ${JSON.stringify({
    sameDraft: true,
    sameText: true,
    versions: { v1: v1.length, v2: v2.length, v3: v3.length, distinct: 3 },
    inheritance: { v1: 'seen', v2: 'unknown', v3: 'own-only' },
    oldBindingStable: true,
    unproven: ['只证明版本/审核/卡的身份与显式取舍；不推断主笔为何改选，也不把重审解释为质量变化。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A8 · 同版双卡摘要一致、同版冲突、原卡失效不换同版卡                 */
/* ------------------------------------------------------------------ */
test('A8 同版双卡共享摘要；同版摘要冲突或原卡失效时明确失败，绝不换用同版另一张卡', async t => {
  const fixture = await createProject(t, { title: '并行05-A8' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见', channel: 'saw', recognizedFrom: P01 },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);
  const draft = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [saw.sawRef],
  }]);
  const p1 = await preview(h.call, continuationId, draft.draftId);
  const p2 = await preview(h.call, continuationId, draft.draftId);
  const work0 = await readWorkFile(root, continuationId);
  const v = versionOf(work0, p1.previewId);
  const expected = digestOfActions(v.versionId, reviewOf(work0, reviewed.reviewId).trialActions);
  assert.equal(previewOf(work0, p1.previewId).trialActionsSha256, expected);
  assert.equal(previewOf(work0, p2.previewId).trialActionsSha256, expected, '同版两卡必须共享同一摘要');
  const original = structuredClone(work0);
  assert.equal(previewOf(work0, p2.previewId).trialSource.versionId, v.versionId);

  const binding = await bindCard(h.call, h.host, p1.previewId, 'p05-bind-a8', { hint: 'A32-A33' });
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A8-baseline');
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A8-baseline-P01');

  // 同版另一张卡的摘要被改成别的合法 sha：当前选中卡本身正确，也按同版冲突失败。
  const tamperedConflict = structuredClone(original);
  previewOf(tamperedConflict, p2.previewId).trialActionsSha256 = `sha256:${'b'.repeat(64)}`;
  await writeWorkFile(root, continuationId, tamperedConflict);
  const beforeRead = await snapshot(root);
  const conflict = await coldActions(root, binding.trialTaskId, P04);
  assertPlainFailure(conflict, 'stage_trial_actor_actions_card_conflict', '同版卡摘要冲突');
  assert.equal(JSON.stringify(conflict).includes(root), false);
  await assertUnchanged(root, beforeRead, '冷读冲突不得写文件');

  // 恢复后原卡仍可读；再删掉选中的原卡，保留同版另一张，绝不能换卡沿用。
  await writeWorkFile(root, continuationId, structuredClone(original));
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A8-restored');
  const removed = structuredClone(original);
  removed.previews = removed.previews.filter(item => item.previewId !== p1.previewId);
  assert.equal(removed.previews.some(item => item.previewId === p2.previewId), true, '同版另一张卡必须仍在');
  await writeWorkFile(root, continuationId, removed);
  const beforeMissing = await snapshot(root);
  const missing = await coldActions(root, binding.trialTaskId, P04);
  assertPlainFailure(missing, 'stage_trial_bind_stale', '原卡失效不能换同版卡');
  assert.equal(JSON.stringify(missing).includes(root), false);
  assert.equal(JSON.stringify(missing).includes(A32), false);
  await assertUnchanged(root, beforeMissing, '原卡失效冷读不得写文件');

  t.diagnostic(`P05-A8_OBS ${JSON.stringify({
    sameVersionCards: 2,
    sharedDigest: true,
    conflictRejected: true,
    missingOriginalCardRejected: true,
    fallbackToSiblingCard: false,
    unproven: ['同版冲突与原卡失效只做程序核对；首次出卡前被同时自洽改写的记录不在可发现范围内，不是外部签名。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A9 · 单侧损坏、校验错、坏结构与加载异常：坏记录不降级成无项          */
/* ------------------------------------------------------------------ */
test('A9 审核或摘要单侧损坏、校验错、坏结构与加载异常：一律固定失败，不当作有效无项', async t => {
  const fixture = await createProject(t, { title: '并行05-A9' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见', channel: 'saw', recognizedFrom: P01 },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);
  const draft = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'keep');
  const reviewed = await passReview(h.call, continuationId, draft.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [saw.sawRef],
  }]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p05-bind-a9', { hint: 'A32-A33' });
  const work0 = await readWorkFile(root, continuationId);
  const original = structuredClone(work0);
  const expected = digestOfActions(versionOf(work0, pv.previewId).versionId, reviewOf(work0, reviewed.reviewId).trialActions);
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A9-baseline');

  const cases = [
    {
      label: '审核侧单缺（卡有摘要、审核无记录）',
      code: 'stage_trial_actor_actions_partial',
      mutate: work => { delete reviewOf(work, reviewed.reviewId).trialActions; },
    },
    {
      label: '卡侧单缺（审核有记录、卡无摘要）',
      code: 'stage_trial_actor_actions_partial',
      mutate: work => { delete previewOf(work, pv.previewId).trialActionsSha256; },
    },
    {
      label: '卡摘要为别的合法 sha',
      code: 'stage_trial_actor_actions_checksum_mismatch',
      mutate: work => { previewOf(work, pv.previewId).trialActionsSha256 = `sha256:${'c'.repeat(64)}`; },
    },
    {
      label: '摘要不是合法格式',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { previewOf(work, pv.previewId).trialActionsSha256 = 'sha256:not-hex'; },
    },
    {
      label: '审核夹带校验值字段',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { reviewOf(work, reviewed.reviewId).trialActionsSha256 = expected; },
    },
    {
      label: '试读卡夹带 trialActions 字段',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { previewOf(work, pv.previewId).trialActions = structuredClone(reviewOf(work, reviewed.reviewId).trialActions); },
    },
    {
      label: '动作记录含额外字段',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { reviewOf(work, reviewed.reviewId).trialActions.extra = true; },
    },
    {
      label: '所见片段不是原动作连续子串',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { reviewOf(work, reviewed.reviewId).trialActions.entries[0].saw[0].fragment = 'ZZ'; },
    },
    {
      label: '空动作条目',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { reviewOf(work, reviewed.reviewId).trialActions.entries = []; },
    },
    {
      label: '匿名所见被补记来源为错人',
      code: 'stage_trial_actor_actions_invalid',
      mutate: work => { reviewOf(work, reviewed.reviewId).trialActions.entries[0].saw[0].recognizedFrom = P03; },
    },
  ];

  for (const item of cases) {
    const changed = structuredClone(original);
    item.mutate(changed);
    await writeWorkFile(root, continuationId, changed);
    const before = await snapshot(root);
    const result = await coldActions(root, binding.trialTaskId, P04);
    assertPlainFailure(result, item.code, item.label);
    assert.equal(JSON.stringify(result).includes(root), false, `${item.label}: 不得泄露路径`);
    assert.equal(JSON.stringify(result).includes(A32), false, `${item.label}: 不得回显原文`);
    assert.equal(JSON.stringify(result).includes('trialActions'), false, `${item.label}: 失败不得回显字段名或值`);
    await assertUnchanged(root, before, `${item.label}: 冷读失败不得写文件`);
    await writeWorkFile(root, continuationId, structuredClone(original));
  }
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A9-restored');

  // 加载异常：绑定文件损坏时返回固定失败，不带路径、栈或原文。
  const bindingFile = bindingPath(root, binding);
  await writeFile(bindingFile, '{', 'utf8');
  const beforeCorruptRead = await snapshot(root);
  const corrupt = await coldActions(root, binding.trialTaskId, P04);
  assertPlainFailure(corrupt, 'stage_trial_bind_invalid', '绑定文件损坏');
  assert.equal(JSON.stringify(corrupt).includes(root), false);
  assert.equal(JSON.stringify(corrupt).includes('SyntaxError'), false);
  assert.equal(JSON.stringify(corrupt).includes(A32), false);
  const afterCorruptRead = await snapshot(root);
  assert.deepEqual(afterCorruptRead, beforeCorruptRead, '损坏绑定上的只读失败不得再改文件');

  t.diagnostic(`P05-A9_OBS ${JSON.stringify({
    cases: cases.map(item => ({ label: item.label, code: item.code })),
    loadFailure: { code: corrupt.code, fixed: true },
    unproven: ['只证明坏记录不被当作有效无项；原始来源在首次出卡前被同时自洽改写/删除的情形不在可发现范围内。'],
  })}`);
});
/* ------------------------------------------------------------------ */
/* A10 · 非 stage、无登记器与服务侧参数校验                            */
/* ------------------------------------------------------------------ */
test('A10 非 stage、无登记器与服务侧独立校验：显式字段拒绝、无登记器拒绝、坏形状整次拒绝', async t => {
  const fixture = await createProject(t, { title: '并行05-A10' });
  const continuationId = (await fixture.service.begin(fixture.ctx, {})).continuationId;
  assert.equal(typeof continuationId, 'string');
  const frozen = await fixture.service.freezeDraft(fixture.ctx, { continuationId, text: DRAFT });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const base = {
    continuationId,
    draftId: frozen.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    actionRetentions: [{ actionRef: `act-${'1'.repeat(32)}`, sawRefs: [] }],
  };
  const before = await snapshot(fixture.root);

  // 1) 服务层：普通/正式模式显式给新字段即拒绝，空数组也不吞。
  for (const value of [base.actionRetentions, []]) {
    const denied = await fixture.service.reviewDraft(fixture.ctx, { ...base, actionRetentions: value });
    assertPlainFailure(denied, 'stage_trial_actions_not_allowed', '普通模式服务层');
    await assertUnchanged(fixture.root, before, '普通模式服务层拒绝不得写文件');
  }

  // 2) 执行层：普通 writing_review schema 不暴露字段，显式传入一律 ToolArgsError。
  const normalHost = createFakeDshHost({ root: fixture.root });
  t.after(async () => {
    for (const dispose of normalHost.disposers.splice(0).reverse()) {
      try { dispose(); } catch { /* 测试收尾 */ }
    }
    await normalHost.dispose();
  });
  apply(normalHost.ctx, {});
  const normalReview = normalHost.registered.get('writing_review');
  assert.ok(normalReview);
  assert.equal(Object.hasOwn(normalReview.parameters.properties, 'actionRetentions'), false);
  assert.equal(Object.hasOwn(normalReview.parameters.properties, 'trialInflight'), false);
  const normalCaller = callerFor(normalHost, fixture.root, { sessionId: 'p05-normal-caller' });
  for (const value of [base.actionRetentions, []]) {
    await expectToolArgsError(
      () => normalCaller.call('writing_review', { ...base, actionRetentions: value }),
      '普通模式执行层',
    );
    await assertUnchanged(fixture.root, before, '普通模式执行层拒绝不得写文件');
  }

  // 3) stage 服务未注入登记器：非空取舍拒绝；结构坏形状在进入等待前先拒绝。
  const stageNoRegistry = new WritingService({
    author: fixture.author,
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const noRegistry = await stageNoRegistry.reviewDraft(fixture.ctx, base);
  assertPlainFailure(noRegistry, 'stage_trial_actions_unavailable', 'stage 无登记器');
  await assertUnchanged(fixture.root, before, '无登记器拒绝不得写文件');
  for (const [label, actionRetentions] of [
    ['尾随换行的 actionRef', [{ actionRef: `act-${'1'.repeat(32)}\n`, sawRefs: [] }]],
    ['缺 sawRefs', [{ actionRef: `act-${'1'.repeat(32)}` }]],
    ['夹带额外键', [{ actionRef: `act-${'1'.repeat(32)}`, sawRefs: [], text: A32 }]],
    ['重复 actionRef', [{ actionRef: `act-${'1'.repeat(32)}`, sawRefs: [] }, { actionRef: `act-${'1'.repeat(32)}`, sawRefs: [] }]],
    ['超过 8 项', Array.from({ length: 9 }, (_, index) => ({ actionRef: `act-${String(index).padStart(32, '0')}`, sawRefs: [] }))],
  ]) {
    const bad = await stageNoRegistry.reviewDraft(fixture.ctx, { ...base, actionRetentions });
    assertPlainFailure(bad, 'stage_trial_actions_invalid', label);
    await assertUnchanged(fixture.root, before, `${label}: 服务层结构拒绝不得写文件`);
  }

  t.diagnostic(`P05-A10_OBS ${JSON.stringify({
    nonStageService: 'rejected',
    nonStageTool: 'ToolArgsError',
    noRegistry: 'rejected',
    badShapes: ['trailing-newline', 'missing-sawRefs', 'extra-key', 'duplicate-actionRef', 'over-limit'],
    noWrites: true,
    unproven: ['只证明模式开关、登记器依赖与形状核对；不判断普通写作的审核质量。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A11 · 分段与首章不进入动作取舍；旧分段审核仍可走                     */
/* ------------------------------------------------------------------ */
test('A11 分段稿拒绝动作取舍而旧审核仍可走；首章场不产生动作引用', async t => {
  // 分段：真实 writing_segments 读/存/组稿后，带动作取舍的审核整次拒绝，不带则照旧可审。
  const fixture = await createProject(t, { title: '并行05-A11-segments' });
  const h = createPluginStageHost(t, { root: fixture.root, responses: {} });
  const continuationId = await begin(h.call);
  const start = await h.call('writing_segments', { continuationId, action: 'read' });
  assert.equal(start.ok, true, JSON.stringify(start));
  const first = await h.call('writing_segments', {
    continuationId,
    action: 'save',
    expectedRevision: start.revision,
    readToken: start.readToken,
    text: '片段甲。',
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  const tail = await h.call('writing_segments', { continuationId, action: 'read' });
  assert.equal(tail.ok, true, JSON.stringify(tail));
  const second = await h.call('writing_segments', {
    continuationId,
    action: 'save',
    expectedRevision: tail.revision,
    readToken: tail.readToken,
    text: '片段乙。',
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  const ready = await h.call('writing_segments', { continuationId, action: 'read' });
  assert.equal(ready.ok, true, JSON.stringify(ready));
  const whole = await h.call('writing_segments', {
    continuationId,
    action: 'assemble',
    expectedRevision: ready.revision,
  });
  assert.equal(whole.ok, true, JSON.stringify(whole));
  assert.equal(typeof whole.draftId, 'string');
  const before = await snapshot(fixture.root);
  const rejected = await h.call('writing_review', {
    continuationId,
    draftId: whole.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    actionRetentions: [{ actionRef: `act-${'1'.repeat(32)}`, sawRefs: [] }],
  });
  assertPlainFailure(rejected, 'stage_trial_actions_not_allowed', '分段动作取舍');
  await assertUnchanged(fixture.root, before, '分段拒绝不得写文件');
  const oldPath = await h.call('writing_review', {
    continuationId,
    draftId: whole.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
  });
  assert.equal(oldPath.ok, true, JSON.stringify(oldPath));
  const work = await readWorkFile(fixture.root, continuationId);
  assert.equal(Object.hasOwn(reviewOf(work, oldPath.reviewId), 'trialActions'), false);

  // 首章（未登记）：即使有动作与所见，也不产生 actionChoices（首章不是已登记普通续写场）。
  const emptyRoot = await createEmptyRoot(t, 'p05-a-first-');
  const opening = createManualStageHost(t, {
    root: emptyRoot,
    responses: { [P01]: act(A32), [P03]: SILENT },
  });
  const opened = await opening.call('writing_actor_stage', {
    action: 'open',
    opening: true,
    scene: { location: ROOM, participants: participants([P01, P03]) },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await opening.call('writing_actor_stage', { action: 'dispatch', sceneId: opened.scene.sceneId, wake: [P01] });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const selected = await opening.call('writing_actor_stage', {
    action: 'select',
    sceneId: opened.scene.sceneId,
    candidateIds: [candidateOf(dispatched, P01).candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const next = await nextBeat(opening.call, opened.scene.sceneId, [
    { fromCandidateId: selected.selected[0].candidateId, toHolder: P03, fragment: A32, basis: 'P03 看见', channel: 'saw' },
  ], [P03]);
  assert.equal(Object.hasOwn(next, 'actionChoices'), false, '首章场不得产生动作引用');
  assert.equal(Object.hasOwn(next, 'actionReceipt'), false, '首章场不产生 045 动作回执');
  assert.equal(JSON.stringify(next).includes('actionChoices'), false);

  t.diagnostic(`P05-A11_OBS ${JSON.stringify({
    segments: { actionRetentions: 'rejected', oldReview: 'allowed' },
    opening: { actionChoices: false, actionReceipt: false },
    unproven: ['只证明分段/首章不进入动作取舍；不代表分段组稿质量或首章写作质量。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A12 · 审核未通过/空数组与说听 keep/speech_only 互不代签             */
/* ------------------------------------------------------------------ */
test('A12 阻断审核不能附动作取舍；stage 空数组维持旧路径；动作取舍与说听 keep/speech_only 互不代签', async t => {
  const fixture = await createProject(t, { title: '并行05-A12' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见', channel: 'saw', recognizedFrom: P01 },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);

  // 阻断审核带动作取舍：整次拒绝，不写审核。
  const draft1 = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const beforeBlocked = await snapshot(root);
  const blocked = await review(h.call, {
    continuationId,
    draftId: draft1.draftId,
    verdict: 'blocked',
    summary: '这版有阻断。',
    findings: [{ severity: 'blocking', quote: QUOTE, note: '测试阻断项' }],
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [saw.sawRef] }],
  });
  assertPlainFailure(blocked, 'stage_trial_actions_not_passing', '阻断审核附动作取舍');
  await assertUnchanged(root, beforeBlocked, '阻断审核失败不得写文件');

  // 同一稿通过审核但不选动作（stage []）：旧路径，不写动作记录、不生成摘要；keep 仍只是说听关系。
  const reviewed1 = await passReview(h.call, continuationId, draft1.draftId, []);
  const pv1 = await preview(h.call, continuationId, draft1.draftId);
  const work1 = await readWorkFile(root, continuationId);
  assert.equal(Object.hasOwn(reviewOf(work1, reviewed1.reviewId), 'trialActions'), false);
  assert.equal(Object.hasOwn(previewOf(work1, pv1.previewId), 'trialActionsSha256'), false);
  const bind1 = await bindCard(h.call, h.host, pv1.previewId, 'p05-bind-a12-v1', { hint: '纸包' });
  assertUnknownActions(await coldActions(root, bind1.trialTaskId, P01), 'A12-v1-P01');
  assertUnknownActions(await coldActions(root, bind1.trialTaskId, P04), 'A12-v1-P04');
  const speechKeep = await coldSpeech(root, bind1.trialTaskId, P01);
  assert.equal(speechKeep.ok, true);
  assert.equal(speechKeep.speechStatus, 'recorded');
  assert.equal(speechKeep.speechPartial, false, 'keep 不被动作取舍替代');
  assert.deepEqual(speechKeep.said, [{ text: X11 }], 'keep 的本人实说照旧');
  assert.deepEqual(speechKeep.heard, [], 'P01 没有听到的话，动作所见不混入说听读懂');

  // speech_only + 动作取舍：动作仍按版记录，说听只留实说；二者互不代签。
  const draft2 = await freeze(h.call, continuationId, DRAFT_MENTION, next.speechRef, 'speech_only');
  const reviewed2 = await passReview(h.call, continuationId, draft2.draftId, [{
    actionRef: choice.actionRef,
    sawRefs: [saw.sawRef],
  }]);
  const pv2 = await preview(h.call, continuationId, draft2.draftId);
  const bind2 = await bindCard(h.call, h.host, pv2.previewId, 'p05-bind-a12-v2', { hint: 'A32-A33' });
  assertRecordedActions(await coldActions(root, bind2.trialTaskId, P01), { did: [{ text: A32 }], saw: [] }, 'A12-v2-P01');
  assertRecordedActions(await coldActions(root, bind2.trialTaskId, P04), {
    did: [],
    saw: [{ fragment: A32, recognizedFrom: P01 }],
  }, 'A12-v2-P04');
  const speechOnly = await coldSpeech(root, bind2.trialTaskId, P01);
  assert.equal(speechOnly.ok, true);
  assert.equal(speechOnly.speechStatus, 'recorded');
  assert.equal(speechOnly.speechPartial, true, 'speech_only 不因动作被选而变成 keep');
  assert.deepEqual(speechOnly.heard, [], 'speech_only 不保留听闻');
  const work2 = await readWorkFile(root, continuationId);
  assert.equal(reviewOf(work2, reviewed2.reviewId).trialActions.entries[0].text, A32);

  t.diagnostic(`P05-A12_OBS ${JSON.stringify({
    blockedWithActions: 'rejected',
    emptyArray: { actionStatus: 'unknown', digest: false },
    keepOnly: { speechPartial: false, actionStatus: 'unknown' },
    speechOnlyWithActions: { speechPartial: true, actionStatus: 'recorded' },
    mutualNonSubstitution: true,
    unproven: ['只证明说听关系与动作取舍分别记录；不推断人物是否记得、是否真看见或动作是否完成。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A13 · 不同人同字：动作与所见分别保留，不按同字合并                  */
/* ------------------------------------------------------------------ */
test('A13 不同人同字：两份动作引用分别保留，选谁只读谁，不按同字合并', async t => {
  const fixture = await createProject(t, { title: '并行05-A13' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: act(SAME), [P02]: act(SAME), [P03]: SILENT },
  });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P02, P03]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01, P02], [P01, P02]);
  const views = [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: SAME, basis: 'P03 看见 P01', channel: 'saw', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[1], toHolder: P03, fragment: SAME, basis: 'P03 看见 P02', channel: 'saw', recognizedFrom: P02 },
  ];
  const next = await nextBeat(h.call, sceneId, views, [P03]);
  const first = actionChoiceFor(next, 0);
  const second = actionChoiceFor(next, 1);
  assert.notEqual(first.actionRef, second.actionRef);
  assert.notEqual(choiceView(first, 0).sawRef, choiceView(second, 1).sawRef);
  assert.deepEqual(next.actionReceipt.items, [
    { selectedIndex: 0, form: 'act', origin: 'verified', saw: [{ viewIndex: 0, receipt: 'verified' }] },
    { selectedIndex: 1, form: 'act', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] },
  ]);

  const draft1 = await freeze(h.call, continuationId, DRAFT_SAME, undefined);
  await passReview(h.call, continuationId, draft1.draftId, [{
    actionRef: first.actionRef,
    sawRefs: [choiceView(first, 0).sawRef],
  }]);
  const pv1 = await preview(h.call, continuationId, draft1.draftId);
  const b1 = await bindCard(h.call, h.host, pv1.previewId, 'p05-bind-a13-v1', { hint: 'SAME' });
  assertRecordedActions(await coldActions(root, b1.trialTaskId, P01), { did: [{ text: SAME }], saw: [] }, 'A13-v1-P01');
  assertRecordedActions(await coldActions(root, b1.trialTaskId, P02), { did: [], saw: [] }, 'A13-v1-P02');
  assertRecordedActions(await coldActions(root, b1.trialTaskId, P03), {
    did: [],
    saw: [{ fragment: SAME, recognizedFrom: P01 }],
  }, 'A13-v1-P03');

  // 同一份同字动作另选 P02：必须独立保留，不能把 P01 的条目或认源挪过来。
  const draft2 = await freeze(h.call, continuationId, DRAFT_SAME, undefined);
  await passReview(h.call, continuationId, draft2.draftId, [{
    actionRef: second.actionRef,
    sawRefs: [choiceView(second, 1).sawRef],
  }]);
  const pv2 = await preview(h.call, continuationId, draft2.draftId);
  const b2 = await bindCard(h.call, h.host, pv2.previewId, 'p05-bind-a13-v2', { hint: 'SAME' });
  assertRecordedActions(await coldActions(root, b2.trialTaskId, P01), { did: [], saw: [] }, 'A13-v2-P01');
  assertRecordedActions(await coldActions(root, b2.trialTaskId, P02), { did: [{ text: SAME }], saw: [] }, 'A13-v2-P02');
  assertRecordedActions(await coldActions(root, b2.trialTaskId, P03), {
    did: [],
    saw: [{ fragment: SAME, recognizedFrom: P02 }],
  }, 'A13-v2-P03');

  t.diagnostic(`P05-A13_OBS ${JSON.stringify({
    sameTextDifferentActors: true,
    actionRefsDistinct: true,
    selectedOnly: { v1: P01, v2: P02 },
    recognizedFrom: { v1: P01, v2: P02 },
    unproven: ['只证明同字不合并、认源按实际请求保留；不判断两人是否在演同一件事或谁更可信。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A14 · 同人两次同字跨场：多张引用同审，同字独立条目保留              */
/* ------------------------------------------------------------------ */
test('A14 同人两次同字跨场：同一动作引用来自两个场次，同审留下两条独立记录', async t => {
  const fixture = await createProject(t, { title: '并行05-A14' });
  const root = fixture.root;
  const h = createManualStageHost(t, {
    root,
    responses: { [P01]: [act(SAME), act(SAME)], [P03]: SILENT },
  });
  const continuationId = await begin(h.call);
  const choices = [];
  for (const label of ['scene-1', 'scene-2']) {
    const { sceneId } = await openScene(h.call, continuationId, [P01, P03]);
    const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
    const next = await nextBeat(h.call, sceneId, [
      { fromCandidateId: candidateIds[0], toHolder: P03, fragment: SAME, basis: `${label} 看见`, channel: 'saw', recognizedFrom: P01 },
    ], [P03]);
    choices.push(actionChoiceFor(next, 0));
  }
  assert.notEqual(choices[0].actionRef, choices[1].actionRef, '不同场的两个同字动作不得共用一个引用');
  assert.notEqual(choiceView(choices[0], 0).sawRef, choiceView(choices[1], 0).sawRef);

  const draft = await freeze(h.call, continuationId, DRAFT_SAME, undefined);
  await passReview(h.call, continuationId, draft.draftId, [
    { actionRef: choices[0].actionRef, sawRefs: [choiceView(choices[0], 0).sawRef] },
    { actionRef: choices[1].actionRef, sawRefs: [choiceView(choices[1], 0).sawRef] },
  ]);
  const pv = await preview(h.call, continuationId, draft.draftId);
  const binding = await bindCard(h.call, h.host, pv.previewId, 'p05-bind-a14', { hint: 'SAME' });
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P01), {
    did: [{ text: SAME }, { text: SAME }],
    saw: [],
  }, 'A14-P01');
  assertRecordedActions(await coldActions(root, binding.trialTaskId, P03), {
    did: [],
    saw: [
      { fragment: SAME, recognizedFrom: P01 },
      { fragment: SAME, recognizedFrom: P01 },
    ],
  }, 'A14-P03');
  const work = await readWorkFile(root, continuationId);
  const record = work.reviews.find(item => item.trialActions !== undefined)?.trialActions;
  assert.ok(record);
  assert.equal(record.entries.length, 2, '同人两次同字必须保留两条独立条目，不能合并');
  assert.deepEqual(record.entries.map(entry => entry.actor), [P01, P01]);

  t.diagnostic(`P05-A14_OBS ${JSON.stringify({
    sameActorSameTextTwice: true,
    scenes: 2,
    pickedEntries: 2,
    read: { P01: { did: 2 }, P03: { saw: 2 } },
    unproven: ['只证明同一人两次同字按主笔提交的引用独立保留；不宣称故事时间、动作次数或人物记忆。'],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A15 · 工具面与可见范围：schema、presentCall、回包与卡面             */
/* ------------------------------------------------------------------ */
test('A15 工具面与可见范围：stage schema 才暴露可选字段，presentCall 隐去两项，回包与卡面不展示新记录', async t => {
  const fixture = await createProject(t, { title: '并行05-A15' });
  const root = fixture.root;
  const h = createPluginStageHost(t, {
    root,
    responses: { [P01]: mixed(X11, A32), [P03]: SILENT, [P04]: SILENT },
  });
  const stageReview = h.host.registered.get('writing_review');
  const stageActor = h.host.registered.get('writing_actor_stage');
  assert.ok(stageReview && stageActor);
  const schema = stageReview.parameters.properties.actionRetentions;
  assert.ok(schema, 'stage writing_review 必须注册 actionRetentions');
  assert.equal(schema.type, 'array');
  assert.equal(schema.maxItems, 8);
  assert.equal(Object.hasOwn(schema, 'minItems'), false, '空数组必须合法');
  assert.equal(schema.items.additionalProperties, false);
  assert.deepEqual(schema.items.required, ['actionRef', 'sawRefs']);
  assert.equal(schema.items.properties.sawRefs.maxItems, 8);
  assert.equal(schema.items.properties.sawRefs.uniqueItems, true);
  assert.equal(stageReview.parameters.required.includes('actionRetentions'), false);
  assert.equal(stageReview.parameters.required.includes('trialInflight'), false);
  assert.ok(stageReview.description.includes('actionRetentions'));
  assert.ok(stageReview.description.includes('trialInflight'));
  assert.ok(stageActor.description.includes('actionChoices'));
  assert.ok(stageActor.description.includes('actionRetentions'));

  // 普通模式不暴露新字段；stage 才注册。
  const normalHost = createFakeDshHost({ root });
  t.after(async () => {
    for (const dispose of normalHost.disposers.splice(0).reverse()) {
      try { dispose(); } catch { /* 测试收尾 */ }
    }
    await normalHost.dispose();
  });
  apply(normalHost.ctx, {});
  const normalReview = normalHost.registered.get('writing_review');
  assert.ok(normalReview);
  assert.equal(Object.hasOwn(normalReview.parameters.properties, 'actionRetentions'), false);
  assert.equal(Object.hasOwn(normalReview.parameters.properties, 'trialInflight'), false);

  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const next = await nextBeat(h.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03 听见', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32, basis: 'P04 看见', channel: 'saw', recognizedFrom: P01 },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);
  const draft = await freeze(h.call, continuationId, DRAFT, next.speechRef, 'keep');
  const args = {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同版回读通过。',
    findings: [],
    trialInflight: QUOTE,
    actionRetentions: [{ actionRef: choice.actionRef, sawRefs: [saw.sawRef] }],
  };
  const argsCopy = structuredClone(args);

  // presentCall 浅拷贝后隐去两项，不改原输入。
  const card = stageReview.presentCall(args);
  assert.equal(card.card, 'generic');
  assert.equal(Object.hasOwn(card.rawInput, 'trialInflight'), false, '调用卡不得外带在途原文');
  assert.equal(Object.hasOwn(card.rawInput, 'actionRetentions'), false, '调用卡不得外带动作引用');
  assert.equal(JSON.stringify(card).includes(choice.actionRef), false);
  assert.equal(JSON.stringify(card).includes(saw.sawRef), false);
  assert.equal(JSON.stringify(card).includes(QUOTE), false);
  assert.deepEqual(args, argsCopy, 'presentCall 不得修改原输入');

  const reviewed = await h.call('writing_review', args);
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  assert.equal(Object.hasOwn(reviewed, 'trialActions'), false, '审核回包不得新增记录字段');
  assert.equal(Object.hasOwn(reviewed, 'trialActionsSha256'), false);
  assert.equal(Object.hasOwn(reviewed, 'text'), false, '审核回包不得带新原文');
  const reviewRender = h.render('writing_review', reviewed);
  assert.equal(reviewRender.includes(choice.actionRef), false);
  assert.equal(reviewRender.includes('trialActions'), false);
  assert.equal(reviewRender.includes(A32), false);

  const pv = await preview(h.call, continuationId, draft.draftId);
  assert.equal(Object.hasOwn(pv, 'trialActionsSha256'), false, '试读回包不得展示摘要/记录');
  assert.equal(Object.hasOwn(pv, 'trialActions'), false);
  assert.equal(h.render('writing_preview', pv).includes(choice.actionRef), false);
  const meta = h.host.registered.get('writing_preview').output.presentationMeta({}, pv);
  assert.ok(meta !== null && typeof meta === 'object');
  assert.equal(JSON.stringify(meta).includes('trialActions'), false);
  const work = await readWorkFile(root, continuationId);
  const stored = previewOf(work, pv.previewId);
  assert.equal(typeof stored.trialActionsSha256, 'string', '记录里仍应保存摘要供冷读核对');
  assert.equal(Object.hasOwn(stored, 'trialActions'), false);

  t.diagnostic(`P05-A15_OBS ${JSON.stringify({
    stageSchema: { actionRetentions: 'optional-array', trialInflight: 'retained' },
    normalSchema: { actionRetentions: false, trialInflight: false },
    presentCall: { hides: ['trialInflight', 'actionRetentions'], mutatesInput: false },
    reviewResult: { newRecord: false, rawText: false },
    previewResult: { digest: false, record: false },
    cardMeta: { record: false },
    unproven: ['只证明工具面和回包的可见范围；不声称宿主 UI 已截图核对。'],
  })}`);
});
/* __A_TESTS_END__ */

// 主笔拿到的是完整 next；当拍人也可以接收自己的视图，但这不是旁观者所见。
async function actionWithSelf(t, other) {
  const { root } = await createProject(t, { title: '编号自收' });
  const h = createManualStageHost(t, { root, responses: { [P01]: [act(A32), SILENT], [P03]: SILENT } });
  const continuationId = await begin(h.call);
  const { sceneId } = await openScene(h.call, continuationId, [P01, P03]);
  const { candidateIds: [id] } = await dispatchAndSelect(h.call, sceneId, [P01], [P01]);
  const to = toHolder => ({ fromCandidateId: id, toHolder, fragment: A32_HALF, channel: 'saw', basis: 'Q' });
  const next = await nextBeat(h.call, sceneId, other ? [to(P01), to(P03)] : [to(P01)], other ? [P01, P03] : [P01]);
  assert.deepEqual(next.actionReceipt.items[0].saw.map(x => x.receipt), other ? ['verified', 'verified'] : ['verified']);
  assert.deepEqual(actionChoiceFor(next).saw.map(x => x.viewIndex), other ? [1] : []);
  assert.equal(h.runtime.calls.length, other ? 3 : 2);
  return { h, continuationId, next: JSON.parse(JSON.stringify(next)), root };
}

test('A16 仅本人收到动作：旧回执仍核收，可选择本人动作但没有自己的旁观引用', async t => {
  const { next, h } = await actionWithSelf(t, false);
  const text = h.render('writing_actor_stage', next);
  assert.ok(text.includes(actionChoiceFor(next).actionRef));
  assert.ok(text.includes('视图#1 已核实收'));
  assert.ok(text.includes('无可选视图'));
  assert.doesNotMatch(text, /saw-[0-9a-f]{32}/u);
});

test('A17 同时投给本人和旁人：仍能单选视图 #2，按版只留旁人片段', async t => {
  const { next, h, continuationId, root } = await actionWithSelf(t, true);
  const choice = actionChoiceFor(next);
  const hint = renderActionChoices(next);
  assert.equal(typeof hint, 'string');
  assert.ok(hint.includes(`视图#2：${choice.saw[0].sawRef}`));
  assert.doesNotMatch(hint, /视图#1：|P01|P03|A32/u);
  const draft = await freeze(h.call, continuationId, DRAFT_ACTION);
  const pick = { actionRef: choice.actionRef, sawRefs: [choice.saw[0].sawRef] };
  const review = await passReview(h.call, continuationId, draft.draftId, [pick]);
  const work = await readWorkFile(root, continuationId);
  assert.deepEqual(work.reviews.find(r => r.reviewId === review.reviewId).trialActions.entries,
    [{ actor: P01, text: A32, saw: [{ holder: P03, fragment: A32_HALF }] }]);
  assert.equal(JSON.stringify(work).includes('actionSelfViewIndexes'), false);
});

test('A18 自收排除只能核减当拍真实编号，缺项、重号、错位、篡改不能借机展示', async t => {
  const { next } = await actionWithSelf(t, true);
  assert.equal(typeof renderActionChoices(next), 'string');
  assert.deepEqual(next.actionSelfViewIndexes, [0]);
  const legacy = renderActionReceipt(next);
  for (const bad of [[], [1], [0, 0], [0, 1], [-1], [8], [0, 9], ['0'], null, {}]) {
    const value = { ...next, actionSelfViewIndexes: bad };
    assert.equal(renderActionChoices(value), undefined);
    assert.equal(renderActionReceipt(value), legacy);
  }
  const missing = structuredClone(next);
  delete missing.actionSelfViewIndexes;
  assert.equal(renderActionChoices(missing), undefined);
  const fewer = structuredClone(next);
  fewer.actionChoices[0].saw = [];
  assert.equal(renderActionChoices(fewer), undefined);
  fewer.actionSelfViewIndexes = [0, 1];
  assert.equal(renderActionChoices(fewer), undefined);
  const unverified = structuredClone(next);
  unverified.actionReceipt.items[0].saw[0].receipt = 'unknown';
  assert.equal(renderActionChoices(unverified), undefined);
});
