/**
 * F4 原生适配的宿主替身：只实现本插件声明的 Service 形状。
 *
 * 它不是 DSH 宿主，也不调用模型；用来核对发出前的隔离预检、启动参数、
 * 结果校验、超时/取消与句柄清理。真实子会话与模型回包待验。
 */

import { ACTOR_BOUNDARY } from '../../dist/domain/actor-context.js';
import { markActorFailure, markActorObserved } from '../../dist/adapters/desktop/actor-binding.js';

export const actorPromptText = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1}';

/** 一个看起来正常的演员预设声明。 */
export function actorPresetDocument(prefix = ACTOR_BOUNDARY) {
  return [
    '- id: persona',
    "  name: '@deepseek-ai/dsh-persona'",
    '  config:',
    '    complete: true',
    '    includeRuntimeContext: false',
    '    prefix: |-',
    `      ${prefix}`,
    '- id: actor-scope',
    "  name: '@local/dsh-writing/actor-scope'",
    '',
  ].join('\n');
}

/**
 * 建一个宿主替身。
 * @param options.provider 子会话后端；默认全新上下文、全部能力。
 * @param options.document 预设声明文本；默认正常。
 * @param options.register 预设 register 行为。
 * @param options.route 当前模型路由。
 * @param options.run 自定义激活执行器。
 */
export function createNativeHost({
  provider,
  document = actorPresetDocument(),
  existingPreset = true,
  register,
  route = { provider: 'deepseek', model: 'deepseek-chat' },
  run,
  observe = true,
  observeDetail,
  observeFailure,
} = {}) {
  const calls = [];
  const activations = [];
  const presetEvents = { resolved: 0, registered: 0, documents: 0 };
  const agent = {
    id: 'session-writer-1',
    session: {
      id: 'session-writer-1',
      header: { cwd: 'C:/work/book-a', id: 'session-writer-1' },
      requestHeader: () => ({ config: route }),
    },
    options: route,
  };
  const subagents = {
    getProvider(name) {
      if (name !== 'spawn') return undefined;
      if (provider === null) return undefined;
      return provider ?? {
        name: 'spawn',
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
        inheritsParentContext: false,
      };
    },
    async startActivation(spec) {
      calls.push(spec);
      const activation = {
        childId: spec.childId,
        name: 'actor-child',
        messageId: 'message-1',
        result: undefined,
        disposed: 0,
        async dispose() { this.disposed += 1; },
      };
      activation.result = run === undefined
        ? Promise.resolve({ stopReason: 'completed', structured: { outcome: 'speak', text: '“我那鞋是新的。”' } })
        : run(spec, activation);
      activations.push(activation);
      if (observeFailure !== undefined) markActorFailure(spec.childId, observeFailure);
      else if (observe) markActorObserved(spec.childId, ['structured_output'], observeDetail);
      return activation;
    },
  };
  const llm = {
    calls: [],
    async resolveCallConfig(config, signal) {
      this.calls.push(config);
      void signal;
      return { ...config };
    },
  };
  const workingDirectory = { get: () => 'C:/work/book-a' };
  const presets = {
    async resolve(id) {
      presetEvents.resolved += 1;
      if (existingPreset) return { id };
      throw new Error(`Unknown agent preset: ${id}`);
    },
    async readDocument(id) {
      presetEvents.documents += 1;
      return { agentPreset: id, content: document };
    },
    async register(definition) {
      presetEvents.registered += 1;
      if (register !== undefined) return register(definition);
      existingPreset = true;
      return async () => undefined;
    },
  };
  const services = new Map([
    ['agentPresets', presets],
    ['subagents', subagents],
    ['llm', llm],
    ['workingDirectory', workingDirectory],
  ]);
  const ctx = {
    get: name => services.get(name),
    tools: { register: () => () => undefined, definitions: () => [], restrict: () => () => undefined, guard: () => () => undefined },
    effect: () => undefined,
  };
  return {
    ctx, agent, subagents, presets, llm, calls, activations, presetEvents,
    setService: (name, value) => services.set(name, value),
    removeService: name => services.delete(name),
  };
}
