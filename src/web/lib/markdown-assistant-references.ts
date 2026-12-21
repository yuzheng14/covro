import type { Extension as FromMarkdown } from 'mdast-util-from-markdown';
import type { Extension, State, Tokenizer } from 'micromark-util-types';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    assistantReference: 'assistantReference';
  }
}

const citationPrefix = ':codex-file-citation{';
const genuiPrefix = '\uE200genui\uE202';

// Keep filenames and JSON opaque before GFM autolinks, emphasis or image
// syntax can interpret them. Code spans, fences and link destinations are already isolated.
const colon = 58;
const genuiStart = 0xe200;
const genuiEnd = 0xe201;
const quote = 34;
const backslash = 92;
const closeBrace = 125;
const backtick = 96;
const asterisk = 42;
const openBracket = 91;
const opener: Tokenizer = (effects, ok, nok) => {
  let index = 0;
  let prefix = citationPrefix;
  const start: State = (code) => {
    if (!index && code === genuiStart) prefix = genuiPrefix;
    if (code !== prefix.charCodeAt(index)) return nok(code);
    if (!index) effects.enter('assistantReference');
    effects.consume(code);
    if (++index < prefix.length) return start;
    effects.exit('assistantReference');
    return ok;
  };
  return start;
};

// A delimited envelope is always opaque, including malformed JSON with Markdown
// outside quotes. If the closing delimiter hasn't arrived, retry as a fragment.
const genuiEnvelope: Tokenizer = (effects, ok, nok) => {
  const scan: State = (code) => {
    if (code === null || code < -2 || code === genuiStart) return nok(code);
    effects.consume(code);
    if (code !== genuiEnd) return scan;
    effects.exit('assistantReference');
    return ok;
  };
  return (code) => {
    effects.enter('assistantReference');
    effects.consume(code);
    return scan;
  };
};

const tokenize: Tokenizer = (effects, ok, nok) => {
  let genui = false;
  let quoted = false;
  let escaped = false;
  const finish: State = (code) => {
    effects.exit('assistantReference');
    return ok(code);
  };
  const consume: State = (code) => {
    effects.consume(code);
    if (!genui && code === closeBrace && !quoted) return finish;
    if (code === quote && !escaped) quoted = !quoted;
    escaped = !escaped && code === backslash;
    return body;
  };
  const body: State = (code) => {
    // Resume at the next marker or Markdown construct after a truncated reference.
    // Negative codes below -2 are line endings. Arrays are valid inside JSON.
    if (code === null || code < -2 || code === genuiStart) return finish(code);
    if (!quoted && (code === backtick || (!genui && (code === asterisk || code === openBracket))))
      return finish(code);
    if (code === colon && !(genui && quoted))
      return effects.check({ tokenize: opener }, finish, consume)(code);
    return consume(code);
  };
  const fragment: State = (code) => {
    genui = code === genuiStart;
    effects.enter('assistantReference');
    effects.consume(code);
    return body;
  };
  const start: State = (code) =>
    code === genuiStart
      ? effects.attempt({ tokenize: genuiEnvelope }, ok, fragment)(code)
      : fragment(code);
  return effects.check({ tokenize: opener }, start, nok);
};

const syntax: Extension = { text: { [colon]: { tokenize }, [genuiStart]: { tokenize } } };
const nodes: FromMarkdown = {
  enter: {
    assistantReference(token) {
      const value = this.sliceSerialize(token);
      this.enter(
        {
          type: 'inlineCode',
          value,
          data: {
            hName: 'span',
            hProperties: { className: [value.startsWith(genuiPrefix) ? 'genui' : 'file-citation'] },
            hChildren: [{ type: 'text', value }],
          },
        },
        token,
      );
    },
  },
  exit: {
    assistantReference(token) {
      this.exit(token);
    },
  },
};

export function remarkAssistantReferences(this: { data(): object }) {
  const data = this.data() as {
    micromarkExtensions?: Extension[];
    fromMarkdownExtensions?: FromMarkdown[];
  };
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(nodes);
}
