# Codex 0.174.0 升级验证

适配 [#445](https://github.com/yuzheng14/covro/issues/445)，2026-12-08（Asia/Shanghai）。基线为合并 [#442](https://github.com/yuzheng14/covro/pull/442) 的 [`9c05347`](https://github.com/yuzheng14/covro/commit/9c0534740fa2cefb4e2520afc29437ce86f22017)。用已有的官方 macOS arm64 CLI 切换到推荐和单一 verified **0.174.0**，DB Schema 为 14。 [官方 Release](https://github.com/openai/codex/releases/tag/rust-v0.174.0)

## 协议

项目生成器与独立的原生稳定生成结果逐字节一致。以下差异来自 0.173.0 和 0.174.0 的原生生成。 [上游 compare](https://github.com/openai/codex/compare/rust-v0.173.0...rust-v0.174.0)

| 生成模式 | 文件数    | 新增 | 修改 | 删除 |
| -------- | --------- | ---- | ---- | ---- |
| 稳定     | 802 → 806 | 4    | 9    | 0    |
| 实验     | 972 → 981 | 9    | 13   | 0    |

- `ImageGenerationItem.imageMetadata` 和 `AgentMessageModeration.promptWellbeingResults` 不进入网页投影。生成的图片引用、旧内联结果及受支持的回答审核展示继续回归。 [逐图元数据](https://github.com/openai/codex/pull/62871) · [moderation](https://github.com/openai/codex/pull/63886)
- MCP 状态列表增加可空 `connectorId`，启动通知增加可选可空 `durationMs`，MCP hook 增加 `additionalContextLimit`。动态工具可以协商结构化结果，Covro 托管工具使用独立的 MCP 通道。 [筛选](https://github.com/openai/codex/pull/64527) · [启动时长](https://github.com/openai/codex/pull/63613) · [hook 上下文](https://github.com/openai/codex/pull/63843) · [动态工具结果](https://github.com/openai/codex/pull/63766)
- 实验快照新增 `account/voiceSettings/read` 和 `account/voiceSettings/write`，移除 `thread/realtime/start` 的 `voice`，并在 `thread/guardianReview` 添加必需的 `toolCall` 和可选的 `rootEvidence`。Covro 继续使用现有人工审批与自动审核事件。 [语音](https://github.com/openai/codex/pull/63810) · [审核调用](https://github.com/openai/codex/pull/63654) · [审核证据](https://github.com/openai/codex/pull/63770)

## 验证

使用临时 `CODEX_HOME`、临时项目和本地 Responses/MCP stub，七份原生探针共 **87 项通过**。

- `verify-codex-upgrade.ts` 在模型请求前通过同步 hook 暂停 turn，验证中断后已接收的提示在实时和冷历史中各出现一次，同一会话可以继续。Legacy 和 paginated 会话各连续冷恢复两次，验证可写默认值无法覆盖其保存的只读、禁用网络和人工 reviewer 设置。另覆盖写入占用、fork、压缩、续聊及自定义 profile。 [启动中断](https://github.com/openai/codex/pull/63523) · [只读恢复](https://github.com/openai/codex/pull/64829)
- `verify-codex-172-mcp.ts` 核对普通 stdio server 在省略和显式传入 null 筛选时仍返回工具，指定无匹配 connector 时仍保留 server，并验证启动时长、延迟启动、旧握手回退和连接共享。`verify-managed-mcp.ts` 覆盖托管 HTTP MCP、身份边界、原生审批、重启和标题/recap 隔离。
- `verify-live-settings.ts` 覆盖重复恢复的审批重放、Fast、人工和自动 reviewer 及下一轮使用已选的模型和 effort。provider 探针覆盖保存会话的目录、归档、provider 路由和终止失败后续聊。生产页面在桌面显示运行版本和已验证版本均为 0.174.0，在 390px 仍可使用保存会话的模型设置。
- 用真实 CLI 依次启动 0.173.0、0.174.0、0.173.0，网关判定依次为 unverified、verified、unverified。隔离的生产产物、DB 契约、498 文件 npm dry-run 和更新 worker 的升级/回退检查通过。
- 单元及集成 **1807 项通过、1 项原有跳过**。相关 Chromium **48 项通过**，覆盖兼容确认、权限、实时设置、审批和提问、会话重连、Slash Command、diff 和 recap。

线上账号推理、云端会话与 OAuth、受管组织 Guardian 和跨系统组合留待相应环境验证。

## Slash Command

固定定义仍为 **66 项**，名称和显式别名一致。Covro 注册 **17 个入口**，含扩展 `/loop`。#69 的上游支持矩阵为 **✅ 7 / 🟡 7 / ⬜ 20 / 🚫 32**。核对了 TUI 的命令名精确/前缀匹配、命名参数补全、断连命令名单、侧聊归档以及 `/diff`、`/status` 和 `/config` 的新行为。 [#69](https://github.com/yuzheng14/covro/issues/69) · [固定定义](https://github.com/openai/codex/blob/rust-v0.174.0/codex-rs/tui/src/slash_command.rs) · [匹配](https://github.com/openai/codex/blob/rust-v0.174.0/codex-rs/tui/src/bottom_pane/slash_commands.rs) · [补全](https://github.com/openai/codex/pull/63036) · [断连](https://github.com/openai/codex/pull/63258) · [归档](https://github.com/openai/codex/pull/64767)
