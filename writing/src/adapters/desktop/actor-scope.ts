/**
 * 演员预设里的隔离守卫（`@local/dsh-writing/actor-scope`）。
 *
 * 这个插件只挂在人物演员预设里：
 * - 收窄工具面：演员只能用 `structured_output` 提交一项候选，不能浏览、写文件、
 *   调用写作工具或继续派人；新宿主会把按 Agent 挂载的额外工具（例如 dsh-cua 的
 *   `cua_run_code`）放进子会话自己的工具层，预设层 `restrict` 管不到这一层，
 *   所以还要用预设作用域的工具根只放行 `structured_output`；
 * - 抑制宿主运行环境正文；若宿主仍在请求里追加 `runtime-context` 消息，只对已绑定
 *   演员会话移除这些消息并重放过滤副本，再逐字核对唯一人格、唯一材料、唯一工具；
 *   宿主给根父会话的 relay 转发信封也只按精确两块格式核对后转写为规范单块本人材料
 *   （去掉标头与父会话来源），再重入最终守卫；
 * - 明确区分「本演员预设的会话」与「普通主写手」：普通主写手无绑定原样放行；
 *   演员身份无绑定、已过期、已取消、来源或父会话不符时，在下发前停止。
 *
 * 预设 ID 可由配置传入（本包注册时传入实际 ID），也可读取进程内当前演员预设 ID；
 * 不按包名或工具面做模糊匹配。
 */

import {
  ACTOR_STRUCTURED_TOOL,
  peekActorBinding,
  beginActorReissue,
  markActorFailure,
  markActorObserved,
  planActorRequest,
} from './actor-binding.js';
import type { ActorRequestOptionsView } from './actor-binding.js';
import { currentActorPresetId, DEFAULT_ACTOR_PRESET } from './actor-preset.js';

/** 插件名。 */
export const name = 'writing-actor-scope';
/** 需要的宿主服务：工具注册、系统提示、模型流；活动 Agent 与预设归属通过可选读取取得。 */
export const inject = ['tools', 'systemPrompt', 'llm'];

/** 演员预设行配置。 */
export interface ActorScopeConfig {
  /** 本演员预设的实际 ID；与本插件注册时传入的一致。 */
  readonly actorPresetId?: string;
}

/** 本插件读取的 Agent 形状。 */
export interface ActorScopeAgent {
  readonly session: {
    readonly id: string;
    readonly header?: {
      readonly origin?: string;
      readonly parentSession?: string;
      readonly isSeeded?: boolean;
      readonly agentPreset?: string;
    };
  };
}

/** 宿主预设/Agent 作用域里的工具视图；与宿主 `include(view)` 收到的视图同形。 */
export interface ActorToolView {
  get(name: string, scope?: object): { readonly name: string } | undefined;
  getAll(scope?: object): readonly { readonly name: string }[];
}

/** 本插件读取的预设作用域宿主形状。 */
export interface ActorScopeContext {
  readonly tools: {
    restrict(filter: { readonly allow?: readonly string[]; readonly deny?: readonly string[] }): () => void;
    guard(check: (exec: { readonly name: string }) => string | undefined): () => void;
    /**
     * 新宿主按预设作用域选择工具根；根收到 registrations 的 include 视图后，声明与
     * 派发解析都只走根的 `get/getAll`。旧宿主没有此能力时保持 restrict/guard 原路径。
     */
    setRoot?(root: ActorToolView & { include(view: ActorToolView): () => void }): () => void;
  };
  readonly llm: {
    stream(options: ActorRequestOptionsView): unknown;
  };
  readonly systemPrompt: {
    suppressRuntimeContext(): () => void;
    section(section: {
      readonly name: string;
      readonly order: number;
      readonly complete?: boolean;
      readonly text: string;
    }): () => void;
  };
  /** 可选读取 Host 服务；真实宿主提供 get，测试可直接传 agents/agentPresets。 */
  get?(name: string): unknown;
  readonly agents?: {
    get(id: string): ActorScopeAgent | undefined;
  };
  readonly agentPresets?: {
    presetForSession(session: ActorScopeAgent['session']): string | null;
  };
  on(event: 'agent/created', listener: (payload: { readonly agent: ActorScopeAgent }) => void): unknown;
  on(event: 'agent/disposed', listener: (payload: { readonly agent: ActorScopeAgent }) => void): unknown;
  on(event: 'llm/stream', listener: (options: ActorRequestOptionsView & { readonly sessionId?: string }, next: () => unknown) => unknown): unknown;
}

/**
 * 只让 `structured_output` 进入演员预设的工具声明与派发解析。
 *
 * 宿主 `ToolsService.visible` 会把子会话 own layer 的条目放在父层限制之后原样放回：
 * 子会话自有的 `structured_output` 与宿主 dsh-cua 按 Agent 挂入的 `cua_run_code`
 * 都在 own layer。把预设作用域的工具根收窄到唯一允许项后，声明、组装、执行解析
 * 三处都只解析到 `structured_output`；其他工具即使仍被注册也无从声明或调用。
 * 旧宿主没有 `setRoot` 时保持原样（只有 restrict/guard），不改变原有拒绝语义。
 */
function installActorToolRoot(ctx: ActorScopeContext): void {
  if (typeof ctx.tools.setRoot !== 'function') return;
  let source: ActorToolView | undefined;
  ctx.tools.setRoot({
    include(view) {
      if (source !== undefined) throw new Error('演员工具根只能接入一份宿主工具视图');
      source = view;
      return () => { if (source === view) source = undefined; };
    },
    get(name, scope) {
      if (name !== ACTOR_STRUCTURED_TOOL) return undefined;
      const tool = source?.get(name, scope);
      return tool !== undefined && tool.name === ACTOR_STRUCTURED_TOOL ? tool : undefined;
    },
    getAll(scope) {
      return (source?.getAll(scope) ?? []).filter(tool => tool.name === ACTOR_STRUCTURED_TOOL);
    },
  });
}

/**
 * 在演员预设作用域里安装隔离守卫。
 * @param ctx 演员预设作用域的插件上下文。
 * @param config 演员预设行配置；`actorPresetId` 用于区分本预设与普通主写手。
 */
export function apply(ctx: ActorScopeContext, config: ActorScopeConfig = {}): void {
  const configured = typeof config.actorPresetId === 'string' && config.actorPresetId.trim().length > 0
    ? config.actorPresetId.trim()
    : currentActorPresetId();
  const actorPresetId = configured.length > 0 ? configured : DEFAULT_ACTOR_PRESET;
  /** 本守卫见过的演员预设会话；即使绑定已过期/关闭，也不让它们变成普通会话。 */
  const actorSessions = new Set<string>();
  function agentOf(id: string): ActorScopeAgent | undefined {
    const service = ctx.agents ?? (ctx.get?.('agents') as { get(id: string): ActorScopeAgent | undefined } | undefined);
    return service?.get(id);
  }
  function presetOf(agent: ActorScopeAgent): string | undefined {
    // 当前选择优先：会话可以先 standard 再选写作，header.agentPreset 仍是历史值。
    const registry = ctx.agentPresets ?? (ctx.get?.('agentPresets') as { presetForSession(session: ActorScopeAgent['session']): string | null } | undefined);
    const projected = registry?.presetForSession(agent.session);
    if (typeof projected === 'string' && projected.length > 0) return projected;
    const headerPreset = agent.session.header?.agentPreset;
    return typeof headerPreset === 'string' && headerPreset.length > 0 ? headerPreset : undefined;
  }

  function isActorSession(id: string, agent: ActorScopeAgent | undefined): boolean {
    if (agent !== undefined) {
      const preset = presetOf(agent);
      // 当前预设明确是普通预设时，历史演员集不把它重新拉回演员范围。
      if (preset !== undefined) return preset === actorPresetId;
    }
    return actorSessions.has(id);
  }

  function identityProblem(agent: ActorScopeAgent, binding: NonNullable<ReturnType<typeof peekActorBinding>>): string | undefined {
    const header = agent.session.header;
    if (header?.origin !== 'subagent' || header.isSeeded === true || header.parentSession !== binding.parentId) {
      return '人物子会话的来源、继承或父会话与登记不符；拒绝运行';
    }
    // 也看当前预设，而不是只看历史 header；当前已不是本演员预设就拒绝。
    const preset = presetOf(agent);
    if (preset !== undefined && preset !== actorPresetId) {
      return '人物子会话的当前预设与登记不符；拒绝运行';
    }
    return undefined;
  }

  // 新宿主还有按 Agent 挂载的 own-layer 工具（例如 dsh-cua 的 cua_run_code），父层
  // restrict 遮不住它们；先选只放行 structured_output 的工具根。旧宿主没有 setRoot
  // 时跳过，并由后面的 restrict/guard/发送前复核继续拒绝不属于演员的工具。
  installActorToolRoot(ctx);
  // 只保留子级自己注册的结构化提交工具；全局工具全部遮住。
  ctx.tools.restrict({ allow: [] });
  ctx.tools.guard(exec => exec.name === ACTOR_STRUCTURED_TOOL
    ? undefined
    : '人物只提交自己的候选反应，不能使用其它工具或继续派人');
  ctx.systemPrompt.suppressRuntimeContext();

  ctx.on('agent/created', ({ agent }) => {
    const childId = agent.session.id;
    const binding = peekActorBinding(childId);
    const preset = presetOf(agent);
    // 普通主写手/其它预设即使事件可见，也保持原样；本预设或已绑定的演员才进入守卫。
    if (preset !== actorPresetId && binding === undefined) return;
    if (preset === actorPresetId) actorSessions.add(childId);
    if (binding === undefined) {
      // 作者误点演员预设、过期或已取消的旧会话：允许存在，但请求会在 llm/stream 前停止。
      return;
    }
    const problem = identityProblem(agent, binding);
    if (problem !== undefined) {
      markActorFailure(childId, problem);
      throw new Error('人物子会话身份不符；未启动');
    }
    actorSessions.add(childId);
  });

  ctx.on('llm/stream', (options, next) => {
    const childId = options.sessionId;
    if (childId === undefined) return next();
    const agent = agentOf(childId);
    const binding = peekActorBinding(childId);
    const actorSession = isActorSession(childId, agent);

    if (binding === undefined) {
      // 普通主写手无绑定：原样放行。演员预设的无绑定/过期/取消会话：下发前停止。
      if (actorSession) throw new Error('演员子会话未绑定、已过期或已取消；未发送');
      return next();
    }
    if (agent === undefined) {
      markActorFailure(childId, '演员子会话已不在活动会话中；未发送');
      throw new Error('演员子会话已不在活动会话中；未发送');
    }
    const problem = identityProblem(agent, binding);
    if (problem !== undefined) {
      markActorFailure(childId, problem);
      throw new Error('人物子会话身份不符；未发送');
    }
    actorSessions.add(childId);

    if (binding.observed) {
      markActorFailure(childId, '同一次演员调用出现第二次模型请求；未发送');
      throw new Error('人物子会话重复请求；未发送');
    }
    const plan = planActorRequest(options, binding);
    if (!plan.ok) {
      markActorFailure(childId, plan.reason);
      throw new Error(plan.reason);
    }
    if (plan.stripped > 0 || plan.rewritten > 0) {
      // 只对已绑定演员会话重放一份去掉运行环境/宿主转发信封的副本；原 options 不改。
      if (!beginActorReissue(childId, plan.stripped)) {
        const reason = plan.stripped > 0 && plan.rewritten > 0
          ? '演员请求重复过滤宿主运行环境正文或转写转发信封；未发送'
          : plan.stripped > 0
            ? '演员请求重复过滤宿主运行环境正文；未发送'
            : '演员请求重复转写宿主转发信封；未发送';
        markActorFailure(childId, reason);
        throw new Error(reason);
      }
      return ctx.llm.stream(plan.options);
    }
    // 重入后这份最终请求才重新核对通过，此时才标记已核对。
    markActorObserved(childId, plan.toolNames, { strippedContexts: binding.strippedContexts });
    return next();
  });
}
