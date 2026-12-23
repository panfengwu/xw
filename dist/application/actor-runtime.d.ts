/**
 * F4 原生演员适配的宿主端口。
 *
 * 应用层只通过这个端口唤醒人物；真正的子会话、模型选择、隔离核验和句柄清理
 * 都在 `adapters/desktop` 里实现。测试用确定性替身实现同一端口，不冒充原生调用。
 */
import type { ActorPacket } from '../domain/actor-context.js';
/** 本次调用实际跟随的模型选择；由宿主会话的当前选择解析。 */
export interface ActorModelSelection {
    readonly provider: string;
    readonly model: string;
    readonly reasoningEffort?: string;
}
/** 发出请求前的隔离预检。 */
export type ActorRuntimePreflight = {
    readonly ok: true;
    /** 子会话后端名，例如 `spawn`。 */
    readonly provider: string;
    /** 后端声明的上下文契约；只有明确“全新上下文”才发请求。 */
    readonly isolation: 'declared-fresh';
    /** 预检额外说明，例如演员预设名。 */
    readonly note?: string;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/** 一位演员这次实际收到的请求证据（给主写手与开发者复核）。 */
export interface ActorRuntimeEvidence {
    readonly actor: string;
    readonly provider: string;
    readonly childSessionId?: string;
    readonly model: ActorModelSelection;
    /** 后端声明的隔离级别；`declared-fresh` 表示不继承父级会话。 */
    readonly isolation: 'declared-fresh';
    /** 子级守卫生效：实际请求正是这份材料包、工具面只有结构化提交。 */
    readonly requestVerified: boolean;
    readonly toolNames: readonly string[];
    /** 实际发给演员的最终用户消息。 */
    readonly finalMessage: string;
    readonly promptSha256: string;
    /** 脱敏统计：从实际请求移除的宿主运行环境消息数量（不含正文）。 */
    readonly strippedContexts?: number;
    /** 最终材料哈希；只覆盖发给演员的材料，不含环境正文。 */
    readonly finalMaterialSha256?: string;
    /** 拒绝原因（脱敏）；成功时不设置。 */
    readonly rejectionReason?: string;
    readonly startedAt: string;
    readonly endedAt: string;
}
/** 一次演员调用的结果；失败、超时、取消与主动沉默互不等价。 */
export type ActorRuntimeOutcome = {
    readonly status: 'candidate';
    readonly structured: unknown;
    readonly evidence: ActorRuntimeEvidence;
} | {
    readonly status: 'timeout' | 'cancelled' | 'failed';
    readonly code: string;
    readonly message: string;
    readonly evidence?: ActorRuntimeEvidence;
};
/**
 * 宿主启动事实事件（只增不清）：
 * - not-started：本次未走向启动（预检/配置失败、取消、超时或启动前复核未放行）；
 * - start-attempted：即将同步调用 startActivation，宿主是否真的启动还未知；
 * - started：activation promise 已 resolve，宿主启动得到确认。
 */
export type ActorHostStartEvent = 'not-started' | 'start-attempted' | 'started';
/** 演员运行时端口。 */
export interface ActorRuntimePort {
    /**
     * 发请求之前核对：宿主是否具备原生隔离子会话、演员预设是否只装载演员，
     * 以及本次模型选择能否解析。任一项无法确认都必须拒绝发送。
     */
    preflight(input: {
        readonly actor: string;
        readonly signal?: AbortSignal;
    }): Promise<ActorRuntimePreflight>;
    /**
     * 唤醒一位演员。每次调用单独一份请求；调用方负责并发、时限和取消。
     * @param request 材料包、最终消息、取消信号与本次时限。
     */
    run(request: {
        readonly actor: string;
        readonly packet: ActorPacket;
        /** 实际发给演员的最终消息；端口必须原样发送，不追加父级历史。 */
        readonly prompt: string;
        readonly signal: AbortSignal;
        readonly timeoutMs: number;
        /**
         * 真正启动宿主之前的最后一次复核（在异步模型配置解析完成之后、startActivation 之前 await）。
         * 只有明确返回 true 才会启动；false/抛错/取消/超时都绝不启动。
         */
        readonly canStart?: () => Promise<boolean>;
        /** 宿主启动事实事件；事件只增不清，回调抛错不影响本次运行结果。 */
        readonly onHostStart?: (event: ActorHostStartEvent) => void;
    }): Promise<ActorRuntimeOutcome>;
}
