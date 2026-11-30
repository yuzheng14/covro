import { describe, expect, it } from 'vitest';
import { createHighlighterCore } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import light from '@shikijs/themes/github-light-high-contrast';
import dark from '@shikijs/themes/github-dark-high-contrast';
import { codeLanguage } from '../../src/web/lib/markdown-highlight-languages';
import { grammars } from '../../src/web/lib/markdown-highlight-grammars';

describe('Markdown fence highlighting', () => {
  it('resolves common aliases and ignores unsupported labels', () => {
    expect(codeLanguage('language-JS')).toBe('javascript');
    expect(codeLanguage('language-python')).toBe('python');
    expect(codeLanguage('language-C++')).toBe('cpp');
    expect(codeLanguage('language-SH')).toBe('shellscript');
    expect(codeLanguage('language-yml')).toBe('yaml');
    for (const label of [undefined, 'language-text', 'language-mermaid', 'language-constructor']) {
      expect(codeLanguage(label)).toBeUndefined();
    }
  });

  it('loads every supported grammar and produces tokens in both themes with the JS engine', async () => {
    const highlighter = await createHighlighterCore({
      engine: createJavaScriptRegexEngine(),
      themes: [light, dark],
      langs: [],
    });
    try {
      for (const [lang, load] of Object.entries(grammars)) {
        await highlighter.loadLanguage(load());
        const tokens = highlighter.codeToTokensWithThemes('example', {
          lang,
          themes: { light: light.name, dark: dark.name },
        });
        expect(tokens[0]?.[0]?.variants.light?.color, lang).toBeTruthy();
        expect(tokens[0]?.[0]?.variants.dark?.color, lang).toBeTruthy();
      }
    } finally {
      highlighter.dispose();
    }
  });
});
