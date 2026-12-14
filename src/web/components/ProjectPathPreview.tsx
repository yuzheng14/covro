import { useLayoutEffect, useRef } from 'react';
import { t } from '../i18n';
import { displayMessage } from '../i18n/messages';
import type { useProjectPath } from '../hooks/useProjectPath';
import { Button } from './ui/button';

export function ProjectPathPreview({ value }: { value: ReturnType<typeof useProjectPath> }) {
  const preview = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // A long resolved path can push the focused name field behind the footer.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && preview.current?.nextElementSibling?.contains(active))
      active.scrollIntoView({ block: 'nearest' });
  }, [value.path, value.error]);

  return (
    <div ref={preview} className="project-path-preview" aria-live="polite">
      {value.error ? (
        <>
          <p className="inline-error" role="alert">
            {displayMessage(value.error)}
          </p>
          <Button variant="ghost" size="sm" onClick={value.retry}>
            {t('sidebar:path_retry')}
          </Button>
        </>
      ) : (
        <div className="project-directory">
          <span>{t('sidebar:resolved_path')}</span>
          <code>
            {value.pending ? t('sidebar:path_resolving') : value.ready ? value.path : '—'}
          </code>
        </div>
      )}
    </div>
  );
}
