/**
 * F1 世界沙盘的应用层：把锚点、假设、已发生事件落在本次任务的暂存文件里。
 *
 * 边界：
 * - 只写 `.writing/work/` 下的任务暂存，不写正式索引、作者素材或章节正文；
 * - 没有沙盘文件时照常开书：`status` / `dispatch` 只读，不建文件；
 * - 第一次真正写入才创建文件，且只建一次（不使用覆盖写入建新文件）。
 */
import type { WorldAnchor, WorldEventInput, WorldEventView, WorldPerceived, WorldSandboxSummary } from '../domain/world-sandbox.js';
import type { CallContext } from './ports.js';
/** 一次世界沙盘操作。 */
export type WorldSandboxInput = {
    /** 续写任务；登记作品用它给沙盘定位。 */
    readonly continuationId?: string;
    /** 作品目录；用于核对续写任务与作品、支线、前章一致。 */
    readonly projectDir?: string;
    /** 未登记首章或作者临时开的沙盘：给一个稳定短标签；仍按会话再分。 */
    readonly taskId?: string;
    readonly action: 'status' | 'anchor' | 'propose' | 'establish' | 'withdraw' | 'dispatch';
    readonly kind?: string;
    readonly text?: string;
    readonly basis?: string;
    readonly revealedTo?: readonly string[];
    readonly title?: string;
    readonly node?: string;
    readonly summary?: string;
    readonly timing?: string;
    readonly cause?: string;
    readonly effects?: readonly string[];
    readonly scope?: {
        readonly places?: readonly string[];
        readonly holders?: readonly string[];
        readonly window?: string;
    };
    readonly perceptions?: WorldEventInput['perceptions'];
    readonly conflictsWith?: readonly string[];
    readonly resolvesAnchorIds?: readonly string[];
    readonly revealsSecretIds?: readonly string[];
    readonly authorDecision?: string;
    readonly eventId?: string;
    readonly holders?: readonly string[];
};
/** 世界沙盘操作的返回。 */
export type WorldSandboxResult = {
    readonly ok: true;
    readonly action: WorldSandboxInput['action'];
    readonly taskKey: string;
    readonly path: string;
    readonly sandbox: WorldSandboxSummary;
    readonly event?: WorldEventView;
    readonly anchor?: WorldAnchor;
    readonly notes?: readonly {
        readonly kind: string;
        readonly message: string;
        readonly ids: readonly string[];
    }[];
    /** dispatch：每个被查询的人实际拿到的感知；不会带隐藏条数。 */
    readonly dispatch?: readonly {
        readonly holder: string;
        readonly perceived: readonly WorldPerceived[];
    }[];
    readonly writable: boolean;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
    readonly [key: string]: unknown;
};
/**
 * 沙盘任务键：优先续写任务，其次作者给的短标签，最后按会话散列。
 * @param input 输入里的定位字段。
 * @param sessionId 当前会话。
 */
export declare function worldTaskKey(input: Pick<WorldSandboxInput, 'continuationId' | 'taskId'>, sessionId: string): string;
/** 核对续写任务是否真实存在且可继续；桌面入口必须传，否则不读写续写沙盘。 */
export type WorldTaskVerifier = (input: {
    readonly continuationId: string;
    readonly projectDir?: string;
}) => Promise<{
    readonly ok: true;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
}>;
/** 沙盘暂存文件的工作区相对路径。 */
export declare function worldSandboxPath(taskKey: string): string;
/**
 * 执行一次世界沙盘操作。
 * @param ctx 会话与工作区绑定。
 * @param input 操作与参数。
 * @param now 当前 ISO 时间（由适配器注入）。
 * @returns 操作结果；失败带可读原因，不静默降级。
 */
export declare function runWorldSandbox(ctx: CallContext, input: WorldSandboxInput, now: string, verifyTask?: WorldTaskVerifier): Promise<WorldSandboxResult>;
