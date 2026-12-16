/**
 * F0 默认兼容：新能力默认关闭；关闭后原工具集、权限与文件行为不变，
 * 旧宿主缺少子会话服务也能正常启动并在需要时明确拒绝。
 */

import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { WRITING_TOOL_NAMES } from '../dist/adapters/desktop/tools.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const baseline = [...WRITING_TOOL_NAMES].sort();

async function hostWithRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-f0-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { host: createFakeDshHost({ root }), root };
}

function names(host) {
  return [...host.registered.keys()].sort();
}

test('F0 默认调用：仍然只有原工具集，不注册世界沙盘/资料/台账/演员', async t => {
  const { host, root } = await hostWithRoot(t);
  apply(host.ctx);
  assert.deepEqual(names(host), baseline);
  for (const tool of ['writing_world_sandbox', 'writing_character_profile', 'writing_plotline_ledger',
    'writing_plotline_ledger_at', 'writing_actor_stage']) {
    assert.equal(host.registered.has(tool), false, `${tool} 默认不该出现`);
  }
  assert.deepEqual(await readdir(root), [], '默认 apply 不创建任何文件');
  assert.equal(host.asks.length, 0, '默认 apply 不发起作者问答');
});

test('F0 显式关闭与省略等价：不启用就没有新入口', async t => {
  const { host } = await hostWithRoot(t);
  apply(host.ctx, { worldSandbox: false, characterProfiles: false, plotlineLedger: false, characterStage: false });
  assert.deepEqual(names(host), baseline);
});

test('F0 能力逐项显式开启：只多出对应工具，不互相带出', async t => {
  const cases = [
    [{ worldSandbox: true }, ['writing_world_sandbox']],
    [{ characterProfiles: true }, ['writing_character_profile']],
    [{ plotlineLedger: true }, ['writing_plotline_ledger', 'writing_plotline_ledger_at']],
    [{ characterStage: true }, ['writing_actor_stage']],
  ];
  for (const [config, added] of cases) {
    const { host } = await hostWithRoot(t);
    apply(host.ctx, config);
    assert.deepEqual(names(host), [...baseline, ...added].sort(), JSON.stringify(config));
    assert.deepEqual(host.restrictions.length, 1, '全局工具收窄仍只有原来那一条');
  }
  const { host } = await hostWithRoot(t);
  apply(host.ctx, { worldSandbox: true, characterProfiles: true, plotlineLedger: true, characterStage: true });
  assert.equal(names(host).length, baseline.length + 5);
});

test('F0 演员阶段显式开启也不在 apply 时建预设：要真正派发才解析/注册', async t => {
  const { host } = await hostWithRoot(t);
  apply(host.ctx, { characterStage: true });
  let registered = 0;
  let resolved = 0;
  host.services.set('agentPresets', {
    async resolve() { resolved += 1; throw new Error('not found'); },
    async readDocument() { throw new Error('not found'); },
    async register() { registered += 1; return async () => undefined; },
  });
  assert.equal(registered, 0, 'apply 阶段不注册演员预设');
  assert.equal(resolved, 0, 'apply 阶段不解析演员预设');
  // 显式调用一次演员工具：旧宿主能走到明确的“缺能力/缺预设”分支，不抛未捕获异常。
  const tool = host.registered.get('writing_actor_stage');
  const opened = await tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, host.exec()).catch(error => ({ thrown: String(error) }));
  assert.equal('thrown' in opened, false, JSON.stringify(opened));
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(resolved, 0, '只是开场，还不碰演员预设');
  const dispatched = await tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, host.exec());
  assert.equal(dispatched.ok, false, JSON.stringify(dispatched));
  assert.equal(resolved, 1, '真要派发时才解析预设');
  assert.equal(registered, 1, '解析不到才注册；注册后仍按能力预检拒绝');
  assert.equal(dispatched.code, 'actor_subagents_unavailable');
});

test('F0 无子会话能力的旧宿主：演员请求在发出前拒绝，普通工具照旧可用', async t => {
  const { host } = await hostWithRoot(t);
  apply(host.ctx, { characterStage: true });
  const tool = host.registered.get('writing_actor_stage');
  const opened = await tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, host.exec());
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatch = await tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, host.exec());
  assert.equal(dispatch.ok, false, JSON.stringify(dispatch));
  assert.notEqual(dispatch.code, 'stage_late_receipt');
  assert.match(dispatch.message, /预设|子会话|能力|未知|不在/u);
  // 普通写作入口不受影响。
  const status = await host.registered.get('writing_project_status').execute({}, host.exec());
  assert.equal(status.ok, false);
  assert.equal(status.code, 'project_not_initialized');
});

test('F0 omitTools 仍能单独去掉新工具；关闭后不写任何文件', async t => {
  const { host, root } = await hostWithRoot(t);
  apply(host.ctx, { worldSandbox: true, characterStage: true, omitTools: ['writing_world_sandbox'] });
  assert.equal(host.registered.has('writing_world_sandbox'), false);
  assert.equal(host.registered.has('writing_actor_stage'), true);
  assert.deepEqual(await readdir(root), []);
});
