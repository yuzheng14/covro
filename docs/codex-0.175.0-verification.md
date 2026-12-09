# Codex 0.175.0 升级验证

适配 [#447](https://github.com/yuzheng14/covro/issues/447)，2026-12-09（Asia/Shanghai）。以 [#446](https://github.com/yuzheng14/covro/pull/446) 合并后的 0.174.0 为基线。使用本机已有的官方 macOS arm64 完整安装。推荐和单一 verified 切换到 **0.175.0**，DB Schema 为 **14**。 [官方 Release](https://github.com/openai/codex/releases/tag/rust-v0.175.0)

## 协议

0.174.0 和 0.175.0 的原生输出与各自标签内的预生成快照逐文件一致。0.175.0 稳定输出重复生成结果一致。 [上游版本比较](https://github.com/openai/codex/compare/rust-v0.174.0...rust-v0.175.0)

| 生成模式 | TypeScript 文件数 | 新增 | 修改 | 删除 |
| -------- | ----------------- | ---- | ---- | ---- |
| 稳定     | 806 → 808         | 2    | 7    | 0    |
| 实验     | 981 → 983         | 2    | 12   | 0    |

- 审批 reviewer 枚举沿用原值，上游将符合条件且未指定 reviewer 的 OpenAI 会话默认值解析为 `auto_review`。Covro 继续采用 app-server 回读的生效 reviewer。只读、人工选择和本地 stub 的自动选择均有回归，符合新默认条件的线上会话待相应环境验证。 [reviewer 默认值](https://github.com/openai/codex/pull/65236) · [目标会话设置](https://github.com/openai/codex/pull/65237)
- `account/rateLimits/read` 支持可选会话 ID 和精确的 USD 用量。`configRequirements/read` 新增诊断字段 `allowLocal`。实验 `thread/sample` 支持临时文本增量，常规会话投影继续处理既有的消息与 turn 事件。 [provider 额度](https://github.com/openai/codex/pull/65193) · [本地策略](https://github.com/openai/codex/pull/65353) · [sample 流式输出](https://github.com/openai/codex/pull/65167)
- 普通 CLI 弃用 `-c` 并限制旧键，`app-server` 路径保留覆盖支持。托管 MCP 继续使用运行时注入。Bedrock Runtime 的 GPT-6.2 Sol 使用模型的工具模式，普通 Bedrock 的旧增量工具开关仍有效。 [CLI 启动参数](https://github.com/openai/codex/pull/65357) · [Bedrock 能力](https://github.com/openai/codex/pull/65184)

## 验证

- 六份真实 CLI 探针共 **55 项通过**。本地 Responses/MCP stub 覆盖启动中断时提示词在实时和冷历史各保留一次、两次冷恢复、审批重放、实时 reviewer、模型和 Fast、托管及共享 stdio MCP、旧握手回退，以及保存会话的 provider 路由和生产网页。
- 原生 `thread/settings/update` 切换到子目录后，省略 `cwd` 的 turn 沿用新目录，显式传参可选择 Covro 已校验的目录。Covro 的会话工作区选择继续走服务端归属校验。 [上游工作区行为](https://github.com/openai/codex/pull/65084)
- 真实 CLI 切换 0.174.0 → 0.175.0 → 0.174.0，适配层依次判为 unverified → verified → unverified。生产构建、DB 契约、npm 打包和受管 worker 回退检查通过。相关 Chromium **45 项通过**。
- 全量单元/集成初跑通过 1807 项，原有 1 项跳过，1 项项目克隆注册轮询超时。单独复跑项目克隆测试文件后 **31 项通过**。上游线上推理、组织受管 Guardian 和跨系统组合仍需相应环境。

## Slash Command

固定定义与命令解析源码和 0.174.0 一致，仍为 66 项。Covro 注册 17 个入口，含扩展 `/loop`。 [命令定义](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/tui/src/slash_command.rs) · [解析](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/tui/src/bottom_pane/slash_commands.rs) · [支持矩阵 #69](https://github.com/yuzheng14/covro/issues/69)

- `/diff` 上游扩大到全 worktree，并显示暂存变更。Covro 支持三类 Git 变更，继续按会话目录及其他受管工作区的授权边界读取。 [工作区范围](https://github.com/openai/codex/pull/65094) · [暂存](https://github.com/openai/codex/pull/65211)
- `/status` 的自定义 provider 限额、`/model --speed` 的模型档位、`/new` 与 `/resume` 的 `--approve-for-me` 生命周期、插件版 `/hooks` 和 `/pets` 可用条件已在 #69 按上游与 Web 当前行为记录。 [限额](https://github.com/openai/codex/pull/65091) · [速度档位](https://github.com/openai/codex/pull/65092) · [权限预设](https://github.com/openai/codex/pull/65563) · [插件 Hook](https://github.com/openai/codex/pull/65316) · [宠物开关](https://github.com/openai/codex/pull/65371)
