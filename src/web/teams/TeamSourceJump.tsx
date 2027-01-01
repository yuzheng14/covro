import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { AttentionTarget } from '../../shared/types';
import type { TeamSource } from '../../shared/teams';
import type { useConversationHistory } from '../hooks/useConversationHistory';
import { Button } from '../components/ui/button';
import { findQuestionCard, focusConversationItem } from '../lib/conversation-focus';
import { t } from '../i18n';

export function TeamSourceJump({
  source,
  history,
  onDone,
}: {
  source: TeamSource & { target?: AttentionTarget };
  history: ReturnType<typeof useConversationHistory>;
  onDone: () => void;
}) {
  const [missing, setMissing] = useState(false);
  const { thread, loading, cached, error, loadOlder } = history;
  useEffect(() => {
    if (
      missing ||
      loading ||
      !thread ||
      thread.id !== source.threadId ||
      thread.projectId !== source.projectId
    )
      return;
    if (error || cached) {
      setMissing(true);
      return;
    }
    const { turnId, itemId } = source;
    const turn = thread.turns.find((entry) =>
      turnId ? entry.id === turnId : entry.items.some((item) => item.id === itemId),
    );
    if (source.target) {
      const card = findQuestionCard(source.target, turnId);
      if (card && focusConversationItem(card, 'start')) onDone();
      else if (!turn && source.target.kind === 'question' && thread.history?.olderCursor)
        void loadOlder();
      else setMissing(true);
      return;
    }
    if (!turn && thread.history?.olderCursor) {
      void loadOlder();
      return;
    }
    const section =
      turn &&
      document.querySelector<HTMLElement>(
        `.conversation-scroll [data-turn-id="${CSS.escape(turn.id)}"]`,
      );
    const item = turn?.items.find((entry) => entry.id === itemId);
    const target =
      section && item
        ? section.querySelector<HTMLElement>(
            `[data-reply-id="${CSS.escape(item.id)}"],[data-prompt-id="${CSS.escape(item.clientId ?? item.id)}"],[data-attention-id="${CSS.escape(item.id)}"]`,
          )
        : undefined;
    // A tool call may not have a visible row. Its original turn is the closest stable anchor.
    const anchor = target ?? section;
    if (anchor && !anchor.hasAttribute('tabindex')) {
      anchor.tabIndex = -1;
      anchor.addEventListener('blur', () => anchor.removeAttribute('tabindex'), { once: true });
    }
    if (anchor && focusConversationItem(anchor, 'start')) onDone();
    else setMissing(true);
  }, [thread, source, loading, error, cached, loadOlder, missing, onDone]);
  if (!missing)
    return (
      <span role="status" className="sr-only">
        {t('notifications:locating')}
      </span>
    );
  return (
    <div role="status" className="connection-banner">
      <span>{t(source.target ? 'teams:requestChanged' : 'teams:missing')}</span>
      <Button variant="ghost" size="icon" aria-label={t('common:close')} onClick={onDone}>
        <X size={16} />
      </Button>
    </div>
  );
}
