import { useEffect, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import { t } from '../i18n';
import { localPreviewUrl } from '../lib/local-files';
import { FilePathFooter } from './FilePath';
import { FilePreviewPanel } from './FilePreviewPanel';
import { Button } from './ui/button';

type VideoError = 'missing' | 'access' | 'unsupported' | 'network';

async function videoFailure(url: string, code: number | undefined, signal: AbortSignal) {
  // MediaError cannot distinguish an HTTP access failure from an unsupported source.
  // Check just the headers after failure; successful playback only uses native media requests.
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (response.status === 404) return 'missing';
    if (response.status === 401 || response.status === 403 || response.redirected) return 'access';
    if (response.status === 415 || (response.ok && (code === 3 || code === 4)))
      return 'unsupported';
  } catch {
    // A failed status check leaves the network/read error as the fallback.
  }
  return 'network';
}

export function VideoPreview({
  threadId,
  previewEpoch,
  path,
  onClose,
}: {
  threadId: string;
  previewEpoch?: string;
  path: string;
  onClose: () => void;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<VideoError>();
  const [attempt, setAttempt] = useState(0);
  const url = localPreviewUrl(threadId, path, previewEpoch);
  const name = path.split('/').at(-1) ?? path;

  useEffect(() => {
    const video = player.current!;
    const controller = new AbortController();
    const releaseSource = () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
    const onError = () => {
      const code = video.error?.code;
      releaseSource();
      void videoFailure(url, code, controller.signal).then((reason) => {
        if (!controller.signal.aborted) setError(reason);
      });
    };
    video.addEventListener('error', onError, { once: true });
    video.src = url;
    return () => {
      controller.abort();
      video.removeEventListener('error', onError);
      releaseSource();
    };
  }, [url, attempt]);

  return (
    <FilePreviewPanel
      label={t('preview:video_preview')}
      closeLabel={t('preview:close_file_preview')}
      title={name}
      subtitle={t('preview:file', { v0: name.split('.').at(-1)?.toUpperCase() })}
      icon={<Film size={19} className="file-preview-icon" aria-hidden="true" />}
      onClose={onClose}
    >
      <div className="file-preview-scroll video-preview-player">
        <video
          ref={player}
          aria-label={name}
          controls
          playsInline
          preload="metadata"
          hidden={!!error}
        />
        {error && (
          <div className="file-preview-error" role="alert">
            <h3>{t('preview:cannot_preview_this_file')}</h3>
            <p>{t(`preview:video_error_${error}`)}</p>
            <Button
              variant="secondary"
              onClick={() => {
                setError(undefined);
                setAttempt((value) => value + 1);
              }}
            >
              {t('common:reload')}
            </Button>
          </div>
        )}
      </div>
      <FilePathFooter path={path} />
    </FilePreviewPanel>
  );
}
