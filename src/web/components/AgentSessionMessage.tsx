import { t } from '../i18n';
import type { SubmittedItem } from '../lib/pending-user-messages';

export function AgentSessionMessage({
  item,
  targetTitle,
}: {
  item: SubmittedItem;
  targetTitle?: string;
}) {
  const message = item.sessionMessage!;
  const incoming = message.direction === 'incoming';
  const label = incoming
    ? t('conversation:agent_message_from')
    : `${t('conversation:agent_message_to')} · ${targetTitle ?? t('conversation:agent_message_target_title_unavailable')}`;
  const peer = incoming ? message.sourceThreadId : message.targetThreadId;
  const status = message.status;
  return (
    <article
      className="message session-message"
      aria-label={label}
      data-direction={message.direction}
    >
      <div className="message-content">
        <div className="session-message-header">
          <strong>{label}</strong>
          <code>{peer}</code>
        </div>
        <p className="user-text">{item.text}</p>
        {(!incoming || status !== 'delivered') && (
          <p className={`submission-status${status === 'failed' ? ' inline-error' : ''}`}>
            {t(`conversation:agent_message_${status}`)}
          </p>
        )}
      </div>
    </article>
  );
}
