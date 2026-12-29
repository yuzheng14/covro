import { checkSessionResponse } from '../lib/login-session';
import { useCallback, useState } from 'react';
import './media-player.css';
import { AudioLines, Film, Music } from 'lucide-react';
import { audioContentType, mediaErrorHeader, mediaProbeReason } from '../../shared/file-preview';
import { t } from '../i18n';
import type { resources } from '../i18n/resources';
import { localPreviewUrl } from '../lib/local-files';
import { mediaView } from '../lib/preview-download';
import { FilePathFooter } from './FilePath';
import { FilePreviewPanel } from './FilePreviewPanel';
import { PreviewDownload } from './PreviewDownload';
import { Button } from './ui/button';

export type MediaSource = { kind: 'audio' | 'video'; url: string; name: string };
type MediaFailure = Extract<
  keyof typeof resources.en.preview,
  `${MediaSource['kind'] | 'media'}_error_${string}`
>;

async function mediaFailure(
  { kind, url, path }: Pick<MediaSource, 'kind' | 'url'> & { path?: string },
  code: number | undefined,
  signal: AbortSignal,
): Promise<MediaFailure> {
  if (url.startsWith('blob:')) return 'media_error_draft';
  // MediaError cannot distinguish an HTTP access failure from an unsupported source.
  // Check just the headers after failure; successful playback only uses native media requests.
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      // A login redirect may point outside the gateway. Never follow it with a probe.
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    checkSessionResponse(response.status);
    if (response.status === 401 || response.type === 'opaqueredirect') return 'media_error_auth';
    // History uses opaque attachment IDs. A 404 deliberately hides ownership and file state.
    if (response.status === 404) return path ? `${kind}_error_missing` : 'media_error_attachment';
    if (path) {
      const reason = mediaProbeReason(
        kind,
        response.status,
        response.headers.get(mediaErrorHeader),
      );
      if (reason) return `media_error_${reason}`;
    }
    if (response.status === 403) return `${kind}_error_access`;
    if (response.status >= 500) return 'media_error_server';
    const undecodable =
      code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED;
    if (
      response.status === 415 ||
      (response.ok && (undecodable || response.headers.get('content-length') === '0'))
    )
      return `${kind}_error_unsupported`;
  } catch {
    // A failed status check leaves the network/read error as the fallback.
  }
  return `${kind}_error_network`;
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
  const [view, setView] = useState(mediaView);
  const url = localPreviewUrl(threadId, path, previewEpoch) + '&view=' + view;
  const name = path.split(/[\\/]/).at(-1) ?? path;

  return (
    <AttachmentPreview
      kind={kind}
      url={url}
      name={name}
      path={path}
      onRetry={() => setView(mediaView())}
      onClose={onClose}
    />
  );
}

export function AttachmentPreview({
  kind,
  url,
  name,
  path,
  onRetry,
  onClose,
}: MediaSource & { path?: string; onRetry?: () => void; onClose: () => void }) {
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
        void mediaFailure({ kind, url, path }, code, controller.signal).then((reason) => {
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
    [kind, url, path],
  );

  const [duration, setDuration] = useState<string>();
  const format = name.split('.').at(-1)?.toUpperCase();
  const source = path
    ? t('preview:file', { v0: format })
    : t(url.startsWith('blob:') ? 'preview:draft_media' : 'preview:session_media', { v0: format });
  function updateDuration({ currentTarget }: { currentTarget: HTMLMediaElement }) {
    const seconds = Math.round(currentTarget.duration);
    if (!Number.isFinite(seconds)) {
      setDuration(undefined);
      return;
    }
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const prefix = hours ? `${hours}:${String(minutes).padStart(2, '0')}` : minutes;
    setDuration(`${prefix}:${String(seconds % 60).padStart(2, '0')}`);
  }

  const download =
    !error || error.endsWith('_unsupported') ? { kind: 'media' as const, url, name } : null;
  return (
    <FilePreviewPanel
      label={t(`preview:${kind}_preview`)}
      closeLabel={t('preview:close_file_preview')}
      title={name}
      subtitle={duration && !error ? `${source} · ${duration}` : source}
      icon={<Icon size={19} className="file-preview-icon" aria-hidden="true" />}
      onClose={onClose}
      actions={download && <PreviewDownload key={url} source={download} />}
    >
      <div className="file-preview-scroll media-preview-player">
        {error ? (
          <div className="file-preview-error" role="alert">
            <h3>{t('preview:cannot_preview_this_file')}</h3>
            <p>{t(`preview:${error}`)}</p>
            <Button
              variant="secondary"
              onClick={() => {
                onRetry?.();
                setError(undefined);
              }}
            >
              {t('common:reload')}
            </Button>
          </div>
        ) : kind === 'audio' ? (
          <div className="audio-preview">
            <AudioLines size={48} strokeWidth={1.5} aria-hidden="true" />
            <audio
              onDurationChange={updateDuration}
              ref={attach}
              aria-label={name}
              controls
              preload="metadata"
            />
          </div>
        ) : (
          <video
            onDurationChange={updateDuration}
            ref={attach}
            aria-label={name}
            controls
            playsInline
            preload="metadata"
          />
        )}
      </div>
      {path && <FilePathFooter path={path} download={download} />}
    </FilePreviewPanel>
  );
}
