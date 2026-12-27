import { t } from '../i18n';
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { PreviewHeader } from './PreviewHeader';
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
      // show()/showModal() focus the first control again, even after the image
      // viewer has already returned focus to its link in this document.
      const focused = document.activeElement;
      element.close();
      if (compact.matches) element.showModal();
      else element.show();
      if (focused instanceof HTMLElement && element.contains(focused))
        focused.focus({ preventScroll: true });
    };
    updateMode();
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
      // A docked reader can close while the user is editing or opening a different link.
      const focused = document.activeElement;
      element.close();
      if (
        (focused === document.body || element.contains(focused)) &&
        trigger instanceof HTMLElement &&
        trigger.isConnected
      )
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
      <PreviewHeader
        className="file-preview-header"
        title={title}
        subtitle={subtitle}
        icon={icon}
        actions={actions}
        closeLabel={closeLabel}
        onClose={onClose}
        onBack={back}
      />
      {children}
    </dialog>
  );
}
