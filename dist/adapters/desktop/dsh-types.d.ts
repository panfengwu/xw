/**
 * DSH 电脑版宿主里本插件用到的最小接口形状。
 *
 * 这里刻意不 import `@deepseek-ai/*`：插件以本地 bundle 安装进用户 profile，运行时不应
 * 依赖磁盘上 DSH 包的解析位置。字段依据当前安装的 0.2.2-rc.5（Desktop）的
 * `ctx.tools`、`ctx.fs`、`ctx.workingDirectory`、`ctx.userQuestions` 与
 * `ctx.sandboxPolicy` 契约手工声明；用 `plugin.ts` 里的适配器隔离，升级时只改这一层。
 */
/** 宿主文件服务返回的不透明目标。 */
export interface DshFsTarget {
    readonly targetKey: string;
    readonly displayPath: string;
}
/** 宿主文件元数据。 */
export interface DshFsInfo {
    readonly version: string;
    readonly type: 'file' | 'directory' | 'other';
    readonly size?: number;
}
/** 宿主目录项。 */
export interface DshFsDirEntry {
    readonly name: string;
    readonly type: 'file' | 'directory' | 'other';
    readonly target: DshFsTarget;
    readonly version?: string;
    readonly size?: number;
}
/** 宿主写入意图。 */
export type DshWriteIntent = {
    readonly kind: 'createIfAbsent';
} | {
    readonly kind: 'replaceIfVersion';
    readonly version: string;
};
/** 宿主沙箱策略（`ctx.sandboxPolicy.resolve` 的结果）。 */
export interface DshSandboxPolicy {
    readonly mode: string;
    readonly workspaceRoot: string;
}
/** 宿主文件服务里本插件使用的部分。 */
export interface DshFileSystem {
    resolve(path: string, options?: {
        readonly cwd?: string;
        readonly signal?: AbortSignal;
    }): Promise<DshFsTarget>;
    stat(target: DshFsTarget, signal?: AbortSignal): Promise<DshFsInfo | undefined>;
    readText(target: DshFsTarget, signal?: AbortSignal): Promise<string>;
    listDir(target: DshFsTarget, signal?: AbortSignal): Promise<readonly DshFsDirEntry[]>;
    writeText(target: DshFsTarget, content: string, expected?: DshWriteIntent, signal?: AbortSignal, sandboxPolicy?: DshSandboxPolicy): Promise<{
        readonly version: string;
        readonly operation: 'create' | 'update';
    }>;
    deleteFile(target: DshFsTarget, expected?: {
        readonly version: string;
    }, signal?: AbortSignal, sandboxPolicy?: DshSandboxPolicy): Promise<{
        readonly before: string | null;
    }>;
    contains(parent: DshFsTarget, child: DshFsTarget): boolean;
    processPath(target: DshFsTarget): string;
}
/** 宿主会话（只声明本插件读取的字段）。 */
export interface DshSession {
    readonly id: string;
    readonly header?: {
        readonly cwd?: string;
        /** 子会话来源：`subagent` 表示由父级派生。 */
        readonly origin?: string;
        /** 派生子会话的父会话。 */
        readonly parentSession?: string;
        /** 是否继承了父会话历史。 */
        readonly isSeeded?: boolean;
        /** 会话当前绑定的预设。 */
        readonly agentPreset?: string;
    };
    /** 最近一次模型请求头；请求时切换的模型以它为准。 */
    requestHeader?(): {
        readonly config: {
            readonly provider: string;
            readonly model: string;
            readonly reasoningEffort?: string;
        };
    } | undefined;
}
/** 宿主 Agent。 */
export interface DshAgent {
    readonly id: string;
    readonly session: DshSession;
    /** Agent 创建时的模型路由；请求头缺失时作为回退。 */
    readonly options?: {
        readonly provider?: string;
        readonly model?: string;
        readonly reasoningEffort?: string;
        readonly maxTokens?: number;
    };
}
/** 本插件使用的模型配置解析结果。 */
export interface DshLlmCallConfig {
    readonly provider: string;
    readonly model: string;
    readonly reasoningEffort?: string;
}
/** 模型服务里本插件使用的部分。 */
export interface DshLlmService {
    resolveCallConfig(config: {
        readonly provider: string;
        readonly model: string;
        readonly reasoningEffort?: string;
    }, signal?: AbortSignal): Promise<DshLlmCallConfig>;
    stream(options: Record<string, unknown>): AsyncIterable<unknown>;
}
/** 子会话后端能力声明。 */
export interface DshSubagentCapabilities {
    readonly agentOptions: boolean;
    readonly agentPreset: boolean;
    readonly outputSchema: boolean;
    readonly depthLimit: boolean;
}
/** 子会话后端；`inheritsParentContext=false` 才符合独立演员要求。 */
export interface DshSubagentProvider {
    readonly name: string;
    readonly capabilities: DshSubagentCapabilities;
    readonly inheritsParentContext: boolean;
}
/** 一次子会话调用的结果。 */
export interface DshSubagentResult {
    readonly output?: readonly unknown[];
    readonly structured?: unknown;
    readonly diagnostic?: string;
    readonly stopReason: string;
}
/** 已启动的子会话句柄。 */
export interface DshSubagentActivation {
    readonly childId: string;
    readonly name: string;
    readonly messageId?: string;
    readonly result: Promise<DshSubagentResult>;
    dispose(): Promise<void>;
}
/** 子会话服务里本插件使用的部分。 */
export interface DshSubagentsService {
    getProvider(name: string): DshSubagentProvider | undefined;
    startActivation(spec: {
        readonly provider: string;
        readonly label: string;
        readonly name?: string;
        readonly childId?: string;
        readonly parent: DshAgent;
        readonly cwd?: string;
        readonly agentPreset?: string;
        readonly agentOptions?: {
            readonly provider?: string;
            readonly model?: string;
            readonly reasoningEffort?: string;
            readonly maxTokens?: number;
        };
        readonly outputSchema?: Record<string, unknown>;
        readonly prompt: readonly DshContentBlock[];
        readonly signal: AbortSignal;
        readonly delivery: 'parent' | 'caller';
    }): Promise<DshSubagentActivation>;
}
/** 预设登记信息。 */
export interface DshAgentPresetInfo {
    readonly id: string;
    readonly name?: string;
    readonly description?: string;
    readonly order?: number;
    readonly broken?: string;
}
/** 预设声明文档；`content` 是子插件列表的 YAML 文本。 */
export interface DshAgentPresetDocument {
    readonly agentPreset: string;
    readonly content: string;
    readonly name?: string;
    readonly broken?: string;
}
/** 预设注册表里本插件使用的部分。 */
export interface DshAgentPresetsService {
    resolve(id?: string): Promise<DshAgentPresetInfo>;
    readDocument(agentPreset: string): Promise<DshAgentPresetDocument>;
    register(definition: {
        readonly id: string;
        readonly name?: string;
        readonly description?: string;
        readonly order?: number;
        readonly plugins: readonly Record<string, unknown>[];
    }): Promise<() => Promise<void>>;
}
/** 宿主作者问答渠道。 */
export interface DshUserQuestionOption {
    readonly label: string;
    readonly description?: string;
}
/** 一个作者问题。 */
export interface DshUserQuestion {
    readonly id: string;
    readonly question: string;
    readonly detail?: string;
    readonly header?: string;
    readonly options?: readonly DshUserQuestionOption[];
    readonly multiSelect?: boolean;
}
/** 一个作者回答。 */
export interface DshUserQuestionAnswerItem {
    readonly id: string;
    readonly selected: readonly string[];
    readonly custom?: string;
}
/** `ctx.userQuestions` 里本插件使用的部分。 */
export interface DshUserQuestions {
    ask(request: {
        readonly questions: readonly DshUserQuestion[];
        readonly agent?: DshAgent;
        readonly signal?: AbortSignal;
    }): Promise<{
        readonly answers: readonly DshUserQuestionAnswerItem[];
    }>;
}
/** 会话工作目录服务。 */
export interface DshWorkingDirectory {
    get(session: DshSession): string;
}
/** 沙箱策略服务。 */
export interface DshSandboxPolicyService {
    resolve(input: {
        readonly session?: DshSession;
    }): DshSandboxPolicy | undefined;
}
/** 模型可见内容块（只用到文本）。 */
export interface DshContentBlock {
    readonly type: 'text';
    readonly text: string;
}
/** 模型可见 JSON 值。 */
export type DshJsonValue = null | boolean | number | string | DshJsonValue[] | {
    readonly [key: string]: DshJsonValue;
};
/** 工具执行上下文。 */
export interface DshToolRunContext {
    readonly callId: string;
    readonly agent?: DshAgent;
    readonly signal: AbortSignal;
}
/** 工具定义（`ctx.tools.register` 接受的最小形状）。 */
export interface DshToolDefinition {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
    readonly output: {
        readonly schema: Record<string, unknown>;
        render(args: unknown, value: DshJsonValue): DshContentBlock[];
        /** Native tool/result presentation data; DSH persists it separately from model content. */
        presentationMeta?(args: unknown, value: DshJsonValue): DshJsonValue;
    };
    execute(args: unknown, exec: DshToolRunContext): Promise<unknown>;
    presentCall?(args: unknown): {
        readonly card: 'generic';
        readonly title: string;
        readonly kind?: 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'fetch' | 'other';
        readonly rawInput?: unknown;
    };
}
/** 0.3 原生根从宿主收到的注册项视图。这里保留定义对象本身，不重建工具。 */
export interface DshToolView {
    get(name: string, scope?: object): {
        readonly name: string;
    } | undefined;
    getAll(scope?: object): readonly {
        readonly name: string;
    }[];
}
/** 工具注册表（`ctx.tools` 里本插件使用的部分）。 */
export interface DshToolsRegistry {
    register(definition: DshToolDefinition): () => void;
    /** 0.2 旧桌面注册表。 */
    definitions?(): readonly DshToolDefinition[];
    /** 0.3 的原生根注册表；不传 agent 查询全局候选。 */
    getAll?(): readonly {
        readonly name: string;
    }[];
    /** 0.3：只在当前预设选择根；宿主负责注册项的注入和生命周期。 */
    setRoot?(root: DshToolView & {
        include(view: DshToolView): () => void;
    }): () => void;
    restrict(filter: {
        readonly allow?: readonly string[];
        readonly deny?: readonly string[];
    }): () => void;
    guard?(check: (exec: Pick<DshToolRunContext, 'agent'> & {
        readonly name: string;
        readonly arguments: unknown;
    }) => string | undefined): () => void;
}
/**
 * 插件 `apply` 收到的上下文。`tools` 通过 `inject` 声明；其余服务按需 `get`，
 * 缺失时工具返回明确错误而不是让整个预设激活失败。
 */
export interface DshHostContext {
    on?(event: 'tools/post-execute', listener: DshPostToolListener): unknown;
    readonly tools: DshToolsRegistry;
    get(name: string): unknown;
    effect?(callback: () => (() => void) | undefined, label?: string): void;
}
/** Minimal view of DSH's post-dispatch waterfall; exact downstream decision is forwarded. */
interface DshPostDecision {
    readonly kind: 'accept' | 'block';
    readonly additionalContexts?: readonly unknown[];
}
export type DshPostToolListener = (exec: {
    readonly name: string;
    readonly agent?: DshAgent;
    readonly parent?: unknown;
    readonly signal?: AbortSignal;
}, result: {
    readonly isError: boolean;
    readonly value?: unknown;
    readonly content: readonly unknown[];
}, next: () => Promise<DshPostDecision>) => Promise<DshPostDecision>;
export {};
