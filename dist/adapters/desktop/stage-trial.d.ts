import type { DshHostContext, DshJsonValue } from './dsh-types.js';
/** 独立的续章只读试读投影；不复用正式卡/探针的 writingPreviewChain。 */
export declare const STAGE_TRIAL_PROJECTION = "writingStageTrial";
export declare const STAGE_TRIAL_META = "writing-stage-preview-v1";
export interface StageTrialRecord {
    readonly sessionId: string;
    readonly previewId: string;
    readonly continuationId: string;
    readonly draftId: string;
    readonly reviewId: string;
    readonly textSha256: string;
    readonly text: string;
}
/** 每个插件实例自己的预览登记器；正文只留 Host 内存与工具结果 meta。 */
export interface StageTrialRuntime {
    record(value: StageTrialRecord): void;
    get(previewId: string): StageTrialRecord | undefined;
}
export declare function createStageTrialRuntime(): StageTrialRuntime;
/**
 * 从工具返回值生成 Host 侧只读展示 meta；正文只从这里进入 slot，模型返回值不带正文。
 * @param value writing_preview 的返回值（已去掉 text）。
 * @param runtime 本插件实例的预览登记器。
 */
export declare function stageTrialMeta(value: DshJsonValue, runtime: StageTrialRuntime | undefined): DshJsonValue | null;
interface StageTrialCall {
    readonly turn: number;
    readonly step: number;
    readonly continuationId: string;
    readonly draftId: string;
}
interface StageTrialRow {
    readonly callId: string;
    readonly previewId: string;
    readonly continuationId: string;
    readonly draftId: string;
    readonly revision: string;
    readonly reviewId: string;
    readonly text: string;
}
interface StageTrialView {
    readonly byTurn: Readonly<Record<string, readonly StageTrialRow[]>>;
}
interface StageTrialState {
    readonly sessionId: string;
    readonly pending: Readonly<Record<string, StageTrialCall>>;
    readonly view: StageTrialView;
}
declare function parseView(value: unknown): StageTrialView;
declare function parseState(value: unknown): StageTrialState;
declare function fold(state: StageTrialState, event: {
    readonly type?: string;
    readonly data?: unknown;
}): StageTrialState;
/** 纯事件投影：只从真实 tool/call + tool/result meta 建立只读展示历史。 */
export declare function createStageTrialProjection(): {
    key: string;
    stateSchema: {
        parse: typeof parseState;
    };
    init: (header: {
        readonly id: string;
    }) => StageTrialState;
    apply: typeof fold;
    wire: {
        viewSchema: {
            parse: typeof parseView;
        };
        view: (state: StageTrialState) => StageTrialView;
        summary: boolean;
    };
    stateVersion: number;
};
/** 只注册独立投影；没有 sessionProjections 时返回 false，不降级为正式卡。 */
export declare function installStageTrialProjection(ctx: DshHostContext): boolean;
export {};
