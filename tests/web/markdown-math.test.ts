import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { describe, expect, it } from 'vitest';
import { remarkFormulas } from '../../src/web/lib/markdown-math';

const parse = (source: string) =>
  renderToStaticMarkup(
    createElement(Markdown, {
      skipHtml: true,
      remarkPlugins: [remarkGfm, remarkFormulas],
      children: source,
    }),
  );
const marker = '<span class="markdown-formula">';

describe('math in Markdown text', () => {
  it('keeps TeX escapes, subscripts and rows intact before regular Markdown processing', () => {
    const source = String.raw`无限次可微的函数记作 \(C^\infty\)。

- \(y=\sin x\)
- \(y=e^x\)
- \(y=x^2\)

\[
f(x)=
\begin{cases}
0 & x\leq 0\\
e^{-1/x^2} & x>0
\end{cases}
\]

也可以写成 $C^\infty$。

$$
y=\sin x
$$`;
    const result = parse(source);
    expect(result.split(marker)).toHaveLength(8);
    expect(result).toContain('<li>' + marker + '\\(y=\\sin x\\)</span>');
    expect(result).toContain('0 &amp; x\\leq 0\\\\\ne^{-1/x^2} &amp; x&gt;0');
    expect(result).toContain('$$\ny=\\sin x\n$$');
    expect(parse('$a_b*c*+d_e$')).toContain(marker + '$a_b*c*+d_e$');
    expect(parse('$\\text{\\$5}$')).toContain(marker + '$\\text{\\$5}$');
  });

  it.each([
    '普通 (x) 和 [x]',
    '金额 $5 和 $10，另付 $2.50',
    '$1–$8',
    'US$10.50, US$12.00',
    '\\$not math\\$',
    '$ has spaces $',
    '$$$x$$$',
    'a $x\nb$',
    'a \\\\(literal\\\\)',
    'before ' + '$' + 'a'.repeat(4200) + '$',
    '[download](https://example.org/$path$/file)',
    '$5 [download](https://example.org/$path$/file)',
    '    \\[a\\]',
  ])('leaves ordinary Markdown untouched %#', (source) => {
    expect(parse(source)).toBe(
      renderToStaticMarkup(
        createElement(Markdown, { skipHtml: true, remarkPlugins: [remarkGfm], children: source }),
      ),
    );
  });

  it('closes split tokens only after the last character, then keeps the next paragraph', () => {
    for (const formula of ['\\(a_b\\)', '$a_b$', '\\[\r\nx^2\r\n\\]', '$$\na_b\n$$']) {
      for (let i = 1; i < formula.length; i++) {
        const partial = parse(formula.slice(0, i) + '\n\n**next**');
        expect(partial).not.toContain(marker);
        expect(partial).toContain('<strong>next</strong>');
      }
      expect(parse(formula)).toContain(marker);
    }
    expect(parse('\\(C^\\inf')).toContain('\\(C^\\inf');
    expect(parse('\\[x\n\n$y$')).toContain(marker + '$y$');
  });

  it('keeps code literal, including Mermaid, and handles tables and link labels', () => {
    const code = ['~~~mermaid', 'graph LR', 'A["$x$"] --> B["\\(x\\)"]', '~~~'].join('\n');
    const source = [
      '| [名称](docs/$page$.md) | 数值 |',
      '|---|---|',
      '| `$x$` | $x^2$ |',
      '',
      code,
      '',
      '> \\[',
      '> x+y',
      '> \\]',
    ].join('\n');
    const html = parse(source);
    expect(html).toContain('<code>$x$</code>');
    expect(html).toContain('href="docs/$page$.md"');
    expect(html).toContain('<td>' + marker + '$x^2$</span>');
    expect(html).toContain('language-mermaid');
    expect(html).toContain(marker + '\\[\nx+y\n\\]');
    expect(html.split(marker)).toHaveLength(3);
  });
});
