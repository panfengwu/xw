/** 0.2.24：人物接戏只试读模式、独立续章展示通道与双预设共存。 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';
import { createFixture } from './support/fixtures.mjs';

let loadCount = 0;
async function loadClient() {
  const captured = { spec: undefined };
  globalThis.window = { __ModuleLoader__: { load: spec => { captured.spec = spec; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('stage-trial-test', String(++loadCount));
    await import(url);
  } finally {
    delete globalThis.window;
  }
  assert.ok(captured.spec);
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
  };
  return captured.spec.factory(name => name === 'react' ? react : undefined);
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
    if (node.type === 'button' || node.props['data-formal-adopt'] === 'verify' || node.props['data-formal-adopt'] === 'recover') out.push(node);
    buttonsOf(node.props.children, out);
  }
  return out;
}

function projectionServices(host, sink) {
  const actionCards = {
    register(kind) { sink.actionKinds.push(kind); return () => undefined; },
    record() {},
    view() { return { decisions: {} }; },
  };
  const sessionProjections = {
    register(definition) { sink.projections.push(definition); return () => undefined; },
  };
  host.services.set('actionCards', actionCards);
  host.services.set('sessionProjections', sessionProjections);
  host.globalDefinitions.push(
    { name: 'skill', description: 'skill', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
    { name: 'propose_action', description: 'action', parameters: {}, execute: async () => null, output: { schema: {}, render: () => [] } },
  );
}

function defaultCtx(host, registered, restrictions) {
  return {
    tools: {
      register(definition) { registered.set(definition.name, definition); return () => registered.delete(definition.name); },
      definitions() { return [...host.globalDefinitions]; },
      restrict(filter) { restrictions.push(filter); return () => undefined; },
      guard() { return () => undefined; },
    },
    get: name => host.services.get(name),
    effect(callback) {
      const disposer = callback();
      return typeof disposer === 'function' ? disposer : undefined;
    },
  };
}

test('stageTrialOnly 强制只试读：无正式卡/探针、硬移除写入与登记工具、全局只留 skill', async t => {
  const fixture = await createFixture({
    title: '接戏试读', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, {
    stageTrialOnly: true,
    formalCard: true,
    probeChain: true,
    allowGlobalTools: ['skill', 'propose_action'],
    omitTools: [],
  });
  const registered = host.registered;
  for (const name of ['writing_adopt', 'writing_project_init', 'writing_backfill_apply', 'writing_write_file', 'writing_edit_file', 'writing_delete_file']) {
    assert.equal(registered.has(name), false, `${name} 必须被硬移除`);
  }
  for (const name of ['writing_preview', 'writing_opening_trial', 'writing_begin', 'writing_draft', 'writing_review', 'writing_segments', 'writing_actor_stage', 'writing_world_sandbox']) {
    assert.equal(registered.has(name), true, `${name} 应保留`);
  }
  assert.equal(sink.actionKinds.length, 0, '误配 formalCard 也不能注册正式卡');
  const keys = sink.projections.map(item => item.key);
  assert.ok(keys.includes('writingStageTrial'), '独立续章投影必须安装');
  assert.ok(keys.includes('writingOpeningTrial'), '首章纯事件投影保留');
  assert.equal(keys.includes('writingPreviewChain'), false, '不得复用带运行态的正式卡投影');
  const opening = registered.get('writing_opening_trial');
  assert.deepEqual(opening.parameters.properties.action.enum, ['prepare', 'read', 'review', 'preview']);
  const preview = registered.get('writing_preview');
  for (const key of ['chapterTitle', 'stateChanges', 'knowledgeChanges', 'relationshipChanges']) {
    assert.equal(Object.hasOwn(preview.parameters.properties, key), false, `试读 schema 不得暴露 ${key}`);
  }
  const restrict = host.restrictions.at(-1);
  assert.ok(restrict.deny.includes('propose_action'), 'propose_action 必须挡住');
  assert.equal(restrict.deny.includes('skill'), false, 'skill 仍是必要工具');
  assert.ok(restrict.deny.includes('read'));
  const stageGuard = [...host.guards].find(check => typeof check?.({ name: 'propose_action' }) === 'string');
  assert.ok(stageGuard, 'stage 还要在工具执行处挡住正式写入');
  assert.match(stageGuard({ name: 'writing_adopt' }), /只试读/u);

  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  await assert.rejects(() => preview.execute({
    continuationId: 'cont-1', draftId: 'draft-1', chapterTitle: '不能有章名',
  }, exec), /只做同版已审核试读|不接受/u);
  await assert.rejects(() => opening.execute({
    action: 'save', draftId: 'opening-1', revision: `sha256:${'a'.repeat(64)}`, projectTitle: '不能保存',
  }, exec), /只试读|save/u);
});

test('stageTrialOnly 续章 preview 拒绝计划先于工作记录；无计划时返回引用并生成独立 meta', async t => {
  const fixture = await createFixture({
    title: '接戏续章', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { stageTrialOnly: true, formalCard: false, allowGlobalTools: ['skill', 'propose_action'], omitTools: [] });
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const call = (name, args) => host.registered.get(name).execute(args, exec);
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text: '续章正文第一版。' });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const reviewed = await call('writing_review', { continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版回读。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const workPath = join(fixture.root, '.writing', 'work', `${begun.continuationId}.json`);
  const before = JSON.parse(await readFile(workPath, 'utf8')).previews.length;
  await assert.rejects(() => call('writing_preview', {
    continuationId: begun.continuationId, draftId: draft.draftId, chapterTitle: '不能建计划',
  }), /只做同版已审核试读|不接受/u);
  await assert.rejects(() => call('writing_preview', {
    continuationId: begun.continuationId, draftId: draft.draftId, stateChanges: [],
  }), /只做同版已审核试读|不接受/u);
  const after = JSON.parse(await readFile(workPath, 'utf8')).previews.length;
  assert.equal(after, before, '计划拒绝不能先写工作记录');
  const preview = host.registered.get('writing_preview');
  const shown = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(Object.hasOwn(shown, 'text'), false, '模型不能拿到续章全文');
  const meta = preview.output.presentationMeta({}, shown);
  assert.equal(meta.kind, 'writing-stage-preview-v1');
  assert.equal(meta.text, '续章正文第一版。');
  assert.equal(meta.sessionId, fixture.ctx.sessionId);
});

test('独立 writingStageTrial 投影校验 call/result、会话、回合与哈希；坏回执不显示', async t => {
  const fixture = await createFixture({
    title: '接戏投影', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { stageTrialOnly: true, allowGlobalTools: ['skill'], omitTools: [] });
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const call = (name, args) => host.registered.get(name).execute(args, exec);
  const begun = await call('writing_begin', {});
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text: '投影正文。' });
  await call('writing_review', { continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '通过。', findings: [] });
  const preview = host.registered.get('writing_preview');
  const shown = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  const meta = preview.output.presentationMeta({}, shown);
  const projection = sink.projections.find(item => item.key === 'writingStageTrial');
  assert.ok(projection);
  const sessionId = fixture.ctx.sessionId;
  const args = { continuationId: begun.continuationId, draftId: draft.draftId };
  const callEvent = { type: 'tool/call', data: { turn: 2, step: 1, callId: 'call-stage-1', name: 'writing_preview', arguments: JSON.stringify(args) } };
  const resultEvent = (overrides = {}) => ({
    type: 'tool/result',
    data: {
      turn: 2, step: 1,
      message: { toolCallId: 'call-stage-1', isError: false },
      meta,
      ...overrides,
    },
  });
  let state = projection.init({ id: sessionId });
  state = projection.apply(state, callEvent);
  state = projection.apply(state, resultEvent());
  const view = projection.wire.view(state);
  assert.equal(view.byTurn['2'].length, 1);
  assert.equal(view.byTurn['2'][0].text, '投影正文。');
  assert.equal(view.byTurn['2'][0].previewId, meta.previewId);

  const bads = [
    resultEvent({ turn: 3 }),
    resultEvent({ meta: { ...meta, sessionId: 'other-session' } }),
    resultEvent({ meta: { ...meta, revision: `sha256:${'b'.repeat(64)}` } }),
    resultEvent({ meta: { ...meta, text: '被改过的正文。' } }),
    resultEvent({ meta: { ...meta, kind: 'writing-opening-preview-v1' } }),
  ];
  for (const bad of bads) {
    let badState = projection.init({ id: sessionId });
    badState = projection.apply(badState, callEvent);
    badState = projection.apply(badState, bad);
    assert.equal(projection.wire.view(badState).byTurn['2']?.length ?? 0, 0, JSON.stringify(bad));
  }
  let orphan = projection.init({ id: sessionId });
  orphan = projection.apply(orphan, resultEvent());
  assert.equal(Object.keys(projection.wire.view(orphan).byTurn).length, 0, '无 call 的 result 不能显示');
  const opening = sink.projections.find(item => item.key === 'writingOpeningTrial');
  let openingState = opening.init({ id: sessionId });
  openingState = opening.apply(openingState, callEvent);
  openingState = opening.apply(openingState, resultEvent());
  assert.equal(Object.keys(opening.wire.view(openingState).byTurn).length, 0, '续章不能伪装成首章');
});

test('双预设同时挂载：不重复全局 action、不复用 writingPreviewChain；默认模式缺 stage 通道不影响页面', async t => {
  const fixture = await createFixture({
    title: '双预设', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { stageTrialOnly: true, formalCard: true, probeChain: true, allowGlobalTools: ['skill', 'propose_action'], omitTools: [] });
  assert.equal(sink.actionKinds.length, 0);
  const defaultRegistered = new Map();
  const defaultRestrictions = [];
  const ctx = defaultCtx(host, defaultRegistered, defaultRestrictions);
  apply(ctx, { formalCard: true, openingTrial: true, segmentedWriting: true, allowGlobalTools: ['skill', 'propose_action'], omitTools: ['writing_adopt'] });
  assert.equal(sink.actionKinds.length, 1, '默认正式卡只注册一次');
  const byKey = new Map();
  for (const item of sink.projections) byKey.set(item.key, (byKey.get(item.key) ?? 0) + 1);
  assert.equal(byKey.get('writingPreviewChain'), 1, '正式卡投影只来自默认模式');
  assert.equal(byKey.get('writingStageTrial'), 1, '独立 stage trial 投影只注册一次');
  assert.ok(byKey.get('writingOpeningTrial') >= 1, '首章纯事件投影共享/保留');
  assert.equal(host.registered.has('writing_project_init'), false);
  assert.equal(defaultRegistered.has('writing_project_init'), true);
  const stageRestrict = host.restrictions.at(-1);
  const defaultRestrict = defaultRestrictions.at(-1);
  assert.ok(stageRestrict.deny.includes('propose_action'));
  assert.equal(defaultRestrict.deny.includes('propose_action'), false, '默认模式仍保留 propose_action');
  const previewStage = host.registered.get('writing_preview');
  const previewDefault = defaultRegistered.get('writing_preview');
  assert.equal(Object.hasOwn(previewStage.parameters.properties, 'chapterTitle'), false);
  assert.equal(Object.hasOwn(previewDefault.parameters.properties, 'chapterTitle'), true);
  const openingStage = host.registered.get('writing_opening_trial');
  const openingDefault = defaultRegistered.get('writing_opening_trial');
  assert.equal(openingStage.parameters.properties.action.enum.includes('save'), false);
  assert.equal(openingDefault.parameters.properties.action.enum.includes('save'), true);

  const plugin = await loadClient();
  const row = {
    callId: 'call-1', previewId: 'preview-1', continuationId: 'cont-1', draftId: 'draft-1',
    revision: `sha256:${'c'.repeat(64)}`, reviewId: 'review-1', text: '续章显示正文。',
  };
  const rendered = plugin.StageTrialSlot({
    turn: { turn: 3 },
    useProjection: (key, select) => key === 'writingStageTrial' ? select?.({ byTurn: { '3': [row] } }) : undefined,
  });
  assert.match(textOf(rendered), /续章显示正文/u);
  assert.equal(buttonsOf(rendered).length, 0, '独立试读通道不能有按钮');
  assert.equal(plugin.StageTrialSlot({ turn: { turn: 3 }, useProjection: () => undefined }), null, '默认模式缺通道不显示');
});

test('默认模式单独加载：无 stage 通道，首章投影和原写作工具面不变', async t => {
  const fixture = await createFixture({
    title: '默认原版', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { formalCard: true, openingTrial: true, segmentedWriting: true, allowGlobalTools: ['skill', 'propose_action'], omitTools: ['writing_adopt'] });
  const keys = sink.projections.map(item => item.key);
  assert.equal(keys.includes('writingStageTrial'), false, '默认模式不装独立 stage 通道');
  assert.ok(keys.includes('writingPreviewChain'));
  assert.ok(keys.includes('writingOpeningTrial'));
  assert.equal(sink.actionKinds.length, 1);
  assert.equal(host.registered.has('writing_project_init'), true);
  assert.equal(host.registered.get('writing_opening_trial').parameters.properties.action.enum.includes('save'), true);
  assert.equal(Object.hasOwn(host.registered.get('writing_preview').parameters.properties, 'chapterTitle'), true);
  assert.equal(host.restrictions.at(-1).deny.includes('propose_action'), false);
  const plugin = await loadClient();
  assert.equal(plugin.StageTrialSlot({ turn: { turn: 2 }, useProjection: () => undefined }), null);
  const opening = plugin.OpeningTrialSlot({
    turn: { turn: 2 },
    useProjection: (key, select) => key === 'writingOpeningTrial'
      ? select?.({ byTurn: { '2': [{ callId: 'call-open', chapterTitle: '首章', draftId: 'draft-open', revision: `sha256:${'d'.repeat(64)}`, text: '首章正文。' }] } })
      : undefined,
  });
  assert.match(textOf(opening), /首章正文/u);
});
test('stageTrialOnly 续章 preview 只交付同版 pass：阻断/未审/旧稿都不写预览记录', async t => {
  const fixture = await createFixture({
    title: '阻断试读', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { stageTrialOnly: true, allowGlobalTools: ['skill'], omitTools: [] });
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const call = (name, args) => host.registered.get(name).execute(args, exec);
  const preview = host.registered.get('writing_preview');
  const begun = await call('writing_begin', {});
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text: '续章正文第一版。' });
  const workPath = join(fixture.root, '.writing', 'work', `${begun.continuationId}.json`);
  const previewCount = async () => JSON.parse(await readFile(workPath, 'utf8')).previews.length;
  const blockedReview = await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'blocked', summary: '有阻断。',
    findings: [{ severity: 'blocking', quote: '续章正文', note: '不能交付' }],
  });
  assert.equal(blockedReview.ok, true, JSON.stringify(blockedReview));
  assert.equal(await previewCount(), 0);
  const blockedPreview = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(blockedPreview.ok, false, JSON.stringify(blockedPreview));
  assert.equal(blockedPreview.code, 'review_blocked');
  assert.equal(await previewCount(), 0, '阻断稿不能写预览记录');
  assert.equal(preview.output.presentationMeta({}, blockedPreview), null);

  const passed = await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'pass', summary: '同版通过。', findings: [],
  });
  assert.equal(passed.ok, true, JSON.stringify(passed));
  const shown = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(await previewCount(), 1);
  const meta = preview.output.presentationMeta({}, shown);
  assert.equal(meta.reviewVerdict, 'pass');
  assert.equal(meta.text, '续章正文第一版。');

  const reblocked = await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'blocked', summary: '复审又阻断。',
    findings: [{ severity: 'blocking', quote: '续章正文', note: '阻断' }],
  });
  assert.equal(reblocked.ok, true, JSON.stringify(reblocked));
  const reblockedPreview = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(reblockedPreview.ok, false);
  assert.equal(reblockedPreview.code, 'review_blocked');
  assert.equal(await previewCount(), 1, '复审阻断后不再新增预览');

  const second = await call('writing_draft', { continuationId: begun.continuationId, text: '续章正文第二版。' });
  assert.equal(second.ok, true, JSON.stringify(second));
  const unreviewed = await call('writing_preview', { continuationId: begun.continuationId, draftId: second.draftId });
  assert.equal(unreviewed.ok, false);
  assert.equal(unreviewed.code, 'review_missing');
  assert.equal(await previewCount(), 1, '未审稿不写预览');
  const old = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(old.ok, false);
  assert.equal(old.code, 'draft_not_current');
  assert.equal(await previewCount(), 1, '旧稿号不写预览');
});

test('stageTrialOnly 首章 preview 同样只交付同版 pass', async t => {
  const root = await mkdtemp(join(tmpdir(), 'stage-opening-review-'));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { stageTrialOnly: true, allowGlobalTools: ['skill'], omitTools: [] });
  const exec = host.exec({ id: 'stage-opening-session', session: { id: 'stage-opening-session', header: { cwd: root } } });
  const opening = host.registered.get('writing_opening_trial');
  const prepared = await opening.execute({ action: 'prepare', chapterTitle: '首章', text: '首章阻断稿。' }, exec);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const blocked = await opening.execute({
    action: 'review', draftId: prepared.draftId, revision: prepared.revision, verdict: 'blocked', summary: '阻断。',
    findings: [{ severity: 'blocking', quote: '首章阻断稿', note: '不能交付' }],
  }, exec);
  assert.equal(blocked.ok, true, JSON.stringify(blocked));
  const blockedPreview = await opening.execute({ action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, exec);
  assert.equal(blockedPreview.ok, false);
  assert.equal(blockedPreview.code, 'opening_review_required');
  const passed = await opening.execute({
    action: 'review', draftId: prepared.draftId, revision: prepared.revision, verdict: 'pass', summary: '通过。', findings: [],
  }, exec);
  assert.equal(passed.ok, true, JSON.stringify(passed));
  const shown = await opening.execute({ action: 'preview', draftId: prepared.draftId, revision: prepared.revision }, exec);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, '首章阻断稿。');
});

test('普通写作 blocked 试读保持旧行为：允许展示，不写正式内容', async t => {
  const fixture = await createFixture({
    title: '默认阻断试读', branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '起点。\n' } }],
  });
  const host = createFakeDshHost({ root: fixture.root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  projectionServices(host, sink);
  apply(host.ctx, { formalCard: false, openingTrial: false, segmentedWriting: true, allowGlobalTools: ['skill'], omitTools: [] });
  const exec = host.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
  const call = (name, args) => host.registered.get(name).execute(args, exec);
  const begun = await call('writing_begin', {});
  const draft = await call('writing_draft', { continuationId: begun.continuationId, text: '默认阻断正文。' });
  await call('writing_review', {
    continuationId: begun.continuationId, draftId: draft.draftId, verdict: 'blocked', summary: '阻断。',
    findings: [{ severity: 'blocking', quote: '默认阻断正文', note: '旧约定仍可展示' }],
  });
  const shown = await call('writing_preview', { continuationId: begun.continuationId, draftId: draft.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, '默认阻断正文。');
});