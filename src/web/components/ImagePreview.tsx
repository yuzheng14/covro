import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  emptyImageState,
  ImageMemory,
  LocalImageCache,
  type ImageState,
} from '../lib/local-image-cache';
import { Button } from './ui/button';
import { ControlHint } from './ControlHint';
import { Image as ImageIcon } from 'lucide-react';
import type { ImageAttachment } from '../lib/preview-download';
import { PreviewDownload } from './PreviewDownload';
import { PreviewHeader } from './PreviewHeader';
import { Maximize2, Minus, Plus, RotateCw } from 'lucide-react';
import { maxZoom, minZoom, useImageViewport } from '../hooks/useImageViewport';
import './image-viewer.css';
import { useFilePreview } from './FilePreviewProvider';

type LinkedImage = { path: string; url?: never } | { url: string; path?: never };
type ImageSource =
  | (LinkedImage & { dataUrl?: never })
  | ({ dataUrl: string; path?: never; url?: never } & ImageAttachment);
type ImageTarget = ImageSource & {
  label: string;
};
export const ImagePreviewEpoch = createContext<string | undefined>(undefined);

const ImageContext = createContext<{
  threadId?: string;
  cache?: LocalImageCache;
  open: (target: ImageTarget, trigger: HTMLElement) => void;
}>({ open: () => {} });

export function ImagePreviewProvider({
  threadId,
  children,
  retainOnSwitch = false,
}: {
  threadId?: string;
  children: ReactNode;
  retainOnSwitch?: boolean;
}) {
  const epoch = useContext(ImagePreviewEpoch);
  const scope = retainOnSwitch ? undefined : threadId;
  const memory = useMemo(() => new ImageMemory(), [epoch, scope]);
  useEffect(() => () => memory.clear(), [memory]);
  const cache = useMemo(
    () => (threadId ? new LocalImageCache(threadId, memory) : undefined),
    [threadId, memory],
  );
  return (
    <ScopedImagePreviewProvider
      key={JSON.stringify([threadId, epoch])}
      threadId={threadId}
      cache={cache}
    >
      {children}
    </ScopedImagePreviewProvider>
  );
}

function ScopedImagePreviewProvider({
  threadId,
  children,
  cache,
}: {
  threadId?: string;
  children: ReactNode;
  cache?: LocalImageCache;
}) {
  const [target, setTarget] = useState<ImageTarget & { trigger: HTMLElement }>();
  const { closeMedia } = useFilePreview();
  const context = useMemo(
    () => ({
      threadId,
      cache,
      open: (image: ImageTarget, trigger: HTMLElement) => {
        // The image dialog is independent of the file panel. Stop media but keep a parent document open.
        closeMedia();
        // WebKit can leave focus on the page body when a thumbnail is tapped.
        setTarget({ ...image, trigger });
      },
    }),
    [threadId, cache, closeMedia],
  );
  return (
    <ImageContext value={context}>
      {children}
      {target && (target.url || target.dataUrl || threadId) && (
        <ImagePreviewDialog
          key={target.url ?? target.path ?? target.label}
          target={target}
          trigger={target.trigger}
          onClose={() => setTarget(undefined)}
        />
      )}
    </ImageContext>
  );
}

export function useImagePreview() {
  return useContext(ImageContext);
}

function useImage({ path, url, dataUrl }: ImageSource) {
  const direct = dataUrl ?? url;
  const { cache } = useImagePreview();
  const subscribe = useCallback(
    (listener: () => void) => (cache && path ? cache.subscribe(path, listener) : () => {}),
    [cache, path],
  );
  const snapshot = useCallback(
    () => (cache && path ? cache.snapshot(path) : emptyImageState),
    [cache, path],
  );
  const local = useSyncExternalStore(subscribe, snapshot, () => emptyImageState);
  const [state, setState] = useState<ImageState>(() => ({ src: direct }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (direct) {
      setState({ src: direct });
      return;
    }
    if (cache && path) void cache.load(path);
  }, [cache, path, direct, attempt]);
  const image = direct ? state : local;
  return {
    ...image,
    retry: () => {
      if (cache && path) {
        void cache.load(path, true);
        return;
      }
      setState({});
      setAttempt((value) => value + 1);
    },
    fail: () => {
      const error = url
        ? t('preview:image_failed_to_load_it_may_have_expired')
        : t('preview:cannot_decode_image_the_file_may_be_damaged');
      if (cache && path) cache.fail(path, image.src, error);
      else setState({ error });
    },
  };
}

function ImageError({
  error,
  path,
  retry,
  url,
}: {
  error: string;
  path: string;
  retry?: () => void;
  url?: string;
}) {
  return (
    <span className="local-image-error" role="alert">
      <span>{displayMessage(error)}</span>
      <code>{path}</code>
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {t('preview:open_original_image')}
        </a>
      )}
      {retry && (
        <button type="button" className="image-retry" onClick={retry}>
          <RotateCw size={15} aria-hidden="true" />
          {t('preview:retry_loading_image')}
        </button>
      )}
    </span>
  );
}

function ReplyImage({
  source,
  alt,
  title,
  interactive = true,
}: {
  source: LinkedImage;
  alt?: string;
  title?: string;
  interactive?: boolean;
}) {
  const { open } = useImagePreview();
  const image = useImage(source);
  const { path, url } = source;
  const label = alt || (path ? path.split('/').at(-1) : undefined) || t('common:image');
  const thumbnail = (
    <>
      <img
        className="local-image-thumbnail"
        src={image.src}
        alt={alt || label}
        referrerPolicy={url ? 'no-referrer' : undefined}
        onError={image.fail}
      />
      <span className="local-image-caption">
        {label}
        {interactive && <Maximize2 size={14} aria-hidden="true" />}
      </span>
    </>
  );
  return (
    <span className="local-image">
      {image.error ? (
        <ImageError
          error={displayMessage(image.error)}
          path={url ?? path}
          retry={interactive ? image.retry : undefined}
          url={interactive ? url : undefined}
        />
      ) : image.src ? (
        interactive ? (
          <ControlHint
            asChild
            content={path ? undefined : title || t('preview:click_to_enlarge_image')}
          >
            <button
              type="button"
              className="local-image-open"
              aria-label={t('common:preview_image', { v0: label })}
              onClick={(event) => open({ ...source, label }, event.currentTarget)}
            >
              {thumbnail}
            </button>
          </ControlHint>
        ) : (
          <ControlHint asChild content={title}>
            <span className="local-image-open">{thumbnail}</span>
          </ControlHint>
        )
      ) : (
        <span className="local-image-loading" role="status">
          {t('preview:loading_image')}
          <code>{url || path}</code>
        </span>
      )}
    </span>
  );
}

type ImageProps = { alt?: string; title?: string; interactive?: boolean };
export function LocalImage({ path, ...props }: ImageProps & { path: string }) {
  return <ReplyImage source={{ path }} {...props} />;
}
export function RemoteImage({ src, ...props }: ImageProps & { src: string }) {
  if (!src)
    return (
      <span className="local-image-error" role="alert">
        {t('preview:image_url_unavailable')}
      </span>
    );
  return <ReplyImage source={{ url: src }} {...props} />;
}

// Bind both deferred and already visible images to their exact message slot.
export const AttachmentHistory = createContext<ImageAttachment['history']>(undefined);
export function AttachmentImage({
  dataUrl,
  label,
  name,
}: {
  dataUrl: string;
  label: string;
  name?: string;
}) {
  const history = useContext(AttachmentHistory);
  const { open } = useImagePreview();
  return (
    <button
      type="button"
      className="attachment-image-open"
      aria-label={t('common:preview_image', { v0: label })}
      onClick={(event) => open({ dataUrl, label, name, history }, event.currentTarget)}
    >
      <img src={dataUrl} alt={label} loading="lazy" />
    </button>
  );
}

function ImagePreviewDialog({
  target,
  trigger,
  onClose,
}: {
  target: ImageTarget;
  trigger: HTMLElement;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useImage(target);
  const { threadId } = useImagePreview();
  const { viewport, natural, setNatural, loaded, zoom, changeZoom, imageStyle, handlers } =
    useImageViewport(image.src);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);
  return (
    <dialog
      ref={dialog}
      className="image-preview-dialog"
      aria-label={t('preview:image_preview')}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || !loaded) return;
        if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          changeZoom(zoom + 0.25);
        } else if (event.key === '-') {
          event.preventDefault();
          changeZoom(zoom - 0.25);
        } else if (event.key === '0') {
          event.preventDefault();
          changeZoom(1);
        }
      }}
    >
      <PreviewHeader
        className="image-preview-heading"
        title={target.label}
        subtitle={
          loaded ? (
            <span className="image-size">
              {natural.width} × {natural.height}
            </span>
          ) : (
            t('common:image')
          )
        }
        icon={<ImageIcon className="file-preview-icon" size={19} aria-hidden="true" />}
        actions={
          loaded &&
          !image.error &&
          (target.path && threadId && image.src && image.etag ? (
            <PreviewDownload
              key={image.src}
              source={{
                kind: 'image',
                path: target.path,
                threadId,
                src: image.src,
                etag: image.etag,
              }}
            />
          ) : target.dataUrl ? (
            <PreviewDownload
              source={{
                kind: 'attachment',
                threadId,
                dataUrl: target.dataUrl,
                name: target.name,
                history: target.history,
              }}
            />
          ) : undefined)
        }
        closeLabel={t('preview:close_image_preview')}
        onClose={onClose}
      />
      <div
        className="image-preview-viewport"
        ref={viewport}
        data-loaded={loaded || undefined}
        {...handlers}
        tabIndex={0}
        aria-label={t('preview:image_viewing_area')}
      >
        {image.error ? (
          <ImageError
            error={displayMessage(image.error)}
            path={target.url ?? target.path ?? target.label}
            retry={image.retry}
            url={target.url}
          />
        ) : image.src ? (
          <div className="image-preview-canvas">
            <img
              src={image.src}
              referrerPolicy={target.url ? 'no-referrer' : undefined}
              alt={target.label}
              style={imageStyle}
              onLoad={(event) =>
                setNatural({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              onError={image.fail}
            />
          </div>
        ) : (
          <span className="local-image-loading" role="status">
            {t('preview:loading_image')}
          </span>
        )}
      </div>
      <div className="image-preview-toolbar" role="group" aria-label={t('preview:image_zoom')}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('preview:zoom_out')}
          disabled={!loaded || zoom <= minZoom}
          onClick={() => changeZoom(zoom - 0.25)}
        >
          <Minus size={18} aria-hidden="true" />
        </Button>
        <output aria-label={t('preview:image_zoom_level')}>{Math.round(zoom * 100)}%</output>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('preview:zoom_in')}
          disabled={!loaded || zoom >= maxZoom}
          onClick={() => changeZoom(zoom + 0.25)}
        >
          <Plus size={18} aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="sm" disabled={!loaded} onClick={() => changeZoom(1)}>
          {t('preview:fit_to_window')}
        </Button>
        <span className="image-preview-shortcuts">{t('preview:to_zoom_esc_to_close')}</span>
      </div>
      {!image.error && !target.dataUrl && (
        <p className="image-preview-path">
          <span>
            {target.url ? t('preview:original_image_link') : t('preview:original_path_2')}
          </span>
          {target.url ? (
            <a href={target.url} target="_blank" rel="noopener noreferrer">
              {t('preview:open_original_image')}
            </a>
          ) : (
            <code dir="ltr">{target.path}</code>
          )}
        </p>
      )}
    </dialog>
  );
}
