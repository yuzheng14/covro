# Media attachments

[简体中文](#简体中文)

Use the paperclip in the composer to choose pictures, audio or video. On desktop you can also drop files into the composer or paste images. The system picker controls which sources appear on your device. PNG, JPEG, WebP and GIF use the existing inline image input. Selecting media immediately uploads it to your Covro host. Only **Send** or **Additional instructions** submits it to Codex. The provider or an analysis tool may receive the complete file.

- Open a chip to preview a file. Duration and playback depend on browser codecs. Cancel an upload or remove a file with ×. A check marks host storage only.
- A failed upload blocks the entire message. **Retry** checks for a host receipt before retransmitting. If the model or tool cannot accept the message, change the selection or remove the file. Model changes during execution apply to the next turn. A failed analysis after submission is separate from transfer and delivery.
- If a task was interrupted before delivery could be confirmed, dismiss the notice or edit and resend the message. Check the conversation first. Resending may repeat work, so Covro asks for confirmation and checks the original message ID again.
- When a message shows **Send failed**, choose **Retry** to reuse the uploaded files, or edit the text and remove attachments before sending again. If the upload expired, remove it or send the file again from the composer. Removing a [browser copy](submission-recovery.md#if-a-message-fails-to-send) affects only this browser. Deleting a gateway failure removes its saved copy on all devices. It leaves your current draft alone.
- Drafts stay with their project or session in the open page. A normal reload loses unsent drafts. For an uncertain send, check the existing submission before trying again. After confirmation, open the attachment in the original conversation to replay it, including after reload. Slash commands do not accept attachments.

## Upload and send

1. Generate a fresh UUID for each attachment. Use `{threadId}` for an existing conversation. For the first message, use `{creationId, projectId}`, where `creationId` is the future `thread.create` operation ID and `projectId` is the project ID or `null`. Only its acknowledged creation receipt can bind the upload to a thread.
2. Send the raw file to `PUT /api/attachments/:id` with the normal authentication and Origin, `Content-Type: application/octet-stream` and `X-Covro-Attachment: encodeURIComponent(JSON.stringify({owner, name, size, contentType}))`. Size is in bytes. A 201 response contains `{id, name, size, kind, contentType, expiresAt}`. The expiry is in Unix milliseconds. Uploading only stores a file on the host. The client can cancel the HTTP request. If the receipt is lost, check with renew before uploading again.
3. Keep the file, text and IDs together in the owning draft or queue entry. In `POST /api/threads/:threadId/turns` or `.../steer`, include `attachmentIds` alongside the existing `text`, `images` and operation ID. Text may be empty. Steer still requires `expectedTurnId`. Project initialization excludes attachments. The service accepts up to four distinct audio/video IDs per message, **16 MiB of audio in total** and **128 MiB per video**.
4. Use `ItemView.attachments` for history. Each entry omits the expiry and host path. Authenticated `GET` and `HEAD /api/threads/:threadId/attachments/:id` support single byte ranges. A fork or another conversation in the same project gets no grant. The generic local preview routes exclude the private attachment directory even with full preview access.

## Retention and retry

- Unsubmitted uploads expire after 24 hours. Renew queued items before expiry with `POST /api/attachments/:id/renew` and JSON `{owner}`. After a **definite** creation failure, use `{owner, creationId: newId}` to rebind to an unused creation key in the same project. After successful creation use `{threadId}` as owner. Explicitly discard a draft file with `DELETE /api/attachments/:id` and JSON `{owner}`. Moving a queue entry back to a draft should retain the upload.
- On an upload error, preserve the original file for retry. An interrupted stream is cleaned up. Startup removes abandoned partial uploads and checks expiry, then checks run hourly. The instance reserves up to 2 GiB for pending uploads, 512 draft files and eight concurrent writers. Proxy limits may be lower.
- On a definite submission failure, keep the text and ready IDs. Correct the problem and retry with a new operation ID. If the result is unknown, reconcile the **same** ID and request. Never retry automatically with a different ID. Acknowledged and uncertain submissions retain their files across restarts and archive. No automatic history purge is configured. Monitor disk space. Include `dataDir/media-attachments-v1` separately in host storage planning. Covro database backups do not include these files, and replacing a file invalidates its identity check.

## Capability and verification boundaries

Codex CLI 0.177.4 reported audio for `gpt-6.3-astra` in the isolated local provider catalog. The adapter rechecks the effective provider and model at dispatch. WAV, MP3, M4A, Ogg (Opus/Vorbis) and audio WebM (Opus/Vorbis) use `localAudio`. Codex can send the complete audio to the provider as `input_audio` and may reuse it in later context. A raw FLAC file is rejected. Container checks cannot guarantee decoding.

MP4, WebM and MOV have no native video input. Video requires both image and audio modalities. At send time the adapter checks the thread's connected, authenticated `codex_apps` catalog, HTTPS origin, Video Understanding connector identity and tool parameters. If verified, it passes a local file reference to the model with instructions for that connector. A tool call can upload the file for processing. Covro does not call the tool during upload or discovery. If capabilities cannot be verified the whole submission fails. A successful turn receipt, playback or tool listing alone cannot establish analysis.

On macOS arm64, a real 0.177.4 app-server sent the complete audio to a loopback Responses receiver for an audio-only first message, an image plus audio follow-up and an audio steer. A separate early H.264 test miscounted tones despite a complete audio track.

In a managed Covro session at `76ae4d96`, `gpt-6.3-astra` identified the tone counts in a WAV sent alongside a WebM. With Video Understanding, it also identified the colors at seconds 1 and 5 and the tone count in each half of four six-second clips. These included WebM (VP9/Opus), MP4 (H.264/AAC) and MOV (H.264/AAC and HEVC/AAC). The prompts and filenames did not give away the answers. These checks used synthetic clips, desktop Chromium and a simulated mobile viewport. Physical phone pickers, camera recordings and HDR require separate testing.

## 简体中文

点击输入框的回形针选择图片、音频或视频。电脑上也可将文件拖入输入框或粘贴图片。可选来源由系统选择器决定。PNG、JPEG、WebP、GIF 沿用内联图片输入。选中音视频后会立即上传到 Covro 主机，点击**发送任务**或**追加要求**时才提交给 Codex。提供方或分析工具可能接收完整文件。

- 点击文件名预览。时长和播放能力取决于浏览器解码支持。点击 × 取消上传或移除文件。对勾仅表示主机已保存文件。
- 上传失败时整条消息暂停发送。点击**重试**会先核对主机回执，再决定是否重传。模型或工具能力不足时，可调整选择或移除文件。执行中调整模型在下一轮生效。提交后的分析失败与上传和送达分开处理。
- 如果任务已中断且消息送达情况不明，可以移除单条提示，也可以编辑或原样重发。请先查看会话记录，避免重复执行。再次发送需要你确认，Covro 会重新核对原消息 ID。
- 消息显示**发送失败**时，可以点**重试**复用上传的文件，也可以编辑文字、移除附件后再发送。如果文件已过期，请移除附件或在输入框重新上传。移除[本地记录](submission-recovery.md#消息发送失败)只影响当前浏览器。删除网关已保存的失败消息会同步到其他设备。两种操作都保留输入框草稿。
- 草稿在当前页面按项目或会话隔离。普通刷新会丢失未发送的草稿。发送结果未知时先核对原提交。确认发送后可在原会话点击附件回放，刷新后也可查看。斜杠命令不接受附件。

### 上传与发送

1. 每个附件使用独立 UUID。已有会话的 `owner` 为 `{threadId}`。首条消息使用 `{creationId, projectId}`，其中 `creationId` 需与随后 `thread.create` 的操作 ID 一致，未分配项目时 `projectId` 为 `null`。只有对应创建操作的成功回执可以绑定会话。
2. 使用现有认证和 Origin 发送 `PUT /api/attachments/:id`，正文为原始文件，标头为 `Content-Type: application/octet-stream` 和 `X-Covro-Attachment: encodeURIComponent(JSON.stringify({owner, name, size, contentType}))`。大小以字节计。201 返回 `{id, name, size, kind, contentType, expiresAt}`，过期时间为 Unix 毫秒。此时只保存到主机。客户端可取消上传。丢失上传回执时先尝试续期确认。
3. 在所属草稿或队列项中一起保留文件、文字与 ID。向 `POST /api/threads/:threadId/turns` 或 `.../steer` 提交 `attachmentIds`、原有 `text`、`images` 和操作 ID。文字可为空。追加要求仍需 `expectedTurnId`。项目初始化不可携带附件。每条消息最多四个不同音视频附件，**音频合计 16 MiB，视频每个 128 MiB**。
4. 历史使用 `ItemView.attachments`，其中没有过期时间和主机路径。登录后可用 `GET` 或 `HEAD /api/threads/:threadId/attachments/:id` 回放，支持单段 Range。派生会话和同项目其他会话都不会继承文件授权。即使启用完全访问，普通主机预览接口也排除附件私有目录。

### 保留和重试

- 未提交上传有效期 24 小时。队列项到期前通过 `POST /api/attachments/:id/renew` 和 JSON `{owner}` 续期。仅当创建明确失败时，才可使用 `{owner, creationId: newId}` 换成同项目未使用的创建操作 ID。创建成功后使用 `{threadId}` 作为 owner。明确丢弃草稿附件时使用 `DELETE /api/attachments/:id` 和 JSON `{owner}`。移回草稿应保留上传。
- 上传失败保留原文件以便重试。中断时清理部分文件，启动时清理遗留的未完成上传并检查过期，此后每小时检查。每实例限制待提交文件合计 2 GiB、512 个草稿文件和 8 个并发写入。代理上限可能更低。
- 发送明确失败时保留文字和可重试 ID，修正后使用新的操作 ID。结果未知时只用原操作 ID 和相同请求核对，禁止自动换 ID 重发。已确认或结果未知的文件在重启、归档后继续保留，历史文件不自动清除。需监控磁盘，单独规划 `dataDir/media-attachments-v1` 的存储。Covro 数据库备份不包含这些文件，替换文件会导致身份校验失效。

### 能力和验证范围

Codex CLI 0.177.4 在隔离提供方目录中为 `gpt-6.3-astra` 声明音频能力，派发时按实际提供方和模型复查。WAV、MP3、M4A、Ogg（Opus/Vorbis）、音频 WebM（Opus/Vorbis）通过 `localAudio` 提交。Codex 可将完整音频作为 `input_audio` 交给提供方，后续上下文可能再次使用。拒绝裸 FLAC 文件。容器检查不能保证解码成功。

MP4、WebM、MOV 没有原生视频输入。视频要求模型支持图像和音频。发送时按会话检查已连接且已认证的 `codex_apps` 目录、HTTPS 来源、Video Understanding 连接器身份和工具参数。通过后将本地引用和指定连接器的使用说明交给模型。工具调用可能上传文件处理。上传和能力探测阶段不会调用分析工具。能力无法核实时拒绝整条消息。回执成功、可播放或工具可见都不足以证明内容分析成功。

macOS arm64 下，真实 0.177.4 app-server 在首条纯音频、已有会话图片加音频及纯音频追加要求中，将完整音频传给本地回环 Responses 接收器。早期独立测试中，一次 H.264 样例的提示音计数有误，复核时音轨完整。

在 Covro `76ae4d96` 的受管会话中，`gpt-6.3-astra` 正确识别了和 WebM 同条发送的 WAV 提示音次数。借助 Video Understanding，模型也答对了四段 6 秒视频在第 1 秒、第 5 秒的画面主色，以及各自前后半段的提示音次数。样例覆盖 WebM（VP9/Opus）、MP4（H.264/AAC）、MOV（H.264/AAC 和 HEVC/AAC）。提示词和文件名均未透露答案。此次使用合成素材、桌面 Chromium 和模拟手机视口。真机文件选择器、相机实拍与 HDR 仍需单独验证。
