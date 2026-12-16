/**
 * F4 演员子会话守卫：发请求之前的输入核对。
 *
 * 核对系统提示、材料包原文、工具面、会话身份；任何一项不符都拒绝发送。
 * 这是原生隔离失败时的最后一道闸，不是模型回包证据。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply as applyActorScope } from '../dist/adapters/desktop/actor-scope.js';
import {
  ACTOR_STRUCTURED_TOOL,
  ACTOR_SYSTEM_PROMPT,
  bindActor,
  peekActorBinding,
  resetActorBindingsForTests,
  validateActorRequest,
} from '../dist/adapters/desktop/actor-binding.js';

const prompt = '只反应眼前这一拍。仅使用下面的本角色材料：\n{"version":1,"actor":"冯老六"}';
const systemBlock = [{ type: 'text', text: ACTOR_SYSTEM_PROMPT }];
const userBlock = [{ type: 'text', text: prompt }];

function bindingFor(childId = 'child-1') {
  bindActor({ childId, parentId: 'parent-session-1', actor: '冯老六', prompt });
  return peekActorBinding(childId);
}

function options(overrides = {}) {
  return {
    sessionId: 'child-1',
    messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }],
    tools: [{ name: ACTOR_STRUCTURED_TOOL }],
    ...overrides,
  };
}

test('F4 守卫核对：正确的系统提示、材料包与单一结构化工具才放行', () => {
  resetActorBindingsForTests();
  const binding = bindingFor();
  const checked = validateActorRequest(options(), binding);
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual(checked.toolNames, [ACTOR_STRUCTURED_TOOL]);
  const withSystemOption = validateActorRequest(options({
    system: ACTOR_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userBlock }],
  }), binding);
  assert.equal(withSystemOption.ok, true);
  const both = validateActorRequest(options({ system: ACTOR_SYSTEM_PROMPT }), binding);
  assert.equal(both.ok, false);
  assert.match(both.reason, /多个系统提示/u);
});

test('F4 守卫核对：运行环境正文、旧历史、额外工具、别的材料、错系统提示都拒绝', () => {
  resetActorBindingsForTests();
  const binding = bindingFor();
  const cases = [
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }, { role: 'user', content: [{ type: 'text', text: '旧的写手历史' }] }] }, /材料包|旧对话/u],
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock, source: { kind: 'runtime-context' } }] }, /运行环境/u],
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: [{ type: 'text', text: '另一个人的材料' }] }] }, /材料包/u],
    [{ tools: [{ name: 'structured_output' }, { name: 'read' }] }, /工具面/u],
    [{ tools: [] }, /工具面/u],
    [{ messages: [{ role: 'system', content: [{ type: 'text', text: '你是写作助手。' }] }, { role: 'user', content: userBlock }] }, /系统提示/u],
    [{ sessionId: 'child-other' }, /会话身份/u],
    [{ messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'text', text: '再来一段' }] }] }, /用户消息|材料包/u],
  ];
  for (const [override, pattern] of cases) {
    const checked = validateActorRequest(options(override), binding);
    assert.equal(checked.ok, false, JSON.stringify(override));
    assert.match(checked.reason, pattern);
  }
});

/** 简易作用域替身：记录安装项，允许手动触发事件。 */
function scopeContext() {
  const handlers = new Map();
  const calls = { restrict: [], guard: undefined, suppress: 0, section: undefined };
  const agents = new Map();
  const ctx = {
    tools: {
      restrict(filter) { calls.restrict.push(filter); return () => undefined; },
      guard(check) { calls.guard = check; return () => undefined; },
    },
    systemPrompt: {
      suppressRuntimeContext() { calls.suppress += 1; return () => undefined; },
      section(section) { calls.section = section; return () => undefined; },
    },
    agents: { get(id) { return agents.get(id); } },
    agentPresets: { presetForSession(session) { return session.header?.agentPreset ?? null; } },
    on(event, listener) {
      const list = handlers.get(event) ?? [];
      list.push(listener);
      handlers.set(event, list);
      return () => undefined;
    },
  };
  const fire = (event, payload, extra) => {
    if (event === 'agent/created' && payload?.agent !== undefined) agents.set(payload.agent.session.id, payload.agent);
    const list = handlers.get(event) ?? [];
    return list.map(listener => listener(payload, extra));
  };
  return { ctx, calls, handlers, fire, agents };
}

test('F4 守卫安装：收窄工具面、压制运行环境正文、不给自己加第二份系统提示', () => {
  resetActorBindingsForTests();
  const scope = scopeContext();
  applyActorScope(scope.ctx);
  assert.deepEqual(scope.calls.restrict, [{ allow: [] }]);
  assert.equal(scope.calls.guard({ name: ACTOR_STRUCTURED_TOOL }), undefined);
  assert.equal(typeof scope.calls.guard({ name: 'read' }), 'string');
  assert.equal(scope.calls.suppress, 1);
  assert.equal(scope.calls.section, undefined, '人格由预设 persona 提供，避免完整段冲突');
});

test('F4 守卫运行：创建身份与父会话不符就拒绝，不记录为沉默', () => {
  resetActorBindingsForTests();
  const scope = scopeContext();
  applyActorScope(scope.ctx);
  const binding = bindingFor('child-1');
  assert.throws(() => scope.fire('agent/created', {
    agent: { session: { id: 'child-1', header: { origin: 'subagent', parentSession: 'someone-else' } } },
  })[0], /身份不符/u);
  assert.equal(peekActorBinding('child-1').failure, '人物子会话的来源、继承或父会话与登记不符；拒绝运行');
  assert.equal(binding.observed, false);
});

test('F4 守卫运行：正确的请求核对一次后放行，第二次模型请求直接拒绝', () => {
  resetActorBindingsForTests();
  const scope = scopeContext();
  applyActorScope(scope.ctx);
  bindingFor('child-2');
  scope.fire('agent/created', {
    agent: { session: { id: 'child-2', header: { origin: 'subagent', parentSession: 'parent-session-1', isSeeded: false } } },
  });
  const [listener] = scope.handlers.get('llm/stream');
  assert.equal(typeof listener, 'function');
  let calls = 0;
  const next = () => { calls += 1; return 'stream'; };
  const ok = {
    sessionId: 'child-2',
    messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: userBlock }],
    tools: [{ name: ACTOR_STRUCTURED_TOOL }],
  };
  assert.equal(listener(ok, next), 'stream');
  assert.equal(calls, 1);
  assert.equal(peekActorBinding('child-2').observed, true);
  assert.throws(() => listener(ok, next), /重复请求/u);
  assert.equal(calls, 1);
});

test('F4 守卫运行：材料或工具面不符时拒绝并留下失败原因，next 不会被调用', () => {
  resetActorBindingsForTests();
  const scope = scopeContext();
  applyActorScope(scope.ctx);
  bindingFor('child-3');
  scope.fire('agent/created', {
    agent: { session: { id: 'child-3', header: { origin: 'subagent', parentSession: 'parent-session-1', isSeeded: false } } },
  });
  const [listener] = scope.handlers.get('llm/stream');
  let calls = 0;
  assert.throws(() => listener({
    sessionId: 'child-3',
    messages: [{ role: 'system', content: systemBlock }, { role: 'user', content: [{ type: 'text', text: '别的材料' }] }],
    tools: [{ name: ACTOR_STRUCTURED_TOOL }],
  }, () => { calls += 1; }), /材料包/u);
  assert.equal(calls, 0);
  assert.match(peekActorBinding('child-3').failure, /材料包/u);
  assert.equal(peekActorBinding('child-3').observed, false);
});
