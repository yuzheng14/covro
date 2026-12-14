import { useCallback, useState } from 'react';
import { AudioLines, Film, Music } from 'lucide-react';
import { audioContentType } from '../../shared/file-preview';
import { t } from '../i18n';
import { localPreviewUrl } from '../lib/local-files';
import { FilePathFooter } from './FilePath';
import { FilePreviewPanel } from './FilePreviewPanel';
import { Button } from './ui/button';

type MediaFailure = 'missing' | 'access' | 'unsupported' | 'network';

async function mediaFailure(url: string, code: number | undefined, signal: AbortSignal) {
  if (url.startsWith('blob:')) return 'unsupported';
  // MediaError cannot distinguish an HTTP access failure from an unsupported source.
  // Check just the headers after failure; successful playback only uses native media requests.
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (response.status === 404) return 'missing';
    if (response.status === 401 || response.status === 403 || response.redirected) return 'access';
    const undecodable =
      code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED;
    if (
      response.status === 415 ||
      (response.ok && (undecodable || response.headers.get('content-length') === '0'))
    )
      return 'unsupported';
  } catch {
    // A failed status check leaves the network/read error as the fallback.
  }
  return 'network';
}

export function MediaPreview({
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
  const kind = audioContentType(path) ? 'audio' : 'video';
  const url = localPreviewUrl(threadId, path, previewEpoch);
  const name = path.split(/[\\/]/).at(-1) ?? path;

  return <AttachmentPreview kind={kind} url={url} name={name} path={path} onClose={onClose} />;
}

export type MediaSource = { kind: 'audio' | 'video'; url: string; name: string };

export function AttachmentPreview({
  kind,
  url,
  name,
  path,
  onClose,
}: MediaSource & { path?: string; onClose: () => void }) {
  const [error, setError] = useState<MediaFailure>();
  const Icon = kind === 'audio' ? Music : Film;

  // A ref cleanup runs during removal, before the replacement player's ref is attached.
  const attach = useCallback(
    (player: HTMLMediaElement | null) => {
      if (!player) return;
      const controller = new AbortController();
      const releaseSource = () => {
        player.pause();
        player.removeAttribute('src');
        player.load();
      };
      const onError = () => {
        const code = player.error?.code;
        releaseSource();
        void mediaFailure(url, code, controller.signal).then((reason) => {
          if (!controller.signal.aborted) setError(reason);
        });
      };
      player.addEventListener('error', onError, { once: true });
      player.src = url;
      return () => {
        controller.abort();
        player.removeEventListener('error', onError);
        releaseSource();
      };
    },
    [url],
  );

  return (
    <FilePreviewPanel
      label={t(`preview:${kind}_preview`)}
      closeLabel={t('preview:close_file_preview')}
      title={name}
      subtitle={t('preview:file', { v0: name.split('.').at(-1)?.toUpperCase() })}
      icon={<Icon size={19} className="file-preview-icon" aria-hidden="true" />}
      onClose={onClose}
    >
      <div className="file-preview-scroll media-preview-player">
        {error ? (
          <div className="file-preview-error" role="alert">
            <h3>{t('preview:cannot_preview_this_file')}</h3>
            <p>{t(`preview:${kind}_error_${error}`)}</p>
            <Button variant="secondary" onClick={() => setError(undefined)}>
              {t('common:reload')}
            </Button>
          </div>
        ) : kind === 'audio' ? (
          <div className="audio-preview">
            <AudioLines size={56} strokeWidth={1.5} aria-hidden="true" />
            <audio ref={attach} aria-label={name} controls preload="metadata" />
          </div>
        ) : (
          <video ref={attach} aria-label={name} controls playsInline preload="metadata" />
        )}
      </div>
      {path && <FilePathFooter path={path} />}
    </FilePreviewPanel>
  );
}
