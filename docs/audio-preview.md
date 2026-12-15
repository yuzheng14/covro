# Session audio previews

[简体中文](usage.zh-CN.md#会话音频预览)

Click a local audio attachment or a local file link in a reply or Markdown preview. The player opens beside the conversation on desktop and fills the screen on mobile. The header identifies the file, draft or session attachment and shows the duration when available. Press **Play** to start. The browser’s controls show elapsed time and duration and let you pause or drag the timeline. Closing the preview or opening another file, session or project stops playback and releases the audio.

Covro recognizes MP3, WAV, M4A, Ogg (`.ogg`, `.oga`), Ogg Opus (`.opus`) and FLAC. Playback depends on the browser, operating system and codec. For example, a browser may play AAC in an M4A file but reject ALAC in the same container. Covro does not transcode audio. If the player reports a missing or inaccessible file, check the file and session permissions. If the file is damaged or the codec is unsupported, try a new export such as MP3 or PCM WAV. Choose **Reload** after replacing the file.

Use a relative path, absolute path or local `file://` link. Relative paths start at the session working directory in replies and at the containing directory in Markdown files. HTTPS links open externally. Previewing an existing attachment does not upload a file from your device.

Opening the preview requests metadata. Seeking beyond the buffer can request another byte range. Each `GET /api/threads/:threadId/audio?path=...` and diagnostic `HEAD` request checks authentication and the current [file preview permissions](preview-access.md). Responses use `private, no-store`.
