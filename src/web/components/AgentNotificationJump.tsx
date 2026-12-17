import { useEffect, useRef } from 'react';
import type { useWorkspace } from '../hooks/useWorkspace';
import type { useConversationHistory } from '../hooks/useConversationHistory';
import { focusConversationItem } from '../lib/conversation-focus';
import { t } from '../i18n';
import { Button } from './ui/button';
import { Icon } from './Icon';

type Workspace = ReturnType<typeof useWorkspace>;

export function AgentNotificationJump({
  workspace,
  history,
  destination,
  blocked,
}: {
  workspace: Workspace;
  history: ReturnType<typeof useConversationHistory>;
  destination: NonNullable<Workspace['notificationTarget']>;
  blocked: boolean;
}) {
  const { target, threadId, state } = destination;
  const { notificationFailed, clearNotificationTarget, threadReadFailure, thread } = workspace;
  const { thread: view, loadOlder, loading, error, cached, denied } = history;
  const feedback = useRef<HTMLDivElement>(null);
  // Native IDs can stop pagination early. Only the receipt ID identifies the card.
  const turn =
    target.kind === 'agent' && target.turnId
      ? view?.turns.find((t) => t.id === target.turnId)
      : undefined;
  const hasOlder = Boolean(view?.history?.olderCursor && !turn);
  const ready = thread?.id === threadId && view?.id === threadId;
  const waiting = !state && !blocked && !loading && (!ready || !hasOlder);

  // The live event can beat the completed MCP item. Stream deltas must not reset this deadline.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(
      () => notificationFailed(ready ? 'missing' : 'failed'),
      ready ? 3000 : 10000,
    );
    return () => clearTimeout(timer);
  }, [waiting, ready, destination, notificationFailed]);

  useEffect(() => {
    if (blocked || state || target.kind !== 'agent') return;
    if (denied || threadReadFailure?.id === threadId) {
      notificationFailed(
        denied || [401, 403, 404].includes(threadReadFailure?.status ?? 0)
          ? 'unavailable'
          : 'failed',
      );
      return;
    }
    if (!ready || loading) return;
    if (error || cached) {
      notificationFailed('failed');
      return;
    }
    const card = document.querySelector<HTMLElement>(
      `.conversation-scroll [data-notification-id="${CSS.escape(target.id)}"]`,
    );
    if (card && focusConversationItem(card)) {
      clearNotificationTarget();
      return;
    }
    if (hasOlder) void loadOlder();
    else if (!target.turnId && !target.itemId) notificationFailed('missing');
  }, [
    target,
    threadId,
    state,
    blocked,
    view,
    loading,
    hasOlder,
    error,
    denied,
    ready,
    cached,
    threadReadFailure,
    loadOlder,
    notificationFailed,
    clearNotificationTarget,
  ]);

  useEffect(() => {
    if (!blocked) feedback.current?.focus({ preventScroll: true });
  }, [state, blocked]);

  if (!state || state === 'checking')
    return (
      <span className="sr-only" role="status">
        {t('notifications:locating')}
      </span>
    );
  return (
    <div className="connection-banner notice-location" role="alert" tabIndex={-1} ref={feedback}>
      <span>{t(`notifications:notice_${state}`)}</span>
      {state !== 'unavailable' && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            if (ready && error && !denied) void loadOlder();
            workspace.notifications.navigate({
              threadId,
              projectId: destination.projectId,
              target,
            });
          }}
        >
          {t('settings:retry')}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('common:close')}
        onClick={() => {
          clearNotificationTarget();
          document.querySelector<HTMLElement>('.topbar')?.focus({ preventScroll: true });
        }}
      >
        <Icon name="close" size={16} />
      </Button>
    </div>
  );
}
