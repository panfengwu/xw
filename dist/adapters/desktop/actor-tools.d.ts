/**
 * F3–F8 演员工具（默认不注册）：开一场、按需唤醒、选用候选、下一拍、撤换与证据。
 *
 * 工具只做参数校验、会话/工作区绑定、材料装配与结果渲染。身份核验、材料裁切、
 * 调度与投递规则在应用层与领域层；正式正文、审核、采用与正式索引都不在这里改。
 */
import type { ActorMaterialPort, ActorStageDeps } from '../../application/actor-stage.js';
import type { StageActionEvidence } from '../../application/stage-action-evidence.js';
import type { DshHostContext, DshToolDefinition } from './dsh-types.js';
import type { ToolRuntime } from './tools.js';
/** 演员工具选项。 */
export interface ActorToolOptions {
    readonly ctx: DshHostContext;
    readonly actorPreset: string;
    readonly ensurePreset: () => Promise<{
        readonly ok: true;
    } | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
    }>;
    readonly maxConcurrent: number;
    readonly timeoutMs: number;
    readonly maxBeats: number;
    /** 仅 stageTrialOnly 内部演员选材：不改普通工具参数或普通模式。 */
    readonly stageTrialOnly?: boolean;
    /** 双开关：仅与 stageTrialOnly 同为 true 时开放绑定 open 的 askMemoryFor。 */
    readonly trialDesk?: boolean;
    /** 仅 stage 试读：与本插件 writing_draft 共用的内存说听证据。 */
    readonly speechEvidence?: import('../../application/stage-speech.js').StageSpeechEvidence;
    /** 仅 stage 试读：与 writing_review 共用的内存动作引用登记器；旧构造不注入时不生成引用。 */
    readonly actionEvidence?: StageActionEvidence;
    /** 测试夹具可注入确定性材料；生产入口不传，仍走真实写作用例。 */
    readonly materials?: ActorMaterialPort;
    /**
     * 运行时构造。默认接原生隔离子会话；测试用确定性替身经此注入，
     * 替身结果不能当作原生调用已通过。
     */
    readonly createRuntime?: (input: {
        readonly ctx: DshHostContext;
        readonly agent: ToolRuntime['agent'];
        readonly actorPreset: string;
        readonly ensurePreset: ActorToolOptions['ensurePreset'];
        readonly timeoutMs: number;
        /** 仅 stage 试读会传入；普通入口省略。 */
        readonly actorBoundary?: string;
        readonly actorOutputSchema?: Record<string, unknown>;
    }) => ActorStageDeps['runtime'];
}
/**
 * 创建演员工具与清理句柄。只有 characterStage 显式开启时才安装。
 * @param options 上下文、演员预设与限额。
 */
export declare function createActorTool(options: ActorToolOptions): {
    readonly tool: DshToolDefinition;
    readonly dispose: () => void;
};
