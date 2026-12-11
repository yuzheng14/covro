# Codex 0.177.0 升级验证

2026-12-11（Asia/Shanghai）。基线为 Covro 0.19.0 / Codex CLI 0.175.0。本轮累计核对 0.176.0 和 0.177.0，使用本机官方 macOS arm64 完整安装生成协议并验证，推荐和单一 verified 切换到 **0.177.0**。Covro 的 DB Schema 为 15。 [0.176.0 发布说明](https://github.com/openai/codex/releases/tag/rust-v0.176.0) · [0.177.0 发布说明](https://github.com/openai/codex/releases/tag/rust-v0.177.0)

## 协议和行为

| 生成模式        | 0.175.0 → 0.176.0 → 0.177.0 | 累计新增 | 累计修改 | 累计删除 |
| --------------- | --------------------------- | -------- | -------- | -------- |
| 稳定 TypeScript | 808 → 815 → 817             | 9        | 12       | 0        |
| 实验 TypeScript | 983 → 996 → 998             | 15       | 16       | 0        |

- `Turn` 增加可空 `clientTurnId`，模拟器和测试构造项同步补齐。网页继续使用原生 turn ID 与既有操作回执。分页列表使用 `ThreadTurnsListTurn`，普通字段仍与 `Turn` 兼容。测试覆盖实验附件元数据随 summary 返回时，网页仍通过 `thread/items/list` 读取正文，元数据及其游标留在 app-server 协议内。历史 MCP 参数可能为 null，长错误会被上游截断。 [分页元数据](https://github.com/openai/codex/pull/66420) · [MCP 历史边界](https://github.com/openai/codex/pull/66519)
- 默认 reviewer 从 0.176.0 恢复为人工审核。真实 0.177.0 工作区会话回读为 `user`，显式 `auto_review` 仍生效。回归了只读权限和网络限制的两次冷恢复、待审批重放及已运行会话的下一轮设置。 [审批默认值](https://github.com/openai/codex/pull/66480)
- 旧 MCP stdio 握手回退、MCP 托管循环和 Agent 消息、压缩失败后续聊、启动中断及恢复均用已有 stub 核对。上游在 0.177.0 修复了自动压缩期间 steer 的首个模型请求投递。Covro 的现有回归覆盖 steer、消息去重和压缩恢复，自动压缩与追加精确交错引用上游回归。 [MCP 回退](https://github.com/openai/codex/pull/65734) · [自动压缩 steer](https://github.com/openai/codex/pull/66531)
- Vertex AI 使用模型目录的工具模式。GPT-6.2 Sol 在探针中即使关闭旧增量声明开关，也保留所选模型的工具声明，普通 Bedrock 的 opt-out 仍有效。 [Vertex AI 目录](https://github.com/openai/codex/pull/66292)

## 验证

- 六份真实 CLI 探针共 **62 项通过**。首次托管 MCP 探针等待队列回执超时，随后原脚本复跑通过 18 项。使用临时 Codex home 和本地 Responses/MCP stub。
- 0.176.0 → 0.177.0 → 0.176.0 的真实运行版本依次判定为 unverified → verified → unverified。生产构建、版本文档同步、DB 契约、npm 打包、模拟 npm 传输下的更新 worker 激活与回滚通过。
- 相关 Chromium **37 项通过**。全量单元/集成初跑 1829 项通过、1 项原有跳过、1 项 Git 克隆注册轮询超时，该文件单独复跑 31 项通过。新增分页元数据覆盖所在文件单独复跑 5 项通过。
- 验证范围为本机 macOS arm64 和本地浏览器。线上账户推理、管理组织策略、Cloud/Dot 以及其他平台的原生 CLI 留待相应环境。

## Slash Command

0.176.0 增加实验 `/dot`，由 `tui_dots` 控制。0.177.0 沿用相同的固定定义、命令过滤和参数补全。从 0.175.0 的 66 项增至 **67 项**，显式别名未变。Web 沿用 17 个入口，含扩展 `/loop`。 [固定定义](https://github.com/openai/codex/blob/rust-v0.177.0/codex-rs/tui/src/slash_command.rs) · [命令过滤](https://github.com/openai/codex/blob/rust-v0.177.0/codex-rs/tui/src/bottom_pane/slash_commands.rs) · [支持矩阵 #69](https://github.com/yuzheng14/covro/issues/69)

- `/plugins` 在 Cloud 会话中可浏览、搜索并补全已安装的 ChatGPT 插件。Web `/plugins` 和 `/dot` 为 ⬜。 [Cloud 插件](https://github.com/openai/codex/pull/66558) · [命令行为](https://github.com/openai/codex/blob/rust-v0.177.0/codex-rs/tui/src/chatwidget/slash_dispatch.rs)
- `/pets` 及别名 `/pet` 受上游开关控制，Web 保持 🚫。 `/vim` 上游增加计数和操作键，Web 保持 🚫。 `/diff` 保持按会话授权目录读取，继续以 🟡 记录与上游全 worktree 范围的差异。 [终端 Vim](https://github.com/openai/codex/pull/66562) · [工作树范围](https://github.com/openai/codex/pull/65094)
