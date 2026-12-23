/**
 * DSH 电脑版写作插件入口。
 *
 * 这个插件作为「写作」预设的一个子行挂载：工具注册在预设作用域里，只对选择该预设的
 * 会话可见。它不 import 任何 `@deepseek-ai/*` 包，升级 DSH 时只需核对 `dsh-types.ts`
 * 里声明的接口形状。
 */
import type { DshHostContext } from './dsh-types.js';
/** Loader 行诊断用的插件名。 */
export declare const name = "writing-core";
/** 需要工具注册表；其余服务在工具执行时按需取得，缺少时返回明确错误。 */
export declare const inject: string[];
/** 测试预设可用的插件配置；默认写作为空配置，行为不变。 */
export interface WritingPluginConfig {
    /** 不注册这些模型工具（链路测试预设用它去掉 writing_adopt）。 */
    readonly omitTools?: readonly string[];
    /** 额外放行的全局工具（测试预设需要 skill 与 propose_action）。 */
    readonly allowGlobalTools?: readonly string[];
    /** 开启 Host 侧链路卡片与预览投影（仅测试预设）。 */
    readonly probeChain?: boolean;
    /** 人物接戏独立预设：只试读；硬性关闭正式卡/探针并移除正式写入工具。 */
    readonly stageTrialOnly?: boolean;
    /**
     * 双开关：仅与 stageTrialOnly 同为 true 时注册只读试读案头并开放绑定演员开场
     * 的作者单选经历入口。默认关闭；不是工具参数，也不改任何预置。
     */
    readonly trialDesk?: boolean;
    /**
     * 三开关：仅与 stageTrialOnly、trialDesk 同为 true 时注册旧章试改预检工具
     * `writing_trial_revision`。默认关闭；不是工具参数，也不改任何预置。
     */
    readonly trialRevision?: boolean;
    /** 开启正式卡片采用 kind + 正式预览投影（仅正式候选的隔离预设）。 */
    readonly formalCard?: boolean;
    /** Opt in to the protected fragment workspace and preview-only assembly. */
    readonly segmentedWriting?: boolean;
    readonly openingTrial?: boolean;
    /**
     * 普通写作开关：仅与 openingTrial 同为 true 且非 stageTrialOnly 时，额外注册
     * `writing_trial_progress`（remember/resume/forget），仅未登记首章，不采用不登记。
     * 默认关闭；不是工具参数，也不改任何预置。
     */
    readonly trialProgress?: boolean;
    /**
     * 普通写作续章试读：仅与 openingTrial、trialProgress 同为 true 且非 stage 时，
     * 额外注册 `writing_trial_chapter`。默认关闭；不创建第二份进度，不采用不登记。
     */
    readonly trialChapter?: boolean;
    /**
     * 普通写作可选人物入场试演：仅与 openingTrial、trialProgress、trialChapter 同为 true
     * 且非 stage 时额外注册 `writing_entry_scene`。默认关闭；不写盘、不建书位、不采用。
     */
    readonly entryScene?: boolean;
    /**
     * 全线 05A：显式开启普通入场的全人物对白模式（只对明确传 dialogueMode=full-cast 的场次生效）。
     * 另需 entryScene 的现有开关；默认关闭，旧 schema/行为逐字不变。
     */
    readonly fullCastDialogue?: boolean;
    /** 只扩展普通入场的可选按需接戏声明；旧配置、绑定试读和旧续章协议保持原状。 */
    readonly entryRelay?: boolean;
    /**
     * 全线 04B：普通写作的可选长篇构思与本场备料工具 `writing_scene_prep`（会话内、只读/不写盘、
     * 不派发演员、不选版、不采用）。仅与 openingTrial、trialProgress、trialChapter、entryScene
     * 同为 true 且非 stageTrialOnly 时注册；默认关闭。独立开关，尊重 omitTools 与释放。
     */
    readonly scenePrep?: boolean;
    /** 仅写作预设：为已完整读取的章节附一条同版定位材料，不改变宿主 read 的原始结果。 */
    readonly chapterReadNotes?: boolean;
    /**
     * F1：世界沙盘与锚点（任务暂存）。默认关闭；关闭时不注册工具、不写文件。
     */
    readonly worldSandbox?: boolean;
    /**
     * F2：只读作者长期人物资料 `writing_character_profile`。默认关闭。
     */
    readonly characterProfiles?: boolean;
    /**
     * F2：只读作者情节线薄台账 `writing_plotline_ledger`。默认关闭。
     */
    readonly plotlineLedger?: boolean;
    /**
     * F3–F8：独立人物演员（按需唤醒，独立子会话）。默认关闭；
     * 关闭时不注册演员工具、不建子会话、不产生额外模型回合。
     */
    readonly characterStage?: boolean;
    /** 演员阶段的宿主限额；只在 characterStage 开启时生效。 */
    readonly actorStage?: {
        /** 同时运行的演员上限，默认 3。 */
        readonly maxConcurrent?: number;
        /** 单个演员的时限（毫秒），默认 90000。 */
        readonly timeoutMs?: number;
        /** 一个场次最多几拍，默认 2。 */
        readonly maxBeats?: number;
        /** 自定义演员预设 ID。普通写作与人物接戏的系统提示不同，覆盖时须各用独立 ID。 */
        readonly actorPreset?: string;
    };
}
/**
 * 注册写作工具并收窄全局工具面。
 * @param ctx 预设作用域的插件上下文。
 */
export declare function apply(ctx: DshHostContext, config?: WritingPluginConfig): void;
