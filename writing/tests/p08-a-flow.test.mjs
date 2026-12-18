/**
 * 并行 08 A1｜真实绑定试演接入与三线组合测试（只组合真实调用链，不另造实现）。
 *
 * 全部材料为临时项目、合成编号与短串；真实 WritingService、真实 ActorStage、原
 * actorPrompt、真实 readDraft、真实哈希端口与离线编号运行时替身。不读任务书/源码/日志
 * 当行为答案，不调用真实模型、真实演员、外部 API、真实作品或其它工作区。
 */

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { ActorStage } from '../dist/application/actor-stage.js';
import { WritingService } from '../dist/application/writing-service.js';
import { prepareBoundRehearsal } from '../dist/application/bound-rehearsal.js';
import { readReviewEvidence } from '../dist/application/review-evidence.js';
import { traceWorldFollowup } from '../dist/domain/world-followup.js';
import { traceLineImpact } from '../dist/domain/line-impact.js';
import { traceBeatDraft } from '../dist/domain/beat-draft-trace.js';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { parsePlotlineLedger } from '../dist/domain/plotline-ledger.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { applyKnowledgeChanges, applyStoryChanges } from '../dist/index.js';
import { createFixture } from './support/fixtures.mjs';
import {
  A32,
  A32_HALF,
  DRAFT as P06_DRAFT,
  P04,
  ROOM as P06_ROOM,
  X11,
  actionChoiceFor,
  bindCard,
  choiceView,
  createPluginStageHost,
  createProject as createP06Project,
  dispatchAndSelect,
  dispatchBound,
  freeze as freezeP06,
  nextBeat,
  openBound,
  openScene as openP06Scene,
  passReview,
  preview as previewP06,
} from './support/p06-a-host.mjs';
import { createManualStageHost } from './support/p05-a-host.mjs';
import {
  EXPECTED_A,
  P01,
  P02,
  P03,
  RAW_BODY_A,
  bindSingleProject,
  bindTrial,
  bindingPathOf,
  callerFor,
  changedKeys,
  createActorHost,
  createFakeActorRuntime,
  createPreview,
  entriesA,
  installSpeech,
  mutateSpeechOneSide,
  packetOf,
  snapshot,
  wrapRuntime,
} from './support/bound-beat-fixture.mjs';

const ROOM = 'ROOM-A1';
const P01_SPEECH = 'Q81改放七号格';
const P01_ACTION = 'P01把木牌翻面';
const P02_CURRENT_SAW = 'P01举起木牌';
const P01_CURRENT_HEARD = 'P02轻咳一声';
const P01_NOTE = 'P91私下另有打算';
const P02_NOTE = 'P92没有开口';

const CHAPTER_TEXT = '旧事：P01看见Q71落在井边。\n';
const OLD_QUOTE = '旧事：P01看见Q71落在井边。';
const OLD_PERCEIVED = 'Q71落在井边';
const KNOWLEDGE_ID = 'K1';
const EXPECTED_KNOWLEDGE = Object.freeze({
  text: OLD_PERCEIVED,
  acquisition: 'witnessed',
  belief: 'doubts',
  memory: 'remembers',
});
const EXPECTED_PACKET_MEMORY = Object.freeze({
  text: OLD_PERCEIVED,
  channel: 'witnessed',
  belief: 'doubts',
  memory: 'remembers',
});
const ALT_REV = `sha256:${'e'.repeat(64)}`;
const FUTURE_REV = `sha256:${'f'.repeat(64)}`;

/** 两个角色：P01 带动作发言，P02 主动沉默；私有备注只给写手，不进材料包。 */
function responses() {
  return {
    [P01]: () => ({ outcome: 'speak', text: P01_SPEECH, actionText: P01_ACTION, privateNote: P01_NOTE }),
    [P02]: () => ({ outcome: 'silent', text: '', privateNote: P02_NOTE }),
  };
}

function roomScene() {
  return {
    location: ROOM,
    participants: [
      { holder: P01, feedback: 'now', position: '手里拿着木牌' },
      { holder: P02, feedback: 'now' },
    ],
    perceptions: [
      { holder: P02, channel: 'saw', fragment: P02_CURRENT_SAW, basis: 'P02在场看见动作' },
      { holder: P01, channel: 'heard', fragment: P01_CURRENT_HEARD, basis: 'P01听见轻咳', recognizedFrom: P02 },
    ],
  };
}

function stageService(fixture) {
  return new WritingService({
    author: fixture.author,
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
}

function contextFor(fixture, sessionId = 'a1-session') {
  return { sessionId, workspace: fixture.backend.workspace };
}

function makeStage(runtime, materials, verifyScene, prefix = 'a1') {
  let count = 0;
  return new ActorStage({
    runtime,
    materials,
    verifyScene,
    now: () => '2026-01-01T00:00:00.000Z',
    nextTrialSceneId: () => `${prefix}-${String(++count)}`,
    timeoutMs: 2000,
    maxConcurrent: 3,
  });
}

async function openAndDispatch(stage, identity, scene) {
  const opened = stage.open(identity, scene);
  assert.equal(opened.ok, true, `open 失败：${JSON.stringify(opened)}`);
  const dispatched = await stage.dispatch(identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, `dispatch 失败：${JSON.stringify(dispatched)}`);
  return { opened, dispatched };
}

function callsByActor(runtime) {
  const calls = {};
  for (const call of runtime.calls) {
    assert.equal(calls[call.actor], undefined, `同一 actor 出现多次调用：${call.actor}`);
    calls[call.actor] = call;
  }
  return calls;
}

function withoutMemories(packet) {
  const { memories, ...rest } = packet;
  return rest;
}

function assertNoMarkers(value, markers, label = '') {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `${label} 不得包含 ${marker}`);
  }
}

function assertTopFailure(result, code, label = '') {
  assert.notEqual(result, null, `${label} 结果不能为空`);
  assert.equal(result.ok, false, `${label} 应失败：${JSON.stringify(result)}`);
  assert.equal(result.code, code, `${label} 错误码不符：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok'], `${label} 顶层失败只能有 ok/code`);
}

function assertStalePort(result, label = '') {
  assert.notEqual(result, null, `${label} 端口结果不能为空`);
  assert.equal(result.ok, false, `${label} 应拒绝：${JSON.stringify(result)}`);
  assert.equal(result.code, 'rehearsal_stale', `${label} 错误码不符：${JSON.stringify(result)}`);
  assert.equal(result.message, '试演依据待核', `${label} 端口消息应为固定安全值`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok'], `${label} 端口失败键不合法`);
}

function assertPreparedIdentity(identity, binding, fixture, ctx) {
  assert.equal(identity.kind, 'stage-trial-bind');
  assert.equal(identity.registered, false);
  assert.equal(identity.opening, false);
  assert.equal(identity.sessionId, ctx.sessionId);
  assert.equal(identity.workspaceKey, ctx.workspace.rootDisplay);
  assert.equal(identity.projectId, binding.source.projectId);
  assert.equal(identity.branchId, binding.source.branchId);
  assert.deepEqual(identity.predecessor, binding.source.predecessor);
  assert.equal(Object.hasOwn(identity, 'sceneId'), false, '返回身份不得带 sceneId');
  assert.equal(Object.hasOwn(identity, 'continuationId'), false, '绑定身份不得带普通 continuationId');
  assert.deepEqual(identity.trialBinding, {
    trialTaskId: binding.trialTaskId,
    projectDir: binding.source.projectDir,
    sourceContinuationId: binding.source.sourceContinuationId,
    versionId: binding.source.versionId,
    previewId: binding.source.previewId,
    draftId: binding.source.draftId,
    reviewId: binding.source.reviewId,
    textSha256: binding.textSha256,
  });
  assert.equal(Object.keys(identity.trialBinding).length, 8);
  assert.equal(identity.trialBinding.projectDir, binding.source.projectDir);
  assert.equal(identity.trialBinding.projectDir, '.');
  assert.ok(fixture.root.length > 0);
}

function fullScene(identity, actors = [P01, P02], overrides = {}) {
  return {
    ...identity,
    sceneId: 'manual-a1-scene',
    location: ROOM,
    participants: actors.map(holder => ({ holder, feedback: 'now' })),
    perceptions: [],
    unresolved: [],
    beat: 1,
    epoch: 1,
    withdrawn: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

async function readProjectRaw(root) {
  return JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
}

async function writeProjectRaw(root, raw) {
  await writeFile(join(root, '.writing', 'project.json'), `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
}

async function seedKnowledge(root, { actor, knowledgeId, chapter, quote, perceivedText, belief = 'doubts' }) {
  const raw = await readProjectRaw(root);
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, `播种前索引应合法：${JSON.stringify(parsed.ok ? [] : parsed.errors)}`);
  const applied = applyKnowledgeChanges(
    parsed.index.knowledgeRecords,
    [{
      holder: actor,
      content: perceivedText,
      acquisition: 'witnessed',
      belief,
      memory: 'remembers',
      perceivedText,
      basisQuote: quote,
    }],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote },
    'main',
    () => knowledgeId,
  );
  assert.equal(applied.ok, true, `播种 knowledge 失败：${JSON.stringify(applied)}`);
  raw.knowledgeRecords = applied.records;
  await writeProjectRaw(root, raw);
  return applied.records[applied.records.length - 1];
}

function chapterPathOf(root, chapter) {
  return join(root, ...chapter.file.split('/'));
}

function pointIn(text, quote, chapterIndex = undefined) {
  const lf = text.replace(/\r\n?/gu, '\n');
  const offset = lf.indexOf(quote);
  assert.ok(offset >= 0, `引文应存在：${quote}`);
  const line = lf.slice(0, offset).split('\n').length;
  return chapterIndex === undefined ? { offset, line } : { chapterIndex, offset, line };
}

/** 绑定一个两章临时作品：第一章放旧经历，第二章为真实前章；可另装说听。 */
async function bindTwoChapter(t, { responsePlan = {}, entries = entriesA(), callId = 'a1-2ch-bind' } = {}) {
  const fixture = await createFixture({
    title: '并行08-A1双章',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-旧事.md': CHAPTER_TEXT,
        '第002章-前章.md': '前章：P01在井边停下。\n',
      },
    }],
  });
  t.after(() => fixture.cleanup());
  const actorHost = createActorHost(t, fixture.root, { mode: 'stage', responses: responsePlan });
  const c = callerFor(actorHost.host, fixture.root);
  const version = await createPreview(c.call, RAW_BODY_A, { previews: 1 });
  if (entries !== undefined) await installSpeech(version.workPath, entries, { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(c.call, actorHost.host, { callId });
  assert.equal(binding.ok, true, `双章绑定失败：${JSON.stringify(binding)}`);
  return { fixture, host: actorHost.host, runtime: actorHost.runtime, c, version, binding };
}

function countingWorkspace(workspace) {
  const original = workspace.readText.bind(workspace);
  let count = 0;
  workspace.readText = async (...args) => {
    count += 1;
    return original(...args);
  };
  return {
    count: () => count,
    restore: () => { workspace.readText = original; },
  };
}

function countingService(real) {
  const counts = { read: 0, recheck: 0, query: 0 };
  return {
    counts,
    service: {
      readStageTrialSceneSnapshot: (...args) => {
        counts.read += 1;
        return real.readStageTrialSceneSnapshot(...args);
      },
      recheckStageTrialSceneSnapshot: (...args) => {
        counts.recheck += 1;
        return real.recheckStageTrialSceneSnapshot(...args);
      },
      queryActorKnowledge: (...args) => {
        counts.query += 1;
        return real.queryActorKnowledge(...args);
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* A1-01 · 原版 047 请求对照 + 显式选择只加本人一条                    */
/* ------------------------------------------------------------------ */

test('A1-01 真实绑定：无 pick 与原版逐人请求一致；显式 pick 只让本人多一条有据旧经历', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1核心', chapterText: CHAPTER_TEXT },
    responses: responses(),
    callId: 'a1-bind-1',
  });
  const { fixture, binding } = s;

  const parsedBefore = parseProjectIndex(await readProjectRaw(fixture.root));
  assert.equal(parsedBefore.ok, true, JSON.stringify(parsedBefore.ok ? [] : parsedBefore.errors));
  const chapter = parsedBefore.index.chapters.find(item => item.order === 1);
  assert.ok(chapter, '应有第一章');
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const before = await snapshot(fixture.root);

  // 原版工具链实际生成无 pick 的绑定首拍请求（同一绑定、同一现场）。
  assert.equal(s.runtime.calls.length, 0, '绑定本身不请求演员');
  const originalOpened = await s.c.call('writing_actor_stage', {
    action: 'open',
    trialTaskId: binding.trialTaskId,
    scene: roomScene(),
  });
  assert.equal(originalOpened.ok, true, JSON.stringify(originalOpened));
  const originalDispatched = await s.c.call('writing_actor_stage', {
    action: 'dispatch',
    sceneId: originalOpened.scene.sceneId,
  });
  assert.equal(originalDispatched.ok, true, JSON.stringify(originalDispatched));
  assert.equal(s.runtime.calls.length, 2);
  const originalCalls = callsByActor(s.runtime);

  // A1 无 pick：由真实 WritingService(stageTrialOnly) 与真实 ActorStage 实际 open/dispatch。
  const service = stageService(fixture);
  const ctx = contextFor(fixture, 'a1-session-nopick');
  const preparedNoPick = await prepareBoundRehearsal(
    { service, hasher: fixture.backend.hasher },
    ctx,
    { trialTaskId: binding.trialTaskId, actors: [P01, P02] },
  );
  assert.equal(preparedNoPick.ok, true, `无 pick 准备失败：${JSON.stringify(preparedNoPick)}`);
  assert.deepEqual(Object.keys(preparedNoPick).sort(), ['identity', 'materials', 'ok', 'verifyScene']);
  assertPreparedIdentity(preparedNoPick.identity, binding, fixture, ctx);

  const runtimeNoPick = createFakeActorRuntime({ responses: responses() });
  const stageNoPick = makeStage(runtimeNoPick, preparedNoPick.materials, preparedNoPick.verifyScene, 'a1-nopick');
  const { opened: openedNoPick, dispatched: dispatchedNoPick } = await openAndDispatch(stageNoPick, preparedNoPick.identity, roomScene());
  assert.equal(openedNoPick.scene.kind, 'stage-trial-bind');
  assert.equal(openedNoPick.scene.registered, false);
  assert.equal(openedNoPick.scene.opening, false);
  assert.equal(openedNoPick.scene.trialBinding.versionId, binding.source.versionId);
  assert.equal(runtimeNoPick.calls.length, 2);
  assert.deepEqual(dispatchedNoPick.rows.map(row => [row.actor, row.status]), [[P01, 'candidate'], [P02, 'silent']]);
  const callsNoPick = callsByActor(runtimeNoPick);

  // 未选择时逐人最终请求必须与原版工具链逐字一致（包括旧说听与匿名所见）。
  for (const actor of [P01, P02]) {
    assert.equal(callsNoPick[actor].prompt, originalCalls[actor].prompt, `${actor} 无 pick 请求应与 047 逐字一致`);
    assert.equal(callsNoPick[actor].prompt, actorPrompt(packetOf(callsNoPick[actor])), `${actor} 请求应为原 actorPrompt`);
  }

  // A1 显式选择 P01 的 K1：仍由真实 open/dispatch 生成最终请求。
  const preparedPick = await prepareBoundRehearsal(
    { service, hasher: fixture.backend.hasher },
    contextFor(fixture, 'a1-session-pick'),
    { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } },
  );
  assert.equal(preparedPick.ok, true, `pick 准备失败：${JSON.stringify(preparedPick)}`);
  assertPreparedIdentity(preparedPick.identity, binding, fixture, contextFor(fixture, 'a1-session-pick'));
  const runtimePick = createFakeActorRuntime({ responses: responses() });
  const stagePick = makeStage(runtimePick, preparedPick.materials, preparedPick.verifyScene, 'a1-pick');
  const { dispatched: dispatchedPick } = await openAndDispatch(stagePick, preparedPick.identity, roomScene());
  assert.equal(runtimePick.calls.length, 2);
  assert.deepEqual(dispatchedPick.rows.map(row => [row.actor, row.status]), [[P01, 'candidate'], [P02, 'silent']]);
  const callsPick = callsByActor(runtimePick);

  const p01Base = packetOf(callsNoPick[P01]);
  const p02Base = packetOf(callsNoPick[P02]);
  const p01Pick = packetOf(callsPick[P01]);
  const p02Pick = packetOf(callsPick[P02]);

  // P02（未被选）逐字不变；P01 只有 memories 多出一条，其他字段完全相同。
  assert.equal(callsPick[P02].prompt, callsNoPick[P02].prompt, '未选 P02 的最终请求应逐字相同');
  assert.deepEqual(p02Pick, p02Base, '未选 P02 的材料包应完全相同');
  assert.notEqual(callsPick[P01].prompt, callsNoPick[P01].prompt, '选中 P01 的请求应发生变化');
  assert.deepEqual(p01Pick.memories, [...p01Base.memories, EXPECTED_PACKET_MEMORY]);
  assert.deepEqual(withoutMemories(p01Pick), withoutMemories(p01Base), 'P01 只允许 memories 差这一条');
  assert.equal(
    callsPick[P01].prompt,
    actorPrompt({ ...p01Base, memories: [...p01Base.memories, EXPECTED_PACKET_MEMORY] }),
    'P01 实际最终请求应仅多出该条旧经历',
  );
  assert.equal(Object.hasOwn(p01Pick, 'priorHeard'), false, '不得走旧 priorHeard');
  assert.equal(Object.hasOwn(p01Pick, 'priorSaid'), false, '不得走旧 priorSaid');
  assert.equal(Object.hasOwn(p01Pick, 'ownOutward'), false, '绑定首拍不得带 ownOutward');

  // 旧说听、匿名所见、当前感知与本人旧经历各自留在自己的桶里，不串位。
  assert.deepEqual(p01Base.priorScene, EXPECTED_A[P01]);
  assert.deepEqual(p02Base.priorScene, EXPECTED_A[P02]);
  assert.deepEqual(p01Pick.priorScene, EXPECTED_A[P01]);
  assert.deepEqual(p02Pick.priorScene, EXPECTED_A[P02]);
  assert.deepEqual(p01Pick.perceived, [{ channel: 'heard', fragment: P01_CURRENT_HEARD, recognizedFrom: P02 }]);
  assert.deepEqual(p02Pick.perceived, [{ channel: 'saw', fragment: P02_CURRENT_SAW }]);
  assert.equal(Object.hasOwn(p02Pick.perceived[0], 'recognizedFrom'), false, '匿名所见不得补认源');
  assert.deepEqual(p01Base.memories, []);
  assert.deepEqual(p02Base.memories, []);
  assert.deepEqual(p02Pick.memories, []);

  for (const [packet, label] of [[p01Pick, 'P01'], [p02Pick, 'P02']]) {
    const prior = JSON.stringify(packet.priorScene);
    const perceived = JSON.stringify(packet.perceived);
    const memories = JSON.stringify(packet.memories);
    assert.equal(prior.includes(OLD_PERCEIVED), false, `${label}: 旧经历不应混入旧说听`);
    assert.equal(perceived.includes(OLD_PERCEIVED), false, `${label}: 旧经历不应混入当前感知`);
    assert.equal(memories.includes('X01'), false, `${label}: 旧说听不应混入 memories`);
    assert.equal(memories.includes('Y01'), false, `${label}: 旧说听不应混入 memories`);
    assert.equal(prior.includes(P01_CURRENT_HEARD), false, `${label}: 当前感知不应混入旧说听`);
    assert.equal(prior.includes(P02_CURRENT_SAW), false, `${label}: 匿名所见不应混入旧说听`);
  }
  assert.equal(JSON.stringify(p01Pick).includes(P01_CURRENT_HEARD), true, '当前听应在 P01 perceived');
  assert.equal(JSON.stringify(p02Pick).includes(P02_CURRENT_SAW), true, '匿名所见应在 P02 perceived');
  assert.equal(JSON.stringify(p01Pick).includes(P02_CURRENT_SAW), false, 'P01 不得收到 P02 的匿名所见');
  assert.equal(JSON.stringify(p02Pick).includes(P01_CURRENT_HEARD), false, 'P02 不得收到 P01 的当前听闻');
  assert.equal(JSON.stringify(p01Pick).includes(P01_NOTE), false, '私念不得进材料包');
  assert.equal(JSON.stringify(p02Pick).includes(P02_NOTE), false, '私念不得进材料包');

  // 全程只读：文件清单与每个文件哈希前后不变。
  assert.deepEqual(changedKeys(before, await snapshot(fixture.root)), [], '绑定/选择/试演不得写文件');
});

/* ------------------------------------------------------------------ */
/* A1-02 · 参数与绑定门槛                                              */
/* ------------------------------------------------------------------ */

test('A1-02 坏参数零调用 invalid；缺说听、损坏说听与坏绑定文件一律 binding', async t => {
  const fixture = await createFixture({
    title: '并行08-A1参数',
    branches: [{ id: 'main', title: '主线', dir: '正文', chapters: { '第001章-起点.md': CHAPTER_TEXT } }],
  });
  t.after(() => fixture.cleanup());
  const ctx = contextFor(fixture, 'a1-invalid');
  const counts = { read: 0, recheck: 0, query: 0, hash: 0 };
  const stubService = {
    readStageTrialSceneSnapshot: async () => { counts.read += 1; return { ok: false, code: 'should_not_call' }; },
    recheckStageTrialSceneSnapshot: async () => { counts.recheck += 1; return { ok: false, code: 'should_not_call' }; },
    queryActorKnowledge: async () => { counts.query += 1; return { ok: false, code: 'should_not_call' }; },
  };
  const stubHasher = { sha256: async () => { counts.hash += 1; return `sha256:${'0'.repeat(64)}`; } };
  const validId = `trialbind-${'a'.repeat(24)}`;
  const base = { trialTaskId: validId, actors: [P01, P02] };
  const sparseActors = [P01, P02];
  delete sparseActors[1];
  sparseActors.length = 2;
  const extraPropsActors = [P01, P02];
  extraPropsActors.note = 'x';
  const invalidCases = [
    ['缺 trialTaskId', { actors: [P01, P02] }],
    ['缺 actors', { trialTaskId: validId }],
    ['多余根字段', { ...base, text: '伪造正文' }],
    ['空 actors', { ...base, actors: [] }],
    ['重复 actor', { ...base, actors: [P01, P01] }],
    ['九个 actor', { ...base, actors: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'] }],
    ['actor 带首尾空白', { ...base, actors: [' P01', P02] }],
    ['稀疏 actors', { ...base, actors: sparseActors }],
    ['数组额外属性', { ...base, actors: extraPropsActors }],
    ['坏 trialTaskId', { ...base, trialTaskId: 'trialbind-short' }],
    ['坏 projectDir', { ...base, projectDir: '../outside' }],
    ['projectDir 非字符串', { ...base, projectDir: 7 }],
    ['pick 不在名单', { ...base, pick: { actor: P03, knowledgeId: 'K1' } }],
    ['pick 多余字段', { ...base, pick: { actor: P01, knowledgeId: 'K1', text: 'x' } }],
    ['pick 非对象', { ...base, pick: [] }],
    ['pick 知识号空白', { ...base, pick: { actor: P01, knowledgeId: ' K1 ' } }],
  ];
  for (const [label, input] of invalidCases) {
    const result = await prepareBoundRehearsal({ service: stubService, hasher: stubHasher }, ctx, input);
    assertTopFailure(result, 'invalid', label);
  }
  // 根不是普通对象也必须 invalid。
  const classInput = new (class Input { constructor() { this.trialTaskId = validId; this.actors = [P01]; } })();
  assertTopFailure(await prepareBoundRehearsal({ service: stubService, hasher: stubHasher }, ctx, classInput), 'invalid', '类实例根');
  // 依赖/上下文不可用按参数坏；同样零调用。
  assertTopFailure(await prepareBoundRehearsal({ service: stubService, hasher: stubHasher }, null, base), 'invalid', '坏 ctx');
  assertTopFailure(await prepareBoundRehearsal({ service: {}, hasher: stubHasher }, ctx, base), 'invalid', '坏 service');
  assert.deepEqual(counts, { read: 0, recheck: 0, query: 0, hash: 0 }, '坏参数不得触碰服务/哈希');

  // 缺说听的真实绑定：快照读应失败，A1 投影为 binding 且不查人物所知。
  const missing = await bindSingleProject(t, { entries: undefined, responses: {} });
  const missingCounts = countingService(stageService(missing.fixture));
  const missingResult = await prepareBoundRehearsal(
    { service: missingCounts.service, hasher: missing.fixture.backend.hasher },
    contextFor(missing.fixture, 'a1-missing-speech'),
    { trialTaskId: missing.binding.trialTaskId, actors: [P01, P02] },
  );
  assertTopFailure(missingResult, 'binding', '缺说听');
  assert.equal(missingCounts.counts.read, 1, '只调用原 readStageTrialSceneSnapshot 一次');
  assert.equal(missingCounts.counts.query, 0, '绑定失败不得查所知');
  assert.equal(missingCounts.counts.recheck, 0, '准备阶段不得复核');

  // 单侧损坏说听：原损坏门槛不能被绕过。
  const damaged = await bindSingleProject(t, { entries: entriesA(), responses: {} });
  await mutateSpeechOneSide(damaged.workPath, {
    recordPreviewId: damaged.version.previewIds[0],
    entries: [{
      relation: 'keep',
      utterances: [{ speaker: P01, text: 'DAMAGED-ONE-SIDE', heard: [], heardState: 'complete' }],
    }],
  });
  const damagedResult = await prepareBoundRehearsal(
    { service: stageService(damaged.fixture), hasher: damaged.fixture.backend.hasher },
    contextFor(damaged.fixture, 'a1-damaged-speech'),
    { trialTaskId: damaged.binding.trialTaskId, actors: [P01, P02] },
  );
  assertTopFailure(damagedResult, 'binding', '损坏说听');

  // 坏绑定文件（合法任务号存在但 JSON 损坏）：固定 binding，不回显路径/异常。
  const corrupt = await bindSingleProject(t, { entries: entriesA(), responses: {} });
  await writeFile(bindingPathOf(corrupt.fixture.root, corrupt.binding), '{not-json', 'utf8');
  const beforeCorruptRead = await snapshot(corrupt.fixture.root);
  const corruptResult = await prepareBoundRehearsal(
    { service: stageService(corrupt.fixture), hasher: corrupt.fixture.backend.hasher },
    contextFor(corrupt.fixture, 'a1-corrupt-bind'),
    { trialTaskId: corrupt.binding.trialTaskId, actors: [P01, P02] },
  );
  assertTopFailure(corruptResult, 'binding', '坏绑定文件');
  assertNoMarkers(corruptResult, ['SECRET', corrupt.fixture.root, '.writing', 'not-json'], '坏绑定失败');
  const corruptAfter = await snapshot(corrupt.fixture.root);
  assert.deepEqual(changedKeys(beforeCorruptRead, corruptAfter), [], '失败读取不得写文件');

  // 合法形状但不存在的绑定号：binding，且只走一次快照读取。
  const noBindingCounts = countingService(stageService(missing.fixture));
  const absent = await prepareBoundRehearsal(
    { service: noBindingCounts.service, hasher: missing.fixture.backend.hasher },
    contextFor(missing.fixture, 'a1-absent-bind'),
    { trialTaskId: `trialbind-${'0'.repeat(24)}`, actors: [P01, P02] },
  );
  assertTopFailure(absent, 'binding', '不存在绑定');
  assert.equal(noBindingCounts.counts.read, 1);
  assert.equal(noBindingCounts.counts.query, 0);
});

/* ------------------------------------------------------------------ */
/* A1-03 · 旧经历选择门槛（索引、原始形状、支线、更新、试稿与 C）       */
/* ------------------------------------------------------------------ */

test('A1-03 旧经历只能来自唯一、原始、同支前章且经 C 与角色视图相合的正式记录', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1选择门槛', chapterText: CHAPTER_TEXT },
    responses: {},
    callId: 'a1-bind-memory',
  });
  const { fixture, binding } = s;
  const parsedBefore = parseProjectIndex(await readProjectRaw(fixture.root));
  assert.equal(parsedBefore.ok, true);
  const chapter = parsedBefore.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const baseRaw = await readProjectRaw(fixture.root);
  const service = stageService(fixture);
  const ctx = contextFor(fixture, 'a1-memory-matrix');
  const input = { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } };

  const rawTarget = raw => raw.knowledgeRecords.find(record => record.knowledgeId === KNOWLEDGE_ID);
  const expectMemory = async (label, mutate) => {
    await writeProjectRaw(fixture.root, JSON.parse(JSON.stringify(baseRaw)));
    const raw = await readProjectRaw(fixture.root);
    await mutate(raw);
    await writeProjectRaw(fixture.root, raw);
    const result = await prepareBoundRehearsal(
      { service, hasher: fixture.backend.hasher },
      ctx,
      input,
    );
    assertTopFailure(result, 'memory', label);
    assertNoMarkers(result, [P01, P02, OLD_QUOTE, OLD_PERCEIVED, 'K1', fixture.root, '.writing'], label);
  };

  await expectMemory('无目标记录', raw => { raw.knowledgeRecords = []; });
  await expectMemory('跨支同号并存（A 更保守）', raw => {
    const target = rawTarget(raw);
    raw.knowledgeRecords.push({ ...target, recordId: 'K1-side', branchId: 'side', holder: P02 });
  });
  await expectMemory('同知识号多条更新', raw => {
    const target = rawTarget(raw);
    raw.knowledgeRecords.push({
      ...target,
      recordId: 'K1-update',
      previousRecordId: target.recordId,
      belief: 'believes',
    });
  });
  await expectMemory('孤立 previousRecordId', raw => { rawTarget(raw).previousRecordId = 'ghost-record'; });
  await expectMemory('记录挪到别支', raw => { rawTarget(raw).branchId = 'side'; });
  await expectMemory('记录缺 branchId', raw => { delete rawTarget(raw).branchId; });
  await expectMemory('原始 holder 带空白', raw => { rawTarget(raw).holder = ` ${P01} `; });
  await expectMemory('原始 recordId 带空白', raw => { rawTarget(raw).recordId = ` ${KNOWLEDGE_ID} `; });
  await expectMemory('原始 knowledgeId 带空白', raw => { rawTarget(raw).knowledgeId = ` ${KNOWLEDGE_ID} `; });
  await expectMemory('原始 perceivedText 带空白', raw => { rawTarget(raw).perceivedText = ` ${OLD_PERCEIVED} `; });
  await expectMemory('原始 basis 引句带空白', raw => { rawTarget(raw).basis.quote = ` ${OLD_QUOTE} `; });
  await expectMemory('原始 basis 章为当前试稿占位', raw => { rawTarget(raw).basis.chapterId = '@draft'; });
  await expectMemory('basis 修订不符真实章', raw => { rawTarget(raw).basis.revisionId = ALT_REV; });
  await expectMemory('非亲历 acquisition', raw => { rawTarget(raw).acquisition = 'heard'; });
  await expectMemory('未记得 memory', raw => { rawTarget(raw).memory = 'uncertain'; });
  await expectMemory('缺 perceivedText', raw => { delete rawTarget(raw).perceivedText; });
  await expectMemory('perceivedText 超过 600', raw => {
    const long = '长'.repeat(601);
    rawTarget(raw).perceivedText = long;
    rawTarget(raw).basis.quote = long;
  });
  await expectMemory('@cut: 话题', raw => { rawTarget(raw).topics = ['@cut:private']; });
  await expectMemory('旧任务 speech 关联', raw => {
    const target = rawTarget(raw);
    target.speechId = 'S1';
    target.speechEventId = 'E1';
    target.speechContinuationId = 'cont-old';
  });
  await expectMemory('原始记录额外 withheld 非 undefined', raw => { rawTarget(raw).withheld = true; });
  await expectMemory('引句不含原始感知', raw => {
    rawTarget(raw).basis.quote = '旧事：P01看见';
  });

  // 恢复基准：正面控制组仍可成功，且只加本人这一条。
  await writeProjectRaw(fixture.root, JSON.parse(JSON.stringify(baseRaw)));
  const okResult = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, input);
  assert.equal(okResult.ok, true, `基准恢复后应成功：${JSON.stringify(okResult)}`);
});

/* ------------------------------------------------------------------ */
/* A1-04 · 角色视图与投影门槛（截断/错支/重复/错 acquiredAt）           */
/* ------------------------------------------------------------------ */

test('A1-04 角色视图必须同目录同任务同支有效前章、未截断、目标唯一且 acquiredAt 相合', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1视图门槛', chapterText: CHAPTER_TEXT },
    responses: {},
    callId: 'a1-bind-query',
  });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  assert.equal(parsed.ok, true);
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const real = stageService(fixture);
  const ctx = contextFor(fixture, 'a1-query-guards');
  const input = { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } };
  const baseQuery = await real.queryActorKnowledge(ctx, {
    projectDir: '.',
    continuationId: binding.source.sourceContinuationId,
    holder: P01,
  });
  assert.equal(baseQuery.ok, true, JSON.stringify(baseQuery));

  const expectMemory = async (label, transform) => {
    const service = {
      readStageTrialSceneSnapshot: (...args) => real.readStageTrialSceneSnapshot(...args),
      recheckStageTrialSceneSnapshot: (...args) => real.recheckStageTrialSceneSnapshot(...args),
      queryActorKnowledge: async (...args) => transform(await real.queryActorKnowledge(...args)),
    };
    const result = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, input);
    assertTopFailure(result, 'memory', label);
    assertNoMarkers(result, [P01, OLD_PERCEIVED, binding.trialTaskId, fixture.root, '.writing'], label);
  };
  const targetRow = query => query.knowledge.find(row => row.knowledgeId === KNOWLEDGE_ID);
  await expectMemory('截断视图', query => ({ ...query, truncated: true }));
  await expectMemory('错目录', query => ({ ...query, projectDir: 'other' }));
  await expectMemory('错 holder', query => ({ ...query, holder: P02 }));
  await expectMemory('错 kind', query => ({ ...query, kind: 'writer-knowledge' }));
  await expectMemory('错 view', query => ({ ...query, view: 'writer' }));
  await expectMemory('错支线', query => ({ ...query, continuation: { ...query.continuation, branchId: 'side' } }));
  await expectMemory('错任务号', query => ({ ...query, continuation: { ...query.continuation, continuationId: 'cont-other' } }));
  await expectMemory('前章失效', query => ({ ...query, continuation: { ...query.continuation, predecessorStatus: 'invalidated' } }));
  await expectMemory('前章修订错', query => ({
    ...query,
    continuation: { ...query.continuation, predecessor: { ...query.continuation.predecessor, revisionId: ALT_REV } },
  }));
  await expectMemory('目标行重复', query => ({ ...query, knowledge: [...query.knowledge, { ...targetRow(query) }] }));
  await expectMemory('目标行 withheld', query => ({
    ...query,
    knowledge: query.knowledge.map(row => row.knowledgeId === KNOWLEDGE_ID ? { ...row, withheld: 'forgotten' } : row),
  }));
  await expectMemory('目标行 updatedAt', query => ({
    ...query,
    knowledge: query.knowledge.map(row => row.knowledgeId === KNOWLEDGE_ID
      ? { ...row, updatedAt: { chapterId: chapter.id, revisionId: chapter.revisionId, revisionMatches: true, sourceStatus: 'verified', stale: false } }
      : row),
  }));
  await expectMemory('acquiredAt 修订不符', query => ({
    ...query,
    knowledge: query.knowledge.map(row => row.knowledgeId === KNOWLEDGE_ID
      ? { ...row, acquiredAt: { ...row.acquiredAt, revisionId: ALT_REV } }
      : row),
  }));
  await expectMemory('acquiredAt 章序不符', query => ({
    ...query,
    knowledge: query.knowledge.map(row => row.knowledgeId === KNOWLEDGE_ID
      ? { ...row, acquiredAt: { ...row.acquiredAt, chapterOrder: 99 } }
      : row),
  }));
  await expectMemory('acquiredAt 来源待核', query => ({
    ...query,
    knowledge: query.knowledge.map(row => row.knowledgeId === KNOWLEDGE_ID
      ? { ...row, acquiredAt: { ...row.acquiredAt, sourceStatus: 'quote_missing' } }
      : row),
  }));
  await expectMemory('acquiredAt revisionMatches=false', query => ({
    ...query,
    knowledge: query.knowledge.map(row => row.knowledgeId === KNOWLEDGE_ID
      ? { ...row, acquiredAt: { ...row.acquiredAt, revisionMatches: false } }
      : row),
  }));

  // 正常真实视图仍可成功。
  const okResult = await prepareBoundRehearsal({ service: real, hasher: fixture.backend.hasher }, ctx, input);
  assert.equal(okResult.ok, true, JSON.stringify(okResult));
});

/* ------------------------------------------------------------------ */
/* A1-05 · 漂移：发前零请求、发后已发不收且不补派                     */
/* ------------------------------------------------------------------ */

test('A1-05 记录/旧文漂移：发前零调用拒绝；发后已发不回候选且不补派', async t => {
  const s = await bindTwoChapter(t, { responsePlan: responses(), callId: 'a1-2ch-drift' });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  assert.equal(parsed.ok, true);
  const h1 = parsed.index.chapters.find(item => item.order === 1);
  const h2 = parsed.index.chapters.find(item => item.order === 2);
  assert.ok(h1 && h2, '应有第一、二章');
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter: h1,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const baseRaw = await readProjectRaw(fixture.root);
  const baseChapterPath = chapterPathOf(fixture.root, h1);
  const baseChapterText = await readFile(baseChapterPath, 'utf8');
  const service = stageService(fixture);
  const ctx = contextFor(fixture, 'a1-drift');
  const input = { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } };
  const restore = async () => {
    await writeProjectRaw(fixture.root, JSON.parse(JSON.stringify(baseRaw)));
    await writeFile(baseChapterPath, baseChapterText, 'utf8');
  };

  // 1) 发前换掉同文记录号：索引/查询投影仍自洽，但选中实体已不是同一条。
  await restore();
  const preparedRecord = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, input);
  assert.equal(preparedRecord.ok, true, JSON.stringify(preparedRecord));
  const runtimeRecord = createFakeActorRuntime({ responses: responses() });
  const stageRecord = makeStage(runtimeRecord, preparedRecord.materials, preparedRecord.verifyScene, 'a1-drift-record');
  const openedRecord = stageRecord.open(preparedRecord.identity, roomScene());
  assert.equal(openedRecord.ok, true, JSON.stringify(openedRecord));
  const driftedRaw = JSON.parse(JSON.stringify(baseRaw));
  const driftedTarget = driftedRaw.knowledgeRecords.find(record => record.knowledgeId === KNOWLEDGE_ID);
  assert.ok(driftedTarget);
  driftedTarget.recordId = 'K1-after-send'; // 同文、同知识号，仅换实体记录号。
  await writeProjectRaw(fixture.root, driftedRaw);
  const preSendRecord = await stageRecord.dispatch(preparedRecord.identity.sessionId, openedRecord.scene.sceneId);
  assert.equal(preSendRecord.ok, false, JSON.stringify(preSendRecord));
  assert.equal(preSendRecord.code, 'rehearsal_stale');
  assert.equal(preSendRecord.message, '试演依据待核');
  assert.equal(preSendRecord.requestsSent, false, '发前漂移必须零请求');
  assert.equal(runtimeRecord.calls.length, 0, '发前漂移不得进入运行端');
  assert.equal(Object.hasOwn(preSendRecord, 'rows'), false, '失败不得交回候选行');

  // 2) 发前改旧文（目标为较早章、前章未动）：快照仍可复核，选中旧经历须停。
  await restore();
  const preparedText = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, input);
  assert.equal(preparedText.ok, true, JSON.stringify(preparedText));
  const runtimeText = createFakeActorRuntime({ responses: responses() });
  const stageText = makeStage(runtimeText, preparedText.materials, preparedText.verifyScene, 'a1-drift-text');
  const openedText = stageText.open(preparedText.identity, roomScene());
  assert.equal(openedText.ok, true, JSON.stringify(openedText));
  await writeFile(baseChapterPath, `${baseChapterText}旧文被改。\n`, 'utf8');
  const preSendText = await stageText.dispatch(preparedText.identity.sessionId, openedText.scene.sceneId);
  assert.equal(preSendText.ok, false, JSON.stringify(preSendText));
  assert.equal(preSendText.code, 'rehearsal_stale');
  assert.equal(preSendText.requestsSent, false);
  assert.equal(runtimeText.calls.length, 0, '旧文漂移发前不得请求演员');

  // 3) 发后换记录号：两名演员都已发出请求，回包后复核失败，已发结果不收、不补派。
  await restore();
  const preparedAfter = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, input);
  assert.equal(preparedAfter.ok, true, JSON.stringify(preparedAfter));
  const baseRuntime = createFakeActorRuntime({ responses: responses() });
  let mutatedAfterSend = false;
  const postRuntime = wrapRuntime(baseRuntime, {
    afterRun: async outcome => {
      if (!mutatedAfterSend) {
        mutatedAfterSend = true;
        const raw = await readProjectRaw(fixture.root);
        const target = raw.knowledgeRecords.find(record => record.knowledgeId === KNOWLEDGE_ID);
        assert.ok(target);
        target.recordId = 'K1-after-reply';
        await writeProjectRaw(fixture.root, raw);
      }
      return outcome;
    },
  });
  const stageAfter = makeStage(postRuntime, preparedAfter.materials, preparedAfter.verifyScene, 'a1-drift-after');
  const openedAfter = stageAfter.open(preparedAfter.identity, roomScene());
  assert.equal(openedAfter.ok, true, JSON.stringify(openedAfter));
  const postSend = await stageAfter.dispatch(preparedAfter.identity.sessionId, openedAfter.scene.sceneId);
  assert.equal(postSend.ok, false, JSON.stringify(postSend));
  assert.equal(postSend.code, 'rehearsal_stale');
  assert.equal(postSend.message, '试演依据待核');
  assert.equal(postSend.requestsSent, true, '发后失效必须标明已发出请求');
  assert.equal(postRuntime.calls.length, 2, '两名演员各发一次');
  assert.equal(Object.hasOwn(postSend, 'rows'), false, '已发结果不得交回候选');
  assert.equal(Object.hasOwn(postSend, 'evidence'), false, '绑定失败不得带完整请求证据');
  // 场景已撤换；再次 dispatch 不得补派。
  const retry = await stageAfter.dispatch(preparedAfter.identity.sessionId, openedAfter.scene.sceneId);
  assert.equal(retry.ok, false, JSON.stringify(retry));
  assert.equal(postRuntime.calls.length, 2, '失败后不得补派演员');
  assert.equal(retry.requestsSent, false, '撤换后重试不得声称已发');
  await restore();
});

/* ------------------------------------------------------------------ */
/* A1-06 · 两端口身份/名单/撤回/错卡；不按人读盘；批量复核             */
/* ------------------------------------------------------------------ */

test('A1-06 两个端口核对身份/名单/撤回/错卡；materials.load 不读盘；verifyScene 按批不按人', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1端口', chapterText: CHAPTER_TEXT },
    responses: {},
    callId: 'a1-bind-ports',
  });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  assert.equal(parsed.ok, true);
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });

  const readCounter = countingWorkspace(fixture.backend.workspace);
  t.after(() => readCounter.restore());
  const counted = countingService(stageService(fixture));
  const ctx = contextFor(fixture, 'a1-ports');
  const prepared = await prepareBoundRehearsal(
    { service: counted.service, hasher: fixture.backend.hasher },
    ctx,
    { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } },
  );
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.materials instanceof Object, true, 'materials 应为对象');
  assert.equal(typeof prepared.materials.load, 'function');
  assert.equal(typeof prepared.verifyScene, 'function');
  const afterPrepareReads = readCounter.count();
  assert.equal(counted.counts.read, 1, '准备只直接调用 readStageTrialSceneSnapshot 一次');
  assert.equal(counted.counts.recheck, 0, '准备阶段不得复核');
  assert.equal(counted.counts.query, 1, '有 pick 才查询一次');

  const scene = fullScene(prepared.identity, [P01, P02]);
  const p01Load = await prepared.materials.load({ scene, actor: P01 });
  assert.equal(p01Load.ok, true, JSON.stringify(p01Load));
  assert.deepEqual(p01Load.knowledge, [EXPECTED_KNOWLEDGE]);
  assert.deepEqual(p01Load.relationships, []);
  assert.deepEqual(p01Load.priorScene, {
    said: [{ text: 'X01' }, { text: 'Z01' }],
    heard: [{ channel: 'heard', fragment: 'Y01', recognizedFrom: P02 }],
  });
  assert.equal(Object.hasOwn(p01Load, 'priorHeard'), false);
  assert.equal(Object.hasOwn(p01Load, 'priorSaid'), false);
  assert.equal(Object.hasOwn(p01Load, 'atCut'), false);
  assert.equal(Object.hasOwn(p01Load, 'priorActions'), false);
  const p02Load = await prepared.materials.load({ scene, actor: P02 });
  assert.equal(p02Load.ok, true, JSON.stringify(p02Load));
  assert.deepEqual(p02Load.knowledge, []);
  assert.deepEqual(p02Load.relationships, []);
  assert.deepEqual(p02Load.priorScene, {
    said: [{ text: 'Y01' }],
    heard: [{ channel: 'heard', fragment: 'X01', recognizedFrom: P01 }],
  });
  assert.equal(readCounter.count(), afterPrepareReads, 'materials.load 不得按人读盘');
  assert.equal(counted.counts.query, 1, 'materials.load 不得按人查询');

  // 场景身份与名单拒绝：错演员、非绑定、错会话/根、错卡/版、撤回、错项目/支线/前章、名单多寡。
  assertStalePort(await prepared.materials.load({ scene, actor: P03 }), '材料错演员');
  assertStalePort(await prepared.materials.load({
    scene: { ...scene, participants: [...scene.participants, { holder: P03, feedback: 'none' }] },
    actor: P01,
  }), '材料名单多一人');
  assertStalePort(await prepared.verifyScene({ ...scene, participants: [P01] }), '复核名单少一人');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    participants: [P01, P03].map(holder => ({ holder, feedback: 'now' })),
  }), '复核错演员');
  assertStalePort(await prepared.verifyScene({ ...scene, kind: 'continuation' }), '非绑定 kind');
  assertStalePort(await prepared.verifyScene({ ...scene, registered: true }), 'registered=true');
  assertStalePort(await prepared.verifyScene({ ...scene, opening: true }), 'opening=true');
  assertStalePort(await prepared.verifyScene({ ...scene, continuationId: 'cont-other' }), '带普通 continuationId');
  assertStalePort(await prepared.verifyScene({ ...scene, sessionId: 'foreign-session' }), '错会话');
  assertStalePort(await prepared.verifyScene({ ...scene, workspaceKey: 'foreign-workspace' }), '错工作区根');
  assertStalePort(await prepared.verifyScene({ ...scene, withdrawn: true }), '撤回场景');
  assertStalePort(await prepared.verifyScene({ ...scene, projectId: 'other-project' }), '错作品');
  assertStalePort(await prepared.verifyScene({ ...scene, branchId: 'side' }), '错支线');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    predecessor: { ...scene.predecessor, chapterId: 'other-chapter' },
  }), '错前章章号');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    predecessor: { ...scene.predecessor, revisionId: ALT_REV },
  }), '错前章修订');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    trialBinding: { ...scene.trialBinding, versionId: 'other-version' },
  }), '错版');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    trialBinding: { ...scene.trialBinding, previewId: 'other-preview' },
  }), '错卡');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    trialBinding: { ...scene.trialBinding, textSha256: ALT_REV },
  }), '错正文摘要');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    trialBinding: { ...scene.trialBinding, projectDir: 'other-dir' },
  }), '错绑定目录');
  assertStalePort(await prepared.verifyScene({
    ...scene,
    trialBinding: { ...scene.trialBinding, extra: 'x' },
  }), '绑定夹带额外字段');

  // 正确场景：批量复核一次只查一次所知，不因两名演员放大；材料加载不读盘。
  assert.deepEqual(await prepared.verifyScene(scene), { ok: true });
  assert.equal(counted.counts.recheck, 1, '一次 verifyScene 只调用一次 recheck');
  assert.equal(counted.counts.query, 2, '一次 verifyScene 对选中旧经历只查询一次，不按演员放大');
  const afterVerifyReads = readCounter.count();
  assert.ok(afterVerifyReads > afterPrepareReads, '复核应重新读取索引/章节');
  const againP01 = await prepared.materials.load({ scene, actor: P01 });
  const againP02 = await prepared.materials.load({ scene, actor: P02 });
  assert.equal(againP01.ok, true);
  assert.equal(againP02.ok, true);
  assert.deepEqual(againP01.knowledge, [EXPECTED_KNOWLEDGE]);
  assert.equal(readCounter.count(), afterVerifyReads, '复核后加载材料仍不得读盘');
  assert.equal(counted.counts.query, 2, '材料加载不得增加查询');

  // 返回身份被外部改动，不得改变端口内部核验依据（内部保存独立不可变快照）。
  const tamperedIdentity = prepared.identity;
  tamperedIdentity.trialBinding.previewId = 'tampered-preview';
  const tamperedStage = makeStage(createFakeActorRuntime({ responses: responses() }), prepared.materials, prepared.verifyScene, 'a1-tamper');
  const tamperedOpened = tamperedStage.open(tamperedIdentity, roomScene());
  assert.equal(tamperedOpened.ok, true, '被改身份仍可在展示层开一场（验证端口必须拒绝）');
  const tamperedDispatch = await tamperedStage.dispatch(tamperedIdentity.sessionId, tamperedOpened.scene.sceneId);
  assert.equal(tamperedDispatch.ok, false, JSON.stringify(tamperedDispatch));
  assert.equal(tamperedDispatch.code, 'rehearsal_stale');
  assert.equal(tamperedDispatch.requestsSent, false);
  assert.equal(tamperedStage.open(tamperedIdentity, roomScene()).ok, true);
  assertStalePort(await prepared.verifyScene({
    ...scene,
    trialBinding: { ...scene.trialBinding, previewId: 'tampered-preview' },
  }), '身份被改后复核');
});

/* ------------------------------------------------------------------ */
/* A1-06b · 无关故事物件与其他所知变动不使所选旧经历失效                */
/* ------------------------------------------------------------------ */

test('A1-06b 无关物件与其他所知变动不使所选旧经历失效；目标实体记录仍是核验核心', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1无关变动', chapterText: CHAPTER_TEXT },
    responses: responses(),
    callId: 'a1-bind-unrelated',
  });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  assert.equal(parsed.ok, true);
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const prepared = await prepareBoundRehearsal(
    { service: stageService(fixture), hasher: fixture.backend.hasher },
    contextFor(fixture, 'a1-unrelated'),
    { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } },
  );
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const runtime = createFakeActorRuntime({ responses: responses() });
  const stage = makeStage(runtime, prepared.materials, prepared.verifyScene, 'a1-unrelated');
  const opened = stage.open(prepared.identity, roomScene());
  assert.equal(opened.ok, true, JSON.stringify(opened));

  // 在准备与派发之间加入：无关物件记录、别的持有人所知、本人另一条不同 knowledgeId 的所知。
  const raw = await readProjectRaw(fixture.root);
  const seeded = parseProjectIndex(raw);
  assert.equal(seeded.ok, true);
  let storyCount = 0;
  const storyApplied = applyStoryChanges(
    seeded.index.storyRecords,
    [{ kind: 'holding', subject: 'PACK-UNRELATED', subjectKind: 'item', holder: P03, state: 'P03取得无关物件', basisQuote: OLD_QUOTE }],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote: OLD_QUOTE },
    'main',
    () => `unrelated-story-${String(++storyCount)}`,
  );
  assert.equal(storyApplied.ok, true, JSON.stringify(storyApplied));
  let knowledgeCount = 0;
  const knowledgeApplied = applyKnowledgeChanges(
    seeded.index.knowledgeRecords,
    [
      {
        holder: P02,
        content: 'P02另一条无关记忆',
        acquisition: 'heard',
        belief: 'believes',
        memory: 'remembers',
        perceivedText: OLD_PERCEIVED,
        topics: ['无关'],
        basisQuote: OLD_QUOTE,
      },
      {
        holder: P01,
        content: 'P01另一条无关记忆',
        acquisition: 'witnessed',
        belief: 'believes',
        memory: 'remembers',
        perceivedText: OLD_PERCEIVED,
        topics: ['无关'],
        basisQuote: OLD_QUOTE,
      },
    ],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote: OLD_QUOTE },
    'main',
    () => `unrelated-knowledge-${String(++knowledgeCount)}`,
  );
  assert.equal(knowledgeApplied.ok, true, JSON.stringify(knowledgeApplied));
  raw.storyRecords = storyApplied.records;
  raw.knowledgeRecords = knowledgeApplied.records;
  await writeProjectRaw(fixture.root, raw);
  const beforeDispatch = await snapshot(fixture.root);

  const dispatched = await stage.dispatch(prepared.identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, `无关变动不应使所选旧经历失效：${JSON.stringify(dispatched)}`);
  assert.equal(runtime.calls.length, 2);
  const calls = callsByActor(runtime);
  const p01Packet = packetOf(calls[P01]);
  const p02Packet = packetOf(calls[P02]);
  assert.deepEqual(p01Packet.memories, [EXPECTED_PACKET_MEMORY], '目标本人旧经历仍只有选定那一条');
  assert.deepEqual(p02Packet.memories, []);
  assert.equal(JSON.stringify(p01Packet).includes('无关'), false, '无关所知不得进入材料包');
  assert.equal(JSON.stringify(p01Packet).includes('PACK-UNRELATED'), false, '无关物件不得进入材料包');
  assert.deepEqual(changedKeys(beforeDispatch, await snapshot(fixture.root)), [], '试演不得写回文件');
});

/* ------------------------------------------------------------------ */
/* A1-07 · 重复 holder 不交材料；同伴仍可试演                           */
/* ------------------------------------------------------------------ */

test('A1-07 单条同人重复 holder：只该人缺料，不交旧材料；同伴正常请求', async t => {
  const duplicated = () => [{
    relation: 'keep',
    utterances: [{
      speaker: P01,
      text: 'DUP-公开句',
      heard: [
        { holder: P02, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
        { holder: P02, fragment: 'DUP-公开句', channel: 'heard', recognizedFrom: P01 },
      ],
      heardState: 'complete',
    }],
  }];
  const s = await bindSingleProject(t, {
    entries: duplicated(),
    responses: { [P01]: { outcome: 'speak', text: '候选·甲' } },
    callId: 'a1-bind-dup',
  });
  const { fixture, binding } = s;
  const prepared = await prepareBoundRehearsal(
    { service: stageService(fixture), hasher: fixture.backend.hasher },
    contextFor(fixture, 'a1-dup'),
    { trialTaskId: binding.trialTaskId, actors: [P01, P02] },
  );
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const scene = fullScene(prepared.identity, [P01, P02]);
  const p02Direct = await prepared.materials.load({ scene, actor: P02 });
  assertStalePort(p02Direct, '重复 holder 直接取料');
  const p01Direct = await prepared.materials.load({ scene, actor: P01 });
  assert.equal(p01Direct.ok, true, JSON.stringify(p01Direct));
  assert.deepEqual(p01Direct.priorScene, {
    said: [{ text: 'DUP-公开句' }],
    heard: [],
  });

  const runtime = createFakeActorRuntime({ responses: { [P01]: { outcome: 'speak', text: '候选·甲' } } });
  const stage = makeStage(runtime, prepared.materials, prepared.verifyScene, 'a1-dup');
  const opened = stage.open(prepared.identity, {
    location: ROOM,
    participants: [{ holder: P01, feedback: 'now' }, { holder: P02, feedback: 'now' }],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await stage.dispatch(prepared.identity.sessionId, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(runtime.calls.length, 1, '重复 holder 者不得请求，同伴仍请求一次');
  assert.deepEqual(runtime.calls.map(call => call.actor), [P01]);
  const p02Row = dispatched.rows.find(row => row.actor === P02);
  assert.ok(p02Row);
  assert.equal(p02Row.status, 'missing_material');
  assert.equal(p02Row.code, 'stage_material_missing');
  assert.equal(p02Row.materialCode, 'rehearsal_stale', '缺料原因只走固定安全码');
  assert.equal(Object.hasOwn(p02Row, 'candidate'), false, '缺料不得拿空包上场');
  assertNoMarkers(p02Row, ['DUP-公开句', fixture.root, '.writing'], '重复 holder 缺料行');
  const p01Row = dispatched.rows.find(row => row.actor === P01);
  assert.equal(p01Row.status, 'candidate');
  assert.equal(p01Row.candidate.text, '候选·甲');
  const p01Packet = packetOf(runtime.calls[0]);
  assert.deepEqual(p01Packet.priorScene, { said: [{ text: 'DUP-公开句', times: 1 }], heard: [] });
  assert.deepEqual(p01Packet.memories, []);
});

/* ------------------------------------------------------------------ */
/* A1-08 · 重复打开与冷读                                              */
/* ------------------------------------------------------------------ */

test('A1-08 同身份可重复打开；新服务冷读结果一致；不缓存、不写回', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1冷读', chapterText: CHAPTER_TEXT },
    responses: {},
    callId: 'a1-bind-cold',
  });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const before = await snapshot(fixture.root);
  const input = { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } };

  const serviceA = stageService(fixture);
  const preparedA = await prepareBoundRehearsal(
    { service: serviceA, hasher: fixture.backend.hasher },
    contextFor(fixture, 'a1-cold-a'),
    input,
  );
  assert.equal(preparedA.ok, true, JSON.stringify(preparedA));
  const runtimeA1 = createFakeActorRuntime({ responses: responses() });
  const stageA1 = makeStage(runtimeA1, preparedA.materials, preparedA.verifyScene, 'a1-cold-a1');
  await openAndDispatch(stageA1, preparedA.identity, roomScene());
  const callsA1 = callsByActor(runtimeA1);

  // 同一份端口再开一场：不消耗、不缓存一次性状态。
  const runtimeA2 = createFakeActorRuntime({ responses: responses() });
  const stageA2 = makeStage(runtimeA2, preparedA.materials, preparedA.verifyScene, 'a1-cold-a2');
  const secondOpen = await openAndDispatch(stageA2, preparedA.identity, roomScene());
  assert.notEqual(secondOpen.opened.scene.sceneId, 'a1-cold-a1-1');
  const callsA2 = callsByActor(runtimeA2);
  for (const actor of [P01, P02]) {
    assert.equal(callsA2[actor].prompt, callsA1[actor].prompt, '同身份重复打开请求应一致');
  }

  // 换一个全新 WritingService 冷读同一绑定：提示词仍一致。
  const coldService = new WritingService({
    author: fixture.author,
    clock: fixture.backend.clock,
    ids: fixture.backend.ids,
    hasher: fixture.backend.hasher,
  }, { stageTrialOnly: true });
  const preparedCold = await prepareBoundRehearsal(
    { service: coldService, hasher: fixture.backend.hasher },
    contextFor(fixture, 'a1-cold-b'),
    input,
  );
  assert.equal(preparedCold.ok, true, JSON.stringify(preparedCold));
  const runtimeCold = createFakeActorRuntime({ responses: responses() });
  const stageCold = makeStage(runtimeCold, preparedCold.materials, preparedCold.verifyScene, 'a1-cold-b');
  await openAndDispatch(stageCold, preparedCold.identity, roomScene());
  const callsCold = callsByActor(runtimeCold);
  for (const actor of [P01, P02]) {
    assert.equal(callsCold[actor].prompt, callsA1[actor].prompt, `${actor} 冷读请求应一致`);
  }
  assert.deepEqual(changedKeys(before, await snapshot(fixture.root)), [], '重复打开与冷读不得写文件');
});

/* ------------------------------------------------------------------ */
/* A1-09 · 动态错误不回显；只读                                        */
/* ------------------------------------------------------------------ */

test('A1-09 服务/查询/哈希/复核异常只出固定码与固定消息，不泄动态值、不写文件', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1错误', chapterText: CHAPTER_TEXT },
    responses: {},
    callId: 'a1-bind-errors',
  });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  await seedKnowledge(fixture.root, {
    actor: P01,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const before = await snapshot(fixture.root);
  const ctx = contextFor(fixture, 'a1-errors');
  const noPickInput = { trialTaskId: binding.trialTaskId, actors: [P01, P02] };
  const pickInput = { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID } };
  const real = stageService(fixture);
  const secretError = new Error('SECRET-ERROR /private/path');
  const dynamicFailure = { ok: false, code: 'secret_upstream', message: 'SECRET-UPSTREAM /private/path' };

  const makeForwarding = () => ({
    readStageTrialSceneSnapshot: (...args) => real.readStageTrialSceneSnapshot(...args),
    recheckStageTrialSceneSnapshot: (...args) => real.recheckStageTrialSceneSnapshot(...args),
    queryActorKnowledge: (...args) => real.queryActorKnowledge(...args),
  });

  // 顶层：快照读抛错/失败 -> binding；无 pick 不该触碰查询/哈希。
  {
    const service = makeForwarding();
    service.readStageTrialSceneSnapshot = async () => { throw secretError; };
    const result = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, noPickInput);
    assertTopFailure(result, 'binding', '快照抛错');
    assertNoMarkers(result, ['SECRET-ERROR', '/private/path'], '快照抛错');
  }
  {
    const service = makeForwarding();
    service.readStageTrialSceneSnapshot = async () => dynamicFailure;
    const result = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, noPickInput);
    assertTopFailure(result, 'binding', '快照动态失败');
    assertNoMarkers(result, ['SECRET-UPSTREAM', '/private/path', 'secret_upstream'], '快照动态失败');
  }
  // 查询失败/抛错 -> memory，不回显。
  {
    const service = makeForwarding();
    service.queryActorKnowledge = async () => dynamicFailure;
    const result = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, pickInput);
    assertTopFailure(result, 'memory', '查询动态失败');
    assertNoMarkers(result, ['SECRET-UPSTREAM', '/private/path', 'secret_upstream'], '查询动态失败');
  }
  {
    const service = makeForwarding();
    service.queryActorKnowledge = async () => { throw secretError; };
    const result = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, pickInput);
    assertTopFailure(result, 'memory', '查询抛错');
    assertNoMarkers(result, ['SECRET-ERROR', '/private/path'], '查询抛错');
  }
  {
    const badHasher = { sha256: async () => { throw secretError; } };
    const result = await prepareBoundRehearsal({ service: real, hasher: badHasher }, ctx, pickInput);
    assertTopFailure(result, 'memory', '哈希抛错');
    assertNoMarkers(result, ['SECRET-ERROR', '/private/path'], '哈希抛错');
  }
  {
    const badHasher = { sha256: async () => 'SECRET-BAD-HASH' };
    const result = await prepareBoundRehearsal({ service: real, hasher: badHasher }, ctx, pickInput);
    assertTopFailure(result, 'memory', '哈希形状错');
    assertNoMarkers(result, ['SECRET-BAD-HASH'], '哈希形状错');
  }

  // 端口：复核失败/抛错、查询失败、工作区读失败 -> 固定 rehearsal_stale，绝不回显动态值。
  {
    const service = makeForwarding();
    const prepared = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, pickInput);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const scene = fullScene(prepared.identity, [P01, P02]);
    service.recheckStageTrialSceneSnapshot = async () => dynamicFailure;
    const result = await prepared.verifyScene(scene);
    assertStalePort(result, '复核动态失败');
    assertNoMarkers(result, ['SECRET-UPSTREAM', '/private/path', 'secret_upstream'], '复核动态失败');
  }
  {
    const service = makeForwarding();
    const prepared = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, pickInput);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const scene = fullScene(prepared.identity, [P01, P02]);
    service.recheckStageTrialSceneSnapshot = async () => { throw secretError; };
    const result = await prepared.verifyScene(scene);
    assertStalePort(result, '复核抛错');
    assertNoMarkers(result, ['SECRET-ERROR', '/private/path'], '复核抛错');
  }
  {
    const service = makeForwarding();
    const prepared = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, pickInput);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const scene = fullScene(prepared.identity, [P01, P02]);
    service.queryActorKnowledge = async () => { throw secretError; };
    const result = await prepared.verifyScene(scene);
    assertStalePort(result, '复核查询抛错');
    assertNoMarkers(result, ['SECRET-ERROR', '/private/path'], '复核查询抛错');
  }
  {
    const service = makeForwarding();
    const prepared = await prepareBoundRehearsal({ service, hasher: fixture.backend.hasher }, ctx, pickInput);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const scene = fullScene(prepared.identity, [P01, P02]);
    const originalRead = fixture.backend.workspace.readText;
    fixture.backend.workspace.readText = async () => { throw secretError; };
    t.after(() => { fixture.backend.workspace.readText = originalRead; });
    const result = await prepared.verifyScene(scene);
    assertStalePort(result, '复核读盘抛错');
    assertNoMarkers(result, ['SECRET-ERROR', '/private/path'], '复核读盘抛错');
    fixture.backend.workspace.readText = originalRead;
  }
  assert.deepEqual(changedKeys(before, await snapshot(fixture.root)), [], '错误路径不得写文件');
});

/* ------------------------------------------------------------------ */
/* A1-10 · 真实并发 rows 接 07 B traceBeatDraft                         */
/* ------------------------------------------------------------------ */

test('A1-10 两位并发真实 rows 接 B：没有 selected 记录时选未知；一说一默、原文/旧记忆/别人收件独立', async t => {
  const s = await bindSingleProject(t, {
    text: RAW_BODY_A,
    entries: entriesA(),
    projectOptions: { title: '并行08-A1-B线', chapterText: CHAPTER_TEXT },
    responses: {},
    callId: 'a1-bind-btrace',
  });
  const { fixture, binding } = s;
  const parsed = parseProjectIndex(await readProjectRaw(fixture.root));
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter);
  // 让沉默的 P02 拥有本人有据旧经历；P01 没有旧经历。
  await seedKnowledge(fixture.root, {
    actor: P02,
    knowledgeId: KNOWLEDGE_ID,
    chapter,
    quote: OLD_QUOTE,
    perceivedText: OLD_PERCEIVED,
    belief: 'doubts',
  });
  const prepared = await prepareBoundRehearsal(
    { service: stageService(fixture), hasher: fixture.backend.hasher },
    contextFor(fixture, 'a1-btrace'),
    { trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P02, knowledgeId: KNOWLEDGE_ID } },
  );
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const runtime = createFakeActorRuntime({ responses: responses() });
  const stage = makeStage(runtime, prepared.materials, prepared.verifyScene, 'a1-btrace');
  const { dispatched } = await openAndDispatch(stage, prepared.identity, roomScene());
  assert.equal(runtime.calls.length, 2, '两位并发各请求一次');
  const calls = callsByActor(runtime);
  const p01Packet = packetOf(calls[P01]);
  const p02Packet = packetOf(calls[P02]);

  // 一說一默：P02 的静默行不是候选，不因 P01 发言就变成听见/回应。
  const p01Row = dispatched.rows.find(row => row.actor === P01);
  const p02Row = dispatched.rows.find(row => row.actor === P02);
  assert.equal(p01Row.status, 'candidate');
  assert.equal(p01Row.candidate.text, P01_SPEECH);
  assert.equal(p01Row.candidate.actionText, P01_ACTION);
  assert.equal(p02Row.status, 'silent');
  assert.equal(p02Row.candidate.text, '');
  assert.deepEqual(p02Packet.memories, [EXPECTED_PACKET_MEMORY], 'P02 旧记忆只属于本人');
  assert.deepEqual(p01Packet.memories, [], 'P01 不得拿到 P02 的旧记忆');
  assert.deepEqual(p02Packet.perceived, [{ channel: 'saw', fragment: P02_CURRENT_SAW }]);
  assert.equal(JSON.stringify(p02Packet).includes(P01_SPEECH), false, 'P02 首拍不得听见 P01 的候选发言');
  assert.equal(JSON.stringify(p02Packet).includes(P01_ACTION), false, 'P02 首拍不得收到 P01 的候选动作');
  assert.equal(JSON.stringify(p01Packet).includes(OLD_PERCEIVED), false, 'P02 的旧记忆不得串给 P01');
  assert.equal(JSON.stringify(p02Packet.perceived).includes(OLD_PERCEIVED), false, '旧记忆不得混入当前感知');
  assert.equal(JSON.stringify(p02Packet.priorScene).includes(OLD_PERCEIVED), false, '旧记忆不得混入旧说听');

  // 用实际场号、拍、代次与真实 rows 接 B；绑定首拍无正式选用回执，去掉 selected。
  const draftText = `D0\n${P01_ACTION}。\nP01说：“${P01_SPEECH}。”\nD9`;
  const beat = {
    sceneId: dispatched.sceneId,
    beat: dispatched.beat,
    epoch: dispatched.epoch,
    withdrawn: false,
    rows: structuredClone(dispatched.rows),
  };
  assert.equal(Object.hasOwn(beat, 'selected'), false, '无选用回执时不得伪造 selected');
  const bTrace = traceBeatDraft({
    expectedVersionId: 'VB-A1',
    versionId: 'VB-A1',
    text: draftText,
    expected: { sceneId: dispatched.sceneId, beat: dispatched.beat, epoch: dispatched.epoch },
    beat,
  });
  assert.equal(bTrace.ok, true, JSON.stringify(bTrace));
  assert.deepEqual(bTrace.rows.map(row => [row.index, row.status, row.pick]), [
    [0, 'candidate', 'unknown'],
    [1, 'silent', 'na'],
  ]);
  assert.deepEqual(bTrace.rows[0].speech, {
    match: 'unique',
    points: [pointIn(draftText, P01_SPEECH)],
    more: false,
  });
  assert.deepEqual(bTrace.rows[0].action, {
    match: 'unique',
    points: [pointIn(draftText, P01_ACTION)],
    more: false,
  });
  assert.equal(bTrace.rows[1].speech, null);
  assert.equal(bTrace.rows[1].action, null);
  // B 结果只回报草稿字面命中，不带旧记忆、收件或私念。
  assertNoMarkers(bTrace, [OLD_PERCEIVED, P02_NOTE, P01_NOTE, 'X01', 'Y01', 'Q81'], 'B 结果');
  // 原文命中（草稿）、本人旧记忆（P02 memories）与别人收件（P02 首拍无 P01 候选）互不代替。
  assert.equal(draftText.includes(OLD_PERCEIVED), false, '草稿没有 P02 旧记忆，字面命中不能替代它');
  assert.equal(p01Packet.perceived.some(item => item.fragment === P01_SPEECH), false, 'P01 当前感知没有自己的候选');
  assert.equal(JSON.stringify(p01Packet).includes(P01_SPEECH), false, 'P01 首拍请求没有自己的候选发言');
});

/* ------------------------------------------------------------------ */
/* A1-11 · 真实 readDraft 接 D/E/L 同组两章合成资料                     */
/* ------------------------------------------------------------------ */

test('A1-11 真实 readDraft 接 D/E/L：交付字样不自动结清、换版待核、真哈希、无未来泄漏与无写回', async t => {
  // 两章合成资料：H1 旧事/说法，H2 交接/承诺；另有未来 H3 只用于证明 L 不输出未来。
  const H1_TEXT = 'H1 旧事：P01取得W8。\nH1 说法：已交付 W8。\n';
  const H2_TEXT = 'H2 交接：P01把W8交给P02。\nH2 承诺：P01答应把W8交给P02。\n';
  const H3_TEXT = 'H3 未来：已交付 W8。\n';
  const Q_ROOT = 'H1 旧事：P01取得W8。';
  const Q_DELIVERED = '已交付 W8';
  const Q_HANDOFF = 'H2 交接：P01把W8交给P02。';
  const Q_PROMISE = 'H2 承诺：P01答应把W8交给P02。';
  const Q_DRAFT_ONLY = 'D1 新收尾。';

  const fixture = await createFixture({
    title: '并行08-A1三线',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: {
        '第001章-交付.md': H1_TEXT,
        '第002章-验收.md': H2_TEXT,
      },
    }],
  });
  t.after(() => fixture.cleanup());
  const root = fixture.root;
  const parsed = parseProjectIndex(await readProjectRaw(root));
  assert.equal(parsed.ok, true);
  const h1 = parsed.index.chapters.find(item => item.order === 1);
  const h2 = parsed.index.chapters.find(item => item.order === 2);
  assert.ok(h1 && h2);

  // 真实 applyStoryChanges 造正式形状：holding 两事件 + 一项仍 open 的承诺。
  let nextId = 0;
  const nextRecordId = () => `rec-${String(++nextId)}`;
  const applied1 = applyStoryChanges(
    [],
    [{ kind: 'holding', subject: 'W8', subjectKind: 'item', holder: P01, state: 'P01取得W8', basisQuote: Q_ROOT }],
    { chapterId: h1.id, revisionId: h1.revisionId, quote: Q_ROOT },
    'main',
    nextRecordId,
  );
  assert.equal(applied1.ok, true, JSON.stringify(applied1));
  const applied2 = applyStoryChanges(
    applied1.records,
    [
      { kind: 'holding', subject: 'W8', holder: P02, state: 'P01把W8交给P02', basisQuote: Q_HANDOFF },
      {
        kind: 'promise',
        promiseKind: 'promise',
        promisor: P01,
        promisee: P02,
        content: '按期交付W8',
        status: 'open',
        basisQuote: Q_PROMISE,
      },
    ],
    { chapterId: h2.id, revisionId: h2.revisionId, quote: Q_PROMISE },
    'main',
    nextRecordId,
  );
  assert.equal(applied2.ok, true, JSON.stringify(applied2));
  const holdingId = applied2.records[0].holdingId;
  const promiseRecord = applied2.records.find(record => record.kind === 'promise');
  assert.equal(typeof holdingId, 'string');
  assert.ok(promiseRecord);
  const promiseId = promiseRecord.promiseId;
  assert.equal(promiseRecord.status, 'open', '正文有“已交付”字样也不得自动结清');

  const rawIndex = await readProjectRaw(root);
  rawIndex.storyRecords = applied2.records;
  await writeProjectRaw(root, rawIndex);
  const seeded = parseProjectIndex(await readProjectRaw(root));
  assert.equal(seeded.ok, true);
  const records = rawIndex.storyRecords;

  // 047 原形台账写入临时项目；L 只按输入台账计算。
  const ledgerRaw = {
    version: 1,
    projectId: seeded.index.projectId,
    lines: [
      {
        id: 'L1',
        title: 'W8主线',
        checkpoints: [
          { branchId: 'main', chapterOrder: 1, basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: Q_ROOT }, progress: 'P01取得W8', pending: null },
          { branchId: 'main', chapterOrder: 2, basis: { chapterId: h2.id, revisionId: h2.revisionId, quote: Q_HANDOFF }, progress: 'W8交给P02', pending: ['W8验收'] },
          { branchId: 'main', chapterOrder: 3, basis: { chapterId: 'H3', revisionId: FUTURE_REV, quote: 'H3 未来：已交付 W8。' }, progress: '未来', pending: ['未来'] },
          { branchId: 'side', chapterOrder: 1, basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: Q_ROOT }, progress: '别支', pending: null },
        ],
      },
      {
        id: 'L2',
        title: 'W8主线',
        checkpoints: [
          { branchId: 'side', chapterOrder: 1, basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: Q_ROOT }, progress: '别支', pending: null },
        ],
      },
      {
        id: 'L3',
        title: 'W8主线',
        checkpoints: [
          { branchId: 'main', chapterOrder: 1, basis: { chapterId: h1.id, revisionId: ALT_REV, quote: Q_ROOT }, progress: '错版', pending: ['待核'] },
        ],
      },
      {
        id: 'L4',
        title: 'W8主线',
        checkpoints: [
          { branchId: 'main', chapterOrder: 2, basis: { chapterId: h2.id, revisionId: h2.revisionId, quote: Q_HANDOFF }, progress: '从第二章起', pending: null },
        ],
      },
    ],
  };
  const parsedLedger = parsePlotlineLedger(ledgerRaw);
  assert.equal(parsedLedger.ok, true, parsedLedger.ok ? '' : parsedLedger.reason);
  await writeFile(join(root, '.writing', 'plotline-ledger.json'), `${JSON.stringify(ledgerRaw, null, 2)}\n`, 'utf8');

  // 真实开始/冻结/读回当前冻结稿。
  const begun = await fixture.service.begin(fixture.ctx, { branchId: 'main' });
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const DRAFT_TEXT = 'D0 已交付 W8。\nD1 新收尾。\n';
  const frozen = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begun.continuationId, text: DRAFT_TEXT });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  const readDraft = await fixture.service.readDraft(fixture.ctx, {
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
  });
  assert.equal(readDraft.ok, true, JSON.stringify(readDraft));
  assert.equal(readDraft.text, DRAFT_TEXT);
  assert.equal(readDraft.textSha256, frozen.textSha256);
  assert.equal(readDraft.version, frozen.version);

  const before = await snapshot(root);
  const chapters = [
    { chapterId: h1.id, revisionId: h1.revisionId, text: H1_TEXT },
    { chapterId: h2.id, revisionId: h2.revisionId, text: H2_TEXT },
  ];
  const dInput = {
    expectedVersionId: 'VD-A1',
    versionId: 'VD-A1',
    chapters,
    branchId: 'main',
    holdingId,
    promiseId,
    records,
  };

  // D：原版两链都 located；承诺仍 open（交付字样不自动结清），comparison 不可比。
  const dOriginal = traceWorldFollowup(dInput);
  assert.equal(dOriginal.ok, true, JSON.stringify(dOriginal));
  const promisePoint = pointIn(H2_TEXT, Q_PROMISE);
  assert.deepEqual(dOriginal, {
    ok: true,
    holding: {
      state: 'located',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
      ],
      holderAt: 1,
    },
    promise: {
      state: 'located',
      steps: [{ index: 2, check: 'unique', point: promisePoint }],
      status: 'open',
      statusAt: 2,
    },
    comparison: 'not_comparable',
  }, 'D 原版：持有与承诺都有据，承诺仍是 open');
  assertNoMarkers(dOriginal, ['W8', P01, P02, Q_ROOT, Q_HANDOFF, Q_PROMISE, '已交付'], 'D 原版');

  // L：原版列出 L1（open）与 L3（错版 stale）；未来 order3、L2/L4 不输出。
  const lChapters = [
    { chapterId: h1.id, revisionId: h1.revisionId, order: 1, text: H1_TEXT },
    { chapterId: h2.id, revisionId: h2.revisionId, order: 2, text: H2_TEXT },
    { chapterId: 'H3', revisionId: FUTURE_REV, order: 3, text: H3_TEXT },
  ];
  const lBase = {
    expectedVersionId: 'VL-A1',
    versionId: 'VL-A1',
    projectId: seeded.index.projectId,
    branchId: 'main',
    throughOrder: 2,
    edited: { chapterId: h1.id, order: 1, revisionId: h1.revisionId },
    chapters: lChapters,
    ledger: parsedLedger.ledger,
  };
  const lOriginal = traceLineImpact(lBase);
  assert.equal(lOriginal.ok, true, JSON.stringify(lOriginal));
  assert.deepEqual(lOriginal, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 1, check: 'unique', point: { offset: 0, line: 1 } },
        ],
        latestIndex: 1,
        pending: 'open',
        needsCheck: false,
      },
      {
        index: 2,
        steps: [{ index: 0, check: 'stale', point: null }],
        latestIndex: 0,
        pending: 'unverified',
        needsCheck: true,
      },
    ],
  }, 'L 原版：未来接点与别支不输出，错版接点仍列 stale');
  assertNoMarkers(lOriginal, ['W8', '已交付', '未来', 'W8主线', 'P01', 'P02', h1.id, h2.id], 'L 原版');

  // E：真实 readDraft + 真哈希；支持/反向/跨章同句/本稿/旧修订各自独立定位。
  const claims = [{
    id: 'I1',
    cues: [
      { side: 'support', quote: Q_DELIVERED },
      { side: 'counter', quote: Q_DRAFT_ONLY, basisAt: { chapterId: '@draft', revisionId: readDraft.textSha256 } },
      { side: 'support', quote: Q_HANDOFF, basisAt: { chapterId: h2.id, revisionId: h2.revisionId } },
      { side: 'counter', quote: Q_ROOT, basisAt: { chapterId: h1.id, revisionId: ALT_REV } },
    ],
  }];
  const eInput = {
    expectedVersionId: 'VE-A1',
    versionId: 'VE-A1',
    continuationId: begun.continuationId,
    draftId: frozen.draftId,
    draftVersion: frozen.version,
    draftTextSha256: readDraft.textSha256,
    chapters,
    claims,
  };
  const eResult = await readReviewEvidence(
    { service: fixture.service, hasher: fixture.backend.hasher },
    fixture.ctx,
    eInput,
  );
  assert.equal(eResult.ok, true, JSON.stringify(eResult));
  assert.equal(eResult.draftIndex, 2);
  const draftDelivered = pointIn(DRAFT_TEXT, Q_DELIVERED, 2);
  const h1Delivered = pointIn(H1_TEXT, Q_DELIVERED, 0);
  assert.deepEqual(eResult, {
    ok: true,
    draftIndex: 2,
    rows: [{
      index: 0,
      cues: [
        { index: 0, side: 'support', match: 'multiple', points: [h1Delivered, draftDelivered], more: false },
        { index: 1, side: 'counter', match: 'unique', points: [pointIn(DRAFT_TEXT, Q_DRAFT_ONLY, 2)], more: false },
        { index: 2, side: 'support', match: 'unique', points: [pointIn(H2_TEXT, Q_HANDOFF, 1)], more: false },
        { index: 3, side: 'counter', match: 'stale', points: [], more: false },
      ],
    }],
  }, 'E 应把同句分别定位到旧章与本稿，旧修订只报 stale');
  assertNoMarkers(eResult, ['W8', '已交付', '新收尾', 'P01', `sha256:${'e'.repeat(64)}`], 'E 原版');

  // E 必须重核真实哈希：错冻结稿摘要或错旧的章修订都整份 stale，不能按字符倒置身份。
  const eWrongDraft = await readReviewEvidence(
    { service: fixture.service, hasher: fixture.backend.hasher },
    fixture.ctx,
    { ...eInput, draftTextSha256: ALT_REV },
  );
  assert.equal(eWrongDraft.ok, false, JSON.stringify(eWrongDraft));
  assert.equal(eWrongDraft.code, 'stale');
  assert.deepEqual(Object.keys(eWrongDraft).sort(), ['code', 'ok']);
  const eWrongOld = await readReviewEvidence(
    { service: fixture.service, hasher: fixture.backend.hasher },
    fixture.ctx,
    { ...eInput, chapters: [{ ...chapters[0], revisionId: ALT_REV }, chapters[1]] },
  );
  assert.equal(eWrongOld.ok, false, JSON.stringify(eWrongOld));
  assert.equal(eWrongOld.code, 'stale');

  // 换掉正式章版本（H2 新修订）：D 持有/承诺两侧待核；L 同一接点 stale 且不回退旧状态。
  const altChapters = [
    { chapterId: h1.id, revisionId: h1.revisionId, text: H1_TEXT },
    { chapterId: h2.id, revisionId: ALT_REV, text: H2_TEXT },
  ];
  const dStale = traceWorldFollowup({ ...dInput, chapters: altChapters });
  assert.deepEqual(dStale, {
    ok: true,
    holding: {
      state: 'pending',
      steps: [
        { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
        { index: 1, check: 'stale', point: null },
      ],
      holderAt: null,
    },
    promise: {
      state: 'pending',
      steps: [{ index: 2, check: 'stale', point: null }],
      status: null,
      statusAt: null,
    },
    comparison: 'not_comparable',
  }, '换正式章版本后旧持有/承诺待核');
  const lStale = traceLineImpact({
    ...lBase,
    chapters: [
      { ...lChapters[0] },
      { ...lChapters[1], revisionId: ALT_REV },
      { ...lChapters[2] },
    ],
  });
  assert.deepEqual(lStale, {
    ok: true,
    lines: [
      {
        index: 0,
        steps: [
          { index: 0, check: 'unique', point: { offset: 0, line: 1 } },
          { index: 1, check: 'stale', point: null },
        ],
        latestIndex: 1,
        pending: 'unverified',
        needsCheck: true,
      },
      {
        index: 2,
        steps: [{ index: 0, check: 'stale', point: null }],
        latestIndex: 0,
        pending: 'unverified',
        needsCheck: true,
      },
    ],
  }, '换正式章版本后情节接点待核，不借早期 pending');
  assert.equal(dStale.promise.status, null, '待核时不猜承诺状态');
  assert.equal(lStale.lines[0].pending, 'unverified', '末项失效不借更早 open');

  // 三线各自只给只读结果；再次调用结果一致，且文件清单与哈希前后不变。
  assert.deepEqual(traceWorldFollowup(dInput), dOriginal);
  assert.deepEqual(traceLineImpact(lBase), lOriginal);
  const eAgain = await readReviewEvidence(
    { service: fixture.service, hasher: fixture.backend.hasher },
    fixture.ctx,
    eInput,
  );
  assert.deepEqual(eAgain, eResult);
  assert.deepEqual(changedKeys(before, await snapshot(root)), [], 'D/E/L 与 readDraft 不得写回文件');
});

/* ------------------------------------------------------------------ */
/* A1-12 · 真实动作绑定的 priorActions 与旧说听/匿名所见逐人投递       */
/* ------------------------------------------------------------------ */

test('A1-12 真实动作绑定：priorActions 按人投递，A1 无 pick 与 047 最终请求逐字一致', async t => {
  // 用已有 06 夹具走真实工具链：真实动作记录 + 匿名半段所见 + 绑定首拍。
  const fixture = await createP06Project(t, { title: '并行08-A1动作' });
  const root = fixture.root;
  const stage = createPluginStageHost(t, {
    root,
    responses: {
      [P01]: { outcome: 'speak', text: X11, actionText: A32 },
      [P03]: { outcome: 'silent', text: '' },
      [P04]: { outcome: 'silent', text: '' },
    },
    sessionId: 'a1-prior-stage',
  });
  const begun = await stage.call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const continuationId = begun.continuationId;
  const { sceneId } = await openP06Scene(stage.call, continuationId, [P01, P03, P04]);
  const { candidateIds } = await dispatchAndSelect(stage.call, sceneId, [P01], [P01]);
  const next = await nextBeat(stage.call, sceneId, [
    { fromCandidateId: candidateIds[0], toHolder: P03, fragment: X11, basis: 'P03听见', channel: 'heard', recognizedFrom: P01 },
    { fromCandidateId: candidateIds[0], toHolder: P04, fragment: A32_HALF, basis: 'P04看见', channel: 'saw' },
  ], [P03, P04]);
  const choice = actionChoiceFor(next, 0);
  const saw = choiceView(choice, 1);
  const draft = await freezeP06(stage.call, continuationId, P06_DRAFT, next.speechRef, 'keep');
  await passReview(stage.call, continuationId, draft.draftId, [{ actionRef: choice.actionRef, sawRefs: [saw.sawRef] }]);
  const pv = await previewP06(stage.call, continuationId, draft.draftId);
  const binding = await bindCard(stage.call, stage.host, pv.previewId, 'a1-prior-bind', { hint: '纸包' });
  const afterBind = await snapshot(root);

  // 原版工具链：新宿主、同一绑定、同一现场，实际生成无 pick 最终请求（3 人）。
  const originalHost = createManualStageHost(t, {
    root,
    responses: {
      [P01]: { outcome: 'silent', text: '' },
      [P03]: { outcome: 'silent', text: '' },
      [P04]: { outcome: 'silent', text: '' },
    },
    sessionId: 'a1-prior-original',
    maxConcurrent: 4,
  });
  const originalOpened = await openBound(
    originalHost.call,
    binding.trialTaskId,
    [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })),
    { callId: 'a1-prior-original-open' },
  );
  assert.equal(originalOpened.ok, true, JSON.stringify(originalOpened));
  const originalDispatched = await dispatchBound(
    originalHost.call,
    originalOpened.scene.sceneId,
    [P01, P03, P04],
    'a1-prior-original-dispatch',
  );
  assert.equal(originalDispatched.ok, true, JSON.stringify(originalDispatched));
  const originalCalls = Object.fromEntries(originalHost.runtime.calls.map(call => [call.actor, call]));
  assert.ok(originalCalls[P01] && originalCalls[P03] && originalCalls[P04]);

  // A1 无 pick：真实 WritingService(stageTrialOnly) + 真实 ActorStage + 离线编号运行时。
  const service = stageService(fixture);
  const ctx = { sessionId: 'a1-prior-a1', workspace: fixture.backend.workspace };
  const prepared = await prepareBoundRehearsal(
    { service, hasher: fixture.backend.hasher },
    ctx,
    { trialTaskId: binding.trialTaskId, actors: [P01, P03, P04] },
  );
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const runtime = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'silent', text: '' },
      [P03]: { outcome: 'silent', text: '' },
      [P04]: { outcome: 'silent', text: '' },
    },
  });
  const stageA1 = makeStage(runtime, prepared.materials, prepared.verifyScene, 'a1-prior');
  const openedA1 = stageA1.open(prepared.identity, {
    location: P06_ROOM,
    participants: [P01, P03, P04].map(holder => ({ holder, feedback: 'now' })),
  });
  assert.equal(openedA1.ok, true, JSON.stringify(openedA1));
  const dispatchedA1 = await stageA1.dispatch(prepared.identity.sessionId, openedA1.scene.sceneId);
  assert.equal(dispatchedA1.ok, true, JSON.stringify(dispatchedA1));
  assert.equal(runtime.calls.length, 3);
  const callsA1 = callsByActor(runtime);
  for (const actor of [P01, P03, P04]) {
    assert.equal(callsA1[actor].prompt, originalCalls[actor].prompt, `${actor} 动作绑定无 pick 请求应与 047 逐字一致`);
  }

  // priorActions 逐人投递：P01 保留动作；P04 只见匿名半段；P03 无动作；旧说听与动作分开。
  const p01Packet = packetOf(callsA1[P01]);
  const p03Packet = packetOf(callsA1[P03]);
  const p04Packet = packetOf(callsA1[P04]);
  assert.deepEqual(p01Packet.priorScene, { said: [{ text: X11, times: 1 }], heard: [] });
  assert.deepEqual(p01Packet.priorActions, { did: [{ text: A32 }], saw: [] });
  assert.equal(Object.hasOwn(p03Packet, 'priorActions'), false, 'P03 无动作/所见，不添键');
  assert.deepEqual(p03Packet.priorScene, {
    said: [],
    heard: [{ channel: 'heard', fragment: X11, recognizedFrom: P01, times: 1 }],
  });
  assert.equal(Object.hasOwn(p04Packet, 'priorScene'), false, 'P04 无旧说听，不添键');
  assert.deepEqual(p04Packet.priorActions, { did: [], saw: [{ fragment: A32_HALF }] });
  assert.equal(Object.hasOwn(p04Packet.priorActions.saw[0], 'recognizedFrom'), false, '匿名所见不得补认源');
  assert.equal(JSON.stringify(p04Packet).includes(A32), false, '只见半段不得补全整段动作');
  for (const packet of [p01Packet, p03Packet, p04Packet]) {
    assert.deepEqual(packet.memories, [], '真实动作绑定无 pick 时 knowledge 保持为空');
    assert.deepEqual(packet.relationships, []);
    assert.equal(Object.hasOwn(packet, 'priorHeard'), false);
    assert.equal(Object.hasOwn(packet, 'priorSaid'), false);
  }
  assert.deepEqual(changedKeys(afterBind, await snapshot(root)), [], '动作绑定准备与试演不得写文件');
});

test('A1-13 只核实际所选依据与接点，不通读整条支线；无关中章变化不影响本人', async t => {
  const fixture = await createFixture({ branches: [{
    id: 'main', title: 'M', dir: 'book',
    chapters: { '001.md': CHAPTER_TEXT, '002.md': 'MID\n', '003.md': 'TIP\n' },
  }] });
  t.after(() => fixture.cleanup());
  const h = createActorHost(t, fixture.root, { mode: 'stage' });
  const { call } = callerFor(h.host, fixture.root);
  const v = await createPreview(call, RAW_BODY_A, { previews: 1 });
  await installSpeech(v.workPath, entriesA(), { recordPreviewId: v.previewIds[0] });
  const binding = await bindTrial(call, h.host, { callId: 'a1-slice' });
  assert.equal(binding.ok, true);
  const chapter = (await readProjectRaw(fixture.root)).chapters.find(x => x.order === 1);
  await seedKnowledge(fixture.root, { actor: P01, knowledgeId: KNOWLEDGE_ID, chapter,
    quote: OLD_QUOTE, perceivedText: OLD_PERCEIVED });
  const { workspace, hasher } = fixture.backend;
  const read = workspace.readText.bind(workspace);
  const reads = [];
  workspace.readText = async file => { reads.push(file); return read(file); };
  const result = await prepareBoundRehearsal({ service: stageService(fixture), hasher }, contextFor(fixture), {
    trialTaskId: binding.trialTaskId, actors: [P01, P02], pick: { actor: P01, knowledgeId: KNOWLEDGE_ID },
  });
  assert.equal(result.ok, true);
  await writeFile(join(fixture.root, 'book', '002.md'), 'MID-NEW\n', 'utf8');
  const runtime = createFakeActorRuntime({ responses: responses() });
  const stage = makeStage(runtime, result.materials, result.verifyScene);
  await openAndDispatch(stage, result.identity, roomScene());
  assert.equal(runtime.calls.length, 2);
  assert.deepEqual(packetOf(runtime.calls.find(q => q.actor === P01)).memories, [EXPECTED_PACKET_MEMORY]);
  assert.ok(reads.includes('book/001.md') && reads.includes('book/003.md'));
  assert.equal(reads.includes('book/002.md'), false);
});

test('A1-14 材料和复核端口只认有场号的第一拍第一代', async t => {
  const { fixture, binding } = await bindSingleProject(t, { entries: entriesA() });
  const result = await prepareBoundRehearsal({ service: stageService(fixture), hasher: fixture.backend.hasher },
    contextFor(fixture), { trialTaskId: binding.trialTaskId, actors: [P01, P02] });
  assert.equal(result.ok, true);
  for (const bad of [{ beat: 2 }, { epoch: 2 }, { sceneId: '' }]) {
    const scene = fullScene(result.identity, [P01, P02], bad);
    assertStalePort(await result.materials.load({ scene, actor: P01 }));
    assertStalePort(await result.verifyScene(scene));
  }
});
