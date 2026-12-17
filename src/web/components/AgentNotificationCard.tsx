import { Bell } from 'lucide-react';
import type { ItemView } from '../../shared/types';
import { t } from '../i18n';
import './session-notifications.css';

export function AgentNotificationCard({
  notice,
}: {
  notice: NonNullable<ItemView['agentNotification']>;
}) {
  return (
    <article
      className="agent-notice-card"
      data-notification-id={notice.id}
      tabIndex={-1}
      aria-label={t('notifications:agent_notice') + ' · ' + notice.title}
    >
      <Bell size={16} aria-hidden="true" />
      <div>
        <strong dir="auto">{notice.title}</strong>
        <p dir="auto">{notice.message}</p>
      </div>
    </article>
  );
}
