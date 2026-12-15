import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { t } from '../i18n';
import { Button } from './ui/button';
import { useScrollEdges } from './useScrollEdges';

export function MarkdownTable({ children }: { children: ReactNode }) {
  const { scroller, left, right } = useScrollEdges<HTMLDivElement>();
  function move(direction: number) {
    const region = scroller.current!;
    const step = Math.max(60, region.clientWidth * 0.75);
    const end = region.scrollWidth - region.clientWidth;
    const target = region.scrollLeft + direction * step;
    // Keep keyboard focus inside the table when the activated arrow disappears.
    if (target <= 1 || target >= end - 1) region.focus({ preventScroll: true });
    region.scrollTo({
      left: target,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  return (
    <div className="markdown-table" data-left={left || undefined} data-right={right || undefined}>
      <div
        className="markdown-table-scroll"
        role="region"
        aria-label={t('preview:table')}
        tabIndex={0}
        ref={scroller}
      >
        <table>{children}</table>
      </div>
      {left && (
        <Button
          size="icon"
          variant="secondary"
          className="table-left"
          aria-label={t('preview:scroll_table_left')}
          onClick={() => move(-1)}
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </Button>
      )}
      {right && (
        <Button
          size="icon"
          variant="secondary"
          className="table-right"
          aria-label={t('preview:scroll_table_right')}
          onClick={() => move(1)}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
