/**
 * A｜0.2.44 组合测试辅助：真实 apply 注册 + fake-dsh-host + 临时合成工程。
 *
 * 只做测试夹具，不是产品实现；不写共享 dist、不联网、不调真实演员或模型。
 * 合成编号只用于机械核对，不代表任何真实创作意见。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './fake-dsh-host.mjs';

/**
 * 正式卡普通预览的同口径配置：正式卡 + 分段配置（当前稿仍可为普通非分段）。
 * 首章通道单独在其测试里启用，避免工程夹具的首次登记走作者确认。
 */
export const FORMAL_CONFIG = Object.freeze({
  formalCard: true,
  segmentedWriting: true,
  omitTools: ['writing_adopt'],
  allowGlobalTools: ['skill', 'propose_action'],
});

/**
 * 建一个隔离合成工程并注册真实插件。
 * @param {import('node:test').TestContext} t node:test 上下文，用于清理临时目录。
 * @param {{config?: object, chapter?: string, title?: string}} [options]
 */
export async function setup(t, options = {}) {
  const { config = FORMAL_CONFIG, chapter = '起点。\n', title = '并行02合成作品' } = options;
  const root = await mkdtemp(join(tmpdir(), 'dsh-p02-a-'));
  const host = createFakeDshHost({ root });
  t.after(() => host.dispose());
  const sink = { actionKinds: [], projections: [] };
  host.services.set('actionCards', {
    register(kind) { sink.actionKinds.push(kind); return () => undefined; },
    record() {},
    view() { return { decisions: {} }; },
  });
  host.services.set('sessionProjections', {
    register(definition) { sink.projections.push(definition); return () => undefined; },
  });
  await mkdir(join(root, '正文'), { recursive: true });
  await writeFile(join(root, '正文', '第001章-起点.md'), chapter, 'utf8');
  apply(host.ctx, config);
  const exec = host.exec();
  const sessionId = exec.agent.session.id;
  const call = (name, args, runner = exec) => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition.execute(args, runner);
  };
  const tool = name => {
    const definition = host.registered.get(name);
    assert.ok(definition, `缺少工具 ${name}`);
    return definition;
  };
  const render = (name, value, args = {}) => tool(name).output.render(args, value).map(block => block.text ?? '').join('\n\n');
  const projection = key => sink.projections.find(item => item.key === key);
  const view = (key = 'writingPreviewChain') => {
    const p = projection(key);
    assert.ok(p, `缺少投影 ${key}`);
    return p.wire.view(p.init({ id: sessionId }));
  };
  const init = await call('writing_project_init', { title, branches: [{ id: 'main', title: '主线', dir: '正文' }] });
  assert.equal(init.ok, true, JSON.stringify(init));
  const begin = await call('writing_begin', {});
  assert.equal(begin.ok, true, JSON.stringify(begin));
  const continuationId = begin.continuationId;
  const workPath = join(root, '.writing', 'work', `${continuationId}.json`);
  const work = async () => JSON.parse(await readFile(workPath, 'utf8'));
  const projectIndex = async () => JSON.parse(await readFile(join(root, '.writing', 'project.json'), 'utf8'));
  const readChapter = () => readFile(join(root, '正文', '第001章-起点.md'), 'utf8');
  return { root, host, sink, exec, sessionId, call, tool, render, projection, view, continuationId, workPath, work, projectIndex, readChapter };
}

/** 冻结一版正文并提交同版 pass 审核。 */
export async function draftAndReview(call, continuationId, text, summary = '合成夹具同版回读。') {
  const draft = await call('writing_draft', { continuationId, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const review = await call('writing_review', {
    continuationId,
    draftId: draft.draftId,
    verdict: 'pass',
    summary,
    findings: [],
  });
  assert.equal(review.ok, true, JSON.stringify(review));
  return { draft, review, draftId: draft.draftId };
}

/** 读取一次 preview 调用返回的 basisCheck（没有则返回 undefined）。 */
export function basisCheckOf(value) {
  return value !== null && typeof value === 'object' ? value.basisCheck : undefined;
}

/** 断看工具返回对象顶层没有 basisCheck 字段。 */
export function assertNoBasisCheck(value, label = '响应') {
  assert.equal(Object.hasOwn(value, 'basisCheck'), false, `${label}不应含 basisCheck`);
  assert.ok(!JSON.stringify(value).includes('basisCheck'), `${label}序列化后不应含 basisCheck`);
}
