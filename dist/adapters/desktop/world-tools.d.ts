/**
 * F1 世界沙盘工具（默认不注册）：主写手提出世界事件、调度时机、标明适用范围、
 * 由来与影响，并把假设和已发生分开。世界发生事不等于所有人获知；
 * 每个被唤醒的人物只能拿到本人在感知条目里声明过的片断。
 *
 * 只写本次任务的 `.writing/work/world-*.json` 暂存，不写正式索引、作者素材或正文。
 */
import type { DshHostContext, DshToolDefinition } from './dsh-types.js';
/**
 * 创建世界沙盘工具定义。调用方只在 worldSandbox 开启时注册它。
 * @param ctx 预设作用域宿主上下文。
 */
export declare function createWorldToolDefinition(ctx: DshHostContext): DshToolDefinition;
