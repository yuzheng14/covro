import { Download, LoaderCircle } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { downloadOriginal, downloadFailure, type DownloadSource } from '../lib/preview-download';
import { t } from '../i18n';
import { Button } from './ui/button';

export function PreviewDownload({
  source,
  describedBy,
  children,
}: {
  source: DownloadSource;
  describedBy?: string;
  children?: ReactNode;
}) {
  const current = useRef<AbortController>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Awaited<ReturnType<typeof downloadOriginal>>>();
  useLayoutEffect(() => () => current.current?.abort(), []);

  async function start() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const active = () => !controller.signal.aborted;
    setBusy(true);
    setError(undefined);
    try {
      const result = await downloadOriginal(
        source,
        AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
        () => {
          if (active()) setError('download_failed');
        },
      );
      if (active()) setError(result);
    } catch (error) {
      if (active()) setError(downloadFailure(error));
    } finally {
      if (active()) setBusy(false);
    }
  }

  const label = t('preview:download_original');
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        title={label}
        aria-label={label}
        aria-describedby={describedBy}
        disabled={!describedBy && busy}
        aria-disabled={busy}
        aria-busy={busy}
        onClick={(event) => {
          if (busy) return;
          // Keep a hover popover open while a download is being authorized.
          if (describedBy) event.currentTarget.focus({ preventScroll: true });
          void start();
        }}
      >
        {busy ? (
          <LoaderCircle size={18} className="thread-status-spinning" />
        ) : (
          <Download size={18} />
        )}
        {children}
      </Button>
      {error && (
        <span
          role="alert"
          className="file-preview-feedback preview-download-error"
          data-state="failed"
        >
          {t(`preview:${error}`)}
        </span>
      )}
    </>
  );
}
