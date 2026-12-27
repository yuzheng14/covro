# Workspace 协议验证

基线 `aac0ba0f`，Codex CLI 0.179.0，Node 24。使用已有二进制和锁定依赖。在仓库根目录逐条执行，每次独占 `127.0.0.1:8925`。脚本仅在临时目录创建 HOME、CODEX_HOME、项目和合成历史，退出时清理。CLI 只接收路径和临时目录环境变量。测试使用只读沙箱、禁用网络的工具权限和本机 Responses 替身。没有连接在线模型或实际 Covro 实例。

## 原生子代理

```sh
node --import tsx scripts/workspace-probes/native-agents.ts "$(command -v codex)"
pnpm exec vitest run tests/shared/native-agent-progress.test.ts --maxWorkers=1
```

脚本输出每个场景的 JSON 行。固定的函数调用由本机替身发出。比较父轮次的 `item/started`、`item/completed`，分页 `thread/items/list` 或旧版 `thread/read(includeTurns=true)`，以及重建测试进程后 `thread/resume` 再回读的结果。另把重放追加到实时样本验证去重。

| 场景                   | 实测及展示边界                                                                                                                                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 · gpt-5.6-luna      | `multi_agent_v1.spawn_agent` 完成时 `collabAgentToolCall.status=completed`，目标仍为 `pendingInit`。后续 `wait_agent` 的 `agentsStates[id]` 分别给出 `completed` 和 `PROBE_RESULT`，或 HTTP 400 后的 `errored` 与错误文本。分页及冷恢复一致。         |
| V2 · gpt-6.1-sol       | 两个 `collaboration.spawn_agent` 的合成请求同时挂起，运行中重新加入父线程，再中断第二个、完成第一个。`subAgentActivity.kind` 分别从 `started` 到 `interrupted`、`completed`。每个活动都有自己的条目 ID 和通知对。分页及冷恢复保留时间，没有结果正文。 |
| V2 子请求返回 HTTP 400 | 父请求收到失败消息，但这两种结构化条目只给出 `started` 和没有目标的 `wait` 完成。只能确认曾启动。禁止从等待结束推断成功，也不把模型内部消息解析成结果。                                                                                               |
| legacy                 | 此样本的 V1 回读缺少调用。V2 回读保留状态与标识，缺少时间。不补造旧历史。                                                                                                                                                                             |

### 映射契约

`src/shared/native-agent-progress.ts` 导出 `nativeAgentProgress(turn)`。传入一个父轮次的 `threadId`、`id` 和按原始顺序排列的 `items`（沿用 `mapItem` 的 `details`）。按条目 ID 去重，按 `(threadId, turnId, agentThreadId)` 返回观察记录。只在当前轮次消费，无跨轮缓存。路径和名字不能作为关联键。

- `itemIds` 指向原始调用或活动，供展示层折叠内部交互。无目标的调用保留在原活动中。不会把提示、模型参数或内部消息加入摘要。截断、缺少身份或来源不符时不产生该条观察。
- `status` 为明确的代理状态、`started` 或 `unknown`。`started` 仅表示曾启动。`interacted` 只追加引用。`closeAgent` 可能报告关闭前的状态。仅 `agentsStates[id].status` 为 `completed` 或 `errored` 时，非空 `message` 分别映射为 `result` 或 `error`。两者作为不可信文本处理，不执行其中的指令。
- 可选 `agentPath` 是原生路径。可选 `durationMs` 是同一代理 V2 启动活动的 `startedAtMs` 到结束活动的 `completedAtMs` 的非负差值。它只表示两次观察间隔。单条工具调用耗时、父轮次结束或本机时钟均不能替代。
- 此函数只提供数据，不修改活动分组。集成时应以完整父轮次计算，保留独立会话入口，内部交互默认折叠，缺失结果或时间就省略。原生 ID 不等于有权访问的 Covro 会话链接。
