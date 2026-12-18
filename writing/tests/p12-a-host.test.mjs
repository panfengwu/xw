/**
 * 并行 12｜A 主控：三开关旧章试改预检的真实宿主集成测试。
 *
 * 全部材料是自造临时作品与合成短串；通过真实 apply、真实工具 execute/render、
 * 真实 createFixture/原工具创建试读绑定、真实 B/P/V/R 与 11、真实 Node 读盘与
 * SHA-256 验证；不接真实作品、模型、演员、账户、会话、其他工作树或验收材料。
 * 绑定通过原 writing_trial_bind 的真实作者问答替身选定，不由模型代选。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';
import {
  bindTrial,
  bindingPathOf,
  byCardTail,
  createEmptyRoot,
  createPreview,
  swapBindingSource,
} from './support/bound-beat-fixture.mjs';

const INDEX_REL = '.writing/project.json';
const LEDGER_REL = '.writing/plotline-ledger.json';
const P12_SESSION = 'p12-a-session';
const VALID_TRIAL_ID = `trialbind-${'a'.repeat(24)}`;
const TRIPLE = { stageTrialOnly: true, trialDesk: true, trialRevision: true };

const pathIn = (root, rel) => join(root, ...rel.split('/'));

async function writeText(root, rel, text) {
  const file = pathIn(root, rel);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

async function writeJson(root, rel, value) {
  await writeText(root, rel, JSON.stringify(value));
}

async function snapshot(root) {
  const map = {};
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) await walk(absolute, rel);
      else if (entry.isFile()) map[rel] = createHash('sha256').update(await readFile(absolute)).digest('hex');
    }
  }
  await walk(root, '');
  return map;
}

/* ------------------------------------------------------------------ */
/* 合成正式记录与最小台账（与旧 p11 夹具同口径，全部自造）              */
/* ------------------------------------------------------------------ */

function chapterOf(index, order) {
  const chapter = index.chapters.find(item => item.branchId === 'M' && item.order === order);
  assert.ok(chapter, `缺少第 ${order} 章`);
  return chapter;
}

function basisOf(chapter, quote, revisionId = chapter.revisionId) {
  return { chapterId: chapter.id, revisionId, quote };
}

function knowledge({ recordId, knowledgeId = recordId, basis, branchId = 'M', holder = 'P1', content = 'c',
  acquisition = 'heard', belief = 'unknown', memory = 'remembers', previousRecordId }) {
  return {
    branchId,
    kind: 'knowledge',
    recordId,
    knowledgeId,
    holder,
    content,
    acquisition,
    belief,
    memory,
    topics: [],
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function relationship({ recordId, relationshipId = recordId, basis, branchId = 'M', holder = 'P1', target = 'P2',
  aspect = 'trust', change = 'c', cause = 'x', knownByTarget = 'unknown', causeChapterId, previousRecordId }) {
  return {
    branchId,
    kind: 'relationship',
    recordId,
    relationshipId,
    holder,
    target,
    aspect,
    change,
    cause,
    ...(causeChapterId === undefined ? {} : { causeChapterId }),
    knownByTarget,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function holding({ recordId, holdingId = recordId, basis, branchId = 'M', subject = 'T', holder, owner, usable,
  state = 'S', previousRecordId }) {
  const changes = { state };
  if (owner !== undefined) changes.owner = owner;
  if (holder !== undefined) changes.holder = holder;
  if (usable !== undefined) changes.usable = usable;
  return {
    branchId,
    kind: 'holding',
    recordId,
    holdingId,
    subject,
    subjectKind: 'item',
    changes,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
  };
}

function promise({ recordId, promiseId = recordId, basis, branchId = 'M', promiseKind = 'promise', promisor = 'P1',
  promisee = 'P2', content = 'q', status = 'open', previousRecordId, doneBy }) {
  return {
    branchId,
    kind: 'promise',
    recordId,
    promiseId,
    promiseKind,
    promisor,
    promisee,
    content,
    status,
    basis,
    ...(previousRecordId === undefined ? {} : { previousRecordId }),
    ...(doneBy === undefined ? {} : { doneBy }),
  };
}

async function fixtureWithChapters(t, chapters) {
  const f = await createFixture({
    title: 'P12-A 合成作品',
    branches: [{ id: 'M', title: '主线', dir: 'book', chapters }],
  });
  t.after(() => f.cleanup());
  const index = JSON.parse(await readFile(pathIn(f.root, INDEX_REL), 'utf8'));
  return { f, index };
}

/**
 * 四线同章记录：第 2 章同时有 acquired/attitude/cause_link/holder/promise_start/
 * holding_state/checkpoint；第 4 章是当前前章；第 2 章是待试改旧章。
 */
async function mainProject(t, { ledger = true } = {}) {
  const { f, index } = await fixtureWithChapters(t, {
    '1.md': 'OPEN\n',
    '2.md': 'ALPHA\nBRAVO\nCHARLIE\nDELTA\n',
    '3.md': 'ECHO\n',
    '4.md': 'FOXTROT\n',
  });
  const c2 = chapterOf(index, 2);
  const c3 = chapterOf(index, 3);
  const c4 = chapterOf(index, 4);
  index.knowledgeRecords = [
    knowledge({ recordId: 'k1', basis: basisOf(c2, 'ALPHA') }),
    knowledge({ recordId: 'k2', knowledgeId: 'k1', basis: basisOf(c4, 'FOXTROT'), previousRecordId: 'k1' }),
  ];
  index.relationshipRecords = [
    relationship({ recordId: 'r1', basis: basisOf(c2, 'ALPHA') }),
    relationship({
      recordId: 'r3', relationshipId: 'r3', holder: 'P3', target: 'P4', aspect: 'fear',
      causeChapterId: c2.id, basis: basisOf(c3, 'ECHO'),
    }),
  ];
  index.storyRecords = [
    holding({ recordId: 'd1', holdingId: 'd1', holder: 'P1', basis: basisOf(c2, 'ALPHA') }),
    holding({ recordId: 'd2', holdingId: 'd1', holder: 'P2', basis: basisOf(c3, 'ECHO'), previousRecordId: 'd1' }),
    promise({ recordId: 'w1', promiseId: 'w1', basis: basisOf(c2, 'CHARLIE') }),
    holding({ recordId: 'd3', holdingId: 'd3', subject: 'U', basis: basisOf(c2, 'DELTA') }),
  ];
  index.storyState = [];
  await writeJson(f.root, INDEX_REL, index);
  if (ledger) {
    await writeJson(f.root, LEDGER_REL, {
      version: 1,
      projectId: index.projectId,
      lines: [{
        id: 'L1',
        title: 'Line',
        checkpoints: [
          { branchId: 'M', chapterOrder: 2, basis: basisOf(c2, 'ALPHA'), progress: 'p', pending: null },
          { branchId: 'M', chapterOrder: 4, basis: basisOf(c4, 'FOXTROT'), progress: 'p', pending: null },
        ],
      }],
    });
  }
  return { f, index, c2, c3, c4 };
}

/* ------------------------------------------------------------------ */
/* 宿主、原工具绑定与 fs 读数观察                                       */
/* ------------------------------------------------------------------ */

function createRevisionHost(t, root, {
  config = TRIPLE,
  sessionId = P12_SESSION,
} = {}) {
  const host = createFakeDshHost({ root });
  let disposed = false;
  t.after(async () => {
    if (disposed) return;
    disposed = true;
    await host.dispose();
  });
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  let actorStarts = 0;
  host.services.set('agentPresets', {
    async resolve(id) { return { id }; },
    async readDocument(id) { return { agentPreset: id, content: '' }; },
    async register() { return async () => undefined; },
  });
  host.services.set('llm', { async resolveCallConfig(cfg) { return { ...cfg }; } });
  host.services.set('subagents', {
    getProvider() { return undefined; },
    async startActivation() {
      actorStarts += 1;
      throw new Error('测试替身不应被唤醒为演员');
    },
  });
  apply(host.ctx, config);

  let seq = 0;
  const agents = new Map();
  const agentFor = id => {
    const existing = agents.get(id);
    if (existing !== undefined) return existing;
    const agent = {
      id,
      session: {
        id,
        header: { cwd: root, id },
        requestHeader: () => ({ config: { provider: 'offline-fake', model: 'offline-fake' } }),
      },
      options: { provider: 'offline-fake', model: 'offline-fake' },
    };
    agents.set(id, agent);
    return agent;
  };
  const execFor = (id = sessionId, options = {}) => {
    const controller = options.signal === undefined ? new AbortController() : undefined;
    return {
      ...host.exec(agentFor(id)),
      callId: options.callId ?? `p12-a-call-${String(++seq)}`,
      signal: options.signal ?? controller.signal,
    };
  };
  const call = (name, args = {}, options = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    const exec = options.exec ?? execFor(options.sessionId ?? sessionId, options);
    return definition.execute(args, exec);
  };
  call.root = root;
  const render = (name, value, args = {}) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.output.render(args, value).map(block => block.text ?? '').join('\n');
  };
  return {
    root,
    host,
    sessionId,
    agentFor,
    execFor,
    call,
    render,
    actorStarts: () => actorStarts,
  };
}

async function mainBinding(t, {
  ledger = true,
  previews = 1,
  previewIndex = 0,
  callId = 'p12-a-bind-main',
  previewText = '试读稿。\n',
} = {}) {
  const project = await mainProject(t, { ledger });
  const rh = createRevisionHost(t, project.f.root);
  const version = await createPreview(rh.call, previewText, { previews });
  const binding = await bindTrial(rh.call, rh.host, {
    callId,
    select: previews > 1 ? byCardTail(version.previewIds[previewIndex]) : () => true,
  });
  assert.equal(binding.ok, true, `原 writing_trial_bind 应成功：${JSON.stringify(binding)}`);
  return { ...project, ...rh, version, binding };
}

function inputFor(binding, overrides = {}) {
  return {
    trialTaskId: binding.trialTaskId,
    chapterOrder: 2,
    quote: 'ALPHA',
    replacement: 'HEAD',
    ...overrides,
  };
}

/**
 * 观察真实 fs 读数：fs.resolve / stat / readText / writeText / deleteFile。
 * onAfterRead 在原读取完成后、返回前运行，方便在两次读取之间制造真实的依据漂移。
 */
function trackFs(rh, onAfterRead) {
  const fs = rh.host.services.get('fs');
  const root = rh.root;
  const relOf = target => relative(root, target.targetKey).replaceAll('\\', '/');
  const origRead = fs.readText.bind(fs);
  const origResolve = fs.resolve.bind(fs);
  const origStat = fs.stat.bind(fs);
  const origWrite = fs.writeText.bind(fs);
  const origDelete = fs.deleteFile.bind(fs);
  const state = { reads: [], statPaths: [], resolveCount: 0, readAttempts: 0, writes: 0, deletes: 0 };
  fs.resolve = async (...args) => {
    state.resolveCount += 1;
    return origResolve(...args);
  };
  fs.stat = async (target, ...rest) => {
    state.statPaths.push(relOf(target));
    return origStat(target, ...rest);
  };
  fs.readText = async (target, ...rest) => {
    state.readAttempts += 1;
    const text = await origRead(target, ...rest);
    const rel = relOf(target);
    state.reads.push(rel);
    if (onAfterRead !== undefined) await onAfterRead({ rel, count: state.reads.length, state, text });
    return text;
  };
  fs.writeText = async (...args) => {
    state.writes += 1;
    return origWrite(...args);
  };
  fs.deleteFile = async (...args) => {
    state.deletes += 1;
    return origDelete(...args);
  };
  return state;
}

function resetTrack(state) {
  state.reads.length = 0;
  state.statPaths.length = 0;
  state.resolveCount = 0;
  state.readAttempts = 0;
  state.writes = 0;
  state.deletes = 0;
}

function removalReport() {
  return {
    ok: true,
    order: 2,
    throughOrder: 4,
    editLine: 1,
    changed: true,
    ledger: 'present',
    sameLineCount: 2,
    items: [
      { kind: 'acquired', state: 'removed', beforeLine: 1, afterLine: null, laterOrders: [4] },
      { kind: 'attitude', state: 'removed', beforeLine: 1, afterLine: null, laterOrders: [] },
      { kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] },
      { kind: 'holder', state: 'removed', beforeLine: 1, afterLine: null, laterOrders: [3] },
      { kind: 'checkpoint', state: 'removed', beforeLine: 1, afterLine: null, laterOrders: [4] },
    ],
    reviewOrders: [3, 4],
  };
}

function sameTextReport() {
  return {
    ok: true,
    order: 2,
    throughOrder: 4,
    editLine: 1,
    changed: false,
    ledger: 'present',
    sameLineCount: 6,
    items: [{ kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] }],
    reviewOrders: [3],
  };
}

/* ------------------------------------------------------------------ */
/* A01 三开关注册矩阵与旧工具面                                         */
/* ------------------------------------------------------------------ */

test('A01 仅三开关严格 true 注册；双开/单开/普通/非布尔/omitTools 不泄漏，旧 09 工具面不退化', async t => {
  const matrix = [
    ['关闭', {}, false],
    ['双开', { stageTrialOnly: true, trialDesk: true }, false],
    ['stage+revision', { stageTrialOnly: true, trialRevision: true }, false],
    ['desk+revision', { trialDesk: true, trialRevision: true }, false],
    ['普通模式误配', { characterStage: true, trialDesk: true, trialRevision: true }, false],
    ['仅 revision', { trialRevision: true }, false],
    ['revision=1', { ...TRIPLE, trialRevision: 1 }, false],
    ['revision="true"', { ...TRIPLE, trialRevision: 'true' }, false],
    ['revision={}', { ...TRIPLE, trialRevision: {} }, false],
    ['trialDesk=1', { stageTrialOnly: true, trialDesk: 1, trialRevision: true }, false],
    ['stageTrialOnly=1', { stageTrialOnly: 1, trialDesk: true, trialRevision: true }, false],
  ];
  for (const [label, config, expected] of matrix) {
    const rh = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-reg-'), { config });
    assert.equal(rh.host.registered.has('writing_trial_revision'), expected, label);
    assert.equal(rh.actorStarts(), 0, `${label} 不应唤醒演员`);
  }

  const dual = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-reg-dual-'), {
    config: { stageTrialOnly: true, trialDesk: true },
  });
  const triple = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-reg-triple-'), { config: TRIPLE });
  const dualKeys = [...dual.host.registered.keys()].sort();
  const tripleKeys = [...triple.host.registered.keys()].sort();
  assert.ok(tripleKeys.includes('writing_trial_revision'));
  assert.deepEqual(
    tripleKeys.filter(key => key !== 'writing_trial_revision'),
    dualKeys,
    '三开相对双开只应新增 writing_trial_revision，旧工具清单原样',
  );
  for (const name of ['writing_trial_desk', 'writing_trial_bind', 'writing_actor_stage', 'writing_preview']) {
    assert.ok(triple.host.registered.has(name), `三开仍应有旧工具 ${name}`);
  }
  assert.ok(triple.host.registered.get('writing_actor_stage').parameters.properties.askMemoryFor,
    '原 09 演员 askMemoryFor schema 不应退化');

  const omitRevision = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-reg-omit1-'), {
    config: { ...TRIPLE, omitTools: ['writing_trial_revision'] },
  });
  assert.equal(omitRevision.host.registered.has('writing_trial_revision'), false);
  assert.ok(omitRevision.host.registered.has('writing_trial_desk'), 'omit 只移除被点名的工具');

  const omitDesk = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-reg-omit2-'), {
    config: { ...TRIPLE, omitTools: ['writing_trial_desk'] },
  });
  assert.equal(omitDesk.host.registered.has('writing_trial_desk'), false);
  assert.ok(omitDesk.host.registered.has('writing_trial_revision'), 'omitTools 只移除点名工具，不应误伤试改工具');
});

/* ------------------------------------------------------------------ */
/* A02 工具形状、调用卡与 R 渲染接线                                    */
/* ------------------------------------------------------------------ */

test('A02 工具 schema/description/presentCall 固定且无 rawInput，render 忽略 args 只走 R，失败不回声', async t => {
  const rh = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-shape-'));
  const def = rh.host.registered.get('writing_trial_revision');
  assert.ok(def);
  assert.equal(def.name, 'writing_trial_revision');
  assert.match(def.description, /旧章/u);
  assert.match(def.description, /只出现一次/u);
  assert.match(def.description, /只在内存试改一次，不写回/u);
  assert.match(def.description, /删除传空串/u);
  assert.match(def.description, /原字仍命中不等于原意未变/u);
  assert.ok(def.parameters);
  assert.equal(def.parameters.type, 'object');
  assert.equal(def.parameters.additionalProperties, false);
  assert.deepEqual(def.parameters.required, ['trialTaskId', 'chapterOrder', 'quote', 'replacement']);
  assert.deepEqual(Object.keys(def.parameters.properties).sort(), ['chapterOrder', 'projectDir', 'quote', 'replacement', 'trialTaskId']);
  assert.equal(def.parameters.properties.trialTaskId.type, 'string');
  assert.equal(def.parameters.properties.chapterOrder.type, 'integer');
  assert.equal(def.parameters.properties.chapterOrder.minimum, 1);
  assert.equal(def.parameters.properties.quote.type, 'string');
  assert.equal(def.parameters.properties.quote.minLength, 1);
  assert.equal(def.parameters.properties.quote.maxLength, 600);
  assert.equal(def.parameters.properties.replacement.type, 'string');
  assert.equal(def.parameters.properties.replacement.maxLength, 2000);
  assert.equal(def.parameters.properties.projectDir.type, 'string');
  for (const forbidden of ['versionId', 'branchId', 'chapterId', 'throughOrder', 'confirm', 'replaceAll', 'trialRevision']) {
    assert.equal(Object.hasOwn(def.parameters.properties, forbidden), false, `参数不应接受 ${forbidden}`);
  }
  assert.equal(Object.hasOwn(def, 'presentationMeta'), false);
  assert.equal(Object.hasOwn(def.output, 'presentationMeta'), false);
  assert.equal(typeof def.output.render, 'function');

  const argsWithSecrets = {
    trialTaskId: `trialbind-${'f'.repeat(24)}`,
    chapterOrder: 9,
    quote: 'SECRET_ARG_QUOTE',
    replacement: 'SECRET_ARG_REPLACEMENT',
  };
  const presentA = def.presentCall(argsWithSecrets);
  const presentB = def.presentCall({});
  assert.deepEqual(presentA, { card: 'generic', title: '旧章试改预检', kind: 'read' });
  assert.deepEqual(presentA, presentB);
  assert.equal(Object.hasOwn(presentA, 'rawInput'), false);
  assert.equal(JSON.stringify(presentA).includes('SECRET_ARG'), false);

  const failure = { ok: false, code: 'missing' };
  const withArgs = def.output.render(argsWithSecrets, failure);
  const withoutArgs = def.output.render({}, failure);
  assert.deepEqual(withArgs, withoutArgs);
  assert.equal(withArgs.length, 1);
  assert.equal(withArgs[0].type, 'text');
  assert.match(withArgs[0].text, /未写入/u);
  assert.match(withArgs[0].text, /缩小到本章/u);
  assert.match(withArgs[0].text, /不提供自动替换/u);
  for (const secret of ['SECRET_ARG_QUOTE', 'SECRET_ARG_REPLACEMENT', 'missing', argsWithSecrets.trialTaskId]) {
    assert.equal(withArgs[0].text.includes(secret), false, `render 不得回显 ${secret}`);
  }
});

/* ------------------------------------------------------------------ */
/* A03 非法输入：固定 invalid、零读取、零问答、零写入、零 getter          */
/* ------------------------------------------------------------------ */

test('A03 非法输入结构/长度/字符/目录/访问器全部固定 invalid，零读取、零问答、不触发 getter', async t => {
  const rh = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-invalid-'));
  const state = trackFs(rh);
  const valid = { trialTaskId: VALID_TRIAL_ID, chapterOrder: 2, quote: 'ALPHA', replacement: 'HEAD' };
  const asksBefore = rh.host.asks.length;
  const getterCase = { ...valid };
  let getterHits = 0;
  Object.defineProperty(getterCase, 'quote', {
    enumerable: true,
    configurable: true,
    get() { getterHits += 1; return 'ALPHA'; },
  });
  const dirGetter = { ...valid };
  let dirGetterHits = 0;
  Object.defineProperty(dirGetter, 'projectDir', {
    enumerable: true,
    configurable: true,
    get() { dirGetterHits += 1; return '.'; },
  });
  const nonEnumerable = Object.defineProperty({ ...valid }, 'extra', { value: '', enumerable: false });
  const symbolCase = { ...valid };
  symbolCase[Symbol('versionId')] = '';
  const missing = key => {
    const value = { ...valid };
    delete value[key];
    return value;
  };
  const proxyThrowsPrototype = new Proxy({}, {
    getPrototypeOf() { throw new Error('SECRET_PROTO'); },
  });
  const proxyThrowsOwnKeys = new Proxy({}, {
    getPrototypeOf() { return Object.prototype; },
    ownKeys() { throw new Error('SECRET_OWNKEYS'); },
  });
  const badCases = [
    ['null', null],
    ['undefined', undefined],
    ['array', []],
    ['string', 'x'],
    ['number', 1],
    ['date', new Date()],
    ['map', new Map()],
    ['empty object', {}],
    ['inherited only', Object.create({ trialTaskId: VALID_TRIAL_ID, chapterOrder: 2, quote: 'A', replacement: 'B' })],
    ['proxy throwing prototype', proxyThrowsPrototype],
    ['proxy throwing ownKeys', proxyThrowsOwnKeys],
    ['missing trialTaskId', missing('trialTaskId')],
    ['missing chapterOrder', missing('chapterOrder')],
    ['missing quote', missing('quote')],
    ['missing replacement', missing('replacement')],
    ['extra empty versionId', { ...valid, versionId: '' }],
    ['extra empty branchId', { ...valid, branchId: '' }],
    ['extra empty chapterId', { ...valid, chapterId: '' }],
    ['extra empty throughOrder', { ...valid, throughOrder: '' }],
    ['extra trialDesk', { ...valid, trialDesk: true }],
    ['explicit undefined projectDir', { ...valid, projectDir: undefined }],
    ['explicit undefined replacement', { ...valid, replacement: undefined }],
    ['symbol key', symbolCase],
    ['non-enumerable extra', nonEnumerable],
    ['quote getter', getterCase],
    ['projectDir getter', dirGetter],
    ['bad task short', { ...valid, trialTaskId: 'trialbind-short' }],
    ['bad task uppercase', { ...valid, trialTaskId: `trialbind-${'A'.repeat(24)}` }],
    ['bad task 25 hex', { ...valid, trialTaskId: `trialbind-${'a'.repeat(25)}` }],
    ['bad task leading space', { ...valid, trialTaskId: ` ${VALID_TRIAL_ID}` }],
    ['bad task empty', { ...valid, trialTaskId: '' }],
    ['order zero', { ...valid, chapterOrder: 0 }],
    ['order negative', { ...valid, chapterOrder: -1 }],
    ['order fraction', { ...valid, chapterOrder: 1.5 }],
    ['order string', { ...valid, chapterOrder: '2' }],
    ['order NaN', { ...valid, chapterOrder: Number.NaN }],
    ['order Infinity', { ...valid, chapterOrder: Number.POSITIVE_INFINITY }],
    ['order unsafe', { ...valid, chapterOrder: Number.MAX_SAFE_INTEGER + 1 }],
    ['quote empty', { ...valid, quote: '' }],
    ['quote whitespace', { ...valid, quote: ' \t ' }],
    ['quote leading space', { ...valid, quote: ' ALPHA' }],
    ['quote trailing space', { ...valid, quote: 'ALPHA ' }],
    ['quote trailing LF', { ...valid, quote: 'ALPHA\n' }],
    ['quote 601', { ...valid, quote: 'A'.repeat(601) }],
    ['quote NUL', { ...valid, quote: 'A\u0000B' }],
    ['quote VT', { ...valid, quote: 'A\u000BB' }],
    ['quote FF', { ...valid, quote: 'A\u000CB' }],
    ['quote NEL', { ...valid, quote: 'A\u0085B' }],
    ['quote U+2028', { ...valid, quote: 'A\u2028B' }],
    ['quote U+2029', { ...valid, quote: 'A\u2029B' }],
    ['quote lone high surrogate', { ...valid, quote: 'A\uD800B' }],
    ['quote lone low surrogate', { ...valid, quote: 'A\uDC00B' }],
    ['replacement 2001', { ...valid, replacement: 'X'.repeat(2001) }],
    ['replacement NUL', { ...valid, replacement: 'X\u0000' }],
    ['replacement VT', { ...valid, replacement: 'X\u000B' }],
    ['replacement U+2028', { ...valid, replacement: 'X\u2028' }],
    ['replacement lone surrogate', { ...valid, replacement: 'X\uD800' }],
    ['projectDir number', { ...valid, projectDir: 1 }],
    ['projectDir parent', { ...valid, projectDir: '../x' }],
    ['projectDir backslash', { ...valid, projectDir: 'a\\b' }],
    ['projectDir absolute', { ...valid, projectDir: '/abs' }],
    ['projectDir dot segment', { ...valid, projectDir: 'a/./b' }],
    ['projectDir .. segment', { ...valid, projectDir: 'a/../b' }],
    ['projectDir empty segment', { ...valid, projectDir: 'a//b' }],
    ['projectDir trailing slash', { ...valid, projectDir: 'a/' }],
  ];
  for (const [label, args] of badCases) {
    const result = await rh.call('writing_trial_revision', args);
    assert.deepEqual(result, { ok: false, code: 'invalid' }, label);
  }
  assert.equal(getterHits, 0, 'quote getter 不得被触发');
  assert.equal(dirGetterHits, 0, 'projectDir getter 不得被触发');
  assert.equal(state.resolveCount, 0, '非法输入不得触发任何工作区解析/读取');
  assert.equal(state.readAttempts, 0);
  assert.equal(state.writes, 0);
  assert.equal(state.deletes, 0);
  assert.equal(rh.host.asks.length, asksBefore, '工具执行不得触发作者问答');
  assert.equal(rh.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A04 合法空原型/冻结输入、目录等价、输入不变与 600/2000 边界            */
/* ------------------------------------------------------------------ */

test('A04 空原型/冻结输入可用、目录省略与空串点等价、不改输入，600/2000 边界进入 P', async t => {
  const b = await mainBinding(t);
  const plain = {
    trialTaskId: b.binding.trialTaskId,
    chapterOrder: 2,
    quote: 'ALPHA',
    replacement: 'ALPHA',
  };
  const original = structuredClone(plain);
  const expected = sameTextReport();
  const variants = [
    ['omitted', plain],
    ['empty dir', { ...plain, projectDir: '' }],
    ['dot dir', { ...plain, projectDir: '.' }],
    ['null prototype', Object.assign(Object.create(null), plain)],
    ['frozen', Object.freeze({ ...plain })],
  ];
  for (const [label, input] of variants) {
    const result = await b.call('writing_trial_revision', input);
    assert.deepEqual(result, expected, label);
  }
  assert.deepEqual(plain, original, '工具不得修改调用输入');

  const boundary = await b.call('writing_trial_revision', {
    ...plain,
    quote: 'Q'.repeat(600),
    replacement: 'R'.repeat(2000),
  });
  assert.deepEqual(boundary, { ok: false, code: 'missing' }, '600/2000 边界应进入 P，不是 invalid');
});

/* ------------------------------------------------------------------ */
/* A05 唯一改动、四线后续、精确报告、真实读数与零写回                     */
/* ------------------------------------------------------------------ */

test('A05 唯一改动：四线后续位置真实回看、两次 B+11 读数、精确九键报告、零写回零问答零演员', async t => {
  const b = await mainBinding(t);
  const state = trackFs(b);
  const before = await snapshot(b.f.root);
  const asksBefore = b.host.asks.length;
  const result = await b.call('writing_trial_revision', inputFor(b.binding));
  const after = await snapshot(b.f.root);

  assert.deepEqual(result, removalReport());
  assert.deepEqual(Object.keys(result), [
    'ok', 'order', 'throughOrder', 'editLine', 'changed', 'ledger', 'sameLineCount', 'items', 'reviewOrders',
  ]);
  for (const item of result.items) {
    assert.deepEqual(Object.keys(item), ['kind', 'state', 'beforeLine', 'afterLine', 'laterOrders']);
    assert.equal(Object.hasOwn(item, 'at'), false);
  }
  assert.equal(Object.hasOwn(result, 'proposedText'), false);
  assert.equal(Object.hasOwn(result, 'anchor'), false);

  assert.equal(state.reads.length, 20, '两次 B + 一次 11 的原样读取应合计 20 次（含 11 的 6 次）');
  const count = path => state.reads.filter(item => item === path).length;
  const workRel = relative(b.root, b.version.workPath).replaceAll('\\', '/');
  assert.equal(count(INDEX_REL), 8);
  assert.equal(count('book/4.md'), 2);
  assert.equal(count('book/2.md'), 4);
  assert.equal(count(b.binding.bindingFile), 2);
  assert.equal(count(workRel), 2);
  assert.equal(count(LEDGER_REL), 2);
  assert.equal(state.reads.some(path => path === 'book/1.md' || path === 'book/3.md'), false,
    '不得读无关章正文');
  assert.equal(state.writes, 0);
  assert.equal(state.deletes, 0);
  assert.deepEqual(after, before, '工具不得改写工程任何文件');
  assert.equal(b.host.asks.length, asksBefore, '试改预检不得触发作者问答');
  assert.equal(b.actorStarts(), 0, '不得唤醒演员');

  const text = b.render('writing_trial_revision', result, {
    quote: 'SECRET_RENDER_QUOTE',
    replacement: 'SECRET_RENDER_REPLACEMENT',
  });
  assert.match(text, /^旧章试改预检：第2章，第1行，截至第4章，未写入。\n/u);
  for (const fragment of [
    '未命中', '仅章关联', '第3章', '第4章', '同一行仍唯一（已折叠，未逐条展示）：2处',
    '不是必须改后文', '不等于没有文学影响',
  ]) {
    assert.ok(text.includes(fragment), `提示应包含 ${fragment}`);
  }
  for (const secret of [
    'SECRET_RENDER_QUOTE', 'SECRET_RENDER_REPLACEMENT', 'ALPHA', 'HEAD',
    b.binding.trialTaskId, 'book/2.md', '.writing',
  ]) {
    assert.equal(text.includes(secret), false, `提示不得回显 ${secret}`);
  }
});

/* ------------------------------------------------------------------ */
/* A06 删除与同字替换                                                    */
/* ------------------------------------------------------------------ */

test('A06 replacement 空串删除与同字替换：均成功、changed/折叠正确、文件和输入不改', async t => {
  const b = await mainBinding(t);
  const state = trackFs(b);
  const before = await snapshot(b.f.root);
  const asksBefore = b.host.asks.length;

  const deleted = await b.call('writing_trial_revision', inputFor(b.binding, { replacement: '' }));
  assert.deepEqual(deleted, removalReport());
  assert.equal(deleted.changed, true);
  assert.equal(state.reads.length, 20);
  assert.equal(Object.hasOwn(deleted, 'proposedText'), false);

  resetTrack(state);
  const same = await b.call('writing_trial_revision', inputFor(b.binding, { replacement: 'ALPHA' }));
  assert.deepEqual(same, sameTextReport());
  assert.equal(same.changed, false);
  assert.equal(same.sameLineCount, 6);
  assert.equal(state.reads.length, 20);

  assert.deepEqual(await snapshot(b.f.root), before);
  assert.equal(state.writes, 0);
  assert.equal(state.deletes, 0);
  assert.equal(b.host.asks.length, asksBefore);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A07 未命中/相邻重叠多处：不执行 11，不回显，建议再缩小范围            */
/* ------------------------------------------------------------------ */

test('A07 未命中与重叠多处均只到 B+P：固定两键、7 次读、无后续预检、不回声并建议缩小范围', async t => {
  const b = await mainBinding(t);
  const state = trackFs(b);
  const before = await snapshot(b.f.root);
  const asksBefore = b.host.asks.length;
  const secretQuote = 'SECRET_MISSING_QUOTE_9F3';
  const secretReplacement = 'SECRET_MISSING_REPL_9F3';
  const missing = await b.call('writing_trial_revision', inputFor(b.binding, {
    quote: secretQuote,
    replacement: secretReplacement,
  }));
  assert.deepEqual(missing, { ok: false, code: 'missing' });
  assert.deepEqual(Object.keys(missing), ['ok', 'code']);
  assert.equal(state.reads.length, 7, 'P 无命中即停，不得再执行 11 或第二次 B');
  assert.equal(state.reads.filter(path => path === 'book/2.md').length, 1);
  assert.equal(state.reads.includes(LEDGER_REL), false);
  assert.equal(JSON.stringify(missing).includes('SECRET'), false);
  const missingText = b.render('writing_trial_revision', missing, { quote: secretQuote, replacement: secretReplacement });
  assert.match(missingText, /未写入/u);
  assert.match(missingText, /缩小到本章/u);
  assert.match(missingText, /不提供自动替换/u);
  assert.equal(missingText.includes(secretQuote), false);
  assert.equal(missingText.includes(secretReplacement), false);
  assert.equal(missingText.includes(b.binding.trialTaskId), false);
  assert.deepEqual(await snapshot(b.f.root), before);
  assert.equal(state.writes, 0);
  assert.equal(b.host.asks.length, asksBefore);

  const f = await createFixture({
    title: 'P12-A 重叠',
    branches: [{ id: 'M', title: '主线', dir: 'book', chapters: { '1.md': 'AAA\n' } }],
  });
  t.after(() => f.cleanup());
  const rh = createRevisionHost(t, f.root);
  const version = await createPreview(rh.call, '试读稿。\n', { previews: 1 });
  assert.equal(version.previewIds.length, 1);
  const binding = await bindTrial(rh.call, rh.host, { callId: 'p12-a-overlap-bind', select: () => true });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  const overlapState = trackFs(rh);
  const overlapBefore = await snapshot(f.root);
  const multiple = await rh.call('writing_trial_revision', {
    trialTaskId: binding.trialTaskId,
    chapterOrder: 1,
    quote: 'AA',
    replacement: 'X',
  });
  assert.deepEqual(multiple, { ok: false, code: 'multiple' });
  assert.equal(overlapState.reads.length, 7, '相邻重叠计两处，不得进 11');
  assert.equal(overlapState.reads.filter(path => path === 'book/1.md').length, 2);
  const multipleText = rh.render('writing_trial_revision', multiple);
  assert.match(multipleText, /原句不唯一/u);
  assert.match(multipleText, /未写入/u);
  assert.match(multipleText, /缩小到本章/u);
  assert.deepEqual(await snapshot(f.root), overlapBefore);
  assert.equal(rh.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A08 无台账：ledger absent，无 checkpoint，读数仍不含台账正文           */
/* ------------------------------------------------------------------ */

test('A08 无台账：报告 ledger=absent、不出现 checkpoint；18 次读+2 次缺失探测，提示未配置', async t => {
  const b = await mainBinding(t, { ledger: false });
  const state = trackFs(b);
  const before = await snapshot(b.f.root);
  const asksBefore = b.host.asks.length;
  const result = await b.call('writing_trial_revision', inputFor(b.binding, { replacement: 'ALPHA' }));
  assert.deepEqual(result, {
    ok: true,
    order: 2,
    throughOrder: 4,
    editLine: 1,
    changed: false,
    ledger: 'absent',
    sameLineCount: 5,
    items: [{ kind: 'cause_link', state: 'linked', beforeLine: null, afterLine: null, laterOrders: [3] }],
    reviewOrders: [3],
  });
  assert.equal(result.items.some(item => item.kind === 'checkpoint'), false);
  assert.equal(state.reads.length, 18, '无台账少 2 次正文读，其余读取结构不变');
  assert.equal(state.reads.includes(LEDGER_REL), false);
  assert.equal(state.statPaths.filter(path => path === LEDGER_REL).length, 2, '台账缺失仍应各探测一次');
  const text = b.render('writing_trial_revision', result);
  assert.match(text, /旧依据台账未配置/u);
  assert.equal(text.includes('已配置'), false);
  assert.equal(text.includes('情节线接点'), false);
  assert.match(text, /同一行仍唯一（已折叠，未逐条展示）：5处/u);
  assert.match(text, /去重回看章序：第3章/u);
  assert.deepEqual(await snapshot(b.f.root), before);
  assert.equal(state.writes, 0);
  assert.equal(b.host.asks.length, asksBefore);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A09 关闭/释放：生命周期锁存关闭，之后调用固定 stale 且零读           */
/* ------------------------------------------------------------------ */

test('A09 关闭后工具释放且已取消生命周期：留存定义再调用固定 stale、零读取零问答', async t => {
  const rh = createRevisionHost(t, await createEmptyRoot(t, 'p12-a-closed-'));
  const state = trackFs(rh);
  const def = rh.host.registered.get('writing_trial_revision');
  assert.ok(def);
  const asksBefore = rh.host.asks.length;
  for (const dispose of rh.host.disposers.splice(0).reverse()) dispose();
  assert.equal(rh.host.registered.has('writing_trial_revision'), false, '释放后工具应注销');

  const result = await def.execute({
    trialTaskId: VALID_TRIAL_ID,
    chapterOrder: 1,
    quote: 'A',
    replacement: 'B',
  }, rh.execFor());
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(state.resolveCount, 0);
  assert.equal(state.readAttempts, 0);
  assert.equal(state.reads.length, 0);
  assert.equal(state.writes, 0);
  assert.equal(rh.host.asks.length, asksBefore);
  assert.equal(rh.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A10 取消：入口已取消与第一读中撤销均 stale，不继续实际读              */
/* ------------------------------------------------------------------ */

test('A10 入口已取消与读中撤销统一 stale：不继续读、不写、不问答', async t => {
  const b = await mainBinding(t);
  let controller = null;
  let abortArmed = false;
  const state = trackFs(b, ({ count }) => {
    if (abortArmed && count === 1 && controller !== null) controller.abort();
  });
  const asksBefore = b.host.asks.length;

  controller = new AbortController();
  controller.abort();
  const beforeStart = await b.call('writing_trial_revision', inputFor(b.binding), { signal: controller.signal });
  assert.deepEqual(beforeStart, { ok: false, code: 'stale' });
  assert.equal(state.resolveCount, 0, '入口已取消时不得解析工作区');
  assert.equal(state.readAttempts, 0);
  assert.equal(state.reads.length, 0);

  resetTrack(state);
  controller = new AbortController();
  abortArmed = true;
  const during = await b.call('writing_trial_revision', inputFor(b.binding), { signal: controller.signal });
  abortArmed = false;
  assert.deepEqual(during, { ok: false, code: 'stale' });
  assert.equal(state.reads.length, 1, '第一读返回后应立即锁存失效，不再读下一项');
  assert.equal(state.readAttempts, 1);
  assert.equal(state.reads[0], b.binding.bindingFile);
  assert.equal(state.writes, 0);
  assert.equal(b.host.asks.length, asksBefore);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A11 读中切根：固定工作目录变化立即 stale，不读下一项                  */
/* ------------------------------------------------------------------ */

test('A11 第一读返回时切根：锁存 stale、只发生一次实际读、不写回', async t => {
  const b = await mainBinding(t);
  const otherRoot = await createEmptyRoot(t, 'p12-a-other-root-');
  let switched = false;
  const state = trackFs(b, ({ count }) => {
    if (count === 1 && !switched) {
      switched = true;
      const wd = b.host.services.get('workingDirectory');
      wd.get = () => otherRoot;
    }
  });
  const asksBefore = b.host.asks.length;
  const result = await b.call('writing_trial_revision', inputFor(b.binding));
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(switched, true);
  assert.equal(state.reads.length, 1);
  assert.equal(state.readAttempts, 1);
  assert.equal(state.writes, 0);
  assert.equal(b.host.asks.length, asksBefore);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A12 读中会话漂移：agent.session.id 变化立即 stale，不再读             */
/* ------------------------------------------------------------------ */

test('A12 第一读返回时会话漂移：锁存 stale、只发生一次实际读', async t => {
  const b = await mainBinding(t);
  const agent = b.agentFor(b.sessionId);
  let mutated = false;
  const state = trackFs(b, ({ count }) => {
    if (count === 1 && !mutated) {
      mutated = true;
      agent.session.id = 'p12-a-other-session';
    }
  });
  const result = await b.call('writing_trial_revision', inputFor(b.binding));
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(mutated, true);
  assert.equal(state.reads.length, 1);
  assert.equal(state.readAttempts, 1);
  assert.equal(state.writes, 0);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A13 读服务缺失或异常：固定 read、无动态回声，不毒化下一调用            */
/* ------------------------------------------------------------------ */

test('A13 工作区解析/读取/工作目录异常统一 read、不回显异常，随后调用仍恢复成功', async t => {
  const b = await mainBinding(t);
  const state = trackFs(b);
  const fs = b.host.services.get('fs');
  const before = await snapshot(b.f.root);
  const asksBefore = b.host.asks.length;
  const input = inputFor(b.binding);

  const trackedResolve = fs.resolve;
  fs.resolve = async () => { throw new Error('SECRET_RESOLVE_FAIL'); };
  let result = await b.call('writing_trial_revision', input);
  assert.deepEqual(result, { ok: false, code: 'read' });
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
  assert.equal(state.readAttempts, 0);
  fs.resolve = trackedResolve;

  const trackedRead = fs.readText;
  let thrown = false;
  fs.readText = async (target, ...rest) => {
    if (!thrown) {
      thrown = true;
      throw new Error('SECRET_READ_FAIL');
    }
    return trackedRead(target, ...rest);
  };
  result = await b.call('writing_trial_revision', input);
  assert.deepEqual(result, { ok: false, code: 'read' });
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
  assert.equal(state.reads.length, 0, '首读异常未成功读任何文件');
  const recovered = await b.call('writing_trial_revision', input);
  assert.deepEqual(recovered, removalReport(), '一次读异常不应锁死后续独立调用');
  assert.equal(state.reads.length, 20);
  fs.readText = trackedRead;

  const wd = b.host.services.get('workingDirectory');
  const originalGet = wd.get;
  wd.get = () => { throw new Error('SECRET_ROOT_FAIL'); };
  result = await b.call('writing_trial_revision', input);
  assert.deepEqual(result, { ok: false, code: 'read' });
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
  wd.get = originalGet;

  const text = b.render('writing_trial_revision', { ok: false, code: 'read' });
  assert.match(text, /读取旧章或旧依据时发生异常，未写入。/u);
  assert.equal(text.includes('SECRET'), false);
  assert.deepEqual(await snapshot(b.f.root), before);
  assert.equal(state.writes, 0);
  assert.equal(state.deletes, 0);
  assert.equal(b.host.asks.length, asksBefore);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A14 同稿两卡换卡：首末 B 之间把绑定换成另一张同文同版卡               */
/* ------------------------------------------------------------------ */

test('A14 同稿两卡：首末 B 之间换另一张卡的文件仍整份 stale，不被同文同版冒充', async t => {
  const project = await mainProject(t);
  const rh = createRevisionHost(t, project.f.root);
  const version = await createPreview(rh.call, '试读稿。\n', { previews: 2 });
  assert.equal(version.previewIds.length, 2);
  const bindingA = await bindTrial(rh.call, rh.host, {
    callId: 'p12-a-card-a', select: byCardTail(version.previewIds[0]),
  });
  const bindingB = await bindTrial(rh.call, rh.host, {
    callId: 'p12-a-card-b', select: byCardTail(version.previewIds[1]),
  });
  assert.equal(bindingA.ok, true, JSON.stringify(bindingA));
  assert.equal(bindingB.ok, true, JSON.stringify(bindingB));
  assert.notEqual(bindingA.card.previewId, bindingB.card.previewId);
  assert.notEqual(bindingA.trialTaskId, bindingB.trialTaskId);

  const pathA = bindingPathOf(rh.root, bindingA);
  const pathB = bindingPathOf(rh.root, bindingB);
  let swapped = false;
  const state = trackFs(rh, async ({ rel, count }) => {
    if (!swapped && rel === bindingA.bindingFile && count === 1) {
      swapped = true;
      await swapBindingSource(pathA, pathB);
    }
  });
  const result = await rh.call('writing_trial_revision', {
    trialTaskId: bindingA.trialTaskId,
    chapterOrder: 2,
    quote: 'ALPHA',
    replacement: 'ALPHA',
  });
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(swapped, true);
  assert.equal(state.reads.filter(path => path === bindingA.bindingFile).length, 2,
    '两次 B 都应读取绑定文件，第二次读到换过的卡');
  assert.equal(state.reads.length, 20);
  const swappedRecord = JSON.parse(await readFile(pathA, 'utf8'));
  assert.equal(swappedRecord.card.previewId, bindingB.card.previewId);
  assert.equal(swappedRecord.source.previewId, bindingB.card.previewId);
  assert.equal(rh.host.asks.length, 2);
  assert.equal(rh.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A15 旧章漂移：11 已成功后、第二次 B 前旧章正文变化                    */
/* ------------------------------------------------------------------ */

test('A15 预检成功后第二次 B 前旧章正文漂移：整份 stale、无部分报告、读数仍含已发生的 20 次', async t => {
  const b = await mainBinding(t);
  const targetPath = pathIn(b.root, 'book/2.md');
  let ledgerReads = 0;
  let drifted = false;
  const state = trackFs(b, async ({ rel }) => {
    if (rel !== LEDGER_REL) return;
    ledgerReads += 1;
    if (ledgerReads === 2 && !drifted) {
      drifted = true;
      await writeFile(targetPath, 'ALPHA\nBRAVO\nCHARLIE\nDELTA\nTAMPER\n', 'utf8');
    }
  });
  const result = await b.call('writing_trial_revision', inputFor(b.binding, { replacement: 'ALPHA' }));
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(drifted, true);
  assert.equal(ledgerReads, 2);
  assert.equal(state.reads.length, 20);
  assert.equal(state.reads.filter(path => path === 'book/2.md').length, 4);
  assert.equal(state.writes, 0, '工具自身不得写回；漂移是测试替身在读取间注入');
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A16 索引原文漂移：预检成功后第二次 B 读到索引字节变化，stamp 必须不相符 */
/* ------------------------------------------------------------------ */

test('A16 预检成功后第二次 B 前索引原文变化：stamp 不符整份 stale，不换接不交部分', async t => {
  const b = await mainBinding(t);
  const indexFile = pathIn(b.root, INDEX_REL);
  let ledgerReads = 0;
  let drifted = false;
  const state = trackFs(b, async ({ rel }) => {
    if (rel !== LEDGER_REL) return;
    ledgerReads += 1;
    if (ledgerReads === 2 && !drifted) {
      drifted = true;
      const raw = await readFile(indexFile, 'utf8');
      await writeFile(indexFile, `${raw}\n`, 'utf8');
    }
  });
  const result = await b.call('writing_trial_revision', inputFor(b.binding, { replacement: 'ALPHA' }));
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(drifted, true);
  assert.equal(ledgerReads, 2);
  assert.equal(state.reads.length, 20);
  assert.equal(state.writes, 0);
  assert.equal(b.actorStarts(), 0);
});

/* ------------------------------------------------------------------ */
/* A17 257 章真实文件：只碰目标旧章与前章接点，不扫描全书                 */
/* ------------------------------------------------------------------ */

test('A17 257 章真实工程：改第 100 章只读目标和第 257 章接点，空清单/无台账正确限制', async t => {
  const chapters = {};
  for (let order = 1; order <= 257; order += 1) {
    const file = `${String(order).padStart(3, '0')}.md`;
    chapters[file] = order === 100 ? 'OLD100\n' : order === 257 ? 'TIP257\n' : `FILLER-${String(order)}\n`;
  }
  const { f, index } = await fixtureWithChapters(t, chapters);
  const target = chapterOf(index, 100);
  const predecessor = chapterOf(index, 257);
  assert.notEqual(target.file, predecessor.file);
  const rh = createRevisionHost(t, f.root);
  const version = await createPreview(rh.call, '试读稿。\n', { previews: 1 });
  assert.equal(version.previewIds.length, 1);
  const binding = await bindTrial(rh.call, rh.host, { callId: 'p12-a-257-bind', select: () => true });
  assert.equal(binding.ok, true, JSON.stringify(binding));
  assert.equal(binding.predecessorOrder, 257);
  const state = trackFs(rh);
  const before = await snapshot(f.root);
  const asksBefore = rh.host.asks.length;

  const result = await rh.call('writing_trial_revision', {
    trialTaskId: binding.trialTaskId,
    chapterOrder: 100,
    quote: 'OLD100',
    replacement: 'NEW100',
  });
  assert.deepEqual(result, {
    ok: true,
    order: 100,
    throughOrder: 257,
    editLine: 1,
    changed: true,
    ledger: 'absent',
    sameLineCount: 0,
    items: [],
    reviewOrders: [],
  });
  assert.equal(state.reads.length, 18);
  const chapterReads = state.reads.filter(path => path.startsWith('book/'));
  assert.deepEqual([...new Set(chapterReads)].sort(), [target.file, predecessor.file].sort());
  assert.equal(chapterReads.filter(path => path === target.file).length, 4);
  assert.equal(chapterReads.filter(path => path === predecessor.file).length, 2);
  assert.equal(state.reads.filter(path => path.startsWith('book/')).length, 6);
  const chapterStats = state.statPaths.filter(path => path.startsWith('book/'));
  assert.equal(chapterStats.length, 6);
  assert.ok(chapterStats.every(path => path === target.file || path === predecessor.file));
  assert.equal(state.writes, 0);
  assert.equal(state.deletes, 0);
  assert.deepEqual(await snapshot(f.root), before);
  assert.equal(rh.host.asks.length, asksBefore);
  assert.equal(rh.actorStarts(), 0);

  const text = rh.render('writing_trial_revision', result);
  assert.match(text, /第100章/u);
  assert.match(text, /截至第257章/u);
  assert.match(text, /旧依据台账未配置/u);
  assert.match(text, /本次没有可列出的显式记录（不等于没有风险）/u);
  assert.match(text, /不等于没有文学影响/u);
  assert.equal(text.includes('FILLER-'), false);
  assert.equal(text.includes('OLD100'), false);
  assert.equal(text.includes('NEW100'), false);
});

/* ------------------------------------------------------------------ */
/* A18 无有效绑定 scope：不读任何正文、不问答、不回声                    */
/* ------------------------------------------------------------------ */

test('A18 无有效绑定：固定 scope 两键、零正文读、零问答、无 secret/ID 回声', async t => {
  const { f } = await mainProject(t);
  const rh = createRevisionHost(t, f.root);
  const state = trackFs(rh);
  const before = await snapshot(f.root);
  const asksBefore = rh.host.asks.length;
  const missingId = `trialbind-${'f'.repeat(24)}`;
  const quoteSecret = 'SECRET_SCOPE_QUOTE';
  const replSecret = 'SECRET_SCOPE_REPLACEMENT';
  const result = await rh.call('writing_trial_revision', {
    trialTaskId: missingId,
    chapterOrder: 2,
    quote: quoteSecret,
    replacement: replSecret,
  });
  assert.deepEqual(result, { ok: false, code: 'scope' });
  assert.deepEqual(Object.keys(result), ['ok', 'code']);
  assert.equal(state.readAttempts, 0, '绑定不存在不应读到任何正文或工作记录');
  assert.equal(state.reads.length, 0);
  assert.equal(state.writes, 0);
  assert.equal(state.deletes, 0);
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
  assert.equal(JSON.stringify(result).includes(missingId), false);
  const text = rh.render('writing_trial_revision', result, { trialTaskId: missingId, quote: quoteSecret });
  assert.match(text, /本次试改不在可核对范围内，未写入。/u);
  assert.equal(text.includes('SECRET'), false);
  assert.equal(text.includes(missingId), false);
  assert.deepEqual(await snapshot(f.root), before);
  assert.equal(rh.host.asks.length, asksBefore);
  assert.equal(rh.actorStarts(), 0);
});

test('A19 仅在中间两次预检读取另一份索引也必须拒绝，不漏报人员记录', async t => {
  const b = await mainBinding(t);
  const file = pathIn(b.root, INDEX_REL);
  const original = await readFile(file, 'utf8');
  const altered = { ...JSON.parse(original), knowledgeRecords: [] };
  let changed = false;
  const state = trackFs(b, async ({ count }) => {
    if (count === 7) {
      await writeFile(file, JSON.stringify(altered), 'utf8');
      changed = true;
    }
    if (count === 13) await writeFile(file, original, 'utf8');
  });
  try {
    const result = await b.call('writing_trial_revision', inputFor(b.binding));
    assert.equal(changed, true);
    assert.deepEqual(result, { ok: false, code: 'stale' });
    assert.equal(state.writes, 0);
  } finally {
    await writeFile(file, original, 'utf8');
  }
});

test('A20 文件已解析、尚未取正文时取消，本次零正文读，下一次独立恢复', async t => {
  const b = await mainBinding(t);
  const state = trackFs(b);
  const fs = b.host.services.get('fs');
  const stat = fs.stat.bind(fs);
  const c = new AbortController();
  fs.stat = async (...args) => {
    const found = await stat(...args);
    c.abort();
    return found;
  };
  const result = await b.call('writing_trial_revision', inputFor(b.binding), { signal: c.signal });
  assert.deepEqual(result, { ok: false, code: 'stale' });
  assert.equal(state.readAttempts, 0);
  fs.stat = stat;
  assert.deepEqual(await b.call('writing_trial_revision', inputFor(b.binding)), removalReport());
});

test('A21 读取过程中替换宿主方法，本次仍用入场方法和原接收者', async t => {
  const b = await mainBinding(t);
  const fs = b.host.services.get('fs');
  const read = fs.readText;
  let count = 0;
  fs.readText = async function (...args) {
    assert.equal(this, fs);
    count++;
    fs.readText = async () => { throw new Error('changed'); };
    return read.apply(this, args);
  };
  const result = await b.call('writing_trial_revision', inputFor(b.binding));
  assert.deepEqual(result, removalReport());
  assert.equal(count, 20);
});

test('A22 前章文件读取故障不误报为未选版，失败回包不带原生消息', async t => {
  const b = await mainBinding(t);
  const fs = b.host.services.get('fs');
  const read = fs.readText.bind(fs);
  fs.readText = async (target, ...args) => {
    if (target.targetKey === pathIn(b.root, 'book/4.md')) throw new Error('NOT_FOR_REPORT');
    return read(target, ...args);
  };
  const result = await b.call('writing_trial_revision', inputFor(b.binding));
  assert.deepEqual(result, { ok: false, code: 'read' });
  assert.equal(b.actorStarts(), 0);
});
