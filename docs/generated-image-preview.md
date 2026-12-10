# Preview generated images

[简体中文](usage.zh-CN.md#图片输入与预览)

Click a generated image link in a Codex reply to open the image preview. You can open images in subfolders and zoom or fit them to the window.

Covro uses the Codex Home reported by the running app-server and checks that it can access the same `generated_images` directory on the host. Use the absolute path from the reply when you have a custom `CODEX_HOME`. A link starting with `~/.codex/generated_images/` works when it points to the active instance's output directory.

This preview uses the existing PNG, JPEG, WebP and GIF support and 20 MiB per-image limit. The generated directory must be a real directory inside the reported Codex Home. File paths and symbolic links must stay inside that generated directory. If Covro cannot confirm the directory, or the file is missing or unreadable, the preview shows the reason and keeps the original path available.
