import {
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
import { useFilePreview } from './FilePreviewProvider';
import { Button } from './ui/button';

/** Keep the primary preview action intact. Path-only files use their name as the trigger. */
export function FilePath({
  path,
  label,
  children,
}: {
  path: string;
  label?: ReactNode;
  children?: ReactNode;
}) {
  const { cwd } = useFilePreview();
  const id = useId();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);
  const name = path.split(/[\\/]/).filter(Boolean).at(-1) || path;
  const PathIcon = path.endsWith('/') ? Folder : File;
  const { text, unresolved } = displayFilePath(path, cwd);
  useEffect(() => () => clearTimeout(hide.current), []);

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
        if (children && !(event.target as Element).closest('.file-path-toggle, .file-path-popover'))
          close();
      }}
      onFocus={(event) => {
        if (event.target.matches(':focus-visible')) setOpen(true);
      }}
      onBlur={(event) => {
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
        <PathPopover key={text} id={id} text={text} unresolved={unresolved} onClose={close} />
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

export function FilePathFooter({ path }: { path: string }) {
  const { cwd } = useFilePreview();
  return (
    <footer className="file-preview-path">
      <FilePath path={path} label={<bdi dir="ltr">{displayFilePath(path, cwd).text}</bdi>} />
    </footer>
  );
}

function PathPopover({
  id,
  text,
  unresolved,
  onClose,
}: {
  id: string;
  text: string;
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
      popover={native ? 'auto' : undefined}
      role="group"
      aria-label={t('preview:file_path')}
      onBeforeToggle={(event) => {
        if (event.newState === 'closed') onClose();
      }}
    >
      <Button
        size="icon"
        variant="ghost"
        aria-label={t('preview:copy_path')}
        aria-describedby={id + '-value'}
        onClick={() => void copy(text)}
      >
        {feedback === 'copied' ? (
          <Check size={16} aria-hidden="true" color="var(--accent)" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
      </Button>
      <span id={id + '-value'} ref={value} className="file-path-value" dir="ltr" tabIndex={-1}>
        {text}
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
