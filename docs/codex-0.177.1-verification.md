# Codex 0.177.1 升级验证

2026-12-11（Asia/Shanghai）。PR #474 在 [0.177.0 累计验证](codex-0.177.0-verification.md) 基础上切换到 **0.177.1**，同时更新推荐及单一 verified 版本。Covro 基线为 0.19.0，DB Schema 为 15。 [正式发布](https://github.com/openai/codex/releases/tag/rust-v0.177.1) · [补丁范围](https://github.com/openai/codex/compare/rust-v0.177.0...rust-v0.177.1)

## 协议和命令

- 使用本机官方 macOS arm64 安装从 0.177.0 和 0.177.1 各自生成稳定与实验绑定，逐文件比较。两版都生成 817 个稳定和 998 个实验 TypeScript 文件，两套产物均逐字节一致。`protocol-version.json` 记录 0.177.1 生成来源。
- 固定命令定义、解析与过滤、参数补全、命令分发四份源码的 Git blob 均一致。上游 67 项命令及显式别名、Web 17 个入口及原支持边界延续 0.177.0 档。 [定义](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/tui/src/slash_command.rs) · [解析与过滤](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/tui/src/bottom_pane/slash_commands.rs) · [参数补全](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/tui/src/bottom_pane/chat_composer/slash_argument.rs) · [分发](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/tui/src/chatwidget/slash_dispatch.rs) · [#69](https://github.com/yuzheng14/covro/issues/69)
- 补丁修复上游的内联音频 token 估算、流式安全缓冲状态恢复，以及 Linux musl x86-64 发布构建的指令集基线。 [音频估算](https://github.com/openai/codex/pull/66775) · [缓冲状态](https://github.com/openai/codex/pull/66951) · [Linux musl](https://github.com/openai/codex/pull/66998)

## 验证

- 0.177.1 配合临时 home 和本地 Responses/MCP stub，六份原生探针 **62 项通过**，覆盖分页历史、冷恢复、手动与自动审批、托管 Agent 消息和 provider 选择。0.177.0 → 0.177.1 → 0.177.0 实际切换得到 unverified → verified → unverified。
- 相关单元与集成 **156 项通过**，覆盖适配器、分页、异步问题、turn 时序与操作恢复。生产网页的运行状态显示实际版本和已验证版本均为 0.177.1。
- 原生验证范围为 macOS arm64 和本地 stub。补丁的 Linux musl 旧 CPU、音频和在线安全缓冲行为采用上游测试作为证据。线上账户推理、组织策略与 Cloud/Dot 留待相应环境。
