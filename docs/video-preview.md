# Session video previews

[简体中文](usage.zh-CN.md#会话视频预览)

Click a local MP4 or WebM link in a session reply or Markdown preview. The player opens beside the conversation on desktop and fills the screen on mobile. The header identifies the file, draft or session attachment and shows the duration when available. Use the browser’s native controls to play, pause, or scrub. Volume controls depend on the device. Scrubbing to an unbuffered position requests more of the file. Closing the preview or switching files, sessions, or projects stops the previous video.

Use a relative path, absolute path, or local `file://` link. Relative links resolve from the session working directory in replies and from the containing file in Markdown previews. Covro applies the instance’s [file preview access](preview-access.md) and checks symbolic link targets. By default, sessions without a project can only preview videos in their own workspace. HTTPS video links open externally.

Playback depends on the codecs supported by your browser and operating system. The preview reports missing files, access failures, and unsupported media. Choose **Reload** after restoring or replacing a file. Each byte-range `GET /api/threads/:threadId/video?path=...` and diagnostic `HEAD` request rechecks authentication and session file access. Responses are served with caching disabled.
