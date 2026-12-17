/**
 * 并行 04 A 线：同一份试读正文，动作跨场边界的端到端重新核对。
 *
 * 只用合成编号、临时作品目录、真实写作工具与确定性演员替身；不调用真实模型、
 * 演员、外部服务或真实作品。动作回执只证明本次请求材料；不证明动作完成、人物
 * 心理、记忆改变、正文采用或世界后果。主笔是否保留某句话、是否把同刻动作写进
 * 正文、是否改用另一版 / 另一张卡，都由主笔另作取舍；本文件只核对实际后果。
 *
 * 运行器（分线自测 / 集成联测）会把本文件与 p04-b/c/d/e、旧 support、dist 一起
 * 放到临时副本；子进程复读的代码内联在下方，并以临时目录为根。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createStageTrialRuntime } from '../dist/adapters/desktop/stage-trial.js';
import { createWritingToolDefinitions } from '../dist/adapters/desktop/tools.js';
import { StageSpeechEvidence } from '../dist/application/stage-speech.js';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { locatePreviewBasis } from '../dist/domain/preview-location.js';
import { readStageTrialSpeechFromWork } from '../dist/domain/stage-speech.js';
import {
  bindTrial,
  byCardTail,
  callerFor,
  createProject,
  packetOf,
} from './support/bound-beat-fixture.mjs';
import { createFakeActorRuntime } from './support/fake-actor-runtime.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { traceSelection } from './support/p04-b.mjs';
import { traceReceiver } from './support/p04-c.mjs';
import { traceVersion } from './support/p04-d.mjs';
import { traceQuote } from './support/p04-e.mjs';

const P01 = 'P01';
const P02 = 'P02';
const P03 = 'P03';
const ROOM = '栈桥';
const X11 = 'X11';
const M66 = 'M66';
const QUOTE = 'P01说：“X11。”';
/** H / HS 共同正文：提及动作，但动作是否跨场不靠正文措辞。 */
const DRAFT = `${QUOTE}\nP01做了${M66}。P03在柜边。\n`;
/** 未入稿的动作：同一旧场、同一动作实收，只是这版正文不写动作。 */
const DRAFT_NO_ACTION = `${QUOTE}\nP03在柜边。\n`;
/** H-back：与 DRAFT 同一句引文位于同一位置，但动作在这版里被否定。 */
const DRAFT_REVISED = `${QUOTE}\nP01没有做${M66}。P03在柜边。\n`;

const EMPTY_MATERIALS = {
  async load() { return { ok: true, knowledge: [], relationships: [] }; },
};
const SILENT = { outcome: 'silent', text: '' };
const SPEAKING = { outcome: 'speak', text: X11, actionText: M66 };

const shaHex = text => createHash('sha256').update(text, 'utf8').digest('hex');
const shaText = text => `sha256:${shaHex(text)}`;

function workPath(root, continuationId) {
  return join(root, '.writing', 'work', `${continuationId}.json`);
}

async function readWork(root, continuationId) {
  return JSON.parse(await readFile(workPath(root, continuationId), 'utf8'));
}

function candidateOf(result, actor) {
  const row = result.rows?.find(item => item.actor === actor);
  assert.ok(row?.candidate, `缺少 ${actor} 候选：${JSON.stringify(result.rows)}`);
  return row.candidate;
}

function silentResponses(holders) {
  return Object.fromEntries(holders.map(holder => [holder, SILENT]));
}

function callsSnapshot(calls) {
  return calls.map(call => ({ actor: call.actor, prompt: call.prompt }));
}

function packetsOf(calls) {
  const packets = {};
  const promptHashes = {};
  for (const call of calls) {
    const packet = packetOf(call);
    assert.equal(call.prompt, actorPrompt(packet), '最终请求必须逐字等于该材料包提示');
    packets[call.actor] = packet;
    promptHashes[call.actor] = shaHex(call.prompt);
  }
  return { packets, promptHashes };
}

/**
 * 用真实写作工具定义 + 共享说听登记器搭一个宿主。
 * 不经过插件 apply 的默认演员路径，才能把确定性运行时同时接到 select/next 与
 * writing_draft 的 speechRef 解析上；产品工具本身未改写。
 */
async function createStageHarness(t, { root, responses = {}, runtime: providedRuntime, maxBeats = 4 } = {}) {
  const host = createFakeDshHost({ root });
  const speech = new StageSpeechEvidence({
    nextRef: (() => { let n = 0; return () => `p04-speech-${String(++n)}`; })(),
  });
  const stageRuntime = createStageTrialRuntime();
  const definitions = createWritingToolDefinitions(
    host.ctx, undefined, false, undefined, false, undefined, true, stageRuntime, true, speech,
  );
  const disposers = definitions.map(definition => host.ctx.tools.register(definition));
  const runtime = providedRuntime ?? createFakeActorRuntime({ responses });
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 4,
    timeoutMs: 2000,
    maxBeats,
    stageTrialOnly: true,
    speechEvidence: speech,
    materials: EMPTY_MATERIALS,
    createRuntime: () => runtime,
  });
  disposers.push(host.ctx.tools.register(actor.tool));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const dispose of disposers.splice(0).reverse()) {
      try { dispose(); } catch { /* 关闭旧实例时，单项卸载失败不改变已发生的调度事实 */ }
    }
    try { actor.dispose(); } catch { /* 已撤场的实例允许重复关闭 */ }
    try { speech.dispose(); } catch { /* 已释放的登记器允许重复关闭 */ }
  };
  t.after(() => { close(); return host.dispose(); });
  return { root, host, runtime, speech, actor, stageRuntime, close };
}

async function beginAndOpen(writer, participants) {
  const begun = await writer.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const opened = await writer.call('writing_actor_stage', {
    action: 'open',
    continuationId: begun.continuationId,
    scene: {
      location: ROOM,
      participants: participants.map(holder => ({ holder, feedback: 'now' })),
    },
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  return { continuationId: begun.continuationId, opened, sceneId: opened.scene.sceneId };
}

async function freezeVersion(call, continuationId, text, speechRef, relation = 'keep') {
  const draft = await call('writing_draft', {
    continuationId,
    text,
    speechRetentions: [{ speechRef, relation }],
  });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const read = await call('writing_read_draft', { continuationId, draftId: draft.draftId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, text, '读回必须与冻结正文逐字一致');
  assert.equal(read.textSha256, shaText(text));
  const reviewed = await call('writing_review', {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary: '同版回读通过，仅作程序核对。',
    findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const preview = await call('writing_preview', { continuationId, draftId: draft.draftId });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  return { draft, read, reviewed, preview };
}

function versionOf(work, previewId) {
  const preview = work.previews.find(item => item.previewId === previewId);
  assert.ok(preview?.trialSource, '试读卡应带可核验的来源标识');
  const versionId = preview.trialSource.versionId;
  return { preview, versionId, speech: readStageTrialSpeechFromWork(work, versionId) };
}

function actionViewItems(receipt) {
  return receipt.items.map(item => ({
    selectedIndex: item.selectedIndex,
    form: item.form,
    origin: item.origin,
    views: item.saw.map(view => ({ viewIndex: view.viewIndex, receipt: view.receipt })),
  }));
}

function assertSelectionTrace(trace, receipt, label) {
  assert.ok(trace, `${label}: traceSelection 应返回对象`);
  assert.deepEqual(trace.items, actionViewItems(receipt), `${label}: traceSelection 与本次返回值不一致`);
}

function normalizedViews(views) {
  return views.map(view => ({
    to: view.toHolder,
    channel: view.channel,
    fragment: view.fragment,
    ...(view.recognizedFrom === undefined ? {} : { recognizedFrom: view.recognizedFrom }),
  }));
}

function assertVersionTrace(work, previewId, versionId, expected = {}, label = '') {
  const productCards = work.previews.filter(item => item.trialSource?.versionId === versionId).length;
  const productSpeech = readStageTrialSpeechFromWork(work, versionId);
  const actual = traceVersion({ work, previewId, versionId });
  assert.deepEqual(
    actual,
    { sameVersionCards: productCards, speechStatus: productSpeech.status },
    `${label}: traceVersion 必须与 045 工作记录真值一致`,
  );
  if (expected.sameVersionCards !== undefined) assert.equal(productCards, expected.sameVersionCards, `${label}: 同版卡数`);
  if (expected.speechStatus !== undefined) assert.equal(productSpeech.status, expected.speechStatus, `${label}: 读口状态`);
  return { actual, productCards, productSpeech };
}

function assertQuoteTrace(input, expected, label) {
  const product = locatePreviewBasis(input.text, input.quote);
  assert.deepEqual(
    { points: product.points, more: product.more },
    expected,
    `${label}: 期望与 045 locatePreviewBasis 真值不符`,
  );
  assert.deepEqual(traceQuote(input), expected, `${label}: traceQuote 必须与 045 定位真值一致`);
}

/* ------------------------------------------------------------------ */
/* 独立子进程复读：只从临时目录重新建宿主，open(trialTaskId) → dispatch。 */
/* 代码内联在本文件；不读父进程内存，不把任何绝对路径或随机号写进输出。      */
/* ------------------------------------------------------------------ */
const CHILD_READ_SCRIPT = String.raw`
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const input = JSON.parse(process.argv[1] ?? '{}');
const load = async path => import(pathToFileURL(join(input.repoRoot, path)).href);
const { createP03ActorHost } = await load('tests/support/p03-a-host.mjs');
const { callerFor } = await load('tests/support/bound-beat-fixture.mjs');
const { packetOf } = await load('tests/support/fake-actor-runtime.mjs');
const host = await createP03ActorHost({ after() {} }, {
  root: input.projectRoot,
  speech: true,
  responses: { P01: { outcome: 'silent', text: '' }, P03: { outcome: 'silent', text: '' } },
  maxConcurrent: 4,
  maxBeats: 4,
  timeoutMs: 2000,
});
const c = callerFor(host.host, input.projectRoot, { sessionId: 'child-reader-session' });
const opened = await c.call('writing_actor_stage', {
  action: 'open',
  trialTaskId: input.trialTaskId,
  scene: {
    location: '栈桥',
    participants: [{ holder: 'P01', feedback: 'now' }, { holder: 'P03', feedback: 'now' }],
  },
});
if (opened.ok !== true) throw new Error('child open failed: ' + JSON.stringify(opened));
const dispatched = await c.call('writing_actor_stage', {
  action: 'dispatch',
  sceneId: opened.scene.sceneId,
});
if (dispatched.ok !== true) throw new Error('child dispatch failed: ' + JSON.stringify(dispatched));
const packets = {};
const promptHashes = {};
for (const call of host.runtime.calls) {
  packets[call.actor] = packetOf(call);
  promptHashes[call.actor] = createHash('sha256').update(call.prompt, 'utf8').digest('hex');
}
console.log('P04_CHILD_JSON:' + JSON.stringify({
  sceneKind: opened.scene.kind,
  textSha256: opened.scene.trialBinding.textSha256,
  requestsSent: dispatched.requestsSent,
  actors: host.runtime.calls.map(call => call.actor),
  packets,
  promptHashes,
}));
`;

function readInChild({ root, trialTaskId }) {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'windir', 'PATHEXT', 'ComSpec', 'SystemDrive', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.NO_COLOR = '1';
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', CHILD_READ_SCRIPT, JSON.stringify({ repoRoot, projectRoot: root, trialTaskId })],
    { cwd: root, env, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  assert.equal(child.status, 0, `子进程复读失败：${child.stdout}\n${child.stderr}`);
  const marker = 'P04_CHILD_JSON:';
  const line = child.stdout.split(/\r?\n/u).find(item => item.startsWith(marker));
  assert.ok(line, `子进程复读缺少结果标记：${child.stdout}`);
  return JSON.parse(line.slice(marker.length));
}

/* ------------------------------------------------------------------ */
/* 公共流程：P01 说 X11 并同刻做 M66；P03 听 X11（可选还看见 M66）后沉默。 */
/* ------------------------------------------------------------------ */
async function runP01Case(t, {
  id,
  includeAction,
  draftText,
  retention = 'keep',
  oldRuntime,
  wakeReceiverEarly = false,
}) {
  const fixture = await createProject(t, { title: `并行04-A-${id}` });
  const root = fixture.root;
  const host = await createStageHarness(t, {
    root,
    responses: { P01: SPEAKING, P03: SILENT },
    ...(oldRuntime === undefined ? {} : { runtime: oldRuntime }),
  });
  const writer = callerFor(host.host, root, { sessionId: 'writer-session' });
  const { continuationId, opened, sceneId } = await beginAndOpen(writer, [P01, P03]);

  const dispatched = await writer.call('writing_actor_stage', {
    action: 'dispatch', sceneId, wake: wakeReceiverEarly ? [P01, P03] : [P01],
  });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = candidateOf(dispatched, P01);
  const selected = await writer.call('writing_actor_stage', {
    action: 'select', sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.equal(selected.selected.length, 1);
  assert.equal(selected.selected[0].actor, P01);

  const views = [
    { fromCandidateId: p01.candidateId, toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    ...(includeAction ? [{
      fromCandidateId: p01.candidateId, toHolder: P03, fragment: M66,
      basis: 'P03 看见 P01 同刻动作', channel: 'saw', recognizedFrom: P01,
    }] : []),
  ];
  const dispatchCalls = callsSnapshot(host.runtime.calls);
  const next = await writer.call('writing_actor_stage', {
    action: 'next', sceneId, views, wake: [P03],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.rows.find(row => row.actor === P03)?.status, 'silent', 'P03 应为本拍主动沉默');
  assert.equal(typeof next.speechRef, 'string', 'P01 的 speak 应产生可冻结的 speechRef');
  const oldCalls = callsSnapshot(host.runtime.calls.slice(dispatchCalls.length));
  assert.deepEqual(oldCalls.map(call => call.actor), [P03], '只采集 next 这一拍的实际请求');
  const oldP01Call = dispatchCalls.find(call => call.actor === P01);
  const oldP03Call = oldCalls.find(call => call.actor === P03);
  assert.ok(oldP01Call && oldP03Call, '旧场应有 P01、P03 各一次实际请求');
  const oldP03Evidence = next.evidence?.find(item => item.actor === P03);
  for (const call of host.runtime.calls) {
    assert.equal(call.prompt, actorPrompt(packetOf(call)), '旧场最终请求必须逐字等于材料包提示');
  }

  const version = await freezeVersion(writer.call, continuationId, draftText, next.speechRef, retention);
  host.close();
  assert.equal(host.host.registered.size, 0, '关闭旧工具实例后不应再保留旧工具注册');
  const work = await readWork(root, continuationId);
  const ver = versionOf(work, version.preview.previewId);

  // 从临时磁盘新建宿主，绑定那张试读卡；再换一个全新的写手会话 open 绑定首拍。
  const host2 = await createStageHarness(t, { root, responses: silentResponses([P01, P03]) });
  const binder = callerFor(host2.host, root, { sessionId: `bind-session-${id}` });
  const binding = await bindTrial(binder.call, host2.host, {
    callId: `bind-${id}`,
    select: () => true,
  });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  const reader = callerFor(host2.host, root, { sessionId: `fresh-reader-session-${id}` });
  const bopen = await reader.call('writing_actor_stage', {
    action: 'open',
    trialTaskId: binding.trialTaskId,
    scene: {
      location: ROOM,
      participants: [{ holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' }],
    },
  });
  assert.equal(bopen.ok, true, JSON.stringify(bopen));
  const bdispatch = await reader.call('writing_actor_stage', {
    action: 'dispatch', sceneId: bopen.scene.sceneId,
  });
  assert.equal(bdispatch.ok, true, JSON.stringify(bdispatch));
  const { packets: newPackets, promptHashes: newPromptHashes } = packetsOf(host2.runtime.calls);
  const newCalls = callsSnapshot(host2.runtime.calls);
  return {
    id, root, fixture, host, writer, continuationId, sceneId, selected, views, next,
    dispatchCalls, oldCalls, oldP01Call, oldP03Call, oldP03Evidence,
    version, work, ver, retention, includeAction, draftText,
    host2, binder, reader, binding, bopen, bdispatch,
    newCalls, newPackets, newPromptHashes,
  };
}

/* ------------------------------------------------------------------ */
/* A1 · 核心对照：同正文、同 keep、各自选版；只听 H 与还看见动作 HS      */
/* ------------------------------------------------------------------ */
test('A1 同正文同 keep 分别选版：只转话 H 与还投动作 HS 的旧场、下一场与独立子进程复读', async t => {
  const h = await runP01Case(t, { id: 'H', includeAction: false, draftText: DRAFT });
  const hs = await runP01Case(t, { id: 'HS', includeAction: true, draftText: DRAFT });

  // 旧场只差动作是否实际转送到 P03；说听项与正文相同。
  assert.deepEqual(packetOf(h.oldP03Call).perceived, [
    { channel: 'heard', fragment: X11, recognizedFrom: P01 },
  ]);
  assert.deepEqual(packetOf(hs.oldP03Call).perceived, [
    { channel: 'heard', fragment: X11, recognizedFrom: P01 },
    { channel: 'saw', fragment: M66, recognizedFrom: P01 },
  ]);
  assert.notEqual(shaHex(h.oldP03Call.prompt), shaHex(hs.oldP03Call.prompt), '旧场 P03 实际请求应因动作转送而不同');
  assert.deepEqual(packetOf(h.oldP01Call), packetOf(hs.oldP01Call), '旧场 P01 请求不应因转送对象不同而改变');

  assert.deepEqual(h.next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [] }],
  });
  assert.deepEqual(hs.next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });

  // B 线：同一旧场返回值与本次 views 对照；只转话时 views 为空，不把同字听闻列成动作。
  const traceH = traceSelection({ select: h.selected, next: h.next, views: h.views });
  const traceHS = traceSelection({ select: hs.selected, next: hs.next, views: hs.views });
  assertSelectionTrace(traceH, h.next.actionReceipt, 'A1-H');
  assertSelectionTrace(traceHS, hs.next.actionReceipt, 'A1-HS');
  assert.deepEqual(traceH.items[0].views, []);
  assert.deepEqual(traceHS.items[0].views, [{ viewIndex: 1, receipt: 'verified' }]);

  // 同正文、同 keep、同版说听实际条目；分别选的是各自项目自己的卡与版本。
  assert.equal(h.draftText, hs.draftText);
  assert.equal(h.version.draft.textSha256, hs.version.draft.textSha256);
  assert.equal(h.binding.textSha256, hs.binding.textSha256);
  assert.equal(h.binding.text, hs.binding.text);
  assert.notEqual(h.root, hs.root, '两案必须是两个独立临时项目');
  assert.notEqual(h.version.preview.previewId, hs.version.preview.previewId, '两案分别选中各自项目自己的试读卡');
  assert.notEqual(h.binding.trialTaskId, hs.binding.trialTaskId, '两案分别绑定自己的卡');
  assert.equal(h.version.read.text, DRAFT);
  assert.equal(h.binding.text.includes(M66), true, 'H 与 HS 的同一正文都写到了动作');
  assert.equal(hs.binding.text.includes(M66), true, 'H 与 HS 的同一正文都写到了动作');
  assert.equal(h.ver.speech.status, 'recorded');
  assert.equal(hs.ver.speech.status, 'recorded');
  assert.equal(h.ver.speech.partial, false);
  assert.equal(hs.ver.speech.partial, false);
  assert.deepEqual(h.ver.speech.entries, hs.ver.speech.entries, '同说听取舍同来源应留下同版说听条目');
  assert.deepEqual(h.ver.speech.entries, [{
    relation: 'keep',
    utterances: [{
      speaker: P01, text: X11,
      heard: [{ holder: P03, fragment: X11, channel: 'heard', recognizedFrom: P01 }],
      heardState: 'complete',
    }],
  }]);

  // C 线：旧场 P03 的实际材料不同；下一场本人材料却相同，且旧事不填回本场。
  const firstH = traceReceiver({ first: h.oldCalls, later: h.newCalls, holder: P03 });
  const firstHS = traceReceiver({ first: hs.oldCalls, later: hs.newCalls, holder: P03 });
  assert.deepEqual(firstH, {
    first: { saw: 0, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1 },
  });
  assert.deepEqual(firstHS, {
    first: { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1 },
  });
  const firstP01H = traceReceiver({ first: h.dispatchCalls, later: h.newCalls, holder: P01 });
  const firstP01HS = traceReceiver({ first: hs.dispatchCalls, later: hs.newCalls, holder: P01 });
  assert.deepEqual(firstP01H.later, { saw: 0, heard: 0, did: 0, priorSaid: 1, priorHeard: 0 });
  assert.deepEqual(firstP01HS.later, { saw: 0, heard: 0, did: 0, priorSaid: 1, priorHeard: 0 });

  // 下一场：P01 / P03 都只看本人实说实听；不补新场感知、不补姓名、不把动作投回来。
  for (const result of [h, hs]) {
    assert.deepEqual(Object.keys(result.newPackets).sort(), [P01, P03].sort());
    for (const actor of [P01, P03]) {
      const packet = result.newPackets[actor];
      assert.equal(packet.actor, actor);
      assert.deepEqual(packet.situation, {
        location: ROOM,
        present: actor === P01 ? [P03] : [P01],
      }, `${actor}: 新场只出现实际在场者，不补写额外姓名`);
      assert.deepEqual(packet.memories, []);
      assert.deepEqual(packet.relationships, []);
      assert.deepEqual(packet.perceived, [], `${actor}: 新场没有另补现场感知`);
      assert.equal(Object.hasOwn(packet, 'ownOutward'), false, `${actor}: 绑定首拍不投 ownOutward`);
      assert.equal(Object.hasOwn(packet, 'priorHeard'), false, `${actor}: 绑定首拍不走旧 priorHeard`);
      assert.equal(Object.hasOwn(packet, 'priorSaid'), false, `${actor}: 绑定首拍不走旧 priorSaid`);
      assert.equal(JSON.stringify(packet).includes(M66), false, `${actor}: 新场材料不得夹带前场动作`);
      assert.equal(JSON.stringify(packet).includes('actionReceipt'), false);
    }
    assert.deepEqual(result.newPackets[P01].priorScene, {
      said: [{ text: X11, times: 1 }],
      heard: [],
    });
    assert.deepEqual(result.newPackets[P03].priorScene, {
      said: [],
      heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
    });
    assert.deepEqual(result.bdispatch.rows.map(row => [row.actor, row.status]), [[P01, 'silent'], [P03, 'silent']]);
    assert.equal(result.bdispatch.requestsSent, true);
    assert.equal(Object.hasOwn(result.bdispatch, 'actionReceipt'), false, '绑定首拍不产生动作回执');
    assert.equal(Object.hasOwn(result.bdispatch, 'speechRef'), false, '绑定首拍不产生说听引用');
    assert.equal(result.bopen.limits.maxBeats, 1, '绑定试读只有一拍');
  }
  assert.deepEqual(h.newPackets, hs.newPackets, '两组下一场同角色材料应完全一致');
  assert.deepEqual(h.newPromptHashes, hs.newPromptHashes, '两组下一场同角色最终请求正文哈希应一致');
  assert.equal(h.newCalls.length, 2);
  assert.equal(hs.newCalls.length, 2);

  for (const x of [h, hs]) {
    assert.ok(x.version.read.text.includes(M66));
    assert.ok(!JSON.stringify(x.ver.speech.entries).includes(M66));
    assert.ok(!x.newCalls.some(call => call.prompt.includes(M66)));
  }

  // D 线：卡、版本与说听读口真值；E 线：原文位置真值。
  for (const result of [h, hs]) {
    const { productCards, productSpeech } = assertVersionTrace(
      result.work, result.ver.preview.previewId, result.ver.versionId,
      { sameVersionCards: 1, speechStatus: 'recorded' }, result.id,
    );
    assert.equal(productCards, 1);
    assert.equal(productSpeech.entries.length, 1);
    assertQuoteTrace(
      { text: result.draftText, quote: QUOTE, versionId: result.ver.versionId, expectedVersionId: result.ver.versionId },
      { points: [{ offset: 0, line: 1 }], more: false },
      `${result.id}: 引文位置`,
    );
  }

  // 独立 Node 子进程复读：从临时目录重新建宿主，以绑定任务号 open→dispatch。
  const childH = readInChild({ root: h.root, trialTaskId: h.binding.trialTaskId });
  const childHS = readInChild({ root: hs.root, trialTaskId: hs.binding.trialTaskId });
  for (const [label, child, result] of [['H', childH, h], ['HS', childHS, hs]]) {
    assert.equal(child.sceneKind, 'stage-trial-bind', `${label}: 子进程必须开在绑定试读`);
    assert.equal(child.textSha256, result.binding.textSha256, `${label}: 子进程读到的版本身份应一致`);
    assert.equal(child.requestsSent, true);
    assert.deepEqual(child.actors, [P01, P03]);
    assert.deepEqual(child.packets, result.newPackets, `${label}: 子进程复读材料应与父进程一致`);
    assert.deepEqual(child.promptHashes, result.newPromptHashes, `${label}: 子进程复读请求哈希应与父进程一致`);
  }
  assert.deepEqual(childH.packets, childHS.packets);
  assert.deepEqual(childH.promptHashes, childHS.promptHashes);

  t.diagnostic(`P04-A1_OBS ${JSON.stringify({
    cases: ['H', 'HS'],
    selection: { actors: h.selected.selected.map(item => item.actor) },
    views: { H: normalizedViews(h.views), HS: normalizedViews(hs.views) },
    priorP03: {
      H: { requests: 1, channels: packetOf(h.oldP03Call).perceived.map(item => `${item.channel}:${item.fragment}@${item.recognizedFrom}`) },
      HS: { requests: 1, channels: packetOf(hs.oldP03Call).perceived.map(item => `${item.channel}:${item.fragment}@${item.recognizedFrom}`) },
    },
    receipt: { H: h.next.actionReceipt.items, HS: hs.next.actionReceipt.items },
    layers: {
      selected: ['P01: with_speech X11/M66'],
      oldRequestReceivedByP03: { H: ['heard:X11@P01'], HS: ['heard:X11@P01', 'saw:M66@P01'] },
      receipt: { H: 'with_speech, views=[]', HS: 'with_speech, view#2 verified' },
      draftMentionsAction: [h, hs].every(x => x.version.read.text.includes(M66)),
      actionTextInFrozenDraft: { H: h.version.read.text.includes(M66), HS: hs.version.read.text.includes(M66) },
      actionInSpeechEntries: [h, hs].map(x => JSON.stringify(x.ver.speech.entries).includes(M66)),
      nextSceneActionDelivered: { H: h.newCalls.some(c => c.prompt.includes(M66)), HS: hs.newCalls.some(c => c.prompt.includes(M66)) },
      nextScenePriorScene: { P01: 'said:X11', P03: 'heard:X11@P01' },
    },
    draft: {
      sameText: true, sameKeep: true, sha256: h.version.draft.textSha256,
      stageSpeechEntriesSame: true,
      stageSpeechSha256: shaHex(JSON.stringify(h.ver.speech.entries)),
      stageSpeechEntries: h.ver.speech.entries,
    },
    nextScene: {
      P01: h.newPackets[P01],
      P03: h.newPackets[P03],
      requestHashes: h.newPromptHashes,
      receiver: { H: firstH, HS: firstHS },
      childRead: { H: { sceneKind: childH.sceneKind, packets: childH.packets, promptHashes: childH.promptHashes }, HS: { sceneKind: childHS.sceneKind, packets: childHS.packets, promptHashes: childHS.promptHashes } },
    },
    unproven: [
      '只证明本工具链在绑定首拍 priorScene 只投本人实说实听；动作没有进入下一场材料。',
      '不证明动作完成、人物感受或记忆改变、正文采用、世界后果，也不推断 P03 为何沉默。',
      '未提供新场补写感知；不能据此断言所有跨场功能都不存在动作通道，本轮未改 046 产品。',
    ],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A2 · 改一个条件：同一动作实收、同一正文，只改说听取舍 keep→speech_only */
/* ------------------------------------------------------------------ */
test('A2 只改说听取舍：同旧场动作实收与正文，keep 与 speech_only 的下一场 P03 材料相反', async t => {
  const keep = await runP01Case(t, { id: 'HS-keep', includeAction: true, draftText: DRAFT, retention: 'keep' });
  const only = await runP01Case(t, { id: 'HS-speech-only', includeAction: true, draftText: DRAFT, retention: 'speech_only' });

  // 旧场、正文、动作实收与说听来源都相同；只改本版与这句话的关系。
  assert.deepEqual(packetOf(keep.oldP03Call), packetOf(only.oldP03Call));
  assert.deepEqual(keep.next.actionReceipt, only.next.actionReceipt);
  assert.equal(keep.version.draft.textSha256, only.version.draft.textSha256);
  assert.equal(keep.version.draft.textSha256, shaText(DRAFT));
  assert.equal(only.version.draft.textSha256, shaText(DRAFT));
  assert.deepEqual(keep.ver.speech.entries, [{
    relation: 'keep',
    utterances: [{
      speaker: P01, text: X11,
      heard: [{ holder: P03, fragment: X11, channel: 'heard', recognizedFrom: P01 }],
      heardState: 'complete',
    }],
  }]);
  assert.deepEqual(only.ver.speech.entries, [{
    relation: 'speech_only',
    utterances: [{ speaker: P01, text: X11, heard: [], heardState: 'not_retained' }],
  }]);
  assert.equal(keep.ver.speech.status, 'recorded');
  assert.equal(only.ver.speech.status, 'recorded');
  assert.equal(keep.ver.speech.partial, false);
  assert.equal(only.ver.speech.partial, true, 'speech_only 只留实说，听闻不再完整');

  // 主笔只改取舍，不重新转送动作：动作仍在旧场实收，但只有 keep 让 P03 下一场仍带旧听闻。
  assert.deepEqual(keep.newPackets[P03].priorScene, {
    said: [], heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
  });
  assert.equal(Object.hasOwn(only.newPackets[P03], 'priorScene'), false, 'speech_only 时 P03 没有可投的 priorScene');
  assert.deepEqual(keep.newPackets[P01].priorScene, only.newPackets[P01].priorScene, 'P01 的实说在两种取舍下都保留');
  assert.deepEqual(keep.newPackets[P01].priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  for (const result of [keep, only]) {
    assert.equal(JSON.stringify(result.newPackets).includes(M66), false, '取舍变化不把动作带进下一场');
  }

  const cKeep = traceReceiver({ first: keep.oldCalls, later: keep.newCalls, holder: P03 });
  const cOnly = traceReceiver({ first: only.oldCalls, later: only.newCalls, holder: P03 });
  assert.deepEqual(cKeep, {
    first: { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1 },
  });
  assert.deepEqual(cOnly, {
    first: { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 0 },
  });
  assert.deepEqual(keep.newPackets[P01], only.newPackets[P01]);
  assert.deepEqual(keep.newPromptHashes[P01], only.newPromptHashes[P01]);
  assert.notEqual(keep.newPromptHashes[P03], only.newPromptHashes[P03], 'P03 下一场实际请求应因取舍不同而不同');

  // B 线仍看到同样的动作实收；D/E 只承认本版身份与原文。
  for (const result of [keep, only]) {
    assertSelectionTrace(
      traceSelection({ select: result.selected, next: result.next, views: result.views }),
      result.next.actionReceipt, result.id,
    );
    assertVersionTrace(
      result.work, result.ver.preview.previewId, result.ver.versionId,
      { sameVersionCards: 1, speechStatus: 'recorded' }, result.id,
    );
    assertQuoteTrace(
      { text: DRAFT, quote: QUOTE, versionId: result.ver.versionId, expectedVersionId: result.ver.versionId },
      { points: [{ offset: 0, line: 1 }], more: false }, result.id,
    );
  }

  t.diagnostic(`P04-A2_OBS ${JSON.stringify({
    changedCondition: { speechRetention: ['keep', 'speech_only'] },
    oldP03: {
      requestSame: true,
      channels: packetOf(keep.oldP03Call).perceived.map(item => `${item.channel}:${item.fragment}@${item.recognizedFrom}`),
      receipt: keep.next.actionReceipt.items,
    },
    draft: { sameText: true, sha256: keep.version.draft.textSha256 },
    speech: {
      keep: { status: keep.ver.speech.status, partial: keep.ver.speech.partial, entries: keep.ver.speech.entries },
      speechOnly: { status: only.ver.speech.status, partial: only.ver.speech.partial, entries: only.ver.speech.entries },
    },
    nextScene: {
      P01Same: true,
      P03: { keep: keep.newPackets[P03], speechOnly: only.newPackets[P03] },
      receiver: { keep: cKeep, speechOnly: cOnly },
    },
    unproven: [
      '只证明 keep 与 speech_only 对 P03 旧听闻的取舍不同；不证明主笔应如何取舍，也不能由正文提及动作推出动作已保留。',
      '动作在两组旧场都进入已核请求；但下一场都不带动作，不能据此推断动作完成或人物心里记得。',
    ],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A3 · 同字不同人、反序选择：同一句话来自 P02 与 P01，不合并来源     */
/* ------------------------------------------------------------------ */
test('A3 同字不同人且反序选择：同一句 X11 来自 P02、P01 分两行留存，动作只认 P01', async t => {
  const fixture = await createProject(t, { title: '并行04-A-同字不同人' });
  const root = fixture.root;
  const host = await createStageHarness(t, {
    root,
    responses: {
      P01: SPEAKING,
      P02: { outcome: 'speak', text: X11 },
      P03: SILENT,
    },
  });
  const writer = callerFor(host.host, root, { sessionId: 'writer-session' });
  const { continuationId, sceneId } = await beginAndOpen(writer, [P01, P02, P03]);
  const dispatched = await writer.call('writing_actor_stage', {
    action: 'dispatch', sceneId, wake: [P01, P02],
  });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = candidateOf(dispatched, P01);
  const p02 = candidateOf(dispatched, P02);
  const selected = await writer.call('writing_actor_stage', {
    action: 'select', sceneId, candidateIds: [p02.candidateId, p01.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  assert.deepEqual(selected.selected.map(item => item.actor), [P02, P01], '选择次序必须原样保留，不能被姓名或同字重排');

  const views = [
    { fromCandidateId: p02.candidateId, toHolder: P03, fragment: X11, basis: 'P03 听见 P02 发言', channel: 'heard', recognizedFrom: P02 },
    { fromCandidateId: p01.candidateId, toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: p01.candidateId, toHolder: P03, fragment: M66, basis: 'P03 看见 P01 动作', channel: 'saw', recognizedFrom: P01 },
  ];
  const dispatchCalls = callsSnapshot(host.runtime.calls);
  const next = await writer.call('writing_actor_stage', {
    action: 'next', sceneId, views, wake: [P03],
  });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.rows.find(row => row.actor === P03)?.status, 'silent');
  assert.equal(Object.hasOwn(next, 'actionReceipt'), true);

  const oldCalls = callsSnapshot(host.runtime.calls.slice(dispatchCalls.length));
  assert.deepEqual(oldCalls.map(call => call.actor), [P03], '只采集 next 这一拍的实际请求');
  const oldP03Call = oldCalls.find(call => call.actor === P03);
  assert.ok(oldP03Call);
  assert.deepEqual(packetOf(oldP03Call).perceived, [
    { channel: 'heard', fragment: X11, recognizedFrom: P02 },
    { channel: 'heard', fragment: X11, recognizedFrom: P01 },
    { channel: 'saw', fragment: M66, recognizedFrom: P01 },
  ]);
  assert.deepEqual(next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 1, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 2, receipt: 'verified' }] }],
  });
  const trace = traceSelection({ select: selected, next, views });
  assertSelectionTrace(trace, next.actionReceipt, 'A3');
  assert.equal(trace.items[0].selectedIndex, 1);
  assert.deepEqual(trace.items[0].views, [{ viewIndex: 2, receipt: 'verified' }]);

  const version = await freezeVersion(writer.call, continuationId, DRAFT, next.speechRef, 'keep');
  host.close();
  const work = await readWork(root, continuationId);
  const ver = versionOf(work, version.preview.previewId);
  assert.deepEqual(ver.speech.entries, [{
    relation: 'keep',
    utterances: [
      {
        speaker: P02, text: X11,
        heard: [{ holder: P03, fragment: X11, channel: 'heard', recognizedFrom: P02 }],
        heardState: 'complete',
      },
      {
        speaker: P01, text: X11,
        heard: [{ holder: P03, fragment: X11, channel: 'heard', recognizedFrom: P01 }],
        heardState: 'complete',
      },
    ],
  }]);

  const host2 = await createStageHarness(t, { root, responses: silentResponses([P01, P03]) });
  const binder = callerFor(host2.host, root, { sessionId: 'bind-session-sameword' });
  const binding = await bindTrial(binder.call, host2.host, { callId: 'bind-sameword', select: () => true });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  const reader = callerFor(host2.host, root, { sessionId: 'fresh-reader-session-sameword' });
  const bopen = await reader.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: {
      location: ROOM,
      participants: [{ holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' }],
    },
  });
  assert.equal(bopen.ok, true, JSON.stringify(bopen));
  const bdispatch = await reader.call('writing_actor_stage', { action: 'dispatch', sceneId: bopen.scene.sceneId });
  assert.equal(bdispatch.ok, true, JSON.stringify(bdispatch));
  const { packets: newPackets, promptHashes: newPromptHashes } = packetsOf(host2.runtime.calls);
  const newCalls = callsSnapshot(host2.runtime.calls);

  assert.deepEqual(newPackets[P03].priorScene, {
    said: [],
    heard: [
      { channel: 'heard', fragment: X11, recognizedFrom: P02, times: 1 },
      { channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 },
    ],
  }, '同字不同来源必须各留一行，不能按文字合并，也不能补名或改源');
  assert.deepEqual(newPackets[P01].priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.equal(JSON.stringify(newPackets).includes(M66), false);
  assert.equal(JSON.stringify(newPackets).includes('P02'), true, 'P02 自己的旧说可在 P03 的旧听闻来源中出现，但不得补到 P01');
  assert.equal(JSON.stringify(newPackets[P01]).includes(P02), false);

  const c = traceReceiver({ first: oldCalls, later: newCalls, holder: P03 });
  assert.deepEqual(c, {
    first: { saw: 1, heard: 2, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 2 },
  });
  const p01Trace = traceReceiver({ first: dispatchCalls, later: newCalls, holder: P01 });
  assert.deepEqual(p01Trace.later, { saw: 0, heard: 0, did: 0, priorSaid: 1, priorHeard: 0 });
  assertVersionTrace(work, ver.preview.previewId, ver.versionId, { sameVersionCards: 1, speechStatus: 'recorded' }, 'A3');

  t.diagnostic(`P04-A3_OBS ${JSON.stringify({
    case: 'WS-same-word',
    selectionOrder: selected.selected.map(item => item.actor),
    views: normalizedViews(views),
    priorP03: {
      channels: packetOf(oldP03Call).perceived.map(item => `${item.channel}:${item.fragment}@${item.recognizedFrom}`),
      receipt: next.actionReceipt.items,
    },
    speechEntries: {
      order: ver.speech.entries[0].utterances.map(item => item.speaker),
      count: ver.speech.entries[0].utterances.length,
    },
    nextScene: {
      P03: newPackets[P03],
      P01: newPackets[P01],
      requestHashes: newPromptHashes,
      receiver: c,
    },
    unproven: [
      '只证明同字来自两个已认出的人时，旧说听按两项分别计数；不证明三人对“同一句话”理解相同。',
      '不证明动作完成，也不证明 P03 会把两个来源记成同一事件或不同事件。',
    ],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A4 · 收件未核：实际请求里有材料，但 045 回执只到 unknown，下一场不冒充实听 */
/* ------------------------------------------------------------------ */
function unverifiedActorRuntime(responses, actor) {
  const base = createFakeActorRuntime({ responses });
  return {
    calls: base.calls,
    preflight: input => base.preflight(input),
    async run(request) {
      if (request.actor !== actor) return base.run(request);
      const outcome = await base.run(request);
      if (outcome.status === 'candidate') {
        return { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } };
      }
      return outcome;
    },
  };
}

test('A4 收件未核：P03 实际请求带 X11 与 M66，回执 saw=unknown，下一场不把未核听闻写成 priorScene', async t => {
  const responses = { P01: SPEAKING, P03: SILENT };
  const result = await runP01Case(t, {
    id: 'HS-unverified',
    includeAction: true,
    draftText: DRAFT,
    oldRuntime: unverifiedActorRuntime(responses, P03),
  });

  assert.deepEqual(packetOf(result.oldP03Call).perceived, [
    { channel: 'heard', fragment: X11, recognizedFrom: P01 },
    { channel: 'saw', fragment: M66, recognizedFrom: P01 },
  ], '实际运行端请求里确实有听到和看到材料');
  assert.equal(result.oldP03Evidence?.requestVerified, false, '旧场 P03 回包应标为请求未核');
  assert.deepEqual(result.next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'unknown' }] }],
  }, '来源仍核到，但实际收件未核只能是 unknown');
  assertSelectionTrace(traceSelection({ select: result.selected, next: result.next, views: result.views }), result.next.actionReceipt, 'A4');

  // 请求未核不成为实听证据：下一场 P03 没有 priorScene；P01 的实说仍保留。
  assert.equal(Object.hasOwn(result.newPackets[P03], 'priorScene'), false, '未核请求不能在下场冒充已实听');
  assert.deepEqual(result.newPackets[P01].priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.equal(result.ver.speech.status, 'recorded');
  assert.equal(result.ver.speech.partial, true);
  assert.deepEqual(result.ver.speech.entries, [{
    relation: 'keep',
    utterances: [{ speaker: P01, text: X11, heard: [], heardState: 'undecided' }],
  }]);
  assert.equal(JSON.stringify(result.newPackets).includes(M66), false);
  assert.equal(JSON.stringify(result.newPackets[P03]).includes(X11), false, 'P03 下一场不应因未核请求拿到旧听闻');

  const c = traceReceiver({ first: result.oldCalls, later: result.newCalls, holder: P03 });
  assert.deepEqual(c, {
    first: { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 0 },
  }, 'C 只报实际发出的材料；首场 saw/heard 计数不等于已核收件');
  assertVersionTrace(
    result.work, result.ver.preview.previewId, result.ver.versionId,
    { sameVersionCards: 1, speechStatus: 'recorded' }, 'A4',
  );

  t.diagnostic(`P04-A4_OBS ${JSON.stringify({
    case: 'HS-unverified',
    oldP03: {
      requests: 1,
      channels: packetOf(result.oldP03Call).perceived.map(item => `${item.channel}:${item.fragment}@${item.recognizedFrom}`),
      requestVerified: result.oldP03Evidence?.requestVerified,
      receipt: result.next.actionReceipt.items,
    },
    draft: { sha256: result.version.draft.textSha256, retention: 'keep' },
    speech: { status: result.ver.speech.status, partial: result.ver.speech.partial, entries: result.ver.speech.entries },
    nextScene: { P03: result.newPackets[P03], P01: result.newPackets[P01], receiver: c },
    unproven: [
      '实际请求带材料不等于程序已核实收件；C 的首场计数只表示发出材料，045 回执已另列 unknown。',
      '不证明 P03 是否看见/听见、是否理解或记住；只证明未核请求没有进入下一场 priorScene。',
    ],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A5 · 未入稿的动作：旧场实收并转送，正文不写，下一场仍只带说听       */
/* ------------------------------------------------------------------ */
test('A5 未入稿的动作：旧场 M66 已实际转送，正文只写 X11，下一场材料仍只来自说听取舍', async t => {
  const result = await runP01Case(t, {
    id: 'HS-action-not-in-draft',
    includeAction: true,
    draftText: DRAFT_NO_ACTION,
  });

  assert.deepEqual(packetOf(result.oldP03Call).perceived, [
    { channel: 'heard', fragment: X11, recognizedFrom: P01 },
    { channel: 'saw', fragment: M66, recognizedFrom: P01 },
  ]);
  assert.deepEqual(result.next.actionReceipt, {
    scope: 'stage_next_only', fromBeat: 1, toBeat: 2, unresolvedCount: 0,
    items: [{ selectedIndex: 0, form: 'with_speech', origin: 'verified', saw: [{ viewIndex: 1, receipt: 'verified' }] }],
  });
  assert.equal(result.binding.text, DRAFT_NO_ACTION);
  assert.equal(result.binding.textSha256, shaText(DRAFT_NO_ACTION));
  assert.equal(result.binding.text.includes(M66), false, '这版正文确实没有写动作');
  assert.equal(result.ver.speech.status, 'recorded');
  assert.deepEqual(result.ver.speech.entries, [{
    relation: 'keep',
    utterances: [{
      speaker: P01, text: X11,
      heard: [{ holder: P03, fragment: X11, channel: 'heard', recognizedFrom: P01 }],
      heardState: 'complete',
    }],
  }]);
  assert.deepEqual(result.newPackets[P03].priorScene, {
    said: [], heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
  });
  assert.deepEqual(result.newPackets[P01].priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.equal(JSON.stringify(result.newPackets).includes(M66), false);
  const c = traceReceiver({ first: result.oldCalls, later: result.newCalls, holder: P03 });
  assert.deepEqual(c, {
    first: { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1 },
  });
  assertSelectionTrace(traceSelection({ select: result.selected, next: result.next, views: result.views }), result.next.actionReceipt, 'A5');

  t.diagnostic(`P04-A5_OBS ${JSON.stringify({
    case: 'HS-action-not-in-draft',
    oldP03: {
      channels: packetOf(result.oldP03Call).perceived.map(item => `${item.channel}:${item.fragment}@${item.recognizedFrom}`),
      receipt: result.next.actionReceipt.items,
    },
    version: { sha256: result.binding.textSha256, hasActionText: result.binding.text.includes(M66) },
    nextScene: { P03: result.newPackets[P03], P01: result.newPackets[P01], receiver: c },
    unproven: [
      '动作确实进入旧场已核请求，但未写进这版正文；不能由正文没写推出人物没看到，也不能由实际看到推出正文必须写。',
      '不证明主笔应否把动作写进稿；只证明下一场材料来自说听条目，不从正文补猜动作。',
    ],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A6 · 换版且引文同位置、改稿另审、同版第二卡：卡/版身份不因同文或同位置混用 */
/* ------------------------------------------------------------------ */
test('A6 引文同位置异版、改稿另审与同版第二卡：绑定第二卡后下一场仍不夹带动作', async t => {
  const fixture = await createProject(t, { title: '并行04-A-换版同位置' });
  const root = fixture.root;
  const host = await createStageHarness(t, {
    root,
    responses: { P01: SPEAKING, P03: SILENT },
  });
  const writer = callerFor(host.host, root, { sessionId: 'writer-session' });
  const { continuationId, sceneId } = await beginAndOpen(writer, [P01, P03]);
  const dispatched = await writer.call('writing_actor_stage', { action: 'dispatch', sceneId, wake: [P01] });
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  const p01 = candidateOf(dispatched, P01);
  const selected = await writer.call('writing_actor_stage', {
    action: 'select', sceneId, candidateIds: [p01.candidateId],
  });
  assert.equal(selected.ok, true, JSON.stringify(selected));
  const views = [
    { fromCandidateId: p01.candidateId, toHolder: P03, fragment: X11, basis: 'P03 听见 P01 发言', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: p01.candidateId, toHolder: P03, fragment: M66, basis: 'P03 看见 P01 动作', channel: 'saw', recognizedFrom: P01 },
  ];
  const dispatchCalls = callsSnapshot(host.runtime.calls);
  const next = await writer.call('writing_actor_stage', { action: 'next', sceneId, views, wake: [P03] });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.equal(next.rows.find(row => row.actor === P03)?.status, 'silent');

  // 同一旧场、同一份 speechRef；先后冻结并各自同版审核 / 出卡。
  const version1 = await freezeVersion(writer.call, continuationId, DRAFT, next.speechRef, 'keep');
  const version2 = await freezeVersion(writer.call, continuationId, DRAFT_REVISED, next.speechRef, 'keep');
  const secondCard = await writer.call('writing_preview', {
    continuationId, draftId: version2.draft.draftId,
  });
  assert.equal(secondCard.ok, true, JSON.stringify(secondCard));
  assert.notEqual(secondCard.previewId, version2.preview.previewId);

  host.close();
  const work = await readWork(root, continuationId);
  const v1 = versionOf(work, version1.preview.previewId);
  const v2 = versionOf(work, version2.preview.previewId);
  const v2Card = work.previews.find(item => item.previewId === secondCard.previewId);
  assert.ok(v2Card?.trialSource, '同版第二卡也应有来源标识');
  assert.equal(v2Card.trialSource.versionId, v2.versionId, '同版第二卡共用 versionId');
  assert.notEqual(v1.versionId, v2.versionId, '改稿另审必须产生不同版本');
  assert.notEqual(v1.preview.draftTextSha256, v2.preview.draftTextSha256);
  assert.equal(v1.preview.draftTextSha256, shaText(DRAFT));
  assert.equal(v2.preview.draftTextSha256, shaText(DRAFT_REVISED));
  assert.equal(v1.speech.status, 'recorded');
  assert.equal(v2.speech.status, 'recorded');
  assert.equal(work.previews.filter(item => item.trialSource?.versionId === v2.versionId).length, 2, '同版应有第二张卡');

  // D 线：精确指定 previewId 与 versionId；同版双卡计 2，错卡或错版一律 null。
  const dV2 = assertVersionTrace(work, secondCard.previewId, v2.versionId, { sameVersionCards: 2, speechStatus: 'recorded' }, 'A6-V2-second-card');
  assert.equal(dV2.productCards, 2);
  assert.equal(traceVersion({ work, previewId: v1.preview.previewId, versionId: v2.versionId }), null, '旧版卡不能借给新版');
  assert.equal(traceVersion({ work, previewId: secondCard.previewId, versionId: v1.versionId }), null, '同版第二卡不能借给旧版');
  assertVersionTrace(work, v1.preview.previewId, v1.versionId, { sameVersionCards: 1, speechStatus: 'recorded' }, 'A6-V1');

  // E 线：引文在两个版本中位于同一位置，但版本身份不同，不能以同位置互认。
  const e1 = { points: [{ offset: 0, line: 1 }], more: false };
  const e2 = { points: [{ offset: 0, line: 1 }], more: false };
  assertQuoteTrace({ text: DRAFT, quote: QUOTE, versionId: v1.versionId, expectedVersionId: v1.versionId }, e1, 'A6-V1-quote');
  assertQuoteTrace({ text: DRAFT_REVISED, quote: QUOTE, versionId: v2.versionId, expectedVersionId: v2.versionId }, e2, 'A6-V2-quote');
  assert.equal(locatePreviewBasis(DRAFT, QUOTE).points[0].offset, locatePreviewBasis(DRAFT_REVISED, QUOTE).points[0].offset, '两版引文位置相同');
  assert.equal(traceQuote({ text: DRAFT, quote: QUOTE, versionId: v1.versionId, expectedVersionId: v2.versionId }), null, '引文同位置不能代替版本一致');
  assert.equal(traceQuote({ text: DRAFT_REVISED, quote: QUOTE, versionId: v2.versionId, expectedVersionId: v1.versionId }), null, '引文同位置不能代替版本一致');
  assert.equal(traceQuote({ text: DRAFT, quote: QUOTE, versionId: v1.versionId }), null, '缺 expectedVersionId 不得默认');

  // 重新从磁盘建宿主，选中 V2 的同版第二卡（卡尾）；再换新会话 open→dispatch。
  const host2 = await createStageHarness(t, { root, responses: silentResponses([P01, P03]) });
  const binder = callerFor(host2.host, root, { sessionId: 'bind-session-a6' });
  const binding = await bindTrial(binder.call, host2.host, {
    callId: 'bind-a6-second-card',
    select: byCardTail(secondCard.previewId),
  });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  assert.equal(binding.source.previewId, secondCard.previewId, '必须绑定指定的第二张卡');
  assert.equal(binding.source.versionId, v2.versionId, '绑定的版本必须是改稿后的新版');
  assert.equal(binding.text, DRAFT_REVISED);
  assert.equal(binding.textSha256, shaText(DRAFT_REVISED));

  const reader = callerFor(host2.host, root, { sessionId: 'fresh-reader-session-a6' });
  const bopen = await reader.call('writing_actor_stage', {
    action: 'open', trialTaskId: binding.trialTaskId,
    scene: {
      location: ROOM,
      participants: [{ holder: P01, feedback: 'now' }, { holder: P03, feedback: 'now' }],
    },
  });
  assert.equal(bopen.ok, true, JSON.stringify(bopen));
  const bdispatch = await reader.call('writing_actor_stage', { action: 'dispatch', sceneId: bopen.scene.sceneId });
  assert.equal(bdispatch.ok, true, JSON.stringify(bdispatch));
  const { packets: newPackets, promptHashes: newPromptHashes } = packetsOf(host2.runtime.calls);

  assert.deepEqual(newPackets[P03].priorScene, {
    said: [], heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
  }, '改稿没有改说听取舍；下一场仍只投同版说听');
  assert.deepEqual(newPackets[P01].priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.equal(JSON.stringify(newPackets).includes(M66), false, '改稿或换卡不把动作带进下一场');
  assert.equal(JSON.stringify(newPackets).includes('没有做'), false, '正文措辞不自动成为下一场材料');
  const oldCalls = callsSnapshot(host.runtime.calls.slice(dispatchCalls.length));
  assert.deepEqual(oldCalls.map(call => call.actor), [P03]);
  const c = traceReceiver({ first: oldCalls, later: callsSnapshot(host2.runtime.calls), holder: P03 });
  assert.equal(c.first.saw, 1);
  assert.equal(c.first.heard, 1);
  assert.equal(c.later.priorHeard, 1);
  assert.equal(c.later.saw, 0);
  assert.equal(c.later.heard, 0);

  t.diagnostic(`P04-A6_OBS ${JSON.stringify({
    case: 'H-back-revised',
    versions: {
      v1: { draftSha256: v1.preview.draftTextSha256, quoteOffset: locatePreviewBasis(DRAFT, QUOTE).points[0].offset },
      v2: { draftSha256: v2.preview.draftTextSha256, quoteOffset: locatePreviewBasis(DRAFT_REVISED, QUOTE).points[0].offset, sameVersionCards: dV2.productCards },
    },
    quoteSamePosition: true,
    versionIdentityDiffers: v1.versionId !== v2.versionId,
    binding: { version: 'v2', card: 'v2-second', textSha256: binding.textSha256 },
    nextScene: { P03: newPackets[P03], P01: newPackets[P01], requestHashes: newPromptHashes, receiver: c },
    unproven: [
      '引文同位置只说明原文定位相同；不证明两版是同一事件、同一人物经验或同一版。',
      '不改正文措辞、不改说听取舍时，下一场材料不因版本换新而多出动作；不能据此说改稿会影响人物记忆。',
    ],
  })}`);
});

/* ------------------------------------------------------------------ */
/* A7 · 绑定首拍只出一拍：明确拒绝 next，不产生新请求或说听引用        */
/* ------------------------------------------------------------------ */
test('A7 试读绑定首拍只打一拍：next 明确拒绝，零新请求、零回执、零 speechRef', async t => {
  const result = await runP01Case(t, {
    id: 'HS-bound-next-blocked',
    includeAction: true,
    draftText: DRAFT,
  });
  assert.equal(result.bopen.ok, true);
  assert.equal(result.bopen.scene.kind, 'stage-trial-bind');
  assert.equal(result.bopen.limits.maxBeats, 1);
  const beforeCalls = result.host2.runtime.calls.length;
  assert.equal(beforeCalls, 2, '绑定首拍 dispatch 已发 P01、P03 两次请求');
  const beforeRegistered = [...result.host2.host.registered.keys()].sort();

  const rejectedNext = await result.reader.call('writing_actor_stage', {
    action: 'next',
    sceneId: result.bopen.scene.sceneId,
    views: [{
      fromCandidateId: 'not-a-real-candidate',
      toHolder: P03,
      fragment: X11,
      basis: '尝试继续下一拍',
      channel: 'heard',
    }],
    wake: [P03],
  });
  assert.equal(rejectedNext.ok, false, JSON.stringify(rejectedNext));
  assert.equal(rejectedNext.code, 'stage_trial_next_unavailable', '绑定首拍必须明确拒绝 next');
  assert.equal(Object.hasOwn(rejectedNext, 'actionReceipt'), false, '被拒绝的 next 不产生动作回执');
  assert.equal(Object.hasOwn(rejectedNext, 'speechRef'), false, '被拒绝的 next 不产生说听引用');
  assert.equal(result.host2.runtime.calls.length, beforeCalls, '被拒绝的 next 不再发任何请求');
  assert.deepEqual([...result.host2.host.registered.keys()].sort(), beforeRegistered);

  const rejectedSelect = await result.reader.call('writing_actor_stage', {
    action: 'select',
    sceneId: result.bopen.scene.sceneId,
    candidateIds: ['not-a-real-candidate'],
  });
  assert.equal(rejectedSelect.ok, false, JSON.stringify(rejectedSelect));
  assert.equal(rejectedSelect.code, 'stage_trial_selection_unavailable', '绑定首拍只出候选，不选用');
  assert.equal(result.host2.runtime.calls.length, beforeCalls, '被拒绝的 select 不再发请求');

  t.diagnostic(`P04-A7_OBS ${JSON.stringify({
    case: 'HS-bound-next-blocked',
    bound: { maxBeats: result.bopen.limits.maxBeats, dispatchRequests: beforeCalls, sceneKind: result.bopen.scene.kind },
    rejectedNext: { ok: rejectedNext.ok, code: rejectedNext.code, newRequests: result.host2.runtime.calls.length - beforeCalls, hasReceipt: Object.hasOwn(rejectedNext, 'actionReceipt'), hasSpeechRef: Object.hasOwn(rejectedNext, 'speechRef') },
    rejectedSelect: { ok: rejectedSelect.ok, code: rejectedSelect.code },
    unproven: [
      '只证明绑定首拍在当前入口被限为一拍；不证明将来产品不会开放多拍绑定，也不改调度。',
      '拒绝不改变旧场事实；不证明动作完成或人物意图。',
    ],
  })}`);
});

test('A8 同一人两拍都被唤醒：只核本拍，不把上一拍的空感知当本拍或判为重复', async t => {
  const x = await runP01Case(t, { id: 'double-wake', includeAction: true, draftText: DRAFT, wakeReceiverEarly: true });
  assert.deepEqual(x.dispatchCalls.map(call => call.actor), [P01, P03]);
  assert.deepEqual(packetOf(x.dispatchCalls[1]).perceived, []);
  assert.deepEqual(x.oldCalls.map(call => call.actor), [P03]);
  assert.deepEqual(packetOf(x.oldCalls[0]).perceived.map(v => v.channel), ['heard', 'saw']);
  assert.equal(x.next.actionReceipt.items[0].saw[0].receipt, 'verified');
  assert.deepEqual(traceReceiver({ first: x.oldCalls, later: x.newCalls, holder: P03 }), {
    first: { saw: 1, heard: 1, did: 0, priorSaid: 0, priorHeard: 0 },
    later: { saw: 0, heard: 0, did: 0, priorSaid: 0, priorHeard: 1 },
  });
});
