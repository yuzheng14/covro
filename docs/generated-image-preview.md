# Preview generated images

[简体中文](usage.zh-CN.md#图片输入与预览)

Click a generated image link in a Codex reply to open the image preview. Images in subfolders are supported. The viewer shows the image dimensions. Use `+` and `-` to zoom around the center of the visible area and `0` to fit the image. On mobile the viewer fills the screen. If you opened the image from a document, press Esc once to return to that document.

Open the same viewer from a thumbnail in a draft, a sent message or the editor for a failed message. Previewing a draft leaves it unsent and keeps the attachment in place. If history provides only a local image path, open its link to load it under the current preview permissions.

On a touch screen, pinch to zoom around the midpoint of your fingers. Move both fingers together to follow a detail, or lift one finger and drag with the other. Double-tap a detail to zoom to 200% and double-tap again to fit. The buttons, shortcuts and gestures all use the same 50% to 400% range, relative to the fitted image. Browser zoom remains available outside the viewing area.

Covro uses the Codex Home reported by the running app-server and checks that it can access the same `generated_images` directory on the host. Use the absolute path from the reply when you have a custom `CODEX_HOME`. A link starting with `~/.codex/generated_images/` works when it points to the active instance's output directory.

Local previews support PNG (including APNG), JPEG (including JFIF), WebP, GIF, SVG, AVIF, BMP and ICO. Each file can be up to 20 MiB. Open a self-contained SVG to see it as an image. The viewer does not run its scripts or load linked files. Downloading saves the original bytes. These formats apply to local previews only. [Images sent to Codex](media-attachments.md) have separate input requirements.

Covro verifies the location before reading a generated image. The generated directory must be a real directory inside the reported Codex Home. File paths and symbolic links must stay inside that generated directory. If Covro cannot confirm the directory, or the file is missing or unreadable, the preview shows the reason and keeps the original path available.
