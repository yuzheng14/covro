import { render } from 'katex';
import 'katex/dist/katex.min.css';

export function renderFormula(target: HTMLElement, source: string, displayMode: boolean) {
  const size = source.startsWith('$') && !displayMode ? 1 : 2;
  const tex = source.slice(size, -size).trim();
  if (!tex) return;
  render(tex, target, {
    displayMode,
    throwOnError: true,
    maxExpand: 500,
    maxSize: 20,
    strict: 'error',
    // Reject the entire expression if it requests trusted HTML or an external URL.
    trust() {
      throw new Error('Untrusted formula command');
    },
  });
}
