# Codex 0.173.0 升级验证

适配 [#438](https://github.com/yuzheng14/covro/issues/438)，2026-12-03（Asia/Shanghai）。基线为 Covro main [01cecbbe](https://github.com/yuzheng14/covro/commit/01cecbbedbefa82471322278bb90632662a37277)（0.16.0，DB Schema 14），使用本机已有的官方 macOS arm64 0.173.0 完整发行包。推荐和单一 verified 版本切换为 0.173.0。 [官方 Release](https://github.com/openai/codex/releases/tag/rust-v0.173.0)

## 协议

在空目录分别运行项目生成器和原生稳定生成命令，结果逐字节一致。两版原生生成和 Git tag 对比分别使用 0.172.0 的 `3d86e43` 与 0.173.0 的 `fcff6f6`。GitHub compare 的文件清单达到 300 项上限，稳定快照的统计取自两个完整 tag tree。 [上游 compare](https://github.com/openai/codex/compare/rust-v0.172.0...rust-v0.173.0)

| 生成模式 | 文件数    | 新增 | 修改 | 删除 |
| -------- | --------- | ---- | ---- | ---- |
| 稳定     | 800 → 802 | 3    | 6    | 1    |
| 实验     | 970 → 972 | 3    | 9    | 1    |

- `fs/getMetadata` 新增可选 `sizeBytes`。stdio 分块写入的 `fs/readFile` 仍使用单条 NDJSON 响应和 `dataBase64`。Covro 的文件预览继续通过项目网关读取。 [metadata](https://github.com/openai/codex/pull/62653) · [stdio](https://github.com/openai/codex/pull/62599)
- 稳定配置增加 hook 的可空 `onFailure`，移除 `client_search_provider` 与 `WebSearchProvider`。启动专用 OAuth 连接新增 config server target 和浏览器授权通知，常规 stdio 启动沿用已有参数。 [Hooks](https://github.com/openai/codex/pull/62831) · [搜索路由](https://github.com/openai/codex/pull/62808) · [OAuth](https://github.com/openai/codex/pull/62859)
- 实验 `thread/guardianReview` 的 `assessment` 变为必需。`turn/start` / `turn/steer` 补充 `additionalContext` 的省略、替换和清空语义。Covro 使用现有手动审批和自动审核事件。 [实验审核](https://github.com/openai/codex/pull/62846) · [附加上下文](https://github.com/openai/codex/pull/62602)

## 验证

原生探针使用临时 `CODEX_HOME`、临时项目以及本地 Responses / MCP stub。

- `verify-live-settings.ts` 在待审批状态连续两次 `thread/resume`，原生重放两次仍只发布一个动作。Fast 和实时 reviewer 确认后，当前审批保留，显式拒绝后继续，下一轮更新模型、effort 和速度。集成 fixture 另覆盖分片传输、历史回执后延迟重放命令审批和结构化提问，以及已回复后再恢复。 [原生重放变更](https://github.com/openai/codex/pull/62609)
- `verify-codex-172-mcp.ts` 检查现代 stdio 在两个会话中复用同一进程、旧 server 要求首条请求为 `initialize` 时重新连接、可选 MCP 首次调用与 required/关闭延迟对照。自管 HTTP MCP、工具审批、子会话、重启和标题/recap 工具隔离通过 `verify-managed-mcp.ts`。 [连接共享](https://github.com/openai/codex/pull/62552)
- `verify-codex-166.ts` 验证 legacy / paginated 的结构化终止错误、冷历史和下一轮续聊，生产页面在桌面和 390px 下保留失败且无容量重试。`verify-codex-upgrade.ts`、`verify-codex-169.ts` 和 provider 探针覆盖恢复、Fork、压缩、Code Mode、命名权限及旧会话目录。浏览器诊断同时显示运行与已验证版本 0.173.0。
- 额外原生探针验证命令 hook 的 `PreToolUse` block / continue 对照及 `PostToolUse` block，检查文件副作用和 `hook/completed` 状态。读取分片文件时，`sizeBytes` 和还原的字节均与原文件一致。本地 WebSocket 在收到完整上传前拒绝请求，HTTP 回退返回 413，结构化大小限制错误写入 turn 历史，同一会话可继续下一轮。
- 本地单元及集成 **1806 项通过、1 项跳过**。相关 Chromium **84 项通过**，覆盖审批、提问、重连、容量回退、实时设置和 Slash Command。
- 生产构建、DB Schema 14 契约、498 文件 npm dry-run 和本地升级/回退 worker 检查通过。

账号方面使用本地 stub。真实 OpenAI 推理、受管组织 Guardian 策略发布、云端 OAuth 浏览器交接、跨 OS 远端会话与语音未在本机实测。

## Slash Command

上游的固定定义、解析/过滤、命令名弹窗和首参数候选文件保持一致。固定命令 66 项，Covro 有 16 个入口，矩阵为 **✅ 7 / 🟡 7 / ⬜ 20 / 🚫 32**。composer 与 dispatch 共用参数字节偏移换算。`/statusline` 更新布局选项，受管策略限制 `/daemon` 与 `/rc` 的升级动作或提示，`/agents` 刷新云端会话状态。 [#69](https://github.com/yuzheng14/covro/issues/69) · [固定定义](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/tui/src/slash_command.rs) · [参数换算](https://github.com/openai/codex/pull/62624) · [状态栏](https://github.com/openai/codex/pull/62637) · [后台更新](https://github.com/openai/codex/pull/62690) · [Agents](https://github.com/openai/codex/pull/62858)
