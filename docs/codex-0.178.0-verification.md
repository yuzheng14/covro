# Codex 0.178.0 升级验证

2026-12-16（Asia/Shanghai）。将推荐与唯一已验证的 Codex CLI 从 0.177.4 更新至 0.178.0，DB Schema 为 15。使用 GitHub Release 的官方 macOS arm64 包，下载后核对发布资产的 SHA-256。 [正式发布](https://github.com/openai/codex/releases/tag/rust-v0.178.0) · [上游差异](https://github.com/openai/codex/compare/rust-v0.177.4...rust-v0.178.0)

## 协议

- 重新生成 842 个稳定 TypeScript 文件。用于核对可选字段的实验版本共 1,032 个文件。新增或扩展的字段涵盖延迟加载图像、历史记录版本、工具卡片、子 Agent 活动和文件修改元数据。
- Covro 继续按需读取工具输出，图像使用上游默认的内联返回。原生回归同时检查冷恢复后的分页历史和 `thread/items/read` 单条回读。记录版本与扩展元数据仍由上游协议携带。 [按需读取](https://github.com/openai/codex/pull/67260) · [记录版本](https://github.com/openai/codex/pull/66798)

## Slash Command

- 固定命令从 67 增至 68，新增 `/persistent`。它按上游模型能力开关模式，必要时打开可用模型选择器。Covro 的推理设置和新增 Slash 入口分别追踪。 [上游命令](https://github.com/openai/codex/pull/67312) · [#69](https://github.com/yuzheng14/covro/issues/69)
- 支持 Persistent 的 TUI 会话中，裸 `/goal` 启用该模式。启用 Goals 时保留 `clear`、`edit`、`pause` 与 `resume` 子命令。Covro 继续通过现有 `/goal` 管理原生目标。Windows Cloud `/agents`、提供商消费额 `/status` 和 MCP `/statusline` 的边界见 #69。 [上游 /goal](https://github.com/openai/codex/pull/67314)

## 验证

- 用官方 macOS arm64 CLI、临时 home 和本地 Responses/MCP 测试替身，七组原生探针 103 项通过，覆盖分页与单条历史回读、恢复与权限、Bedrock/Vertex AI、审批和 MCP。另用原生 App Server 验证目标读取、设置为暂停及清除。
- 158 项相关单元与集成测试和 33 项 Chromium 端到端用例通过。生产网页读回 0.178.0，在桌面及窄屏复验跨 provider 历史和模型选择。
- 在线推理、Cloud TUI 及其他平台原生行为使用各自环境验证。
