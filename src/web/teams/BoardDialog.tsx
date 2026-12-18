import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '../components/ui/button';
import { t } from '../i18n';

export function BoardDialog({
  title,
  children,
  onClose,
  busy,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="team-board-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.target !== event.currentTarget || busy) return;
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        // Desktop readers are non-modal. Let nested modal previews handle their own Escape.
        const panel = event.currentTarget.querySelector<HTMLDialogElement>(
          'dialog[open]:not(:modal)',
        );
        if (panel && !event.currentTarget.querySelector('dialog:modal, [popover]:popover-open')) {
          event.preventDefault();
          panel.requestClose();
        }
      }}
    >
      <div className="tb-bar">
        <h2 id={heading}>{title}</h2>
        <Button
          disabled={busy}
          size="icon"
          variant="ghost"
          aria-label={t('common:close')}
          onClick={onClose}
        >
          <X size={18} />
        </Button>
      </div>
      {children}
    </dialog>
  );
}
