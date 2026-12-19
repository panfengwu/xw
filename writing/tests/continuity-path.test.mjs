import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService } from '../dist/application/writing-service.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';

const O = 'writing_opening_trial';
const P = 'writing_trial_progress';
const C = 'writing_trial_chapter';
const CONFIG = {
  openingTrial: true,
  trialProgress: true,
  trialChapter: true,
  formalCard: true,
  omitTools: ['writing_adopt'],
};

const hash = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

async function makeFixture(t, config = CONFIG) {
  const root = await mkdtemp(join(tmpdir(), 'f02-d-path-'));
  const backend = createA1aBackend();
  const hosts = [];
  const fixture = { root, backend, config, host: undefined, agent: undefined };
  const build = () => {
    const host = createA1aHost({ root, backend });
    apply(host.ctx, config);
    hosts.push(host);
    fixture.host = host;
    return host;
  };
  build();
  fixture.restart = build;
  t.after(async () => {
    for (const host of hosts.reverse()) {
      try { await host.dispose(); } catch { /* isolated test cleanup */ }
    }
  });
  return fixture;
}

function call(f, name, action, args = {}) {
  return f.host.call(name, { action, ...args }, f.agent ?? 's1');
}

function answer(f, id, label, partial = false) {
  f.host.answer(req => {
    const q = req.questions[0];
    assert.equal(req.questions.length, 1);
    assert.equal(q.id, id);
    const hits = q.options.filter(option => partial ? option.label.includes(label) : option.label === label);
    assert.equal(hits.length, 1, `问题 ${id} 中应唯一命中 ${label}`);
    return { selected: [hits[0].label] };
  });
}

function cardsOf(f) {
  const view = f.host.services.get('sessionProjections')
    .getProjections((f.agent ?? f.host.agent()).session, ['writingChapterTrial']);
  return Object.values(view.snapshot.values.writingChapterTrial.byTurn).flat();
}

async function opening(f, text = 'FIRST。\n') {
  const d = await call(f, O, 'prepare', { chapterTitle: 'T1', text });
  assert.equal(d.ok, true, JSON.stringify(d));
  const ref = { draftId: d.draftId, revision: d.revision };
  assert.equal((await call(f, O, 'review', { ...ref, verdict: 'pass', summary: 'R', findings: [] })).ok, true);
  assert.equal((await call(f, O, 'preview', ref)).text, text);
  answer(f, 'trial-progress-consent', '记住这本书');
  const remembered = await call(f, P, 'remember');
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  return text;
}

async function freezePreview(f, text, title = 'T2') {
  const draft = await call(f, C, 'freeze', { chapterTitle: title, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const ref = { draftId: draft.draftId };
  assert.equal((await call(f, C, 'read', ref)).text, draft.text);
  assert.equal((await call(f, C, 'review', { ...ref, verdict: 'pass', summary: 'OK', findings: [] })).ok, true);
  const shown = await call(f, C, 'preview', ref);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  return { draft, ref, shown };
}

async function makeRegisteredProject(f, text = 'FIRST。\n') {
  await mkdir(join(f.root, '正文'));
  await writeFile(join(f.root, '正文', '第001章-原点.md'), text);
  const local = createNodeLocalBackend({ root: f.root });
  const service = new WritingService({
    clock: local.clock, ids: local.ids, hasher: local.hasher, author: {},
  });
  const init = await service.initProject(
    { sessionId: 'seed', workspace: local.workspace },
    { title: 'S', branches: [{ id: 'main', title: 'M', dir: '正文' }] },
  );
  assert.equal(init.ok, true, JSON.stringify(init));
  return join(f.root, '正文', '第001章-原点.md');
}

// This is the supplied synthetic numbered scene, embedded so isolated lane
// runs need not read task attachments.
const SCENARIO = {
  format: 1,
  atlas: {
    places: ['X', 'Y', 'Z'],
    roads: [
      { id: 'R1', from: 'X', to: 'Y', days: 2, open: 0, close: 120000 },
      { id: 'R2', from: 'Y', to: 'Z', days: 1, open: 0, close: 120000 },
      { id: 'R3', from: 'X', to: 'Z', days: 8, open: 0, close: 120000 },
    ],
  },
  past: {
    through: 108000,
    initial: { cycles: 0, openings: 0 },
    rules: [
      { id: 'R_BASE', key: 'cycles', delta: 1, first: 360, last: 108000, every: 360, place: 'Z', text: 'CYCLE' },
      {
        id: 'R_GAIN', key: 'openings', delta: 1, first: 360, last: 108000, every: 360, place: 'Z', text: 'GAIN',
        when: { key: 'cycles', min: 297 },
      },
    ],
    facts: [
      { id: 'E1', at: 107996, place: 'X', text: 'PRIVATE_PUBLIC_FRAGMENT EXTRA', readerAt: null },
      { id: 'E2', at: 107999, place: 'Z', text: 'READER_ONLY', readerAt: 108000 },
      { id: 'E3', at: 108001, place: 'Z', text: 'FUTURE', readerAt: null },
      { id: 'E4', at: 108000, place: 'Z', text: 'LOCAL_VISIBLE_02', readerAt: null },
    ],
    notices: [
      { id: 'N1', fact: 'E1', holder: 'P01', to: 'Z', depart: 107996, received: 108000, fragment: 'PUBLIC_FRAGMENT' },
    ],
  },
  cast: [
    {
      id: 'P01', born: 99000,
      stays: [{ place: 'Z', start: 99000, end: 108010 }],
      details: [
        { id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' },
        { id: 'P01-G', at: 108002, kind: 'plan', text: 'NOT_YET_P01' },
      ],
    },
    {
      id: 'P02', born: 99000,
      stays: [{ place: 'Z', start: 99000, end: 108010 }],
      details: [
        { id: 'P02-F', at: 107920, kind: 'feeling', text: 'OWN_P02' },
        { id: 'P02-G', at: 108002, kind: 'plan', text: 'NOT_YET_P02' },
      ],
    },
    {
      id: 'P03', born: 99000,
      stays: [{ place: 'Z', start: 99000, end: 108010 }],
      details: [
        { id: 'P03-F', at: 107920, kind: 'feeling', text: 'OWN_P03' },
        { id: 'P03-G', at: 108002, kind: 'plan', text: 'NOT_YET_P03' },
      ],
    },
  ],
  author: {
    protagonist: 'P01',
    locked: ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES'],
    delegated: ['RANK'],
    reserved: ['QUESTION_HEIR'],
  },
  exchange: {
    through: 108000,
    place: 'Z',
    people: ['P01', 'P02', 'P03'],
    reach: [
      { from: 'P01', to: 'P02', sight: true, hearing: 'clear' },
      { from: 'P01', to: 'P03', sight: false, hearing: 'partial' },
    ],
  },
};

function installActors(f, responses) {
  const counts = { presetResolve: 0, registered: 0, calls: 0 };
  const calls = [];
  let seq = 0;
  f.host.services.set('agentPresets', {
    async resolve(id) { counts.presetResolve += 1; return { id }; },
    async readDocument(id) { return { agentPreset: id, content: actorPresetDocument() }; },
    async register() { counts.registered += 1; return async () => undefined; },
  });
  f.host.services.set('llm', { async resolveCallConfig(config) { return { ...config }; } });
  f.host.services.set('subagents', {
    getProvider(name) {
      if (name !== 'spawn') return undefined;
      return {
        name: 'spawn',
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
        inheritsParentContext: false,
      };
    },
    async startActivation(spec) {
      counts.calls += 1;
      const label = spec.label ?? '';
      const actor = label.startsWith('人物演员·') ? label.slice('人物演员·'.length) : '';
      const prompt = spec.prompt?.[0]?.text ?? '';
      calls.push({ actor, prompt });
      markActorObserved(spec.childId, ['structured_output']);
      seq += 1;
      const plan = responses[actor];
      const raw = Array.isArray(plan) ? plan.shift() : plan;
      return {
        childId: spec.childId,
        name: 'actor-child',
        messageId: `message-${String(seq)}`,
        result: Promise.resolve({ stopReason: 'completed', structured: raw ?? { outcome: 'silent', text: '' } }),
        async dispose() {},
      };
    },
  });
  const agent = f.host.agent('s1', f.root);
  agent.session.requestHeader = () => ({ config: { provider: 'fake-provider', model: 'fake-model' } });
  agent.options = { provider: 'fake-provider', model: 'fake-model' };
  f.agent = agent;
  return { counts, calls };
}

let clientLoadCount = 0;
async function loadChapterSlot() {
  const captured = {};
  globalThis.window = { __ModuleLoader__: { load: spec => { captured.spec = spec; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('chapter-path-test', String(++clientLoadCount));
    await import(url);
  } finally {
    delete globalThis.window;
  }
  assert.ok(captured.spec, 'client.js 必须注册模块工厂');
  const react = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } };
    },
  };
  const plugin = captured.spec.factory(name => name === 'react' ? react : undefined);
  const registered = new Map();
  plugin.apply({
    inject: () => undefined,
    slots: {
      inject: (_name, callback) => callback(),
      register: (spec, component) => {
        registered.set(spec.id, component);
        return () => undefined;
      },
    },
  });
  return { plugin, registered };
}

function nodesOf(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  for (const child of node.props?.children ?? []) nodesOf(child, predicate, out);
  return out;
}

test('D-01 普通三开关与 omit 才是唯一新增入口', async t => {
  const full = await makeFixture(t);
  const off = await makeFixture(t, { ...CONFIG, trialChapter: false });
  assert.equal(full.host.registered.has(C), true);
  assert.equal(off.host.registered.has(C), false);
  assert.deepEqual([...full.host.registered.keys()].filter(key => !off.host.registered.has(key)), [C]);
  for (const [label, config] of [
    ['stage', { ...CONFIG, stageTrialOnly: true }],
    ['opening off', { ...CONFIG, openingTrial: false }],
    ['progress off', { ...CONFIG, trialProgress: false }],
    ['omit progress', { ...CONFIG, omitTools: ['writing_adopt', 'writing_trial_progress'] }],
    ['omit opening', { ...CONFIG, omitTools: ['writing_adopt', 'writing_opening_trial'] }],
    ['omit chapter', { ...CONFIG, omitTools: ['writing_adopt', C] }],
  ]) {
    const f = await makeFixture(t, config);
    assert.equal(f.host.registered.has(C), false, label);
  }
});

test('D-02 严格参数白名单、子代理拒绝与无 book 不留记录', async t => {
  const f = await makeFixture(t);
  const before = await readdir(f.root);
  for (const key of ['parent', 'bookId', 'revision', 'selected', 'permission', 'confirmed', 'source', 'text']) {
    await assert.rejects(() => call(f, C, 'start', { [key]: 'NOT_A_HOST' }), `start 不应接受 ${key}`);
  }
  await assert.rejects(() => call(f, C, 'choose', { draftId: 'NOT_A_CHOICE' }));
  await assert.rejects(() => call(f, C, 'freeze', { chapterTitle: 'T2', text: '候选', parent: 'V1' }));
  assert.equal(f.backend.opens.count, 0, '非法参数不得打开存储');
  assert.equal(f.host.asks.length, 0);
  const sub = { id: 'child-1', session: { id: 'child-1', header: { cwd: f.root, origin: 'subagent' } } };
  const declined = await f.host.call(C, { action: 'start' }, sub);
  assert.equal(declined.ok, false);
  assert.equal(declined.code, 'trial_progress_declined');
  assert.equal(f.host.asks.length, 0);
  const missing = await call(f, C, 'start');
  assert.equal(missing.ok, false);
  assert.deepEqual(Object.keys(missing).sort(), ['code', 'message', 'ok']);
  assert.equal(missing.code, 'trial_progress_missing');
  assert.equal(f.host.asks.length, 0);
  assert.deepEqual(await readdir(f.root), before);
});

test('D-03 无资料主流程、start 重放保候选、投影与换宿主继续', async t => {
  const f = await makeFixture(t);
  const first = await opening(f);
  const one = await call(f, C, 'start');
  const oneAgain = await call(f, C, 'start');
  assert.equal(one.ok, true);
  assert.equal(one.text, first);
  assert.equal(one.nextOrder, 2);
  assert.equal(one.material, null);
  assert.equal(oneAgain.text, first);
  const b = `乙_B02_${randomUUID()}。\n\nB-END。\n`;
  const other = `甲_A02_${randomUUID()}。\n`;
  await freezePreview(f, b);
  await freezePreview(f, other);
  assert.deepEqual(cardsOf(f).map(row => row.text), [b, other]);
  assert.equal((await call(f, P, 'resume')).text, first);
  answer(f, 'trial-chapter-pick', '乙_B02', true);
  const chosen = await call(f, C, 'choose');
  assert.equal(chosen.order, 2);
  assert.equal(chosen.revision, hash(b));
  assert.equal(f.host.asks.length, 2, '首章许可一次，推进只问一次');
  assert.deepEqual([...f.backend.domains.keys()], [P]);
  assert.equal(f.backend.rowsOf(P).size, 1);
  assert.equal(JSON.stringify([...f.backend.rowsOf(P)]).includes('甲_A02'), false);
  f.restart();
  const resumed = await call(f, P, 'resume');
  const started = await call(f, C, 'start');
  assert.equal(resumed.text, b);
  assert.equal(started.text, b);
  assert.equal(started.order, 2);
  assert.equal(started.nextOrder, 3);
  for (const [name, action, value] of [[P, 'resume', resumed], [C, 'start', started]]) {
    const rendered = f.host.registered.get(name).output.render({ action }, value).map(x => x.text ?? '').join('');
    assert.ok(rendered.includes(b));
    assert.equal(rendered.includes('甲_A02'), false);
  }
  await freezePreview(f, 'THIRD。\n', 'T3');
  assert.equal(f.host.asks.length, 0);
  assert.equal((await call(f, P, 'resume')).text, b);
  assert.deepEqual(await readdir(f.root), []);
});

test('D-04 续章只读卡按 turn 投影、逐字显示且没有采用动作', async t => {
  const { registered } = await loadChapterSlot();
  const component = registered.get('@local/dsh-writing:chapter-trial');
  assert.equal(typeof component, 'function');
  const row = {
    callId: 'call-ch',
    draftId: 'draft-ch',
    chapterTitle: '回窑',
    order: 2,
    text: '第一段。\r\n\r\n  第二段。  ',
    revision: hash('第一段。\r\n\r\n  第二段。  '),
  };
  const view = { byTurn: { 2: [row] } };
  const props = turn => ({
    turn: { turn },
    useProjection: (key, select) => {
      assert.equal(key, 'writingChapterTrial');
      return select(view);
    },
  });
  const tree = component(props(2));
  const cards = nodesOf(tree, node => node.props?.['data-chapter-trial'] === 'preview');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].props['data-chapter-trial-draft-id'], 'draft-ch');
  assert.equal(cards[0].props['data-chapter-trial-order'], 2);
  const text = nodesOf(tree, node => node.type === 'pre').map(node => node.props.children.join('')).join('');
  assert.equal(text, row.text);
  assert.equal(nodesOf(tree, node => node.type === 'button').length, 0);
  assert.equal(component(props(3)), null);
  assert.equal(component({ turn: { turn: 2 }, useProjection: () => undefined }), null);
});

test('D-05 取消后同一动作仍拒绝、新动作可重新单选，取消不写', async t => {
  const f = await makeFixture(t);
  await opening(f);
  await call(f, C, 'start');
  const b = `乙_B02_${randomUUID()}。\n`;
  await freezePreview(f, b);
  const definition = f.host.registered.get(C);
  const agent = f.host.agent('s1', f.root);
  const rawChoose = callId => definition.execute(
    { action: 'choose' },
    { agent, signal: new AbortController().signal, callId },
  );
  const before = f.host.asks.length;
  answer(f, 'trial-chapter-pick', '取消');
  const cancelled = await rawChoose('same-choice-call');
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, 'trial_progress_declined');
  assert.equal(f.host.asks.length, before + 1);
  const replay = await rawChoose('same-choice-call');
  assert.deepEqual(replay, cancelled);
  assert.equal(f.host.asks.length, before + 1, '同一调用重放不得再次询问');
  assert.equal((await call(f, P, 'resume')).text, 'FIRST。\n');
  answer(f, 'trial-chapter-pick', '乙_B02', true);
  const chosen = await call(f, C, 'choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  assert.equal(f.host.asks.length, before + 2, '新的显式动作才重新询问一次');
  assert.equal((await call(f, P, 'resume')).text, b);
});

test('D-06 当前记录损坏或漂移立即失效，不写也不继续展示', async t => {
  const f = await makeFixture(t);
  await opening(f);
  await call(f, C, 'start');
  const [bookId] = [...f.backend.rowsOf(P).keys()];
  f.backend.corruptRow(P, bookId, row => { row.selected.text = '篡改后的正文。\n'; });
  const asksBefore = f.host.asks.length;
  const frozen = await call(f, C, 'freeze', { chapterTitle: 'T2', text: '候选。\n' });
  assert.equal(frozen.ok, false);
  assert.equal(frozen.code, 'trial_progress_stale');
  const restart = await call(f, C, 'start');
  assert.equal(restart.ok, false);
  assert.equal(restart.code, 'trial_progress_stale');
  assert.equal(f.host.asks.length, asksBefore);
  assert.equal(f.backend.rowsOf(P).size, 1);
});

test('D-07 冻结按 normalizeDraftText 保留原文，同文异稿按标签区分来源', async t => {
  const f = await makeFixture(t);
  await opening(f);
  await call(f, C, 'start');
  const first = await call(f, C, 'freeze', { chapterTitle: '同文甲', text: '同样。\r\n' });
  assert.equal(first.text, '同样。\n');
  assert.equal(first.revision, hash('同样。\n'));
  assert.equal((await call(f, C, 'read', { draftId: first.draftId })).text, '同样。\n');
  assert.equal((await call(f, C, 'review', { draftId: first.draftId, verdict: 'pass', summary: 'OK', findings: [] })).ok, true);
  assert.equal((await call(f, C, 'preview', { draftId: first.draftId })).ok, true);
  const second = await call(f, C, 'freeze', { chapterTitle: '同文乙', text: '同样。\n' });
  assert.equal(second.revision, first.revision);
  await call(f, C, 'read', { draftId: second.draftId });
  await call(f, C, 'review', { draftId: second.draftId, verdict: 'pass', summary: 'OK', findings: [] });
  await call(f, C, 'preview', { draftId: second.draftId });
  answer(f, 'trial-chapter-pick', '同文乙', true);
  const chosen = await call(f, C, 'choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.chapterTitle, '同文乙');
  assert.equal(chosen.revision, first.revision);
  assert.equal((await call(f, P, 'resume')).text, '同样。\n');
});

test('D-08 绑定资料只给有限主笔字段，漂移与重绑都不篡改稿件', async t => {
  const f = await makeFixture(t);
  const first = await opening(f);
  assert.equal((await call(f, C, 'start')).material, null);
  const source = structuredClone(SCENARIO);
  const path = join(f.root, '试读场景.json');
  await writeFile(path, JSON.stringify(source));
  answer(f, 'trial-chapter-source', '绑定本书资料');
  const attached = await call(f, C, 'attach');
  assert.equal(attached.attached, true);
  const sourceQuestion = f.host.asks.at(-1).questions[0];
  assert.equal(sourceQuestion.id, 'trial-chapter-source');
  assert.deepEqual(sourceQuestion.options.map(item => item.label), ['绑定本书资料', '取消']);
  const asked = JSON.stringify(sourceQuestion);
  for (const secret of ['OWN_P0', 'NOT_YET', 'PRIVATE_PUBLIC', 'PUBLIC_FRAGMENT', 'SECRET', hash('x')]) {
    assert.equal(asked.includes(secret), false);
  }
  const start = await call(f, C, 'start');
  assert.equal(start.material.protagonist, 'P01');
  assert.ok(start.material.local.length <= 8);
  assert.ok(start.material.local.some(item => item.text === 'LOCAL_VISIBLE_02'));
  assert.equal(start.material.partial, true);
  const rendered = f.host.registered.get(C).output.render({ action: 'start' }, start)
    .map(block => block.text ?? '').join('');
  for (const leaked of ['OWN_P0', 'NOT_YET', 'PUBLIC_FRAGMENT', 'PRIVATE_PUBLIC', 'NEVER_SEND', '"requests"', '"lives"']) {
    assert.equal((JSON.stringify(start) + rendered).includes(leaked), false, leaked);
  }
  const askCount = f.host.asks.length;
  assert.equal((await call(f, C, 'attach')).code, 'trial_progress_conflict');
  assert.equal(f.host.asks.length, askCount, '已有 pin 不重新询问或重绑');
  source.author.protagonist = 'P02';
  await writeFile(path, JSON.stringify(source));
  const drift = await call(f, C, 'start');
  assert.equal(drift.ok, false);
  assert.equal((await call(f, P, 'resume')).text, first);
  assert.deepEqual(await readdir(f.root), ['试读场景.json']);
});

test('D-09 无资料或无授权时不派发演员；拒绝取消零调用', async t => {
  const f = await makeFixture(t);
  await opening(f);
  await call(f, C, 'start');
  const asksBeforeNoMaterial = f.host.asks.length;
  const noMaterial = await call(f, C, 'rehearse');
  assert.equal(noMaterial.ok, false);
  assert.equal(f.host.asks.length, asksBeforeNoMaterial);
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(SCENARIO));
  answer(f, 'trial-chapter-source', '绑定本书资料');
  await call(f, C, 'attach');
  const { counts } = installActors(f, {
    P01: { outcome: 'silent', text: '' }, P02: { outcome: 'silent', text: '' }, P03: { outcome: 'silent', text: '' },
  });
  assert.equal((await call(f, C, 'start')).ok, true);
  answer(f, 'trial-chapter-actors', '取消');
  const denied = await call(f, C, 'rehearse');
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'trial_progress_declined');
  assert.equal(counts.presetResolve, 0, '未授权不得创建或解析演员预设');
  assert.equal(counts.calls, 0, '未授权不得调用运行端');
});

test('D-10 两拍真实组合：公开候选、拒绝无据 retain、选中稿实收继承', async t => {
  const f = await makeFixture(t);
  const first = await opening(f);
  await call(f, C, 'start');
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(SCENARIO));
  answer(f, 'trial-chapter-source', '绑定本书资料');
  await call(f, C, 'attach');
  const { counts, calls } = installActors(f, {
    P01: [{ outcome: 'speak', text: '灯在井边', privateNote: 'SECRET_NOTE' }, { outcome: 'silent', text: '' }],
    P02: [{ outcome: 'silent', text: '' }, { outcome: 'speak', text: '我听见灯在井边。' }],
    P03: [{ outcome: 'silent', text: '' }, { outcome: 'silent', text: '' }],
  });
  assert.equal((await call(f, C, 'start')).ok, true);
  answer(f, 'trial-chapter-actors', '允许本场试演');
  const firstBeat = await call(f, C, 'rehearse');
  assert.equal(firstBeat.ok, true, JSON.stringify(firstBeat));
  assert.equal(counts.calls, 3);
  assert.equal(JSON.stringify(firstBeat).includes('SECRET_NOTE'), false);
  const p01 = firstBeat.rows.find(row => row.actor === 'P01' && row.ref !== undefined);
  assert.ok(p01, '第一拍应有 P01 公开候选');
  assert.deepEqual(firstBeat.retainable, []);
  const beforeRespond = await call(f, C, 'freeze', {
    chapterTitle: 'T2', text: '第2章。\n灯在井边\n尾。\n', retain: [p01.ref],
  });
  assert.equal(beforeRespond.ok, false, '第一拍不能直接 retain');
  const secondBeat = await call(f, C, 'respond', {
    selected: [p01.ref],
    deliveries: [{
      ref: p01.ref, to: 'P02', channel: 'heard', fragment: p01.text, recognized: true,
    }],
  });
  assert.equal(secondBeat.ok, true, JSON.stringify(secondBeat));
  assert.deepEqual(secondBeat.retainable, [p01.ref]);
  assert.equal(secondBeat.rows.find(row => row.actor === 'P02').outcome, 'speak');
  assert.equal(calls.length, 6);
  assert.equal(calls.find(item => item.actor === 'P02' && item.prompt.includes('灯在井边')) !== undefined, true);
  assert.equal(calls.some(item => item.actor === 'P03' && item.prompt.includes('灯在井边')), false);
  const text = '第2章。\n灯在井边\n尾。\n';
  const retained = await call(f, C, 'freeze', { chapterTitle: 'T2', text, retain: [p01.ref] });
  assert.equal(retained.ok, true, JSON.stringify(retained));
  assert.equal(retained.text, text);
  await call(f, C, 'read', { draftId: retained.draftId });
  await call(f, C, 'review', { draftId: retained.draftId, verdict: 'pass', summary: 'OK', findings: [] });
  await call(f, C, 'preview', { draftId: retained.draftId });
  answer(f, 'trial-chapter-pick', '灯在井边', true);
  const chosen = await call(f, C, 'choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  const [record] = [...f.backend.rowsOf(P).values()];
  assert.deepEqual(record.carry, [
    { holder: 'P01', kind: 'said', fragment: '灯在井边', offset: 5 },
    { holder: 'P02', kind: 'heard', fragment: '灯在井边', offset: 5, recognizedFrom: 'P01' },
  ]);
  assert.equal((await call(f, P, 'resume')).text, text);
  const next = await call(f, C, 'start');
  assert.equal(next.text, text);
  assert.equal(next.nextOrder, 3);
  assert.equal(next.material.protagonist, 'P01');
  assert.notEqual(next.text, first);
});

test('D-11 已登记正式接点另起试读，推进后重开两入口一致且正式前章不变', async t => {
  const f = await makeFixture(t);
  const file = await makeRegisteredProject(f, 'FIRST。\n');
  const index = join(f.root, '.writing', 'project.json');
  const beforeIndex = await readFile(index, 'utf8');
  const beforeFile = await readFile(file, 'utf8');
  answer(f, 'trial-chapter-formal', '从这里试读');
  const formal = await call(f, C, 'from_formal');
  assert.equal(formal.ok, true, JSON.stringify(formal));
  assert.equal(formal.order, 1);
  assert.equal((await call(f, C, 'start')).text, 'FIRST。\n');
  const b = '乙_B02。\n';
  await freezePreview(f, b);
  answer(f, 'trial-chapter-pick', '乙_B02', true);
  assert.equal((await call(f, C, 'choose')).order, 2);
  f.restart();
  assert.equal((await call(f, P, 'resume')).text, b);
  const again = await call(f, C, 'start');
  assert.equal(again.text, b);
  assert.equal(again.nextOrder, 3);
  assert.equal(await readFile(index, 'utf8'), beforeIndex);
  assert.equal(await readFile(file, 'utf8'), beforeFile);
  const formalBegin = await f.host.call('writing_begin', {}, f.agent ?? 's1');
  assert.equal(formalBegin.predecessor.text, 'FIRST。\n');
  assert.equal(await readFile(index, 'utf8'), beforeIndex);
  assert.equal(await readFile(file, 'utf8'), beforeFile);
});

test('D-12 等待单选期间被清除，迟到回答不得推进或复活进度', async t => {
  const f = await makeFixture(t);
  const first = await opening(f);
  await call(f, C, 'start');
  const b = '乙_B02。\n';
  await freezePreview(f, b);
  let forgetResult;
  f.host.answer(async req => {
    const q = req.questions[0];
    assert.equal(q.id, 'trial-chapter-pick');
    const target = q.options.find(option => option.label.includes('乙_B02'));
    assert.ok(target);
    answer(f, 'trial-progress-forget', '清除本书进度');
    const forgotten = await f.host.call(P, { action: 'forget' }, f.agent ?? 's1');
    forgetResult = forgotten;
    return { selected: [target.label] };
  });
  const late = await call(f, C, 'choose');
  assert.equal(forgetResult?.ok, true, `等待期间清除应完成：${JSON.stringify(forgetResult)}`);
  assert.equal(late.ok, false);
  assert.equal(f.backend.rowsOf(P).size, 0);
  f.restart();
  for (const [name, action] of [[P, 'resume'], [C, 'start']]) {
    const result = await call(f, name, action);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'trial_progress_missing');
  }
  assert.equal(f.host.asks.length, 0);
  assert.equal(await readFile(join(f.root, '试读场景.json'), 'utf8').catch(() => 'absent'), 'absent');
  assert.equal(first, 'FIRST。\n');
});

test('D-13 已登记正式锚漂移后拒绝读取当前稿与继续冻结', async t => {
  const f = await makeFixture(t);
  const file = await makeRegisteredProject(f, 'FIRST。\n');
  answer(f, 'trial-chapter-formal', '从这里试读');
  assert.equal((await call(f, C, 'from_formal')).ok, true);
  assert.equal((await call(f, C, 'start')).ok, true);
  await writeFile(file, '改过的正式首章。\n');
  const reads = await call(f, C, 'start');
  assert.equal(reads.ok, false);
  assert.equal(reads.code, 'trial_progress_stale');
  const frozen = await call(f, C, 'freeze', { chapterTitle: 'T2', text: '候选。\n' });
  assert.equal(frozen.ok, false);
  const resumed = await call(f, P, 'resume');
  assert.equal(resumed.ok, false);
});

test('D-14 原始记录升级仍是一个 book 安全键，attach/advance 不产生第二份进度', async t => {
  const f = await makeFixture(t);
  await opening(f);
  const [bookId] = [...f.backend.rowsOf(P).keys()];
  await call(f, C, 'start');
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(SCENARIO));
  answer(f, 'trial-chapter-source', '绑定本书资料');
  assert.equal((await call(f, C, 'attach')).ok, true);
  assert.equal((await call(f, C, 'start')).material.protagonist, 'P01');
  await freezePreview(f, '乙_B02。\n');
  answer(f, 'trial-chapter-pick', '乙_B02', true);
  assert.equal((await call(f, C, 'choose')).ok, true);
  assert.deepEqual([...f.backend.domains.keys()], [P]);
  assert.deepEqual([...f.backend.rowsOf(P).keys()], [bookId]);
  const row = f.backend.rowsOf(P).get(bookId);
  assert.equal(row.recordVersion, 2);
  assert.equal(row.revisionCount, 3);
  assert.equal(row.grantedAtIso !== undefined, true);
});

test('D-15 单次动作自己的 signal 在等待中中止即 declined，不沿用 start 的旧信号', async t => {
  const f = await makeFixture(t);
  const first = await opening(f);
  await call(f, C, 'start');
  await freezePreview(f, '乙_B02。\n');
  const definition = f.host.registered.get(C);
  const agent = f.host.agent('s1', f.root);
  const controller = new AbortController();
  f.host.answer(req => {
    const q = req.questions[0];
    assert.equal(q.id, 'trial-chapter-pick');
    const target = q.options.find(option => option.label.includes('乙_B02'));
    assert.ok(target);
    controller.abort();
    return { selected: [target.label] };
  });
  const result = await definition.execute(
    { action: 'choose' },
    { agent, signal: controller.signal, callId: 'per-call-abort-choice' },
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'trial_progress_declined');
  assert.equal((await call(f, P, 'resume')).text, first);
  assert.equal((await call(f, C, 'start')).text, first);
});
