# Math in Markdown / Markdown 数学公式

In replies and Markdown file previews, use `\(C^\infty\)` or `$C^\infty$` within a line. Use `\[ … \]` or `$$ … $$` for a centered formula. Keep a multiline expression in one paragraph. Two backslashes separate the rows of this piecewise function.

在回复和 Markdown 文件预览中，行内公式用 `\(C^\infty\)` 或 `$C^\infty$`，独立公式用 `\[ … \]` 或 `$$ … $$`。多行公式内部不要插入空行。下面的分段函数用两个反斜杠换行。

```markdown
\[
f(x)=
\begin{cases}
0 & x\leq 0\\
e^{-1/x^2} & x>0
\end{cases}
\]
```

Swipe a wide formula, or focus it and use the arrow keys. Copying the reply or document preserves the original Markdown. To show example code literally, put it in backticks. For a literal dollar sign, write `\$`. With single dollar delimiters, keep the expression against both signs and avoid digits immediately after the closing sign.

长公式可左右滑动，也可以聚焦后用方向键滚动。复制回答或文档原文会保留 Markdown。需要展示公式写法时，用反引号包起来。单独的美元符号可写为 `\$`。用单个美元符号包裹公式时，两端内侧不留空格，结束符后不要紧接数字。

Covro loads KaTeX from the local web bundle when a formula closes. Unsupported commands, invalid expressions and requests for trusted HTML or external resources fall back to source. Long input and macro expansion are bounded. The rest of the message stays readable.

公式闭合后，Covro 按需加载随应用分发的 KaTeX。遇到不支持的命令、语法错误，或要求插入受信任 HTML、加载外部资源的公式时，页面显示源码。解析长度和宏展开次数都有限制，后面的正文仍可继续阅读。
