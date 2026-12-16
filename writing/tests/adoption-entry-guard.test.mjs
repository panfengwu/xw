/**
 * 采用入口边界：阻断稿只能试读不能生成计划；新冻结/重新审核/更新试稿后旧卡不可再提，
 * 客户端也不显示可点击的「采用」；正常首次采用仍通过。
 *
 * 不安装、不重启真实 DSH；使用 Node 本地工作区、正式卡片 kind 与客户端 slot 选择逻辑。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createNodeLocalBackend } from '../dist/adapters/node-local/workspace.js';
import { WritingService, createCardActionAuthorization } from '../dist/index.js';
import { FORMAL_ACTION, selectFormalSlot as hostSelect } from '../dist/adapters/desktop/formal-card.js';
import { createProbeChainRuntime, createProbeChainProjection, installFormalCard } from '../dist/adapters/desktop/tools.js';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
let tick = 0;
const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();
const author = {
  async choosePredecessor() { return { kind: 'declined', reason: 'unused' }; },
  async confirmAdoption() { return { kind: 'declined', reason: 'unused' }; },
};
const serviceFor = ws => new WritingService({
  author,
  clock: { nowIso: now },
  ids: (() => { let n = 0; return { next: prefix => `${prefix}-${++n}` }; })(),
  hasher: { sha256: async text => sha(text) },
});

async function setup(t, { blocked = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-entry-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  await mkdir(join(root, '正文'), { recursive: true });
  await writeFile(join(root, '正文', '前章.md'), '他推开门，门外没有人。', 'utf8');
  const backend = createNodeLocalBackend({ root });
  const service = serviceFor(backend.workspace);
  const ctx = { sessionId: 'session-entry', workspace: backend.workspace };
  await service.initProject(ctx, { title: '入口边界', branches: [{ id: 'main', title: '主线', dir: '正文' }] });
  const begun = await service.begin(ctx, {});
  const draft = await service.freezeDraft(ctx, { continuationId: begun.continuationId, text: '他推开门，门外没有人。' });
  const review = await service.reviewDraft(ctx, {
    continuationId: begun.continuationId, draftId: draft.draftId,
    verdict: blocked ? 'blocked' : 'pass',
    summary: blocked ? '有阻断。' : '通读。',
    findings: blocked ? [{ severity: 'blocking', quote: '他推开门', note: '动作主体不明' }] : [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  return { root, service, ctx, begun, draft, review };
}

function wirePreview(fixture, preview) {
  return {
    previewId: preview.previewId,
    sessionId: fixture.ctx.sessionId,
    continuationId: fixture.begun.continuationId,
    draftId: preview.draftId,
    reviewId: preview.reviewId,
    textSha256: preview.draftTextSha256,
    text: preview.text,
    projectDir: '.',
    ...(preview.plan === undefined ? {} : { plan: preview.plan }),
  };
}

const cardsFor = previewId => ({
  proposals: { c1: { callId: 'c1', action: FORMAL_ACTION, details: { previewId } } },
  decisions: {},
});

const proposalFor = previewId => ({ callId: 'c1', action: FORMAL_ACTION, details: { previewId } });

let loadCount = 0;
async function loadClient() {
  const captured = { spec: undefined };
  globalThis.window = { __ModuleLoader__: { load: spec => { captured.spec = spec; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('adoption-entry-test', String(++loadCount));
    await import(url);
  } finally {
    delete globalThis.window;
  }
  let hookIndex = 0;
  const store = [];
  const refs = [];
  const effectDeps = [];
  const react = {
    createElement(type, props, ...children) { return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } }; },
    useState(initial) {
      const index = hookIndex++;
      if (!(index in store)) store[index] = initial;
      return [store[index], value => { store[index] = typeof value === 'function' ? value(store[index]) : value; }];
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!(index in refs)) refs[index] = { current: initial };
      return refs[index];
    },
    useEffect(callback, deps) {
      const index = hookIndex++;
      const previous = effectDeps[index];
      const changed = deps === undefined || previous === undefined
        || deps.length !== previous.length || deps.some((value, at) => !Object.is(value, previous[at]));
      if (!changed) return undefined;
      effectDeps[index] = deps;
      const cleanup = callback();
      return typeof cleanup === 'function' ? cleanup : undefined;
    },
  };
  const plugin = captured.spec.factory(name => name === 'react' ? react : undefined);
  return {
    plugin,
    resetHooks() { hookIndex = 0; },
  };
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node === 'object' && node.props) return textOf(node.props.children);
  return '';
}
function buttonsOf(node, out = []) {
  if (Array.isArray(node)) { for (const child of node) buttonsOf(child, out); return out; }
  if (node !== null && typeof node === 'object' && node.props) {
    if (node.props['data-formal-adopt'] === 'verify' || node.props['data-formal-adopt'] === 'recover') out.push(node);
    buttonsOf(node.props.children, out);
  }
  return out;
}

function guardFor(runtime) {
  const guards = [];
  const ctx = {
    tools: {
      register() { return () => {}; },
      definitions() { return []; },
      restrict() { return () => {}; },
      guard(fn) { guards.push(fn); return () => {}; },
    },
    get(name) {
      return name === 'actionCards'
        ? { register() { return () => {}; }, record() {}, view() { return { decisions: {} }; } }
        : undefined;
    },
    effect(fn) { fn(); },
  };
  installFormalCard(ctx, runtime);
  assert.equal(guards.length, 1);
  return guards[0];
}

const guardExec = (previewId, sessionId = 'session-entry') => ({
  name: 'propose_action',
  arguments: { action: FORMAL_ACTION, details: { previewId } },
  agent: { session: { id: sessionId } },
});

test('审核阻断的稿可试读，但不能生成可采用计划', async t => {
  const fixture = await setup(t, { blocked: true });
  const blockedPlan = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId,
    draftId: fixture.draft.draftId,
    chapterTitle: '门外的风',
    stateChanges: [],
  });
  assert.equal(blockedPlan.ok, false, JSON.stringify(blockedPlan));
  assert.equal(blockedPlan.code, 'review_blocked');
  const previewOnly = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId,
    draftId: fixture.draft.draftId,
  });
  assert.equal(previewOnly.ok, true, JSON.stringify(previewOnly));
  assert.equal(previewOnly.plan, undefined);

  const { plugin } = await loadClient();
  const items = plugin.selectFormalSlot({ proposals: {}, decisions: {} }, { previews: [wirePreview(fixture, previewOnly)] });
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'preview');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? { proposals: {}, decisions: {} } : { previews: [wirePreview(fixture, previewOnly)] } })).length, 0);
});

test('冻结新版后旧计划卡不可提，客户端不显示采用按钮', async t => {
  const fixture = await setup(t);
  const p1 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const v2 = await fixture.service.freezeDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, text: '他推开门，门外没有人。改。',
  });
  const previews = { previews: [wirePreview(fixture, p1)], latestDrafts: [{ continuationId: fixture.begun.continuationId, draftId: v2.draftId }] };
  const host = hostSelect(cardsFor(p1.previewId), previews);
  assert.equal(host[0].status, 'none');
  const { plugin } = await loadClient();
  const client = plugin.selectFormalSlot(cardsFor(p1.previewId), previews);
  assert.equal(client[0].status, 'none');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? cardsFor(p1.previewId) : previews })).length, 0);

  const runtime = createProbeChainRuntime(true);
  runtime.record(wirePreview(fixture, p1));
  runtime.noteDraft(fixture.ctx.sessionId, fixture.begun.continuationId, v2.draftId);
  const guard = guardFor(runtime);
  assert.match(String(guard(guardExec(p1.previewId))), /草稿|新版本/u);
});

test('重新审核后旧计划卡不可提，客户端不显示采用按钮', async t => {
  const fixture = await setup(t);
  const p1 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const review2 = await fixture.service.reviewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    verdict: 'pass', summary: '重新通读。', findings: [],
  });
  const previews = {
    previews: [wirePreview(fixture, p1)],
    latestReviews: [{ continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId, reviewId: review2.reviewId }],
  };
  const host = hostSelect(cardsFor(p1.previewId), previews);
  assert.equal(host[0].status, 'none');
  const { plugin } = await loadClient();
  assert.equal(plugin.selectFormalSlot(cardsFor(p1.previewId), previews)[0].status, 'none');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? cardsFor(p1.previewId) : previews })).length, 0);

  const runtime = createProbeChainRuntime(true);
  runtime.record(wirePreview(fixture, p1));
  runtime.noteReview(fixture.ctx.sessionId, fixture.begun.continuationId, fixture.draft.draftId, review2.reviewId);
  const guard = guardFor(runtime);
  assert.match(String(guard(guardExec(p1.previewId))), /审核|新卡/u);
});

test('生成更新试稿后旧计划卡不可提，客户端不显示采用按钮', async t => {
  const fixture = await setup(t);
  const p1 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const p2 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
  });
  const previews = { previews: [wirePreview(fixture, p1), wirePreview(fixture, p2)] };
  const host = hostSelect(cardsFor(p1.previewId), previews);
  assert.equal(host[0].status, 'none');
  const { plugin } = await loadClient();
  assert.equal(plugin.selectFormalSlot(cardsFor(p1.previewId), previews)[0].status, 'none');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? cardsFor(p1.previewId) : previews })).length, 0);

  const runtime = createProbeChainRuntime(true);
  runtime.record(wirePreview(fixture, p1));
  runtime.record(wirePreview(fixture, p2));
  const guard = guardFor(runtime);
  assert.match(String(guard(guardExec(p1.previewId))), /试稿|新卡/u);
});

test('跨会话 B 冻结新版：更新后的 A 投影不显示采用，Host 拒绝旧卡', async t => {
  const fixture = await setup(t);
  const p1 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const bCtx = { ...fixture.ctx, sessionId: 'session-B' };
  const v2 = await fixture.service.freezeDraft(bCtx, {
    continuationId: fixture.begun.continuationId, text: '他推开门，门外没有人。B 的新版。',
  });
  assert.equal(v2.ok, true, JSON.stringify(v2));

  const runtime = createProbeChainRuntime(true);
  runtime.record(wirePreview(fixture, p1));
  runtime.noteDraft('session-B', fixture.begun.continuationId, v2.draftId);
  const previews = {
    previews: [wirePreview(fixture, p1)],
    latestDrafts: runtime.listDrafts(),
    latestReviews: runtime.listReviews(),
  };
  const { plugin } = await loadClient();
  assert.equal(plugin.selectFormalSlot(cardsFor(p1.previewId), previews)[0].status, 'none');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? cardsFor(p1.previewId) : previews })).length, 0);

  const guard = guardFor(runtime);
  assert.match(String(guard(guardExec(p1.previewId))), /草稿|新版本/u);
  assert.match(String(guard(guardExec(p1.previewId))), /草稿|新版本/u, '再次提同一旧卡仍应被拒');
});

test('跨会话 B 重新审核：更新后的 A 投影不显示采用，Host 拒绝旧卡', async t => {
  const fixture = await setup(t);
  const p1 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const bCtx = { ...fixture.ctx, sessionId: 'session-B' };
  const review2 = await fixture.service.reviewDraft(bCtx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    verdict: 'pass', summary: 'B 重新通读。', findings: [],
  });
  assert.equal(review2.ok, true, JSON.stringify(review2));

  const runtime = createProbeChainRuntime(true);
  runtime.record(wirePreview(fixture, p1));
  runtime.noteReview('session-B', fixture.begun.continuationId, fixture.draft.draftId, review2.reviewId);
  const previews = {
    previews: [wirePreview(fixture, p1)],
    latestDrafts: runtime.listDrafts(),
    latestReviews: runtime.listReviews(),
  };
  const { plugin } = await loadClient();
  assert.equal(plugin.selectFormalSlot(cardsFor(p1.previewId), previews)[0].status, 'none');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? cardsFor(p1.previewId) : previews })).length, 0);

  const guard = guardFor(runtime);
  assert.match(String(guard(guardExec(p1.previewId))), /审核|新卡/u);
  assert.match(String(guard(guardExec(p1.previewId))), /审核|新卡/u, '再次提同一旧卡仍应被拒');
});

test('跨会话 B 的试稿不进入 A 的预览投影；A 的旧卡不因 B 试稿失效', async t => {
  const fixture = await setup(t);
  const pA = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const bCtx = { ...fixture.ctx, sessionId: 'session-B' };
  const pB = await fixture.service.previewDraft(bCtx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
  });
  assert.equal(pB.ok, true, JSON.stringify(pB));

  const runtime = createProbeChainRuntime(true);
  runtime.record({ ...wirePreview(fixture, pA), sessionId: 'session-A' });
  runtime.record({ ...wirePreview(fixture, pB), sessionId: 'session-B' });
  const projection = createProbeChainProjection(runtime);
  const viewA = projection.wire.view(projection.init({ id: 'session-A' }));
  const viewB = projection.wire.view(projection.init({ id: 'session-B' }));
  assert.deepEqual(viewA.previews.map(item => item.previewId), [pA.previewId]);
  assert.deepEqual(viewB.previews.map(item => item.previewId), [pB.previewId]);
  assert.ok(!JSON.stringify(viewA).includes('session-B'));

  const guard = guardFor(runtime);
  assert.equal(guard(guardExec(pA.previewId, 'session-A')), undefined, 'B 的新试稿不能使 A 的旧卡失效；失效只按草稿/审核判断');

  const crossSessionAdopt = await fixture.service.adoptDraft(bCtx, {
    continuationId: fixture.begun.continuationId,
    draftId: fixture.draft.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: createCardActionAuthorization({ callId: 'c1', previewId: pA.previewId }),
  });
  assert.equal(crossSessionAdopt.ok, false, JSON.stringify(crossSessionAdopt));
  assert.equal(crossSessionAdopt.code, 'preview_not_current');
});

test('投影只带 A 自己预览涉及的续写任务版本信息，不带无关任务 ID', async t => {
  const fixture = await setup(t);
  const pA = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const runtime = createProbeChainRuntime(true);
  runtime.record({ ...wirePreview(fixture, pA), sessionId: 'session-A' });
  runtime.noteDraft('session-other', 'unrelated-task', 'unrelated-draft');
  runtime.noteReview('session-other', 'unrelated-task', 'unrelated-draft', 'unrelated-review');
  const projection = createProbeChainProjection(runtime);
  const viewA = projection.wire.view(projection.init({ id: 'session-A' }));
  assert.deepEqual(viewA.previews.map(item => item.previewId), [pA.previewId]);
  assert.deepEqual(viewA.latestDrafts, []);
  assert.deepEqual(viewA.latestReviews, []);
  assert.ok(!JSON.stringify(viewA).includes('unrelated'));
});

test('页面重新获得焦点时用官方 remote.session.projections 复核版本，无标题、不刷新也可失效', async t => {
  const fixture = await setup(t);
  const pA = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const bCtx = { ...fixture.ctx, sessionId: 'session-B' };
  const review2 = await fixture.service.reviewDraft(bCtx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    verdict: 'pass', summary: 'B 重新通读。', findings: [],
  });
  const v2 = await fixture.service.freezeDraft(bCtx, {
    continuationId: fixture.begun.continuationId, text: '他推开门，门外没有人。B 的新版。',
  });
  assert.equal(review2.ok, true, JSON.stringify(review2));
  assert.equal(v2.ok, true, JSON.stringify(v2));

  const snapped = {
    previews: [wirePreview(fixture, pA)],
    latestDrafts: [{ continuationId: fixture.begun.continuationId, draftId: v2.draftId }],
    latestReviews: [{ continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId, reviewId: review2.reviewId }],
  };
  let asked = undefined;
  const remote = {
    session: {
      async projections(request) {
        asked = request;
        // 官方 Host 投影值：sequenced baseline；不带标题、不带无关任务。
        return { kind: 'sequenced', asOfSeq: 42, values: { writingPreviewChain: snapped } };
      },
    },
  };
  const { plugin } = await loadClient();
  const chain = await plugin.refreshFormalProjection(remote, 'session-A');
  assert.deepEqual(asked, { sessionId: 'session-A' });
  assert.deepEqual(chain, snapped);
  assert.ok(!JSON.stringify(chain).includes('unrelated'));
  assert.equal(plugin.selectFormalSlot(cardsFor(pA.previewId), chain)[0].status, 'none');
  assert.equal(buttonsOf(plugin.FormalSlot({ sessionId: fixture.ctx.sessionId, useProjection: name => name === 'actionCards' ? cardsFor(pA.previewId) : chain })).length, 0);
});

test('焦点监听只调用官方 projections 复核，不写标题、不要求刷新页面', async t => {
  const fixture = await setup(t);
  const pA = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  let projectionsCalls = 0;
  const remote = {
    session: {
      async projections(request) {
        projectionsCalls++;
        return { kind: 'sequenced', asOfSeq: 1, values: { writingPreviewChain: { previews: [wirePreview(fixture, pA)] } } };
      },
    },
    actionCards: { async act() { return { ok: true, value: { status: 'refused', reason: 'not used' } }; } },
  };
  const listeners = {};
  const fakeWindow = {
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener() {},
  };
  const fakeDocument = {
    visibilityState: 'visible',
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener() {},
  };
  const { plugin, resetHooks } = await loadClient();
  plugin.apply({
    inject(names, callback) { callback({ remote }); },
    slots: { inject(name, callback) { callback(); }, register() {} },
  });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;
  try {
    resetHooks();
    plugin.FormalSlot({ sessionId: 'session-A', useProjection: name => name === 'actionCards' ? cardsFor(pA.previewId) : { previews: [wirePreview(fixture, pA)] } });
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(projectionsCalls >= 1, '挂载/焦点复核必须调用官方 projections');
    assert.equal(typeof listeners.focus, 'function');
    listeners.focus();
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(projectionsCalls >= 2, '焦点事件必须重新拉取投影');
    assert.equal(typeof listeners.visibilitychange, 'function');
  } finally {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  }
});

test('迟到旧快照：先发旧请求，再让新 Host 投影隐藏按钮，最后返回旧响应也不得让按钮复现', async t => {
  const fixture = await setup(t);
  const pA = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const oldChain = { previews: [wirePreview(fixture, pA)] };
  const newChain = {
    previews: [wirePreview(fixture, pA)],
    latestDrafts: [{ continuationId: fixture.begun.continuationId, draftId: 'new-draft' }],
    latestReviews: [{ continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId, reviewId: 'new-review' }],
  };
  const pending = [];
  const remote = {
    session: {
      projections() { return new Promise(resolve => { pending.push(resolve); }); },
    },
    actionCards: { async act() { return { ok: true, value: { status: 'refused', reason: 'not used' } }; } },
  };
  const listeners = {};
  const fakeWindow = {
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener() {},
  };
  const fakeDocument = {
    visibilityState: 'visible',
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener() {},
  };
  const { plugin, resetHooks } = await loadClient();
  plugin.apply({
    inject(names, callback) { callback({ remote }); },
    slots: { inject(name, callback) { callback(); }, register() {} },
  });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;
  const render = projection => {
    resetHooks();
    return plugin.FormalSlot({
      sessionId: 'session-A',
      useProjection: name => name === 'actionCards' ? cardsFor(pA.previewId) : projection,
    });
  };
  try {
    assert.equal(buttonsOf(render(oldChain)).length, 1);
    assert.equal(pending.length, 1, '旧快照请求已经发出');

    // 新 Host 投影先到并隐藏按钮；旧请求仍未返回。
    assert.equal(buttonsOf(render(newChain)).length, 0);
    assert.ok(listeners.focus);

    pending[0]({ kind: 'sequenced', asOfSeq: 1, values: { writingPreviewChain: oldChain } });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(buttonsOf(render(newChain)).length, 0, '迟到的旧快照不能让按钮复现');
  } finally {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  }
});

test('连续两次焦点请求乱序返回：先返回的新结果不能被晚返回的旧结果覆盖', async t => {
  const fixture = await setup(t);
  const pA = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const oldChain = { previews: [wirePreview(fixture, pA)] };
  const newChain = {
    previews: [wirePreview(fixture, pA)],
    latestDrafts: [{ continuationId: fixture.begun.continuationId, draftId: 'new-draft' }],
    latestReviews: [{ continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId, reviewId: 'new-review' }],
  };
  const pending = [];
  const remote = {
    session: {
      projections() { return new Promise(resolve => { pending.push(resolve); }); },
    },
    actionCards: { async act() { return { ok: true, value: { status: 'refused', reason: 'not used' } }; } },
  };
  const listeners = {};
  const fakeWindow = {
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener() {},
  };
  const fakeDocument = {
    visibilityState: 'visible',
    addEventListener(name, callback) { listeners[name] = callback; },
    removeEventListener() {},
  };
  const { plugin, resetHooks } = await loadClient();
  plugin.apply({
    inject(names, callback) { callback({ remote }); },
    slots: { inject(name, callback) { callback(); }, register() {} },
  });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDocument;
  const render = projection => {
    resetHooks();
    return plugin.FormalSlot({
      sessionId: 'session-A',
      useProjection: name => name === 'actionCards' ? cardsFor(pA.previewId) : projection,
    });
  };
  try {
    assert.equal(buttonsOf(render(oldChain)).length, 1);
    assert.equal(pending.length, 1, '挂载请求');
    assert.ok(listeners.focus);

    listeners.focus(); // 第一次焦点请求
    listeners.focus(); // 第二次焦点请求
    assert.equal(pending.length, 3, '两次焦点请求都已发出');

    pending[2]({ kind: 'sequenced', asOfSeq: 2, values: { writingPreviewChain: newChain } });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    pending[1]({ kind: 'sequenced', asOfSeq: 1, values: { writingPreviewChain: oldChain } });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(buttonsOf(render(oldChain)).length, 0, '较早请求晚返回不得覆盖较新结果');
  } finally {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  }
});

test('正常首次采用不受影响：无旧卡时计划仍可提、采用仍通过', async t => {
  const fixture = await setup(t);
  const p1 = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风', stateChanges: [],
  });
  const previews = { previews: [wirePreview(fixture, p1)] };
  assert.equal(hostSelect(cardsFor(p1.previewId), previews)[0].status, 'pending');
  const runtime = createProbeChainRuntime(true);
  runtime.record(wirePreview(fixture, p1));
  const guard = guardFor(runtime);
  assert.equal(guard(guardExec(p1.previewId)), undefined);
  const adopted = await fixture.service.adoptDraft(fixture.ctx, {
    continuationId: fixture.begun.continuationId, draftId: fixture.draft.draftId,
    chapterTitle: '门外的风',
    cardAuthorization: createCardActionAuthorization({ callId: 'c1', previewId: p1.previewId }),
  });
  assert.equal(adopted.ok, true, JSON.stringify(adopted));
  const index = JSON.parse(await readFile(join(fixture.root, '.writing', 'project.json'), 'utf8'));
  assert.equal(index.chapters.length, 2);
});
