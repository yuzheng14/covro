import { ArrowUpCircle } from 'lucide-react';
import { t } from '../i18n';
import { ControlHint } from './ControlHint';
import { Button } from './ui/button';

export function UpdateShortcut({
  appVersion,
  updateAvailable,
  updating,
  onUpdates,
  compact = false,
}: {
  appVersion?: string;
  updateAvailable: boolean;
  updating: boolean;
  onUpdates: () => void;
  compact?: boolean;
}) {
  const status = updating
    ? t('sidebar:updating')
    : updateAvailable
      ? t('sidebar:update_available')
      : t('sidebar:version_and_updates');
  return (
    <ControlHint
      asChild
      side={compact ? 'right' : 'bottom'}
      align="start"
      content={`Covro ${appVersion ?? ''} · ${status}`}
    >
      <Button
        type="button"
        variant="ghost"
        size={compact ? 'icon' : 'sm'}
        className={compact ? 'navigation-update' : 'brand-name covro-brand-button'}
        aria-label={t('common:covro_updates')}
        aria-haspopup="dialog"
        data-update-available={updateAvailable || updating}
        onClick={onUpdates}
      >
        {!compact && 'Covro'}
        <ArrowUpCircle size={compact ? 18 : 13} aria-hidden="true" />
      </Button>
    </ControlHint>
  );
}
