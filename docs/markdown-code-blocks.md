# Markdown code blocks / Markdown 代码块

Covro reads the language tag on a fenced code block in a reply or a Markdown file preview. Tags are case-insensitive. The colors follow the workspace appearance setting, including **Follow system**. Use the copy button at the top left of the block to copy the complete code with its whitespace and line breaks.

Covro 按回复和 Markdown 文件预览的围栏标记给代码着色，标记不区分大小写。配色跟随工作台外观设置，包括**跟随系统**。点击代码块左上角的复制按钮可复制完整代码，保留空格、Tab 缩进和换行。

Wide tables and code blocks scroll independently. Swipe or focus the content and use the arrow keys. Table arrows point to additional columns. The code copy button stays in place while you scroll.

宽表格和长代码可以独立横向滚动。左右滑动，或聚焦内容后按方向键。表格两侧的箭头指向还有内容的方向，代码复制按钮在滚动时保持原位。

## Supported fence labels / 支持的围栏标记

| Area / 领域                 | Labels / 标记                                                                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web / 网页                  | `javascript` (`js`, `mjs`, `cjs`), `typescript` (`ts`, `mts`, `cts`), `jsx`, `tsx`, `html`, `xml`, `css`, `scss`, `vue`, `svelte`                                                                         |
| Languages / 编程语言        | `python` (`py`), `ruby` (`rb`), `php`, `perl` (`pl`), `lua`, `r`, `go`, `rust` (`rs`), `java`, `kotlin` (`kt`, `kts`), `swift`, `dart`, `c`, `cpp` (`c++`), `csharp` (`c#`, `cs`), `objective-c` (`objc`) |
| Shell / 命令行              | `shellscript` (`sh`, `shell`, `bash`, `zsh`), `shellsession` (`console`), `fish`, `powershell` (`ps1`, `pwsh`), `bat` (`cmd`)                                                                             |
| Data and tools / 数据与工具 | `json`, `jsonc`, `yaml` (`yml`), `toml`, `ini`, `sql`, `graphql` (`gql`), `dockerfile` (`docker`), `make` (`makefile`), `cmake`, `terraform` (`tf`), `hcl`, `diff` (`patch`), `markdown` (`md`)           |

An open code fence displays plain text as the reply streams in. Highlighting starts once the closing line is complete or the reply stops streaming. Unlabeled code, unsupported tags and blocks over 20,000 characters remain plain text. If highlighting is unavailable, the code is still readable and copyable. The `mermaid` fence continues to show a diagram.

回复流式到达时，尚未闭合的围栏显示纯文本。结束围栏这一行完整到达或回复停止流式输出后，才尝试高亮。无标记、标记不受支持或超过 20,000 字符的代码块显示纯文本。高亮不可用时仍可阅读和复制代码。`mermaid` 标记继续显示图表。
