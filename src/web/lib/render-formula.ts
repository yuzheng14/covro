import { render } from 'katex';
import 'katex/dist/katex.min.css';

// Include kana, CJK punctuation and fullwidth forms alongside Han and Hangul.
const cjkText = /^[\p{Script=Han}\p{Script=Hangul}\u3000-\u30ff\uff01-\uff60]$/u;

// Use the math glyph for both Greek mu and the micro sign, even inside \text{ μm}.
const micro = '\\TextOrMath{\\(\\mu\\)}{\\mu}';

export function renderFormula(target: HTMLElement, source: string, displayMode: boolean) {
  const size = source.startsWith('$') && !displayMode ? 1 : 2;
  const tex = source.slice(size, -size).trim();
  if (!tex) return;
  render(tex, target, {
    displayMode,
    macros: { '\u03bc': micro, '\u00b5': micro },
    throwOnError: true,
    maxExpand: 500,
    maxSize: 20,
    strict(code, _message, token) {
      return code === 'unicodeTextInMathMode' && cjkText.test(token.text) ? 'ignore' : 'error';
    },
    // Reject the entire expression if it requests trusted HTML or an external URL.
    trust() {
      throw new Error('Untrusted formula command');
    },
  });
}
