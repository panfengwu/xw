/**
 * 0.2.53 演员工具隔离反例测试的宿主替身（只读宿主公开语义的合成实现）。
 *
 * 只模拟与本任务有关的宿主公开行为（依据 .tmp-053-work/host-ref 中 dsh-tools /
 * dsh-cua 的公开代码语义；不 import 宿主安装包，不联网，不启动桌面）：
 *
 * - 作用域层：global / preset / agent。`restrict` 只遮「继承工具」；own layer 的条目
 *   在继承过滤之后原样放回（dsh-tools `ToolsService.visible` 的顺序：先继承过滤，
 *   再无条件放回 own candidates）。所以 dsh-cua 按 Agent 挂进子会话 own layer 的
 *   `cua_run_code` 不受预设层 `restrict({ allow: [] })` 约束，只能靠工具根拦下。
 * - 工具根：每个 scope 最多一个 root；`setRoot` 时把 registrations 视图通过
 *   `include(view)` 交给根，之后声明（getAll）、单项解析（get）与派发都走最近的根
 *   （agent → preset → unscoped）。默认 unscoped 根是不过滤的宿主原生根。
 * - 派发：`root.get` 取不到但注册表里仍有的工具（被根挡掉的 own 层工具）按
 *   UNKNOWN_TOOL 在守卫与执行之前拒绝，并列出根直接提供的入口；根取得到时先过
 *   guard 链，guard 拒绝则不执行；两者都放行才调用 execute。这个顺序对应宿主
 *   `ToolsService.execute` / `checkGuards`。
 * - 宿主服务形状：agents / agentPresets / llm.stream / systemPrompt / 事件，
 *   以及 native actor runtime 需要的 subagents / llm.resolveCallConfig /
 *   workingDirectory，都接到同一个 ctx，便于走真实的 createNativeActorRuntime。
 *
 * 所有工具都是纯计数替身：execute 只增加 `state.effects[name]`；`cua_run_code`
 * 另加 `state.desktopEffects`。拒绝边界上这些计数必须为 0；普通主笔的正对照里
 * 它们会增长，说明替身确实可被调用，不是全局禁用。
 */

import { actorPresetDocument } from './fake-native-host.mjs';

export const ACTOR_PRESET = 'writing-character-actor';
export const WRITER_PRESET = 'writing';
export const OTHER_PRESET = 'writing-stage-trial';
export const STRUCTURED_TOOL = 'structured_output';
export const CUA_TOOL = 'cua_run_code';
export const UNKNOWN_TOOL = 'future_unknown_privileged_tool';
export const WRITE_TOOL = 'writing_write_file';
export const GLOBAL_TOOLS = Object.freeze(['read', 'bash', 'skill']);
export const DEFAULT_ACTOR_OWN_TOOLS = Object.freeze([STRUCTURED_TOOL, CUA_TOOL]);
export const WRITER_ROUTE = Object.freeze({ provider: 'offline', model: 'offline-stub' });

function toolDefinition(name) {
  return {
    name,
    description: `离线计数替身工具：${name}（只有计数，没有真实副作用）`,
    execute(args) {
      return { ok: true, name, args };
    },
  };
}

function delay(ms) {
  return new Promise(resolve => { setTimeout(resolve, ms); });
}

/**
 * 建一个合成宿主。
 * @param {object} [options]
 * @param {string} [options.actorPresetId] 演员预设 ID；默认 writing-character-actor。
 * @param {readonly string[]} [options.actorOwnTools] 演员子会话 own layer 的原始工具名；
 *   默认 structured_output + cua_run_code（与 0.2.53 复现一致）。
 * @param {string} [options.presetDocument] 预设声明文本；默认标准演员预设声明。
 * @param {object} [options.route] 主写手模型路由。
 * @param {object|null} [options.provider] 子会话后端声明；null 表示不可用。
 */
export function createActor053Host(options = {}) {
  const actorPresetId = options.actorPresetId ?? ACTOR_PRESET;
  const actorOwnTools = [...(options.actorOwnTools ?? DEFAULT_ACTOR_OWN_TOOLS)];
  const presetDocument = options.presetDocument ?? actorPresetDocument();
  const route = { ...(options.route ?? WRITER_ROUTE) };

  const effects = {};
  for (const name of [...GLOBAL_TOOLS, ...actorOwnTools, WRITE_TOOL, UNKNOWN_TOOL, STRUCTURED_TOOL, CUA_TOOL]) {
    effects[name] = 0;
  }

  const state = {
    effects,
    desktopEffects: 0,
    deliveries: [], // 真正送到离线模型替身的最终请求（“模型请求”计数）
    llmStreams: [], // actor-scope 因过滤运行环境而重放的请求
    requests: [],
    starts: [],
    activations: [],
    disposals: 0,
    resolves: [],
    rootInstalls: [],
    rootOverrides: [],
    restrictCalls: [],
    guardInstalls: [],
    suppressRuntimeContextCalls: 0,
    sections: [],
    executions: [],
    presetCalls: { resolved: [], documents: [], registered: [] },
    createdEvents: [],
    disposedEvents: [],
    reenterMode: 'normal', // normal | original | none
    originalRequest: undefined,
    startActivation: undefined,
    offlineModel: undefined,
  };

  // ---- 作用域层：global / preset / agent ------------------------------------------------
  const globalLayer = {
    tools: new Map(GLOBAL_TOOLS.map(name => [name, toolDefinition(name)])),
    restrictions: [],
    guards: [],
  };
  const layers = new Map();
  const presetKeys = new Map();
  const agents = new Map();
  const projections = new Map();
  const handlers = new Map();
  const rootByScope = new Map();
  const UNSCOPED = Symbol('unscoped');

  function ensurePresetScope(presetId) {
    let key = presetKeys.get(presetId);
    if (key === undefined) {
      key = { kind: 'preset', id: presetId };
      presetKeys.set(presetId, key);
      layers.set(key, { key, parentKey: undefined, tools: new Map(), restrictions: [], guards: [] });
    }
    return key;
  }

  function resolveScope(value) {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') return agents.get(value) ?? presetKeys.get(value);
    return layers.has(value) ? value : undefined;
  }

  function chainOf(scope) {
    const chain = [];
    let cursor = scope;
    while (cursor !== undefined) {
      chain.push(cursor);
      cursor = layers.get(cursor)?.parentKey;
    }
    return chain;
  }

  function admits(layer, name) {
    if (layer === undefined) return true;
    for (const filter of layer.restrictions) {
      if (filter.allow !== undefined && !filter.allow.has(name)) return false;
      if (filter.deny !== undefined && filter.deny.has(name)) return false;
    }
    return true;
  }

  /** 忠实的 `visible(scope)`：继承层先按全部限制过滤，own layer 无条件放回。 */
  function visible(scope) {
    const chain = chainOf(scope);
    const ownKey = scope;
    const inherited = new Map(globalLayer.tools);
    for (const key of chain) {
      if (key === ownKey) continue;
      for (const [name, definition] of layers.get(key)?.tools ?? []) inherited.set(name, definition);
    }
    const out = new Map();
    for (const [name, definition] of inherited) {
      if (chain.every(key => admits(layers.get(key), name))) out.set(name, definition);
    }
    for (const [name, definition] of layers.get(ownKey)?.tools ?? []) out.set(name, definition);
    return out;
  }

  // registrations 视图：setRoot 时通过 include(view) 交给根；动态解析当前 visible。
  const registrationsView = {
    get(name, scope) { return visible(resolveScope(scope)).get(name); },
    getAll(scope) { return [...visible(resolveScope(scope)).values()]; },
  };

  // ---- 默认 unscoped 原生根：不过滤，按 registrations 原样列出 --------------------------
  function createPassThroughRoot() {
    let source;
    return {
      include(view) {
        if (source !== undefined) throw new Error('测试根只能接入一份宿主工具视图');
        source = view;
        return () => { if (source === view) source = undefined; };
      },
      get(name, scope) { return source?.get(name, resolveScope(scope)); },
      getAll(scope) { return source?.getAll(resolveScope(scope)) ?? []; },
    };
  }
  const nativeRoot = createPassThroughRoot();
  nativeRoot.include(registrationsView);
  rootByScope.set(UNSCOPED, nativeRoot);

  function setRootAt(scopeKey, registry) {
    if (rootByScope.has(scopeKey)) throw new Error('Only one root tool registry may be installed in each scope');
    if (registry === null || typeof registry !== 'object'
      || typeof registry.include !== 'function' || typeof registry.get !== 'function' || typeof registry.getAll !== 'function') {
      throw new Error('tools.setRoot() 需要 include/get/getAll 形状的根');
    }
    const undo = registry.include(registrationsView);
    try {
      // 与宿主一致：选择时先探测一次根；根读 ctx.tools 或条目冲突在这里失败。
      registry.getAll(scopeKey);
    } catch (error) {
      undo?.();
      throw error;
    }
    rootByScope.set(scopeKey, registry);
    state.rootInstalls.push({ scopeKey, registry });
    return () => {
      rootByScope.delete(scopeKey);
      undo?.();
    };
  }

  function rootFor(scope) {
    const resolved = resolveScope(scope);
    if (resolved !== undefined) {
      for (const key of [resolved, ...chainOf(resolved).slice(1)]) {
        if (rootByScope.has(key)) return rootByScope.get(key);
      }
    }
    return rootByScope.get(UNSCOPED);
  }

  function getAll(scope) {
    const resolved = resolveScope(scope);
    return rootFor(resolved).getAll(resolved);
  }

  function get(name, scope) {
    const resolved = resolveScope(scope);
    return rootFor(resolved).get(name, resolved);
  }

  function checkGuards(scope, exec) {
    const chain = scope === undefined ? [] : chainOf(scope);
    const guards = [...globalLayer.guards, ...chain.flatMap(key => layers.get(key)?.guards ?? [])];
    for (const guard of guards) {
      const denial = guard(exec);
      if (denial !== undefined) return typeof denial === 'string' ? denial : denial.reason;
    }
    return undefined;
  }

  /**
   * 忠实的派发判定：根解析 → UNKNOWN_TOOL（先于守卫）→ guard 链 → execute。
   * 只有走到 execute 才增加副作用计数。
   */
  function execute(name, scope, args = {}) {
    const resolved = resolveScope(scope);
    const root = rootFor(resolved);
    const entry = root.get(name, resolved);
    if (entry === undefined) {
      const registered = visible(resolved).has(name);
      const callable = root.getAll(resolved).map(tool => tool.name);
      state.executions.push({ name, outcome: 'UNKNOWN_TOOL', registered, callable });
      return { ok: false, code: 'UNKNOWN_TOOL', tool: name, registered, callable, executed: false };
    }
    const denial = checkGuards(resolved, { name, agent: resolved, tool: entry });
    if (denial !== undefined) {
      state.executions.push({ name, outcome: 'GUARD_DENIED', denial });
      return { ok: false, code: 'GUARD_DENIED', tool: name, guard: denial, executed: false };
    }
    state.effects[name] = (state.effects[name] ?? 0) + 1;
    if (name === CUA_TOOL) state.desktopEffects += 1;
    const value = entry.execute(args, { name, agent: resolved });
    state.executions.push({ name, outcome: 'EXECUTED' });
    return { ok: true, tool: name, executed: true, value };
  }

  // ---- 工具服务（绑定在演员预设作用域上的 ctx.tools） ------------------------------------
  function restrictAt(scopeKey, filter) {
    if (filter === null || typeof filter !== 'object' || (filter.allow === undefined && filter.deny === undefined)) {
      throw new Error('tools.restrict({}) is a no-op');
    }
    const restrictable = new Set(GLOBAL_TOOLS);
    for (const key of chainOf(scopeKey).slice(1)) {
      for (const name of layers.get(key)?.tools.keys() ?? []) restrictable.add(name);
    }
    const unknown = [...(filter.allow ?? [])].filter(name => !restrictable.has(name));
    if (unknown.length > 0) throw new Error(`tools.restrict() names unknown inherited tools: ${unknown.join(', ')}`);
    const compiled = {
      ...(filter.allow === undefined ? {} : { allow: new Set(filter.allow) }),
      ...(filter.deny === undefined ? {} : { deny: new Set(filter.deny) }),
    };
    const layer = layers.get(scopeKey);
    layer.restrictions.push(compiled);
    state.restrictCalls.push({ scopeKey, filter });
    return () => {
      const index = layer.restrictions.indexOf(compiled);
      if (index >= 0) layer.restrictions.splice(index, 1);
    };
  }

  function guardAt(scopeKey, check) {
    const layer = layers.get(scopeKey);
    layer.guards.push(check);
    state.guardInstalls.push({ scopeKey, check });
    return () => {
      const index = layer.guards.indexOf(check);
      if (index >= 0) layer.guards.splice(index, 1);
    };
  }

  const actorScopeKey = ensurePresetScope(actorPresetId);
  const actorScopeTools = {
    restrict(filter) { return restrictAt(actorScopeKey, filter); },
    guard(check) { return guardAt(actorScopeKey, check); },
    setRoot(registry) { return setRootAt(actorScopeKey, registry); },
    get(name, scope = actorScopeKey) { return get(name, scope); },
    getAll(scope = actorScopeKey) { return getAll(scope); },
    definitions() { return [...visible(actorScopeKey).values()]; },
  };

  // ---- 事件与 llm/stream 瀑布 ------------------------------------------------------------
  function on(event, listener) {
    const list = handlers.get(event) ?? [];
    list.push(listener);
    handlers.set(event, list);
    return () => {
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    };
  }

  function runListeners(request, terminal, index = 0) {
    const list = handlers.get('llm/stream') ?? [];
    const listener = list[index];
    if (listener === undefined) return terminal(request);
    return listener(request, () => runListeners(request, terminal, index + 1));
  }

  function deliverToOffline(finalOptions) {
    state.deliveries.push(finalOptions);
    if (typeof state.offlineModel === 'function') return state.offlineModel(finalOptions);
    return {
      delivered: true,
      toolNames: (finalOptions.tools ?? []).map(tool => tool.name ?? tool.function?.name),
    };
  }

  function makeTerminal() {
    return finalOptions => deliverToOffline(finalOptions);
  }

  const llm = {
    async resolveCallConfig(config, signal) {
      state.resolves.push({ config: { ...config } });
      void signal;
      return { ...config };
    },
    stream(request) {
      state.llmStreams.push(request);
      if (state.reenterMode === 'none') return undefined;
      const target = state.reenterMode === 'original' ? state.originalRequest : request;
      return runListeners(target, makeTerminal());
    },
  };

  function presetOf(agent) {
    const projected = projections.get(agent.session.id) ?? agent.session.header?.agentPreset;
    return typeof projected === 'string' && projected.length > 0 ? projected : undefined;
  }

  /** 宿主级模型请求：只有当前组合为演员预设的会话才进入 actor-scope 监听器。 */
  function deliver(request) {
    state.requests.push(request);
    state.originalRequest = request;
    const agent = request.sessionId === undefined ? undefined : agents.get(request.sessionId);
    const actorSession = agent !== undefined && presetOf(agent) === actorPresetId;
    if (actorSession) return runListeners(request, makeTerminal());
    return deliverToOffline(request);
  }

  /** 直接让 llm/stream 监听器看到这次请求（用于事件到达演员守卫、但会话已无活动 Agent 等反例）。 */
  function invokeListeners(request, next) {
    state.requests.push(request);
    state.originalRequest = request;
    const terminal = typeof next === 'function' ? next : makeTerminal();
    return runListeners(request, terminal);
  }

  // ---- Agent 与预设服务 -------------------------------------------------------------------
  function addAgent({ id, preset = WRITER_PRESET, header = {}, ownTools = [] } = {}) {
    if (typeof id !== 'string' || id.length === 0) throw new Error('addAgent 需要非空 id');
    if (agents.has(id)) throw new Error(`agent 已存在：${id}`);
    const presetKey = ensurePresetScope(preset);
    const agent = {
      id,
      session: {
        id,
        header: { agentPreset: preset, ...header },
        requestHeader: () => ({ config: { ...route } }),
      },
      options: { ...route },
    };
    agents.set(id, agent);
    layers.set(agent, {
      key: agent,
      parentKey: presetKey,
      tools: new Map(ownTools.map(name => [name, toolDefinition(name)])),
      restrictions: [],
      guards: [],
    });
    return agent;
  }

  const writer = addAgent({ id: 'writer-root-1', preset: WRITER_PRESET, ownTools: [CUA_TOOL, WRITE_TOOL] });

  function addActor({ id = 'actor-child-1', ownTools = actorOwnTools, header = {}, parentId = writer.session.id } = {}) {
    return addAgent({
      id,
      preset: actorPresetId,
      ownTools,
      header: { origin: 'subagent', parentSession: parentId, isSeeded: false, ...header },
    });
  }

  function setProjection(id, preset) { projections.set(id, preset); }
  function clearProjection(id) { projections.delete(id); }

  function fireCreated(agent) {
    state.createdEvents.push(agent.session.id);
    for (const listener of handlers.get('agent/created') ?? []) listener({ agent });
  }

  function fireDisposed(agent) {
    state.disposedEvents.push(agent.session.id);
    for (const listener of handlers.get('agent/disposed') ?? []) listener({ agent });
  }

  // ---- 宿主服务：agents / agentPresets / subagents / llm / workingDirectory -----------------
  const agentsService = { get: id => agents.get(id), list: () => [...agents.values()] };

  const presets = {
    async resolve(id) {
      state.presetCalls.resolved.push(id);
      return { id };
    },
    async readDocument(id) {
      state.presetCalls.documents.push(id);
      return { agentPreset: id, content: presetDocument };
    },
    async register(definition) {
      state.presetCalls.registered.push(definition?.id);
      return async () => undefined;
    },
    presetForSession(session) {
      const projected = projections.get(session.id);
      if (typeof projected === 'string' && projected.length > 0) return projected;
      const headerPreset = session.header?.agentPreset;
      return typeof headerPreset === 'string' && headerPreset.length > 0 ? headerPreset : null;
    },
  };

  function trackActivation(spec, result) {
    let disposeCount = 0;
    const activation = {
      childId: spec.childId,
      name: 'actor-child',
      messageId: 'message-1',
      result,
      get disposeCount() { return disposeCount; },
      async dispose() {
        disposeCount += 1;
        state.disposals += 1;
      },
    };
    state.activations.push(activation);
    return activation;
  }

  const subagents = {
    getProvider(name) {
      if (name !== 'spawn') return undefined;
      if (options.provider === null) return undefined;
      return options.provider ?? {
        name: 'spawn',
        inheritsParentContext: false,
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
      };
    },
    async startActivation(spec) {
      state.starts.push(spec);
      if (typeof state.startActivation === 'function') return state.startActivation(spec);
      const result = Promise.resolve({ stopReason: 'completed', structured: { outcome: 'silent', text: '' } });
      return trackActivation(spec, result);
    },
  };

  const workingDirectory = { get: () => 'C:/synthetic/book-053' };

  const services = new Map([
    ['agents', agentsService],
    ['agentPresets', presets],
    ['subagents', subagents],
    ['llm', llm],
    ['workingDirectory', workingDirectory],
  ]);

  const ctx = {
    tools: actorScopeTools,
    systemPrompt: {
      suppressRuntimeContext() { state.suppressRuntimeContextCalls += 1; return () => undefined; },
      section(section) { state.sections.push(section); return () => undefined; },
      getSectionOrder() { return 0; },
    },
    agents: agentsService,
    agentPresets: presets,
    llm,
    on,
    get(name) { return services.get(name); },
    effect() { return () => undefined; },
  };

  function overridePresetRoot(presetId, root) {
    const key = presetKeys.get(presetId);
    if (key === undefined) throw new Error(`未知预设：${presetId}`);
    const previous = rootByScope.get(key);
    const undo = root.include(registrationsView);
    rootByScope.set(key, root);
    state.rootOverrides.push({ presetId, root });
    return () => {
      undo?.();
      if (previous === undefined) rootByScope.delete(key);
      else rootByScope.set(key, previous);
    };
  }

  return {
    ctx,
    state,
    agent: writer,
    writer,
    actorPresetId,
    nativeRoot,
    agents,
    presetKey: presetId => presetKeys.get(presetId),
    addAgent,
    addActor,
    setProjection,
    clearProjection,
    presetOf,
    fireCreated,
    fireDisposed,
    getAll,
    get,
    getAllNames: scope => getAll(scope).map(tool => tool.name),
    visibleNames: scope => [...visible(resolveScope(scope)).keys()],
    execute,
    deliver,
    invokeListeners,
    overridePresetRoot,
    createPassThroughRoot,
    rootFor,
    guardsOf: presetId => [...(layers.get(presetKeys.get(presetId))?.guards ?? [])],
    trackActivation,
    subagents,
    llm,
    presets,
    agentsService,
    delay,
  };
}
