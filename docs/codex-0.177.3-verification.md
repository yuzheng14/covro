# Codex 0.177.3 升级验证

2026-12-12（Asia/Shanghai）。Covro 从 [0.177.1 基线](codex-0.177.1-verification.md) 切换到 0.177.3。推荐和唯一已验证 Codex CLI 为 0.177.3，DB Schema 为 15。 [正式发布](https://github.com/openai/codex/releases/tag/rust-v0.177.3) · [上游差异](https://github.com/openai/codex/compare/rust-v0.177.1...rust-v0.177.3)

## 模型目录和能力

- 随附 OpenAI 目录将 GPT-6.3 Astra 设为默认，并提供 Persistent 推理强度及 Fast。Bedrock Mantle、Bedrock Runtime 和 Vertex AI 也将 GPT-6.3 Astra 设为各自目录的默认模型。 [上游改动](https://github.com/openai/codex/pull/67276)
- Bedrock 两路及 Vertex AI 的模型目录移除 Persistent，Vertex AI 也移除 Fast。Covro 继续使用 app-server 返回的 provider 目录和能力显示选项，Bedrock 的 Ultrafast 保持独立。用户已保存的默认模型仍由 Codex 配置决定。

## 协议和 Slash Command

- 官方 macOS arm64 0.177.1 与 0.177.3 各生成 817 个稳定及 998 个实验 TypeScript 文件，两套产物逐字节一致。仓库重新生成稳定协议并记录 0.177.3 来源。
- 两个正式标签的命令定义、过滤、补全、分发四份 Git blob 一致。命令名、别名、参数与可用条件延续 0.177.1，上游 67 项，Covro 17 个入口。 [定义](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/tui/src/slash_command.rs) · [过滤](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/tui/src/bottom_pane/slash_commands.rs) · [补全](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/tui/src/bottom_pane/chat_composer/slash_argument.rs) · [分发](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/tui/src/chatwidget/slash_dispatch.rs) · [#69](https://github.com/yuzheng14/covro/issues/69)

## 验证

- 官方 macOS arm64 CLI 配合临时 home 和回环 Responses/MCP 替身。七组原生脚本共 99 项检查通过，覆盖 Bedrock Mantle/Runtime 和 Vertex AI 的实际发起模型、工具模式、已保存会话恢复、审批、分页和 MCP。
- 在 Covro 生产构建中对照 Vertex AI 会话。0.177.1 默认采用 GPT-6.2 Sol，Fast 可选。0.177.3 默认采用 GPT-6.3 Astra，推理菜单无 Persistent，Fast 按钮禁用，实际与已验证 CLI 版本均显示 0.177.3。156 项相关单元与集成测试通过。
- 随附 OpenAI 模型目录采用上游证据。线上推理、真实云账号或组织策略、多平台原生 CLI 需要各自环境验证。
