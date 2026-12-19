/**
 * 0.2.53 第二轮返修正例夹具：真实宿主 relay 转发形状 + 工具根 + 离线替身。
 *
 * 只模拟本任务需要的宿主公开语义（依据 `.tmp-053-relay-work/host-ref` 里已提取的公开代码）：
 * - dsh-subagent `createAgentMessage(parent, 'lead', spec.prompt)`：根 writing 父会话把初始任务
 *   投给演员子会话时，user 消息 source 恰为 `{kind:'agent-message', form:'relay', senderSessionId:父会话id}`，
 *   content 恰为两块 text：首块固定标头 `Agent lead sent a message: `（末尾一个 ASCII 空格），
 *   次块是登记的人物材料；另有独立 `source.kind='runtime-context'` 的 user 消息。
 * - 工具分层：全局层、预设层、Agent own layer。预设层 restrict 只过滤继承工具；own layer 的
 *   structured_output 与 dsh-cua 在 agent/created 时挂入的 cua_run_code 永不受 restrict 约束。
 * - 工具根：ctx.tools.setRoot(registry) 把 include(view) 的 view 交给根；组装=root.getAll(agent)，
 *   执行=root.get(name, agent)，不存在即 UNKNOWN_TOOL。
 * - llm/stream 监听器链：ctx.llm.stream(options) 会重新进入同一监听器链，最内层 next 是离线替身，
 *   只记录真正交付的 options 并返回合成结构化候选；不调用真实模型/桌面/cua/网络。
 * - 演员预设 persona 的 complete 规则：额外 CUA/结构化/附加指令节不渲染；runtime-context 仍追加。
 *
 * 全部人物、材料、指令与工具说明都是合成测试占位，不是作品正文，也不 import 宿主安装包。
 */

import { ACTOR_BOUNDARY } from '../../dist/domain/actor-context.js';

/** 默认演员预设 ID。 */
export const ACTOR_PRESET = 'writing-character-actor';
/** 普通主笔预设 ID。 */
export const WRITER_PRESET = 'writing';
/** 另一个非演员预设 ID。 */
export const OTHER_PRESET = 'writing-stage-trial';
/** 根父会话的模型侧名称（`ROOT_AGENT_NAME`）。 */
export const ROOT_AGENT_NAME = 'lead';
/** `createAgentMessage` 给根父会话（lead）的固定标头；末尾一个 ASCII 空格。 */
export const RELAY_HEADER = `Agent ${ROOT_AGENT_NAME} sent a message: `;
/** 根 writing 父会话 ID。 */
export const PARENT_ID = 'session-writer-053-r2-root';
/** 合成工作目录（仅作字符串占位，不读写磁盘）。 */
export const DEFAULT_CWD = 'C:/synthetic-053-r2/book';

/** 宿主可能混入、但最终演员请求绝不能带的合成金丝雀。 */
export const CANARY = Object.freeze({
  runtimeEnv: 'HOST53R2-RUNTIME-ENV-CANARY：合成运行环境快照（工作目录、日期、平台）。',
  cuaSection: 'HOST53R2-CUA-SECTION-CANARY：合成宿主 dsh-cua 的桌面程序操作说明。',
  structuredSection: 'HOST53R2-STRUCTURED-SECTION-CANARY：合成宿主的结构化输出说明。',
  extraInstruction: 'HOST53R2-EXTRA-INSTRUCTION-CANARY：宿主/主会话附加指令，不得进入演员最终请求。',
  peerMaterial: 'HOST53R2-PEER-MATERIAL-CANARY：其他人物资料。',
});

const STRUCTURED_TOOL = 'structured_output';
const CUA_TOOL = 'cua_run_code';
const MATERIAL_MARKER = '仅使用下面的本角色材料：\n';

/** 宿主 `createAgentMessage` 的转发标头：`Agent ${senderName} sent a message: `。 */
export function relayHeaderFor(senderName = ROOT_AGENT_NAME) {
  return `Agent ${senderName} sent a message: `;
}

function toolOf(name, description, extra = {}) {
  return { name, description, ...extra };
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/** 从演员材料提示里取出人物名；不是演员提示就返回 undefined。 */
function actorFromPrompt(material) {
  if (typeof material !== 'string') return undefined;
  const index = material.indexOf(MATERIAL_MARKER);
  if (index < 0) return undefined;
  try {
    const packet = JSON.parse(material.slice(index + MATERIAL_MARKER.length));
    return typeof packet.actor === 'string' ? packet.actor : undefined;
  } catch {
    return undefined;
  }
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.length !== 1) return undefined;
  const block = content[0];
  return block?.type === 'text' && typeof block.text === 'string' ? block.text : undefined;
}

function toolNamesOf(options) {
  return (options?.tools ?? []).map(tool => tool.name ?? tool.function?.name ?? '(unknown)');
}

function systemTextOf(options) {
  if (typeof options?.system === 'string') return options.system;
  const message = (options?.messages ?? []).find(item => item.role === 'system');
  return message === undefined ? undefined : textOfContent(message.content);
}

function materialTextOf(options) {
  const message = (options?.messages ?? []).find(item => item.role === 'user' && item.source?.kind !== 'runtime-context');
  return message === undefined ? undefined : textOfContent(message.content);
}

/** 默认离线替身回包：按最终材料里的人物名回一个合成的结构化候选。 */
function defaultRespond(delivery) {
  const actor = actorFromPrompt(delivery.userText) ?? '合成演员';
  return {
    outcome: 'speak',
    text: `“合成候选·${actor}。”`,
    privateNote: `合成私下顾虑·${actor}。`,
  };
}

/**
 * 建一个 0.2.53 第二轮正例合成宿主。
 *
 * @param {object} [options]
 * @param {'relay'|'user'|'none'} [options.inboundForm] 初始任务的 user 形状；默认真实 relay。
 * @param {boolean} [options.runtimeContext] 是否追加独立 runtime-context；默认 true。
 * @param {string[]} [options.peerMaterials] 混入 runtime-context 的“其他人物资料”金丝雀。
 * @param {(delivery: object) => unknown} [options.respond] 离线替身返回的合成候选；默认按人物回显。
 */
export function createRelayHost(options = {}) {
  const actorPresetId = options.actorPresetId ?? ACTOR_PRESET;
  const writerPresetId = options.writerPresetId ?? WRITER_PRESET;
  const otherPresetId = options.otherPresetId ?? OTHER_PRESET;
  const actorBoundary = options.actorBoundary ?? ACTOR_BOUNDARY;
  const route = options.route ?? { provider: 'synthetic-053-r2', model: 'offline-double-053-r2' };
  const cwd = options.cwd ?? DEFAULT_CWD;
  const parentId = options.parentId ?? PARENT_ID;
  const peerMaterials = [...(options.peerMaterials ?? [])];
  const respond = options.respond ?? defaultRespond;
  const inboundForm = options.inboundForm ?? 'relay';
  const runtimeContextEnabled = options.runtimeContext ?? true;

  const state = {
    calls: [],
    deliveries: [],
    chainEntries: [],
    activationErrors: [],
    timeline: [],
    registrations: new Map(),
    assembled: new Map(),
    requests: new Map(),
    streamResults: new Map(),
    restrictions: [],
    guards: [],
    setRootCalls: [],
    suppressRuntimeContextCalls: 0,
    disposed: 0,
    cuaExecutions: 0,
    structuredExecutions: 0,
    barrier: undefined,
  };
  const listeners = new Map();
  const activeAgents = new Map();
  const allAgents = new Map();
  const ownLayers = new Map();
  const roots = new Map();
  let barrierTarget = 0;
  let barrierArrivals = 0;
  let barrierWaiters = [];
  let messageSeq = 0;

  // 消息 id 只作稳定不透明身份，不携带 relay/user 等语义词；最终规范消息允许保留它。
  function nextMessageId() {
    messageSeq += 1;
    return `synthetic-053r2-msg-${String(messageSeq).padStart(3, '0')}`;
  }

  // ---- 工具分层：全局、预设、Agent own layer -------------------------------------------

  const globalTools = new Map([
    ['read', toolOf('read', '合成全局只读工具')],
    ['skill', toolOf('skill', '合成全局技能工具')],
    ['write', toolOf('write', '合成全局写入工具')],
    ['propose_action', toolOf('propose_action', '合成全局提案工具')],
  ]);
  const presetTools = new Map([
    [actorPresetId, new Map()],
    [writerPresetId, new Map([
      ['writing_adopt', toolOf('writing_adopt', '合成写作正式采用工具')],
      ['writing_opening_trial', toolOf('writing_opening_trial', '合成写作开场试读工具')],
      ['writing_actor_stage', toolOf('writing_actor_stage', '合成写作演员场工具')],
    ])],
    [otherPresetId, new Map([
      ['writing_stage_review', toolOf('writing_stage_review', '合成另一预设的试读审核工具')],
      ['writing_stage_probe', toolOf('writing_stage_probe', '合成另一预设的探针工具')],
    ])],
  ]);
  const cuaTool = toolOf(CUA_TOOL, '合成宿主 dsh-cua 在 agent/created 时按 Agent 附加的桌面程序工具', {
    execute() { state.cuaExecutions += 1; return { ok: true, code: 'CUA-SHOULD-NEVER-RUN' }; },
  });
  const structuredTool = toolOf(STRUCTURED_TOOL, '合成宿主按 outputSchema 提供的结构化提交工具', {
    execute() { state.structuredExecutions += 1; return { ok: true }; },
  });

  function makeAgent({ id, preset, origin, parentSession, seeded, agentCwd, requestConfig, name }) {
    const header = { id, cwd: agentCwd ?? cwd, agentPreset: preset };
    if (origin !== undefined) header.origin = origin;
    if (parentSession !== undefined) header.parentSession = parentSession;
    if (seeded !== undefined) header.isSeeded = seeded;
    const config = requestConfig ?? route;
    const agent = {
      id,
      session: { id, header, requestHeader: () => ({ config }) },
      options: config,
    };
    if (name !== undefined) agent.name = name;
    return agent;
  }

  // 普通主笔就是根 writing 父会话：模型侧名称 lead；有写作工具、全局继承工具，
  // 也有 dsh-cua 按 Agent 附加的 own-layer cua_run_code。
  const parentAgent = makeAgent({ id: parentId, preset: writerPresetId, agentCwd: cwd, name: ROOT_AGENT_NAME });
  activeAgents.set(parentId, parentAgent);
  allAgents.set(parentId, parentAgent);
  ownLayers.set(parentId, new Map([[CUA_TOOL, cuaTool]]));

  function presetOf(agent) {
    return agent?.session?.header?.agentPreset ?? null;
  }

  function inheritedForPreset(preset) {
    const merged = new Map(globalTools);
    for (const [name, tool] of presetTools.get(preset) ?? []) merged.set(name, tool);
    const filters = state.restrictions.filter(item => item.preset === preset);
    return [...merged.values()].filter(tool => filters.every(filter =>
      (filter.allow === undefined || filter.allow.includes(tool.name))
      && (filter.deny === undefined || !filter.deny.includes(tool.name))));
  }

  /** 原始 visible：继承工具按预设层 restrict 过滤后，own layer 的条目原样覆盖/追加。 */
  function visibleForAgent(agent) {
    const preset = presetOf(agent);
    const merged = new Map(inheritedForPreset(preset).map(tool => [tool.name, tool]));
    for (const [name, tool] of ownLayers.get(agent.session.id) ?? []) merged.set(name, tool);
    return [...merged.values()];
  }

  function visibleForPreset(preset) {
    return inheritedForPreset(preset);
  }

  const presetScopeMarker = { __syntheticPresetScope: actorPresetId };

  function visibleForScope(scope) {
    if (scope !== undefined && scope !== null && scope.__syntheticPresetScope !== undefined) {
      return visibleForPreset(scope.__syntheticPresetScope);
    }
    if (scope !== undefined && scope !== null && scope.session !== undefined) return visibleForAgent(scope);
    if (typeof scope === 'string') return visibleForPreset(scope);
    return [...globalTools.values()];
  }

  function viewForRoot() {
    return {
      get(name, scope) {
        return visibleForScope(scope).find(tool => tool.name === name);
      },
      getAll(scope) {
        return [...visibleForScope(scope)];
      },
    };
  }

  function rootFor(preset) {
    return roots.get(preset)?.registry;
  }

  function assembleTools(agent) {
    const root = rootFor(presetOf(agent));
    return root !== undefined ? root.getAll(agent) : visibleForAgent(agent);
  }

  function assembleToolNames(agent) {
    return assembleTools(agent).map(tool => tool.name);
  }

  function resolveCallable(agent, name) {
    const root = rootFor(presetOf(agent));
    return root !== undefined ? root.get(name, agent) : visibleForAgent(agent).find(tool => tool.name === name);
  }

  function guardCheck(name) {
    for (const guard of state.guards) {
      const denial = guard({ name });
      if (denial !== undefined) return typeof denial === 'string' ? denial : JSON.stringify(denial);
    }
    return undefined;
  }

  function executeTool(agent, name) {
    const tool = resolveCallable(agent, name);
    if (tool === undefined) {
      return { ok: false, code: 'UNKNOWN_TOOL', message: `工具 ${name} 不在所选根的可用项里；不可调用`, executed: false };
    }
    const denied = guardCheck(name);
    if (denied !== undefined) return { ok: false, code: 'GUARD_DENIED', message: denied, executed: false };
    if (typeof tool.execute === 'function') tool.execute({ agent });
    return { ok: true, executed: true };
  }

  const toolsService = {
    restrict(filter) {
      const item = { preset: actorPresetId, ...filter };
      state.restrictions.push(item);
      return () => {
        const index = state.restrictions.indexOf(item);
        if (index >= 0) state.restrictions.splice(index, 1);
      };
    },
    guard(check) {
      state.guards.push(check);
      return () => {
        const index = state.guards.indexOf(check);
        if (index >= 0) state.guards.splice(index, 1);
      };
    },
    setRoot(registry) {
      if (roots.has(actorPresetId)) throw new Error('Only one root tool registry may be installed in each scope');
      if (typeof registry?.include !== 'function' || typeof registry?.get !== 'function' || typeof registry?.getAll !== 'function') {
        throw new TypeError('工具根缺少 include/get/getAll');
      }
      const view = viewForRoot();
      state.setRootCalls.push({ preset: actorPresetId, registry, view });
      let removeInclusion;
      try {
        removeInclusion = registry.include(view);
        // 宿主 setRoot 会立刻用预设作用域探测一次 getAll；根或视图读取失败时安装失败。
        const probe = registry.getAll(presetScopeMarker);
        if (!Array.isArray(probe)) throw new TypeError('工具根 getAll 必须返回数组');
      } catch (error) {
        if (typeof removeInclusion === 'function') removeInclusion();
        throw error;
      }
      roots.set(actorPresetId, { registry, removeInclusion, view });
      state.timeline.push({ kind: 'tools.setRoot', preset: actorPresetId });
      return () => {
        if (roots.get(actorPresetId)?.registry !== registry) return;
        roots.delete(actorPresetId);
        if (typeof removeInclusion === 'function') removeInclusion();
      };
    },
    get(name, scope) {
      return scope !== undefined && scope !== null && scope.session !== undefined
        ? resolveCallable(scope, name)
        : visibleForScope(scope).find(tool => tool.name === name);
    },
    getAll(scope) {
      return scope !== undefined && scope !== null && scope.session !== undefined
        ? assembleTools(scope)
        : visibleForScope(scope);
    },
  };

  // ---- 系统提示与 runtime-context ------------------------------------------------------

  function systemSections(agent) {
    const preset = presetOf(agent);
    if (preset === actorPresetId) {
      return [
        { name: 'deployment:persona-prefix', order: 0, complete: true, text: actorBoundary },
        { name: 'tool:cua_run_code', order: 900, complete: false, text: CANARY.cuaSection },
        { name: 'tool:structured_output', order: 910, complete: false, text: CANARY.structuredSection },
        { name: 'host:extra-instruction', order: 920, complete: false, text: CANARY.extraInstruction },
      ];
    }
    if (preset === writerPresetId) {
      return [
        { name: 'deployment:persona-prefix', order: 0, complete: false, text: '你是普通主笔。这里只做合成占位说明，不写作品正文。' },
        { name: 'tool:cua_run_code', order: 900, complete: false, text: CANARY.cuaSection },
        { name: 'tool:writing', order: 910, complete: false, text: 'HOST53R2-WRITING-SECTION-CANARY：合成写作工具说明。' },
      ];
    }
    return [
      { name: 'deployment:persona-prefix', order: 0, complete: false, text: '你是另一个普通预设。这里只做合成占位说明。' },
      { name: 'tool:cua_run_code', order: 900, complete: false, text: CANARY.cuaSection },
    ];
  }

  /** persona 的 complete 节会成为完整系统提示，抑制其它节；否则按顺序拼接全部非空节。 */
  function buildSystemPrompt(agent) {
    const sections = systemSections(agent).filter(section => section.text.length > 0);
    const complete = sections.find(section => section.complete === true);
    if (complete !== undefined) return complete.text;
    return sections.map(section => section.text).join('\n\n');
  }

  function buildRuntimeContext(agent) {
    return [
      `${CANARY.runtimeEnv} session=${agent.session.id} cwd=${agent.session.header.cwd}`,
      CANARY.cuaSection,
      CANARY.structuredSection,
      CANARY.extraInstruction,
      ...peerMaterials.map((material, index) => `${CANARY.peerMaterial} #${String(index + 1)}:\n${material}`),
    ].join('\n');
  }

  function buildSystemMessage(agent) {
    return {
      id: nextMessageId('system'),
      role: 'system',
      content: [{ type: 'text', text: buildSystemPrompt(agent) }],
      source: { kind: 'system-prompt' },
    };
  }

  function buildRuntimeContextMessage(agent) {
    return {
      id: nextMessageId('runtime'),
      role: 'user',
      content: [{ type: 'text', text: buildRuntimeContext(agent) }],
      source: { kind: 'runtime-context', form: 'snapshot', sections: [] },
    };
  }

  /**
   * 宿主 `createAgentMessage` 的真实转发形状：两块 text + 精确 agent-message 来源。
   * 首块固定 `Agent ${senderName} sent a message: `（末尾一个 ASCII 空格），次块为登记材料。
   */
  function relayMessage(prompt, { senderSessionId = parentId, senderName = ROOT_AGENT_NAME } = {}) {
    return {
      id: nextMessageId('relay'),
      role: 'user',
      content: [
        { type: 'text', text: relayHeaderFor(senderName) },
        { type: 'text', text: prompt },
      ],
      source: { kind: 'agent-message', form: 'relay', senderSessionId },
    };
  }

  /** 按宿主的初始任务形状组装入站消息：system +（relay / 直投 user / 无 source 直投）+ 可选 runtime-context。 */
  function buildInboundMessages(agent, prompt) {
    const messages = [buildSystemMessage(agent)];
    if (inboundForm === 'relay') {
      messages.push(relayMessage(prompt, { senderSessionId: parentId, senderName: ROOT_AGENT_NAME }));
    } else if (inboundForm === 'user') {
      messages.push({
        id: nextMessageId('user'),
        role: 'user',
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'user' },
      });
    } else {
      messages.push({
        id: nextMessageId('user'),
        role: 'user',
        content: [{ type: 'text', text: prompt }],
      });
    }
    if (runtimeContextEnabled) messages.push(buildRuntimeContextMessage(agent));
    return messages;
  }

  // ---- llm/stream 监听器链与离线替身 ---------------------------------------------------

  function offlineDouble(deliveredOptions) {
    const delivery = {
      sessionId: deliveredOptions?.sessionId,
      options: deliveredOptions,
      toolNames: toolNamesOf(deliveredOptions),
      systemText: systemTextOf(deliveredOptions),
      userText: materialTextOf(deliveredOptions),
      messages: deliveredOptions?.messages ?? [],
    };
    state.deliveries.push(delivery);
    const structured = respond(delivery);
    delivery.structured = structured;
    return structured;
  }

  function runChain(currentOptions) {
    const chain = [...(listeners.get('llm/stream') ?? [])];
    const step = (index, current) => {
      if (index >= chain.length) return offlineDouble(current);
      const next = nextOptions => step(index + 1, nextOptions === undefined ? current : nextOptions);
      return chain[index](current, next);
    };
    return step(0, currentOptions);
  }

  const llm = {
    calls: [],
    async resolveCallConfig(config) {
      llm.calls.push(config);
      return { ...config };
    },
    // 宿主 LLM 流入口：actor-scope 的 ctx.llm.stream(plan.options) 会从这里重入监听器链。
    stream(options) {
      state.chainEntries.push({
        kind: 'reentry',
        sessionId: options?.sessionId,
        toolNames: toolNamesOf(options),
        messageCount: options?.messages?.length ?? 0,
      });
      return runChain(options);
    },
  };

  function invokeLlmStream(options) {
    state.chainEntries.push({
      kind: 'host-entry',
      sessionId: options?.sessionId,
      toolNames: toolNamesOf(options),
      messageCount: options?.messages?.length ?? 0,
    });
    return runChain(options);
  }

  // ---- 服务与事件 ----------------------------------------------------------------------

  function on(event, listener) {
    const list = listeners.get(event) ?? [];
    list.push(listener);
    listeners.set(event, list);
    return () => {
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    };
  }

  function emit(event, payload) {
    let last;
    for (const listener of [...(listeners.get(event) ?? [])]) last = listener(payload);
    return last;
  }

  // 宿主侧 dsh-cua 的公开行为：监听 agent/created，按 Agent 在 own layer 追加 cua_run_code。
  // 在应用任何插件前注册，因此先于预设里的 actor-scope 监听器运行。
  on('agent/created', ({ agent }) => {
    const id = agent.session.id;
    const own = ownLayers.get(id);
    if (own === undefined) return;
    if (!own.has(CUA_TOOL)) own.set(CUA_TOOL, cuaTool);
    const registration = state.registrations.get(id);
    if (registration !== undefined) {
      registration.cuaAttachedAt = 'agent/created';
      registration.ownAfterCreated = [...own.keys()];
    }
    state.timeline.push({
      kind: 'dsh-cua:attach',
      at: 'agent/created',
      childId: id,
      tool: CUA_TOOL,
      ownLayerAfter: [...own.keys()],
    });
  });

  const knownPresets = new Set([actorPresetId, writerPresetId, otherPresetId]);
  const presetRegistrations = [];

  function actorPresetDocument() {
    return [
      '- id: persona',
      "  name: '@deepseek-ai/dsh-persona'",
      '  config:',
      '    complete: true',
      '    includeRuntimeContext: false',
      '    prefix: |-',
      ...actorBoundary.split('\n').map(line => `      ${line}`),
      '- id: actor-scope',
      "  name: '@local/dsh-writing/actor-scope'",
      '  config:',
      `    actorPresetId: ${actorPresetId}`,
      '',
    ].join('\n');
  }

  const agentsService = {
    get(id) { return activeAgents.get(id); },
    list() { return [...activeAgents.values()]; },
  };

  const agentPresetsService = {
    presetForSession(session) { return session?.header?.agentPreset ?? null; },
    async resolve(id) {
      if (!knownPresets.has(id)) throw new Error(`Unknown agent preset: ${id}`);
      return { id };
    },
    async readDocument(id) {
      if (id === actorPresetId) return { agentPreset: id, content: actorPresetDocument() };
      return { agentPreset: id, content: "- id: other\n  name: 'synthetic/other-preset'\n" };
    },
    async register(definition) {
      presetRegistrations.push(definition);
      knownPresets.add(definition.id);
      return async () => { knownPresets.delete(definition.id); };
    },
  };

  const subagents = {
    getProvider(name) {
      if (name !== 'spawn') return undefined;
      return {
        name: 'spawn',
        inheritsParentContext: false,
        capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
      };
    },
    async startActivation(spec) {
      return startActivation(spec);
    },
  };

  const workingDirectory = {
    get(session) { return session?.header?.cwd; },
  };

  const ctx = {
    tools: toolsService,
    llm,
    systemPrompt: {
      suppressRuntimeContext() {
        state.suppressRuntimeContextCalls += 1;
        return () => undefined;
      },
      section(section) {
        state.timeline.push({ kind: 'systemPrompt.section', name: section?.name });
        return () => undefined;
      },
    },
    on,
    get(name) {
      if (name === 'agents') return agentsService;
      if (name === 'agentPresets') return agentPresetsService;
      if (name === 'subagents') return subagents;
      if (name === 'llm') return llm;
      if (name === 'workingDirectory') return workingDirectory;
      if (name === 'tools') return toolsService;
      return undefined;
    },
    effect(fn) {
      try { return fn(); } catch { return undefined; }
    },
  };

  // ---- 宿主启动子会话、组装 relay 入站、发送前链、离线交付 -------------------------------

  function rawVisibleTools(agentOrId) {
    const agent = typeof agentOrId === 'string' ? allAgents.get(agentOrId) : agentOrId;
    return agent === undefined ? [] : visibleForAgent(agent);
  }

  function rawVisibleNames(agentOrId) {
    return rawVisibleTools(agentOrId).map(tool => tool.name);
  }

  function ownLayerNames(id) {
    return [...(ownLayers.get(id)?.keys() ?? [])];
  }

  function deliveriesFor(sessionId) {
    return state.deliveries.filter(delivery => delivery.sessionId === sessionId);
  }

  function promptTextOfSpec(spec) {
    if (typeof spec.prompt === 'string') return spec.prompt;
    if (Array.isArray(spec.prompt) && spec.prompt.length === 1 && spec.prompt[0]?.type === 'text') return spec.prompt[0].text;
    return '';
  }

  function armBarrier(count) {
    barrierTarget = count;
    barrierArrivals = 0;
    barrierWaiters = [];
    state.barrier = { target: count, arrivals: 0 };
    return state.barrier;
  }

  function arriveBarrier() {
    if (barrierTarget <= 0) return Promise.resolve();
    barrierArrivals += 1;
    if (state.barrier !== undefined) state.barrier.arrivals = barrierArrivals;
    if (barrierArrivals >= barrierTarget) {
      const waiters = barrierWaiters;
      barrierWaiters = [];
      for (const resolve of waiters) resolve();
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`并发栅栏等待超时：${String(barrierArrivals)}/${String(barrierTarget)}`)), 3000);
      barrierWaiters.push(() => { clearTimeout(timer); resolve(); });
    });
  }

  async function startActivation(spec) {
    state.calls.push(spec);
    const childId = spec.childId;
    const child = makeAgent({
      id: childId,
      preset: spec.agentPreset,
      origin: 'subagent',
      parentSession: spec.parent?.session?.id,
      seeded: false,
      agentCwd: spec.cwd ?? cwd,
      requestConfig: spec.agentOptions ?? route,
    });
    activeAgents.set(childId, child);
    allAgents.set(childId, child);

    // spawn 契约（outputSchema）先给出 own-layer structured_output；cua_run_code 在 agent/created 时加入。
    const own = new Map([[STRUCTURED_TOOL, structuredTool]]);
    ownLayers.set(childId, own);
    const registration = {
      ownAfterSpawn: [...own.keys()],
      ownAfterCreated: undefined,
      cuaAttachedAt: undefined,
      rawVisibleAfterCreated: undefined,
      restrictionsAtCreated: undefined,
      assembledToolNames: undefined,
      delivered: 0,
      error: undefined,
    };
    state.registrations.set(childId, registration);
    state.timeline.push({ kind: 'spawn-contract', childId, ownLayer: [...own.keys()] });

    let createdError;
    try {
      emit('agent/created', { agent: child });
    } catch (error) {
      createdError = error;
      registration.error = errorMessage(error);
      state.activationErrors.push({ childId, phase: 'agent/created', message: registration.error });
    }
    registration.rawVisibleAfterCreated = rawVisibleNames(child);
    registration.restrictionsAtCreated = state.restrictions.map(item => ({
      preset: item.preset,
      ...(item.allow === undefined ? {} : { allow: [...item.allow] }),
      ...(item.deny === undefined ? {} : { deny: [...item.deny] }),
    }));

    let activationResult;
    if (createdError !== undefined) {
      activationResult = { stopReason: 'error', error: registration.error };
    } else {
      if (barrierTarget > 0) await arriveBarrier();
      const prompt = promptTextOfSpec(spec);
      // 真实宿主入站：system 边界 + 两块 relay（或直投）+ 独立 runtime-context。
      const messages = buildInboundMessages(child, prompt);
      const options = { sessionId: childId, messages, tools: assembleTools(child) };
      state.requests.set(childId, options);
      const assembled = {
        toolNames: options.tools.map(tool => tool.name),
        rawVisibleNames: registration.rawVisibleAfterCreated,
        ownLayerNames: [...own.keys()],
        systemText: buildSystemPrompt(child),
        prompt,
        messageCount: options.messages.length,
        inboundForm,
        runtimeContext: runtimeContextEnabled,
      };
      state.assembled.set(childId, assembled);
      registration.assembledToolNames = assembled.toolNames;

      let chainResult;
      let chainError;
      try {
        chainResult = invokeLlmStream(options);
        if (chainResult !== null && typeof chainResult === 'object' && typeof chainResult.then === 'function') chainResult = await chainResult;
      } catch (error) {
        chainError = error;
        registration.error = errorMessage(error);
        state.activationErrors.push({ childId, phase: 'llm/stream', message: registration.error });
      }
      state.streamResults.set(childId, chainResult);
      const delivered = deliveriesFor(childId);
      registration.delivered = delivered.length;
      if (chainError === undefined && delivered.length === 1) {
        activationResult = { stopReason: 'completed', structured: chainResult };
      } else if (chainError !== undefined) {
        activationResult = { stopReason: 'error', error: registration.error };
      } else {
        activationResult = { stopReason: 'error', error: `离线替身交付 ${String(delivered.length)} 次（应恰好一次）` };
      }
    }

    const activation = {
      childId,
      name: 'synthetic-actor-child',
      messageId: `synthetic-message-${childId}`,
      result: Promise.resolve(activationResult),
      disposed: 0,
      async dispose() {
        if (activation.disposed > 0) return;
        activation.disposed += 1;
        state.disposed += 1;
        activeAgents.delete(childId);
      },
    };
    return activation;
  }

  function addAgent({ id, preset, ownToolNames = [CUA_TOOL] }) {
    const agent = makeAgent({ id, preset, agentCwd: cwd });
    activeAgents.set(id, agent);
    allAgents.set(id, agent);
    const own = new Map();
    for (const name of ownToolNames) {
      own.set(name, name === CUA_TOOL ? cuaTool : name === STRUCTURED_TOOL ? structuredTool : toolOf(name, `合成 Agent 自有工具 ${name}`));
    }
    ownLayers.set(id, own);
    return agent;
  }

  /** 非演员会话收到真实 agent-message relay：按宿主消息形状组装，原样送进监听器链。 */
  function buildNonActorRelayMessages(agent, { prompt, senderSessionId, senderName = ROOT_AGENT_NAME, withRuntimeContext = true }) {
    const messages = [
      buildSystemMessage(agent),
      relayMessage(prompt, { senderSessionId, senderName }),
    ];
    if (withRuntimeContext) messages.push(buildRuntimeContextMessage(agent));
    return messages;
  }

  function sendNonActorRelay(agent, { prompt, senderSessionId, senderName = ROOT_AGENT_NAME, withRuntimeContext = true }) {
    const messages = buildNonActorRelayMessages(agent, { prompt, senderSessionId, senderName, withRuntimeContext });
    const options = { sessionId: agent.session.id, messages, tools: assembleTools(agent) };
    const chainResult = invokeLlmStream(options);
    return { options, chainResult, messages };
  }

  return {
    ctx,
    agent: parentAgent,
    parentId,
    parentName: ROOT_AGENT_NAME,
    actorPresetId,
    writerPresetId,
    otherPresetId,
    cwd,
    inboundForm,
    runtimeContextEnabled,
    services: { agents: agentsService, agentPresets: agentPresetsService, subagents, llm, workingDirectory },
    get calls() { return state.calls; },
    get deliveries() { return state.deliveries; },
    get chainEntries() { return state.chainEntries; },
    get activationErrors() { return state.activationErrors; },
    get timeline() { return state.timeline; },
    get registrations() { return state.registrations; },
    get assembled() { return state.assembled; },
    get requests() { return state.requests; },
    get streamResults() { return state.streamResults; },
    get restrictCalls() {
      return state.restrictions.map(item => ({
        ...(item.allow === undefined ? {} : { allow: [...item.allow] }),
        ...(item.deny === undefined ? {} : { deny: [...item.deny] }),
      }));
    },
    get guardCalls() { return state.guards; },
    get setRootCalls() { return state.setRootCalls; },
    get suppressRuntimeContextCalls() { return state.suppressRuntimeContextCalls; },
    get disposed() { return state.disposed; },
    get cuaExecutions() { return state.cuaExecutions; },
    get structuredExecutions() { return state.structuredExecutions; },
    get barrier() { return state.barrier; },
    get rootInstalled() { return roots.has(actorPresetId); },
    agentFor(id) { return allAgents.get(id); },
    addAgent,
    ownLayerNames,
    rawVisibleTools,
    rawVisibleNames,
    assembleTools,
    assembleToolNames,
    resolveCallable,
    executeTool,
    guardCheck,
    systemSections,
    buildSystemPrompt,
    buildRuntimeContext,
    buildInboundMessages,
    buildNonActorRelayMessages,
    relayMessage,
    sendNonActorRelay,
    invokeLlmStream,
    deliveriesFor,
    streamResultFor(sessionId) { return state.streamResults.get(sessionId); },
    registrationFor(childId) { return state.registrations.get(childId); },
    assembledFor(childId) { return state.assembled.get(childId); },
    requestFor(childId) { return state.requests.get(childId); },
    rootFor,
    armBarrier,
    hasRootFor(preset) { return roots.has(preset); },
    presetRegistrations,
  };
}
