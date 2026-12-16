import { t } from '../i18n';
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { Button } from './ui/button';
import './file-reader.css';

export const PreviewBack = createContext<(() => void) | undefined>(undefined);

/** Shared desktop side panel / compact modal, including focus restoration and Escape. */
export function FilePreviewPanel({
  label,
  closeLabel = t('preview:close', { v0: label }),
  title,
  subtitle,
  icon,
  actions,
  onClose,
  children,
}: {
  label: string;
  closeLabel?: string;
  title: string;
  subtitle: string;
  icon: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const back = useContext(PreviewBack);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    const compact = window.matchMedia('(width < 1180px)');
    let nested: HTMLDialogElement | null;
    const updateMode = () => {
      // Reopening the parent would put it above a zoomed image in the top layer.
      nested = element.querySelector<HTMLDialogElement>('dialog:modal');
      if (nested) {
        nested.addEventListener('close', updateMode, { once: true });
        return;
      }
      if (element.open && element.matches(':modal') === compact.matches) return;
      element.close();
      if (compact.matches) element.showModal();
      else element.show();
    };
    updateMode();
    closeButton.current?.focus({ preventScroll: true });
    compact.addEventListener('change', updateMode);
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        !event.defaultPrevented &&
        // Leave Escape to the browser while a native menu is above the side panel.
        !(
          typeof HTMLElement.prototype.showPopover === 'function' &&
          document.querySelector('[popover="auto"]:popover-open')
        ) &&
        !document.querySelector('dialog[open]:modal:not(.file-preview)')
      ) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', escape);
    return () => {
      nested?.removeEventListener('close', updateMode);
      compact.removeEventListener('change', updateMode);
      document.removeEventListener('keydown', escape);
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [onClose]);
  return (
    <dialog
      ref={dialog}
      className="file-preview"
      aria-label={label}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="file-preview-header">
        <Button
          className="preview-dismiss"
          ref={closeButton}
          variant="ghost"
          size="icon"
          aria-label={closeLabel}
          onClick={onClose}
        >
          {!back && <ArrowLeft className="file-preview-back" size={20} />}
          <X className="file-preview-close" size={20} />
        </Button>
        {back && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('preview:previous_document')}
            onClick={back}
          >
            <ArrowLeft size={20} />
          </Button>
        )}
        {icon}
        <div className="file-preview-title">
          <h2>{title}</h2>
          <span>{subtitle}</span>
        </div>
        {actions}
      </header>
      {children}
    </dialog>
  );
}
