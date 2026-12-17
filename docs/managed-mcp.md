# Covro tools for managed Codex sessions

Covro exposes MCP tools to the `codex app-server` process it starts. They cover
Covro business workflows that should not be performed by starting another Codex
process. Native Codex file, shell, search, and other tools remain the normal entry
points for their existing capabilities.

## Tools

| Tool             | Input                                                                                                 | Result                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `list_projects`  | Empty object                                                                                          | `projects`: registered `project_id`, `name`, canonical `path`, `available`, and an error when unavailable |
| `create_session` | Required `project_id` and non-blank `prompt`; optional boolean `notifications` and UUID `request_key` | Operation status, retry key, stage, and known thread/turn IDs and Covro URL                               |

Choose the scope explicitly. For a registered project, match the intended
directory in `list_projects` and pass its ID. For a fresh unassigned workspace,
pass JSON `null`. For example, in a managed Codex session:

```json
{ "project_id": null, "prompt": "Summarize the review notes." }
```

The receipt returns `project_id: null` and a link to the Unassigned group.
Use `list_sessions({ "project_id": null })` to find the session. Omitting
`project_id` in `list_sessions` still selects the caller's scope.

In `create_session`, `{ "prompt": "Summarize the review notes." }` fails validation
before any workspace is allocated. Empty, unknown, unavailable or mistyped IDs
also fail. Covro rechecks the registration and directory and never falls back to
another scope or accepts a custom `cwd`. The initial prompt is limited to 100,000
characters and submitted without trimming its contents.

The gateway creates the conversation through its existing managed app-server and
then submits the prompt through the normal turn workflow. Project ownership,
configuration, compatibility confirmation, execution markers, approvals, history
visibility, and browser updates use the same services as the UI. The tool returns
after submission is acknowledged; it does not wait for the new task to finish.

## Running instance

Call `get_instance_info` with `{}` in a managed session to identify a tested build
or verify an upgrade after reconnecting. The instance handling the call reports
its running package, even if the files on disk, the main branch or npm tags have
moved on. For example, a dev build can still be running after you subscribe to beta.

| Field                                              | Meaning                                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `covro.version`, `covro.commit`                    | Running Covro version and full 40-character source commit SHA.                                       |
| `covro.package_channel`                            | Channel recorded in the running package (`stable`, `beta` or `dev`).                                 |
| `covro.subscription_channel`                       | Current update subscription, independent of the package channel.                                     |
| `codex.ready`, `codex.version`                     | Whether Codex is ready and the CLI version of the current connection.                                |
| `codex.compatibility`, `codex.recommended_version` | Running package's verdict (`verified`, `unverified`, `unsupported` or `unknown`) and recommendation. |

Missing fields return `null`. A source checkout can lack a commit or package
channel. When Codex is offline, readiness is `false`, the CLI version is `null`
and compatibility is `unknown`. The instance's managed bearer credential is
required even when no turn is active. The tool reads only in-memory metadata
and accepts no address or session ID. It never contacts a registry or GitHub,
checks for updates, upgrades or restarts.

## 核对运行实例

在受管会话中用空对象 `{}` 调用 `get_instance_info`，可以核对已验收的构建，也可以在升级重连后确认新版本。结果来自处理调用的实例。即使磁盘上的安装包、主分支或 npm 标签已更新，仍会返回当前进程启动时的包信息。

- `covro.version` 和 `covro.commit` 是运行版本和完整的 40 位源码提交 SHA。
- `covro.package_channel` 是包内记录的渠道（`stable`、`beta` 或 `dev`），`covro.subscription_channel` 是当前更新订阅。例如，从开发版改订预览版后，运行包仍是 `dev`，订阅变为 `beta`。
- `codex.ready` 和 `codex.version` 表示当前连接的就绪状态和 CLI 版本。`codex.compatibility` 是运行包对该版本的判定（`verified` 已验证、`unverified` 未验证、`unsupported` 不支持、`unknown` 未知），`codex.recommended_version` 是推荐版本。

缺失字段返回 `null`，例如源码启动时可能缺少提交号或包渠道。Codex 离线时就绪状态为 `false`，版本为 `null`，兼容性为 `unknown`。查询无需正在执行的轮次，但需要本实例注入的受管凭据。工具只读取内存元数据，不接受地址或会话 ID，不访问 npm 或 GitHub，也不会触发检查更新、升级或重启。

## Reload MCP and plugin configuration

After correcting the host configuration, explicitly ask a running Covro Agent
to reload MCP and plugins. The Agent calls `reload_mcp_config` with `{}` under
the usual tool approval policy. You can decline the request. The tool accepts
no session selector, server name, file path, command, environment, configuration
override or retry key.

One request refreshes the current instance's loaded sessions, including busy
ones. Overlapping requests share the refresh. Each caller sees only its own
session's `servers` with displayable names and connection states. The gateway
omits its own generated server name. An existing tool call can finish with its
old settings. Check subsequent calls separately.

| `status`              | What to check                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reloaded`            | At least one active server is connected and all reported active servers are connected. Verify desktop access and application sign-in separately, especially for Browser Use. |
| `unverified`          | Codex accepted the reload. Evidence may be missing, incomplete or empty. Check for `starting`, `notStarted`, `disabled` or `unknown`.                                        |
| `partial`             | Codex accepted the reload, but at least one server needs authentication, failed or was cancelled. Check the affected server on the host.                                     |
| `failed` or `timeout` | Check the current state before deciding on another attempt. Some sessions may already have changed.                                                                          |
| `unsupported`         | Verify the CLI version with `get_instance_info`. Plugin cache invalidation requires a verified adapter.                                                                      |

For `authenticationRequired`, sign in on the host. If the running process lacks
a required environment variable, set it in the service environment and arrange
an [idle restart](service-restart.md). Reloading keeps Covro and its Codex
app-server running. Individual MCP servers can reconnect or restart. Covro
does not edit the files, monitor them for changes, retry the reload or replay
failed tool calls automatically.

## 手动重载 MCP 与插件配置

修正主机上的配置后，明确请正在运行的 Covro Agent 重载 MCP 和插件。Agent 用空对象 `{}` 调用 `reload_mcp_config`，按当前审批策略确认或拒绝。工具不接受会话、服务名、路径、命令、环境变量、配置覆盖或重试键。

重载影响当前实例的所有已加载会话，包括正在工作的会话。重叠请求共用一次刷新。每个调用方只收到自身会话可展示的服务名与连接状态，受管服务的随机标识会被省略。执行中的调用可能仍按旧配置结束。

- `reloaded` 表示核对到活动服务已连接。Browser Use 的桌面桥接和应用登录仍需单独检查。
- `unverified` 表示已受理，可能还在启动、尚未启动、已禁用或缺少可靠状态。空列表不能证明恢复。
- `partial` 表示已受理，但有服务需要认证、失败或已取消。遇到 `authenticationRequired` 请在主机上登录。
- `failed` 或 `timeout` 时，部分会话可能已更新，先核对现状。遇到 `unsupported` 可用 `get_instance_info` 核对 CLI 版本。

若运行进程缺少环境变量，请先补齐服务环境，再安排[空闲重启](service-restart.md)。重载时 Covro 和 Codex app-server 进程继续运行，个别 MCP 服务可能重新连接或启动。Covro 不改写或监听配置文件，不自动重试重载或重放工具调用。

## Experimental Teams

Teams starts off. Enable it in **Settings → Experimental features → Teams**,
then select existing sessions as leader and members. Only the user can change
the switch, manage membership or mark a result version read.

Managed sessions receive the four tool definitions even while Teams is off.
Codex can cache its tool catalog. After enabling Teams, ask the same session to
call `list_team_tasks` with `{}`. A session saved before the upgrade can resume
normally on the upgraded gateway. Neither case requires a new conversation.
If the definitions are missing, verify the running build with `get_instance_info`
and check the [manual reload instructions](#reload-mcp-and-plugin-configuration).
No tool refresh or model run is triggered by the switch.

### From assignment to delivery

1. **Find the work.** `list_team_tasks` returns the caller's teams, assignments,
   next steps, blockers and current result titles with IDs and versions. Leaders
   also see the roster and all tasks in their teams. Filter with `team_id` or
   `task_id`. Pass `result_id` to read the latest conclusion and available links.
   An Agent read leaves the user's unread count unchanged.
2. **Assign explicitly requested work.** The leader calls `create_team_task` with
   `team_id`, `title`, `assignee_thread_id` (a member ID or `null`) and optionally
   `next_step`. A new assignment starts as `assigned`. Use `send_session_message`
   separately when the member should receive instructions. Creating or
   reassigning a task never starts a turn or queues input.
3. **Take the task.** The assignee calls `update_team_task` with `team_id`,
   `task_id`, the current task `expected_version` and `status: "in_progress"`.
   Update just the changed fields. Only a leader can change `title` or
   `assignee_thread_id`. Report meaningful changes with `next_step`.
4. **Share a usable result.** The current assignee calls `publish_team_result`
   with the current task version. Publishing keeps the task running. For example,
   after accepting a task at version 1, use the version returned by that update.

```json
{
  "team_id": "release-team",
  "task_id": "announcement",
  "expected_task_version": 2,
  "request_key": "05211735-fc71-4e62-90fb-91b1b6b68609",
  "title": "Release announcement",
  "summary": "The announcement is ready to copy. The screenshots are still being reviewed."
}
```

Replace the example IDs and key. Optional `url` and `file_path` fields link to
an HTTP(S) page without embedded credentials or an accessible file in the
publishing workspace. Covro stores a reference to the file. It does not copy
the file into backups. Only the originating session can retrieve the path via
MCP, even when two unassigned sessions both have a null project ID. An
unavailable file can leave the summary visible with `file_unavailable: true`.

To revise the same card, include both `result_id` and the current **result**
`expected_version`, keep `expected_task_version` current and supply the complete
replacement content, including links to retain. Omit both result fields for
a new card. Use `done` or `cancelled` in a separate task update when appropriate.

For a blocker, set `status` to `blocked` and pass `waiting` with `kind` (`user`
or `other`), a `reason` and a `target` for `other`. Open the blocker on the board to go back
to the turn that reported it. A retry with the same key and arguments keeps
the original location. After confirming resolution,
set the new status and `waiting: null`. Reading a result never resolves a blocker
or approves a request. Ordinary progress stays out of the leader's chat.
Use `notify_user` for a deliberate alert and `send_session_message` for direct
coordination. Both retain their existing behavior.

### Approvals and recovery

Every Teams write requires a unique `request_key` chosen **before** the first
call. Use a UUID. A receipt returns the key, resource IDs, the resulting version
and `replayed`. If a reply is lost, repeat the same tool with identical arguments
and key from the same session, even under a new native call ID. A changed payload
can produce `TEAM_REQUEST_CONFLICT`. After `TEAM_VERSION_CONFLICT`, read current
versions before deciding whether to submit a new change.

Normal Codex approvals apply, including when checking a receipt. Each call
requires a matching native tool invocation and current access. Reassignment
or removal revokes the former assignee's access to that work and its receipts.
While disabled, Teams rejects reads, writes and receipt checks with
`TEAMS_DISABLED`. Existing records remain stored for re-enabling. Text already
returned to a conversation remains part of its history.

## Current-session loops

| Tool          | Input                                                                                                          | Result                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `list_loops`  | Empty object                                                                                                   | Loops in the current session, with versions, status and next run times |
| `create_loop` | `prompt`, optional `interval_minutes` and UUID `request_key`                                                   | Operation receipt and created loop                                     |
| `update_loop` | `loop_id`, `version`, and `action`; optional UUID `request_key`. Supply `interval_minutes` for `set_interval`. | Operation receipt and updated loop                                     |

Call `list_loops` for the current version before updating a loop. Use `pause`,
`resume`, `cancel`, or `set_interval`. Supply a whole number of minutes between
1 and 1440 for a fixed cadence. Omit the interval in `create_loop` to use
adaptive scheduling. The normal Codex policy governs tool approval.

An interval edit starts a new wait from the edit. For a fixed loop, it sets the
ongoing cadence. For an adaptive loop, it sets the next check once and subsequent
rounds can choose their own intervals again. A late decision from a turn that
was already running yields to the explicit schedule. Adjusting or cancelling a
loop leaves the current turn running. Edits use the same persisted state and
optimistic version as the Web controls. Refresh with `list_loops` after
`LOOP_CONFLICT` before attempting a new change.

Use the returned `request_key` with identical input to read the receipt from a
new tool call in the same session. Covro generates a key from the native call
when it is omitted. MCP mutations are stored as `loop.create.mcp` and
`loop.control.mcp`. Logs link the receipt to the calling turn.

## Session creation retry and failure behavior

Codex supplies `threadId` and `callId` in MCP request metadata. Covro derives a
stable operation key from those values when `request_key` is omitted. Other MCP
clients must supply a UUID `request_key` explicitly. This key is returned on both
successful and failed operation receipts.

To inspect or retry the same intended operation, call `create_session` with the
same key, project ID (including explicit `null`), prompt and `notifications`
input. The persisted receipt is returned without recreating the session or resending its prompt. Reusing a key with different
input returns `OPERATION_CONFLICT`. A fresh key means a new intended session.

`status: acknowledged` and `stage: submitted` mean that the initial prompt was
accepted, not that the task completed. If submission fails after creation, the
response retains the existing thread ID and URL with `stage: created`. A lost
receipt or restart during dispatch returns `unknown`/`RESULT_UNKNOWN`; do not use
a fresh key to automatically create another conversation. The original child
operation receipts preserve known thread and turn IDs across gateway restarts.

## Registration and access boundary

The transport is MCP Streamable HTTP on a separate `127.0.0.1` listener with an
OS-assigned port. It supports normal MCP initialization, tool discovery and
calls; it is not a route on the browser's HTTP server or a public tunnel endpoint.

The gateway injects a server entry through app-server `-c` arguments. Its name has
an instance-specific `covro_` suffix to avoid merging with an existing user MCP
entry. Neither global nor project Codex/MCP configuration is written. Independently started CLI, IDE and
app-server processes do not automatically obtain this entry, including when they
resume a conversation created in Covro.

The Teams, reload, loop, session discovery, archive, messaging and notification tools are advertised only when the
request carries the bearer credential injected into the managed app-server process
environment. Before each operation,
Covro matches the request's thread ID and call ID, tool name, and arguments to a
live `item/started` notification from that app-server's stdio connection. It
checks the active execution marker, Codex epoch, and workspace ownership before
accessing session data or applying changes. Copying a conversation ID into a request does not grant
access. A call without matching live context returns `MCP_SESSION_REQUIRED`.

The existing project and session-creation tools retain their loopback access
rules. Host and Origin validation and body limits apply to all tools. Local users
with full access to Covro's processes or files remain inside the host trust
boundary. Browser/API authentication and Cloudflare Access are unchanged.

The endpoint closes with the gateway. The process-only entry is reapplied when
the managed app-server restarts. Internal title and recap threads retain their
existing MCP/tool isolation. No user-global MCP registration, automatic approval,
arbitrary upstream RPC forwarding, or remote MCP hosting is provided.

## Upstream basis

The loop tools were verified with Codex 0.172.0. This version uses the native
call ID for the [started item](https://github.com/openai/codex/blob/3d86e43b075adeba2193ec5c22ac92f55afd82e6/codex-rs/core/src/mcp_tool_call.rs#L1157-L1189)
and includes it in [MCP request metadata](https://github.com/openai/codex/blob/3d86e43b075adeba2193ec5c22ac92f55afd82e6/codex-rs/core/src/mcp_tool_call.rs#L1468-L1479).
The server uses standard
[MCP transport negotiation](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
and Codex's [bearer token configuration](https://learn.chatgpt.com/docs/extend/mcp).

Reproduction commands and validation boundaries are in the [verification record](managed-mcp-verification.md).

## Direct Agent messages

Use the read-only `list_sessions` tool from a running managed session to find
another session before sending it a message. An empty object lists unarchived
peers in the caller’s project or, for an unassigned caller, in the unassigned
workspace list.

| Optional input | Behavior                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `project_id`   | Select a registered project from `list_projects`, or pass `null` for unassigned sessions.                                            |
| `query`        | Filter by a substring of the session title.                                                                                          |
| `archived`     | Pass `true` to list only archived sessions. Sending requires an unarchived target.                                                   |
| `cursor`       | Pass the previous `next_cursor` with the same filters until it becomes `null`. A page can be empty while more results are available. |

The result provides the selected `project_id`, a page of session IDs, titles,
statuses, archive flags and known update times, and `next_cursor`. Pick the
matching `thread_id` and use it as `target_thread_id`. Covro checks workspace
ownership again when sending or changing archive state so that the listing remains a discovery step.

Call `send_session_message` from a running managed Covro session with
`target_thread_id` and a non-blank `message` of up to 4,000 characters.
Use a session the current Covro instance can access through its normal workspace
ownership rules. For a reply, pass the `source_thread_id` supplied in the
received Agent message. An optional UUID `request_key` identifies one intended
send. Covro generates a key from the native call when omitted. The managed
app-server applies its normal tool approval policy.

Covro checks the source against the same live managed-call evidence as the loop
tools. It records the source session, target session, Agent type, and original body
as separate fields. The target's model receives a source header and a JSON
payload with separate source ID and message fields. The session histories show
incoming and outgoing messages using Covro's stored metadata and native item
identifiers, including after refresh, reconnect, and restart.

Each message starts collapsed in its original position. Incoming messages
appear on the left with ↙ and outgoing messages on the right with ↗. When a
session name is unavailable, the preview shows the last six characters of
its ID. Failed and unconfirmed deliveries stay visible in the preview.

Tap the row or focus it and press Enter or Space to see the delivery status,
check the full session ID when names match, and select or copy the original
text. Use the same row to collapse the message.

- **Delivered** means Codex accepted a new turn in an idle target or that the
  input was observed in the target's native history.
- **Queued** means Codex accepted the input for the verified active target turn
  via the same queue as Web's `turn/steer`. It becomes delivered when the input
  appears in history. A receipt does not report target processing or task completion.
- **Failed** means the attempt was rejected. Archived or inaccessible sessions,
  self-targets, and sessions held by an independent writer cannot receive a send.
  Covro uses normal writer acquisition for idle, accessible sessions.
- **Pending** can be returned by a concurrent duplicate while the first call is
  still in flight. **Unknown** means there is no conclusive delivery evidence.
  A queued input may become unknown if its turn ends or the runtime stops before
  Covro observes it. Reuse the same key and identical input to check the receipt.
  Covro checks native history without dispatching the message again.

A key belongs to its source session. Reusing a key with changed arguments
returns `OPERATION_CONFLICT`. Covro supports explicit point-to-point messages;
there is no automatic reply, broadcast, or shared channel.

## Session notifications

Open **More actions (…) → Session notifications** in an existing conversation on
desktop or mobile. **Agent alerts only** silences automatic browser notifications
for task outcomes, questions and approvals. The session still shows pending
requests, sidebar indicators and unread results. Normal Agent messages stay in
their destination conversation. An explicit [`notify_user`](#agent-notifications)
can still alert you under the existing browser settings and permissions.

**Normal notifications** restores future alerts without replaying past events.
The setting follows the session across tabs, refreshes, restarts and archive
restores. It does not change the browser's global notification setting.

Only MCP creation accepts a preset. This example silences a new session
from the first turn.

```json
{ "project_id": null, "prompt": "Review the release notes.", "notifications": false }
```

Omit `notifications` or set it to `true` for the normal behavior used by manual
creation. Covro saves the preset before submitting the first prompt. If the
write fails, the receipt identifies the created session and no prompt is sent.
Retrying an existing request returns its receipt and preserves any later manual
changes.

## Agent notifications

Call `notify_user` during an active managed turn to report a brief alert or progress update.
Supply a non-blank `title` (up to 120 characters), a non-blank `message` (up to 600
characters), and optionally a UUID `request_key`. Covro takes the source project and session
from the verified runtime call. The current turn keeps running after the receipt.

A receipt with `status: received` confirms that Covro accepted the notice.
`browser_display: unconfirmed` means Covro has no confirmation that a page or system notification
displayed it. Keep the returned key and use it with the same title and message to retry without
another alert. Different content with that key returns `OPERATION_CONFLICT`. Use a fresh key
for a separate alert within the same turn. Covro derives a key from the native call when omitted.

Connected Covro pages receive an in-page alert. With
browser notifications enabled and permission granted, Covro also submits a system notification.
Tabs in the same browser profile on the same origin coordinate via site storage.
Opening either alert rechecks access, loads earlier pages as needed and focuses the matching
notification in the conversation. Each card remains readable with tool activity collapsed or
system notifications disabled. Links contain only identifiers. If the record is missing,
Covro reports that it could not locate the notification and never guesses from the text.

Keep a Covro page connected to receive live alerts. Reading history never triggers another
alert. Covro links a new notice to the first accepted call in the original session and turn.
A retry with the same key does not create another link. The receipt records identifiers and
a digest. The title and message come from the original call in authorized history. Older
receipts without a call ID remain ordinary tool activity.

## Session archive

| Tool                | Input                                              | Effect                                                                                                                          |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `archive_session`   | `target_thread_id` and optional UUID `request_key` | Archive an idle session through the Web archive workflow. Active tasks, pending approvals and active loops block archiving.     |
| `unarchive_session` | `target_thread_id` and optional UUID `request_key` | Restore a session to the unarchived list. This leaves its history intact. Continuing the conversation requires a separate send. |

Both tools operate on one accessible peer. A session cannot target itself. For
example, use `list_sessions` with `archived: true` to find a previous session,
call `unarchive_session` with its ID, then call `send_session_message` separately
when the unarchive is acknowledged. The Web lists update as the archive state changes.
If a browser is viewing that archived history, it stays in the archive list and
can open the session from the unarchived list. Sending still requires an
unarchived target and normal writer acquisition.

The receipt includes `action`, `target_thread_id`, `status`, `operation_id`, and
`request_key`. `archived` is the confirmed result of the original operation and
is present only on an `acknowledged` receipt. An `accepted` or `dispatching`
receipt is still pending. If you lose the response, or the result is `unknown`,
use the same tool, target, and request key to check the saved receipt. Supplying
a key before the first call makes it available even if the response is lost.
Covro otherwise derives it from the native call. Replays read the saved receipt. Use `list_sessions` to check the current state and the Web operation
recovery flow for an unresolved native result. Reusing a key in the same source
session for a different archive action or target returns `OPERATION_CONFLICT`.

## Schedule a restart and continue

Use `schedule_restart` in the managed session that should continue when the Covro CLI service comes back. Pass the original `request_key` to check an existing booking. If a different restart is already pending, the tool reports that conflict and leaves the existing booking in place. See [Restarting the Covro service](service-restart.md) for waiting, cancellation, expiration, and continuation behavior.
