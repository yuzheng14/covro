import { useEffect, useState } from 'react';
import { ExternalLink, FileText } from 'lucide-react';
import { validVersion } from '../../shared/versions';
import type { GithubQueryMethod } from '../../shared/github-query';
import { releaseNotesUrl, type ReleaseNotes } from '../../shared/release-notes';
import { request } from '../lib/api';
import { t } from '../i18n';
import { Button } from './ui/button';
import { MarkdownContent } from './MarkdownContent';
import { githubQueryError } from './github-query-message';

export function UpdateReleaseNotes({
  source,
  method,
  loadFailed,
  checking,
}: {
  source?: { version: string; label: string };
  method?: GithubQueryMethod;
  loadFailed: boolean;
  checking: boolean;
}) {
  const [open, setOpen] = useState(false);
  const release =
    !checking && source?.version && source.version.length <= 128 && validVersion(source.version)
      ? source
      : undefined;
  function statusMessage() {
    if (checking) return t('updates:checking_for_updates');
    if (!source) return t('common:loading_2');
    if (!release) return t('updates:releaseNotesUnknown');
    return t(loadFailed ? 'updates:githubQueryLoadFailed' : 'updates:releaseNotesLoading');
  }
  return (
    <details
      className="update-fold update-notes"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <FileText size={16} aria-hidden />
        <span>{t('updates:releaseNotes')}</span>
        {release && (
          <small>
            {release.label} {release.version}
          </small>
        )}
      </summary>
      {open && (
        <section className="update-release-notes" aria-label={t('updates:releaseNotes')}>
          {release && (
            <a
              className="update-release-link"
              href={releaseNotesUrl(release.version)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('updates:viewOnGitHub')} <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          {release && method ? (
            <ReleaseNotesContent
              key={`${method}:${release.version}`}
              method={method}
              version={release.version}
            />
          ) : (
            <p role="status">{statusMessage()}</p>
          )}
        </section>
      )}
    </details>
  );
}

function ReleaseNotesContent({ method, version }: { method: GithubQueryMethod; version: string }) {
  const [notes, setNotes] = useState<ReleaseNotes>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ version, ...(attempt ? { refresh: '1' } : {}) });
    void request<ReleaseNotes>(
      `/api/updates/release-notes?${query}`,
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    )
      .then((result) => {
        if (result.version !== version || result.method !== method)
          throw new Error('Release query mismatch');
        if (!controller.signal.aborted) setNotes(result);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setNotes({
            version,
            method,
            url: releaseNotesUrl(version),
            state: 'error',
            reason: 'unavailable',
          });
      });
    return () => controller.abort();
  }, [method, version, attempt]);

  return (
    <>
      {notes?.state === 'available' ? (
        <div
          className="update-release-notes-content"
          role="region"
          aria-label={t('updates:releaseNotesContent')}
          tabIndex={0}
        >
          <MarkdownContent
            text={notes.body}
            externalBaseUrl={`https://github.com/yuzheng14/covro/blob/${encodeURIComponent(`v${version}`)}/`}
          />
        </div>
      ) : (
        <p className="subtle" role="status">
          {!notes
            ? t('updates:releaseNotesLoading')
            : notes.state === 'missing'
              ? t('updates:releaseNotesMissing')
              : notes.state === 'empty'
                ? t('updates:releaseNotesEmpty')
                : githubQueryError(method, notes.reason)}
        </p>
      )}
      {notes && notes.state !== 'available' && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setNotes(undefined);
            setAttempt((value) => value + 1);
          }}
        >
          {t('settings:retry')}
        </Button>
      )}
    </>
  );
}
