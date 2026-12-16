import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createProbeChainProjection, createProbeChainRuntime, createWritingToolDefinitions } from '../dist/adapters/desktop/tools.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const cards = { proposals: {}, decisions: {} };
const resultEvent = (callId, turn, isError = false) => ({
  type: 'tool/result', data: { turn, step: 2, message: { role: 'tool', toolCallId: callId, isError } },
});
const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: initial => [initial, () => {}], useRef: current => ({ current }), useEffect: () => {},
};
async function loadClient() {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  let plugin;
  runInNewContext(source, { window: { __ModuleLoader__: { load(m) { plugin = m.factory(name => name === 'react' ? fakeReact : undefined); } } } });
  return plugin;
}
const renderSlot = (plugin, view, turn, sessionId = 'session-host-1', actions = cards) => plugin.FormalSlot({
  sessionId, ...(turn === undefined ? {} : { turn: { turn } }),
  useProjection: (key, select) => { const v = key === 'actionCards' ? actions : view; return select ? select(v) : v; },
});
function visit(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(t => visit(t, predicate));
  if (tree === null || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...visit(tree.children, predicate)];
}
const labels = tree => visit(tree, n => n.props?.['data-formal-adopt'] === 'item').map(item => item.children[0].children[0]);
const buttons = tree => visit(tree, n => n.type === 'button');
const sections = tree => visit(tree, n => n.type === 'pre').map(n => n.children[0]);

async function fixture(t) {
  const temp = await realpath(tmpdir());
  const dir = await realpath(await mkdtemp(join(temp, 'dsh-preview-turn-test-')));
  assert.equal(dirname(dir), temp); assert.match(basename(dir), /^dsh-preview-turn-test-/u);
  const host = createFakeDshHost({ root: dir });
  t.after(() => host.dispose());
  await mkdir(join(dir, '正文'));
  await writeFile(join(dir, '正文', '前章.md'), '她把竹竿递向船。\n');
  const runtime = createProbeChainRuntime(true);
  const tools = new Map(createWritingToolDefinitions(host.ctx, runtime, true).map(tool => [tool.name, tool]));
  const expectOk = async (name, args, callId = 'setup') => {
    const value = await tools.get(name).execute(args, { ...host.exec(), callId });
    assert.equal(value.ok, true, JSON.stringify(value)); return value;
  };
  await expectOk('writing_project_init', { title: '回合归属测试', branches: [{ id: 'main', title: '主线', dir: '正文' }] });
  const { continuationId } = await expectOk('writing_begin', {});
  const start = await expectOk('writing_segments', { action: 'read', continuationId });
  const p1 = await expectOk('writing_segments', { action: 'save', continuationId, expectedRevision: start.revision, readToken: start.readToken, text: '竿头还差一截。' });
  const tail = await expectOk('writing_segments', { action: 'read', continuationId });
  assert.equal(tail.revision, p1.revision);
  const p2 = await expectOk('writing_segments', { action: 'save', continuationId, expectedRevision: tail.revision, readToken: tail.readToken, text: '他再次伸手，这回握住了。' });
  const assembled = await expectOk('writing_segments', { action: 'assemble', continuationId, expectedRevision: p2.revision });
  const args = { continuationId, draftId: assembled.draftId };
  await expectOk('writing_review', { ...args, verdict: 'pass', summary: '第二次才接到。', findings: [] });
  return { runtime, args, text: assembled.text, publish: callId => expectOk('writing_preview', args, callId) };
}

test('真实分段预览只挂到成功 tool/result 的产生轮，历史轮和后续轮不重复展示', async t => {
  const f = await fixture(t), client = await loadClient();
  const projection = createProbeChainProjection(f.runtime);
  const state = projection.init({ id: 'session-host-1' });
  const { previewId } = await f.publish('native-preview-call-turn-3');
  const view = projection.wire.view(projection.apply(state, resultEvent('native-preview-call-turn-3', 3)));
  const countByTurn = [1, 2, 3, 4].map(turn => labels(renderSlot(client, view, turn)).length);
  assert.deepEqual(countByTurn, [0, 0, 1, 0], '一条工作记录只能出现在第 3 轮');
  assert.deepEqual(labels(renderSlot(client, view, 3)), [`仅试读 · ${previewId}`]);
  assert.deepEqual(sections(renderSlot(client, view, 3)), [f.text]);
  assert.equal(buttons(renderSlot(client, view, 3)).length, 0, '只有试读，不变成采用卡');
  assert.deepEqual(labels(renderSlot(client, projection.wire.view(state), 3)), [], '成功结果提交前不抢挂到某个回合');
  assert.equal(view.previews[0].turn, 3);
});

const previewOf = (extra = {}) => ({
  previewId: 'preview-a', callId: 'call-a', sessionId: 'session-host-1', continuationId: 'cont-a', draftId: 'draft-v1', reviewId: 'review-a',
  textSha256: 'sha256:fixture', text: '上一版的正文。', projectDir: '', ...extra,
});

test('没有可核实的归属时不显示；错误结果、未知调用、坏轮号和别的会话不绑定', async () => {
  const client = await loadClient(), runtime = createProbeChainRuntime(true);
  runtime.record(previewOf());
  const p = createProbeChainProjection(runtime);
  let s = p.init({ id: 'session-host-1' });
  for (const e of [resultEvent('call-a', 3, true), resultEvent('call-a', 0), resultEvent('unrelated', 3), { type: 'assistant/message', data: resultEvent('call-a', 3).data }]) s = p.apply(s, e);
  assert.deepEqual(labels(renderSlot(client, p.wire.view(s), 3)), []);
  assert.deepEqual(labels(renderSlot(client, p.wire.view(s), undefined)), []);
  const unrelated = p.apply(p.init({ id: 'other-session' }), resultEvent('call-a', 3));
  assert.deepEqual(p.wire.view(unrelated).previews, []);
  const attached = p.apply(s, resultEvent('call-a', 3));
  const repeat = p.apply(attached, resultEvent('call-a', 8));
  assert.deepEqual(labels(renderSlot(client, p.wire.view(repeat), 3)), ['仅试读 · preview-a']);
  assert.deepEqual(labels(renderSlot(client, p.wire.view(repeat), 8)), [], '不让重复结果改写首次归属');
});

test('换稿失效按全会话版本判断，但提示仍只在旧卡的轮尾；新版试读只在新轮尾', async () => {
  const client = await loadClient(), runtime = createProbeChainRuntime(true);
  runtime.record(previewOf()); runtime.noteDraft('session-host-1', 'cont-a', 'draft-v1');
  const p = createProbeChainProjection(runtime);
  let s = p.apply(p.init({ id: 'session-host-1' }), resultEvent('call-a', 3));
  runtime.noteDraft('session-host-1', 'cont-a', 'draft-v2');
  const stale = p.wire.view(p.apply(s, { type: 'tool/result', data: { turn: 4 } }));
  assert.deepEqual(labels(renderSlot(client, stale, 3)), ['已有新版，尚未生成试读']);
  assert.deepEqual(sections(renderSlot(client, stale, 3)), []);
  assert.deepEqual(labels(renderSlot(client, stale, 4)), []);
  runtime.record(previewOf({ previewId: 'preview-b', callId: 'call-b', draftId: 'draft-v2', text: '下一版的正文。' }));
  s = p.apply(s, resultEvent('call-b', 5));
  const current = p.wire.view(s);
  assert.deepEqual([1, 2, 3, 4, 5].map(turn => labels(renderSlot(client, current, turn)).length), [0, 0, 0, 0, 1]);
  assert.deepEqual(sections(renderSlot(client, current, 5)), ['下一版的正文。']);
});

test('缺少试读回合归属不妨碍真正的采用计划卡，读取试稿不会得到采用按钮', async () => {
  const client = await loadClient(), runtime = createProbeChainRuntime(true);
  runtime.record(previewOf({ plan: { chapterTitle: '一章', predecessorChapterId: 'ch-1', predecessorRevisionId: 'sha256:p', stateChanges: [] } }));
  const p = createProbeChainProjection(runtime), view = p.wire.view(p.init({ id: 'session-host-1' }));
  const actions = { proposals: { 'adopt-call': { callId: 'adopt-call', action: 'writing-formal-adopt', details: { previewId: 'preview-a' } } }, decisions: {} };
  assert.equal(buttons(renderSlot(client, view, 3, 'session-host-1', actions)).length, 1);
  assert.deepEqual(labels(renderSlot(client, view, 3)), []);
});
