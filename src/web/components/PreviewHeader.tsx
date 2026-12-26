import type { ReactNode } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { t } from '../i18n';
import { Button } from './ui/button';

export function PreviewHeader({
  className,
  title,
  subtitle,
  icon,
  actions,
  closeLabel,
  onClose,
  onBack,
}: {
  className: string;
  title: string;
  subtitle: ReactNode;
  icon: ReactNode;
  actions?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  onBack?: () => void;
}) {
  return (
    <header className={`preview-header ${className}`}>
      <Button
        autoFocus
        className="preview-dismiss"
        variant="ghost"
        size="icon"
        aria-label={closeLabel}
        aria-keyshortcuts="Escape"
        title={t('preview:close_shortcut', { v0: closeLabel })}
        onClick={onClose}
      >
        <X size={20} />
      </Button>
      {onBack ? (
        <Button
          variant="ghost"
          size="icon"
          className="preview-previous"
          aria-label={t('preview:previous_document')}
          onClick={onBack}
        >
          <ArrowLeft size={20} />
        </Button>
      ) : (
        icon
      )}
      <div className="file-preview-title">
        <h2 title={title}>{title}</h2>
        <span>{subtitle}</span>
      </div>
      {actions}
    </header>
  );
}
