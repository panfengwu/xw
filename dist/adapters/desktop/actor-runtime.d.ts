/**
 * F4 原生演员适配（DSH Desktop）：把应用层演员端口接到宿主 `ctx.subagents`。
 *
 * 每次唤醒都是单独一次 `spawn` 子会话：不继承父级会话、显式选演员预设、跟随本次
 * 会话模型选择、带结构化输出契约。发出前核对后端隔离声明与预设组合；请求发出后由
 * 演员预设里的 `actor-scope` 守卫再核对一次实际输入。超时、取消、失败与主动沉默
 * 分别返回；句柄在每次调用结束时释放。
 *
 * 本轮未安装、未调用模型：这里的成功路径是代码与夹具可核的调用面，真实回包待验。
 */
import type { ActorModelSelection, ActorRuntimePort } from '../../application/actor-runtime.js';
import type { DshAgent, DshHostContext } from './dsh-types.js';
/** 演员候选的结构化输出契约。 */
export declare const ACTOR_OUTPUT_SCHEMA: Record<string, unknown>;
/** 仅 stage 试读的结构化契约：speak 可附同刻外显动作 actionText，仍只提交一个候选。 */
export declare const STAGE_ACTOR_OUTPUT_SCHEMA: Record<string, unknown>;
/** 原生演员适配的构造参数。 */
export interface NativeActorRuntimeOptions {
    readonly ctx: DshHostContext;
    /** 当前主写手 Agent；演员跟随它的工作目录与模型选择。 */
    readonly agent: DshAgent;
    /** 演员预设 ID；由插件配置提供。 */
    readonly actorPreset: string;
    /** 解析或注册演员预设；只做一次。 */
    readonly ensurePreset: () => Promise<{
        readonly ok: true;
    } | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
    }>;
    /** 单个演员时限（毫秒）；默认 90000。 */
    readonly timeoutMs?: number;
    /** 仅 stage 试读：系统提示与结构化契约可随模式切换；普通入口保持默认。 */
    readonly actorBoundary?: string;
    readonly actorOutputSchema?: Record<string, unknown>;
}
/**
 * 创建一个绑定到当前主写手 Agent 的原生演员运行时。
 * @param options 宿主上下文、Agent、演员预设与时限。
 */
export declare function createNativeActorRuntime(options: NativeActorRuntimeOptions): ActorRuntimePort & {
    readonly modelSelection: () => ActorModelSelection | undefined;
};
