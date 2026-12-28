import { t } from '../i18n';
import { useRef, useState } from 'react';
import { Clock, Ellipsis, Pin } from 'lucide-react';
import type { RunStatus, ThreadSummary } from '../../shared/types';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { ControlHint } from './ControlHint';
import { ThreadDetailsDialog } from './ThreadDetailsDialog';
import { ThreadMenu } from './ThreadMenu';
import { ContextMenu, ContextMenuTrigger } from './ui/context-menu';
import { DropdownMenu, DropdownMenuTrigger } from './ui/dropdown-menu';
import { isActive, runStatusLabels, waitingIcons } from './Status';

const statusIcons = {
  running: 'loader',
  ...waitingIcons,
  failed: 'alert',
  interrupted: 'stop',
  unknown: 'question',
} as const;

function ThreadStatusIcon({
  status,
  label,
  offline,
  pending,
}: {
  status: RunStatus;
  label: string;
  offline: boolean;
  pending: boolean;
}) {
  return (
    <ControlHint asChild content={label}>
      <span
        className={cn('thread-status-indicator', `thread-status-${status}`)}
        data-status={status}
        role="img"
        aria-label={label}
      >
        <span
          className={cn(
            'thread-status-glyph',
            status === 'running' && !offline && 'thread-status-spinning',
          )}
        >
          {status === 'idle' || status === 'completed' ? (
            <span className="thread-status-dot" />
          ) : (
            <Icon name={statusIcons[status]} size={15} />
          )}
        </span>
        {(pending || status === 'waitingApproval') && (
          <span className="thread-status-notification" />
        )}
      </span>
    </ControlHint>
  );
}

function ThreadTitle({ title, query }: { title: string; query: string }) {
  const start = query ? title.toLocaleLowerCase().indexOf(query) : -1;
  if (start < 0)
    return (
      <span className="thread-title" dir="auto">
        {title}
      </span>
    );
  const end = start + query.length;
  // The flex fragments preserve spaces around a match, but must stay on one line.
  const line = title.replace(/[\r\n\u2028\u2029]/gu, ' ');
  return (
    <span className="thread-title thread-match" dir="auto">
      <span>{line.slice(0, start)}</span>
      <mark>{line.slice(start, end)}</mark>
      <span>{line.slice(end)}</span>
    </span>
  );
}

export function ThreadLink({
  thread,
  query,
  selected,
  unread: savedUnread,
  onSetPinned,
  onSetUnread,
  offline,
  onSelect,
  onArchive,
  archiveDisabledReason,
  onFork,
  onContinue,
  forkDisabledReason,
  forkActivity,
}: {
  thread: ThreadSummary;
  query: string;
  selected: boolean;
  unread: boolean;
  onSetPinned: (pinned: boolean) => Promise<void>;
  onSetUnread: (unread: boolean) => Promise<void>;
  offline: boolean;
  onSelect: () => void;
  onArchive: () => void;
  archiveDisabledReason?: string;
  onFork: () => void;
  onContinue: () => void;
  forkDisabledReason?: string;
  forkActivity?: 'fork' | 'continue';
}) {
  const [pendingChange, setPendingChange] = useState<{
    unread: boolean;
    markId?: string;
    turnId?: string;
  }>();
  const [pinning, setPinning] = useState(false);
  const [saveFailed, setSaveFailed] = useState<'read' | 'pin'>();
  async function togglePin() {
    if (offline || pinning) return;
    setSaveFailed(undefined);
    setPinning(true);
    try {
      await onSetPinned(thread.pinnedAt === undefined);
    } catch {
      setSaveFailed('pin');
    } finally {
      setPinning(false);
    }
  }
  // A newer overview can arrive while the previous toggle's HTTP response is in flight.
  const unread =
    pendingChange &&
    pendingChange.markId === thread.unreadMarkId &&
    pendingChange.turnId === thread.lastTurnId
      ? pendingChange.unread
      : savedUnread;
  const saving = pendingChange !== undefined;
  async function toggleUnread() {
    if (offline || saving) return;
    setSaveFailed(undefined);
    setPendingChange({ unread: !unread, markId: thread.unreadMarkId, turnId: thread.lastTurnId });
    try {
      await onSetUnread(!unread);
    } catch {
      setSaveFailed('read');
    } finally {
      setPendingChange(undefined);
    }
  }
  const [menu, setMenu] = useState<'context' | 'dropdown'>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const link = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = thread.title || t('sidebar:untitled_session');
  const loopLabel = thread.hasActiveLoops && t('sidebar:active_scheduled_tasks');
  const pinned = !thread.archived && thread.pinnedAt !== undefined;
  const actionsLabel = t('sidebar:session_actions_for', { v0: title });
  const lastResult = thread.lastTurnStatus;
  const status =
    thread.status === 'idle' &&
    lastResult &&
    ['completed', 'failed', 'interrupted'].includes(lastResult)
      ? lastResult
      : thread.status;
  const questionCount = thread.pendingQuestionCount ?? 0;
  const statusPendingCount =
    thread.pendingActionCount + (status === 'waitingInput' ? questionCount : 0);
  const statusLabel = `${offline && isActive(status) ? t('common:last_known') : ''}${runStatusLabels[status]}${
    unread ? t('sidebar:unread') : ''
  }${statusPendingCount > 0 ? t('sidebar:pending_requests_2', { count: statusPendingCount, v0: statusPendingCount }) : ''}`;
  const showQuestionIndicator = questionCount > 0 && status !== 'waitingInput';
  const questionLabel = `${t('conversation:awaiting_answer')}${t('sidebar:pending_requests_2', {
    count: questionCount,
    v0: questionCount,
  })}`;
  const showStatus =
    (status !== 'idle' && status !== 'completed') ||
    (status === 'completed' && unread) ||
    thread.pendingActionCount > 0;

  return (
    <>
      <ContextMenu
        modal={false}
        open={menu === 'context'}
        onOpenChange={(open) => setMenu(open ? 'context' : undefined)}
      >
        <DropdownMenu
          modal={false}
          open={menu === 'dropdown'}
          onOpenChange={(open) => setMenu(open ? 'dropdown' : undefined)}
        >
          <ContextMenuTrigger
            asChild
            onContextMenu={() => link.current?.focus({ preventScroll: true })}
          >
            <div className="thread-row" data-menu-open={menu} data-unread={unread || undefined}>
              <ControlHint
                asChild
                content={
                  loopLabel ? (
                    <>
                      {title}
                      <br />
                      {loopLabel}
                    </>
                  ) : (
                    title
                  )
                }
                tooltipClassName="thread-title-tooltip"
                suppressed={!!menu || detailsOpen}
              >
                <button
                  ref={link}
                  className={cn('thread-link', selected && 'thread-selected')}
                  data-thread-id={thread.id}
                  onClick={onSelect}
                  aria-current={selected ? 'page' : undefined}
                >
                  {pinned && (
                    <span className="thread-pin" role="img" aria-label={t('sidebar:pinned')}>
                      <Pin size={14} aria-hidden />
                    </span>
                  )}
                  {thread.forkedFromId && <Icon name="fork" size={14} />}
                  <span className="thread-link-content">
                    <ThreadTitle title={title} query={query} />
                    {loopLabel && (
                      <span className="thread-loop-indicator" role="img" aria-label={loopLabel}>
                        <Clock aria-hidden="true" size={13} />
                      </span>
                    )}
                    <span className="sr-only">
                      {' · '}
                      {statusLabel}
                      {showQuestionIndicator ? ` · ${questionLabel}` : ''}
                    </span>
                  </span>
                </button>
              </ControlHint>
              <div className="thread-row-actions">
                {unread && status !== 'completed' && (
                  <span
                    className="thread-status-dot thread-unread-dot"
                    role="img"
                    aria-label={t('sidebar:unread_2')}
                  />
                )}
                {showQuestionIndicator && (
                  <ThreadStatusIcon
                    status="waitingInput"
                    label={questionLabel}
                    offline={offline}
                    pending
                  />
                )}
                {showStatus && (
                  <ThreadStatusIcon
                    status={status === 'completed' && !unread ? 'idle' : status}
                    label={statusLabel}
                    offline={offline}
                    pending={statusPendingCount > 0}
                  />
                )}
                <ControlHint
                  asChild
                  content={t('sidebar:session_actions')}
                  suppressed={!!menu || detailsOpen}
                >
                  <DropdownMenuTrigger asChild>
                    <Button
                      ref={trigger}
                      variant="ghost"
                      size="icon"
                      className="thread-details-trigger"
                      aria-label={actionsLabel}
                    >
                      <Ellipsis size={17} aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                </ControlHint>
              </div>
              {saveFailed && (
                <p role="alert" className="thread-read-error inline-error">
                  {saveFailed === 'pin' ? t('sidebar:pin_failed') : t('sidebar:read_state_failed')}
                </p>
              )}
            </div>
          </ContextMenuTrigger>
          {menu && (
            <ThreadMenu
              kind={menu}
              label={actionsLabel}
              thread={thread}
              unread={unread}
              saving={saving}
              offline={offline}
              pinning={pinning}
              onTogglePin={togglePin}
              onToggleRead={toggleUnread}
              forkActivity={forkActivity}
              forkDisabledReason={forkDisabledReason}
              archiveDisabledReason={archiveDisabledReason}
              onFork={onFork}
              onArchive={onArchive}
              onContinue={onContinue}
              onDetails={() => setDetailsOpen(true)}
              restoreTrigger={() =>
                (menu === 'context' ? link : trigger).current?.focus({ preventScroll: true })
              }
            />
          )}
        </DropdownMenu>
      </ContextMenu>
      {detailsOpen && (
        <ThreadDetailsDialog
          thread={thread}
          status={status}
          offline={offline}
          unread={unread}
          forkDisabledReason={forkDisabledReason}
          archiveDisabledReason={archiveDisabledReason}
          onClose={() => setDetailsOpen(false)}
        />
      )}
    </>
  );
}
