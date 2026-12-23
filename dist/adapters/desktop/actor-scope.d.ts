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
import type { ActorRequestOptionsView } from './actor-binding.js';
/** 插件名。 */
export declare const name = "writing-actor-scope";
/** 需要的宿主服务：工具注册、系统提示、模型流；活动 Agent 与预设归属通过可选读取取得。 */
export declare const inject: string[];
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
    get(name: string, scope?: object): {
        readonly name: string;
    } | undefined;
    getAll(scope?: object): readonly {
        readonly name: string;
    }[];
}
/** 本插件读取的预设作用域宿主形状。 */
export interface ActorScopeContext {
    effect?(init: () => () => void, label?: string): unknown;
    readonly tools: {
        restrict(filter: {
            readonly allow?: readonly string[];
            readonly deny?: readonly string[];
        }): () => void;
        guard(check: (exec: {
            readonly name: string;
        }) => string | undefined): () => void;
        /**
         * 新宿主按预设作用域选择工具根；根收到 registrations 的 include 视图后，声明与
         * 派发解析都只走根的 `get/getAll`。旧宿主没有此能力时保持 restrict/guard 原路径。
         */
        setRoot?(root: ActorToolView & {
            include(view: ActorToolView): () => void;
        }): () => void;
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
    on(event: 'agent/created', listener: (payload: {
        readonly agent: ActorScopeAgent;
    }) => void): unknown;
    on(event: 'agent/disposed', listener: (payload: {
        readonly agent: ActorScopeAgent;
    }) => void): unknown;
    on(event: 'llm/stream', listener: (options: ActorRequestOptionsView & {
        readonly sessionId?: string;
    }, next: () => unknown) => unknown): unknown;
}
/**
 * 在演员预设作用域里安装隔离守卫。
 * @param ctx 演员预设作用域的插件上下文。
 * @param config 演员预设行配置；`actorPresetId` 用于区分本预设与普通主写手。
 */
export declare function apply(ctx: ActorScopeContext, config?: ActorScopeConfig): void;
