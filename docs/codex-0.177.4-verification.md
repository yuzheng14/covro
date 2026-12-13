# Codex 0.177.4 升级验证

2026-12-13（Asia/Shanghai）。Covro 从 [0.177.3 基线](codex-0.177.3-verification.md) 切换到 0.177.4。推荐与唯一已验证版本更新为 0.177.4，数据库 Schema 为 15。 [正式发布](https://github.com/openai/codex/releases/tag/rust-v0.177.4) · [上游差异](https://github.com/openai/codex/compare/rust-v0.177.3...rust-v0.177.4)

## 兼容范围

- 上游修正 composer predictions 的访问策略。Covro 不调用 `thread/sample` 或提供对应预测入口，适配集中在版本门禁与验证。 [上游改动](https://github.com/openai/codex/pull/67501)
- 官方 macOS arm64 0.177.3、0.177.4 各生成 817 个稳定与 998 个实验 TypeScript 文件，两版的同类产物逐字节一致。仓库重新生成稳定协议并记录 0.177.4 来源。
- 两个正式标签的命令定义、解析与过滤、参数补全、分发四份 Git blob 均一致。上游 67 项，Covro 17 个入口，支持状态延续 0.177.3。 [定义](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/tui/src/slash_command.rs) · [过滤](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/tui/src/bottom_pane/slash_commands.rs) · [补全](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/tui/src/bottom_pane/chat_composer/slash_argument.rs) · [分发](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/tui/src/chatwidget/slash_dispatch.rs) · [#69](https://github.com/yuzheng14/covro/issues/69)

## 验证

- 用官方 macOS arm64 CLI、临时 home 与回环 Responses/MCP 测试替身执行七组原生探针，共 99 项通过，涵盖分页历史、冷恢复、审批、MCP 和 Bedrock/Vertex AI 模型目录及能力。156 项相关单元与集成测试通过。生产网页运行状态读回实际版本及已验证版本 0.177.4。
- 该验证覆盖 Covro 调用路径。上游预测访问策略以官方补丁为依据。在线推理、真实云账号、组织策略及各平台原生 CLI 需要对应环境。
