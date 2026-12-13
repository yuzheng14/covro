# File preview access

[简体中文](usage.zh-CN.md#文件预览权限)

Open **Settings → Service & data → File preview access** on any device. Save to apply the change immediately to all sessions and browsers connected to this Covro instance. Paths refer to the computer running the service. The instance database stores this setting separately from service configuration imports and exports. Restoring a database backup also restores its preview permissions.

- **Standard** is the default on installation and upgrade. A session can preview its own workspace and [Codex-generated images](generated-image-preview.md). Project sessions can also preview files in the server's temporary folders. An unassigned session does not inherit those folders.
- **Custom folders** adds up to 64 absolute directories to Standard. Add one folder per row, remove a row with the trash button and save. An empty list gives standard access. Covro checks that directories exist, rejects filesystem roots (including aliases) and pins each alias to its real target. To change an alias target, remove the entry, save and add it again. Switching modes keeps the saved list inactive until you select Custom folders again.
- **Full access** allows previews of supported files the service can read across the host. Review the warning and confirm each time you enable it. Cancel to keep the existing settings. Return to Standard and save to revoke extra access.

Anyone who can reach the instance and pass its access checks can use these permissions, including remote users. Pages can load local images automatically. Covro handles previews directly without agent command approval. Preview access does not change the agent's permissions or move any files.

All modes keep other sessions' dedicated workspaces private. Covro checks the session, resolved path, file type, applicable size limits and file identity. Relative links resolve from the current Markdown document. Each new request, including image revalidation and audio or video byte ranges, uses the current policy. Connected pages refresh local previews on changes. Revocation cannot recall bytes already delivered. If a preview fails, you can still [copy the path](file-references.md).
