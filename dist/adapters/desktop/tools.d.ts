/**
 * 电脑版模型工具：普通续写与跨章故事记录入口。
 *
 * 工具只负责参数校验、会话工作区绑定、调用应用服务与把结果渲染成模型/作者可读文本。
 * 授权、版本与写入规则都在应用层与领域层；工具参数永远不是作者授权。
 */
import type { StageActionEvidence } from '../../application/stage-action-evidence.js';
import type { StageSpeechEvidence } from '../../application/stage-speech.js';
import type { AdoptInput, AdoptResult } from '../../application/writing-service.js';
import { WritingService } from '../../application/writing-service.js';
import type { CallContext } from '../../application/ports.js';
import type { OpeningScope, OpeningTrials } from '../../application/opening-trial.js';
import type { StateChangeProposal } from '../../domain/story-records.js';
import type { StageTrialRuntime } from './stage-trial.js';
import type { OpeningProgressObserver } from '../../application/trial-progress.js';
import type { ResolveDialogue } from './entry-scene-tool.js';
import type { DshAgent, DshContentBlock, DshFileSystem, DshHostContext, DshJsonValue, DshSandboxPolicyService, DshToolDefinition, DshToolRunContext, DshWorkingDirectory } from './dsh-types.js';
/** 写作工具名；预设与文档共用这一份清单。 */
export declare const WRITING_TOOL_NAMES: readonly ["writing_project_init", "writing_project_status", "writing_story_query", "writing_knowledge_query", "writing_relationship_query", "writing_plotline_query", "writing_backfill_preview", "writing_backfill_apply", "writing_begin", "writing_read_draft", "writing_draft", "writing_review", "writing_preview", "writing_adopt", "writing_write_file", "writing_edit_file", "writing_delete_file"];
/** Host 侧预览登记：正文只存在 Host 内存与工作记录；卡片 details 永远只有 previewId。 */
export interface ProbeChainPreview {
    readonly previewId: string;
    readonly sessionId: string;
    /** Host 工具调用身份，只用于将只读试稿挂到实际产生的回合，不是采用依据。 */
    readonly callId?: string;
    readonly continuationId: string;
    readonly draftId: string;
    readonly reviewId: string;
    readonly textSha256: string;
    readonly text: string;
    readonly projectDir: string;
    readonly plan?: {
        readonly chapterTitle: string;
        readonly predecessorChapterId: string;
        readonly predecessorRevisionId: string;
        readonly stateChanges: readonly StateChangeProposal[];
    };
}
/** 每个插件实例自己的预览登记器：测试预设开启、写作预设关闭，互相隔离。 */
export interface ProbeChainRuntime {
    readonly enabled: boolean;
    record(record: ProbeChainPreview): void;
    get(previewId: string): ProbeChainPreview | undefined;
    list(sessionId: string): ProbeChainPreview[];
    /** 冻结成功时登记该续写任务的最新草稿；按任务而不是会话判断有效性。 */
    noteDraft(sessionId: string, continuationId: string, draftId: string): void;
    listDrafts(): {
        readonly continuationId: string;
        readonly draftId: string;
    }[];
    /** 审核成功时登记该草稿的最新审核；按任务而不是会话判断有效性。 */
    noteReview(sessionId: string, continuationId: string, draftId: string, reviewId: string): void;
    listReviews(): {
        readonly continuationId: string;
        readonly draftId: string;
        readonly reviewId: string;
    }[];
    latestDraft(sessionId: string, continuationId: string): string | undefined;
    latestReview(sessionId: string, continuationId: string, draftId: string): string | undefined;
    latestPreview(sessionId: string, continuationId: string): string | undefined;
    invalidateSegmentPreviews(continuationId: string, revision: number): void;
}
/** 按插件实例创建预览登记器；enabled=false 时 record 完全不存。 */
export declare function createProbeChainRuntime(enabled: boolean): ProbeChainRuntime;
/** 链路卡片 kind 的依赖：act 只能由 Host 在鉴权回调里调用。 */
export interface ProbeChainKindDeps {
    readonly adopt: (input: AdoptInput, agent: DshAgent) => Promise<AdoptResult>;
    readonly previewOf: (previewId: string) => ProbeChainPreview | undefined;
    readonly record: (agent: DshAgent, decision: {
        callId: string;
        action: string;
        phase: string;
        data?: Record<string, unknown>;
    }) => void;
}
/** 纯 kind 工厂：测试可直接注入真实 adopt 与记录器，模拟 Host 的 act 回调。 */
export declare function createProbeChainCardKind(deps: ProbeChainKindDeps): unknown;
/** Session projection：保留会话级的版本判断，额外给只读试稿提供回合归属。 */
export declare function createProbeChainProjection(runtime: ProbeChainRuntime): unknown;
/** 一个工具名。 */
export type WritingToolName = (typeof WRITING_TOOL_NAMES)[number];
/** 预设里保留的全局工具名（写作闭环目前不需要任何全局工具；内部工具由预设自带）。 */
export declare const ALLOWED_GLOBAL_TOOLS: readonly string[];
export declare const PROJECT_DIR_PROPERTY: {
    readonly type: "string";
    readonly description: "作品目录（工作区相对路径）；省略表示当前工作区根目录";
};
export declare const CONTINUATION_PROPERTY: {
    readonly type: "string";
    readonly description: "writing_begin 返回的续写任务 id";
};
/** 参数格式错误（由工具层直接抛给模型）。 */
export declare class ToolArgsError extends Error {
    constructor(message: string);
}
export declare function argsRecord(args: unknown): Record<string, unknown>;
export declare function optionalString(args: Record<string, unknown>, key: string): string | undefined;
export declare function requiredString(args: Record<string, unknown>, key: string): string;
export declare function requiredInteger(args: Record<string, unknown>, key: string): number;
export declare function optionalArray(args: Record<string, unknown>, key: string): unknown[];
export declare function optionalStringArray(args: Record<string, unknown>, key: string): string[];
export declare function objectItems(items: readonly unknown[], key: string): Record<string, unknown>[];
export declare function toJson(value: unknown): DshJsonValue;
export declare function textBlock(text: string): DshContentBlock;
export declare function renderFailure(value: Record<string, unknown>): DshContentBlock[];
export declare function renderLines(lines: readonly (string | undefined)[]): DshContentBlock[];
export interface ToolRuntime {
    readonly ctx: DshHostContext;
    readonly fs: DshFileSystem;
    readonly workingDirectory: DshWorkingDirectory;
    readonly sandboxPolicy: DshSandboxPolicyService | undefined;
    readonly agent: DshAgent;
    readonly exec: DshToolRunContext;
}
export declare function requireRuntime(ctx: DshHostContext, exec: DshToolRunContext): ToolRuntime;
export declare function createService(runtime: ToolRuntime, stageTrialOnly?: boolean, stageSpeech?: StageSpeechEvidence, stageActions?: StageActionEvidence): WritingService;
export declare function callContext(runtime: ToolRuntime, gateUnregisteredWrites?: boolean): Promise<CallContext>;
/** 测试预设开启 probeChain 时安装卡片 kind（act 由 Host 鉴权回调进入）与预览投影。 */
export declare function installProbeChain(ctx: DshHostContext, runtime: ProbeChainRuntime): void;
/** 正式卡片：注册 Host kind 与正式预览投影（计划随 wire value 下发）。 */
export declare function installFormalCard(ctx: DshHostContext, runtime: ProbeChainRuntime): void;
export declare function genericCard(title: string, rawInput?: unknown): {
    card: 'generic';
    title: string;
    kind: 'other';
    rawInput?: unknown;
};
/** 普通首章与同一入场 runtime 的桥；对白核对只在全人物对白显式启用时可用。 */
export interface OpeningDialogueOptions {
    readonly resolve?: ResolveDialogue;
    readonly hasScene?: (scope: OpeningScope) => boolean;
}
/**
 * 构造写作工具定义。定义本身不持有会话状态，每次执行按 `exec.agent` 绑定工作区。
 * @param ctx 插件上下文（必须已 inject `tools`）。
 * @returns 写作工具定义。
 */
export declare function createWritingToolDefinitions(ctx: DshHostContext, probeRuntime?: ProbeChainRuntime, segmentedWriting?: boolean, openingTrials?: OpeningTrials, hasOpeningPanel?: boolean, readOnly?: {
    readonly characterProfiles?: boolean;
    readonly plotlineLedger?: boolean;
}, stageTrialOnly?: boolean, stageTrialRuntime?: StageTrialRuntime, hasStageTrialPanel?: boolean, stageSpeechEvidence?: StageSpeechEvidence, previewBasis?: boolean, stageActionEvidence?: StageActionEvidence, openingTrialObserver?: OpeningProgressObserver, openingDialogue?: OpeningDialogueOptions): DshToolDefinition[];
