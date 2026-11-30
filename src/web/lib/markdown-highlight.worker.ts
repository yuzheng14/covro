import { createHighlighterCore } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import light from '@shikijs/themes/github-light-high-contrast';
import dark from '@shikijs/themes/github-dark-high-contrast';
import { grammars } from './markdown-highlight-grammars';
import type { CodeLanguage } from './markdown-highlight-languages';
import type { HighlightRequest, HighlightResult, HighlightToken } from './markdown-highlight';

const highlighter = createHighlighterCore({
  engine: createJavaScriptRegexEngine(),
  themes: [light, dark],
  langs: [],
});
const loaded = new Map<CodeLanguage, Promise<void>>();
const MAX_TOKENS = 4_000;

async function tokenize(source: string, language: CodeLanguage) {
  const shiki = await highlighter;
  let grammar = loaded.get(language);
  if (!grammar) {
    grammar = shiki.loadLanguage(grammars[language]());
    loaded.set(language, grammar);
  }
  await grammar;

  const tokens: HighlightToken[] = [];
  const lines = shiki.codeToTokensWithThemes(source, {
    lang: language,
    themes: { light: light.name, dark: dark.name },
    tokenizeMaxLineLength: 2_000,
  });
  let cursor = 0;
  for (const line of lines) {
    for (const { content, offset, variants } of line) {
      const lightColor = variants.light?.color;
      const darkColor = variants.dark?.color;
      if (!lightColor || !darkColor || !content.trim()) continue;
      const end = offset + content.length;
      if (offset < cursor || source.slice(offset, end) !== content) return undefined;
      if (tokens.length >= MAX_TOKENS) return undefined;
      tokens.push({ start: offset, end, light: lightColor, dark: darkColor });
      cursor = end;
    }
  }
  return tokens;
}

self.onmessage = async ({ data }: MessageEvent<HighlightRequest>) => {
  const { id, source, language } = data;
  try {
    self.postMessage({ id, tokens: await tokenize(source, language) } satisfies HighlightResult);
  } catch {
    self.postMessage({ id } satisfies HighlightResult);
  }
};
