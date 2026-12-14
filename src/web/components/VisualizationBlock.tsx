import { useLayoutEffect, useRef, useState } from 'react';
import { visualizationMessageType, type VisualizationReference } from '../../shared/visualization';
import { ChartNoAxesColumn, ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from './ui/button';
import { t } from '../i18n';

export function VisualizationBlock({
  threadId,
  reference,
}: {
  threadId: string;
  reference: VisualizationReference;
}) {
  const [expanded, setExpanded] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const title = reference.title || t('preview:interactive_visualization');
  const src = `/api/threads/${encodeURIComponent(threadId)}/visualization?${new URLSearchParams({ path: reference.path })}`;
  return (
    <div className="visualization-block" data-wide={reference.mode === 'wide' || undefined}>
      <Button
        className="visualization-toggle"
        variant="ghost"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <ChartNoAxesColumn size={16} aria-hidden="true" />
        <span>{title}</span>
        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </Button>
      {expanded && (
        <VisualizationFrame
          key={attempt}
          title={title}
          src={src}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
    </div>
  );
}

function VisualizationFrame({
  src,
  title,
  retry,
}: {
  src: string;
  title: string;
  retry: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>();
  useLayoutEffect(() => {
    const timeout = window.setTimeout(() => setHeight(null), 15_000);
    function receive(event: MessageEvent) {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== 'null' ||
        event.data?.type !== visualizationMessageType
      )
        return;
      if (event.data.unavailable === true) setHeight(null);
      else if (typeof event.data.height === 'number' && Number.isFinite(event.data.height))
        setHeight(Math.max(48, Math.min(800, event.data.height)));
      else return;
      window.clearTimeout(timeout);
    }
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
      window.clearTimeout(timeout);
    };
  }, []);

  if (height === null)
    return (
      <div className="visualization-error">
        <span role="status">{t('preview:visualization_unavailable')}</span>
        <Button variant="secondary" size="sm" onClick={retry}>
          {t('common:reload')}
        </Button>
      </div>
    );
  return (
    <>
      {height === undefined && (
        <p className="visualization-loading" role="status">
          {t('common:loading_2')}
        </p>
      )}
      <iframe
        ref={frame}
        src={src}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{ height: height ?? 1, visibility: height === undefined ? 'hidden' : 'visible' }}
      />
    </>
  );
}
