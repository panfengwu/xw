/**
 * F4 原生演员适配：隔离预检、独立请求、身份绑定、结果校验、超时/取消/清理。
 *
 * 全部用宿主替身核对「发出前」与「发出面」；没有真实子会话或模型回包，
 * 所以本文件不声称原生调用成功，只证明代码在能力不具备时拒绝发请求。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createNativeActorRuntime } from '../dist/adapters/desktop/actor-runtime.js';
import { peekActorBinding, resetActorBindingsForTests } from '../dist/adapters/desktop/actor-binding.js';
import { buildActorPacket } from '../dist/domain/actor-context.js';
import { actorPresetDocument, createNativeHost } from './support/fake-native-host.mjs';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

const packet = buildActorPacket({
  actor: '冯老六',
  location: '渡口',
  present: ['巡检'],
  knowledge: [{ text: '他记得自己一早挑了两趟水。', acquisition: 'witnessed' }],
}).packet;

const prompt = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"冯老六"}';

function runtimeOf(host, overrides = {}) {
  return createNativeActorRuntime({
    ctx: host.ctx,
    agent: host.agent,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    timeoutMs: 1000,
    ...overrides,
  });
}

test('F4 隔离预检：后端声明继承父上下文时拒绝，不发出请求', async () => {
  const host = createNativeHost({
    provider: {
      name: 'spawn', inheritsParentContext: true,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    },
  });
  const runtime = runtimeOf(host);
  const preflight = await runtime.preflight({});
  assert.equal(preflight.ok, false);
  assert.equal(preflight.code, 'actor_isolation_unverified');
  const result = await runtime.run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'failed');
  assert.equal(host.calls.length, 0, '未能确认隔离时不得发出请求');
});

test('F4 隔离预检：缺子会话后端、缺本次模型选择、预设组合不纯都拒绝', async () => {
  const noProvider = createNativeHost({ provider: null });
  assert.equal((await runtimeOf(noProvider).preflight({})).code, 'actor_isolation_unavailable');

  const noRoute = createNativeHost({ route: {} });
  assert.equal((await runtimeOf(noRoute).preflight({})).code, 'actor_model_unselected');

  const missingScope = createNativeHost({ document: '- id: persona\n  name: \'@deepseek-ai/dsh-persona\'\n' });
  assert.equal((await runtimeOf(missingScope).preflight({})).code, 'actor_scope_missing');

  const extraTool = createNativeHost({
    document: `${actorPresetDocument()}- id: bash\n  name: '@deepseek-ai/dsh-tool-bash'\n`,
  });
  assert.equal((await runtimeOf(extraTool).preflight({})).code, 'actor_preset_impure');

  const wrongPersona = createNativeHost({ document: actorPresetDocument('你是写作助手。') });
  assert.equal((await runtimeOf(wrongPersona).preflight({})).code, 'actor_persona_mismatch');

  const ensureFails = runtimeOf(createNativeHost({}), {
    ensurePreset: async () => ({ ok: false, code: 'actor_preset_broken', message: '预设坏了' }),
  });
  assert.equal((await ensureFails.preflight({})).code, 'actor_preset_broken');
});

test('F4 独立请求：一次 spawn、父会话、演员预设、本次模型、结构化契约、原样材料', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  const runtime = runtimeOf(host);
  const result = await runtime.run({
    actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000,
  });
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.deepEqual(result.structured, { outcome: 'speak', text: '“我那鞋是新的。”' });
  assert.equal(host.calls.length, 1);
  const spec = host.calls[0];
  assert.equal(spec.provider, 'spawn');
  assert.match(spec.childId, /^[0-9a-f-]{36}$/u);
  assert.equal(spec.parent, host.agent);
  assert.equal(spec.cwd, 'C:/work/book-a');
  assert.equal(spec.agentPreset, 'writing-character-actor');
  assert.deepEqual(spec.agentOptions, { provider: 'deepseek', model: 'deepseek-chat' });
  assert.equal(spec.delivery, 'caller');
  assert.equal(spec.label.includes('冯老六'), true);
  assert.deepEqual(spec.prompt, [{ type: 'text', text: prompt }]);
  assert.equal(spec.outputSchema.type, 'object');
  assert.deepEqual(spec.outputSchema.required, ['outcome', 'text']);
  assert.deepEqual(spec.outputSchema.properties.outcome.enum, ['speak', 'act', 'propose', 'silent']);
  assert.equal(spec.signal instanceof AbortSignal, true);
  assert.equal(host.activations[0].disposed, 1, '调用结束后释放子会话句柄');
  assert.equal(peekActorBinding(spec.childId), undefined, '绑定随句柄清理');

  const evidence = result.evidence;
  assert.equal(evidence.actor, '冯老六');
  assert.equal(evidence.provider, 'spawn');
  assert.equal(evidence.childSessionId, spec.childId);
  assert.equal(evidence.isolation, 'declared-fresh');
  assert.equal(evidence.requestVerified, true);
  assert.deepEqual(evidence.toolNames, ['structured_output']);
  assert.equal(evidence.finalMessage, prompt, '证据保存实际发出的最终消息');
  assert.match(evidence.promptSha256, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(evidence.model, { provider: 'deepseek', model: 'deepseek-chat' });
});

test('F4 子会话守卫未核对：不声称演员已演，按失败记录并释放', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost({ observe: false });
  const runtime = runtimeOf(host);
  const result = await runtime.run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'actor_isolation_unverified');
  assert.equal(result.evidence.requestVerified, false);
  assert.equal(host.activations[0].disposed, 1);
  assert.equal(peekActorBinding(host.calls[0].childId), undefined);
});

test('F4 结果校验：未正常完成、没有结构化候选都不当沉默', async () => {
  resetActorBindingsForTests();
  const aborted = createNativeHost({ run: async () => ({ stopReason: 'aborted' }) });
  const first = await runtimeOf(aborted).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(first.status, 'failed');
  assert.equal(first.code, 'actor_stopped_aborted');

  resetActorBindingsForTests();
  const empty = createNativeHost({ run: async () => ({ stopReason: 'completed' }) });
  const second = await runtimeOf(empty).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(second.status, 'failed');
  assert.equal(second.code, 'actor_output_missing');
});

test('F4 失败与取消：启动异常、场景取消各有状态；都清理句柄', async () => {
  resetActorBindingsForTests();
  const broken = createNativeHost();
  broken.subagents.startActivation = async () => { throw new Error('spawn rejected'); };
  const failed = await runtimeOf(broken).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.code, 'actor_runtime_failed');
  assert.match(failed.message, /spawn rejected/u);

  resetActorBindingsForTests();
  const hanging = createNativeHost({ run: async () => new Promise(() => undefined) });
  const controller = new AbortController();
  const runtime = runtimeOf(hanging, { timeoutMs: 1000 });
  const pending = runtime.run({ actor: '冯老六', packet, prompt, signal: controller.signal, timeoutMs: 1000 });
  setTimeout(() => controller.abort(new Error('scene withdrawn')), 20);
  const cancelled = await pending;
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.code, 'actor_cancelled');
  assert.equal(hanging.activations[0].disposed, 1);
  assert.equal(peekActorBinding(hanging.calls[0].childId), undefined);
});

test('F4 时限：时限到点返回 timeout，不当作沉默，也不残留句柄', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost({ run: async () => new Promise(() => undefined) });
  const started = Date.now();
  const result = await runtimeOf(host).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'timeout');
  assert.equal(result.code, 'actor_timeout');
  assert.ok(Date.now() - started >= 900);
  assert.equal(host.activations[0].disposed, 1);
  assert.equal(peekActorBinding(host.calls[0].childId), undefined);
});

test('F4 跟随本次模型选择：请求头换了，子会话也跟着换', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  host.agent.session.requestHeader = () => ({ config: { provider: 'other', model: 'other-model', reasoningEffort: 'high' } });
  const result = await runtimeOf(host).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'candidate');
  assert.deepEqual(host.calls[0].agentOptions, { provider: 'other', model: 'other-model', reasoningEffort: 'high' });
  assert.deepEqual(result.evidence.model, { provider: 'other', model: 'other-model', reasoningEffort: 'high' });
});

test('F4 演员工具在原生运行时不可用时零派发：返回明确失败，不建场景记录', async t => {
  resetActorBindingsForTests();
  const root = await mkdtemp(join(tmpdir(), 'dsh-writing-f4-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dsh = createFakeDshHost({ root });
  const native = createNativeHost({ provider: null });
  dsh.services.set('agentPresets', native.presets);
  dsh.services.set('subagents', native.subagents);
  dsh.services.set('llm', native.llm);
  const actor = createActorTool({
    ctx: dsh.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent: 3,
    timeoutMs: 1000,
    maxBeats: 2,
  });
  const opened = await actor.tool.execute({
    action: 'open', opening: true,
    scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }] },
  }, dsh.exec());
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, dsh.exec());
  assert.equal(dispatched.ok, false, JSON.stringify(dispatched));
  assert.equal(dispatched.code, 'actor_isolation_unavailable');
  assert.equal(native.calls.length, 0);
  actor.dispose();
});

test('F4 证据：记录过滤数量与最终材料哈希，不含环境正文', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost({ observeDetail: { strippedContexts: 1 } });
  const result = await runtimeOf(host).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.equal(result.evidence.strippedContexts, 1);
  assert.equal(result.evidence.finalMaterialSha256, result.evidence.promptSha256);
  assert.equal(result.evidence.rejectionReason, undefined);
  assert.equal(JSON.stringify(result.evidence).includes('runtime-context'), false);
});

test('F4 证据：守卫拒绝原因可见但不含环境正文；仍按失败返回', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost({ observe: false, observeFailure: '演员请求的最终材料不合规；未发送' });
  const result = await runtimeOf(host).run({ actor: '冯老六', packet, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'failed');
  assert.equal(result.code, 'actor_isolation_unverified');
  assert.equal(result.evidence.requestVerified, false);
  assert.equal(result.evidence.rejectionReason, '演员请求的最终材料不合规；未发送');
  assert.equal(JSON.stringify(result.evidence).includes('HOST-RUNTIME'), false);
});

test('F4 取消后晚到激活句柄回收：不残留、不重复派发', async () => {
  resetActorBindingsForTests();
  const host = createNativeHost();
  let disposed = 0;
  let activations = 0;
  host.subagents.startActivation = async spec => {
    activations += 1;
    await new Promise(resolve => setTimeout(resolve, 80));
    return {
      childId: spec.childId,
      name: 'late-child',
      result: new Promise(() => undefined),
      async dispose() { disposed += 1; },
    };
  };
  const controller = new AbortController();
  const runtime = runtimeOf(host, { timeoutMs: 1000 });
  const pending = runtime.run({ actor: '冯老六', packet, prompt, signal: controller.signal, timeoutMs: 1000 });
  setTimeout(() => controller.abort(new Error('cancel after dispatch')), 10);
  const result = await pending;
  assert.equal(result.status, 'cancelled');
  assert.equal(activations, 1);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(disposed, 1, '晚到的激活句柄必须释放');
});