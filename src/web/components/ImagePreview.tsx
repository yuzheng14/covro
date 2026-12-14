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
import { emptyImageState, LocalImageCache, type ImageState } from '../lib/local-image-cache';
import { Button } from './ui/button';
import { ControlHint } from './ControlHint';
import { Icon } from './Icon';
import { Maximize2, Minus, Plus, RotateCw } from 'lucide-react';
import './image-viewer.css';
import { useFilePreview } from './FilePreviewProvider';

type ImageSource = { path: string; url?: never } | { url: string; path?: never };
type ImageTarget = ImageSource & {
  label: string;
};
export const ImagePreviewEpoch = createContext<string | undefined>(undefined);

const ImageContext = createContext<{
  threadId?: string;
  cache?: LocalImageCache;
  open: (target: ImageTarget) => void;
}>({ open: () => {} });

export function ImagePreviewProvider(props: { threadId?: string; children: ReactNode }) {
  return <ScopedImagePreviewProvider key={props.threadId} {...props} />;
}

function ScopedImagePreviewProvider({
  threadId,
  children,
}: {
  threadId?: string;
  children: ReactNode;
}) {
  const [target, setTarget] = useState<ImageTarget>();
  const { closeMedia } = useFilePreview();
  const epoch = useContext(ImagePreviewEpoch);
  const cache = useMemo(
    () => (threadId ? new LocalImageCache(threadId) : undefined),
    [threadId, epoch],
  );
  useEffect(() => setTarget(undefined), [epoch]);
  useEffect(() => () => cache?.clear(), [cache]);
  const context = useMemo(
    () => ({
      threadId,
      cache,
      open: (image: ImageTarget) => {
        // The image dialog is independent of the file panel. Stop media but keep a parent document open.
        closeMedia();
        setTarget(image);
      },
    }),
    [threadId, cache, closeMedia],
  );
  return (
    <ImageContext value={context}>
      {children}
      {target && (target.url || threadId) && (
        <ImagePreviewDialog
          key={target.url || target.path}
          target={target}
          onClose={() => setTarget(undefined)}
        />
      )}
    </ImageContext>
  );
}

export function useImagePreview() {
  return useContext(ImageContext);
}

function useImage({ path, url: remoteUrl }: ImageSource) {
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
  const [state, setState] = useState<ImageState>(() => ({ src: remoteUrl }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (remoteUrl) {
      setState({ src: remoteUrl });
      return;
    }
    if (cache && path) void cache.load(path);
  }, [cache, path, remoteUrl, attempt]);
  const image = remoteUrl ? state : local;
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
      const error = remoteUrl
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
  source: ImageSource;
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
              onClick={() => open({ ...source, label })}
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

function ImagePreviewDialog({ target, onClose }: { target: ImageTarget; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const image = useImage(target);
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [bounds, setBounds] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setBounds({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fit =
    natural.width && bounds.width
      ? Math.min(1, bounds.width / natural.width, bounds.height / natural.height)
      : 0;
  const loaded = Boolean(image.src && !image.error && fit);
  const center = useRef<{ x: number; y: number } | undefined>(undefined);
  function changeZoom(next: number) {
    const node = viewport.current;
    const value = Math.max(0.5, Math.min(4, next));
    if (!node || value === zoom) return;
    // Keep the same part of a panned image under the center of the viewport.
    center.current = {
      x: (node.scrollLeft + node.clientWidth / 2) / node.scrollWidth,
      y: (node.scrollTop + node.clientHeight / 2) / node.scrollHeight,
    };
    setZoom(value);
  }
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || !center.current) return;
    node.scrollLeft = center.current.x * node.scrollWidth - node.clientWidth / 2;
    node.scrollTop = center.current.y * node.scrollHeight - node.clientHeight / 2;
    center.current = undefined;
  }, [zoom]);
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
      <div className="image-preview-heading">
        <h2>{target.label}</h2>
        {loaded && (
          <span className="image-size">
            {natural.width} × {natural.height}
          </span>
        )}
        <Button
          autoFocus
          variant="ghost"
          size="icon"
          aria-label={t('preview:close_image_preview')}
          onClick={onClose}
        >
          <Icon name="close" size={19} />
        </Button>
      </div>
      <div
        className="image-preview-viewport"
        ref={viewport}
        tabIndex={0}
        aria-label={t('preview:image_viewing_area')}
      >
        {image.error ? (
          <ImageError
            error={displayMessage(image.error)}
            path={target.url ?? target.path}
            retry={image.retry}
            url={target.url}
          />
        ) : image.src ? (
          <div className="image-preview-canvas">
            <img
              src={image.src}
              referrerPolicy={target.url ? 'no-referrer' : undefined}
              alt={target.label}
              style={
                fit
                  ? { width: natural.width * fit * zoom, height: natural.height * fit * zoom }
                  : { maxWidth: '100%' }
              }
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
          disabled={!loaded || zoom <= 0.5}
          onClick={() => changeZoom(zoom - 0.25)}
        >
          <Minus size={18} aria-hidden="true" />
        </Button>
        <output aria-label={t('preview:image_zoom_level')}>{Math.round(zoom * 100)}%</output>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('preview:zoom_in')}
          disabled={!loaded || zoom >= 4}
          onClick={() => changeZoom(zoom + 0.25)}
        >
          <Plus size={18} aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="sm" disabled={!loaded} onClick={() => changeZoom(1)}>
          {t('preview:fit_to_window')}
        </Button>
        <span className="image-preview-shortcuts">{t('preview:to_zoom_esc_to_close')}</span>
      </div>
      {!image.error && (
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
