import { useEffect, useRef } from 'react';
import { t } from '../i18n';
import { useScrollEdges } from './useScrollEdges';

export function MarkdownFormula({ source }: { source: string }) {
  const { scroller, left, right } = useScrollEdges<HTMLSpanElement>();
  const target = useRef<HTMLSpanElement>(null);
  const display = source.startsWith('$$') || source.startsWith('\\[');
  useEffect(() => {
    const element = target.current!;
    let cancelled = false;
    void import('../lib/render-formula')
      .then(({ renderFormula }) => {
        if (!cancelled) renderFormula(element, source, display);
      })
      .catch(() => {
        if (!cancelled) element.textContent = source;
      });
    return () => {
      cancelled = true;
    };
  }, [source, display]);
  return (
    <span
      ref={scroller}
      className={display ? 'formula-display' : 'formula-inline'}
      data-left={left || undefined}
      data-right={right || undefined}
      role={left || right ? 'region' : undefined}
      aria-label={left || right ? t('preview:formula') : undefined}
      tabIndex={left || right ? 0 : undefined}
    >
      <span ref={target}>{source}</span>
    </span>
  );
}
