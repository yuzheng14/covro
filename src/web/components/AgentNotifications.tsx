import { t } from '../i18n';
import type { BrowserNotifications } from '../hooks/useBrowserNotifications';
import { Icon } from './Icon';
import { Button } from './ui/button';

export function AgentNotifications({ notifications }: { notifications: BrowserNotifications }) {
  return (
    <div className="agent-notifications" aria-live="polite" aria-relevant="additions">
      {notifications.agentNotifications.map((notification) => (
        <div className="agent-notification" key={notification.id}>
          <div className="agent-notification-content">
            <strong>{notification.title}</strong>
            <p>{notification.message}</p>
            <small>
              {[notification.projectName ?? t('common:unassigned'), notification.threadTitle]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
          <div className="agent-notification-actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => notifications.openAgentNotification(notification)}
            >
              {t('notifications:open_source_session')}
            </Button>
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
