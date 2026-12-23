/**
 * 演员预设管理：只在显式开启演员阶段时，才建立/复用一个人物演员预设。
 *
 * 关闭时不注册任何预设，普通写作的工具、提示与权限不变。预设本身不面向作者选择：
 * 它只装载演员人格与隔离守卫，工具面由守卫收窄到结构化提交。
 */
import type { DshHostContext } from './dsh-types.js';
/** 普通入场和续章沿用原 ID；接戏允许同拍说做，不能复用普通人格。 */
export declare const DEFAULT_ACTOR_PRESET = "writing-character-actor";
export declare const STAGE_ACTOR_PRESET = "writing-character-actor-stage";
export declare function setActiveActorPresetId(id: string): void;
export declare function currentActorPresetId(): string;
/** 预设准备结果。 */
export type ActorPresetEnsureResult = {
    readonly ok: true;
    readonly mode: 'existing' | 'registered';
    readonly presetId: string;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/** 组合核对结果。 */
export type ActorPresetCompositionCheck = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/**
 * 从预设声明文档里取出全部子插件名；用于确认没有混入别的工具。
 * @param content 预设子插件列表 YAML。
 */
export declare function pluginNamesOf(content: string): readonly string[];
/**
 * 核对演员预设的实际组合：必须同时有隔离守卫与演员人格，且没有别的插件行。
 * 无法读到声明或声明不符时拒绝，不靠“应该没事”放出请求。
 * @param ctx 宿主上下文。
 * @param presetId 演员预设 ID。
 */
export declare function verifyActorPresetComposition(ctx: DshHostContext, presetId: string, expectedBoundary?: string): Promise<ActorPresetCompositionCheck>;
/** 演员预设管理器。 */
export interface ActorPresetManager {
    readonly presetId: string;
    /** 首次调用时解析或注册预设；结果缓存。 */
    ensure(): Promise<ActorPresetEnsureResult>;
    /** 插件卸载时释放自己注册的预设。 */
    dispose(): Promise<void>;
}
/**
 * 创建演员预设管理器。
 * @param ctx 宿主上下文。
 * @param configuredId 显式配置的预设 ID；未指定时按本次演员契约选择。
 */
export declare function createActorPresetManager(ctx: DshHostContext, configuredId?: string, boundary?: string): ActorPresetManager;
