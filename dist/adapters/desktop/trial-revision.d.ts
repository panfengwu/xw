/**
 * 并行 12｜A：旧章试改预检工具 `writing_trial_revision`。
 *
 * 只在 stageTrialOnly、trialDesk、trialRevision 三开关同时严格为 true 时注册。
 * 主笔只给绑定号、旧正式章序、唯一原句、拟替换文字与可选目录；本工具不动正式预设，
 * 不接收版本、接点、分支、源任务、旧章修订或确认，也不批量替换。
 *
 * 一次调用只在内存中试改：B 首尾两次锁定同一张卡、同一旧章与同一索引；P 只改唯一一处；
 * 原 11 previewRevisionImpact 恰调用一次；V 收成唯一可交主笔的报告；R 只按白名单重建提示。
 * 全程只读；工作区 readText 与 hasher.sha256 每次异步调用前后核当前会话、根与关闭状态，
 * 首次失效即锁存并拒绝后续读取。任何失败只给固定两键，不交部分位置或内部材料。
 */
import type { DshHostContext, DshToolDefinition } from './dsh-types.js';
/**
 * 创建三开关下的旧章试改预检工具。
 * @param ctx 预设作用域的插件上下文；文件/会话均走 requireRuntime/callContext。
 * @returns DSH 工具定义；工具本体不写文件、不开试演、不触发作者问答。
 */
export declare function createTrialRevisionTool(ctx: DshHostContext): DshToolDefinition;
