# Covro tools for managed Codex sessions

Covro exposes MCP tools to the `codex app-server` process it starts. They cover
Covro business workflows that should not be performed by starting another Codex
process. Native Codex file, shell, search, and other tools remain the normal entry
points for their existing capabilities.

## Tools

| Tool             | Input                                                                                             | Result                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `list_projects`  | Empty object                                                                                      | `projects`: registered `project_id`, `name`, canonical `path`, `available`, and an error when unavailable |
| `create_session` | `project_id`, `prompt` (except deferred members), optional `notifications` and UUID `request_key` | Operation status, retry key, stage, and known thread/turn IDs and Covro URL                               |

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

## Register an existing project directory

Ask an active managed Covro session to register a directory that already exists
on the Covro host. Call `create_project` with `path`, an optional `name`, and an
optional UUID `request_key`. An absolute path works independently of the session
directory. Relative paths use the same configured `workDir` as **Add project**.
Codex applies its usual approval policy for a write tool. The managed transport
and the original live call are required, including when checking a receipt.

```json
{ "path": "/srv/projects/website", "name": "Website" }
```

An acknowledged receipt includes `project_id`, the project's saved `name`, its
canonical `path`, `request_key`, and `operation_id`. The project appears in
`list_projects` and in open sidebars. Registration leaves the filesystem and
sessions unchanged. When the user separately requests a session, pass that
`project_id` to `create_session` with its own prompt and retry key.

A directory already registered under another spelling or symlink keeps its
project ID and name. Reuse the returned `request_key` with identical arguments
from the same session if the receipt is lost. A confirmed receipt remains valid
as a record of the original registration, even if the project was later removed.
Check `list_projects` for current availability before creating a session. A
missing or inaccessible directory, a managed session directory, or a destination
occupied by a project clone cannot be registered through this tool.

## Choosing a delegation channel

Teams can stay off. Use the channel the user asks for.

| Request                                | Action                                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| “Open two independent Covro sessions.” | Check `list_projects` and call `create_session` twice with distinct prompts and keys. Return both links, including any created session whose prompt failed.                          |
| “Ask the existing reviewer.”           | On a managed connection, confirm the ID with `list_sessions` if needed, then call `send_session_message` once. An Agent message retains its sender and grants no user authorization. |
| “Use native subagents.”                | Use the client's native tools when available. No Covro session receipt is implied.                                                                                                   |
| “Work in parallel.”                    | The channel is open. Confirm parallel execution only with evidence of overlapping turn runtimes.                                                                                     |
| No delegation requested                | Continue in the current session by default.                                                                                                                                          |

If access, tooling or the intended target is unclear, report the limitation and
offer choices before switching channels. Ordinary loopback connections expose
only the two tools above. The client receives instructions at MCP initialization
and descriptions during tool discovery. Reconnect and refresh the tool list if
an already loaded client still shows an older version. Guidance cannot enforce a
model's choice of channel.

Report only what the receipt establishes. See [creation stages](#session-creation-retry-and-failure-behavior)
and [direct messages](#direct-agent-messages). Queued or delivered messages give
no evidence of task completion. A session status snapshot can refer to a later
turn. Check the matching turn and result before reporting completion.

## Review a delegated session

Open **Pending requests** in the session that called `create_session`.
The inbox count matches **All projects**. It includes approvals across sessions
and verified questions and retry requests from this session’s delegates.
Each approval appears once. Choose **Current project** to narrow the list.
Only one delegated session’s details are shown at a time. Teams can stay off.

- A phase answer goes only to the original questions. An asynchronous reply
  continues the same active turn or starts a new turn in the delegated session.
  Recheck the question if another turn has since started.
- Pending native questions and approvals use the original request and choices.
  A forwarded Agent message, even one quoting your answer, grants no authority.
- For an eligible Guardian denial, **Authorize once** records permission for
  one retry. It keeps the denial in history, starts no task and leaves the
  original approval policy in force.

The gateway needs a verified managed creation receipt and current access to both
sessions. Older delegations and calls without verified origin data cannot be
linked by title. If the scope is unclear, pick the source session link or open
the original conversation from the sidebar. If a receipt is missing, refresh
the panel to check it. Covro never resends the decision automatically.

## 处理委派会话的请求

在发起 `create_session` 的主会话打开**待处理**，无需启用 Teams。入口数字与「全部项目」一致，包含跨会话审批以及当前会话委派的、可核验的待答问题和重试请求。选择「当前项目」可缩小范围。每项审批只显示一次。多个执行会话同时有请求时，选择来源查看详情，每次只打开一个执行会话。

- 阶段决定只回答原问题。异步回答会追加到原活动轮次，或在执行会话开始新一轮。期间如果轮次改变，请重新核对问题。
- 挂起的原生提问和审批沿用原请求和选项。Agent 转述不会授予权限，即使逐字引用了你的回答。
- 对可核验的 Guardian 拒绝记录，**单次授权**只允许重试原操作一次。拒绝记录保留，不会自动执行，原审批策略继续生效。

网关需要可核验的受管创建回执，以及两个会话的当前访问权限。早期委派和来源不明的请求无法按标题关联。若无法核实范围，点击来源会话链接或从侧栏打开原会话。若回执丢失，刷新面板核对状态，Covro 不会自动重发决定。

## Scoped instructions

Call `get_effective_instructions` with `{}` from the active managed turn. The result
identifies the caller, the combined revision and each layer's source, version,
enabled state and effective content. Instance rules also apply to unassigned
sessions. Each current team contributes its own rules and any assigned role.
Personal instructions belong to the thread ID, so renaming a session preserves
them and forking starts a separate assignment history. Team membership and
roles always come from the current roster. Neither grants approval.

Use the layer's `version` as `expected_version` and supply `enabled` and the full
`content` (up to 8,000 UTF-16 code units). Read again after a conflict. Disabling
retains the saved text privately. Clearing keeps the version checkpoint.

- `set_instance_instructions` returns a proposal. Review the difference with the
  user. Only a manual save in this instance's settings changes the database.
- `set_session_instructions` edits the calling session's personal layer only.
- `set_team_instructions` requires the current leader, `team_id` and a unique
  `request_key`. Reuse the same arguments to check the receipt. Empty content
  with `enabled` set to true restores direct collaboration by responsibility.
  Escalate unresolved disagreements to the leader. Automatic inbox reviews
  cannot change personal or team rules.

The managed Codex process receives [lifecycle hooks](https://developers.openai.com/codex/hooks/)
for startup, resume, fork, compaction and prompt submission. They can supply a
fixed read rule and a version hint. Codex hook trust and MCP availability still
apply. Covro leaves shared configuration, developer instructions and project
files unchanged. A skipped hook cannot guarantee an immediate refresh during
an automatic continuation.

Before dispatch, Covro checks the latest revision and can supply a separate
tool result with the current sources while a read is pending. If the revision
changes during delivery, refresh and retry. An offline managed MCP connection
can block work until it recovers. Only a matching completed tool read confirms
a revision. This does not establish that the model followed it. Delivered text
may remain in Codex history even after clearing, disabling or leaving a team.
Do not put secrets in these instructions.

## Looking up models

From an active managed session call `list_models({ "project_id": "project-id" })`
after checking `list_projects`. Use `list_models({ "project_id": null })` for an
unassigned session. Both forms are read-only and work with Teams disabled.
Omitted IDs, paths and extra options are rejected.

- `scope` is `project`, `unassigned_root` (existing root) or `global` (no root yet).
  Both unassigned results are `provisional`. No directory is created for discovery.
- `configured` reports the target configuration. A null model or effort is
  unspecified. A null tier means standard only when `service_tier_known` is true.
- Each visible entry in `models` contains the selectable `model` identifier,
  `display_name`, `reasoning_efforts` and optional speed choices in `service_tiers`
  (Covro supports `fast`, called `priority` upstream). `is_default`,
  `default_reasoning_effort` and `default_service_tier` come from the catalog.
  Null catalog fields are unreported. An empty list means no advertised choices.
- Choose an ID and options from the same entry or omit overrides to keep defaults.
  Discovery does not reserve a model. Recheck after provider or access changes.
  `MODEL_CATALOG_UNAVAILABLE` indicates a failed or inconsistent read.
  `MODEL_CATALOG_UNSUPPORTED` requires a verified Codex version.

## Choosing the first model

A running managed caller may add these options to `create_session`. Ordinary
loopback clients retain the original schema. No Teams membership is needed.

| Option             | Behavior                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `model`            | Use an exact selectable model ID in the target catalog.                                                                             |
| `reasoning_effort` | Use an effort supported by that model.                                                                                              |
| `service_tier`     | Use `"fast"` when offered. Explicit `null` restores standard speed. Omission keeps the inherited or target setting.                 |
| `inherit_settings` | Defaults to false. When true, take a snapshot of the active caller's model, effort and tier, including an applied live tier change. |

Explicit values win per field, followed by requested inheritance, then target
defaults. Inheritance excludes permissions, approvals, credentials, instructions,
tools, history and Teams identity. It never edits the caller or global defaults.
If caller settings are missing, select values directly. When providers differ,
choose an explicit model in the target and check the remaining options.

For example, check `list_projects`, then call `list_models({ "project_id": "app" })`.
If it lists the following two IDs and compatible options, make two separate
`create_session` calls with distinct keys.

```json
{
  "project_id": "app",
  "prompt": "Review the API changes.",
  "model": "advanced",
  "reasoning_effort": "high",
  "service_tier": "fast",
  "request_key": "22b30662-5909-412d-95fc-1a3946a44743"
}
```

```json
{
  "project_id": "app",
  "prompt": "Review the client changes.",
  "model": "base",
  "reasoning_effort": "medium",
  "service_tier": null,
  "request_key": "d83fae8b-f25a-4ccd-a80a-b2acc140c239"
}
```

To copy model settings but clear Fast, use
`{ "project_id": "app", "prompt": "Review tests.", "inherit_settings": true, "service_tier": null }`.
To leave every model setting to the target, use
`{ "project_id": null, "prompt": "Review the notes." }`.

Covro validates against the actual destination, including the newly allocated
directory for an unassigned session. An incompatible combination stops before
submission. Selected values apply to the session and its first turn.
`requested_settings` records the original options and `confirmed_settings`
reports only the session settings Codex returned at creation. A mismatch
leaves a created session with no first prompt. Check `stage` and `turn_id`
separately for submission. These fields cannot establish which backend served
a later inference step.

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

[简体中文](#teams-实验功能)

Enable **Settings → Experimental features → Teams**. Teams starts off.
Only the user controls the switch, automatic review and result read state.
A leader can manage members in the same project. Roles confer no permissions.
Managed sessions can cache the Teams tools even while disabled. Enabling Teams
starts no model run or tool refresh. In the same or a resumed session, call
`list_team_tasks` with `{}`. If a tool is missing, check `get_instance_info`
and [manual reload](#reload-mcp-and-plugin-configuration).

### Prepare a team in the current project

1. Ask the current project session to form and lead a team, for example,
   “Lead a team to prepare the next release.” The agent uses the name you give
   or chooses one from the task. No separate form or browser confirmation is
   needed. Open **Team progress** in the session menu to check the roster and
   assignments.

   In the managed connection, check the current `project_id` with
   `list_sessions` without arguments if needed. Call `create_team` with
   `project_id`, `name`, your `role`, `responsibility` and a fresh `request_key`.
   The session keeps its history and becomes the leader. The gateway checks
   turn provenance. Only act on an explicit user request. A scheduled run,
   a delegated first prompt or a turn started or steered by another agent
   cannot create a team. On a name conflict, check `list_teams` before
   proceeding. For an uncertain outcome, repeat the same key and arguments.

2. To add an existing session, call `add_team_member` with `team_id`,
   `thread_id`, `role`, `responsibility` and a fresh `request_key`. To prepare
   a new member silently, call managed `create_session` with the following
   shape, using real IDs and one UUID per member. Ordinary creation still
   submits its prompt immediately.

   ```json
   {
     "project_id": "release",
     "team_id": "release-team",
     "role": "Backend",
     "responsibility": "Confirm the pinnedAt contract with the frontend owner.",
     "defer_start": true,
     "request_key": "96c680b0-7395-4680-917a-05c0bc7ee6b1"
   }
   ```

3. `stage: created` confirms a thread, not a turn. After parallel additions,
   call `list_team_members` with `team_id`. Each ready member has a matching
   role, responsibility and effective instruction revision. `pending` allows
   initial delivery and does not imply the member has confirmed the read.
   Pass that member's current `readiness.revision` as `instruction_revision`
   to **both** `create_team_task` and `dispatch_team_task` for a deferred first
   handoff. Reload after a change. Other ready members can start independently.
   If a join fails after creation, use the returned thread ID to repair the
   membership. Inspect uncertain receipts with the original key and input.
4. Use `set_team_member_role` with the same fields as an addition plus
   `expected_version` from the roster. For `remove_team_member` omit the role
   and responsibility. Removal releases the member's open assignments in this
   team and leaves personal instructions and other team roles intact.

Use `query` to find a matching role or responsibility before creating a session. Ready resident matches come first. Honor an explicit assignment and check capacity before reusing a session. Parallel work may use ordinary `create_session` calls within the existing authorization. These sessions and forks do not inherit team membership or protection.

`list_team_members` returns `resident` for each membership. Leaders may pass `resident: true` to `add_team_member` or deferred `create_session`. To change it later, call `set_team_member_resident` with `team_id`, `thread_id`, `resident`, `expected_version` and `request_key`. Retry with the same arguments and key, then read the roster again. Skip residents during cleanup. Archive requires all teams to release protection first. Clearing the flag does not remove the member, change assignments or archive the session.

For leaders, `list_team_members` includes `startup` on deferred members before their first turn. `standby` means no open assignment, `assigned` awaits dispatch, and `queued`, `pending` or `failed` describe delivery only. Use the project sidebar to see these members without starting them. `list_sessions` still returns history. Instruction verification alone cannot establish a first turn.

### Coordinate with a peer

For example, search `list_team_members` with `query: "Backend"` and the team
ID. The assignee can use `send_session_message` with a peer's
`target_thread_id`, a question about `pinnedAt`, a UUID key and
`team: {"team_id":"release-team","task_id":"pins"}`. The peer replies with
the same scope and sets `team.reply_to` to the question's `operation_id`.
Recheck the original send to distinguish `answered` from delivery. A reply
can still disagree.

Once agreed, use `update_team_task` on the active assignment with
`agreement: {"question_id":"<question operation UUID>","conclusion":"pinnedAt is nullable ISO 8601"}`
in place of `next_step`. The task records the two participants and the
conclusion without requesting leader review. For prolonged silence, a task
conflict or unresolved disagreement submit one `submit_team_request` of kind
`collaboration`. Describe the issue in `text`. Include `escalation` with
`question_id`, `reason` (`no_response`, `conflict` or `disagreement`),
`impact` and `recommendation`. The leader claims it and answers within the
team's authority or forwards a decision brief to the user.

### From assignment to delivery

1. **Find the work.** `list_team_tasks` returns assignments, blockers, result
   titles, audiences and versions. Filter by `team_id` or `task_id`. Members see their
   own work and roles. Leaders also see the roster and all team tasks. Use
   `parent_task_id` to follow the hierarchy and `open_child_count` to check
   for unfinished subtasks. Pass `result_id` for the latest conclusion and
   available links. Reading through MCP leaves the user's unread count alone.
   The default page has up to 20 entries. Set `limit` to 1–50 and pass
   `next_cursor` back as `cursor` with the same filters until it is absent.
   An empty team uses one entry so its roster is still discoverable.
   On `TEAM_VERSION_CONFLICT`, discard the previous pages and start again
   without a cursor. Never infer completion from the first page alone.
2. **Plan.** For a release, start with the version, then create one task per
   requirement or issue and split it into subtasks. The leader registers work
   with `create_team_task`, passing `team_id`, `title`, `assignee_thread_id`
   (a member ID or `null`) and a fresh `request_key`. Optional `deliverable`
   describes the expected output. Members can split their own work using the
   parent's ID and their **own** assignee ID. Any prerequisites they set at
   creation must also belong to them. Registration and reassignment stay silent.
3. **Dispatch only on explicit instruction.** The leader can call
   `dispatch_team_task` separately with `team_id`, `task_id`, the
   current `expected_version`, `request_key` and any required `instruction_revision`. The server sends the assigned
   task to its current owner. This can start a turn or queue input. The task
   must be `assigned`, with prerequisites satisfied and no deferral. Check
   `dispatch.status` (`pending`, `queued`, `delivered`, `failed` or `unknown`)
   separately from `dispatch.accepted`. Never resend automatically. Reassignment
   invalidates the previous dispatch.
4. **Take and report.** The assignee calls `update_team_task` with the same
   team ID, task ID, expected task version, a fresh key and `status: "in_progress"`. Use the latest
   task version. Report changes in `next_step`. Among agents, only leaders may
   change titles, assignees, parents, deliverables or prerequisites. Finish or
   cancel open subtasks before closing the parent.

For example, a member can create a subtask with `create_team_task`. Replace the
sample IDs and use a unique key for each new write.

```json
{
  "team_id": "release-team",
  "parent_task_id": "guide",
  "assignee_thread_id": "editor-session",
  "request_key": "a88708f1-3db5-4939-962a-9ba8ad069ef7",
  "title": "Check the install example",
  "deliverable": "A tested command for the quick start",
  "dependencies": [{ "task_id": "package", "milestone": "published" }]
}
```

### Prerequisites and decisions

- Each dependency names an upstream task in the same team and a `merged` or
  `published` milestone. Cycles are rejected. On the **upstream** task, report
  verified `evidence` such as `[{"milestone":"published","url":"https://example.org/releases/1","note":"Package available"}]`.
  Use credential-free HTTP(S) links. Covro never infers a merge or publication
  from a URL, task completion or result card.
- Omit unchanged fields. `dependencies` and `evidence` each replace the full
  list, so retain valid entries when adding one. Clear a list with `[]`.
  Clear `parent_task_id`, `deliverable` or `deferred_until` with `null`.
  Check `unmet_dependencies` before taking or completing work. Withdrawing
  evidence can make downstream work need review. Changes never automatically
  start or interrupt another session.
- To defer work, set `deferred_until` to an ISO date or timestamp with a time
  zone. Clear it explicitly when ready to proceed, even after the date passes.
- Report `status: "blocked"` with `waiting`. For a user question, send e.g.
  `{"kind":"user","reason":"Which edition first?","options":["English","Bilingual"]}`.
  Choices are optional. For `kind: "other"` include `target` and `reason`.
  The board links to the reporting turn. For an otherwise resolved wait,
  update status and set `waiting: null`. Reading a result grants no approval
  and resolves no blocker.

### Follow up in the leader inbox

A member can submit several independent requests on the same assignment.
Call `submit_team_request` once per request with `team_id`, `task_id`,
`expected_task_version`, a new `request_key`, `kind` (`question` or
`collaboration`), `text` and optional `options`. Explain the context, impact
and recommendation. This leaves the task status and any existing blocker
intact. Use the [blocked question flow](#review-a-question) when progress
must stop. Keep progress in `next_step`. Use [direct peer questions](#coordinate-with-a-peer) before escalating.

The leader can ask for a manual review at any time while Teams is enabled.

1. Call `list_team_inbox` with `{}` or filter by `team_id` and `task_id`. The
   default includes `pending`, `claimed` and `needs_info`. Use `state` for one
   state or `item_id` for a specific item's history. Pages contain 10 items
   by default. Set `limit` to 1–25 and pass `next_after_item_id` back as
   `after_item_id` with the same filters. A new revision replaces the
   previous head. Inspect the latest material with `list_team_tasks` and
   `result_id` before sharing.
2. Claim one pending item with `handle_team_inbox`. Copy the IDs and versions
   from the team, task and item in the response. For example, the following
   claims version 1 of a request on task version 4.

   ```json
   {
     "team_id": "release-team",
     "task_id": "guide",
     "item_id": "edition",
     "expected_team_version": 2,
     "expected_task_version": 4,
     "expected_version": 1,
     "request_key": "claim-edition-1",
     "resolution": { "action": "claim" }
   }
   ```

3. Call the same tool with a fresh key, the returned item `version` as
   `expected_version` and the current team and task versions. Choose one
   `resolution` from the table.

| Action         | Other fields inside `resolution`                                                                                                                           | Effect                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `request_info` | `note`                                                                                                                                                     | The assignee sees the request in `list_team_tasks` under `information_requests`. |
| `answer`       | `answer`, optional `reason`                                                                                                                                | Records the leader's signed decision. The assignee must confirm pickup.          |
| `keep`         | Optional `note`                                                                                                                                            | Keeps material or a nonblocking request for internal reference.                  |
| `forward`      | For a question or coordination request, supply `options` and a `brief` containing `context`, `impact` and `recommendation`. Omit both fields for material. | Places one decision or the selected result in the user's brief.                  |

To supply details, call `submit_team_request` with the same `kind`, the
`item_id`, current item and task versions, new `text` and a new key. Omit
`options`. For material, revise the same result with `publish_team_result`.
Both return the item to `pending`. In a task, **Team handoffs** shows internal
material and requests. **For you** shows results shared with the user.
A matching receipt appears alongside its result version. Expand **Activity**
to trace processing without claiming work or marking a result read. Select
the title to read the result or browse earlier versions.

In the team briefing, current and earlier results render Markdown. Use a
named HTTP or HTTPS link to point directly to a review comment, including
its `#issuecomment-…` anchor. **Copy summary** copies the selected version’s
original Markdown. If the clipboard is unavailable, select the source in
the read-only field to copy it manually. Share local files as attachments
through `file_path` so the reader can check the source session. Inline images
show their alt text.

One task can have one current user decision or pending answer handoff at a
time. Finish that handoff before advancing another request into its place.
Check the assignee and delivery when a result is uncertain. Only an explicit
`dispatch_team_task` sends the assignment. Approvals and secrets stay in the
original user-controlled channels.

Optional automatic review batches fresh items while the leader is idle.
User input takes priority. During an automatic turn, `automatic_batch` is
true and the inbox is limited to that batch. After interruption, restart,
a change of leader or a version conflict, list outstanding items again.
Manual review works with automatic review off. Never resubmit an uncertain
operation under a new key.

In **Teams → Manage team → Automatic review**, choose **On**, **Pause** or **Off** and save. Pausing keeps your settings. Opt in separately to notices
when the last required merge or publication gains evidence. An assigned task
must still be actionable. Deferred, blocked, dispatched or accepted work
does not trigger a handoff. Ordinary progress, editing the plan and enabling
the setting do not wake the leader. During an automatic turn, check
`list_team_tasks` for `prerequisite_ready: true` on the current batch. Inspect
the latest evidence and assignment before any separately authorized dispatch.

Pause and the daily limit apply to **all automatic reviews for this team**.
Leave the limit empty for unlimited reviews or enter 1–999. Each reserved
batch counts once per participating team, including failed or unconfirmed
starts. The count resets at 00:00 UTC. Changing the limit, pausing or
restarting does not reset it. Resuming skips missed notices. Manual review
remains available. Expand **Recent activity** for the latest 20 events.
The time, task and submission status describe the review attempt, not task
completion. A single batch can appear on several tasks.

### Review a question

For a question about an assignment you have taken, use `update_team_task`
with `status: "blocked"` and `waiting.kind: "user"`. Explain the context,
impact and recommendation in `waiting.reason` and include the choices in
`waiting.options`. Keep permissions, approvals and secrets in their original
channels. An internal answer gives no user authorization.

A member's `kind: "user"` question defaults to `waiting.audience: "leader"`.
Existing calls can omit the audience. Members cannot request `user` directly.
Older unclassified questions also stay internal. A leader's own question
defaults to `user`. Only questions routed to `user` count as waiting on the user.

Both leader tools below require `team_id`, `task_id`, current task
`expected_version` and a new `request_key`.

- For an internal question, the leader can call `answer_team_internal_question`
  with `answer` and an optional `reason`. The leader can correct a pending
  leader answer. The user can also act on the board.
- For a choice the user needs to make, call `set_team_waiting_audience`
  with `audience: "user"` and a self-contained `brief`. Include `context`,
  `impact` and `recommendation` (each nonblank, up to 1,000 characters).
  The original question and options stay attached. Return an open question
  to internal review with `audience: "leader"` and omit `brief`. A leader
  cannot answer while the question is with the user or overwrite a user
  decision. Read the brief on `waiting` or `latest_decision` when present.

For a manual check, the leader forwards a question with `request_type: "acceptance"` and `acceptance` in `set_team_waiting_audience` (audience `user`) or in the `forward` resolution of `handle_team_inbox`. Omit decision options and the brief. For example, use `{"steps":"Type Chinese text in Android Edge, rotate and dismiss the keyboard.","expected":"The last line stays visible above the toolbar."}`. The user can report a pass or describe an issue. `latest_decision.outcome` records `passed` or `issue`. This never grants permissions or closes the task. For a choice use `request_type: "decision"` with options and a brief. Existing questions without a type still use the decision form.

To hand the answer back, verify the original member still owns the assignment.
When explicitly authorized to send it, call `dispatch_team_task` separately with
the new task version. Check `dispatch.status` and `dispatch.accepted` in
`list_team_tasks`. When `decision_pending` is set, the assignee checks
`latest_decision`, including
`answered_by` (`leader` or `user` when recorded), then confirms with
`status: "in_progress"`. For user feedback with `handler_thread_id`, include `decision_version` equal to the reviewed `latest_decision.version`, alongside the current task's `expected_version`. Corrections share `request_version` and get a new reply version. Only the assigned handler can confirm it. `accepted_version` records the confirming task version. Saving a decision alone does not dispatch work.

### What to publish

Keep internal progress, commit IDs, test notes and routine subtask handoffs
on the task via `update_team_task`. Keep routine updates out of chat.
Do not use `send_session_message` or `notify_user` to bypass leader review.

Use `publish_team_result` for a self-contained deliverable on your assigned task.
Choose the audience for **each version**.

- `leader` (default, including revisions) keeps material for team review on
  the task, outside the user's home feed and unread count.
- Members can only submit material for internal review. The leader reads the
  latest version with `list_team_tasks` and `result_id`, then decides whether to
  continue the work or share the result. Questions stay with the original task.
- Only a leader may publish their own assignment with `audience: "user"`.
  Reserve it for material the user should read, use or evaluate directly.

For example, a leader can share finished copy while layout work continues.

```json
{
  "team_id": "release-team",
  "task_id": "announcement",
  "expected_task_version": 2,
  "request_key": "05211735-fc71-4e62-90fb-91b1b6b68609",
  "audience": "user",
  "title": "Release announcement",
  "summary": "Open Teams to see which work is waiting for you. Choose a result to copy it or jump back to the conversation that produced it."
}
```

Optional `url` and `file_path` link to a credential-free HTTP(S) page or an
accessible workspace file. Backups retain the reference only. Only the
originating session can retrieve the path over MCP, even across unassigned
workspaces. An inaccessible file can leave the summary and `file_unavailable: true`.

To revise one card, include `result_id` and the current **result** `expected_version`
alongside the current `expected_task_version` and replace the full content,
including any links to keep. Omit both result fields for a new card. Publishing
leaves the task open. Set `done` or `cancelled` separately when appropriate.

A leader can share an existing result with the user or return it to team
review using `set_team_result_audience` with `team_id`, `result_id`, the current
**result** `expected_version`, `audience` and `request_key`. Changing the audience
creates a new version with the same content. This preserves the read watermark.
Only the current `user` version contributes to the user's unread count. Earlier
unclassified results remain available by task and can be routed explicitly.
Withdrawing an item cannot erase content already seen.

In a task, open a shared result, select the revision and choose **Set as final result**. The leader can use `update_team_task` with the current task version and `final_result: {"result_id":"guide","version":3}` or `null` to clear. Both the selected revision and the current card must be shared with the user. A later public revision or report leaves the selection intact. Withdrawing the card clears the selection. Read `final_result` on the task to find the exact version. Selection leaves read state, verification and task status unchanged.

### Approvals and recovery

In the leader's session, open **Team briefing** to see pending requests from
accessible members. Choose a request to review it in the approval center.
Return with **Team briefing** or Escape. Only the user can decide there.
A task label means its dispatch was delivered in that turn. If the briefing
has no unique matching receipt, it shows only the session and request.
Requests from nonmembers stay in the approval center. Retries have separate
entries. The briefing sends no request data to agents.

Choose a unique `request_key` (for example, a UUID) **before** each write.
Receipts contain the key, IDs, version and `replayed`. For a lost receipt or
uncertain dispatch, repeat the same tool from the same session with identical
arguments and key, even under a new native call ID. Changing the payload can
cause `TEAM_REQUEST_CONFLICT`. After `TEAM_VERSION_CONFLICT`, read current
versions before deciding on a new change.

Native approvals, active call matching and current access checks also apply to
replays. Reassignment or removal revokes former assignee access to the work
and receipts. Disabling Teams retains records and returns `TEAMS_DISABLED`
for reads, writes and receipt checks. Previously delivered text remains in
conversation history.

## Teams 实验功能

[English](#experimental-teams)

在**设置 → 实验性功能 → Teams** 开启，默认关闭。只有用户能管理开关和自动审阅设置，或标记成果已读。负责人可管理同项目成员。岗位只描述分工，不增加权限。

受管会话可能在关闭期间就缓存了 Teams 工具。开启功能不会启动模型或刷新工具。可在原会话或恢复后的会话用 `{}` 调用 `list_team_tasks`。工具缺失时先用 `get_instance_info` 核对运行版本，再参考[手动重载说明](#reload-mcp-and-plugin-configuration)。

### 从项目会话组队

1. 在项目会话中直接提出组队要求，例如「你来当负责人，组队准备下个版本的发布」。你可以指定队名，没指定时由 Agent 根据任务取名。无需另填表单或到浏览器里确认。原会话保留讨论并担任负责人，可在会话菜单的「组队进度」查看成员与分工。

   受管会话可用不带参数的 `list_sessions` 确认当前 `project_id`。调用 `create_team` 时传入 `project_id`、`name`、负责人的 `role`、`responsibility` 和新 `request_key`。网关核验轮次来源，Agent 只应在用户明确要求时建队。定时循环、委派建会话的首条提示以及由其他 Agent 发起或追加消息的轮次都不能建队。同项目重名时先用 `list_teams` 核对，回执不明时用原键和原参数重试。

2. 已有会话用 `add_team_member` 入队，传 `team_id`、`thread_id`、`role`、`responsibility` 和新 `request_key`。新成员用受管 `create_session`，传项目、团队、岗位、职责、`defer_start: true` 和独立 UUID，省略 `prompt`，见[示例](#prepare-a-team-in-the-current-project)。普通创建仍立即提交首条消息。
3. `stage: created` 表示会话已建。并行入队后重新用 `list_team_members` 读取名册，逐人核对 `readiness.state` 为 `ready`。首次交办延迟启动的成员时，`create_team_task` 和 `dispatch_team_task` 都要传 `instruction_revision`，值取最新的 `readiness.revision`。指令状态 `pending` 表示首轮可以加载，尚未核对。版本改变时重新读取，其他已就绪成员可独立开始。已建会话入队失败时用返回的 ID 修复成员关系。回执不明时用原参数和原键核对。
4. 改派用 `set_team_member_role`，入队字段之外增加名册当前版本 `expected_version`。退队用 `remove_team_member`，省略岗位和职责。离队时释放本队未完成任务，个人约定和其他团队职责保持不变。

交办前用 `query` 查岗位或职责，可用且就绪的常驻成员排在前面。优先遵循明确指派，核实负载后再复用。需要并行时可在授权范围内用普通 `create_session` 拆出临时会话。临时会话和分叉会话都不会继承团队身份或常驻保护。

`list_team_members` 按成员返回 `resident`。负责人可在 `add_team_member` 或延迟启动的 `create_session` 中指定 `resident: true`。变更时用 `set_team_member_resident`，传入 `team_id`、`thread_id`、`resident`、`expected_version` 和 `request_key`。重试使用原参数和原键，再回读名册。常规清理跳过常驻成员。归档前需逐队解除保护，取消常驻本身不会退队、改派或归档。

负责人通过 `list_team_members` 的 `startup` 核对延迟创建且尚未启动的成员。`standby` 为待命，`assigned` 为已分配待交办，`queued`、`pending`、`failed` 只描述交办状态。项目侧栏可直接查看，查看不会启动会话。`list_sessions` 仍只列会话历史。指令核对状态不能证明首轮已启动。

### 同事直接协作

经办人可以用 `list_team_members` 的 `query` 按分工查同事。例如前端向后端确认 `pinnedAt`，用 `send_session_message` 发送问题，传目标 ID、UUID 请求键和 `team: {"team_id":"release-team","task_id":"pins"}`。同事用原范围回复，`team.reply_to` 填原问题的 `operation_id`。同键核对原消息的 `answered`。送达和答复分开记录，收到答复后还要判断是否达成共识。

达成一致后，在执行中任务上用 `update_team_task` 的 `agreement` 代替 `next_step`，填写原问题操作 ID `question_id` 和结论 `conclusion`。任务进度记录双方和结论，无需唤醒负责人。持续无响应、任务冲突或分歧未决时，调用一次 `submit_team_request`，选择 `collaboration`，在 `text` 写明争议，`escalation` 提供 `question_id`、`reason`（`no_response`、`conflict` 或 `disagreement`）、`impact` 和 `recommendation`。负责人认领后在队内答复，超出授权时再向用户转交决策摘要。

### 拆分、交办与接手

1. **查任务。** `list_team_tasks` 返回自己的任务、岗位、阻塞、成果标题、交付对象和版本。负责人还可见名册及全队任务。用 `team_id` 或 `task_id` 筛选，通过 `parent_task_id` 看层级，用 `open_child_count` 核对未关闭的子项。传 `result_id` 获取最新结论和可用链接，用户未读状态保持不变。默认每页最多 20 项，`limit` 可设为 1–50。保留筛选条件，将 `next_cursor` 作为下一页的 `cursor`，直至响应不再包含该字段。空团队占一项，方便查询名册。遇到 `TEAM_VERSION_CONFLICT` 时丢弃旧页，去掉游标重新读取。不要仅凭第一页判断任务是否全部完成。
2. **登记工作。** 发版时按「版本 → 需求或 Issue → 子任务」拆分。负责人用 `create_team_task` 传入 `team_id`、`title`、`assignee_thread_id`（成员会话 ID 或 `null`）和新的 `request_key`，可用 `deliverable` 说明交付要求。成员可按[子任务示例](#from-assignment-to-delivery)填写本人任务的 `parent_task_id` 和本人 `assignee_thread_id`，创建时设置的前置也必须属于自己。登记和改派都不会发送消息。
3. **明确交办。** 仅在明确要求交办时，由负责人单独调用 `dispatch_team_task`。传 `team_id`、`task_id`、当前任务版本 `expected_version`、`request_key`，首次交办延迟启动成员还需传 `instruction_revision`。任务须为 `assigned`，已满足前置且未暂缓。系统向当前经办会话发送任务，可能开启新轮次或排队。`dispatch.status` 记录 `pending`、`queued`、`delivered`、`failed` 或 `unknown`，`dispatch.accepted` 单独记录本人接手。改派会使旧交办失效。不要自动重发。
4. **接手与上报。** 经办成员用 `update_team_task` 传入上述四个字段，使用最新任务版本、新请求键和 `status: "in_progress"`。用 `next_step` 记录进展。受管会话中只有负责人能修改标题、经办成员、父项、交付要求和前置。关闭父项前先完成或取消未关闭的子项。

### 前置条件和用户决定

- `dependencies` 中每项指定本团队内的 `task_id` 和 `milestone`（`merged` 或 `published`），父子和依赖关系不能成环。在**上游任务**用 `evidence` 补充已核实的里程碑、无凭证的 HTTP(S) 链接及可选 `note`，见[前置示例](#prerequisites-and-decisions)。Covro 不会根据链接、任务完成或发布成果推断合并与发布状态。
- 只传有变化的字段。`dependencies` 和 `evidence` 分别整组替换，追加时保留仍有效的条目，清空传 `[]`。清除 `parent_task_id`、`deliverable` 或 `deferred_until` 时传 `null`。接手或完成前核对 `unmet_dependencies`。撤回证据后下游可能需要复核，系统不会自动启动或中断会话。
- 用 `deferred_until` 记录暂缓日期，格式为 ISO 日期或含时区的时间戳。到期后仍需显式清除才能继续。
- 上报阻塞时传 `status: "blocked"` 和 `waiting`。等用户选择可传 `{"kind":"user","reason":"首发哪个版本？","options":["中文版","双语版"]}`，选项可省略。等其他人时传 `kind: "other"`、`target` 和 `reason`。看板能回到上报轮次。其他等待解除后更新状态并传 `waiting: null`。阅读成果不会批准请求或解除阻塞。

### 负责人收件箱

同一任务的每个独立问题或协作请求，分别用 `submit_team_request` 提交。传入 `team_id`、`task_id`、`expected_task_version`、新的 `request_key`、`kind`（`question` 或 `collaboration`）、`text` 和可选的 `options`。正文写明背景、影响和建议。提交后保留任务状态及已有阻塞。确实无法继续时，沿用[阻塞提问](#负责人审阅问题)。普通进度只更新 `next_step`，紧急情况可用 `send_session_message` 直接联系负责人。

1. **分批查收。** 负责人调用 `list_team_inbox`，可传 `{}` 或按 `team_id`、`task_id` 筛选。默认列出待查收（`pending`）、已认领（`claimed`）和等成员补充（`needs_info`）的事项。传 `state` 只查一种状态，传 `item_id` 回看单项处理记录。默认每页 10 项，`limit` 可设为 1–25。保留筛选条件，将 `next_after_item_id` 作为下一页的 `after_item_id`。同一材料只列最新版本，转交前用 `list_team_tasks` 加 `result_id` 读正文。
2. **认领。** 用 `handle_team_inbox` 传团队、任务、事项的 ID 和对应版本，`resolution` 为 `{"action":"claim"}`。见[完整示例](#follow-up-in-the-leader-inbox)。每次只认领一项。
3. **处理。** 再调用同一工具，使用新键、当前团队及任务版本，`expected_version` 填认领回执中的事项 `version`。按下表填写 `resolution`。

| `action`       | `resolution` 内的其他字段                                                                            | 处理结果                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `request_info` | `note`                                                                                               | 经办成员可在 `list_team_tasks` 的 `information_requests` 查看补充要求。 |
| `answer`       | `answer` 和可选的 `reason`                                                                           | 保存负责人署名答复，等待经办成员接手。                                  |
| `keep`         | 可选的 `note`                                                                                        | 把材料或未阻塞任务的请求留作内部参考。                                  |
| `forward`      | 问题和协作请求须有 `options` 及含 `context`、`impact`、`recommendation` 的 `brief`。材料省略这两项。 | 只有转交的决定或筛选后的成果进入用户简报。                              |

成员补充说明时，使用 `submit_team_request`，传原 `kind`、`item_id`、当前事项版本 `expected_version`、当前任务版本 `expected_task_version`、新 `text` 和新键，同时保留团队、任务 ID，省略 `options`。补充材料时用 `publish_team_result` 修订原成果。两者都把原事项恢复为待查收。

任务详情优先显示需要用户回答的问题、当前进展、阻塞原因和给用户的成果。任务完成后，首屏展示最终成果和已有的验收凭据。上次进展可在「任务信息」中查看。点击成果查看正文和历史版本，浏览摘要不会标为已读。

团队简报中的当前成果和历史版本都能显示 Markdown。可用带文字的 HTTP 或 HTTPS 链接直达审查评论，保留地址中的 `#issuecomment-…` 锚点。点**复制结论**可复制所选版本的 Markdown 原文。剪贴板不可用时，可以在只读框中选中原文手动复制。请用 `file_path` 分享本地附件，以便预览时核对来源会话。正文中的内嵌图片显示替代文字。

展开「协作记录」可查看团队内部的材料、请求、决策和各版本的查收状态。展开其中的「处理记录」可追溯处理经过，不会认领或标记用户已读。

同一任务同时只保留一个等用户决定的问题或一份待接手的答复。处理完当前交接，再推进下一项。送达结果不明时先核对经办人和送达记录，只有明确调用 `dispatch_team_task` 才会交办。目录、账号等授权仍由用户在原入口处理。

开启自动查收后，负责人空闲时合批查看新事项，用户输入优先。自动轮次的 `automatic_batch` 为 `true`，只列本批内容。中断、重启、更换负责人或发生版本冲突后，重新查收待处理项。关闭自动查收仍可手动跟进。结果不明时不要换新键重发。

在 **Teams → 管理团队 → 自动查收** 中选择“开启”“暂停”或“关闭”后保存。暂停会保留提醒设置和每日上限。前置条件提醒需单独开启。当最后一项合并或发布依据补齐，且任务已分配、未暂缓、未阻塞、未交办也未接手时，负责人空闲后会收到提醒。普通进度、编辑依赖或开启设置不会唤醒负责人。自动轮次可通过 `list_team_tasks` 中的 `prerequisite_ready: true` 找到本批任务。交办仍需另行获得授权，并核对最新依据和经办成员。

暂停和每日上限适用于**本团队的全部自动查收**。留空即不限次，也可填写 1–999。各团队每批预留一次额度，启动失败或回执不明也计一次。每天 UTC 00:00 重置，改上限、暂停或重启不会清零。恢复时不补发，随时可手动查收。展开“最近协调记录”可查看最近 20 条事件的时间、任务和启动状态。同批可能对应多项任务，已启动不代表任务完成。

### 负责人审阅问题

对已接手的任务有疑问时，用 `update_team_task` 上报 `status: "blocked"` 和 `waiting.kind: "user"`。在 `waiting.reason` 写明背景、影响和建议，用 `waiting.options` 列出选项。权限、审批和秘密信息一律沿原有渠道处理。负责人的内部答复不代表用户授权。

成员仍可用原有的 `kind: "user"` 提问，默认 `waiting.audience` 为 `leader`，不能直接指定 `user`。旧版未分类的问题也留在团队内。负责人自己提出的问题默认给用户。只有明确给用户的问题计入「等你处理」。

下列两个受管工具仅负责人可用，均须传入 `team_id`、`task_id`、当前任务版本 `expected_version` 和新 `request_key`。

- 能在团队内决定时，用 `answer_team_internal_question` 传 `answer` 和可选 `reason`。负责人能更正自己尚待接手的答复。用户也能在看板处理。
- 确实需要用户选择时，用 `set_team_waiting_audience` 传 `audience: "user"` 和可独立读懂的 `brief`，写明背景 `context`、影响 `impact` 和建议 `recommendation`。三项均不能为空，每项最多 1000 字符。原问题和选项会保留。收回未答复的问题时传 `audience: "leader"`，不得传 `brief`。问题交给用户期间负责人不能代答，也不能覆盖用户已作出的决定。可在 `waiting` 或 `latest_decision` 中查看已有摘要。

需要人工验收时，负责人用 `set_team_waiting_audience` 转给用户，或在 `handle_team_inbox` 的 `forward` 中指定 `request_type: "acceptance"`，填写 `acceptance`，省略方案选项和摘要。例如 `{"steps":"在 Android Edge 中文输入，旋转并收起键盘。","expected":"底栏上方仍可看到最后一行。"}`。用户可反馈通过或描述异常，在 `latest_decision.outcome` 中分别记为 `passed` 或 `issue`。验收不授予权限，不关闭任务。方案选择使用 `request_type: "decision"`、选项和摘要，旧版未指定类型的问题继续使用决策表单。

需把答复送回时，先确认任务仍由原成员经办。在明确要求交办的情况下，用新任务版本单独调用 `dispatch_team_task`，通过 `list_team_tasks` 分别核对 `dispatch.status` 和 `dispatch.accepted`。成员看到 `decision_pending` 后核对 `latest_decision`。记录了答复人时，`answered_by` 为 `leader` 或 `user`。经办成员再用 `status: "in_progress"` 确认接手。用户答复带有 `handler_thread_id` 时，还须传入 `decision_version`，填写本人已核对的 `latest_decision.version`。任务版本仍填 `expected_version`。修改反馈沿用 `request_version`，生成新答复版本。只有该经办人能接手，`accepted_version` 记录确认时的任务版本。单独保存决定不会交办任务。

### 哪些内容适合发布

普通进度用 `update_team_task` 更新 `next_step`，简要写清已完成的工作和接下来要做的事。任务执行中或完成时，变更后的非空文字会写入进度日志。重复提交、仅改标题、提问和验收不追加日志。总览优先列出当前问题和阻塞，任务顺利推进时可以展开进度日志，按时间倒序查看本任务和子任务的更新。日志不产生未读提醒，也不会唤醒其他会话。升级前被覆盖的进度无法还原。团队内部讨论仍使用协作入口。不要用 `send_session_message` 或 `notify_user` 绕过负责人审阅。

经办成员用 `publish_team_result` 交付可独立使用或评审的内容。每版单独选择 `audience`。

- `leader` 是新卡和修订的默认值。给负责人审阅的材料保留在任务内，不上用户首页，不计用户未读。
- 成员只能交给团队内部。负责人通过 `list_team_tasks` 传入 `result_id` 读最新内容，再决定继续推进或转给用户。任务阻塞时仍可通过 `waiting` 提问。
- 负责人交付自己经办的任务时可指定 `audience: "user"`，仅用于明确给用户阅读、使用或评估的成品和材料，例如[可直接使用的发布文案](#what-to-publish)。

传当前任务版本 `expected_task_version`。新卡省略 `result_id` 和 `expected_version`，修订同一卡时同时传入卡片 ID 和当前**成果版本**，完整替换正文和要保留的链接。发布不会关闭任务，需要时另行更新为 `done` 或 `cancelled`。

`url` 可指向无凭证的 HTTP(S) 页面，`file_path` 可指向当前工作区可访问的文件。备份只保留文件引用。即使两个会话都未关联项目，也只有发布会话能通过 MCP 获取路径。失去访问权限时仍可保留结论并显示 `file_unavailable: true`。

负责人可以用 `set_team_result_audience` 将已有成果转给用户或收回到团队内。传入 `team_id`、`result_id`、当前成果版本 `expected_version`、`audience` 和 `request_key`。变更交付对象会生成内容相同的新版本，保留已读水位。每个进行中的任务只用最近一次面向用户交付的成果计算提醒，已指定最终成果时以所选版本为准。用户读过后仍能在总览打开当前成果，更早的版本和材料留在任务详情。已完成和已取消的任务不需要逐条阅读就会收起，仍有进行中的子任务或待复核的依赖时例外。旧版未分类成果仍可随任务查看和手动分流。收回不会抹去用户已看到的内容。

在原任务打开已交付的成果，选择版本并点**设为最终成果**。负责人也可用 `update_team_task` 传入任务当前版本和 `final_result: {"result_id":"guide","version":3}`，传 `null` 可取消指定。所选版本和卡片当前版本都须明确交付给用户。后续公开修订或测试报告不会替换所选版本，收回该卡片会取消指定。在任务的 `final_result` 查看最终版本。指定版本不会改变已读、验收和任务状态。

### 审批和恢复

在负责人会话打开**团队简报**，选择有权查看的成员请求，在审批中心核对原请求。只有用户可以在这里决定。点击**团队简报**或按 Esc 返回。任务名仅表示交办已在同一轮送达，简报中没有唯一匹配的回执时只显示会话和请求。未入队会话的请求仍在审批中心，重试会生成独立入口。简报不会把请求信息发送给 Agent。

每次写入前生成唯一的 `request_key`，建议用 UUID。回执包含请求键、资源 ID、版本和 `replayed`。丢失回执或交办结果不明时，即使原生调用 ID 变化，也应在原会话用同一工具、相同参数和原键核对。更改参数可能触发 `TEAM_REQUEST_CONFLICT`。遇到 `TEAM_VERSION_CONFLICT` 先重读当前版本，再决定是否发起新变更。

重放同样受原生审批、活跃调用匹配和当前权限检查约束。改派或移除成员后，原经办成员失去相应任务和回执的访问权。关闭 Teams 会保留记录，读取、写入和核对回执都返回 `TEAMS_DISABLED`。已经送入会话的文字仍在历史中。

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
same key, project ID (including explicit `null`), prompt, `notifications` and
model options from the original calling session. Changes in the caller's
settings since the first request do not affect a replay. The persisted receipt is returned without recreating the session or resending its prompt. Reusing a key with different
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

The project registration, Teams, reload, loop, model discovery, session discovery, rename, archive, messaging and notification tools are advertised only when the
request carries the bearer credential injected into the managed app-server process
environment. Before each operation,
Covro matches the request's thread ID and call ID, tool name, and arguments to a
live `item/started` notification from that app-server's stdio connection. It
checks the active execution marker, Codex epoch, and workspace ownership before
accessing session data or applying changes. Copying a conversation ID into a request does not grant
access. A call without matching live context returns `MCP_SESSION_REQUIRED`.

`list_projects` and ordinary `create_session` retain their loopback access rules. Host and Origin validation and body limits apply to all tools. Local users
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

## Rename a session

Call `rename_session` from a running managed session. Omit `target_thread_id`
to rename the caller, for example `{ "name": "Release coordination" }`. To
rename a peer, use its exact ID from `list_sessions` or `create_session`.

```json
{
  "target_thread_id": "01953cba-4538-7da2-b3db-62b8450b9a90",
  "name": "Mobile keyboard checks",
  "request_key": "6b7a2c11-d20f-48ab-a72f-6455e66cb782"
}
```

An invalid ID fails. Titles never select a target. Names are trimmed and must
contain 1–100 Unicode characters, with no control characters or line breaks.
The target must be unarchived and managed by this gateway. The tool shares
the Web rename and archive locks, sends no message and leaves running turns
alone. Teams may be disabled.

The receipt gives `target_thread_id`, `operation_id`, `request_key` and
`status`. Only `acknowledged` includes the original confirmed `name`, after
Codex reads back the native write. The optional UUID defaults to a key
derived from the native call. Supply one up front to recover a lost reply.
For `accepted`, `dispatching` or `unknown`, check the receipt with the same
key and arguments. A different name or target with that key in the same
source session returns `OPERATION_CONFLICT`. Check the current title in
the Web UI or a peer's `list_sessions` before resolving an uncertain write.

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
