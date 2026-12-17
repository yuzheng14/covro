import { t } from '../i18n';
import type { RunStatus } from '../../shared/types';
import { cn } from '../lib/utils';
import { Icon } from './Icon';

export const waitingIcons = { waitingApproval: 'shieldPending', waitingInput: 'chat' } as const;

export const runStatusLabels: Record<RunStatus, string> = {
  get idle() {
    return t('conversation:ready');
  },
  get running() {
    return t('common:running');
  },
  get waitingApproval() {
    return t('conversation:awaiting_approval');
  },
  get waitingInput() {
    return t('conversation:awaiting_answer');
  },
  get completed() {
    return t('common:completed');
  },
  get failed() {
    return t('common:failed');
  },
  get interrupted() {
    return t('common:interrupted');
  },
  get unknown() {
    return t('conversation:status_needs_checking');
  },
};
export function isActive(status?: RunStatus) {
  return status === 'running' || status === 'waitingApproval' || status === 'waitingInput';
}
export function Status({
  status,
  offline = false,
  onClick,
  label,
}: {
  status: RunStatus;
  offline?: boolean;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  label?: string;
}) {
  const className = cn('status', `status-${status}`);
  const content = (
    <>
      {status === 'waitingApproval' || status === 'waitingInput' ? (
        <Icon name={waitingIcons[status]} size={15} />
      ) : (
        <span className="status-dot" />
      )}
      <span className="status-label">
        {offline && isActive(status) ? t('common:last_known') : ''}
        {label ?? runStatusLabels[status]}
      </span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={cn(className, 'status-trigger')}
      aria-haspopup="dialog"
      onClick={onClick}
    >
      {content}
    </button>
  ) : (
    <span className={className}>{content}</span>
  );
}
