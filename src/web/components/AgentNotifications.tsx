import { t } from '../i18n';
import type { BrowserNotifications } from '../hooks/useBrowserNotifications';
import { ArrowUpRight } from 'lucide-react';
import './session-notifications.css';
import { Icon } from './Icon';
import { Button } from './ui/button';

export function AgentNotifications({ notifications }: { notifications: BrowserNotifications }) {
  return (
    <div className="agent-notifications" aria-live="polite" aria-relevant="additions">
      {notifications.agentNotifications.map((notification) => (
        <div className="agent-notification" key={notification.id}>
          <div className="agent-notification-content">
            <button
              className="agent-notification-source"
              type="button"
              onClick={() => notifications.openAgentNotification(notification)}
            >
              <span className="sr-only">{t('notifications:open_source_session')}</span>
              <span dir="auto">
                {notification.projectName ?? t('common:unassigned')} ·{' '}
                {notification.threadTitle || notification.threadId.slice(-8)}
              </span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
            <strong>{notification.title}</strong>
            <p>{notification.message}</p>
          </div>
          <div className="agent-notification-actions">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common:close')}
              onClick={() => notifications.dismissAgentNotification(notification.id)}
            >
              <Icon name="close" size={16} />
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
