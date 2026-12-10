import { useEffect, useState } from 'react';
import type { Project } from '../../shared/types';
import { t } from '../i18n';
import { request } from '../lib/api';
import { ControlHint } from './ControlHint';
import { Icon } from './Icon';

// Keep browser connections available for project lists and conversation history.
const lookupLanes: Promise<void>[] = [Promise.resolve(), Promise.resolve()];
let nextLane = 0;

export function GithubRepositoryLink({ project }: { project: Project }) {
  const { id, canonicalRoot, githubRepositoryUrl } = project;
  const [confirmedUrl, setConfirmedUrl] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true;
      const lane = nextLane++ % lookupLanes.length;
      lookupLanes[lane] = lookupLanes[lane]!.then(async () => {
        if (controller.signal.aborted) return;
        const result = await request<{ url: string | null; canonicalRoot: string }>(
          `/api/projects/${encodeURIComponent(id)}/github-repository`,
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        );
        if (!controller.signal.aborted && result.canonicalRoot === canonicalRoot)
          setConfirmedUrl(result.url);
      })
        .catch(() => {
          // A failed recheck leaves the last confirmed link in place.
        })
        .finally(() => {
          pending = false;
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [id, canonicalRoot]);
  const url = confirmedUrl === undefined ? githubRepositoryUrl : confirmedUrl;
  if (!url) return null;
  return (
    <ControlHint asChild content={t('workspace:open_github_repository')}>
      <a
        className="button button-ghost button-icon project-github-link"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('workspace:open_github_repository')}
      >
        <Icon name="github" size={16} />
      </a>
    </ControlHint>
  );
}
