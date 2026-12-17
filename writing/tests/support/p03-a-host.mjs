/**
 * 0.2.45 A 线黑盒夹具：真实写作工具注册 + 确定性演员替身 + 可选说听存储。
 *
 * 只用合成编号、临时工作区与本地 Node；不调用真实模型、演员或外部服务。
 * 该文件只服务 tests/p03-a-stage.test.mjs，不是生产适配器。
 */
import { createActorTool } from '../../dist/adapters/desktop/actor-tools.js';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { StageSpeechEvidence } from '../../dist/application/stage-speech.js';
import { callerFor, createEmptyRoot, createProject } from './bound-beat-fixture.mjs';
import { createFakeActorRuntime } from './fake-actor-runtime.mjs';
import { createFakeDshHost } from './fake-dsh-host.mjs';

/** 最省材料：只给空知识与关系；需要近况/私念对照的测试自行注入。 */
export const emptyMaterials = {
  async load() { return { ok: true, knowledge: [], relationships: [] }; },
};

/**
 * 建一个真实宿主 + 写作工具 + 本插件的 writing_actor_stage（可换替身运行时）。
 * mode='stage' 对应 stageTrialOnly；mode='normal' 对应普通模式（仅 characterStage）。
 * root 省略时自动建一个带第一章的合成作品；首章测试请传入 createEmptyRoot() 的目录。
 */
export async function createP03ActorHost(t, {
  mode = 'stage',
  root,
  responses = {},
  runtime: providedRuntime,
  materials = emptyMaterials,
  maxConcurrent = 4,
  maxBeats = 4,
  timeoutMs = 2000,
  speech = false,
} = {}) {
  const fixture = root === undefined ? await createProject(t) : undefined;
  const workRoot = root ?? fixture.root;
  const host = createFakeDshHost({ root: workRoot });
  t.after(() => host.dispose());
  host.services.set('sessionProjections', { register() { return () => undefined; } });
  if (mode === 'stage') apply(host.ctx, { stageTrialOnly: true, omitTools: ['writing_actor_stage'] });
  else apply(host.ctx, { characterStage: true, omitTools: ['writing_actor_stage'] });
  const runtime = providedRuntime ?? createFakeActorRuntime({ responses });
  const speechEvidence = speech === true
    ? new StageSpeechEvidence({ nextRef: (() => { let n = 0; return () => `p03-speech-${String(++n)}`; })() })
    : undefined;
  const actor = createActorTool({
    ctx: host.ctx,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    maxConcurrent,
    timeoutMs,
    maxBeats,
    stageTrialOnly: mode === 'stage',
    materials,
    ...(speechEvidence === undefined ? {} : { speechEvidence }),
    createRuntime: () => runtime,
  });
  t.after(() => actor.dispose());
  host.ctx.tools.register(actor.tool);
  const c = callerFor(host, workRoot);
  return { fixture, root: workRoot, host, actor, runtime, speech: speechEvidence, c, call: c.call, render: c.render };
}

/**
 * 按开场方式建好一个真实场次：registered=true 的普通续写场，或 opening 的未登记首章。
 * 返回 setup 结果与 opened/sceneId/continuationId，供各用例继续 dispatch/select/next。
 */
export async function openP03Scene(t, {
  participants = [{ holder: 'P01', feedback: 'now' }, { holder: 'P02', feedback: 'now' }],
  scene = {},
  opening = false,
  ...hostOptions
} = {}) {
  const root = opening && hostOptions.root === undefined ? await createEmptyRoot(t) : hostOptions.root;
  const s = await createP03ActorHost(t, { ...hostOptions, ...(root === undefined ? {} : { root }) });
  let continuationId;
  if (!opening) {
    const begun = await s.call('writing_begin', {});
    if (begun.ok !== true) throw new Error(`writing_begin 失败：${JSON.stringify(begun)}`);
    continuationId = begun.continuationId;
  }
  const opened = await s.call('writing_actor_stage', {
    action: 'open',
    ...(opening ? { opening: true } : { continuationId }),
    scene: { location: '栈桥', participants, ...scene },
  });
  if (opened.ok !== true) throw new Error(`open 失败：${JSON.stringify(opened)}`);
  return { ...s, continuationId, opened, sceneId: opened.scene.sceneId };
}

/** 运行时包装：只把指定演员的候选回包标为 requestVerified=false，其他行为照旧。 */
export function runtimeWithUnverified(responses, unverified) {
  const base = createFakeActorRuntime({ responses });
  return {
    calls: base.calls,
    preflight: input => base.preflight(input),
    async run(request) {
      const outcome = await base.run(request);
      if (outcome.status === 'candidate' && unverified(request, outcome)) {
        return { ...outcome, evidence: { ...outcome.evidence, requestVerified: false } };
      }
      return outcome;
    },
  };
}
