/**
 * F4 宿主运行环境正文过滤的拦截器链。
 *
 * 只对已绑定的演员会话生成过滤副本；原 options 不改写，最终请求重新核准后才标记
 * 已核对。覆盖：两人并发、原输入不可变、正常父会话/无绑定、额外消息零下发、
 * 其他来源、重入死循环、最终请求不合规、脱敏统计。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createNativeActorRuntime } from '../dist/adapters/desktop/actor-runtime.js';
import { createNativeHost } from './support/fake-native-host.mjs';
import { createActorPresetManager, setActiveActorPresetId } from '../dist/adapters/desktop/actor-preset.js';
import { apply as applyActorScope } from '../dist/adapters/desktop/actor-scope.js';
import {
  ACTOR_STRUCTURED_TOOL,
  ACTOR_SYSTEM_PROMPT,
  bindActor,
  peekActorBinding,
  resetActorBindingsForTests,
} from '../dist/adapters/desktop/actor-binding.js';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const prompt = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"P1"}';
const ENV = 'HOST-RUNTIME-CONTEXT-CANARY';
const systemBlock = [{ type: 'text', text: ACTOR_SYSTEM_PROMPT }];
const userBlock = [{ type: 'text', text: prompt }];
const envMessage = { role: 'user', content: [{ type: 'text', text: ENV }], source: { kind: 'runtime-context' } };

function baseOptions(childId, overrides = {}) {
  return {
    sessionId: childId,
    messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }, envMessage],
    tools: [{ name: ACTOR_STRUCTURED_TOOL }],
    ...overrides,
  };
}

/**
 * 作用域替身：llm.stream 会像真实宿主一样重入一次 llm/stream 监听器。
 * @param options.rewriteFinal 可选：内层重入前替换最终 options，用于测试“最终请求不合规”。
 * @param options.reenterWithOriginal 可选：模拟过滤失败后仍重入原请求，测试防死循环。
 */
function harness({ rewriteFinal, reenterWithOriginal = false, actorPresetId, useGet = false } = {}) {
  const handlers = new Map();
  const calls = { restrict: [], guard: undefined, suppress: 0, llmStreams: [], next: 0 };
  const agents = new Map();
  const projections = new Map();
  const projectedPreset = session => projections.get(session.id) ?? session.header?.agentPreset ?? null;
  let listener;
  const ctx = {
    tools: {
      restrict(filter) { calls.restrict.push(filter); return () => undefined; },
      guard(check) { calls.guard = check; return () => undefined; },
    },
    systemPrompt: {
      suppressRuntimeContext() { calls.suppress += 1; return () => undefined; },
      section(section) { calls.section = section; return () => undefined; },
    },
    agents: {
      get(id) {
        return agents.get(id) ?? { session: { id, header: { agentPreset: 'writing-character-actor', origin: 'subagent', parentSession: 'parent-writer', isSeeded: false } } };
      },
    },
    agentPresets: {
      presetForSession(session) { return projectedPreset(session); },
    },
    llm: {
      stream(options) {
        calls.llmStreams.push(options);
        if (reenterWithOriginal) return listener(options.original ?? options, () => { calls.next += 1; return 'stream'; });
        const finalOptions = rewriteFinal === undefined ? options : rewriteFinal(options);
        return listener(finalOptions, () => { calls.next += 1; return 'stream'; });
      },
    },
    on(event, fn) {
      const list = handlers.get(event) ?? [];
      list.push(fn);
      handlers.set(event, list);
      if (event === 'llm/stream') listener = fn;
      return () => undefined;
    },
  };
  if (useGet) {
    ctx.get = name => name === 'agents' ? { get: id => agents.get(id) } : name === 'agentPresets' ? { presetForSession: session => projectedPreset(session) } : undefined;
    delete ctx.agents;
    delete ctx.agentPresets;
  }
  applyActorScope(ctx, actorPresetId === undefined ? {} : { actorPresetId });
  return { ctx, calls, listener, agents, handlers, projections };
}

function bind(childId, actor = childId, material = prompt) {
  bindActor({ childId, parentId: 'parent-writer', actor, prompt: material });
  return peekActorBinding(childId);
}

test('运行时环境过滤：只重放去掉 runtime-context 的副本，原输入不改写，最终核准后才标记', () => {
  resetActorBindingsForTests();
  const h = harness();
  const binding = bind('child-strip');
  const original = baseOptions('child-strip');
  const originalMessages = [...original.messages];
  const originalObjects = [...original.messages];
  let outerNext = 0;
  const returned = h.listener(original, () => { outerNext += 1; return 'outer'; });
  assert.equal(returned, 'stream');
  assert.equal(h.calls.llmStreams.length, 1);
  assert.equal(h.calls.llmStreams[0].messages.length, 2, '最终请求没有环境消息');
  assert.equal(h.calls.llmStreams[0].messages.some(message => message.source?.kind === 'runtime-context'), false);
  assert.equal(h.calls.next, 1, '只对最终副本下发一次');
  assert.equal(outerNext, 0, '原请求没有直接下发');
  assert.equal(original.messages.length, 3, '原数组长度不变');
  assert.deepEqual(original.messages, originalMessages, '原数组元素顺序不变');
  originalObjects.slice(0, 2).forEach((message, index) => {
    assert.equal(original.messages[index], message, '原消息对象不被替换/改写');
    assert.equal(h.calls.llmStreams[0].messages[index] === message, true, '过滤副本复用原消息对象');
  });
  assert.equal(binding.observed, true);
  assert.equal(binding.strippedContexts, 1);
  assert.equal(binding.finalMaterialSha256, sha(prompt));
  assert.equal(binding.failure, undefined);
  const summary = JSON.stringify(binding);
  assert.equal(summary.includes(ENV), false, '脱敏摘要不含环境正文');
});

test('两人并发：各自只过滤自己的环境消息，互不串人、各自只下发一次', () => {
  resetActorBindingsForTests();
  const h = harness();
  const promptB = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"P2"}';
  const first = bind('child-a', 'P1');
  const second = bind('child-b', 'P2', promptB);
  const optionsA = baseOptions('child-a');
  const optionsB = {
    ...baseOptions('child-b'),
    messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: [{ type: 'text', text: promptB }] }, { ...envMessage, content: [{ type: 'text', text: 'ENV-B' }] }],
  };
  let nextA = 0; let nextB = 0;
  h.listener(optionsA, () => { nextA += 1; return 'A'; });
  h.listener(optionsB, () => { nextB += 1; return 'B'; });
  assert.equal(h.calls.llmStreams.length, 2);
  assert.equal(h.calls.next, 2);
  assert.equal(nextA, 0);
  assert.equal(nextB, 0);
  assert.equal(first.observed, true);
  assert.equal(second.observed, true);
  assert.equal(first.strippedContexts, 1);
  assert.equal(second.strippedContexts, 1);
  assert.equal(first.finalMaterialSha256, sha(prompt));
  assert.equal(second.finalMaterialSha256, sha(promptB));
  assert.equal(h.calls.llmStreams[0].messages.some(message => message.content?.[0]?.text === 'ENV-B'), false);
  assert.equal(h.calls.llmStreams[1].messages.some(message => message.content?.[0]?.text === ENV), false);
});

test('正常父会话/无绑定原样下发，不过滤、不改写', () => {
  resetActorBindingsForTests();
  const h = harness();
  h.agents.set('parent-session', { session: { id: 'parent-session', header: { agentPreset: 'writing' } } });
  const original = baseOptions('parent-session');
  let next = 0;
  const returned = h.listener(original, () => { next += 1; return 'parent'; });
  assert.equal(returned, 'parent');
  assert.equal(next, 1);
  assert.equal(h.calls.llmStreams.length, 0, '没有重放');
  assert.equal(original.messages.length, 3);
  assert.equal(original.messages[2], envMessage);
});

test('额外消息、其他来源、双材料都在下发前拒绝：next 与重放都为零', () => {
  resetActorBindingsForTests();
  const cases = [
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }, { role: 'user', content: [{ type: 'text', text: '额外消息' }] }, envMessage] }, /材料包|额外/u],
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock, source: { kind: 'tool' } }, envMessage] }, /来源/u],
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }, { role: 'user', content: userBlock }, envMessage] }, /材料包|额外/u],
    [{ tools: [{ name: ACTOR_STRUCTURED_TOOL }, { name: 'read' }] }, /工具面/u],
  ];
  cases.forEach(([override, pattern], index) => {
    resetActorBindingsForTests();
    const h = harness();
    const binding = bind(`child-bad-${String(index)}`);
    let next = 0;
    assert.throws(() => h.listener(baseOptions(`child-bad-${String(index)}`, override), () => { next += 1; }), pattern);
    assert.equal(next, 0);
    assert.equal(h.calls.llmStreams.length, 0);
    assert.equal(binding.observed, false);
    assert.match(binding.failure, pattern);
    assert.equal(binding.failure.includes(ENV), false, '拒绝原因不含环境正文');
  });
});

test('重入死循环防护：过滤后仍重入原环境请求时直接拒绝，不再重放', () => {
  resetActorBindingsForTests();
  const h = harness({ reenterWithOriginal: true });
  const binding = bind('child-loop');
  const original = baseOptions('child-loop');
  original.original = original;
  let next = 0;
  assert.throws(() => h.listener(original, () => { next += 1; }), /重复过滤|运行环境/u);
  assert.equal(next, 0);
  assert.equal(h.calls.llmStreams.length, 1, '只尝试一次重放');
  assert.equal(binding.observed, false);
  assert.match(binding.failure, /重复过滤|运行环境/u);
});

test('最终请求不合规：不得标记已核对，也不下发', () => {
  resetActorBindingsForTests();
  const h = harness({
    rewriteFinal: options => ({ ...options, tools: [{ name: ACTOR_STRUCTURED_TOOL }, { name: 'read' }] }),
  });
  const binding = bind('child-final-bad');
  const original = baseOptions('child-final-bad');
  let next = 0;
  assert.throws(() => h.listener(original, () => { next += 1; }), /工具面/u);
  assert.equal(next, 0);
  assert.equal(binding.observed, false);
  assert.match(binding.failure, /工具面/u);
});

test('已核对后的第二次请求仍拒绝；过滤副本不含环境正文', () => {
  resetActorBindingsForTests();
  const h = harness();
  const binding = bind('child-repeat');
  const original = baseOptions('child-repeat');
  h.listener(original, () => undefined);
  assert.equal(binding.observed, true);
  assert.throws(() => h.listener({
    sessionId: 'child-repeat',
    messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }],
    tools: [{ name: ACTOR_STRUCTURED_TOOL }],
  }, () => undefined), /重复请求|第二次/u);
  assert.equal(binding.failure, '同一次演员调用出现第二次模型请求；未发送');
  assert.equal(JSON.stringify(h.calls.llmStreams).includes(ENV), false, '实际重放不含环境正文');
});

test('适配器链集成：有宿主环境消息的演员请求过滤后成功结束并标记已核对', async () => {
  resetActorBindingsForTests();
  const scope = harness();
  const host = createNativeHost();
  const baseCtx = host.ctx;
  const combined = {
    ...scope.ctx,
    get: name => baseCtx.get(name),
    effect: baseCtx.effect,
  };
  host.ctx = combined;
  let disposed = 0;
  host.subagents.startActivation = async spec => {
    host.calls.push(spec);
    scope.agents.set(spec.childId, { session: { id: spec.childId, header: { origin: 'subagent', parentSession: host.agent.session.id, isSeeded: false, agentPreset: 'writing-character-actor' } } });
    scope.listener(baseOptions(spec.childId), () => { scope.calls.next += 1; return 'stream'; });
    return {
      childId: spec.childId,
      name: 'child',
      result: Promise.resolve({ stopReason: 'completed', structured: { outcome: 'speak', text: '“好。”' } }),
      async dispose() { disposed += 1; },
    };
  };
  const runtime = createNativeActorRuntime({
    ctx: host.ctx,
    agent: host.agent,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    timeoutMs: 1000,
  });
  const result = await runtime.run({ actor: 'P1', packet: {}, prompt, signal: new AbortController().signal, timeoutMs: 1000 });
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.equal(result.evidence.requestVerified, true);
  assert.equal(result.evidence.strippedContexts, 1);
  assert.equal(result.evidence.finalMaterialSha256, sha(prompt));
  assert.equal(host.calls.length, 1, '只派发一次');
  assert.equal(scope.calls.llmStreams.length, 1, '只重放一次过滤副本');
  assert.equal(scope.calls.next, 1, '只下发一次');
  assert.equal(disposed, 1);
});
test('适配器链两人并发：各自只过滤自己的环境消息并各自成功结束', async () => {
  resetActorBindingsForTests();
  const scope = harness();
  const host = createNativeHost();
  const baseCtx = host.ctx;
  host.ctx = { ...scope.ctx, get: name => baseCtx.get(name), effect: baseCtx.effect };
  const promptB = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"P2"}';
  let disposed = 0;
  host.subagents.startActivation = async spec => {
    const material = host.calls.length === 0 ? prompt : promptB;
    host.calls.push(spec);
    scope.agents.set(spec.childId, { session: { id: spec.childId, header: { origin: 'subagent', parentSession: host.agent.session.id, isSeeded: false, agentPreset: 'writing-character-actor' } } });
    scope.listener({
      sessionId: spec.childId,
      messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: [{ type: 'text', text: material }] }, { ...envMessage, content: [{ type: 'text', text: `ENV-${spec.childId}` }] }],
      tools: [{ name: ACTOR_STRUCTURED_TOOL }],
    }, () => { scope.calls.next += 1; return 'stream'; });
    return {
      childId: spec.childId,
      name: spec.childId,
      result: Promise.resolve({ stopReason: 'completed', structured: { outcome: 'silent', text: '' } }),
      async dispose() { disposed += 1; },
    };
  };
  const runtime = createNativeActorRuntime({
    ctx: host.ctx,
    agent: host.agent,
    actorPreset: 'writing-character-actor',
    ensurePreset: async () => ({ ok: true }),
    timeoutMs: 1000,
  });
  const [a, b] = await Promise.all([
    runtime.run({ actor: 'P1', packet: {}, prompt, signal: new AbortController().signal, timeoutMs: 1000 }),
    runtime.run({ actor: 'P2', packet: {}, prompt: promptB, signal: new AbortController().signal, timeoutMs: 1000 }),
  ]);
  assert.equal(a.status, 'candidate', JSON.stringify(a));
  assert.equal(b.status, 'candidate', JSON.stringify(b));
  assert.equal(a.evidence.strippedContexts, 1);
  assert.equal(b.evidence.strippedContexts, 1);
  assert.equal(a.evidence.finalMaterialSha256, sha(prompt));
  assert.equal(b.evidence.finalMaterialSha256, sha(promptB));
  assert.equal(host.calls.length, 2);
  assert.equal(scope.calls.llmStreams.length, 2);
  assert.equal(scope.calls.next, 2);
  assert.equal(disposed, 2);
  assert.equal(JSON.stringify(scope.calls.llmStreams).includes('ENV-'), false);
});
test('演员身份无绑定：预设菜单会话在下发前停止，零请求', () => {
  resetActorBindingsForTests();
  const h = harness();
  const original = baseOptions('menu-actor');
  let next = 0;
  assert.throws(() => h.listener(original, () => { next += 1; return 'stream'; }), /未绑定|已过期|已取消|演员子会话/u);
  assert.equal(next, 0);
  assert.equal(h.calls.llmStreams.length, 0);
  const created = h.handlers.get('agent/created')[0];
  assert.doesNotThrow(() => created({ agent: { session: { id: 'menu-actor', header: { agentPreset: 'writing-character-actor' } } } }));
});

test('普通主写手无绑定：不进入演员守卫，原样放行', () => {
  resetActorBindingsForTests();
  const h = harness();
  h.agents.set('writer-normal', { session: { id: 'writer-normal', header: { agentPreset: 'writing' } } });
  const original = baseOptions('writer-normal');
  let next = 0;
  const returned = h.listener(original, () => { next += 1; return 'writer'; });
  assert.equal(returned, 'writer');
  assert.equal(next, 1);
  assert.equal(h.calls.llmStreams.length, 0);
  assert.equal(original.messages.length, 3);
});

test('过期/关闭的演员绑定：按演员身份停止，不回落成普通会话', () => {
  resetActorBindingsForTests();
  const h = harness();
  const handle = bindActor({ childId: 'expired-actor', parentId: 'parent-writer', actor: 'P1', prompt });
  handle.close();
  let next = 0;
  assert.throws(() => h.listener(baseOptions('expired-actor'), () => { next += 1; return 'stream'; }), /未绑定|已过期|已取消/u);
  assert.equal(next, 0);
  assert.equal(h.calls.llmStreams.length, 0);
});

test('演员来源/父会话不符：在下发前停止', () => {
  resetActorBindingsForTests();
  const h = harness();
  bindActor({ childId: 'wrong-parent', parentId: 'parent-writer', actor: 'P1', prompt });
  h.agents.set('wrong-parent', {
    session: { id: 'wrong-parent', header: { agentPreset: 'writing-character-actor', origin: 'subagent', parentSession: 'other-parent', isSeeded: false } },
  });
  let next = 0;
  assert.throws(() => h.listener(baseOptions('wrong-parent'), () => { next += 1; return 'stream'; }), /来源|父会话|身份/u);
  assert.equal(next, 0);
});

test('自定义演员预设 ID：精确匹配本预设，普通预设照常放行', () => {
  resetActorBindingsForTests();
  const h = harness({ actorPresetId: 'custom-actor-preset' });
  h.agents.set('custom-actor', { session: { id: 'custom-actor', header: { agentPreset: 'custom-actor-preset' } } });
  assert.throws(() => h.listener(baseOptions('custom-actor'), () => undefined), /未绑定|已过期|已取消|演员子会话/u);
  h.agents.set('writer-normal', { session: { id: 'writer-normal', header: { agentPreset: 'writing' } } });
  let next = 0;
  h.listener(baseOptions('writer-normal'), () => { next += 1; return 'writer'; });
  assert.equal(next, 1, '不同 ID 的普通预设不被当成演员');
});
test('自定义演员预设 ID：即使行配置未送达，也按模块当前 ID 精确识别', () => {
  resetActorBindingsForTests();
  createActorPresetManager({ get: () => undefined }, 'module-custom-actor');
  try {
    const h = harness();
    h.agents.set('module-custom', { session: { id: 'module-custom', header: { agentPreset: 'module-custom-actor' } } });
    assert.throws(() => h.listener(baseOptions('module-custom'), () => undefined), /未绑定|已过期|已取消|演员子会话/u);
    h.agents.set('writer-normal', { session: { id: 'writer-normal', header: { agentPreset: 'writing' } } });
    let next = 0;
    h.listener(baseOptions('writer-normal'), () => { next += 1; return 'writer'; });
    assert.equal(next, 1);
  } finally {
    setActiveActorPresetId('writing-character-actor');
  }
});
test('Host get 读取身份服务：预设菜单演员仍然在下发前停止', () => {
  resetActorBindingsForTests();
  const h = harness({ useGet: true });
  h.agents.set('menu-actor-get', { session: { id: 'menu-actor-get', header: { agentPreset: 'writing-character-actor' } } });
  let next = 0;
  assert.throws(() => h.listener(baseOptions('menu-actor-get'), () => { next += 1; return 'stream'; }), /未绑定|已过期|已取消|演员子会话/u);
  assert.equal(next, 0);
});
test('当前预设优先：历史 header=standard、当前投影=演员，无绑定必须零下发', () => {
  resetActorBindingsForTests();
  const h = harness();
  h.agents.set('switched-actor', { session: { id: 'switched-actor', header: { agentPreset: 'standard', origin: 'subagent', parentSession: 'parent-writer' } } });
  h.projections.set('switched-actor', 'writing-character-actor');
  let next = 0;
  assert.throws(() => h.listener(baseOptions('switched-actor'), () => { next += 1; return 'stream'; }), /未绑定|已过期|已取消|演员子会话/u);
  assert.equal(next, 0);
  assert.equal(h.calls.llmStreams.length, 0);
});

test('当前预设优先：历史 header=standard、当前投影=writing，普通主写手原样下发', () => {
  resetActorBindingsForTests();
  const h = harness();
  h.agents.set('standard-to-writing', { session: { id: 'standard-to-writing', header: { agentPreset: 'standard' } } });
  h.projections.set('standard-to-writing', 'writing');
  const original = baseOptions('standard-to-writing');
  let next = 0;
  assert.equal(h.listener(original, () => { next += 1; return 'writer'; }), 'writer');
  assert.equal(next, 1);
  assert.equal(h.calls.llmStreams.length, 0);
  assert.equal(original.messages.length, 3);
});

test('当前预设优先：历史 header=演员、当前投影=writing，也不再强行套演员范围', () => {
  resetActorBindingsForTests();
  const h = harness();
  h.agents.set('actor-to-writing', { session: { id: 'actor-to-writing', header: { agentPreset: 'writing-character-actor' } } });
  h.projections.set('actor-to-writing', 'writing');
  let next = 0;
  h.listener(baseOptions('actor-to-writing'), () => { next += 1; return 'writer'; });
  assert.equal(next, 1);
});

test('当前预设优先：绑定撤销但当前投影仍是演员，零下发', () => {
  resetActorBindingsForTests();
  const h = harness();
  const handle = bindActor({ childId: 'revoked-actor', parentId: 'parent-writer', actor: 'P1', prompt });
  handle.close();
  h.agents.set('revoked-actor', { session: { id: 'revoked-actor', header: { agentPreset: 'standard', origin: 'subagent', parentSession: 'parent-writer' } } });
  h.projections.set('revoked-actor', 'writing-character-actor');
  let next = 0;
  assert.throws(() => h.listener(baseOptions('revoked-actor'), () => { next += 1; return 'stream'; }), /未绑定|已过期|已取消/u);
  assert.equal(next, 0);
});

test('已绑定演员：历史 header=standard、当前投影=演员仍按原校验与过滤放行', () => {
  resetActorBindingsForTests();
  const h = harness();
  const binding = bind('bound-switched');
  h.agents.set('bound-switched', { session: { id: 'bound-switched', header: { agentPreset: 'standard', origin: 'subagent', parentSession: 'parent-writer', isSeeded: false } } });
  h.projections.set('bound-switched', 'writing-character-actor');
  const original = baseOptions('bound-switched');
  assert.equal(h.listener(original, () => undefined), 'stream');
  assert.equal(binding.observed, true);
  assert.equal(binding.strippedContexts, 1);
  assert.equal(h.calls.llmStreams.length, 1);
  h.calls.llmStreams[0].messages.forEach(message => assert.notEqual(message.source?.kind, 'runtime-context'));
});

test('当前预设优先：自定义 ID 下 header=standard、投影=自定义演员仍零下发；投影=writing 放行', () => {
  resetActorBindingsForTests();
  const h = harness({ actorPresetId: 'custom-switch-actor' });
  h.agents.set('custom-switched', { session: { id: 'custom-switched', header: { agentPreset: 'standard' } } });
  h.projections.set('custom-switched', 'custom-switch-actor');
  assert.throws(() => h.listener(baseOptions('custom-switched'), () => undefined), /未绑定|已过期|已取消|演员子会话/u);
  h.agents.set('custom-writing', { session: { id: 'custom-writing', header: { agentPreset: 'standard' } } });
  h.projections.set('custom-writing', 'writing');
  let next = 0;
  h.listener(baseOptions('custom-writing'), () => { next += 1; return 'writer'; });
  assert.equal(next, 1);
});

test('agent/created 与 llm/stream 都用当前投影：历史 standard + 当前演员无绑定仍在下发前停止', () => {
  resetActorBindingsForTests();
  const h = harness();
  const created = h.handlers.get('agent/created')[0];
  const agent = { session: { id: 'created-switched', header: { agentPreset: 'standard' } } };
  h.agents.set('created-switched', agent);
  h.projections.set('created-switched', 'writing-character-actor');
  assert.doesNotThrow(() => created({ agent }));
  assert.throws(() => h.listener(baseOptions('created-switched'), () => undefined), /未绑定|已过期|已取消|演员子会话/u);
});