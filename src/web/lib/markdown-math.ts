import type { Extension as FromMarkdown } from 'mdast-util-from-markdown';
import type { Code, Extension, State, Tokenizer } from 'micromark-util-types';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    formula: 'formula';
    formulaLine: 'formulaLine';
    literalMathOpener: 'literalMathOpener';
  }
}

const backslash = 92;
const openParen = 40;
const closeParen = 41;
const openBracket = 91;
const closeBracket = 93;
const backtick = 96;
const dollar = 36;
const space = (code: Code) => code !== null && (code < 0 || code === 32);

// Work inside Markdown text, before CommonMark turns \( into ( and \\ into \.
// The parser already isolates code, destinations, tables and paragraph boundaries.
const tokenize: Tokenizer = function (effects, ok, nok) {
  let dollars = false;
  let display = false;
  let length = 0;
  const start: State = (code) => {
    dollars = code === dollar;
    if (dollars && this.previous === dollar) return nok(code);
    effects.enter('formula');
    effects.enter('formulaLine');
    effects.consume(code);
    return opener;
  };

  function opener(code: Code) {
    if (dollars && code !== dollar) return space(code) ? nok(code) : body(code);
    if (!dollars && code !== openParen && code !== openBracket) return nok(code);
    display = dollars || code === openBracket;
    effects.consume(code);
    return body;
  }

  const close: State = (code) => {
    if (dollars && (code === dollar || (!display && code !== null && code >= 48 && code <= 57)))
      return nok(code);
    effects.exit('formulaLine');
    effects.exit('formula');
    return ok(code);
  };

  function escaped(code: Code) {
    if (code === null || code < 0) return nok(code);
    if (!dollars && code === (display ? closeBracket : closeParen)) {
      effects.consume(code);
      return close;
    }
    if (!dollars && (code === openParen || code === openBracket)) return nok(code);
    effects.consume(code);
    return body;
  }

  const body: State = (code) => {
    // Limit lookahead on incomplete streams. Negative codes below -2 are line endings.
    if (code === null || code === backtick || (!display && code < -2) || ++length > 4096)
      return nok(code);
    // A currency sign before a link must not pair with a dollar inside its URL.
    if (dollars && !display && this.previous === closeBracket && code === openParen)
      return nok(code);
    // Micromark needs one leaf event per physical line to splice text chunks.
    if (code < -2) {
      effects.consume(code);
      effects.exit('formulaLine');
      effects.enter('formulaLine');
      return body;
    }
    if (dollars && code === dollar) {
      if (length === 1 || (!display && space(this.previous))) return nok(code);
      effects.consume(code);
      if (!display) return close;
      return (next) => {
        if (next !== dollar) return nok(next);
        effects.consume(next);
        return close;
      };
    }
    effects.consume(code);
    return code === backslash ? escaped : body;
  };
  return start;
};

// An incomplete opener stays visible as written, without claiming the rest of the paragraph.
const literalOpener: Tokenizer = (effects, ok, nok) => (code) => {
  effects.enter('literalMathOpener');
  effects.consume(code);
  return (next) => {
    if (next !== openParen && next !== openBracket) return nok(next);
    effects.consume(next);
    effects.exit('literalMathOpener');
    return ok;
  };
};

const syntax: Extension = {
  text: { [backslash]: [{ tokenize }, { tokenize: literalOpener }], [dollar]: { tokenize } },
};

const nodes: FromMarkdown = {
  enter: {
    formula(token) {
      const source = this.sliceSerialize(token);
      // A literal leaf keeps GFM and emphasis out. hChildren preserves line breaks.
      this.enter(
        {
          type: 'inlineCode',
          value: source,
          data: {
            hName: 'span',
            hProperties: { className: ['markdown-formula'] },
            hChildren: [{ type: 'text', value: source }],
          },
        },
        token,
      );
    },
    literalMathOpener(token) {
      this.enter({ type: 'text', value: this.sliceSerialize(token) }, token);
    },
  },
  exit: {
    formula(token) {
      this.exit(token);
    },
    literalMathOpener(token) {
      this.exit(token);
    },
  },
};

export function remarkFormulas(this: { data(): object }) {
  const data = this.data() as {
    micromarkExtensions?: Extension[];
    fromMarkdownExtensions?: FromMarkdown[];
  };
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(nodes);
}
