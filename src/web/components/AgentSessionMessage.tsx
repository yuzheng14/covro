import { ArrowUpRight, CircleHelp, MoveDownLeft, MoveUpRight, TriangleAlert } from 'lucide-react';
import { sessionMessagePeerId } from '../../shared/session-message';
import { scopeKey } from '../../shared/workspace-scope';
import type { AgentPeer } from '../hooks/useAgentMessagePeers';
import { notificationURL } from '../lib/notification-navigation';
import { useCopyText } from '../hooks/useCopyText';
import { t } from '../i18n';
import type { SubmittedItem } from '../lib/pending-user-messages';
import { CollapsibleActivity } from './CollapsibleActivity';
import { Icon } from './Icon';
import { Button } from './ui/button';

function excerpt(text: string) {
  const characters = Array.from(text.slice(0, 161));
  return characters.length > 80 ? characters.slice(0, 80).join('') + '…' : text;
}

function MessageDetails({ peer, text }: { peer: string; text: string }) {
  const { copy, feedback } = useCopyText();
  const copied = feedback === 'copied';
  return (
    <div className="session-message-body">
      <div className="session-message-tools">
        <code>{peer}</code>
        <Button variant="ghost" size="sm" disabled={!text} onClick={() => void copy(text)}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />
          {t(copied ? 'common:copied' : 'conversation:agent_message_copy')}
        </Button>
      </div>
      <span className={copied ? 'sr-only' : undefined} role="status">
        {copied && t('common:copied')}
        {feedback === 'failed' && t('conversation:agent_message_copy_failed')}
      </span>
      <p className="user-text">{text}</p>
    </div>
  );
}

export function AgentSessionMessage({
  item,
  session,
}: {
  item: SubmittedItem;
  session?: AgentPeer;
}) {
  const message = item.sessionMessage!;
  const incoming = message.direction === 'incoming';
  const Direction = incoming ? MoveDownLeft : MoveUpRight;
  const directionLabel = t(
    incoming ? 'conversation:agent_message_from' : 'conversation:agent_message_to',
  );
  const peer = sessionMessagePeerId(message);
  // Untitled sessions can expose a whole opening prompt as their title.
  const firstLine = session?.title
    ?.trim()
    .split(/[\r\n\u2028\u2029]/u, 1)[0]
    ?.trim();
  const name = firstLine
    ? excerpt(firstLine)
    : t('conversation:agent_message_target_title_unavailable', { v0: peer.slice(-6) });
  const label = `${directionLabel} · ${name}`;
  const status = t(`conversation:agent_message_${message.status}`);
  const text = item.text ?? '';
  const preview = incoming ? excerpt(text.trim().replace(/\s+/gu, ' ')) : '';
  const canOpen =
    session && !session.archived && (session.projectId === null || !!session.projectId);
  const openLabel = [t('errors:recovery_open_thread'), name].join(' · ');

  return (
    <article
      className="message session-message"
      aria-label={label}
      data-direction={message.direction}
      data-status={message.status}
    >
      <CollapsibleActivity
        className="session-message-card"
        label={` ${label} · ${status}${preview ? ' · ' + preview : ''}`}
        summary={
          <>
            <Direction
              className="session-message-direction"
              size={20}
              strokeWidth={2.4}
              aria-hidden
            />
            <span className="session-message-line">
              <strong>{name}</strong>
              {preview && <span className="session-message-preview">{preview}</span>}
              <span className="session-message-status">
                {message.status === 'failed' && <TriangleAlert size={14} aria-hidden />}
                {message.status === 'unknown' && <CircleHelp size={14} aria-hidden />}
                {status}
              </span>
            </span>
          </>
        }
      >
        {() => <MessageDetails peer={peer} text={text} />}
      </CollapsibleActivity>
      {canOpen && (
        <a
          className="session-message-open"
          href={notificationURL({ threadId: peer, projectId: scopeKey(session.projectId) })}
          aria-label={openLabel}
          title={openLabel}
        >
          <ArrowUpRight size={16} aria-hidden />
        </a>
      )}
    </article>
  );
}
