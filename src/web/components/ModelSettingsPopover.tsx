import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { Icon } from './Icon';
import { ControlHint } from './ControlHint';

/** Native light dismissal and focus restoration, with room for the nested Select portals. */
export function ModelSettingsPopover({
  summary,
  description,
  children,
  scope,
  disabled,
  onClose,
}: {
  summary: ReactNode;
  description: ReactNode;
  children: ReactNode;
  scope: string;
  disabled: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    panel.current?.hidePopover();
  }, [scope, disabled]);
  useEffect(() => {
    if (!open) return;
    function position() {
      const anchor = trigger.current?.getBoundingClientRect();
      const popup = panel.current;
      if (!anchor || !popup) return;
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const availableWidth = viewport?.width ?? innerWidth;
      const height = viewport?.height ?? innerHeight;
      const aboveEdge = Math.min(anchor.top - 8, top + height - 12);
      const belowEdge = Math.max(anchor.bottom + 8, top + 12);
      const above = aboveEdge - top - 12;
      const below = top + height - belowEdge - 12;
      const useAbove = above >= Math.min(240, below);
      const space = Math.max(0, useAbove ? above : below);
      const compact = space < 350 && availableWidth >= 560;
      const width = Math.min(compact ? 540 : 300, availableWidth - 24);
      popup.toggleAttribute('data-compact', compact);
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(left + 12, Math.min(anchor.left, left + availableWidth - width - 12))}px`;
      popup.style.maxHeight = `${space}px`;
      popup.style.setProperty('--model-settings-height', popup.style.maxHeight);
      popup.style.top = useAbove ? 'auto' : `${belowEdge}px`;
      popup.style.bottom = useAbove ? `${innerHeight - aboveEdge}px` : 'auto';
    }
    position();
    // The sidebar may change the main column after the window's resize event.
    const observer = new ResizeObserver(position);
    const button = trigger.current;
    for (const element of [button, button?.closest('.composer-box'), button?.closest('main')]) {
      if (element) observer.observe(element);
    }
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
    };
  }, [open]);
  return (
    <>
      <ControlHint
        content={description}
        suppressed={open}
        className="settings-model-summary"
        tooltipClassName="settings-model-tooltip"
      >
        <button
          ref={trigger}
          type="button"
          className="settings-choice settings-model-toggle"
          aria-label={t('settings:model_settings')}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={id}
          disabled={disabled}
          popoverTarget={id}
        >
          {summary}
          <Icon name="down" size={13} />
        </button>
      </ControlHint>
      {createPortal(
        <div
          ref={panel}
          id={id}
          popover="auto"
          role="dialog"
          aria-label={t('settings:model_settings')}
          className="model-settings-popover"
          onBeforeToggle={(event) => {
            setOpen(event.newState === 'open');
            if (event.newState === 'closed') onClose();
          }}
        >
          <div className="model-settings-heading">
            <strong>{t('settings:model_settings')}</strong>
            <button
              type="button"
              aria-label={t('settings:close_model_settings')}
              onClick={() => {
                panel.current?.hidePopover();
                trigger.current?.focus();
              }}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className="model-settings-content">{children}</div>
        </div>,
        document.body,
      )}
    </>
  );
}
