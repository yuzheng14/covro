import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { TeamPage, TeamResultPreview } from '../../shared/team-pages';
import type { TeamReader, PageState, PageQuery } from './page-reader';
import type { TeamResult } from '../../shared/teams';
import { t } from '../i18n';
import { label } from './board';
import { Button } from '../components/ui/button';

const noop = () => {};
const inert = () => noop;
const empty = () => undefined;
export const PageContext = createContext<TeamReader | null>(null);
export function usePage<K extends keyof PageQuery>(kind: K, query: PageQuery[K], enabled = true) {
  const reader = useContext(PageContext);
  if (!reader && enabled) throw new Error('Missing team reader');
  const resource = reader?.resource(kind, query);
  const active = kind === 'detail' && enabled && 'taskId' in query ? query.taskId : undefined;
  useEffect(() => {
    if (!active || !reader) return;
    reader.currentTask = active;
    return () => {
      if (reader.currentTask === active) reader.currentTask = undefined;
    };
  }, [active, reader]);
  const state = useSyncExternalStore(resource?.subscribe ?? inert, resource?.get ?? empty, empty);
  useEffect(() => {
    if (enabled && resource && !resource.get().data && !resource.get().failed) void resource.load();
  }, [enabled, resource]);
  return { ...state, load: resource?.load ?? noop, enabled };
}

export function resultCard(row: TeamResultPreview): TeamResult {
  return { ...row, summary: row.excerpt ?? '', history: [] };
}

export function PageEnd({
  page,
  title,
}: {
  page: PageState<unknown> & { load: () => void; enabled?: boolean };
  title?: string;
}) {
  const { data, loading, failed, load, enabled } = page;
  const marker = useRef<{ container: Element; previous: Set<Element>; trigger: HTMLElement }>(
    undefined,
  );
  useLayoutEffect(() => {
    const pending = marker.current;
    if (!pending || loading) return;
    marker.current = undefined;
    if (
      failed ||
      (document.activeElement !== pending.trigger && document.activeElement !== document.body)
    )
      return;
    // A located row may already be pinned at the end of this page.
    const first = Array.from(pending.container.children).find((el) => !pending.previous.has(el));
    const target = first?.matches('button')
      ? (first as HTMLElement)
      : (first?.querySelector<HTMLElement>('.tv-task,.tb-row') ??
        first?.querySelector<HTMLElement>('button'));
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest' });
    }
  }, [data, loading, failed]);
  const next = (data as TeamPage<unknown> | undefined)?.nextCursor;
  if (enabled === false || (data && !next && !failed)) return null;
  return (
    <div className="tv-page">
      {failed && <span role="alert">{t('teams:readFailed')}</span>}
      {next || failed ? (
        <Button
          variant="ghost"
          aria-disabled={loading}
          onClick={(event) => {
            if (loading) return;
            const trigger = event.currentTarget;
            const container = trigger.parentElement?.parentElement;
            if (container)
              marker.current = { container, previous: new Set(container.children), trigger };
            load();
          }}
        >
          {failed ? label('retry') : loading ? t('common:loading_2') : label('loadMore')}
          {title && <span>{title}</span>}
        </Button>
      ) : (
        <span role="status">{t('common:loading_2')}</span>
      )}
    </div>
  );
}
