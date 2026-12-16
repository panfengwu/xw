# xw · DSH 小说写作插件

本仓库保存 `@local/dsh-writing` 的源码、构建所需的技能与资源、测试和协作说明。作品、桌面运行环境、模型会话及交付包另行保管。仓库不是应用的安装目录。

## 开始开发

Node.js 22 或更高版本，使用 pnpm 和仓库锁文件。建库复核环境为 Node.js 24.24.0、pnpm 11.25.0。

~~~sh
cd writing
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
~~~

测试命令会先编译 TypeScript，再校验技能与资源同步，最后运行 Node 测试。若只需要编译，使用 `pnpm run build`。运行测试不需要配置模型密钥，也不需要启动桌面应用。

| 路径 | 内容 |
|---|---|
| [writing/src/domain](writing/src/domain) | 项目、人物、知识、版本及说听记录的规则 |
| [writing/src/application](writing/src/application) | 写作流程、角色材料、试读、回读和审核 |
| [writing/src/adapters](writing/src/adapters) | 桌面工具、服务适配及本地工作区 |
| [writing/skills](writing/skills) · [writing/resources](writing/resources) | 插件随包加载的技能与规则，不是个人会话或外部作品 |
| [writing/tests](writing/tests) | 合成试件、宿主替身、回归测试 |

## 首次基线 v0.2.41b

- 标签中的 **b** 表示返修交付；插件的 package.json 仍为 **0.2.41**。原验收包的 SHA-256 为 `f719495582768aa12f150bd072a5ac21e98bb85378f5835d24d849e24b63c7ba`。该哈希标识原包，不是 Git 提交号，也不要求不同打包工具生成相同压缩字节。
- 148 个插件文件中，146 个与已验收输入逐字一致。只有 [选版测试](writing/tests/stage-trial-bind.test.mjs) 和 [按人提取测试](writing/tests/stage-trial-actor-speech.test.mjs) 换用了合成场景及配套断言字符串，保留双版段长、首个差异位置和检查逻辑。90 个编译文件均与返修包逐字一致。
- 独立仓库复核：565 项中 563 通过、2 条件跳过。另备以下两项本地材料后，565/565 通过。外部文件不要提交。
  1. 设置环境变量 `WRITING_TGZ` 为本机已验收插件包的绝对路径，运行打包技能验证。
  2. 在仓库根下本地放置旧版对照 `writing-0.2.4-author-habits-0205/dist/index.js` 及其模块，运行历史回退对照。它与 writing 目录同级，不是开发依赖。
- 该版本支持基于已选试读版本，按人只读提取可核实的实说、实听。未开放绑定号直接接戏；试读、审核通过和批准正式采用是不同决定。

分支约定、提交流程与资料边界见 [协作约定](CONTRIBUTING.md)。
