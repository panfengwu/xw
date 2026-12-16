# 电脑版宿主适配（已实现）

`plugin.ts` 是本 bundle 的入口（`package.json` 的 `exports["."]`），以「写作」预设的子插件挂载。它不 import 任何 `@deepseek-ai/*` 包；宿主接口的最小形状在 `dsh-types.ts` 手工声明，升级 DSH 时先核对那里。

## 运行时用到哪些宿主接口

| 接口 | 用途 |
|---|---|
| `ctx.tools.register` / `definitions` / `restrict` | 注册写作工具（含跨章故事记录查询、人物所知查询、分段工作稿与基础文件删除）；按实时全局工具清单把预设之外的全局工具移出写作会话（预设自带的基础 read/write/edit 是作用域工具，不受这条影响）。 |
| `ctx.get('fs')`（`resolve`/`stat`/`readText`/`listDir`/`writeText`/`deleteFile`/`contains`） | 读写作品；写入带 `createIfAbsent` / `replaceIfVersion` 意图，索引有版本守卫。 |
| `ctx.get('workingDirectory').get(agent.session)` | 会话工作区根（缺失时回退 `session.header.cwd`）。 |
| `ctx.get('sandboxPolicy').resolve({ session })` | 把会话权限交给 `ctx.fs`；只读会话里正式采用会被宿主拒绝。 |
| `ctx.get('userQuestions').ask({ questions, agent, signal })` | 唯一可信作者渠道：多支线选接点、正式采用确认。没有回答者时失败关闭。 |
| `exec.agent` / `exec.signal` / `exec.callId` | 当前会话、取消传播与工具调用身份。 |

## 与业务层的分工

`tools.ts` 只做参数校验、渲染和出错文案；`workspace.ts` 只做 `ctx.fs` 到应用层 `WorkspacePort` 的映射；`author.ts` 只把作者问答结果映射成结构化的“作者决定”。选前章、版本绑定、审核核对、授权判断、提交顺序全在 `src/application` 与 `src/domain`，和平台无关；鸿蒙适配将来只替换这几个适配器。

## 已知边界

- 基础文件工具由预设的 `dsh-tool-fs` 以 read/write/edit 挂载，删除由本插件 `writing_delete_file` 提供（只删普通文件，不删 `.writing/` 状态目录）。直接改写正文或索引会让已登记版本对不上，既有续写任务会在下一次写入/采用前的绑定校验里暂停，需要作者重新确认接点；正式定稿仍走 `writing_*` 闭环与作者确认。
- 全局工具收窄在插件激活时按当时可见的全局定义计算；如果宿主之后才注册新的全局工具，那个工具可能暂时可见。正式写入仍由插件工具与 `ctx.fs` 沙箱约束。
- 作者确认问题没有 Client 侧卡片/侧栏；它走宿主作者问答渠道，长问题在聊天里以问答形式出现（真实界面观感待安装后确认）。
- 工作记录在作品目录的 `.writing/work/`，属于插件工作状态，不是正式定稿。

安装、验证范围与未实测环节见 [`docs/实现与验证.md`](../../../docs/实现与验证.md)。

## 0.2.17 可选能力（默认关闭）

| 能力 | 开关 | 新增适配模块 |
|---|---|---|
| 世界沙盘（任务暂存） | `worldSandbox: true` | `world-tools.ts`；只写 `.writing/work/world-*.json` |
| 只读作者人物资料 | `characterProfiles: true` | 复用 `tools.ts`；查询在应用层 |
| 只读作者情节线台账 | `plotlineLedger: true` | 复用 `tools.ts`；查询在应用层 |
| 独立人物演员 | `characterStage: true`（限额用 `actorStage`） | `actor-tools.ts`（工具）、`actor-runtime.ts`（原生端口）、`actor-binding.ts`（身份与请求核对）、`actor-scope.ts`（演员预设置信守卫）、`actor-preset.ts`（按需注册预设） |

演员相关宿主接口都是按需 `ctx.get`，并在发出请求前核对：`ctx.get('subagents')` 的 `spawn` 后端必须声明 `inheritsParentContext: false` 且支持预设/模型/结构化输出；`ctx.get('agentPresets')` 必须能读到只含 persona 与 `@local/dsh-writing/actor-scope` 的演员预设；`ctx.get('llm')` 解析本次会话模型选择；`ctx.get('workingDirectory')` 提供子会话工作目录。缺任何一项都拒绝发出请求，不拿父上下文补救。

演员预设只在第一次真正派发前解析或注册；关闭时不会在预设列表里多出一行。真实宿主上的行为（子会话隔离、模型回包、句柄回收）本轮未安装未验证，见交付文档的待验清单。
