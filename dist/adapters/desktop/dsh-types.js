/**
 * DSH 电脑版宿主里本插件用到的最小接口形状。
 *
 * 这里刻意不 import `@deepseek-ai/*`：插件以本地 bundle 安装进用户 profile，运行时不应
 * 依赖磁盘上 DSH 包的解析位置。字段依据当前安装的 0.2.2-rc.5（Desktop）的
 * `ctx.tools`、`ctx.fs`、`ctx.workingDirectory`、`ctx.userQuestions` 与
 * `ctx.sandboxPolicy` 契约手工声明；用 `plugin.ts` 里的适配器隔离，升级时只改这一层。
 */
export {};
