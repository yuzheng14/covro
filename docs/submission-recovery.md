# Recover an unconfirmed submission

[简体中文](#简体中文)

Covro checks submissions automatically after reconnecting, reopening a conversation, or returning to the page. If the result can be confirmed, normal controls recover without intervention. Checking never resends a message or answers an approval.

If an operation still blocks sending or an approval, use **View recovery options** beside that control. The panel identifies the operation, time, project and conversation. Other conversations appear separately; **Open conversation** takes you to their history. IDs, paths and raw errors are under **Technical details**.

- **Check again** queries the original submission and execution evidence.
- **Remove this page’s restriction** is offered only when the server explicitly cannot find a record and this browser has no valid receipt. Its confirmation removes only that browser record. It does not stop a task or resend anything; the original operation might have executed, so submitting it again could duplicate it.
- **Restore conversation controls** asks you to inspect that conversation’s history and confirm the previous task ended. The server checks the original execution and refuses to release a known active task. It cannot release a later task’s reservation.
- An active task must be viewed or stopped in its own conversation. An approval waiting for an answer is different from an answer currently being submitted: a missing answer receipt can be cleared locally without stopping the task. Approvals already answered or expired are never re-enabled.

When the name cannot be read, the saved name is used where available. Older approval records may have no conversation reference; Covro says so rather than attributing them to the selected conversation. Temporary query failures do not enable removal from the diagnostics panel. If evidence is still unavailable, checking remains conservative and the original submission is never replayed automatically.

### If a message fails to send

Once you press Send, the bubble holds the request and the composer is ready for another draft. After reconnecting you can send the next message without clearing the earlier one. Check the conversation first if the receipt is missing. The original may still arrive.

- **Retry** uses the original operation ID, content, settings and destination when the receipt is missing. A follow-up still targets its original turn. If the gateway already accepted it, it returns the recorded result. A definite failure can be retried as a new request.
- **Edit message** sends a new message. It cannot recall the original. The editor indicates when a new turn will start or a different active turn will receive the message. Cancel leaves your next draft alone.
- **Remove** clears the local copy in this browser, including its other tabs. It leaves all gateway records, tasks and history intact. Deleting a failure already saved by the gateway is a separate action shared across devices.

For the first message, session creation and sending have separate IDs. Return to the project's new session page to find an unfinished creation or open the session it created. If a creation receipt arrives later, send the staged message explicitly. Reloading and reconnecting only check existing receipts.

This browser can store up to 32 outstanding requests per instance and account. They include text, inline images, file and skill references, settings and upload receipts. Audio and video bytes stay on the gateway. Remove an expired attachment while editing or select it again in the composer. Confirmed copies are cleared and entries older than seven days are discarded when loading the records. If storage is blocked or full, keep this tab open and copy unsent text before reloading. Unsent composer drafts are separate and can be lost on reload.

## 简体中文

Covro 会在重新连接、打开会话和返回页面后自动核对提交。能够确认结果时，操作入口自动恢复，无需人工处理；核对不会重新发送消息或自动回答审批。

发送或审批仍被阻塞时，点击旁边的「查看处理方式」或「核对提交」。面板显示具体操作、时间、项目与会话；其他会话单独分组，可点击「打开会话」查看对应历史。ID、路径和原始错误放在「技术详情」中。

- 「重新检查」查询原提交及其执行证据。
- 「解除本页限制」仅在服务端明确找不到记录、且浏览器没有有效回执时提供。确认后只移除当前浏览器的该条记录，不会停止任务或重新发送。原操作可能已经执行，再次提交可能重复执行。
- 「恢复此会话的操作」要求先查看对应历史并确认旧任务已结束。服务端仍检查原执行身份，拒绝释放已知的活动任务，不会解除后来任务的占用。
- 活动任务应在所属会话查看或停止。等待审批和正在提交审批答案是不同状态：缺失的答案回执可在确认后清除本地限制，无需停止正在等待审批的任务；已回答或已失效的审批不会重新启用。

无法读取名称时，尽可能使用已保存的名称；旧审批记录可能没有保存会话归属，页面会明确说明，不会误指当前会话。临时查询失败不会开放诊断面板里的解除操作。缺少可靠证据时仍保留必要限制，始终不自动重发原操作。

### 消息发送失败

点击发送后，气泡保留本次请求，输入框可写下一条草稿。恢复连接后可直接发送下一条。未收到回执时，原消息仍可能送达，可以先查看会话再决定如何处理。

- **重试**在回执丢失时沿用原操作 ID、内容、设置和目标。追加消息仍指向原轮次。网关若已受理，会返回已记录的结果。明确失败后可发起新的请求。原轮次已结束时会提示开始新一轮。如果已有其他任务在执行，重试或编辑后追加到这个任务需要再次确认。确认期间任务切换会使这次确认失效。
- **编辑消息**会另发一条，无法撤回原消息。轮次改变时，编辑区会提示将开始新一轮或追加到当前任务。取消编辑不会影响输入框里的草稿。
- **移除**只清理此浏览器各标签页里的本地副本，保留网关记录、任务与历史。已由网关保存的失败消息有独立的删除操作，会同步到其他设备。

新会话的创建与首条消息发送各有自己的 ID。回到项目的新会话页，可以找到尚未完成的创建请求或打开已创建的会话。创建回执迟到时，需手动发送待发的首条消息。刷新和重连只核对回执。

同一浏览器为每个实例和账号最多保存 32 条待处理请求，包括文字、内嵌图片、文件与技能引用、设置和上传回执。音视频原文件留在网关。附件过期时，可在气泡中编辑移除，或在输入框重新选择。确认后会清理本地副本，加载时清理超过七天的记录。如果浏览器禁用存储或空间不足，请保持本页打开，刷新前复制未送达的内容。输入框中尚未提交的草稿单独保留，刷新可能丢失。
