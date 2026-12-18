# Codex 0.179.0 升级验证

2026-12-18（Asia/Shanghai）。推荐和唯一已验证的 Codex CLI 从 0.178.0 更新至 0.179.0，原始验证基于 DB Schema 15。0.32.0 评审栈在手动未读迁移后使用 DB Schema 18，适配层保留该版本。验证使用官方 macOS arm64 发布包，并核对发布资产的 SHA-256。 [正式发布](https://github.com/openai/codex/releases/tag/rust-v0.179.0) · [上游差异](https://github.com/openai/codex/compare/rust-v0.178.0...rust-v0.179.0)

## 协议

- 重新生成 843 个稳定 TypeScript 文件，并比对 1,033 个实验版文件。稳定协议在 `ConfigRequirements` 中增加可空的 `workspaceAnnouncements`，Covro 暂无公告展示入口。实验协议在 `thread/start` 请求和响应中加入 `isolatedDynamicTools`，本次沿用上游默认值。历史分页和单条回读的接口类型未变化。
- 命令审批的协议说明明确了同一个 `itemId` 可以收到新的回调。Covro 按请求 ID 分别处理决策。回归通过本地模拟器发送两次同条目的审批，核对第二次独立待审、接受与拒绝分别回到各自的请求。 [上游审批改动](https://github.com/openai/codex/pull/67933)

## Slash Command

- 固定命令定义和菜单可用条件的源码与 0.178.0 一致。上游有 68 个固定命令，Covro 有 17 个入口。 [命令定义](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/tui/src/slash_command.rs) · [支持矩阵](https://github.com/yuzheng14/covro/issues/69)
- TUI `/mcp login` 按所选环境补全服务器名，`/model` 菜单标明当前模型，行内 `/plan` 提交被拒绝后恢复草稿。旁路会话 `/archive` 的确认、`/dot` 入口来源记录及 Cloud `/agents` 的固定功能也有调整。Covro 保留现有入口和支持状态。 [参数补全](https://github.com/openai/codex/pull/67641) · [模型标签](https://github.com/openai/codex/pull/67878) · [命令分发](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/tui/src/chatwidget/slash_dispatch.rs)

## 验证

- 七组原生探针共 104 项通过，覆盖冷启动恢复、跨 provider 历史、分页与单条回读、实时设置、权限审批、Bedrock/Vertex AI 和 MCP。原生 CLI 在临时 home 中连接本地 Responses/MCP 测试替身。在线推理、Cloud TUI 和其他平台的原生行为需要单独验证。
- 163 项单元与集成用例和 33 项 Chromium 端到端用例通过。构建、类型、Lint、四语言兼容性声明、数据库契约、打包与受管升级检查通过。
- 生产网页在运行状态面板显示实际版本和已验证版本均为 0.179.0。跨 provider 的旧版与分页历史可读，桌面和 390px 窄屏可验证模型选项与会话专属设置。
