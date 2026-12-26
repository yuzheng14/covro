# Questions and answers / 提问与回答

Codex can ask questions while continuing its task. Choose an option or write a custom answer, then send the form explicitly. The initial selection is never submitted automatically. Questions, choices and recorded answers display Markdown, including emphasis, code, links and paragraphs. Opening a link does not select an option or send an answer.

Answers stay attached to their original question when you reload, resume or fork a conversation. Formatting changes only the display; the original question and chosen answer are sent to Codex. If a send fails, your input stays available. An uncertain receipt does not automatically send the answer again.

Codex 可以在继续执行任务时提问。选择选项或输入自由回答后，明确点击发送；默认选中不代表已经提交。问题、选项和已发送的回答支持 Markdown，包括强调、代码、链接和段落。打开链接不会选择选项或发送回答。

刷新、恢复或 Fork 会话后，已发送的答案仍与原问题关联。格式仅影响显示，提交给 Codex 的仍是原始问题和所选答案。发送失败会保留输入；回执不确定时不会自动重发。

## Recover a failed answer / 找回发送失败的回答

For **You can answer later** questions, choose **Answer again** on a failed answer. Covro checks the original conversation and question, then returns you to the form with your choices and text. A newer edit takes priority. Check the destination before submitting. If the task changed, the button identifies whether you will start a new turn or add the answer to the current task.

Use **Copy reply** to keep just your answers, including when the question was answered elsewhere, skipped or withdrawn. If the receipt is missing, use **Check submission** and check the conversation history. A missing record can still arrive later. An accepted answer can also take time to appear in history.

This tab keeps submitted async answers awaiting confirmation or recovery in session storage for the current instance and account. If storage is unavailable, copy the answers before reloading. Approval responses and the ordinary composer draft stay separate.

对于标有**可稍后回答**的问题，点击失败气泡里的**重新回答**。Covro 会核对原会话和原题，回到题目并保留选项和输入。若你已修改原题草稿，会优先保留新草稿。请核对目标后手动提交。任务变更时，按钮会标明将开始新一轮或追加到当前任务。

点击**复制回答**可取回纯答案，原题已在别处回答、已跳过或已撤销时也可使用。未收到回执时，请点击**核对提交**并查看会话记录。暂时查不到的回执可能迟到，已受理的回答也可能稍后才出现在会话中。

当前标签页会按实例和账号在会话存储中暂存待确认或待恢复的异步回答。浏览器无法保存时，请在刷新前复制回答。审批答复和普通输入框草稿单独处理。

## Find pending questions / 定位待回答问题

The conversation header shows **Awaiting answer** when a loaded turn has unanswered questions or Codex is waiting for an answer. To find questions in earlier turns without paging through the conversation, choose **More actions → Check pending questions**. Covro searches older turns when you open the list. Select a question to go to its original card. Skip **answer later** questions directly from the list. Each disappears immediately, so you can skip the next one while the earlier request is pending. If a skip fails, that question returns with a prompt to retry. Covro checks uncertain results using the original receipt. If you reload while skips are queued, you can still act on questions whose requests had not been sent. For a native question, use the card to answer or submit skipped questions.

已加载的轮次有未回答的问题，或 Codex 正在等待输入时，会话顶部会显示**等待回答**。要查找尚未加载的旧问题，选择**更多操作 → 查看待回答问题**。Covro 在打开列表时查询旧轮次。选择一项即可定位原卡片。标记为**可稍后回答**的问题可以在列表中连续跳过。点击后该项立即移除，前一项提交中也可继续操作。跳过失败的题目会恢复并提示重试；结果不确定时，Covro 会核对原操作的回执。排队期间刷新页面，尚未发出请求的题目仍可操作。原生问题仍在卡片中回答或提交跳过项。

## Skip a question / 跳过问题

For a native waiting-input request, skip individual questions and explicitly submit the form, or choose **Skip all and submit**. Codex receives empty answer lists for the skipped questions and continues handling the current task. This does not interrupt the task.

For a question marked **You can answer later**, **Skip** stops Covro reminders for that question without sending an answer or creating a turn. **Skip all** applies to every unanswered question in that card, including filled drafts: it does not submit any of them. To answer only some questions, skip the others first, then choose **Send answer**. Recorded answers and skipped questions stay in history after reload or restart. Other cards and running tasks keep their own state. This is a persistent Covro reminder setting, not a native cancellation request. Covro checks for answers from another client and blocks competing changes while an answer is submitting or its receipt is uncertain. Saved native requests that no longer have a live callback are shown as expired, never reopened as pending.

对于原生等待输入请求，可以逐题选择跳过后明确提交，也可以选择“全部跳过并提交”。Codex 收到对应题目的空答案数组后继续处理当前任务；这不会中断任务。

对于标记“可稍后回答”的问题，“跳过”只停止 Covro 对该题的提醒，不发送回答、不创建新轮次。“全部跳过”作用于这张卡片里所有尚未回答的问题，包括已填写的草稿，不会提交其中任何回答。如果只想回答部分问题，先逐题跳过不答的问题，再点击“发送回答”。已有的回答记录和跳过记录在刷新、重启后保留，其他卡片和执行中的任务各自独立。这是 Covro 持久化的提醒设置，不是向原生 Codex 发送取消请求。Covro 会核对其他客户端的回答；回答提交中或回执不确定时，暂不允许竞争操作。已没有有效回调的原生请求以失效历史展示，不会重新成为待答请求。

Version-specific source, native CLI checks and limitations: [question disposition research](questions-302-research.md).
