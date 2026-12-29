# Codex 0.180.0 升级验证

Covro 将推荐和唯一已验证的 Codex CLI 更新至 0.180.0。2026-12-23 首次验证使用 DB Schema 19 和官方 macOS arm64 发布包，已核对发布包的 SHA-256。 [正式发布](https://github.com/openai/codex/releases/tag/rust-v0.180.0) · [上游差异](https://github.com/openai/codex/compare/rust-v0.179.0...rust-v0.180.0)

## 合入前复验（2026-12-29）

基线为 [主线 29208ad0](https://github.com/yuzheng14/covro/commit/29208ad01573bcb13502d519107aaf556bf73f06)，DB Schema 21。使用本机 Codex CLI 0.180.0、临时工作目录和本地模型替身。

- 复跑原生升级、历史与权限、提供商、实时设置和 MCP 等七组验证，以及四种 MCP 热重载场景，均通过。跨提供商历史验证同时启动生产构建的网关和网页。
- 新合入的 MCP 选模测试原先固定模拟 0.179.0，触发未验证版本拦截。夹具现读取仓库的推荐版本，11 项选模测试通过，实际版本检查逻辑保持不变。
- 26 项 Chromium 测试通过，覆盖兼容性提示、开发预览、模型列表、默认值和会话设置。数据库契约、四语兼容性声明、生产构建、打包和受管升级验证均通过。

## 协议和行为

- 从官方 CLI 重新生成 849 个稳定 TypeScript 文件。实验版导出 1,040 个文件。稳定协议增加配置来源省略选项、精简功能目录、组织消息状态、助手消息的文件来源、委派和自动化输出分类。Covro 继续读取完整功能目录，保留旧的工具输出发送形态，且不把上游助手消息的文件环境暴露给浏览器。 [配置来源](https://github.com/openai/codex/pull/68460) · [文件来源](https://github.com/openai/codex/pull/68845) · [输出分类](https://github.com/openai/codex/pull/68719)
- 符合条件的 `workspace-write` 会话默认由 Codex 自动审核。显式人工审核和显式自动审核仍各自生效，Covro 按 App Server 的回读展示有效审核方。原生探针验证两种显式模式、默认模式，以及冷恢复后的只读与网络限制。 [默认审核方](https://github.com/openai/codex/pull/68884)
- Bedrock Mantle 重放 commentary 时保留空的 `annotations` 数组。原生探针验证旧版与新版对该字段的区别，同时检查引用、推理与工具输出的顺序。上游 MCP 长任务可在 App Server 发送原有的进度通知类型，Covro 仍展示现有生命周期。 [Bedrock](https://github.com/openai/codex/pull/68906) · [MCP 进度](https://github.com/openai/codex/pull/68972)

## Slash Command

- TUI 固定命令仍是 68 项，名称、别名和参数补全定义未变。`/new`、带目标的 `/resume` 及若干配置命令可以在任务进行时使用，完整 `/resume` 选择器仍有运行限制。`/usage` 跟随活动账户和提供商，`/export` 补齐尚未载入的历史。Covro 仍有 17 个入口，沿用自身的会话与导出逻辑。 [会话切换与设置](https://github.com/openai/codex/pull/68939) · [用量](https://github.com/openai/codex/pull/69005) · [导出](https://github.com/openai/codex/pull/68976) · [支持矩阵](https://github.com/yuzheng14/covro/issues/69)

## 首次验证（2026-12-23）

- 七组原生探针共 104 项通过，覆盖分页和单条历史回读、跨提供商历史、实时设置、权限审批、Bedrock/Vertex AI 和 MCP。另验证插件、普通 MCP 服务、恢复及无用户配置四种热重载场景。
- 163 项单元与集成检查、33 项 Chromium 端到端检查通过。构建、类型、数据库契约、四语兼容性声明、打包及受管升级检查通过。
- 生产网页在运行状态面板显示运行版本和已验证版本均为 0.180.0。桌面和 390px 窄屏均复验跨提供商的模型设置与历史。使用本地模型及 MCP 替身，在线推理、Cloud TUI 和其他平台的原生行为需要在相应环境单独验证。
