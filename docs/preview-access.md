# File preview access

[简体中文](usage.zh-CN.md#文件预览权限)

Open **Settings → Service & data → File preview access** on any device. Save to apply the change immediately to all sessions and browsers connected to this Covro instance. Paths refer to the computer running the service. The instance database stores this setting separately from service configuration imports and exports. Restoring a database backup also restores its preview permissions.

- **Standard** is the default on installation and upgrade. A session can preview its own workspace, [Skill documents](#skill-documents) and [Codex-generated images](generated-image-preview.md). Project sessions can also preview files in the server's temporary folders. An unassigned session does not inherit those folders.
- **Custom folders** adds up to 64 absolute directories to Standard. Add one folder per row, remove a row with the trash button and save. An empty list gives standard access. Covro checks that directories exist, rejects filesystem roots (including aliases) and pins each alias to its real target. To change an alias target, remove the entry, save and add it again. Switching modes keeps the saved list inactive until you select Custom folders again.
- **Full access** allows downloads of any regular file the service can read across the host, including private keys and configuration files. Review the warning and confirm each time you enable it. Cancel to keep the existing settings. Return to Standard and save to revoke extra access.

Anyone who can reach the instance and pass its access checks can use these permissions, including remote users. Pages can load local images automatically. Covro handles previews and downloads directly without agent command approval. Preview access does not change the agent's permissions or move any files.

All modes keep other sessions' dedicated workspaces private. Covro checks the session, resolved path and file identity. Preview readers also enforce their own type and size limits. Relative links resolve from the current Markdown document. Each new request, including image revalidation and audio or video byte ranges, uses the current policy. Connected pages refresh local previews on changes. Revocation cannot recall bytes already delivered. If a preview fails, you can still [copy the path](file-references.md).

If an audio or video preview says the folder is outside the current session’s scope, check the path. Open files in a private session folder from the session that owns it. If Covro reports a read failure, check whether the account running Covro can access the parent directories and read the file.

After restoring access, select **Reload** in the player. For an unavailable message attachment, reopen the original session and retry. Draft previews play directly from the selected file on your device. If playback fails, check the file and its format before selecting it again.

## Reading beside a conversation

At 1180 px and above, the reader docks on the right so you can keep typing. From 761 to 1179 px it overlays the conversation. On smaller screens it fills the screen. Preview and source retain separate reading positions. After following a document link, use the back arrow to reopen the previous document at its saved position. Covro checks access again. Close the reader to return to the conversation.

## Saving the original file

Hover over a local file link or focus it with Tab. On a touchscreen, tap the folder icon or the filename if it has no preview. Choose **Download** next to **Copy path**. Opening this menu does not fetch the file. Allowable paths include regular files of any format in the session’s workspace, permitted temporary folders and custom folders. You can save a ZIP archive, a 3MF model or a file without an extension. Use an explicit path such as `./output/report` for extensionless files. Folders cannot be downloaded.

An existing folder grant also covers these downloads. Review the current folders in Settings, especially if other people can access the instance. Access limited to Skill documents or generated images still applies only to those items. Other sessions’ private workspaces and the attachment store remain excluded from path downloads. A link to an external website opens on that site.

You can also choose **Download original file** in the preview toolbar. The download applies to the file currently in view, including a linked document, a generated image or a playable attachment. Markdown keeps its source formatting. Audio and video stream in full, independent of playback position. Your browser handles saving, sharing and cancellation. If a transfer stops, choose the same button again to restart it.

The host checks access both when you click and when the browser starts the transfer. If the file changes between checks, retry the download. For an open preview, reopen it after a change. Draft attachments use the original data on your device. Inline images in message history have no stored filename, so Covro uses the image number and format. For a remote image, follow **Open original image** to its host.

## Skill documents

Open a link to `SKILL.md` in the conversation to read it beside your session on desktop or full-screen on mobile. Switch between the rendered document and source, or follow a relative link such as `references/使用%20说明.md`. Each link resolves from the containing document and the server checks the destination again. Reading a document never runs the Skill or its scripts.

Standard access covers UTF-8 `.md` and `.markdown` files up to 2 MiB in a verified Skill package with a regular `SKILL.md`. Covro uses the running Codex instance’s reported home. A new Skill under `~/.codex/skills/` or the active custom `CODEX_HOME/skills/` is available without a restart. Use the absolute path from the reply for a custom home. For `~/.agents/skills/`, the current instance must also list that exact enabled user Skill for the session’s working directory.

This permission excludes other home files, scripts and configuration files. The server checks the local directory against the active Codex instance on every read. Changing instances removes the old instance’s extra access. If verification fails, check the connection and folder permissions, then retry or copy the path. Files independently authorized by the workspace, temporary folders or explicit preview settings keep their usual access.
