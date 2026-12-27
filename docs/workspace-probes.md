# Workspace 协议验证

基线 `aac0ba0f`，Codex CLI 0.179.0，Node 24。使用已有二进制和锁定依赖。在仓库根目录逐条执行，每次独占 `[::1]:8935`。脚本仅在临时目录创建 HOME、CODEX_HOME、项目和合成历史，退出时清理。CLI 只接收路径和临时目录环境变量。测试使用只读沙箱、禁用网络的工具权限和本机 Responses 替身。没有连接在线模型或实际 Covro 实例。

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

## 单会话指令

```sh
node --import tsx scripts/workspace-probes/session-instructions.ts "$(command -v codex)"
```

核对 23 次普通轮次请求的 `input[].role`、`type`、标记顺序及原始用户输入。压缩使用 `thread/compact/start`，替身始终返回不含标记的固定摘要。A1、A2、B1 代表合成版本。停用和清空都向 `turn/start` 发送实验字段 `additionalContext: {}`。两者在产品侧是否保留用户文本是另一层存储语义，CLI 不区分。

| 输入与预期                                                    | 模型端实际收到                                                                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A 以 `kind=untrusted` 写入 A1，B 写入 B1，A 重发 A1 后改为 A2 | 两个独立线程互不串值。相同值未重复附加。更新后 A 历史含 A1、A2，均为 `function_call_output`。原开发者标记、全局与项目指令、最新用户输入保留。                            |
| 模拟第二客户端持有旧快照，重新加入并写 A1                     | CLI 接受旧值，顺序为 A1、A2、A1。没有原生版本冲突检查。此处模拟两个写入者的提交顺序，不涉及真实跨端存储。                                                                |
| 停用、下一轮省略、重新启用 A2、压缩                           | 停用后未追加新值，历史仍可见。重新启用后追加 A2，压缩后只剩 A2。                                                                                                         |
| 清空、分叉、冷恢复、再压缩                                    | 清空后本轮、分叉和恢复的请求仍含 A2。再次压缩后 A2 消失。B 仍只有 B1。真实摘要可能保留旧约定，不能依靠压缩擦除。                                                         |
| 其他客户端已有 `editor` 来源，只传 `session` 来源             | 该字段替换整张表。压缩后只剩会话标记，其他来源丢失。                                                                                                                     |
| 仅用合成标记测试高权限字段                                    | `developerInstructions` 替换原开发者指令。两次冷恢复分别尝试改值和传空串，仍看到覆盖值。`config.instructions` 与 `additionalContext.kind=application` 都进入开发者消息。 |

**暂缓自动注入。** 线程创建、恢复与分叉返回的审批和沙箱保持 `never`、`readOnly`、`networkAccess=false`。版本标记可送达，但工具输出没有用户指令的身份，清空不会撤回历史，也不能独立更新某个来源。未增加产品存储、提议工具或设置入口。后续需要由服务端按实例、认证身份和线程核对期望版本，用户确认后保存，分叉默认不复制设置，并另行验证有独立作用域的用户级送达渠道。

## 委派偏好与强制限制

```sh
node --import tsx scripts/workspace-probes/delegation.ts "$(command -v codex)"
```

两代各 13 个场景。隔离配置基准为 `[agents] enabled=true`，使用仓库的 `reload-mcp.mjs` 提供一个合成的 `inspect` 工具，`offline` 模式让它在初始化前退出。A、B 的 `additionalContext` 分别带 `prefer-native`、`prefer-mcp` 标记。逐轮核对实际请求、工具目录、合成 `spawn_agent` 调用与同一 `call_id` 的回执。不调用真实 Covro 工具，不模拟模型的自主选择。

- V1（gpt-5.6-luna）从 `functions.exec` 读取当轮 `ALL_TOOLS`。在 `multi_agent_v1__` 下可见 `close_agent`、`resume_agent`、`send_input`、`spawn_agent`、`wait_agent`。
- V2（gpt-6.1-sol）从 `input[type=additional_tools]` 读取 `collaboration` 的 `followup_task`、`interrupt_agent`、`list_agents`、`send_message`、`spawn_agent`、`wait_agent`。冷恢复请求仍可能含有旧声明，不能只搜索工具名判断权限。
- 输出的 `direct` 包括历史声明，`nested` 来自当轮延迟工具目录，`hasMcp` 是当轮 `mcp__fixture__inspect` 的可见性，`spawn` 记录调用受理或拒绝。受理只核验 V1 的 `agent_id` 或 V2 的 `task_name`，不代表子任务已完成。

| 条件                                                          | 两代实测                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 默认与两条相反偏好                                            | 两条请求只包含各自标记。工具和调用受理结果相同。实验字段 `multiAgentMode=proactive` 返回 `explicitRequestOnly`，也没有移除原生工具。 |
| MCP 离线                                                      | MCP 工具消失，原生工具仍可用。这里的原生调用由测试替身显式发出，不能据此推断自动改派。                                               |
| 新线程 `agents.enabled=false`，`features.multi_agent_v2=true` | 两个测试模型都能使用 V2。仅第一项关闭不足以限制。                                                                                    |
| 新线程两项均为 `false`                                        | 原生目录项消失，调用返回 `unsupported call`，MCP 工具仍可见。                                                                        |
| B 已加载，`thread/resume` 将两项均设为 `false`                | 重新加入成功，下一轮依然可调用。不能据恢复回执报告已禁用。                                                                           |
| 重建测试进程，再给 B 两项均传 `false`                         | 两代调用均被拒绝。显式重传的 MCP 工具仍可见。V2 历史中仍可看到旧声明。                                                               |
| 同模型分叉 B、再次冷恢复 B，均省略覆盖值                      | 这组样本仍拒绝原生调用。独立 A 冷恢复及分叉仍能调用。两边分叉历史都能看到源偏好标记，未重传的临时 MCP 配置没有保留。                 |

**集成边界。** 保持默认不干预。偏好最多表达“优先”，无法阻止自行执行、移除工具或保证模型遵守。加载中的线程不能可靠地即时禁用原生委派，分叉也不能假定恢复默认。此次未增加偏好注入、强制开关、自动改派或权限变更。该测试只覆盖指定 CLI、模型、配置和本地 MCP 目录，未验证线上推理、其他模型或全部工具路径。
