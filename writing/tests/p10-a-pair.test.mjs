/**
 * 并行 10 A｜主控联验测试（合成编号）。
 *
 * 正例走真实 048b：真实 plugin.apply、同一份有效绑定、两个独立根会话、宿主作者问答替身、
 * 真实 open→dispatch、原生子会话适配器入口 startActivation 记录两人最终 prompt；写手回执
 * 与落笔习性事件是测试补上的合成证据。其余用例用自造编号构造绑定首拍输入，逐条核对
 * 归属、唯一变量、下游错误映射与可比性；不读真实作品、会话或密钥，不调用真实模型。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { actorPrompt, buildActorPacket } from '../dist/domain/actor-context.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { applyKnowledgeChanges } from '../dist/index.js';
import { auditTrialPair } from '../scripts/trial-audit.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';
import { createFixture } from './support/fixtures.mjs';
import { packetOf } from './support/fake-actor-runtime.mjs';
import {
  P01,
  P02,
  entriesA,
  createPreview,
  installSpeech,
  bindTrial,
  snapshot,
  changedKeys,
} from './support/bound-beat-fixture.mjs';

const digest = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/* ------------------------------------------------------------------ */
/* 合成编号：自造人物、事件与正文，不复用真实材料                        */
/* ------------------------------------------------------------------ */

const A1 = '甲一';
const A2 = '乙二';
const ACTORS = [A1, A2];
const GRANT1 = { actor: A1, text: '旧事甲乙', belief: 'doubts' };
const GRANT2 = { actor: A2, text: '旧事甲乙', belief: 'believes' };
const SPEECH = '明台词';
const ACTION = '抬手';
const NOTE = '心里一紧';
const CONTROL_TEXT = `${NOTE} ${ACTION}`;
const VARIANT_TEXT = `${SPEECH}\n${ACTION}`;
const SKILL_BODY = '落笔习性合成体（仅测试用）';
const SKILL_SHA = digest(SKILL_BODY);
const TRIAL_TASK = `trialbind-${'a'.repeat(24)}`;
const VERSION_ID = `stage-trial-v1:["project-p10",".","main","ch-10","${digest('前章原文')}",10,"cont-10","draft-v1","${digest('绑定稿正文')}","review-1"]`;
const PREVIEW_ID = 'card-p10';
const WORKSPACE_KEY = 'WORK-P10';
const CONTROL_SESSION = 'SESSION-CONTROL';
const VARIANT_SESSION = 'SESSION-VARIANT';
const TURN_ID = 'T1';
const SCENE_SHAPE = { location: 'L10' };

const CONTROL_ROWS = [
  {
    index: 0,
    status: 'candidate',
    pick: 'unknown',
    speech: { match: 'missing', points: [], more: false },
    action: { match: 'unique', points: [{ offset: 5, line: 1 }], more: false },
  },
  { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
];
const VARIANT_ROWS = [
  {
    index: 0,
    status: 'candidate',
    pick: 'unknown',
    speech: { match: 'unique', points: [{ offset: 0, line: 1 }], more: false },
    action: { match: 'unique', points: [{ offset: 4, line: 2 }], more: false },
  },
  { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
];
const BASE_EXPECTED = {
  ok: true,
  comparable: true,
  changedIndex: 0,
  control: { rows: CONTROL_ROWS, skill: 'delivered', units: 7, bytes: 19 },
  variant: { rows: VARIANT_ROWS, skill: 'delivered', units: 6, bytes: 16 },
};

/* ------------------------------------------------------------------ */
/* 合成输入构造：真实 actorPrompt 与材料包                               */
/* ------------------------------------------------------------------ */

function promptFor(actor, actors, memory) {
  const packet = buildActorPacket({
    actor,
    location: SCENE_SHAPE.location,
    present: actors.filter(name => name !== actor),
    knowledge: memory === null
      ? []
      : [{ text: memory.text, acquisition: 'witnessed', belief: memory.belief, memory: 'remembers' }],
    relationships: [],
    priorScene: { said: [{ text: GRANT1.text }], heard: [] },
    perceptions: [],
  }).packet;
  return actorPrompt(packet);
}

function rewritePrompt(prompt, mutate) {
  const packet = packetOf({ prompt });
  mutate(packet);
  return actorPrompt(packet);
}

function eventsFor(sessionId, turnId, mode, { body = SKILL_BODY, callId = 'K1' } = {}) {
  const request = { kind: 'request', sessionId, callId, name: 'writing-author-draft' };
  const result = { kind: 'result', sessionId, callId, ok: true, body };
  const compose = inputs => ({ kind: 'compose', sessionId, turnId, inputs });
  switch (mode) {
    case 'delivered': return [request, result, compose([{ callId, body }])];
    case 'requested': return [request, compose([])];
    case 'not_in_prompt': return [request, result, compose([])];
    case 'different_body': return [
      request,
      { ...result, body: '另一份习性内容' },
      compose([{ callId, body: '另一份习性内容' }]),
    ];
    case 'different_input': return [request, result, compose([{ callId, body: `${body}尾` }])];
    case 'failed': return [request, { ...result, ok: false, body: '' }, compose([])];
    case 'late': return [compose([]), request];
    case 'not_requested': return [compose([])];
    default: throw new Error(`未知事件模式：${mode}`);
  }
}

function makeScene(sceneId, sessionId, options = {}) {
  const {
    location = SCENE_SHAPE.location,
    participants = ACTORS.map(holder => ({ holder, feedback: 'now' })),
    unresolved = [],
    viewpoint,
  } = options;
  return {
    kind: 'stage-trial-bind',
    sceneId,
    sessionId,
    workspaceKey: WORKSPACE_KEY,
    registered: false,
    opening: false,
    projectId: 'project-p10',
    branchId: 'main',
    predecessor: { chapterId: 'ch-10', revisionId: digest('前章原文'), order: 10 },
    trialTaskId: TRIAL_TASK,
    trialBinding: {
      trialTaskId: TRIAL_TASK,
      sourceContinuationId: 'cont-10',
      versionId: VERSION_ID,
      previewId: PREVIEW_ID,
      draftId: 'draft-v1',
      reviewId: 'review-1',
      textSha256: digest('绑定稿正文'),
    },
    location,
    ...(viewpoint === undefined ? {} : { viewpoint }),
    participants,
    unresolved,
    beat: 1,
    epoch: 1,
    withdrawn: false,
  };
}

function candidateRow(actor, candidateId, outcome, text, extra = {}) {
  return {
    actor,
    status: 'candidate',
    candidate: { candidateId, actor, outcome, text, ...extra },
  };
}

function baseRows(sceneId) {
  return [
    candidateRow(A1, `${sceneId}:b1:${A1}`, 'speak', SPEECH, { actionText: ACTION, privateNote: NOTE }),
    { actor: A2, status: 'silent' },
  ];
}

function dispatchFor(sceneId, rows) {
  return {
    ok: true,
    action: 'dispatch',
    sceneId,
    beat: 1,
    epoch: 1,
    rows: rows ?? baseRows(sceneId),
    inactive: [],
    unresolved: [],
    requestsSent: true,
    candidatesOnly: true,
    stateWritten: false,
  };
}

function makePair(options = {}) {
  const {
    grant = GRANT1,
    controlText = CONTROL_TEXT,
    variantText = VARIANT_TEXT,
    controlEvents = 'delivered',
    variantEvents = 'delivered',
    actors = ACTORS,
  } = options;
  const controlSceneId = `stage-trial-${'a'.repeat(16)}`;
  const variantSceneId = `stage-trial-${'b'.repeat(16)}`;
  const controlScene = makeScene(controlSceneId, CONTROL_SESSION);
  const variantScene = makeScene(variantSceneId, VARIANT_SESSION);
  const controlItems = actors.map(actor => ({ actor, prompt: promptFor(actor, actors, null) }));
  // 变体请求按到达顺序倒放，证明 C 按 actor 归位而不是按顺序配人。
  const variantItems = actors.map(actor => ({
    actor,
    prompt: promptFor(actor, actors, grant !== null && grant.actor === actor ? grant : null),
  })).reverse();
  const plan = {
    trialTaskId: TRIAL_TASK,
    versionId: VERSION_ID,
    previewId: PREVIEW_ID,
    workspaceKey: WORKSPACE_KEY,
    actors: [...actors],
    grant: grant === null ? null : { ...grant },
    skillSha256: SKILL_SHA,
    control: {
      sessionId: CONTROL_SESSION,
      sceneId: controlSceneId,
      turnId: TURN_ID,
      textSha256: digest(controlText),
    },
    variant: {
      sessionId: VARIANT_SESSION,
      sceneId: variantSceneId,
      turnId: TURN_ID,
      textSha256: digest(variantText),
    },
  };
  const control = {
    scene: controlScene,
    withdrawn: false,
    dispatch: dispatchFor(controlSceneId),
    calls: { sessionId: CONTROL_SESSION, sceneId: controlSceneId, items: controlItems },
    authorization: null,
    events: eventsFor(CONTROL_SESSION, TURN_ID, controlEvents, { callId: 'K-C' }),
    receipt: { sessionId: CONTROL_SESSION, turnId: TURN_ID, status: 'completed', text: controlText },
    text: controlText,
  };
  const variant = {
    scene: variantScene,
    withdrawn: false,
    dispatch: dispatchFor(variantSceneId),
    calls: { sessionId: VARIANT_SESSION, sceneId: variantSceneId, items: variantItems },
    authorization: grant === null
      ? null
      : { sessionId: VARIANT_SESSION, sceneId: variantSceneId, grant: { ...grant } },
    events: eventsFor(VARIANT_SESSION, TURN_ID, variantEvents, { callId: 'K-V' }),
    receipt: { sessionId: VARIANT_SESSION, turnId: TURN_ID, status: 'completed', text: variantText },
    text: variantText,
  };
  return { plan, control, variant };
}

function variantItem(input, actor) {
  const item = input.variant.calls.items.find(entry => entry.actor === actor);
  assert.ok(item, `变体请求里应有 ${actor}`);
  return item;
}

function expectFailure(input, code, label = '') {
  assert.deepEqual(auditTrialPair(input), { ok: false, code }, label);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* 真实宿主联测辅助：apply + 原生适配器 + 确定性编号回执                 */
/* ------------------------------------------------------------------ */

const REAL_ROOM = '试读案头屋';
const REAL_SPEECH_TEXT = 'Q71落在井边';
const REAL_OLD_QUOTE = `旧事：${P01}看见${REAL_SPEECH_TEXT}。`;
const REAL_KNOW_CHAPTER = `${REAL_OLD_QUOTE}\n`;
const REAL_DRAFT_TEXT = '试读稿：甲在门边等。\n';
const REAL_CONTROL_TEXT = 'Q10 A10';
const REAL_VARIANT_TEXT = 'X10\nA10';
const SILENT = { outcome: 'silent', text: '' };
const REAL_SKILL_SHA = 'sha256:610f17a5e392370efe5e4ab3c7a22b4067e8960c27dbfe613ad0e2edd1436cb1';

function createDeskHost(t, { root, responses = {}, sessionId = 'p10-a-host' } = {}) {
  const host = createFakeDshHost({ root });
  const actorCalls = [];
  let activationSeq = 0;
  let callSeq = 0;

  host.services.set('sessionProjections', { register() { return () => undefined; } });
  host.services.set('agentPresets', {
    async resolve(id) { return { id }; },
    async readDocument(id) { return { agentPreset: id, content: actorPresetDocument() }; },
    async register() { return async () => undefined; },
  });
  host.services.set('llm', { async resolveCallConfig(config) { return { ...config }; } });
  host.services.set('subagents', {
    getProvider(name) {
      if (name !== 'spawn') return undefined;
      return {
        name: 'spawn',
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
        inheritsParentContext: false,
      };
    },
    async startActivation(spec) {
      const label = typeof spec.label === 'string' ? spec.label : '';
      const actor = label.startsWith('人物演员·') ? label.slice('人物演员·'.length) : '';
      const prompt = Array.isArray(spec.prompt) && typeof spec.prompt[0]?.text === 'string'
        ? spec.prompt[0].text
        : '';
      actorCalls.push({
        actor,
        prompt,
        sessionId: spec.parent?.session?.id,
        childId: spec.childId,
      });
      // 确定性回执：只标记适配器已观测到结构化输出，不声称真实模型已调用。
      markActorObserved(spec.childId, ['structured_output']);
      const raw = responses[actor];
      activationSeq += 1;
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `message-${String(activationSeq)}`,
        result: Promise.resolve({ stopReason: 'completed', structured: raw ?? SILENT }),
        async dispose() {},
      };
    },
  });

  apply(host.ctx, { stageTrialOnly: true, trialDesk: true });

  const agents = new Map();
  const agentFor = id => {
    const existing = agents.get(id);
    if (existing !== undefined) return existing;
    const agent = {
      id,
      session: {
        id,
        header: { cwd: root, id },
        requestHeader: () => ({ config: { provider: 'fake-provider', model: 'fake-model' } }),
      },
      options: { provider: 'fake-provider', model: 'fake-model' },
    };
    agents.set(id, agent);
    return agent;
  };
  const call = (name, args = {}, options = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    callSeq += 1;
    const agent = agentFor(options.sessionId ?? sessionId);
    const controller = options.signal === undefined ? new AbortController() : undefined;
    const exec = {
      ...host.exec(agent),
      callId: options.callId ?? `p10-a-call-${String(callSeq)}`,
      signal: options.signal ?? controller.signal,
    };
    return definition.execute(args, exec);
  };
  call.root = root;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      host.disposers.splice(0).reverse().forEach(dispose => {
        try { dispose(); } catch { /* 收尾 */ }
      });
    } catch { /* 收尾 */ }
    return host.dispose();
  };
  t.after(() => close());

  return {
    root,
    host,
    call,
    actorCalls,
    asks: host.asks,
    answerQueue: host.answerQueue,
    close,
  };
}

function witnessScene() {
  return {
    location: REAL_ROOM,
    participants: [
      { holder: P01, feedback: 'now' },
      { holder: P02, feedback: 'now' },
    ],
  };
}

function openWitness(call, binding, askMemoryFor, options = {}) {
  return call('writing_actor_stage', {
    action: 'open',
    trialTaskId: binding.trialTaskId,
    ...(askMemoryFor === undefined ? {} : { askMemoryFor }),
    scene: witnessScene(),
  }, options);
}

function dispatchScene(call, sceneId, options = {}) {
  return call('writing_actor_stage', { action: 'dispatch', sceneId }, options);
}

function answerWitnessByText(host, text) {
  const chosen = {};
  host.answerQueue.push(request => {
    const question = request.questions[0];
    assert.equal(question.id, 'trial-witness');
    const cancel = question.options.find(option => option.label === '取消本次开场');
    assert.ok(cancel, '末项应为精确“取消本次开场”');
    const option = question.options.find(option => option.label !== cancel.label
      && (option.description ?? '').includes(text));
    assert.ok(option, `没有包含 ${text} 的选项`);
    chosen.option = option;
    return { selected: [option.label] };
  });
  return chosen;
}

async function readRawIndex(root) {
  return JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
}

async function writeRawIndex(root, raw) {
  await writeFile(join(root, '.writing', 'project.json'), `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
}

async function seedKnowledge(fixture) {
  const raw = await readRawIndex(fixture.root);
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, `索引应合法：${JSON.stringify(parsed.ok ? [] : parsed.errors)}`);
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter, '应有旧事章');
  const applied = applyKnowledgeChanges(
    parsed.index.knowledgeRecords,
    [{
      holder: P01,
      content: REAL_SPEECH_TEXT,
      acquisition: 'witnessed',
      belief: 'doubts',
      memory: 'remembers',
      perceivedText: REAL_SPEECH_TEXT,
      basisQuote: REAL_OLD_QUOTE,
    }],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote: REAL_OLD_QUOTE },
    'main',
    () => 'K1',
  );
  assert.equal(applied.ok, true, JSON.stringify(applied));
  raw.knowledgeRecords = applied.records;
  await writeRawIndex(fixture.root, raw);
  return chapter;
}

async function setupRealHost(t) {
  const fixture = await createFixture({
    title: '并行10-A真实宿主联测',
    branches: [{
      id: 'main',
      title: '主线',
      dir: '正文',
      chapters: { '第001章-旧事.md': REAL_KNOW_CHAPTER },
    }],
  });
  t.after(() => fixture.cleanup());
  const responses = {
    [P01]: { outcome: 'speak', text: 'X10', actionText: 'A10', privateNote: 'Q10' },
    [P02]: SILENT,
  };
  const host = createDeskHost(t, { root: fixture.root, responses });
  await seedKnowledge(fixture);
  const version = await createPreview(host.call, REAL_DRAFT_TEXT, { previews: 1 });
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(host.call, host, { callId: 'p10-a-bind' });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  return { fixture, host, binding, version };
}

/* ------------------------------------------------------------------ */
/* A-01 真实宿主正例                                                    */
/* ------------------------------------------------------------------ */

test('A-01 真实宿主正例：同绑定双开、两独立会话、作者单选、真实 open→dispatch；一人说做一人沉默，改写仍可比', async t => {
  const { fixture, host, binding } = await setupRealHost(t);
  const before = await snapshot(fixture.root);
  const controlSession = 'p10-a-control-session';
  const variantSession = 'p10-a-variant-session';
  assert.equal(host.actorCalls.length, 0, '绑定阶段不应请求演员');

  const controlOpen = await openWitness(host.call, binding, undefined, {
    sessionId: controlSession,
    callId: 'p10-a-open-control',
  });
  assert.equal(controlOpen.ok, true, JSON.stringify(controlOpen));
  const controlDispatch = await dispatchScene(host.call, controlOpen.scene.sceneId, {
    sessionId: controlSession,
    callId: 'p10-a-dispatch-control',
  });
  assert.equal(controlDispatch.ok, true, JSON.stringify(controlDispatch));
  assert.equal(host.actorCalls.length, 2, '控制臂只应请求两位在场者各一次');

  const chosen = answerWitnessByText(host, REAL_SPEECH_TEXT);
  const variantOpen = await openWitness(host.call, binding, P01, {
    sessionId: variantSession,
    callId: 'p10-a-open-variant',
  });
  assert.equal(variantOpen.ok, true, JSON.stringify(variantOpen));
  const variantDispatch = await dispatchScene(host.call, variantOpen.scene.sceneId, {
    sessionId: variantSession,
    callId: 'p10-a-dispatch-variant',
  });
  assert.equal(variantDispatch.ok, true, JSON.stringify(variantDispatch));
  assert.equal(host.actorCalls.length, 4, '两臂各两位演员，共四次确定性回执');
  assert.equal(host.asks.filter(request => request.questions[0]?.id === 'trial-preview-bind').length, 1);
  assert.equal(host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 1,
    '作者选择应恰问一次，且只在变体臂');
  assert.equal(chosen.option?.description, REAL_SPEECH_TEXT);
  assert.equal(controlOpen.scene.workspaceKey, variantOpen.scene.workspaceKey);
  assert.notEqual(controlOpen.scene.sessionId, variantOpen.scene.sessionId);
  assert.notEqual(controlOpen.scene.sceneId, variantOpen.scene.sceneId);

  const controlCalls = host.actorCalls.filter(call => call.sessionId === controlSession);
  const variantCalls = host.actorCalls.filter(call => call.sessionId === variantSession);
  assert.equal(controlCalls.length, 2);
  assert.equal(variantCalls.length, 2);
  const byActor = (calls, actor) => {
    const found = calls.filter(call => call.actor === actor);
    assert.equal(found.length, 1, `${actor} 应恰有一次最终请求`);
    return found[0];
  };
  const controlP01 = byActor(controlCalls, P01);
  const controlP02 = byActor(controlCalls, P02);
  const variantP01 = byActor(variantCalls, P01);
  const variantP02 = byActor(variantCalls, P02);

  // 运行端记录的就是 actorPrompt(材料包)，两组材料只差目标人那一条记忆。
  assert.equal(controlP01.prompt, actorPrompt(packetOf(controlP01)));
  assert.equal(controlP02.prompt, actorPrompt(packetOf(controlP02)));
  assert.equal(variantP01.prompt, actorPrompt(packetOf(variantP01)));
  assert.equal(variantP02.prompt, actorPrompt(packetOf(variantP02)));
  assert.equal(controlP01.prompt.includes(REAL_SPEECH_TEXT), false, '控制臂不得收到所选用经历');
  assert.equal(variantP01.prompt.includes(REAL_SPEECH_TEXT), true, '变体臂目标人应收到所选用经历');
  assert.equal(variantP02.prompt.includes(REAL_SPEECH_TEXT), false, '旁人不得收到所选用经历');
  assert.equal(controlP02.prompt, variantP02.prompt, '非目标人最终请求必须逐字不变');
  assert.notEqual(controlP01.prompt, variantP01.prompt);
  assert.deepEqual(packetOf(controlP01).memories, []);
  assert.deepEqual(packetOf(controlP02).memories, []);
  assert.deepEqual(packetOf(variantP02).memories, []);
  assert.deepEqual(packetOf(variantP01).memories, [{
    text: REAL_SPEECH_TEXT,
    channel: 'witnessed',
    belief: 'doubts',
    memory: 'remembers',
  }]);

  const skillText = await readFile(new URL('../skills/writing-author-draft/SKILL.md', import.meta.url), 'utf8');
  const skillDigest = digest(skillText);
  assert.equal(skillDigest, REAL_SKILL_SHA, '测试应按原始技能文件核对摘要，不把正文写入用例');

  const controlText = REAL_CONTROL_TEXT;
  const variantText = REAL_VARIANT_TEXT;
  const chosenGrant = { actor: P01, text: chosen.option.description, belief: 'doubts' };
  const controlItems = controlCalls.map(call => ({ actor: call.actor, prompt: call.prompt }));
  const variantItems = variantCalls.map(call => ({ actor: call.actor, prompt: call.prompt }));
  const plan = {
    trialTaskId: binding.trialTaskId,
    versionId: binding.source.versionId,
    previewId: binding.source.previewId,
    workspaceKey: controlOpen.scene.workspaceKey,
    actors: [P01, P02],
    grant: chosenGrant,
    skillSha256: skillDigest,
    control: {
      sessionId: controlSession,
      sceneId: controlOpen.scene.sceneId,
      turnId: TURN_ID,
      textSha256: digest(controlText),
    },
    variant: {
      sessionId: variantSession,
      sceneId: variantOpen.scene.sceneId,
      turnId: TURN_ID,
      textSha256: digest(variantText),
    },
  };
  const input = {
    plan,
    control: {
      scene: controlOpen.scene,
      withdrawn: false,
      dispatch: controlDispatch,
      calls: { sessionId: controlSession, sceneId: controlOpen.scene.sceneId, items: controlItems },
      authorization: null,
      events: eventsFor(controlSession, TURN_ID, 'delivered', { body: skillText, callId: 'K-C' }),
      receipt: { sessionId: controlSession, turnId: TURN_ID, status: 'completed', text: controlText },
      text: controlText,
    },
    variant: {
      scene: variantOpen.scene,
      withdrawn: false,
      dispatch: variantDispatch,
      calls: { sessionId: variantSession, sceneId: variantOpen.scene.sceneId, items: variantItems },
      authorization: { sessionId: variantSession, sceneId: variantOpen.scene.sceneId, grant: chosenGrant },
      events: eventsFor(variantSession, TURN_ID, 'delivered', { body: skillText, callId: 'K-V' }),
      receipt: { sessionId: variantSession, turnId: TURN_ID, status: 'completed', text: variantText },
      text: variantText,
    },
  };
  const inputSnapshot = structuredClone(input);
  const result = auditTrialPair(input);
  assert.deepEqual(input, inputSnapshot, '核对不得修改传入的实测证据');
  assert.deepEqual(result, {
    ok: true,
    comparable: true,
    changedIndex: 0,
    control: {
      rows: [
        {
          index: 0,
          status: 'candidate',
          pick: 'unknown',
          speech: { match: 'missing', points: [], more: false },
          action: { match: 'unique', points: [{ offset: 4, line: 1 }], more: false },
        },
        { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      ],
      skill: 'delivered',
      units: 7,
      bytes: 7,
    },
    variant: {
      rows: [
        {
          index: 0,
          status: 'candidate',
          pick: 'unknown',
          speech: { match: 'unique', points: [{ offset: 0, line: 1 }], more: false },
          action: { match: 'unique', points: [{ offset: 4, line: 2 }], more: false },
        },
        { index: 1, status: 'silent', pick: 'na', speech: null, action: null },
      ],
      skill: 'delivered',
      units: 7,
      bytes: 7,
    },
  });
  assert.deepEqual(changedKeys(before, await snapshot(fixture.root)), [], '作者选择、开场、派发与联验不得写作品文件');
  assert.equal(host.actorCalls.length, 4, '核对不得追加实际请求');
});

/* ------------------------------------------------------------------ */
/* A-02/A-03 唯一变量与下标                                            */
/* ------------------------------------------------------------------ */

test('A-02 无变量：plan.grant 为 null 且两臂输入一致时 changedIndex 为 null，技能均送达仍可比', () => {
  const sameText = VARIANT_TEXT;
  const input = makePair({ grant: null, controlText: sameText, variantText: sameText });
  assert.equal(input.variant.authorization, null);
  assert.deepEqual(auditTrialPair(input), {
    ok: true,
    comparable: true,
    changedIndex: null,
    control: { rows: VARIANT_ROWS, skill: 'delivered', units: 6, bytes: 16 },
    variant: { rows: VARIANT_ROWS, skill: 'delivered', units: 6, bytes: 16 },
  });
  // 两臂按 actor 归位后提示确实逐字相同。
  for (const actor of ACTORS) {
    const controlPrompt = input.control.calls.items.find(item => item.actor === actor).prompt;
    const variantPrompt = input.variant.calls.items.find(item => item.actor === actor).prompt;
    assert.equal(controlPrompt, variantPrompt);
  }
});

test('A-03 唯一差异落在第二位人物：changedIndex 按 actors 下标为 1', () => {
  const input = makePair({ grant: GRANT2 });
  const result = auditTrialPair(input);
  assert.equal(result.ok, true);
  assert.equal(result.changedIndex, 1);
  assert.equal(result.comparable, true);
  assert.deepEqual(result.control.rows, CONTROL_ROWS);
  assert.deepEqual(result.variant.rows, VARIANT_ROWS);
  assert.deepEqual(packetOf({ prompt: variantItem(input, A2).prompt }).memories, [{
    text: GRANT2.text,
    channel: 'witnessed',
    belief: GRANT2.belief,
    memory: 'remembers',
  }]);
  assert.deepEqual(packetOf({ prompt: variantItem(input, A1).prompt }).memories, []);
});

/* ------------------------------------------------------------------ */
/* A-04 同版换卡 / 同字异版                                            */
/* ------------------------------------------------------------------ */

test('A-04 同版换卡与同字异版：期望卡或版与实收场景不符一律 scope', () => {
  const cases = [
    ['同版换卡：变体场景绑到同版另一张卡', input => {
      input.variant.scene.trialBinding.previewId = 'card-other';
    }],
    ['同字异版：变体场景版本键飘到另一版', input => {
      input.variant.scene.trialBinding.versionId = 'stage-trial-v1:["另一版"]';
    }],
    ['期望卡与实收场景不符', input => {
      input.plan.previewId = 'card-other';
    }],
    ['期望版与实收场景不符', input => {
      input.plan.versionId = 'stage-trial-v1:["另一版"]';
    }],
  ];
  for (const [label, mutate] of cases) {
    const input = makePair();
    mutate(input);
    expectFailure(input, 'scope', label);
  }
});

/* ------------------------------------------------------------------ */
/* A-05/A-06/A-07 归属与两场一致性                                      */
/* ------------------------------------------------------------------ */

test('A-05 归属：会话、场号、工作区、任务号与调用归属不符一律 scope', () => {
  const otherSceneId = `stage-trial-${'c'.repeat(16)}`;
  const otherTask = `trialbind-${'e'.repeat(24)}`;
  const cases = [
    ['变体场景会话不符', input => { input.variant.scene.sessionId = 'SESSION-OTHER'; }],
    ['变体场景场号不符', input => { input.variant.scene.sceneId = otherSceneId; }],
    ['变体场景工作区不符', input => { input.variant.scene.workspaceKey = 'WORK-OTHER'; }],
    ['场景绑定号不符', input => { input.variant.scene.trialTaskId = otherTask; }],
    ['绑定内任务号不符', input => { input.variant.scene.trialBinding.trialTaskId = otherTask; }],
    ['变体调用会话不符', input => { input.variant.calls.sessionId = 'SESSION-OTHER'; }],
    ['变体调用场号不符', input => { input.variant.calls.sceneId = otherSceneId; }],
    ['控制臂调用会话不符', input => { input.control.calls.sessionId = 'SESSION-OTHER'; }],
    ['控制臂调用场号不符', input => { input.control.calls.sceneId = otherSceneId; }],
  ];
  for (const [label, mutate] of cases) {
    const input = makePair();
    mutate(input);
    expectFailure(input, 'scope', label);
  }
});

test('A-06 场景形态：非绑定、已登记、首章、非首拍、错代次或已撤场一律 scope', () => {
  const cases = [
    ['kind 非绑定', input => { input.variant.scene.kind = 'continuation'; }],
    ['已登记', input => { input.variant.scene.registered = true; }],
    ['首章', input => { input.variant.scene.opening = true; }],
    ['非首拍', input => { input.variant.scene.beat = 2; }],
    ['错代次', input => { input.variant.scene.epoch = 2; }],
    ['场景已撤场', input => { input.variant.scene.withdrawn = true; }],
    ['变体外层已撤场', input => { input.variant.withdrawn = true; }],
    ['控制臂外层已撤场', input => { input.control.withdrawn = true; }],
  ];
  for (const [label, mutate] of cases) {
    const input = makePair();
    mutate(input);
    expectFailure(input, 'scope', label);
  }
});

test('A-07 两场除会话号与场号外必须逐项相同；错人、反馈或可见范围不符一律 scope', () => {
  const cases = [
    ['地点不同', input => { input.variant.scene.location = 'L11'; }],
    ['观点不同', input => { input.variant.scene.viewpoint = '站在门边'; }],
    ['未决项不同', input => { input.variant.scene.unresolved = ['待核']; }],
    ['前章序号不同', input => { input.variant.scene.predecessor.order = 11; }],
    ['作品号不同', input => { input.variant.scene.projectId = 'project-other'; }],
    ['支线不同', input => { input.variant.scene.branchId = 'branch-other'; }],
    ['绑定旧稿摘要不同', input => { input.variant.scene.trialBinding.textSha256 = digest('另一份绑定稿'); }],
    ['来源任务不同', input => { input.variant.scene.trialBinding.sourceContinuationId = 'cont-other'; }],
    ['草稿号不同', input => { input.variant.scene.trialBinding.draftId = 'draft-other'; }],
    ['审核号不同', input => { input.variant.scene.trialBinding.reviewId = 'review-other'; }],
    ['可见范围不同', input => { input.variant.scene.participants[0].visibleTo = [A2]; }],
    ['默认可见与显式空不同', input => { input.variant.scene.participants[0].visibleTo = []; }],
    ['可见范围指向名单外', input => { input.variant.scene.participants[0].visibleTo = ['丙三']; }],
    ['错人：participants 倒序', input => {
      input.variant.scene.participants = [
        { holder: A2, feedback: 'now' },
        { holder: A1, feedback: 'now' },
      ];
    }],
    ['错人：participants 名单外', input => {
      input.variant.scene.participants[1] = { holder: '丙三', feedback: 'now' };
    }],
    ['非 now：feedback 为 later', input => {
      input.variant.scene.participants[1].feedback = 'later';
    }],
    ['非 now：feedback 为 none', input => {
      input.variant.scene.participants[0].feedback = 'none';
    }],
  ];
  for (const [label, mutate] of cases) {
    const input = makePair();
    mutate(input);
    expectFailure(input, 'scope', label);
  }
});

/* ------------------------------------------------------------------ */
/* A-08 授权                                                           */
/* ------------------------------------------------------------------ */

test('A-08 授权：控制臂须 null，变体臂须精确对应计划唯一差异，否则 grant', () => {
  const cases = [
    ['控制臂多出选择记录', () => {
      const input = makePair();
      input.control.authorization = {
        sessionId: CONTROL_SESSION,
        sceneId: input.control.scene.sceneId,
        grant: { ...GRANT1 },
      };
      return input;
    }],
    ['计划有差异但变体无授权', () => {
      const input = makePair();
      input.variant.authorization = null;
      return input;
    }],
    ['计划无差异但变体有授权', () => {
      const input = makePair({ grant: null });
      input.variant.authorization = {
        sessionId: VARIANT_SESSION,
        sceneId: input.variant.scene.sceneId,
        grant: { ...GRANT1 },
      };
      return input;
    }],
    ['授权文本不同', () => {
      const input = makePair();
      input.variant.authorization.grant.text = '另一条旧事';
      return input;
    }],
    ['授权信念不同', () => {
      const input = makePair();
      input.variant.authorization.grant.belief = 'believes';
      return input;
    }],
    ['授权人物不同', () => {
      const input = makePair();
      input.variant.authorization.grant.actor = A2;
      return input;
    }],
    ['授权会话不符', () => {
      const input = makePair();
      input.variant.authorization.sessionId = 'SESSION-OTHER';
      return input;
    }],
    ['授权场号不符', () => {
      const input = makePair();
      input.variant.authorization.sceneId = `stage-trial-${'c'.repeat(16)}`;
      return input;
    }],
  ];
  for (const [label, build] of cases) {
    expectFailure(build(), 'grant', label);
  }
});

/* ------------------------------------------------------------------ */
/* A-09 外层与结构 invalid                                             */
/* ------------------------------------------------------------------ */

test('A-09 外层、计划、场景、臂、调用与授权的结构、类型、白名单、越限与访问器问题一律 invalid', () => {
  const invalidCases = [
    ['输入为 null', () => null],
    ['输入为数组', () => []],
    ['顶层多键', () => { const i = makePair(); i.extra = 1; return i; }],
    ['顶层缺 plan', () => { const i = makePair(); delete i.plan; return i; }],
    ['顶层缺 control', () => { const i = makePair(); delete i.control; return i; }],
    ['计划多键', () => { const i = makePair(); i.plan.extra = 1; return i; }],
    ['计划缺 variant', () => { const i = makePair(); delete i.plan.variant; return i; }],
    ['任务号格式错', () => { const i = makePair(); i.plan.trialTaskId = 'trialbind-short'; return i; }],
    ['版本键为空', () => { const i = makePair(); i.plan.versionId = ''; return i; }],
    ['版本键首尾空白', () => { const i = makePair(); i.plan.versionId = ` ${VERSION_ID}`; return i; }],
    ['预览卡为空', () => { const i = makePair(); i.plan.previewId = ''; return i; }],
    ['工作区键带首尾空白', () => { const i = makePair(); i.plan.workspaceKey = ' WORK-P10 '; return i; }],
    ['人物表为空', () => { const i = makePair(); i.plan.actors = []; return i; }],
    ['人物重复', () => { const i = makePair(); i.plan.actors = [A1, A1]; return i; }],
    ['人物超过八人', () => {
      const i = makePair();
      i.plan.actors = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
      return i;
    }],
    ['人物数组空洞', () => { const i = makePair(); i.plan.actors = [A1]; i.plan.actors[2] = A2; return i; }],
    ['人物数组附键', () => { const i = makePair(); i.plan.actors.extra = 1; return i; }],
    ['grant 人物不在名单', () => { const i = makePair(); i.plan.grant.actor = '丙三'; return i; }],
    ['grant 文本为空', () => { const i = makePair(); i.plan.grant.text = ''; return i; }],
    ['grant 文本纯空白', () => { const i = makePair(); i.plan.grant.text = '   '; return i; }],
    ['grant 文本过长', () => { const i = makePair(); i.plan.grant.text = '长'.repeat(601); return i; }],
    ['grant 信念非法', () => { const i = makePair(); i.plan.grant.belief = 'maybe'; return i; }],
    ['grant 多键', () => { const i = makePair(); i.plan.grant.extra = 1; return i; }],
    ['技能摘要格式错', () => { const i = makePair(); i.plan.skillSha256 = 'sha256:ABC'; return i; }],
    ['期望缺 turnId', () => { const i = makePair(); delete i.plan.control.turnId; return i; }],
    ['期望场号格式错', () => { const i = makePair(); i.plan.control.sceneId = 'stage-trial-XYZ'; return i; }],
    ['两臂会话相同', () => { const i = makePair(); i.plan.variant.sessionId = CONTROL_SESSION; return i; }],
    ['两臂场号相同', () => { const i = makePair(); i.plan.variant.sceneId = i.plan.control.sceneId; return i; }],
    ['期望多键', () => { const i = makePair(); i.plan.control.extra = 1; return i; }],
    ['场景多 continuationId', () => { const i = makePair(); i.variant.scene.continuationId = 'cont-10'; return i; }],
    ['场景缺 predecessor', () => { const i = makePair(); delete i.variant.scene.predecessor; return i; }],
    ['场景 kind 非字符串', () => { const i = makePair(); i.variant.scene.kind = 1; return i; }],
    ['场景 registered 非布尔', () => { const i = makePair(); i.variant.scene.registered = 'false'; return i; }],
    ['场景 beat 非数字', () => { const i = makePair(); i.variant.scene.beat = '1'; return i; }],
    ['场景 epoch 非数字', () => { const i = makePair(); i.variant.scene.epoch = '1'; return i; }],
    ['场景参与者为空', () => { const i = makePair(); i.variant.scene.participants = []; return i; }],
    ['场景参与者重复', () => {
      const i = makePair();
      i.variant.scene.participants = [
        { holder: A1, feedback: 'now' },
        { holder: A1, feedback: 'now' },
      ];
      return i;
    }],
    ['场景参与者反馈非法', () => { const i = makePair(); i.variant.scene.participants[1].feedback = 'sometimes'; return i; }],
    ['场景可见范围重复', () => { const i = makePair(); i.variant.scene.participants[0].visibleTo = [A2, A2]; return i; }],
    ['场景位置纯空白', () => { const i = makePair(); i.variant.scene.location = '   '; return i; }],
    ['场景未决项非数组', () => { const i = makePair(); i.variant.scene.unresolved = '待核'; return i; }],
    ['场景前章摘要格式错', () => { const i = makePair(); i.variant.scene.predecessor.revisionId = 'sha256:bad'; return i; }],
    ['绑定多 projectDir', () => { const i = makePair(); i.variant.scene.trialBinding.projectDir = '.'; return i; }],
    ['场景缺 location', () => { const i = makePair(); delete i.variant.scene.location; return i; }],
    ['臂多键', () => { const i = makePair(); i.variant.extra = 1; return i; }],
    ['臂缺 dispatch', () => { const i = makePair(); delete i.variant.dispatch; return i; }],
    ['臂 withdrawn 非布尔', () => { const i = makePair(); i.variant.withdrawn = 'false'; return i; }],
    ['调用缺 items', () => { const i = makePair(); delete i.variant.calls.items; return i; }],
    ['调用多键', () => { const i = makePair(); i.variant.calls.extra = 1; return i; }],
    ['调用会话为空', () => { const i = makePair(); i.variant.calls.sessionId = ''; return i; }],
    ['调用场号格式错', () => { const i = makePair(); i.variant.calls.sceneId = 'stage-1'; return i; }],
    ['调用项非数组', () => { const i = makePair(); i.variant.calls.items = {}; return i; }],
    ['调用项含空洞', () => {
      const i = makePair();
      const first = i.variant.calls.items[0];
      i.variant.calls.items = [first];
      i.variant.calls.items[2] = first;
      return i;
    }],
    ['授权缺 grant', () => {
      const i = makePair();
      i.variant.authorization = { sessionId: VARIANT_SESSION, sceneId: i.variant.scene.sceneId };
      return i;
    }],
    ['授权多键', () => { const i = makePair(); i.variant.authorization.extra = 1; return i; }],
    ['授权 grant 信念非法', () => { const i = makePair(); i.variant.authorization.grant.belief = 'maybe'; return i; }],
    ['授权 grant 多键', () => { const i = makePair(); i.variant.authorization.grant.extra = 1; return i; }],
    ['授权会话非字符串', () => { const i = makePair(); i.variant.authorization.sessionId = 1; return i; }],
    ['计划含访问器', () => {
      const i = makePair();
      Object.defineProperty(i.plan, 'skillSha256', {
        get() { return SKILL_SHA; },
        enumerable: true,
        configurable: true,
      });
      return i;
    }],
    ['计划含 symbol 键', () => { const i = makePair(); i.plan[Symbol('hidden')] = 1; return i; }],
    ['计划含不可枚举额外键', () => {
      const i = makePair();
      Object.defineProperty(i.plan, 'hidden', { value: 1, enumerable: false });
      return i;
    }],
    ['计划含不可枚举允许键', () => {
      const i = makePair();
      Object.defineProperty(i.plan, 'skillSha256', { value: SKILL_SHA, enumerable: false, configurable: true });
      return i;
    }],
    ['场景参与者含访问器', () => {
      const i = makePair();
      Object.defineProperty(i.variant.scene.participants[0], 'holder', {
        get() { return A1; },
        enumerable: true,
        configurable: true,
      });
      return i;
    }],
  ];
  for (const [label, build] of invalidCases) {
    expectFailure(build(), 'invalid', label);
  }
});

/* ------------------------------------------------------------------ */
/* A-10 下游错误映射                                                   */
/* ------------------------------------------------------------------ */

test('A-10 下游失败统一映射：B→beat、C→materials、E→text、S→skill', () => {
  const otherSceneId = `stage-trial-${'c'.repeat(16)}`;
  const cases = [
    ['B：回执换场', 'beat', input => { input.control.dispatch.sceneId = otherSceneId; }],
    ['B：回执未实际发送', 'beat', input => { input.control.dispatch.requestsSent = false; }],
    ['B：候选号错场', 'beat', input => {
      input.control.dispatch.rows[0].candidate.candidateId = `${otherSceneId}:b1:${A1}`;
    }],
    ['B：伪选择字段', 'beat', input => { input.control.dispatch.selected = []; }],
    ['B：失败行夹带候选', 'beat', input => {
      input.variant.dispatch.rows[1] = {
        actor: A2,
        status: 'failed',
        candidate: { candidateId: 'silent', actor: A2, outcome: 'silent', text: '' },
      };
    }],
    ['C：换了同伴请求', 'materials', input => {
      const items = input.variant.calls.items;
      const first = items[0].actor;
      const second = items[1].actor;
      items[0].actor = second;
      items[1].actor = first;
    }],
    ['C：缺一人请求', 'materials', input => { input.variant.calls.items.pop(); }],
    ['C：夹带第二条记忆', 'materials', input => {
      const item = variantItem(input, A1);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.memories.push({ text: '第二条私念', channel: 'witnessed', belief: 'believes', memory: 'remembers' });
      });
    }],
    ['E：同文串轮', 'text', input => { input.variant.receipt.turnId = 'T2'; }],
    ['E：错会话', 'text', input => { input.control.receipt.sessionId = 'SESSION-OTHER'; }],
    ['E：停止稿', 'text', input => { input.control.receipt.status = 'stopped'; }],
    ['E：回执正文改一字', 'text', input => { input.variant.receipt.text = `${VARIANT_TEXT} `; }],
    ['S：事件会话不符', 'skill', input => { input.variant.events[0].sessionId = 'SESSION-OTHER'; }],
    ['S：事件轮次不符', 'skill', input => { input.variant.events[2].turnId = 'T2'; }],
    ['S：回执倒序', 'skill', input => {
      input.variant.events = [input.variant.events[1], input.variant.events[0], input.variant.events[2]];
    }],
    ['S：缺 compose', 'skill', input => {
      input.variant.events = [input.variant.events[0], input.variant.events[1]];
    }],
  ];
  for (const [label, code, mutate] of cases) {
    const input = makePair();
    mutate(input);
    expectFailure(input, code, label);
  }
});

/* ------------------------------------------------------------------ */
/* A-11 两条私念                                                       */
/* ------------------------------------------------------------------ */

test('A-11 两条私念：私念不是外显痕迹，不当作候选文本，也不得出现在结果里', () => {
  const input = makePair();
  const text = '第一念 第二念';
  const first = '第一念';
  const second = '第二念';
  for (const [key, arm] of [['control', input.control], ['variant', input.variant]]) {
    const sceneId = arm.scene.sceneId;
    arm.dispatch = dispatchFor(sceneId, [
      candidateRow(A1, `${sceneId}:b1:${A1}`, 'speak', SPEECH, { actionText: ACTION, privateNote: first }),
      candidateRow(A2, `${sceneId}:b1:${A2}`, 'act', '推门', { privateNote: second }),
    ]);
    arm.text = text;
    arm.receipt.text = text;
    input.plan[key].textSha256 = digest(text);
  }
  assert.ok(input.control.text.includes(first) && input.variant.text.includes(second));
  assert.equal(input.variant.dispatch.rows[1].candidate.privateNote, second);
  const result = auditTrialPair(input);
  const expectedRows = [
    {
      index: 0,
      status: 'candidate',
      pick: 'unknown',
      speech: { match: 'missing', points: [], more: false },
      action: { match: 'missing', points: [], more: false },
    },
    {
      index: 1,
      status: 'candidate',
      pick: 'unknown',
      speech: null,
      action: { match: 'missing', points: [], more: false },
    },
  ];
  assert.deepEqual(result, {
    ok: true,
    comparable: true,
    changedIndex: 0,
    control: { rows: expectedRows, skill: 'delivered', units: 7, bytes: 19 },
    variant: { rows: expectedRows, skill: 'delivered', units: 7, bytes: 19 },
  });
  const serialized = JSON.stringify(result);
  for (const marker of [first, second, '推门', SPEECH, ACTION, NOTE]) {
    assert.equal(serialized.includes(marker), false, `结果不得泄露 ${marker}`);
  }
});

/* ------------------------------------------------------------------ */
/* A-12 技能状态与可比性                                               */
/* ------------------------------------------------------------------ */

test('A-12 技能只请求未到达、未进输入、失败、迟到、内容不同或未请求：核对成功但不可比', () => {
  const expectedStates = {
    requested: 'requested',
    not_in_prompt: 'not_in_prompt',
    different_body: 'different',
    different_input: 'different',
    failed: 'failed',
    late: 'late',
    not_requested: 'not_requested',
  };
  for (const [mode, state] of Object.entries(expectedStates)) {
    const input = makePair({ variantEvents: mode });
    const result = auditTrialPair(input);
    assert.equal(result.ok, true, mode);
    assert.equal(result.comparable, false, mode);
    assert.equal(result.control.skill, 'delivered', mode);
    assert.equal(result.variant.skill, state, mode);
    assert.equal(result.changedIndex, 0, mode);
    assert.deepEqual(result.variant.rows, VARIANT_ROWS, mode);
    assert.deepEqual(result.control.rows, CONTROL_ROWS, mode);
    assert.equal(JSON.stringify(result).includes(SKILL_BODY), false, mode);
  }
});

/* ------------------------------------------------------------------ */
/* A-13 失败与超时不能当沉默                                           */
/* ------------------------------------------------------------------ */

test('A-13 失败、超时、取消、未核、缺料或不可用行原样保留且不得当沉默；已发请求仍须齐全', () => {
  const statuses = ['failed', 'timeout', 'cancelled', 'unverified', 'missing_material', 'unavailable'];
  for (const status of statuses) {
    const input = makePair();
    const row = { actor: A2, status, code: 'safe_code', message: '状态行' };
    if (status === 'missing_material') row.materialCode = 'stage_trial_actor_material_missing';
    input.variant.dispatch.rows[1] = row;
    assert.equal(input.variant.calls.items.length, 2, `${status}: 已发出的两人请求应保留`);
    const result = auditTrialPair(input);
    assert.equal(result.ok, true, status);
    assert.equal(result.comparable, false, status);
    assert.equal(result.control.skill, 'delivered', status);
    assert.equal(result.variant.skill, 'delivered', status);
    assert.deepEqual(result.control.rows, CONTROL_ROWS, status);
    assert.deepEqual(result.variant.rows[1], {
      index: 1,
      status,
      pick: 'na',
      speech: null,
      action: null,
    }, `${status}: 状态行不得变成沉默或候选`);
    assert.equal(result.variant.rows[0].status, 'candidate', status);
  }
});

/* ------------------------------------------------------------------ */
/* A-14 对照边界：换同伴、缺人、多条或错条                              */
/* ------------------------------------------------------------------ */

test('A-14 对照边界：换了同伴请求、缺人、夹带第二条、目标记忆错或缺、非目标夹带一律 materials', () => {
  const cases = [
    ['两组提示整体互换', input => {
      const items = input.variant.calls.items;
      const first = items[0].actor;
      const second = items[1].actor;
      items[0].actor = second;
      items[1].actor = first;
    }],
    ['缺一人请求', input => { input.variant.calls.items.pop(); }],
    ['多一人请求', input => {
      input.variant.calls.items.push({ actor: '丙三', prompt: promptFor('丙三', ACTORS, null) });
    }],
    ['重复一人请求', input => {
      const item = input.variant.calls.items[0];
      input.variant.calls.items.push({ actor: item.actor, prompt: item.prompt });
    }],
    ['目标人夹带第二条记忆', input => {
      const item = variantItem(input, A1);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.memories.push({ text: '第二条私念', channel: 'witnessed', belief: 'believes', memory: 'remembers' });
      });
    }],
    ['目标人记忆文本错', input => {
      const item = variantItem(input, A1);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.memories[0] = { text: '错记', channel: 'witnessed', belief: 'doubts', memory: 'remembers' };
      });
    }],
    ['目标人信念错', input => {
      const item = variantItem(input, A1);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.memories[0] = { text: GRANT1.text, channel: 'witnessed', belief: 'believes', memory: 'remembers' };
      });
    }],
    ['目标人记忆缺失', input => {
      const item = variantItem(input, A1);
      item.prompt = rewritePrompt(item.prompt, packet => { packet.memories = []; });
    }],
    ['非目标人夹带记忆', input => {
      const item = variantItem(input, A2);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.memories.push({ text: GRANT1.text, channel: 'witnessed', belief: 'doubts', memory: 'remembers' });
      });
    }],
    ['现场感知变化', input => {
      const item = variantItem(input, A2);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.perceived.push({ holder: A2, channel: 'heard', fragment: '一声响', basis: '本场听见' });
      });
    }],
    ['旧说听变化', input => {
      const item = variantItem(input, A1);
      item.prompt = rewritePrompt(item.prompt, packet => {
        packet.priorScene.said.push({ text: '新加的旧话', times: 1 });
      });
    }],
  ];
  for (const [label, mutate] of cases) {
    const input = makePair();
    mutate(input);
    expectFailure(input, 'materials', label);
  }
});

/* ------------------------------------------------------------------ */
/* A-15 结果白名单、输入不可变与无缓存                                  */
/* ------------------------------------------------------------------ */

test('A-15 结果白名单不泄漏原文、提示、私念或编号；输入不被修改；冻结与重复调用稳定', () => {
  const input = makePair();
  const before = structuredClone(input);
  const result = auditTrialPair(input);
  assert.deepEqual(result, BASE_EXPECTED);
  assert.deepEqual(input, before, '核对不得修改输入');
  assert.deepEqual(Object.keys(result).sort(), ['changedIndex', 'comparable', 'control', 'ok', 'variant']);
  assert.deepEqual(Object.keys(result.control).sort(), ['bytes', 'rows', 'skill', 'units']);
  assert.deepEqual(Object.keys(result.variant).sort(), ['bytes', 'rows', 'skill', 'units']);
  const serialized = JSON.stringify(result);
  assert.deepEqual(JSON.parse(serialized), result, '结果必须是纯 JSON，不得有 undefined 等隐藏值');
  for (const marker of [
    SPEECH, ACTION, NOTE, GRANT1.text, A1, A2,
    CONTROL_SESSION, VARIANT_SESSION, TRIAL_TASK, VERSION_ID, PREVIEW_ID,
    'stage-trial-', 'trialbind-', SKILL_BODY, 'sha256:',
    'prompt', 'receipt', 'privateNote',
  ]) {
    assert.equal(serialized.includes(marker), false, `结果不得包含 ${marker}`);
  }

  const frozen = deepFreeze(makePair());
  assert.deepEqual(auditTrialPair(frozen), BASE_EXPECTED, '冻结输入不得改变核对结果');
  assert.deepEqual(auditTrialPair(frozen), BASE_EXPECTED, '重复调用不得依赖前一次状态');
});

/* ------------------------------------------------------------------ */
/* A-16 会话与轮次身份                                                 */
/* ------------------------------------------------------------------ */

test('A-16 turnId 只在会话内唯一：同轮次可跨会话；同文错轮或错会话归 text', () => {
  const sameTurn = makePair();
  assert.deepEqual(auditTrialPair(sameTurn), BASE_EXPECTED, '两臂都叫 T1 但会话不同，应通过');

  const crossedTurn = makePair();
  crossedTurn.variant.receipt.turnId = 'T2';
  expectFailure(crossedTurn, 'text', '同文串轮');

  const crossedSession = makePair();
  crossedSession.control.receipt.sessionId = 'SESSION-OTHER';
  expectFailure(crossedSession, 'text', '同文错会话');

  // 两臂各自换一个合法轮次也能通过，证明轮次只按本会话核对。
  const differentTurns = makePair();
  for (const [key, arm, turnId] of [
    ['control', differentTurns.control, 'T-C'],
    ['variant', differentTurns.variant, 'T-V'],
  ]) {
    differentTurns.plan[key].turnId = turnId;
    arm.receipt.turnId = turnId;
    for (const event of arm.events) {
      if (event.kind === 'compose') event.turnId = turnId;
    }
  }
  assert.deepEqual(auditTrialPair(differentTurns), BASE_EXPECTED);
});

test('A-17 双臂同样拿错地点，不能只看相互一致', () => {
  for (const actor of ACTORS) {
    const input = makePair();
    for (const arm of [input.control, input.variant]) {
      const item = arm.calls.items.find(entry => entry.actor === actor);
      item.prompt = rewritePrompt(item.prompt, packet => { packet.situation.location = 'L11'; });
    }
    expectFailure(input, 'materials');
  }
});

test('A-18 甲不可被乙看见：不能把甲写进乙的 present，但不妨碍甲看见乙', () => {
  const input = makePair();
  for (const arm of [input.control, input.variant]) arm.scene.participants[0].visibleTo = [];
  expectFailure(input, 'materials');
  for (const arm of [input.control, input.variant]) {
    const target = arm.calls.items.find(entry => entry.actor === A2);
    target.prompt = rewritePrompt(target.prompt, packet => { packet.situation.present = []; });
  }
  assert.deepEqual(auditTrialPair(input), BASE_EXPECTED);
});

test('A-19 在场未决项必须与本臂的派发回执逐项同序', () => {
  const input = makePair();
  for (const arm of [input.control, input.variant]) {
    arm.scene.unresolved = ['U1', 'U2'];
    arm.dispatch.unresolved = ['U1', 'U2'];
  }
  assert.deepEqual(auditTrialPair(input), BASE_EXPECTED);
  input.control.dispatch.unresolved.reverse();
  expectFailure(input, 'beat');
  input.variant.dispatch.unresolved.reverse();
  expectFailure(input, 'beat');
});

test('A-20 被标为沉默却有超时码，不应把这组当成完成对照', () => {
  const input = makePair();
  input.variant.dispatch.rows[1].code = 'actor_timeout';
  expectFailure(input, 'beat');
});
