import { AudioLines, Check, FileVideo, Play, RotateCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MediaAttachment } from '../../shared/attachments';
import { displayMessage, t } from '../i18n';
import type { DraftMedia } from '../lib/media-attachments';
import { useFilePreview } from './FilePreviewProvider';
import './media-attachments.css';

function MediaIcon({ kind }: { kind: MediaAttachment['kind'] }) {
  const Icon = kind === 'audio' ? AudioLines : FileVideo;
  return <Icon size={17} strokeWidth={1.75} aria-hidden="true" />;
}

export function MessageMedia({ item, pending }: { item: MediaAttachment; pending: boolean }) {
  const { threadId, openAttachment } = useFilePreview();
  const { name, id, kind } = item;
  return (
    <button
      type="button"
      className="message-media"
      title={name}
      disabled={!threadId || pending}
      onClick={() => {
        if (threadId)
          openAttachment({
            name,
            kind,
            url:
              '/api/threads/' +
              encodeURIComponent(threadId) +
              '/attachments/' +
              encodeURIComponent(id),
          });
      }}
    >
      <MediaIcon kind={kind} />
      <bdi>{name}</bdi>
      {!pending && <Play size={14} aria-label={t(`preview:${kind}_preview`)} />}
    </button>
  );
}

// Only mounted draft chips inspect metadata. History never downloads media until opened.
export function DraftMediaChip({
  item,
  locked,
  onRetry,
  onRemove,
}: {
  item: DraftMedia;
  locked: boolean;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const { openAttachment, releaseAttachment } = useFilePreview();
  const { kind, file, state, error, progress } = item;
  const name = file.name;
  const [duration, setDuration] = useState<string>();
  const [url, setUrl] = useState('');
  useEffect(() => {
    const source = URL.createObjectURL(file);
    setUrl(source);
    const player = document.createElement(kind);
    player.preload = 'metadata';
    player.onloadedmetadata = () => {
      const seconds = Math.round(player.duration);
      if (Number.isFinite(seconds))
        setDuration(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
    };
    player.src = source;
    return () => {
      player.onloadedmetadata = null;
      player.removeAttribute('src');
      player.load();
      releaseAttachment(source);
      URL.revokeObjectURL(source);
    };
  }, [file, kind, releaseAttachment]);
  const uploading = state === 'uploading';
  const ready = state === 'ready';
  const label = t(
    ready
      ? 'composer:media_ready'
      : uploading
        ? 'composer:media_uploading'
        : state === 'checking'
          ? 'composer:media_checking'
          : 'composer:media_failed',
    { v0: progress },
  );
  return (
    <li className="draft-media" data-state={state}>
      <button
        type="button"
        className="draft-media-preview"
        title={name}
        aria-label={t(`preview:${kind}_preview`) + ' · ' + name}
        disabled={!url}
        onClick={() => openAttachment({ name, kind, url })}
      >
        <MediaIcon kind={kind} />
        <bdi>{name}</bdi>
        {ready && <Check size={14} aria-hidden="true" />}
        {ready && duration && <span>{duration}</span>}
      </button>
      <span role="status" className={ready && duration ? 'sr-only' : 'media-status'}>
        {label}
      </span>
      {uploading && <progress max={100} value={progress} aria-label={label} />}
      {state === 'failed' && (
        <button type="button" disabled={locked} className="media-retry" onClick={onRetry}>
          <RotateCw size={14} aria-hidden="true" />
          {t('composer:retry_upload')}
        </button>
      )}
      <button
        type="button"
        disabled={locked}
        aria-label={t(uploading ? 'composer:cancel_upload' : 'composer:remove_media', { v0: name })}
        onClick={onRemove}
      >
        <X size={15} aria-hidden="true" />
      </button>
      {error && (
        <span className="media-reason" role="alert">
          {displayMessage(error)}
        </span>
      )}
    </li>
  );
}
