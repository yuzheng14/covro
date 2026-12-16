# Restarting the Covro service · 重启 Covro 服务

## Reload MCP and plugin configuration while tasks run

After correcting MCP settings or a plugin's `.mcp.json` on the host, select the session whose tools you want to check. Open **Settings → Service & data → Reload MCP and plugin configuration** and choose **Reload**. An authorized managed Agent can also call `reload_mcp_config`. Both actions reload all loaded sessions on this instance without waiting for idle, restarting the service, editing configuration files or replaying failed tool calls. Covro does not scan for changes or prompt you to reload.

The timestamped result lists MCP servers for the selected session only. An accepted request can leave connections unverified, including when no session is selected or loaded. Check the tools in the target session. **Connected** confirms an MCP connection only. Verify the Browser Use desktop connection and authorization separately.

- For **Authentication required**, sign in to the affected service. For **Startup failed**, check the host command, dependencies and credentials. A reload cannot supply missing process environment variables. Correct the launch environment and restart using the original service controls if necessary.
- After a partial reload, failure, timeout or lost reply, some sessions may already have changed. Check their tools before retrying. Reconnecting does not resubmit the request. If the Codex version does not support reload, consider the idle restart below.

## Use the web control

On macOS or Linux, open **Settings → Service & data → Restart Covro** and select **Restart when idle**. This works with the same release and independently of update availability. Review and save configuration changes first. The restart loads the saved Covro and Codex configuration from disk. Existing conversations keep their saved settings where Codex gives those settings precedence.

Before scheduling, Covro shows what would delay a restart. Running sessions, approvals, input requests, Git clones, shell commands, model capacity retries, unconfirmed operations, and service maintenance can delay the restart. Resolve approvals and input, and reconcile old operations where needed. You can close Settings or the browser while waiting. Reopen **Restart Covro** to see the same request or cancel it before shutdown starts. If a cancellation is unconfirmed, check the latest status. Retry cancellation only while the request is still waiting. When the restart finishes, check the refreshed comparison between saved and running settings. Covro checks for idle again before closing admission to new work. A request expires after 30 minutes of waiting.

Keep the workspace tab open while Covro reconnects. The workspace resumes its existing live subscription to the selected conversation and keeps the composer and unsent attachments in memory. Covro reads existing operation receipts and history on reconnect. Sending the draft still requires pressing Send. **Restart Covro** shows the same restart when opened in another tab. Each tab keeps its selected conversation and draft.

## Restart from a managed session

Ask the Agent to call `schedule_restart` in the session that should continue. The tool returns a booking receipt so the current turn can finish. The same wait, cancellation, and expiration controls stay available in **Restart Covro**.

After the new app-server is ready, Covro resumes the same session, reapplies the originating turn's settings and permission selection, and delivers the successful restart as a tool result linked to that turn. The browser can be closed throughout. Cancelled, expired, and failed restarts do not start a continuation.

The Agent can reuse the receipt's `request_key` from the same session to check the original restart and continuation. If a start receipt goes missing, Covro checks for the retained result in Codex history. A dispatch without matching evidence stays unknown and is never sent again.

## Support and recovery

- The web control supports POSIX process replacement for `covro run` and its Covro-managed background and login launches on macOS and Linux. It reuses the original launch arguments, process ID, working directory, environment, configuration file and data directory. The old managed app-server exits before Covro starts a new one. Other Covro instances and separately started Codex CLI or IDE processes keep running.
- Direct server entry points, development mode and Windows use their original service controls. Use those controls as well when changing the data directory, bind address, port, public origins or authentication settings. Those changes can move the instance away from the active browser or change who can connect.
- The service records each restart and verifies a new Codex app-server handshake before showing success. If the connection stays down for 90 seconds while **Restart Covro** is open, it reports that the service has not reconnected. Check `covro status --config FILE` and `covro logs --config FILE` on the host. The restart ID under **Technical details** matches the structured restart events. Startup errors are logged under `daemon.start_failed` or `codex.start_failed`. If the service is stopped and its startup configuration is corrected, start it using the original launch method.
- Pending approvals, tasks that need reconciliation, or maintenance that needs repair require their normal controls. The web restart does not offer an option to interrupt them.

## 网页操作

如果只改了 MCP 或插件配置，可以在其他会话运行时[手动重新加载](usage.zh-CN.md#重新加载-mcp-与插件配置)。

在 macOS 或 Linux 上打开 **设置 → 服务与数据 → 重启 Covro**，选择 **空闲后重启**。同一版本和没有可用更新时也可以使用。先保存服务配置中的编辑，重启会从磁盘读取已保存的 Covro 和 Codex 配置。已有会话仍遵循 Codex 对会话设置的优先级。

预约前和等待期间会显示执行中的会话、待处理的审批或输入、Git 克隆、Shell 命令、模型容量重试、待核对的操作或服务维护。可以关闭设置或浏览器，之后回到「重启 Covro」查看同一笔请求，或在开始关闭服务前取消。若取消结果尚未确认，先核对最新状态，仅在仍等待时重试取消。重启结束后，页面会重新核对已保存和当前运行的配置。Covro 在阻止新操作前再次确认空闲，等待超过 30 分钟时请求过期。

重启时保留工作区标签页，恢复后会自动重新订阅原会话并读取历史和操作回执。编辑器中的未发送文字和附件仍保留在标签页内，发送草稿需要再次由用户操作。其他标签页打开「重启 Covro」后会显示同一笔重启，各自保留会话和草稿。

## 从受管会话预约

让需要续跑的会话调用 `schedule_restart`。工具返回预约回执，当前轮次可以自然结束。等待期间，仍可在「重启 Covro」中查看、取消预约，预约也按原有时限过期。

新 app-server 就绪后，Covro 恢复同一会话，重新应用发起轮次的设置和权限选择，并以工具结果交付关联到发起轮次的重启结果。全程可以关闭浏览器。取消、过期或失败后，预约不会开启续跑。

在同一会话内复用回执的 `request_key` 可核对原预约和续跑状态。若续跑回执丢失，Covro 会从 Codex 历史中查找保留的工具结果。缺少匹配证据的派发保留待核对状态。

## 支持范围与排障

- 支持 macOS 和 Linux 上通过 `covro run` 以及 Covro 自带的后台和登录启动方式运行的实例。重启保留原进程 ID、启动参数、工作目录、环境、配置文件和数据目录，等待原受管 app-server 退出后再启动新实例。独立 CLI、IDE 和其他 Covro 实例继续运行。
- 直接运行网关、开发模式及 Windows 使用原有服务控制方式。更换数据目录、监听地址、端口、公开访问源或认证配置时，也使用原有控制方式，以便按新地址或认证方式重新连接。
- Covro 确认新的 Codex app-server 握手后报告成功。「重启 Covro」打开时，浏览器连续 90 秒连不上会显示尚未恢复。在宿主机上用同一个配置文件执行 `covro status --config FILE` 和 `covro logs --config FILE`，以技术详情中的重启 ID 匹配结构化日志。启动失败可查找 `daemon.start_failed` 或 `codex.start_failed`。若服务已停止，修正配置后用原启动方式恢复。
- 用原有控件处理审批、核对未确认的操作或修复维护任务。网页重启只在空闲时执行。
