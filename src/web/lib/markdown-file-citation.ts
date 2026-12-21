import type { Extension as FromMarkdown } from 'mdast-util-from-markdown';
import type { Extension, State, Tokenizer } from 'micromark-util-types';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    fileCitation: 'fileCitation';
  }
}

const prefix = ':codex-file-citation{';

// Only the documented output hint is recognized. The path is a literal filename,
// never a URL, Markdown destination or permission grant.
export function parseFileCitation(source: string): string | undefined {
  const match =
    /^:codex-file-citation\{[ \t]*(?:(purpose[ \t]*=[ \t]*"output")[ \t]+)?path[ \t]*=[ \t]*("(?:[^"\\\r\n]|\\.)*")(?:[ \t]+(purpose[ \t]*=[ \t]*"output"))?[ \t]*\}$/.exec(
      source,
    );
  if (!match?.[2] || (match[1] && match[3])) return;
  try {
    const path = JSON.parse(match[2]) as string;
    if (
      !path ||
      path.length > 4096 ||
      path !== path.trim() ||
      /^(?:\/\/|\\)|[\\/]$|(?:^|[\\/])\.{1,2}$/.test(path) ||
      (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/](?![\\/])/i.test(path)) ||
      /[\uD800-\uDFFF\uFFFD]/u.test(path) ||
      [...path].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    )
      return;
    return path;
  } catch {
    return;
  }
}

// Claim an opaque inline leaf before GFM autolinks, emphasis or image syntax can
// interpret a filename. Code spans, fences and link destinations are already isolated.
const colon = 58;
const quote = 34;
const backslash = 92;
const closeBrace = 125;
const opener: Tokenizer = (effects, ok, nok) => {
  let index = 0;
  const start: State = (code) => {
    if (code !== prefix.charCodeAt(index)) return nok(code);
    if (!index) effects.enter('fileCitation');
    effects.consume(code);
    if (++index < prefix.length) return start;
    effects.exit('fileCitation');
    return ok;
  };
  return start;
};

const tokenize: Tokenizer = (effects, ok, nok) => {
  let quoted = false;
  let escaped = false;
  const finish: State = (code) => {
    effects.exit('fileCitation');
    return ok(code);
  };
  const consume: State = (code) => {
    effects.consume(code);
    if (code === closeBrace && !quoted) return finish;
    if (code === quote && !escaped) quoted = !quoted;
    escaped = !escaped && code === backslash;
    return body;
  };
  const body: State = (code) => {
    // Incomplete input stays literal through the end of this line, but never
    // consumes a later citation. Negative codes below -2 are line endings.
    if (code === null || code < -2) return finish(code);
    if (!quoted && (code === 42 || code === 91 || code === 96)) return finish(code);
    if (code === colon) return effects.check({ tokenize: opener }, finish, consume)(code);
    return consume(code);
  };
  return effects.check(
    { tokenize: opener },
    (code) => {
      effects.enter('fileCitation');
      effects.consume(code);
      return body;
    },
    nok,
  );
};

const syntax: Extension = { text: { [colon]: { tokenize } } };
const nodes: FromMarkdown = {
  enter: {
    fileCitation(token) {
      const value = this.sliceSerialize(token);
      this.enter(
        {
          type: 'inlineCode',
          value,
          data: {
            hName: 'span',
            hProperties: { className: ['file-citation'] },
            hChildren: [{ type: 'text', value }],
          },
        },
        token,
      );
    },
  },
  exit: {
    fileCitation(token) {
      this.exit(token);
    },
  },
};

export function remarkFileCitations(this: { data(): object }) {
  const data = this.data() as {
    micromarkExtensions?: Extension[];
    fromMarkdownExtensions?: FromMarkdown[];
  };
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(nodes);
}
