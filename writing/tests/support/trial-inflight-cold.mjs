/**
 * 0.2.43 试读在途原文 · 独立 Node 进程冷开辅助。
 *
 * 只凭工作区目录、绑定号和现场参数，从磁盘重新构造离线宿主与真实工具定义，
 * 不共享父进程的任何内存状态、缓存或运行端；只执行 writing_actor_stage open，
 * 用来证明冷进程能读到该绑定选中版的主笔在途原文且不调用演员。
 *
 * 用法：node trial-inflight-cold.mjs <root> <trialTaskId> <sceneJson>
 * 输出：单行 JSON（不删除工作区、不写任何文件）。
 */
import { createActorTool } from '../../dist/adapters/desktop/actor-tools.js';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { createFakeActorRuntime } from './fake-actor-runtime.mjs';
import { createFakeDshHost } from './fake-dsh-host.mjs';

const [root, trialTaskId, sceneJson] = process.argv.slice(2);
if (!root || !trialTaskId || !sceneJson) {
  process.stderr.write('usage: trial-inflight-cold.mjs <root> <trialTaskId> <sceneJson>\n');
  process.exit(2);
}
const scene = JSON.parse(sceneJson);

const host = createFakeDshHost({ root });
// stage 试读的 writing_preview 需要宿主的只读展示通道；本进程只 open，不生成卡。
host.services.set('sessionProjections', { register() { return () => undefined; } });
apply(host.ctx, { stageTrialOnly: true, omitTools: ['writing_actor_stage'] });
const runtime = createFakeActorRuntime({ responses: {} });
const actor = createActorTool({
  ctx: host.ctx,
  actorPreset: 'writing-character-actor',
  ensurePreset: async () => ({ ok: true }),
  maxConcurrent: 3,
  timeoutMs: 2000,
  maxBeats: 2,
  stageTrialOnly: true,
  createRuntime: () => runtime,
});
host.ctx.tools.register(actor.tool);

const sessionId = 'inflight-cold-session';
const exec = host.exec({
  id: sessionId,
  session: { id: sessionId, header: { cwd: root } },
});
const definition = host.registered.get('writing_actor_stage');
if (!definition) throw new Error('cold helper 未注册 writing_actor_stage');
const result = await definition.execute({ action: 'open', trialTaskId, scene }, exec);
const render = (definition.output?.render?.({}, result) ?? [])
  .map(block => (typeof block?.text === 'string' ? block.text : ''))
  .join('\n');

const output = {
  ok: result?.ok === true,
  code: typeof result?.code === 'string' ? result.code : null,
  action: typeof result?.action === 'string' ? result.action : null,
  hasTrialInflight: result !== null && typeof result === 'object' && Object.hasOwn(result, 'trialInflight'),
  trialInflight: result?.trialInflight ?? null,
  sceneId: typeof result?.scene?.sceneId === 'string' ? result.scene.sceneId : null,
  versionId: typeof result?.scene?.trialBinding?.versionId === 'string' ? result.scene.trialBinding.versionId : null,
  trialTaskId: typeof result?.scene?.trialTaskId === 'string' ? result.scene.trialTaskId : null,
  render,
  actorCalls: runtime.calls.length,
};
actor.dispose();
process.stdout.write(JSON.stringify(output));
