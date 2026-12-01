import { useEffect, useId, useRef, useState } from 'react';
import type {
  GithubQueryMethod,
  GithubQueryProbe,
  GithubQuerySettings,
} from '../../shared/github-query';
import { t } from '../i18n';
import { request } from '../lib/api';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { githubQueryError } from './github-query-message';
import { UpdateReleaseNotes } from './UpdateReleaseNotes';

const settingsPath = '/api/updates/github-query';

function GithubCliProbe() {
  const [result, setResult] = useState<GithubQueryProbe>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request<GithubQueryProbe>(
      `${settingsPath}/probe`,
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    )
      .then((next) => {
        if (!controller.signal.aborted) setResult(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ method: 'cli', reason: 'unavailable' });
      });
    return () => controller.abort();
  }, [attempt]);

  if (result?.method === 'direct') return null;
  return (
    <div className="update-github-probe">
      <p className="subtle" role="status">
        {result?.reason
          ? githubQueryError('cli', result.reason)
          : t(result ? 'updates:githubQueryAuthenticated' : 'updates:githubQueryChecking')}
      </p>
      {result?.reason && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setResult(undefined);
            setAttempt((value) => value + 1);
          }}
        >
          {t('settings:retry')}
        </Button>
      )}
    </div>
  );
}

export function UpdateGithubQuery({ version, visible }: { version?: string; visible: boolean }) {
  const label = useId();
  const [method, setMethod] = useState<GithubQueryMethod>();
  const [saving, setSaving] = useState(false);
  const [failedMethod, setFailedMethod] = useState<GithubQueryMethod>();
  const saveFailed = failedMethod !== undefined && failedMethod !== method;
  const [loadFailed, setLoadFailed] = useState(false);
  const pendingRead = useRef<AbortController | undefined>(undefined);
  const pendingWrite = useRef(false);
  useEffect(() => {
    if (!visible) return;
    const read = async () => {
      if (pendingRead.current || pendingWrite.current) return;
      const controller = new AbortController();
      pendingRead.current = controller;
      try {
        const next = await request<GithubQuerySettings>(
          settingsPath,
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        );
        if (!controller.signal.aborted) {
          setMethod(next.method);
          setFailedMethod((failed) => (failed === next.method ? undefined : failed));
          setLoadFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      } finally {
        if (pendingRead.current === controller) pendingRead.current = undefined;
      }
    };
    void read();
    const timer = setInterval(() => void read(), 5000);
    return () => clearInterval(timer);
  }, [visible]);
  useEffect(
    () => () => {
      pendingRead.current?.abort();
      pendingRead.current = undefined;
    },
    [],
  );

  const save = async (next: GithubQueryMethod) => {
    if (pendingWrite.current || next === method) return;
    pendingWrite.current = true;
    pendingRead.current?.abort();
    setSaving(true);
    setFailedMethod(undefined);
    try {
      const result = await request<GithubQuerySettings>(settingsPath, { method: next });
      setMethod(result.method);
      setLoadFailed(false);
    } catch {
      setFailedMethod(next);
    } finally {
      pendingWrite.current = false;
      setSaving(false);
    }
  };

  return (
    <>
      <div className="update-channel update-github-query">
        <span id={label}>{t('updates:githubQueryMethod')}</span>
        <Select
          value={method ?? ''}
          disabled={saving || !method}
          onValueChange={(value) => void save(value as GithubQueryMethod)}
        >
          <SelectTrigger aria-labelledby={label}>
            <SelectValue placeholder={t('common:loading_2')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="direct">{t('updates:githubQueryDirect')}</SelectItem>
            <SelectItem value="cli">{t('updates:githubQueryCli')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {(saveFailed || (!method && loadFailed)) && (
        <p className="inline-error" role="alert">
          {t(saveFailed ? 'updates:githubQuerySaveFailed' : 'updates:githubQueryLoadFailed')}
        </p>
      )}
      {method && version ? (
        <UpdateReleaseNotes key={`${method}:${version}`} method={method} version={version} />
      ) : method === 'cli' ? (
        <GithubCliProbe />
      ) : null}
    </>
  );
}
