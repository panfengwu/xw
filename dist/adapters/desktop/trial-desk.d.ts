/**
 * 并行 09 A1｜双开关试读案头：只读的 `writing_trial_desk`。
 *
 * 双开关（stageTrialOnly === true && trialDesk === true）时才注册；工具只读当前绑定选中版、
 * 项目索引、台账与所需章节，把三件事分别交 D/E/L 真实模块处理，再复核绑定与读过的依据。
 * 不返回正文、卡面内容、路径、哈希或内部诊断；失败只 `{ok:false,code}`；不写任何文件。
 */
import type { DshHostContext, DshToolDefinition } from './dsh-types.js';
/**
 * 创建一个只在双开关时注册的只读试读案头工具。
 * @param ctx 预设作用域的插件上下文；文件/会话均走 requireRuntime/callContext。
 */
export declare function createTrialDeskTool(ctx: DshHostContext): DshToolDefinition;
