/**
 * 并行 09 A1｜双开关试读案头与作者单选经历的宿主集成测试。
 *
 * 全部材料是临时合成项目、合成编号与短串；真实 plugin.apply、真实工具 execute/render、
 * 真实 WritingService/ActorStage、真实原生子会话适配器（确定性回执替身，不调用真实模型）
 * 与真实读盘。作者问答是脚本口；不接真实界面、真实作品或真实演员。
 */

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { actorPrompt } from '../dist/domain/actor-context.js';
import { parseProjectIndex } from '../dist/domain/project.js';
import { applyKnowledgeChanges, applyStoryChanges } from '../dist/index.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';
import { createFakeActorRuntime, packetOf } from './support/fake-actor-runtime.mjs';
import { createFixture } from './support/fixtures.mjs';
import {
  P01,
  P02,
  byCardTail,
  bindTrial,
  changedKeys,
  createEmptyRoot,
  createPreview,
  entriesA,
  installSpeech,
  snapshot,
} from './support/bound-beat-fixture.mjs';

const ROOM = '试读案头屋';
const SPEECH_TEXT = 'Q71落在井边';
const OLD_QUOTE = '旧事：P01看见Q71落在井边。';
const KNOW_CHAPTER = `旧事：P01看见Q71落在井边。\n`;
const DRAFT_KNOW = '试读稿：今天风很大。\n';
const P01_LINE = '我听见了。';
const SILENT = { outcome: 'silent', text: '' };

const H1_TEXT = '取牌\n交牌\n旧章线索\n';
const H2_TEXT = '承接\n';
const H3_TEXT = '前章：甲把杯子放在桌上。\n前章：乙说“别碰”。\n';
const DRAFT_TEXT = '本稿：甲把杯子放在桌上。\n本稿：乙说“别碰”。\n';

/* ------------------------------------------------------------------ */
/* 宿主：真实 apply + 真实工具 + 原生子会话适配器 + 确定性回执          */
/* ------------------------------------------------------------------ */

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function responsePlan(responses, actor, prompt) {
  const plan = responses[actor];
  if (typeof plan === 'function') return plan({ actor, prompt });
  if (Array.isArray(plan)) return plan.shift();
  return plan;
}

/**
 * 自建双开/单开/普通测试宿主；不改 tests/support。
 * 子会话服务返回编号回执（markActorObserved）并记录最终 prompt；不是真实模型请求。
 */
function createDeskHost(t, {
  root,
  responses = {},
  mode = 'dual',
  omitTools = [],
  actorStage,
  sessionId = 'p09-a-session',
} = {}) {
  const host = createFakeDshHost({ root });
  const actorCalls = [];
  const activationWaiters = [];
  let activationSeq = 0;
  let callSeq = 0;

  const notifyActivation = () => {
    for (let index = activationWaiters.length - 1; index >= 0; index -= 1) {
      const waiter = activationWaiters[index];
      if (actorCalls.length >= waiter.count) {
        activationWaiters.splice(index, 1);
        waiter.resolve();
      }
    }
  };
  const waitForActors = count => actorCalls.length >= count
    ? Promise.resolve()
    : new Promise(resolve => activationWaiters.push({ count, resolve }));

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
      const prompt = Array.isArray(spec.prompt) && typeof spec.prompt[0]?.text === 'string' ? spec.prompt[0].text : '';
      actorCalls.push({ actor, prompt, spec });
      // 确定性回执：只标记适配器已观测到结构化输出，不声称真实模型已调用。
      markActorObserved(spec.childId, ['structured_output']);
      notifyActivation();
      const raw = await responsePlan(responses, actor, prompt);
      let result;
      if (raw !== null && typeof raw === 'object' && raw.kind === 'deferred') {
        result = Promise.resolve(raw.wait).then(() => ({
          stopReason: 'completed', structured: raw.value,
        }));
      } else if (raw !== null && typeof raw === 'object' && raw.kind === 'failed') {
        result = Promise.resolve({ stopReason: 'error', structured: undefined });
      } else {
        result = Promise.resolve({ stopReason: 'completed', structured: raw ?? SILENT });
      }
      activationSeq += 1;
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `message-${String(activationSeq)}`,
        result,
        async dispose() {},
      };
    },
  });

  const config = {};
  if (mode === 'dual') Object.assign(config, { stageTrialOnly: true, trialDesk: true });
  else if (mode === 'stage') config.stageTrialOnly = true;
  else if (mode === 'normal') Object.assign(config, { characterStage: true, trialDesk: true });
  if (omitTools.length > 0) config.omitTools = omitTools;
  if (actorStage !== undefined) config.actorStage = actorStage;
  apply(host.ctx, config);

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
      callId: options.callId ?? `p09-call-${String(callSeq)}`,
      signal: options.signal ?? controller.signal,
    };
    return definition.execute(args, exec);
  };
  call.root = root;
  const render = (name, value) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.output.render({}, value).map(block => block.text ?? '').join('\n');
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      host.disposers.splice(0).reverse().forEach(dispose => { try { dispose(); } catch { /* 收尾 */ } });
    } catch { /* 收尾 */ }
    return host.dispose();
  };
  t.after(() => close());
  return {
    root,
    host,
    call,
    render,
    actorCalls,
    asks: host.asks,
    answerQueue: host.answerQueue,
    waitForActors,
    agent: agentFor(sessionId),
    close,
  };
}

/* ------------------------------------------------------------------ */
/* 临时项目与绑定辅助                                                  */
/* ------------------------------------------------------------------ */

async function readRawIndex(root) {
  return JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
}

async function writeRawIndex(root, raw) {
  await writeFile(join(root, '.writing', 'project.json'), `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
}

async function parsedIndexOf(fixture) {
  const parsed = parseProjectIndex(await readRawIndex(fixture.root));
  assert.equal(parsed.ok, true, `索引应合法：${JSON.stringify(parsed.ok ? [] : parsed.errors)}`);
  return parsed.index;
}

function chapterPathOf(root, chapter) {
  return join(root, ...chapter.file.split('/'));
}

async function mutateChapter(fixture, chapter, text) {
  await writeFile(chapterPathOf(fixture.root, chapter), text, 'utf8');
}

/** 定位某个短串在 LF 归一文本中的 0 起 UTF-16 偏移与 1 起行号。 */
function pointIn(text, quote) {
  const lf = text.replace(/\r\n?/gu, '\n');
  const offset = lf.indexOf(quote);
  assert.ok(offset >= 0, `夹具应包含引文：${quote}`);
  const line = lf.slice(0, offset).split('\n').length;
  return { offset, line };
}

async function seedKnowledge(fixture) {
  const raw = await readRawIndex(fixture.root);
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.ok ? [] : parsed.errors));
  const chapter = parsed.index.chapters.find(item => item.order === 1);
  assert.ok(chapter, '应有第一章');
  const applied = applyKnowledgeChanges(
    parsed.index.knowledgeRecords,
    [{
      holder: P01,
      content: SPEECH_TEXT,
      acquisition: 'witnessed',
      belief: 'doubts',
      memory: 'remembers',
      perceivedText: SPEECH_TEXT,
      basisQuote: OLD_QUOTE,
    }],
    { chapterId: chapter.id, revisionId: chapter.revisionId, quote: OLD_QUOTE },
    'main',
    () => 'K1',
  );
  assert.equal(applied.ok, true, JSON.stringify(applied));
  raw.knowledgeRecords = applied.records;
  await writeRawIndex(fixture.root, raw);
  return chapter;
}

async function seedDeskData(fixture) {
  const raw = await readRawIndex(fixture.root);
  const parsed = parseProjectIndex(raw);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.ok ? [] : parsed.errors));
  const index = parsed.index;
  const h1 = index.chapters.find(item => item.order === 1);
  const h2 = index.chapters.find(item => item.order === 2);
  const h3 = index.chapters.find(item => item.order === 3);
  assert.ok(h1 && h2 && h3, '案头夹具应有三章');
  let sequence = 0;
  const nextId = kind => `desk-${kind === 'holding' ? 'h' : 'w'}-${String(++sequence)}`;
  let records = [];
  const applyFormal = proposals => {
    const applied = applyStoryChanges(
      records,
      proposals,
      { chapterId: h1.id, revisionId: h1.revisionId, quote: proposals[0].basisQuote },
      'main',
      nextId,
    );
    assert.equal(applied.ok, true, JSON.stringify(applied));
    records = applied.records;
  };
  applyFormal([{
    kind: 'promise', promiseKind: 'promise', promisor: 'P1', promisee: 'P2',
    content: '把木牌交给P2', basisQuote: '取牌',
  }]);
  const firstPromise = records[0];
  assert.ok(firstPromise && firstPromise.kind === 'promise');
  applyFormal([{
    kind: 'holding', subject: '木牌', subjectKind: 'item', holder: 'P1',
    state: '木牌在P1手里', basisQuote: '取牌',
  }]);
  const holdingRecord = records.find(record => record.kind === 'holding');
  assert.ok(holdingRecord && typeof holdingRecord.holdingId === 'string');
  applyFormal([{
    kind: 'holding', subject: '木牌', holder: 'P2', state: '木牌在P2手里', basisQuote: '交牌',
  }]);
  applyFormal([{
    kind: 'promise', recordId: firstPromise.recordId, status: 'fulfilled', basisQuote: '交牌',
  }]);
  raw.storyRecords = records;
  await writeRawIndex(fixture.root, raw);

  const ledger = {
    version: 1,
    projectId: index.projectId,
    lines: [
      {
        id: 'desk-line-a', title: '台前暗线',
        checkpoints: [
          {
            branchId: 'main', chapterOrder: 1,
            basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: '旧章线索' },
            progress: '旧章已标', pending: [],
          },
          {
            branchId: 'main', chapterOrder: 2,
            basis: { chapterId: h2.id, revisionId: h2.revisionId, quote: '承接' },
            progress: '中段承接', pending: null,
          },
        ],
      },
      {
        id: 'desk-line-b', title: '台后暗线',
        checkpoints: [
          {
            branchId: 'main', chapterOrder: 1,
            basis: { chapterId: h1.id, revisionId: h1.revisionId, quote: '旧章线索' },
            progress: '旧章已标', pending: ['旧待办'],
          },
          {
            branchId: 'main', chapterOrder: 2,
            basis: { chapterId: h2.id, revisionId: h2.revisionId, quote: '不存在的末句' },
            progress: '末段待核', pending: ['末段待办'],
          },
        ],
      },
    ],
  };
  await writeFile(join(fixture.root, '.writing', 'plotline-ledger.json'), `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
  return {
    holdingId: holdingRecord.holdingId,
    promiseRecordId: firstPromise.recordId,
  };
}

async function setupWitness(t, { knowledge = true } = {}) {
  const fixture = await createFixture({
    title: '并行09-A作者选择',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: { '第001章-旧事.md': KNOW_CHAPTER },
    }],
  });
  t.after(() => fixture.cleanup());
  const responses = {};
  const host = createDeskHost(t, { root: fixture.root, responses });
  let chapter;
  if (knowledge) {
    chapter = await seedKnowledge(fixture);
  } else {
    chapter = (await parsedIndexOf(fixture)).chapters.find(item => item.order === 1);
  }
  assert.ok(chapter, '应有旧事章');
  const version = await createPreview(host.call, DRAFT_KNOW, { previews: 1 });
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(host.call, host, { callId: 'p09-a-witness-bind' });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  return { fixture, host, responses, version, binding, chapter, call: host.call, render: host.render };
}

async function setupDesk(t, { speech = true } = {}) {
  const fixture = await createFixture({
    title: '并行09-A案头',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: {
        '第001章-旧事.md': H1_TEXT,
        '第002章-承接.md': H2_TEXT,
        '第003章-前章.md': H3_TEXT,
      },
    }],
  });
  t.after(() => fixture.cleanup());
  const host = createDeskHost(t, { root: fixture.root });
  const seeded = await seedDeskData(fixture);
  const version = await createPreview(host.call, DRAFT_TEXT, { previews: 1 });
  if (speech) await installSpeech(version.workPath, entriesA(), { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(host.call, host, { callId: 'p09-a-desk-bind' });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  return {
    fixture, host, version, binding,
    call: host.call, render: host.render,
    ...seeded,
  };
}

function witnessScene() {
  return {
    location: ROOM,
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

function witnessQuestion(request) {
  const question = request.questions[0];
  assert.equal(question.id, 'trial-witness');
  assert.equal(question.multiSelect, false);
  assert.ok(Array.isArray(question.options));
  const cancel = question.options.find(option => option.label === '取消本次开场');
  assert.ok(cancel, '末项应为精确“取消本次开场”');
  return { question, options: question.options, cancel };
}

function answerWitnessByText(host, text) {
  host.answerQueue.push(request => {
    const { options, cancel } = witnessQuestion(request);
    const option = options.find(item => item.label !== cancel.label && (item.description ?? '').includes(text));
    assert.ok(option, `没有包含 ${text} 的选项`);
    return { selected: [option.label] };
  });
}

function answerWitnessCancel(host) {
  host.answerQueue.push(request => {
    const { cancel } = witnessQuestion(request);
    return { selected: [cancel.label] };
  });
}

function answerWitnessWrong(host) {
  host.answerQueue.push(request => {
    witnessQuestion(request);
    return { selected: ['不存在的选项'] };
  });
}

function byActor(calls, actor) {
  const found = calls.filter(call => call.actor === actor);
  assert.equal(found.length, 1, `${actor} 应恰有一次调用`);
  return found[0];
}

/* ------------------------------------------------------------------ */
/* A-01 双开关与工具清单                                               */
/* ------------------------------------------------------------------ */

test('A-01 双开才新增 writing_trial_desk 与 askMemoryFor；单开、普通与缺省保持旧工具面', async t => {
  const rootDual = await createEmptyRoot(t, 'p09-a-dual-');
  const dual = createDeskHost(t, { root: rootDual, mode: 'dual' });
  assert.ok(dual.host.registered.has('writing_trial_desk'), '双开应注册案头');
  assert.ok(dual.host.registered.has('writing_actor_stage'), '双开应注册演员');
  const desk = dual.host.registered.get('writing_trial_desk');
  assert.equal(desk.name, 'writing_trial_desk');
  assert.equal(desk.parameters.additionalProperties, false);
  assert.deepEqual(desk.parameters.required, ['trialTaskId', 'action']);
  assert.equal(Object.hasOwn(desk.parameters.properties, 'trialDesk'), false, '案头参数不能带 trialDesk');
  assert.equal(Object.hasOwn(desk.parameters.properties, 'versionId'), false, '案头参数不能带版本号');
  const actorDual = dual.host.registered.get('writing_actor_stage');
  assert.ok(actorDual.parameters.properties.askMemoryFor, '双开演员 schema 应有 askMemoryFor');
  assert.match(actorDual.description, /askMemoryFor/);
  const present = desk.presentCall({ action: 'world', trialTaskId: 'x'.repeat(40) });
  assert.equal(Object.hasOwn(present, 'rawInput'), false, 'presentCall 不回贴 rawInput');
  assert.equal(present.card, 'generic');
  assert.ok(present.title.length > 0);

  for (const [mode, label] of [['stage', '单开'], ['normal', '普通']]) {
    const root = await createEmptyRoot(t, `p09-a-${mode}-`);
    const host = createDeskHost(t, { root, mode });
    assert.equal(host.host.registered.has('writing_trial_desk'), false, `${label}不应注册案头`);
    assert.ok(host.host.registered.has('writing_actor_stage'), `${label}仍应注册原演员工具`);
    assert.equal(Object.hasOwn(host.host.registered.get('writing_actor_stage').parameters.properties, 'askMemoryFor'), false,
      `${label}演员 schema 不应有 askMemoryFor`);
    assert.doesNotMatch(host.host.registered.get('writing_actor_stage').description, /askMemoryFor/);
  }
});

test('A-02 关闭时执行层明确拒绝 askMemoryFor；omitTools 只移除被点名工具', async t => {
  const rootStage = await createEmptyRoot(t, 'p09-a-closed-stage-');
  const stage = createDeskHost(t, { root: rootStage, mode: 'stage' });
  const validScene = witnessScene();
  const validTrialId = `trialbind-${'a'.repeat(24)}`;
  await assert.rejects(
    () => stage.call('writing_actor_stage', {
      action: 'open', trialTaskId: validTrialId, askMemoryFor: P01, scene: validScene,
    }),
    /askMemoryFor/,
    '单开时执行层必须拒绝 askMemoryFor',
  );
  await assert.rejects(
    () => stage.call('writing_actor_stage', {
      action: 'open', trialTaskId: validTrialId, askMemoryFor: '', scene: validScene,
    }),
    /askMemoryFor/,
    '关闭时空串也不得被当成参数兼容',
  );

  const rootNormal = await createEmptyRoot(t, 'p09-a-closed-normal-');
  const normal = createDeskHost(t, { root: rootNormal, mode: 'normal' });
  await assert.rejects(
    () => normal.call('writing_actor_stage', {
      action: 'open', trialTaskId: validTrialId, askMemoryFor: P01, scene: validScene,
    }),
    /askMemoryFor/,
    '普通模式即使误配 trialDesk 也不得开放 askMemoryFor',
  );

  const rootOmit = await createEmptyRoot(t, 'p09-a-omit-');
  const omitted = createDeskHost(t, {
    root: rootOmit, mode: 'dual', omitTools: ['writing_trial_desk'],
  });
  assert.equal(omitted.host.registered.has('writing_trial_desk'), false, 'omitTools 应移除案头');
  assert.ok(omitted.host.registered.get('writing_actor_stage').parameters.properties.askMemoryFor,
    '只 omit 案头时演员的 askMemoryFor 仍应保留');
});

/* ------------------------------------------------------------------ */
/* A-03 案头参数白名单与零读                                           */
/* ------------------------------------------------------------------ */

test('A-03 案头非法参数固定 invalid 且零读取；全形参空槽与坏值渲染不泄露', async t => {
  const root = await createEmptyRoot(t, 'p09-a-invalid-');
  const host = createDeskHost(t, { root, mode: 'dual' });
  const fs = host.host.services.get('fs');
  const originalResolve = fs.resolve.bind(fs);
  let reads = 0;
  fs.resolve = async (...args) => {
    reads += 1;
    return originalResolve(...args);
  };
  const validTrialId = `trialbind-${'b'.repeat(24)}`;
  const invalidCases = [
    ['非对象', []],
    ['未知字段', { action: 'world', trialTaskId: validTrialId, holdingId: 'H', promiseRecordId: 'P', extra: '' }],
    ['禁止 trialDesk 参数', { action: 'world', trialTaskId: validTrialId, holdingId: 'H', promiseRecordId: 'P', trialDesk: true }],
    ['坏任务号', { action: 'world', trialTaskId: 'trialbind-short', holdingId: 'H', promiseRecordId: 'P' }],
    ['缺 holdingId', { action: 'world', trialTaskId: validTrialId, promiseRecordId: 'P' }],
    ['空 holdingId', { action: 'world', trialTaskId: validTrialId, holdingId: '', promiseRecordId: 'P' }],
    ['空白编号', { action: 'world', trialTaskId: validTrialId, holdingId: ' H', promiseRecordId: 'P' }],
    ['world 带非空 support', { action: 'world', trialTaskId: validTrialId, holdingId: 'H', promiseRecordId: 'P', support: 'x' }],
    ['world 带非零 fromOrder', { action: 'world', trialTaskId: validTrialId, holdingId: 'H', promiseRecordId: 'P', fromOrder: 1 }],
    ['review 空 support', { action: 'review', trialTaskId: validTrialId, support: ' ' }],
    ['review 带 CR', { action: 'review', trialTaskId: validTrialId, support: '甲\r\n乙' }],
    ['review 带非空 holdingId', { action: 'review', trialTaskId: validTrialId, support: '甲', holdingId: 'H' }],
    ['review 非零 fromOrder', { action: 'review', trialTaskId: validTrialId, support: '甲', fromOrder: 2 }],
    ['lines 非正 fromOrder', { action: 'lines', trialTaskId: validTrialId, fromOrder: 0 }],
    ['lines 小数 fromOrder', { action: 'lines', trialTaskId: validTrialId, fromOrder: 1.5 }],
    ['lines 带非空 counter', { action: 'lines', trialTaskId: validTrialId, fromOrder: 1, counter: '甲' }],
    ['projectDir 越界', { action: 'world', trialTaskId: validTrialId, projectDir: '../x', holdingId: 'H', promiseRecordId: 'P' }],
    ['未知 action', { action: 'unknown', trialTaskId: validTrialId }],
  ];
  try {
    for (const [label, args] of invalidCases) {
      const result = await host.call('writing_trial_desk', args);
      assert.deepEqual(result, { ok: false, code: 'invalid' }, `${label} 应固定 invalid`);
    }
    assert.equal(reads, 0, '非法参数不得触发任何文件解析/读取');
  } finally {
    fs.resolve = originalResolve;
  }

  // 坏值只显示固定短句，不回贴原词、未知字段或错误码。
  const render = host.render('writing_trial_desk', {
    ok: true, action: 'world', holding: { state: 'SECRET_STATE', extra: 'SECRET_EXTRA' },
    promise: { state: 'located', status: 'SECRET_STATUS', at: { order: 1, line: 1 } },
    comparison: 'SECRET_COMPARISON', secret: 'SECRET_FIELD',
  });
  for (const marker of ['SECRET_STATE', 'SECRET_EXTRA', 'SECRET_STATUS', 'SECRET_COMPARISON', 'SECRET_FIELD']) {
    assert.equal(render.includes(marker), false, `render 不得回显 ${marker}`);
  }
  const failureRender = host.render('writing_trial_desk', { ok: false, code: 'SECRET_CODE', message: 'SECRET_MESSAGE' });
  assert.equal(failureRender.includes('SECRET_CODE'), false);
  assert.equal(failureRender.includes('SECRET_MESSAGE'), false);
  assert.ok(failureRender.length > 0);
});

/* ------------------------------------------------------------------ */
/* A-04 案头三动作与真实渲染                                           */
/* ------------------------------------------------------------------ */

test('A-04 双开案头 world：真实绑定/索引/记录，只给位置与比较，不宣判完成', async t => {
  const s = await setupDesk(t);
  const before = await snapshot(s.fixture.root);
  const result = await s.call('writing_trial_desk', {
    action: 'world',
    trialTaskId: s.binding.trialTaskId,
    projectDir: '',
    holdingId: s.holdingId,
    promiseRecordId: s.promiseRecordId,
    support: '',
    counter: '',
    fromOrder: 0,
  });
  assert.deepEqual(result, {
    ok: true,
    action: 'world',
    holding: { state: 'located', at: { order: 1, line: 2 } },
    promise: { state: 'located', status: 'fulfilled', at: { order: 1, line: 2 } },
    comparison: 'same_passage',
  });
  const rendered = s.render('writing_trial_desk', result);
  assert.match(rendered, /物件/);
  assert.match(rendered, /承诺/);
  assert.match(rendered, /第 1 章第 2 行/);
  assert.match(rendered, /同一处原文/);
  assert.match(rendered, /不等于交接或履约已完成/);
  for (const marker of ['木牌', '取牌', '交牌', 'P1', 'P2', '把木牌交给P2']) {
    assert.equal(rendered.includes(marker), false, `world 渲染不得回显 ${marker}`);
    assert.equal(JSON.stringify(result).includes(marker), false, `world 结果不得回显 ${marker}`);
  }
  assert.deepEqual(changedKeys(before, await snapshot(s.fixture.root)), [], 'world 案头不得写文件');
});

test('A-05 双开案头 review：前章/本稿、支持/反向分列，只给定位行号', async t => {
  const s = await setupDesk(t);
  const base = {
    action: 'review',
    trialTaskId: s.binding.trialTaskId,
    projectDir: '',
    holdingId: '',
    promiseRecordId: '',
    fromOrder: 0,
  };
  const result = await s.call('writing_trial_desk', { ...base, support: '杯子', counter: '别碰' });
  assert.deepEqual(result, {
    ok: true,
    action: 'review',
    rows: [
      {
        side: 'support',
        previous: { match: 'unique', points: [pointIn(H3_TEXT, '杯子')], more: false },
        draft: { match: 'unique', points: [pointIn(DRAFT_TEXT, '杯子')], more: false },
      },
      {
        side: 'counter',
        previous: { match: 'unique', points: [pointIn(H3_TEXT, '别碰')], more: false },
        draft: { match: 'unique', points: [pointIn(DRAFT_TEXT, '别碰')], more: false },
      },
    ],
  });
  const rendered = s.render('writing_trial_desk', result);
  assert.match(rendered, /支持线索/);
  assert.match(rendered, /反向线索/);
  assert.match(rendered, /前章：唯一命中：第 1 行/);
  assert.match(rendered, /本稿：唯一命中：第 1 行/);
  assert.match(rendered, /前章：唯一命中：第 2 行/);
  assert.match(rendered, /本稿：唯一命中：第 2 行/);
  assert.match(rendered, /不代表没有反例或支持/);
  for (const marker of ['杯子', '别碰', '甲', '乙', '本稿：甲']) {
    assert.equal(rendered.includes(marker), false, `review 渲染不得回显 ${marker}`);
    assert.equal(JSON.stringify(result).includes(marker), false, `review 结果不得回显 ${marker}`);
  }

  // counter:'' 等于未给，且全形参空槽接受。
  const supportOnly = await s.call('writing_trial_desk', {
    ...base, support: '杯子', counter: '',
  });
  assert.equal(supportOnly.ok, true);
  assert.equal(supportOnly.rows.length, 1);
  assert.equal(supportOnly.rows[0].side, 'support');
  assert.deepEqual(supportOnly.rows[0].previous, result.rows[0].previous);
  assert.deepEqual(supportOnly.rows[0].draft, result.rows[0].draft);
});

test('A-06 双开案头 lines：末项待核不回退借用，按本次序号和章位列步骤', async t => {
  const s = await setupDesk(t);
  const before = await snapshot(s.fixture.root);
  const result = await s.call('writing_trial_desk', {
    action: 'lines',
    trialTaskId: s.binding.trialTaskId,
    projectDir: '',
    fromOrder: 1,
    holdingId: '',
    promiseRecordId: '',
    support: '',
    counter: '',
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.action, 'lines');
  assert.equal(result.lines.length, 2);
  assert.deepEqual(result.lines[0], {
    latestOrder: 2,
    pending: 'unknown',
    needsCheck: false,
    checks: [{ order: 2, check: 'unique', line: 1 }],
  });
  assert.deepEqual(result.lines[1], {
    latestOrder: 2,
    pending: 'unverified',
    needsCheck: true,
    checks: [{ order: 2, check: 'missing', line: null }],
  });
  const rendered = s.render('writing_trial_desk', result);
  assert.match(rendered, /本次第 1 条/);
  assert.match(rendered, /本次第 2 条/);
  assert.match(rendered, /末项章序：第 2 章/);
  assert.match(rendered, /末项待办：未标/);
  assert.match(rendered, /末项待办：依据待核（未唯一命中）/);
  assert.match(rendered, /需复核：是/);
  assert.match(rendered, /需复核：否/);
  assert.match(rendered, /唯一命中，第 1 行/);
  assert.match(rendered, /未命中（待核）/);
  for (const marker of ['台前暗线', '台后暗线', '旧待办', '末段待办', '旧章线索', '承接', '不存在的末句', 'desk-line-a', 'desk-line-b']) {
    assert.equal(rendered.includes(marker), false, `lines 渲染不得回显 ${marker}`);
    assert.equal(JSON.stringify(result).includes(marker), false, `lines 结果不得回显 ${marker}`);
  }
  assert.deepEqual(changedKeys(before, await snapshot(s.fixture.root)), [], 'lines 案头不得写文件');
});

test('A-07 纯动作无说听仍可回读，但绑定开场被既有说听门槛挡住且不询问', async t => {
  const s = await setupDesk(t, { speech: false });
  for (const [action, args] of [
    ['world', { action: 'world', holdingId: s.holdingId, promiseRecordId: s.promiseRecordId }],
    ['review', { action: 'review', support: '杯子', counter: '别碰' }],
    ['lines', { action: 'lines', fromOrder: 1 }],
  ]) {
    const result = await s.call('writing_trial_desk', {
      ...args, trialTaskId: s.binding.trialTaskId, projectDir: '',
      ...(action === 'world' ? { support: '', counter: '', fromOrder: 0 } : {}),
      ...(action === 'review' ? { holdingId: '', promiseRecordId: '', fromOrder: 0 } : {}),
      ...(action === 'lines' ? { holdingId: '', promiseRecordId: '', support: '', counter: '' } : {}),
    });
    assert.equal(result.ok, true, `${action} 无说听也应可回读：${JSON.stringify(result)}`);
  }
  const beforeAsks = s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length;
  const plain = await openWitness(s.call, s.binding, undefined);
  assert.equal(plain.ok, false, '无说听绑定不能开场');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, beforeAsks);
  const asked = await openWitness(s.call, s.binding, P01);
  assert.equal(asked.ok, false, '带作者选择也不能绕过无说听门槛');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, beforeAsks,
    '无说听时不得先问作者');
  assert.equal(s.host.actorCalls.length, 0, '无说听时不得请求演员');
});

test('A-08 同文异卡：绑定选中旧卡后新增更新卡，案头仍只读绑定选中版', async t => {
  const fixture = await createFixture({
    title: '并行09-A同文异卡',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: {
        '第001章-旧事.md': H1_TEXT,
        '第002章-承接.md': H2_TEXT,
        '第003章-前章.md': H3_TEXT,
      },
    }],
  });
  t.after(() => fixture.cleanup());
  const host = createDeskHost(t, { root: fixture.root });
  await seedDeskData(fixture);
  const version = await createPreview(host.call, DRAFT_TEXT, { previews: 2 });
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(host.call, host, {
    callId: 'p09-a-cards-bind', select: byCardTail(version.previewIds[0]),
  });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  assert.equal(binding.source.previewId, version.previewIds[0], '绑定应选中旧卡');
  // 绑定后新增一张同文更新卡；案头不得改用最新预览。
  const newer = await host.call('writing_preview', {
    continuationId: version.continuationId, draftId: version.draftId,
  });
  assert.equal(newer.ok, true, JSON.stringify(newer));
  const work = JSON.parse(await readFile(version.workPath, 'utf8'));
  assert.equal(work.previews.at(-1).previewId, newer.previewId);
  const result = await host.call('writing_trial_desk', {
    action: 'review', trialTaskId: binding.trialTaskId, projectDir: '',
    support: '杯子', counter: '别碰',
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].previous.points[0].line, 1);
  assert.equal(result.rows[1].draft.points[0].line, 2);
});

/* ------------------------------------------------------------------ */
/* A-09 作者单选：原生子会话适配器与最终请求                            */
/* ------------------------------------------------------------------ */

test('A-09 双开 askMemoryFor：作者选中一条只进本人最终请求；原生适配器确定性回执截请求', async t => {
  const s = await setupWitness(t);
  s.responses[P01] = { outcome: 'speak', text: P01_LINE };
  s.responses[P02] = SILENT;
  const before = await snapshot(s.fixture.root);
  const asksBefore = s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length;
  answerWitnessByText(s.host, SPEECH_TEXT);
  const opened = await openWitness(s.call, s.binding, P01);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.scene.kind, 'stage-trial-bind');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, asksBefore + 1,
    '作者选择应恰问一次');
  assert.equal(s.host.actorCalls.length, 0, '开场本身不请求演员');
  const openText = JSON.stringify(opened);
  assert.equal(openText.includes(SPEECH_TEXT), false, 'open 回包不得回传所选经历原文');
  assert.equal(openText.includes('K1'), false, 'open 回包不得回传知识编号');
  const openRender = s.render('writing_actor_stage', opened);
  assert.equal(openRender.includes(SPEECH_TEXT), false, 'open 渲染不得回传所选经历原文');
  assert.equal(openRender.includes('K1'), false, 'open 渲染不得回传知识编号');

  const dispatched = await dispatchScene(s.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
  assert.equal(s.host.actorCalls.length, 2, '两位在场者各一次确定性回执');
  const p01Call = byActor(s.host.actorCalls, P01);
  const p02Call = byActor(s.host.actorCalls, P02);
  const p01Packet = packetOf(p01Call);
  const p02Packet = packetOf(p02Call);
  assert.equal(p01Call.prompt, actorPrompt(p01Packet), '最终请求必须逐字等于 actorPrompt(材料包)');
  assert.equal(p02Call.prompt, actorPrompt(p02Packet));
  assert.deepEqual(p01Packet.memories, [{
    text: SPEECH_TEXT, channel: 'witnessed', belief: 'doubts', memory: 'remembers',
  }]);
  assert.deepEqual(p02Packet.memories, [], '未选人物不得得到该条经历');
  assert.equal(p02Call.prompt.includes(SPEECH_TEXT), false, '不得向旁人投递所选经历');
  assert.equal(p02Call.prompt.includes('K1'), false, '不得向旁人投递知识编号');
  // 原生适配器真实回执核对；这里是确定性替身，不是真实模型调用。
  const rows = dispatched.rows ?? [];
  assert.equal(rows.find(row => row.actor === P01)?.status, 'candidate');
  assert.equal(rows.find(row => row.actor === P02)?.status, 'silent');
  assert.deepEqual(changedKeys(before, await snapshot(s.fixture.root)), [], '作者选择/开场/派发不得写文件');
});

test('A-10 未选与空串逐字对照：不填或 askMemoryFor:"" 与原行为一致，reader 只多一次选择', async t => {
  const s = await setupWitness(t);
  s.responses[P01] = { outcome: 'speak', text: P01_LINE };
  s.responses[P02] = SILENT;
  answerWitnessByText(s.host, SPEECH_TEXT);
  const selectedOpen = await openWitness(s.call, s.binding, P01);
  assert.equal(selectedOpen.ok, true, JSON.stringify(selectedOpen));
  const selectedDispatch = await dispatchScene(s.call, selectedOpen.scene.sceneId);
  assert.equal(selectedDispatch.ok, true);
  const selectedCalls = s.host.actorCalls.slice(0, 2);
  const selectedP01 = byActor(selectedCalls, P01);
  const selectedP02 = byActor(selectedCalls, P02);

  const plainOpen = await openWitness(s.call, s.binding, undefined);
  assert.equal(plainOpen.ok, true, JSON.stringify(plainOpen));
  const plainDispatch = await dispatchScene(s.call, plainOpen.scene.sceneId);
  assert.equal(plainDispatch.ok, true);
  const plainCalls = s.host.actorCalls.slice(2, 4);
  const plainP01 = byActor(plainCalls, P01);
  const plainP02 = byActor(plainCalls, P02);

  const emptyOpen = await openWitness(s.call, s.binding, '');
  assert.equal(emptyOpen.ok, true, JSON.stringify(emptyOpen));
  const emptyDispatch = await dispatchScene(s.call, emptyOpen.scene.sceneId);
  assert.equal(emptyDispatch.ok, true);
  const emptyCalls = s.host.actorCalls.slice(4, 6);
  const emptyP01 = byActor(emptyCalls, P01);
  const emptyP02 = byActor(emptyCalls, P02);

  assert.equal(emptyP01.prompt, plainP01.prompt, 'askMemoryFor:"" 必须与不填逐字相同');
  assert.equal(emptyP02.prompt, plainP02.prompt);
  assert.equal(selectedP02.prompt, plainP02.prompt, '未选人物最终请求必须逐字不变');
  assert.notEqual(selectedP01.prompt, plainP01.prompt, '选中人物只应多出所选用经历');
  const selectedPacket = packetOf(selectedP01);
  const plainPacket = packetOf(plainP01);
  assert.deepEqual(selectedPacket.memories, [{
    text: SPEECH_TEXT, channel: 'witnessed', belief: 'doubts', memory: 'remembers',
  }]);
  assert.deepEqual(plainPacket.memories, []);
  const { memories: _selectedMemories, ...selectedRest } = selectedPacket;
  const { memories: _plainMemories, ...plainRest } = plainPacket;
  assert.deepEqual(selectedRest, plainRest, '未选之外的材料字段必须相同');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 1,
    '空串与不填不得询问作者');
});

/* ------------------------------------------------------------------ */
/* A-11 选择失败矩阵                                                   */
/* ------------------------------------------------------------------ */

test('A-11 取消与答错：不建场、不请求演员、不自动重问；作者取消封住本次开场', async t => {
  const s = await setupWitness(t);
  answerWitnessCancel(s.host);
  const cancel = await openWitness(s.call, s.binding, P01);
  assert.deepEqual(Object.keys(cancel).sort(), ['action', 'code', 'message', 'ok']);
  assert.equal(cancel.action, 'open');
  assert.equal(cancel.ok, false);
  assert.equal(cancel.code, 'trial_witness_declined');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 1,
    '取消后不得自动重问');
  assert.equal(s.host.actorCalls.length, 0);

  answerWitnessWrong(s.host);
  const wrong = await openWitness(s.call, s.binding, P01);
  assert.equal(wrong.ok, false);
  assert.equal(wrong.code, 'trial_witness_declined');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 2);
  assert.equal(s.host.actorCalls.length, 0);
});

test('A-12 候选为空：不问作者、不建场、不请求演员；none 固定码', async t => {
  const s = await setupWitness(t, { knowledge: false });
  const askedBefore = s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length;
  const result = await openWitness(s.call, s.binding, P01);
  assert.equal(result.ok, false);
  assert.equal(result.action, 'open');
  assert.equal(result.code, 'trial_witness_none');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, askedBefore,
    '没有可选项时不得询问');
  assert.equal(s.host.actorCalls.length, 0);
});

test('A-13 并发同会话问答：第二个明确 busy 且不重复问；问答释放后可再选', async t => {
  const s = await setupWitness(t);
  const asked = createDeferred();
  const release = createDeferred();
  let chosenLabel;
  s.host.answerQueue.push(async request => {
    const { options, cancel } = witnessQuestion(request);
    const option = options.find(item => item.label !== cancel.label && (item.description ?? '').includes(SPEECH_TEXT));
    assert.ok(option);
    chosenLabel = option.label;
    asked.resolve();
    return release.promise;
  });
  const firstPromise = openWitness(s.call, s.binding, P01);
  await asked.promise;
  const second = await openWitness(s.call, s.binding, P01);
  assert.equal(second.ok, false);
  assert.equal(second.action, 'open');
  assert.equal(second.code, 'trial_witness_busy');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 1,
    '并发的第二个请求不得再问作者');
  assert.equal(s.host.actorCalls.length, 0);
  release.resolve({ selected: [chosenLabel] });
  const first = await firstPromise;
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 1);
  assert.equal(s.host.actorCalls.length, 0);
});

test('A-14 调用中止：作者问答在途中止按 declined 停，不建场、不请求演员', async t => {
  const s = await setupWitness(t);
  const controller = new AbortController();
  s.host.answerQueue.push(request => {
    const { options, cancel } = witnessQuestion(request);
    const option = options.find(item => item.label !== cancel.label && (item.description ?? '').includes(SPEECH_TEXT));
    assert.ok(option);
    controller.abort();
    return { selected: [option.label] };
  });
  const result = await openWitness(s.call, s.binding, P01, { signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(result.action, 'open');
  assert.equal(result.code, 'trial_witness_declined');
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 1);
  assert.equal(s.host.actorCalls.length, 0);
});

test('A-15 回答时漂移：所选依据/章节在问答期间改动，整份 stale 且不建场', async t => {
  const s = await setupWitness(t);
  s.host.answerQueue.push(async request => {
    const { options, cancel } = witnessQuestion(request);
    const option = options.find(item => item.label !== cancel.label && (item.description ?? '').includes(SPEECH_TEXT));
    assert.ok(option);
    await mutateChapter(s.fixture, s.chapter, '被改写的旧事，已无原句。\n');
    return { selected: [option.label] };
  });
  const result = await openWitness(s.call, s.binding, P01);
  assert.equal(result.ok, false);
  assert.equal(result.action, 'open');
  assert.equal(result.code, 'trial_witness_stale');
  assert.equal(s.host.actorCalls.length, 0, '回答时漂移不得请求演员');
});

test('A-16 发前漂移：开场后依据改动，dispatch 零请求且整场失效', async t => {
  const s = await setupWitness(t);
  answerWitnessByText(s.host, SPEECH_TEXT);
  const opened = await openWitness(s.call, s.binding, P01);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(s.host.actorCalls.length, 0);
  await mutateChapter(s.fixture, s.chapter, '发前被改写的旧事。\n');
  const dispatched = await dispatchScene(s.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, false);
  assert.equal(dispatched.code, 'trial_witness_stale');
  assert.equal(dispatched.requestsSent, false, '发前复核失败应标明零请求');
  assert.equal(s.host.actorCalls.length, 0, '发前失效不得发出任何演员请求');
});

test('A-17 发后漂移：回包期间依据改动，候选丢弃且不重发', async t => {
  const s = await setupWitness(t);
  const gate = createDeferred();
  s.responses[P01] = { kind: 'deferred', wait: gate.promise, value: { outcome: 'speak', text: P01_LINE } };
  s.responses[P02] = { kind: 'deferred', wait: gate.promise, value: SILENT };
  answerWitnessByText(s.host, SPEECH_TEXT);
  const opened = await openWitness(s.call, s.binding, P01);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatchPromise = dispatchScene(s.call, opened.scene.sceneId);
  await s.host.waitForActors(2);
  await mutateChapter(s.fixture, s.chapter, '回包期间被改写的旧事。\n');
  gate.resolve();
  const dispatched = await dispatchPromise;
  assert.equal(dispatched.ok, false);
  assert.equal(dispatched.code, 'trial_witness_stale');
  assert.equal(dispatched.requestsSent, true, '已经发出请求的回包失效必须如实标明');
  assert.equal(s.host.actorCalls.length, 2, '不得重发，也不得再次请求');
  assert.equal(Object.hasOwn(dispatched, 'rows'), false, '失效回包不得交候选');
});

/* ------------------------------------------------------------------ */
/* A-18 注入不能覆盖、旧信号不复用、旧模式与纯动作边界                  */
/* ------------------------------------------------------------------ */

test('A-18 注入材料不能覆盖作者选择场：准备件独占材料与复核', async t => {
  const fixture = await createFixture({
    title: '并行09-A注入',
    branches: [{
      id: 'main', title: '主线', dir: '正文',
      chapters: { '第001章-旧事.md': KNOW_CHAPTER },
    }],
  });
  t.after(() => fixture.cleanup());
  const host = createDeskHost(t, {
    root: fixture.root, mode: 'dual', omitTools: ['writing_actor_stage'],
  });
  await seedKnowledge(fixture);
  const version = await createPreview(host.call, DRAFT_KNOW, { previews: 1 });
  await installSpeech(version.workPath, entriesA(), { recordPreviewId: version.previewIds[0] });
  const binding = await bindTrial(host.call, host, { callId: 'p09-a-inject-bind' });
  assert.equal(binding.ok, true, JSON.stringify(binding));

  let injectedLoads = 0;
  const runtime = createFakeActorRuntime({
    responses: {
      [P01]: { outcome: 'speak', text: P01_LINE },
      [P02]: SILENT,
    },
  });
  const actor = createActorTool({
    ctx: host.host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    stageTrialOnly: true,
    trialDesk: true,
    maxConcurrent: 2,
    timeoutMs: 2000,
    maxBeats: 1,
    materials: {
      async load() {
        injectedLoads += 1;
        return {
          ok: true,
          knowledge: [{ text: '注入污染', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' }],
          relationships: [],
        };
      },
    },
    createRuntime: () => runtime,
  });
  t.after(() => actor.dispose());
  host.host.ctx.tools.register(actor.tool);

  answerWitnessByText(host.host, SPEECH_TEXT);
  const opened = await openWitness(host.call, binding, P01);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await dispatchScene(host.call, opened.scene.sceneId);
  assert.equal(dispatched.ok, true);
  const callP01 = runtime.calls.find(call => call.actor === P01);
  const callP02 = runtime.calls.find(call => call.actor === P02);
  assert.ok(callP01 && callP02);
  const packetP01 = packetOf(callP01);
  const packetP02 = packetOf(callP02);
  assert.deepEqual(packetP01.memories, [{
    text: SPEECH_TEXT, channel: 'witnessed', belief: 'doubts', memory: 'remembers',
  }]);
  assert.deepEqual(packetP02.memories, []);
  assert.equal(JSON.stringify(packetP01).includes('注入污染'), false, '注入材料不得进入作者选择场');
  assert.equal(JSON.stringify(packetP02).includes('注入污染'), false);
  assert.equal(injectedLoads, 0, '作者选择场不得调用注入材料端口');
});

test('A-19 dispatch 不复用已结束 open 的信号：open 后中止旧信号仍可按当次调用复核', async t => {
  const s = await setupWitness(t);
  const fs = s.host.host.services.get('fs');
  const originalResolve = fs.resolve.bind(fs);
  fs.resolve = async (path, options) => {
    if (options?.signal?.aborted === true) {
      const error = new Error('aborted');
      error.code = 'ABORTED';
      throw error;
    }
    return originalResolve(path, options);
  };
  try {
    const controller = new AbortController();
    answerWitnessByText(s.host, SPEECH_TEXT);
    const opened = await openWitness(s.call, s.binding, P01, { signal: controller.signal });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    controller.abort();
    const dispatched = await dispatchScene(s.call, opened.scene.sceneId);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    assert.equal(s.host.actorCalls.length, 2);
    const p01Call = byActor(s.host.actorCalls, P01);
    assert.deepEqual(packetOf(p01Call).memories, [{
      text: SPEECH_TEXT, channel: 'witnessed', belief: 'doubts', memory: 'remembers',
    }]);
  } finally {
    fs.resolve = originalResolve;
  }
});

test('A-20 旧模式与纯动作边界：无说听案头可读但不能开场；旧模式不增加作者选择', async t => {
  const s = await setupDesk(t, { speech: false });
  const before = await snapshot(s.fixture.root);
  const world = await s.call('writing_trial_desk', {
    action: 'world', trialTaskId: s.binding.trialTaskId, projectDir: '',
    holdingId: s.holdingId, promiseRecordId: s.promiseRecordId,
    support: '', counter: '', fromOrder: 0,
  });
  assert.equal(world.ok, true, JSON.stringify(world));
  const plain = await openWitness(s.call, s.binding, undefined);
  assert.equal(plain.ok, false);
  assert.equal(s.host.asks.filter(request => request.questions[0]?.id === 'trial-witness').length, 0);
  assert.deepEqual(changedKeys(before, await snapshot(s.fixture.root)), []);
});

// 选择场复核：让旧读数实际返回后再换工作区或依据，不靠计时碰运气。
function afterHostRead(s, matches, hook) {
  const port = s.host.host.services.get('fs');
  const read = port.readText.bind(port);
  let count = 0;
  port.readText = async (target, signal) => {
    const result = await read(target, signal);
    if (matches(target.targetKey)) await hook(++count, signal);
    return result;
  };
  return () => count;
}

const isBindingRead = name => name.endsWith('.trial.json');
function switchWitnessRoot(s) {
  s.host.host.services.get('workingDirectory').get = () => join(s.fixture.root, 'another');
}

async function selectedScene(t) {
  const s = await setupWitness(t);
  answerWitnessByText(s.host, SPEECH_TEXT);
  const opened = await openWitness(s.call, s.binding, P01);
  assert.equal(opened.ok, true);
  return { s, sceneId: opened.scene.sceneId };
}

test('A-21 准备候选中换会话，不把前一个会话的片段送进问答', async t => {
  const s = await setupWitness(t);
  const count = afterHostRead(s, isBindingRead, n => {
    if (n === 2) s.host.agent.session.id = 'other-session';
  });
  answerWitnessByText(s.host, SPEECH_TEXT);
  const opened = await openWitness(s.call, s.binding, P01);
  assert.ok(count() >= 2);
  assert.equal(opened.ok, false);
  assert.equal(s.host.asks.filter(r => r.questions[0].id === 'trial-witness').length, 0);
  assert.equal(s.host.actorCalls.length, 0);
});

test('A-22 不换卡号，首读和候选准备之间两侧说听同步改写也不能换用', async t => {
  const s = await setupWitness(t);
  const count = afterHostRead(s, file => file === s.version.workPath, async n => {
    if (n === 1) await installSpeech(s.version.workPath, entriesA().slice(0, 1));
  });
  answerWitnessByText(s.host, SPEECH_TEXT);
  const opened = await openWitness(s.call, s.binding, P01);
  assert.ok(count() >= 2);
  assert.equal(opened.code, 'trial_witness_stale');
  assert.equal(s.host.asks.filter(r => r.questions[0].id === 'trial-witness').length, 0);
  assert.equal(s.host.actorCalls.length, 0);
});

test('A-23 当次派发在发前复核期间中止，即使文件服务仍返回数据也不能运行', async t => {
  const { s, sceneId } = await selectedScene(t);
  const controller = new AbortController();
  afterHostRead(s, isBindingRead, n => { if (n === 2) controller.abort(); });
  const result = await dispatchScene(s.call, sceneId, { signal: controller.signal });
  assert.equal(controller.signal.aborted, true);
  assert.equal(result.ok, false);
  assert.equal(result.requestsSent, false);
  assert.equal(s.host.actorCalls.length, 0);
});

for (const [phase, at, calls] of [['发前', 2, 0], ['回包', 3, 2]]) {
  test(`A-24 ${phase}复核过程切根：只报告真正调用过的请求，不交回候选`, async t => {
    const { s, sceneId } = await selectedScene(t);
    const count = afterHostRead(s, isBindingRead, n => { if (n === at) switchWitnessRoot(s); });
    const result = await dispatchScene(s.call, sceneId);
    assert.ok(count() >= at);
    assert.equal(result.ok, false);
    assert.equal(result.requestsSent, calls !== 0);
    assert.equal(s.host.actorCalls.length, calls);
    assert.equal(Object.hasOwn(result, 'candidates'), false);
  });
}

test('A-25 同会话另一动作不得替换在途 dispatch 的读取信号', async t => {
  const { s, sceneId } = await selectedScene(t);
  const signals = [];
  const controller = new AbortController();
  const other = new AbortController();
  afterHostRead(s, isBindingRead, async (n, signal) => {
    signals.push(signal);
    if (n === 1) {
      const failed = await openWitness(s.call, s.binding, 'P99', { signal: other.signal });
      assert.equal(failed.ok, false);
      other.abort();
    }
  });
  const result = await dispatchScene(s.call, sceneId, { signal: controller.signal });
  assert.equal(result.ok, true);
  assert.equal(s.host.actorCalls.length, 2);
  assert.equal(signals.length, 3);
  for (const signal of signals) assert.equal(signal, controller.signal);
});

test('A-26 选择请求的空白目录不能折回根目录取材', async t => {
  const s = await setupWitness(t);
  answerWitnessByText(s.host, SPEECH_TEXT);
  const result = await s.call('writing_actor_stage', {
    action: 'open', trialTaskId: s.binding.trialTaskId, scene: witnessScene(), askMemoryFor: P01, projectDir: '   ',
  });
  assert.equal(result.code, 'trial_witness_invalid');
  assert.equal(s.host.asks.filter(r => r.questions[0].id === 'trial-witness').length, 0);
});

for (const input of [{ action: 'world' }, { action: 'review', support: '甲' }, { action: 'lines', fromOrder: 1 }]) {
  test(`A-27 案头 ${input.action} 末次复核中切根，不能交出原目录位置`, async t => {
    const s = await setupDesk(t);
    const count = afterHostRead(s, isBindingRead, n => { if (n === 2) switchWitnessRoot(s); });
    const result = await s.call('writing_trial_desk', {
      trialTaskId: s.binding.trialTaskId, ...input,
      ...(input.action === 'world' ? { holdingId: s.holdingId, promiseRecordId: s.promiseRecordId } : {}),
    });
    assert.equal(count(), 2);
    assert.deepEqual(result, { ok: false, code: 'stale' });
  });
}

test('A-28 现存台账内容为 JSON null 不是缺文件', async t => {
  const s = await setupDesk(t);
  await writeFile(join(s.fixture.root, '.writing', 'plotline-ledger.json'), 'null\n');
  const result = await s.call('writing_trial_desk', { trialTaskId: s.binding.trialTaskId, action: 'lines', fromOrder: 1 });
  assert.deepEqual(result, { ok: false, code: 'invalid' });
});
