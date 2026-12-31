import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, Copy, File, Folder } from 'lucide-react';
import { useCopyText } from '../hooks/useCopyText';
import { t } from '../i18n';
import { audioContentType } from '../../shared/file-preview';
import { displayFilePath, localPreviewUrl } from '../lib/local-files';
import { pathDownload, type DownloadSource } from '../lib/preview-download';
import { useFilePreview } from './FilePreviewProvider';
import { PreviewDownload } from './PreviewDownload';
import { Button } from './ui/button';

/** Keep the primary preview action intact. Path-only files use their name as the trigger. */
export function FilePath({
  path,
  label,
  children,
  download,
}: {
  path: string;
  label?: ReactNode;
  children?: ReactNode;
  download?: DownloadSource | null;
}) {
  const { cwd, threadId } = useFilePreview();
  const id = useId();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const [trigger, setTrigger] = useState<HTMLElement>();
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);
  const name = path.split(/[\\/]/).filter(Boolean).at(-1) || path;
  const PathIcon = path.endsWith('/') ? Folder : File;
  const { text, unresolved } = displayFilePath(path, cwd);
  useEffect(() => () => clearTimeout(hide.current), []);
  useEffect(() => {
    const reader = trigger?.closest<HTMLElement>('.file-preview-scroll, .conversation-scroll');
    if (!reader || !trigger) return;
    // A native dialog can return focus during React's unmount, before synthetic
    // focus events resume. Watch only the activated link and its reading area.
    const observer = new ResizeObserver(() => {
      if (document.activeElement !== trigger) return;
      const area = reader.getBoundingClientRect();
      const link = trigger.getBoundingClientRect();
      if (link.bottom <= area.top || link.top >= area.bottom)
        reader.scrollTop += link.top - area.top - Math.max(0, (area.height - link.height) / 2);
    });
    const restore = () => {
      observer.disconnect();
      observer.observe(reader);
    };
    trigger.addEventListener('focus', restore);
    if (document.activeElement === trigger) restore();
    return () => {
      trigger.removeEventListener('focus', restore);
      observer.disconnect();
    };
  }, [trigger]);

  return (
    <span
      className="file-path"
      // Opening a side panel can slide another link under a stationary pointer.
      // Only an intentional mouse movement should open its path popover.
      onPointerEnter={() => clearTimeout(hide.current)}
      onPointerMove={(event) => {
        if (!open && event.pointerType === 'mouse' && !event.buttons) setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'mouse') return;
        const anchor = event.currentTarget;
        hide.current = setTimeout(() => {
          if (!anchor.matches(':focus-within')) setOpen(false);
        }, 250);
      }}
      onClick={(event) => {
        // A preview trigger keeps its own click action, even on older webviews.
        const link = (event.target as Element).closest<HTMLElement>(
          'a.local-file-link, a.local-image-link, button.local-image-open',
        );
        if (!link) return;
        // A tap in WebKit may leave the scroll container focused when the dialog opens.
        link.focus({ preventScroll: true });
        setTrigger(link);
        close();
      }}
      onFocus={(event) => {
        // A restored focus must not open another layer that consumes the next Escape.
        if (event.relatedTarget?.matches('.preview-dismiss')) setTrigger(event.target);
        else if (event.target !== trigger && event.target.matches(':focus-visible')) setOpen(true);
      }}
      onBlur={(event) => {
        if (!event.relatedTarget?.matches('.preview-dismiss')) setTrigger(undefined);
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {children}
      <button
        type="button"
        className={children ? 'file-path-toggle' : 'local-file-link file-path-name'}
        aria-label={children ? t('preview:show_file_path', { v0: name }) : undefined}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(true)}
      >
        {children ? (
          <Folder size={15} aria-hidden="true" />
        ) : (
          <>
            <PathIcon size={15} aria-hidden="true" />
            {label ?? name}
          </>
        )}
      </button>
      {open && (
        <PathPopover
          key={JSON.stringify([threadId, path, text])}
          id={id}
          text={text}
          download={download === undefined ? pathDownload(threadId, path) : download}
          unresolved={unresolved}
          onClose={close}
        />
      )}
    </span>
  );
}

/** Codex attachments are literal paths. Preserve #, % and ? in their filenames. */
export function LocalAttachment({ path, label }: { path: string; label?: string }) {
  const { threadId, open } = useFilePreview();
  return (
    <FilePath path={path} label={label}>
      {threadId && audioContentType(path) && (
        <a
          className="local-file-link"
          href={localPreviewUrl(threadId, path)}
          onClick={(event) => {
            event.preventDefault();
            open(path, event.currentTarget.closest('.file-preview-scroll')?.scrollTop);
          }}
        >
          {label || path.split(/[\\/]/).at(-1)}
        </a>
      )}
    </FilePath>
  );
}

export function FilePathFooter({
  path,
  download,
}: {
  path: string;
  download: DownloadSource | null;
}) {
  const { cwd } = useFilePreview();
  return (
    <footer className="file-preview-path">
      <FilePath
        path={path}
        download={download}
        label={<bdi dir="ltr">{displayFilePath(path, cwd).text}</bdi>}
      />
    </footer>
  );
}

function PathPopover({
  id,
  text,
  download,
  unresolved,
  onClose,
}: {
  id: string;
  text: string;
  download?: DownloadSource | null;
  unresolved: boolean;
  onClose: () => void;
}) {
  const panel = useRef<HTMLSpanElement>(null);
  const value = useRef<HTMLSpanElement>(null);
  const { feedback, copy } = useCopyText();
  const native =
    typeof HTMLElement.prototype.showPopover === 'function' &&
    typeof HTMLElement.prototype.hidePopover === 'function';

  useLayoutEffect(() => {
    const popup = panel.current!;
    const anchor = popup.parentElement!;
    if (native) popup.showPopover();
    function outside(event: PointerEvent) {
      if (!anchor.contains(event.target as Node)) onClose();
    }
    function position() {
      const rect = anchor.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? innerWidth;
      const height = viewport?.height ?? innerHeight;
      if (rect.bottom < top || rect.top > top + height) {
        onClose();
        return;
      }
      popup.style.maxWidth = `${width - 24}px`;
      const path = value.current;
      if (path) path.tabIndex = path.scrollHeight > path.clientHeight ? 0 : -1;
      const x = Math.max(left + 12, Math.min(rect.left, left + width - popup.offsetWidth - 12));
      const above = rect.top - popup.offsetHeight - 5;
      const y =
        above >= top + 8 ? above : Math.min(rect.bottom + 5, top + height - popup.offsetHeight - 8);
      popup.style.left = `${x}px`;
      popup.style.top = `${Math.max(top + 8, y)}px`;
    }
    // Escape dismisses this layer first, including inside a modal file reader.
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      if (popup.contains(document.activeElement)) {
        const trigger = anchor.querySelector<HTMLElement>('a, button');
        trigger?.focus({ preventScroll: true });
      }
      onClose();
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    // Workspace breakpoints can reflow the reply after the window resize event.
    const container = anchor.closest('.conversation-content, .file-preview');
    if (container) observer.observe(container);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position);
    document.addEventListener('keydown', escape, true);
    if (!native) document.addEventListener('pointerdown', outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [native, onClose]);

  useLayoutEffect(() => {
    const path = value.current;
    if (feedback !== 'failed' || !path) return;
    path.focus({ preventScroll: true });
    window.getSelection()?.selectAllChildren(path);
  }, [feedback]);

  return (
    <span
      id={id}
      ref={panel}
      className="file-path-popover"
      data-download={download ? '' : undefined}
      popover={native ? 'auto' : undefined}
      role="group"
      aria-label={t('preview:file_path')}
      onBeforeToggle={(event) => {
        if (event.newState === 'closed') onClose();
      }}
    >
      <span className="file-path-actions">
        <Button
          size="icon"
          variant="ghost"
          title={t('preview:copy_path')}
          aria-label={t('preview:copy_path')}
          aria-describedby={id + '-value'}
          onClick={() => void copy(text)}
        >
          {feedback === 'copied' ? (
            <Check size={16} aria-hidden="true" color="var(--accent)" />
          ) : (
            <Copy size={16} aria-hidden="true" />
          )}
          <span className="file-path-action-label">{t('preview:copy_path')}</span>
        </Button>
        {download && (
          <PreviewDownload source={download} describedBy={id + '-value'}>
            <span className="file-path-action-label">{t('preview:download')}</span>
          </PreviewDownload>
        )}
      </span>
      <span
        id={id + '-value'}
        ref={value}
        className="file-path-value"
        dir="ltr"
        tabIndex={-1}
        onPointerDown={(event) => {
          // Start a fresh mouse selection instead of dragging the highlighted path out.
          if (event.pointerType !== 'mouse' || event.button !== 0 || event.shiftKey) return;
          const selection = window.getSelection();
          if (
            selection &&
            !selection.isCollapsed &&
            event.currentTarget.contains(selection.getRangeAt(0).commonAncestorContainer)
          )
            selection.removeAllRanges();
        }}
      >
        {text.split(/([\\/])/).map((part, index) => (
          <Fragment key={index}>
            {part}
            {index % 2 === 1 && <wbr />}
          </Fragment>
        ))}
      </span>
      <span role="status" className="file-path-note">
        {feedback === 'copied' && <span className="sr-only">{t('common:copied')}</span>}
        {feedback === 'failed'
          ? t('preview:path_copy_failed')
          : unresolved
            ? t('preview:unresolved_path')
            : null}
      </span>
    </span>
  );
}
