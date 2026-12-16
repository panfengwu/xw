/** 真实 writing_draft 工具调用 → 投影 → slot：冻结新版立即隐藏旧试读。 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

let loadCount = 0;
async function loadClient() {
  const captured = { spec: undefined };
  globalThis.window = { __ModuleLoader__: { load: spec => { captured.spec = spec; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('invalidation-test', String(++loadCount));
    await import(url);
  } finally {
    delete globalThis.window;
  }
  assert.ok(captured.spec);
  const plugin = captured.spec.factory(name => {
    if (name !== 'react') return undefined;
    return { createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }), useState: initial => [initial, () => {}] };
  });
  return plugin;
}

test('冻结新版后立即隐藏旧试读，不需等第二次 writing_preview', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-invalidate-'));
  const host = createFakeDshHost({ root });
  await mkdir(join(root, '正文'), { recursive: true });
  await writeFile(join(root, '正文', '第001章-起点.md'), '天刚亮，渡口还没有人。\n', 'utf8');
  const projections = [];
  const originalGet = typeof host.ctx.get === 'function' ? host.ctx.get.bind(host.ctx) : undefined;
  host.ctx.get = name => name === 'sessionProjections'
    ? { register: definition => { projections.push(definition); return () => {}; } }
    : originalGet?.(name);
  apply(host.ctx, { formalCard: true });
  const call = (name, args) => host.registered.get(name).execute(args, host.exec());
  assert.equal(projections.length, 1);
  const projection = projections[0];
  const sessionId = host.exec().agent.session.id;
  const view = () => projection.wire.view({ sessionId });
  const plugin = await loadClient();
  const slots = previews => plugin.selectFormalSlot({ proposals: {}, decisions: {} }, previews, {});

  await call('writing_project_init', { title: '失效测试', branches: [{ id: 'main', title: '主线', dir: '正文' }] });
  const begun = await call('writing_begin', {});
  assert.equal(begun.ok, true, JSON.stringify(begun));
  const continuationId = begun.continuationId;
  const v1 = await call('writing_draft', { continuationId, text: '第一版正文。' });
  assert.equal(v1.ok, true, JSON.stringify(v1));
  await call('writing_review', { continuationId, draftId: v1.draftId, verdict: 'pass', summary: '同版回读。', findings: [] });
  const p1 = await call('writing_preview', { continuationId, draftId: v1.draftId });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  const shown = slots(view());
  assert.equal(shown.length, 1);
  assert.equal(shown[0].status, 'preview');
  assert.ok(shown[0].text.includes('第一版正文。'));

  // 冻结 v2：不审核、不预览，旧试读必须立刻消失并显示新版提示
  const v2 = await call('writing_draft', { continuationId, text: '第二版正文，还没审核。' });
  assert.equal(v2.ok, true, JSON.stringify(v2));
  const afterFreeze = slots(view());
  assert.equal(afterFreeze.length, 1);
  assert.equal(afterFreeze[0].status, 'stale');
  assert.equal(afterFreeze[0].text, undefined);
  assert.ok(!JSON.stringify(afterFreeze).includes('第一版正文。'));

  // 生成 v2 预览后才显示 v2，不回头显示 v1
  await call('writing_review', { continuationId, draftId: v2.draftId, verdict: 'pass', summary: '同版回读。', findings: [] });
  const p2 = await call('writing_preview', { continuationId, draftId: v2.draftId });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  const afterPreview = slots(view());
  assert.equal(afterPreview.length, 1);
  assert.equal(afterPreview[0].status, 'preview');
  assert.ok(afterPreview[0].text.includes('第二版正文，还没审核。'));
  assert.ok(!JSON.stringify(afterPreview).includes('第一版正文。'));

  const index = JSON.parse(await readFile(join(root, '.writing/project.json'), 'utf8'));
  assert.equal(index.chapters.length, 1);
});
