import { sessionMessagePeerId } from '../../shared/session-message';
import { t } from '../i18n';
import type { SubmittedItem } from '../lib/pending-user-messages';

export function AgentSessionMessage({
  item,
  peerTitle,
}: {
  item: SubmittedItem;
  peerTitle?: string;
}) {
  const message = item.sessionMessage!;
  const incoming = message.direction === 'incoming';
  const directionLabel = t(
    incoming ? 'conversation:agent_message_from' : 'conversation:agent_message_to',
  );
  // Untitled sessions can expose a whole opening prompt as their title.
  const firstLine =
    peerTitle
      ?.trim()
      .split(/[\r\n\u2028\u2029]/u, 1)[0]
      ?.trim() || t('conversation:agent_message_target_title_unavailable');
  const name = Array.from(firstLine.slice(0, 161));
  const label = `${directionLabel} · ${name.length > 80 ? name.slice(0, 80).join('') + '…' : firstLine}`;
  const peer = sessionMessagePeerId(message);
  const status = message.status;
  return (
    <article
      className="message session-message"
      aria-label={label}
      data-direction={message.direction}
    >
      <div className="message-content">
        <div className="session-message-header">
          <strong aria-hidden="true">
            {directionLabel} · {firstLine}
          </strong>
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
