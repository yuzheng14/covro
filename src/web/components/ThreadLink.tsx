import { t } from '../i18n';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Clock, Ellipsis, FolderInput, LoaderCircle, Mail, MailOpen } from 'lucide-react';
import type { RunStatus, ThreadSummary } from '../../shared/types';
import { threadOrigin } from '../lib/thread-origin';
import { formatTime, cn } from '../lib/utils';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { ControlHint } from './ControlHint';
import { ThreadId } from './ThreadId';
import { isActive, runStatusLabels, Status, waitingIcons } from './Status';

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

export function ThreadLink({
  thread,
  selected,
  unread: savedUnread,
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
  selected: boolean;
  unread: boolean;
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
  const [saveFailed, setSaveFailed] = useState(false);
  // A newer overview can arrive while the previous toggle's HTTP response is in flight.
  const unread =
    pendingChange &&
    pendingChange.markId === thread.unreadMarkId &&
    pendingChange.turnId === thread.lastTurnId
      ? pendingChange.unread
      : savedUnread;
  const saving = pendingChange !== undefined;
  async function toggleUnread() {
    setSaveFailed(false);
    setPendingChange({ unread: !unread, markId: thread.unreadMarkId, turnId: thread.lastTurnId });
    try {
      await onSetUnread(!unread);
    } catch {
      setSaveFailed(true);
    } finally {
      setPendingChange(undefined);
    }
  }
  const forking = forkActivity === 'fork';
  const continuing = forkActivity === 'continue';
  const tooltipId = useId();
  const detailsId = useId();
  const forkHintId = useId();
  const detailsButton = useRef<HTMLButtonElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  useLayoutEffect(() => {
    if (!detailsOpen) return;
    // Scroll only the session list, and only enough to expose actions and the ID.
    const row = detailsButton.current?.closest('.thread-row');
    const list = row?.closest('.project-list');
    const id = row?.querySelector('.thread-id-row');
    if (!row || !list || !id) return;
    const bounds = list.getBoundingClientRect();
    const room =
      row.getBoundingClientRect().top -
      bounds.top -
      parseFloat(getComputedStyle(list).scrollPaddingTop);
    list.scrollTop += Math.max(
      0,
      Math.min(room, id.getBoundingClientRect().bottom - bounds.bottom + 6),
    );
  }, [detailsOpen]);
  const title = thread.title || t('sidebar:untitled_session');
  const loopLabel = thread.hasActiveLoops && t('sidebar:active_scheduled_tasks');
  const origin = threadOrigin(thread);
  const archiveLabel = thread.archived ? t('common:unarchive') : t('sidebar:archive_session');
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
    <div
      className="thread-row"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          detailsOpen
        ) {
          event.stopPropagation();
          setDetailsOpen(false);
          detailsButton.current?.focus();
        }
      }}
    >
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
      >
        <button
          className={cn('thread-link', selected && 'thread-selected')}
          data-thread-id={thread.id}
          onClick={() => {
            setDetailsOpen(false);
            onSelect();
          }}
          aria-current={selected ? 'page' : undefined}
        >
          {thread.forkedFromId && <Icon name="fork" size={14} />}
          <span className="thread-link-content">
            <span className="thread-title">{title}</span>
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
          <ThreadStatusIcon status="waitingInput" label={questionLabel} offline={offline} pending />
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
          content={t('sidebar:session_details_and_source')}
          suppressed={detailsOpen}
        >
          <Button
            ref={detailsButton}
            variant="ghost"
            size="icon"
            className="thread-details-trigger"
            aria-label={t('sidebar:session_details', { v0: title })}
            aria-expanded={detailsOpen}
            aria-controls={detailsOpen ? detailsId : undefined}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            <Ellipsis size={17} aria-hidden="true" />
          </Button>
        </ControlHint>
      </div>
      {detailsOpen && (
        <section
          id={detailsId}
          className="thread-details"
          data-testid="thread-details"
          aria-labelledby={`${detailsId}-title`}
        >
          <h3 id={`${detailsId}-title`}>
            {title
              .trimStart()
              .split(/[\r\n]/, 1)[0]
              ?.trimEnd() || t('sidebar:untitled_session')}
          </h3>
          <div className="thread-detail-actions">
            <ControlHint
              id={forkHintId}
              className="thread-fork"
              content={
                forkDisabledReason ?? t('sidebar:fork_session_copy_saved_history_both_sessions_can')
              }
            >
              <Button
                variant="ghost"
                size="sm"
                aria-label={forking ? t('common:confirming_fork') : t('sidebar:fork_session')}
                aria-describedby={forkHintId}
                aria-busy={forking}
                disabled={Boolean(forkDisabledReason)}
                onClick={onFork}
              >
                {forking ? (
                  <LoaderCircle size={15} className="thread-status-spinning" />
                ) : (
                  <Icon name="fork" size={15} />
                )}
                <span>{forking ? t('common:confirming_fork') : t('sidebar:fork_session')}</span>
              </Button>
            </ControlHint>
            <ControlHint
              id={tooltipId}
              className="thread-archive"
              content={archiveDisabledReason ?? archiveLabel}
            >
              <Button
                variant="ghost"
                size="sm"
                aria-label={archiveLabel}
                aria-describedby={tooltipId}
                aria-disabled={Boolean(archiveDisabledReason)}
                onClick={() => {
                  if (!archiveDisabledReason) onArchive();
                }}
              >
                <Icon name={thread.archived ? 'unarchive' : 'archive'} size={15} />
                <span>{archiveLabel}</span>
              </Button>
            </ControlHint>
            <Button
              variant="ghost"
              size="sm"
              className="thread-continue"
              aria-busy={continuing}
              disabled={Boolean(forkDisabledReason)}
              onClick={onContinue}
            >
              {continuing ? (
                <LoaderCircle size={15} className="thread-status-spinning" aria-hidden />
              ) : (
                <FolderInput size={15} aria-hidden />
              )}
              <span>
                {continuing ? t('sidebar:continue_pending') : t('sidebar:continue_in_project')}
              </span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="thread-read-toggle"
              aria-busy={saving}
              disabled={offline || saving}
              onClick={toggleUnread}
            >
              {saving ? (
                <LoaderCircle size={15} className="thread-status-spinning" aria-hidden />
              ) : unread ? (
                <MailOpen size={15} aria-hidden />
              ) : (
                <Mail size={15} aria-hidden />
              )}
              <span>{unread ? t('sidebar:mark_read') : t('sidebar:mark_unread')}</span>
            </Button>
          </div>
          {saveFailed && (
            <p role="alert" className="inline-error">
              {t('sidebar:read_state_failed')}
            </p>
          )}
          <dl>
            <div className="thread-id-row">
              <dt>Thread ID</dt>
              <dd>
                <ThreadId id={thread.id} />
              </dd>
            </div>
            <div>
              <dt>{t('sidebar:created_from')}</dt>
              <dd>{origin.label}</dd>
            </div>
            {thread.updatedAt !== undefined && (
              <div>
                <dt>{t('sidebar:updated_at')}</dt>
                <dd>{formatTime(thread.updatedAt)}</dd>
              </div>
            )}
            <div>
              <dt>{t('sidebar:task_status')}</dt>
              <dd>
                <Status status={status} offline={offline} />
              </dd>
            </div>
            {(unread || (status === 'completed' && thread.lastTurnId)) && (
              <div>
                <dt>{t('sidebar:read_status')}</dt>
                <dd>{unread ? t('sidebar:unread_2') : t('sidebar:read')}</dd>
              </div>
            )}
            {thread.pendingActionCount > 0 && (
              <div>
                <dt>{t('sidebar:pending')}</dt>
                <dd>
                  {t('sidebar:pending_requests', {
                    count: thread.pendingActionCount,
                    v0: thread.pendingActionCount,
                  })}
                </dd>
              </div>
            )}
            {questionCount > 0 && (
              <div>
                <dt>{t('conversation:awaiting_answer')}</dt>
                <dd>
                  {t('sidebar:pending_requests', { count: questionCount, v0: questionCount })}
                </dd>
              </div>
            )}
            {thread.forkedFromId && (
              <div>
                <dt>{t('sidebar:session_type')}</dt>
                <dd>{t('sidebar:forked_session')}</dd>
              </div>
            )}
          </dl>
          <p>{origin.description}</p>
          <p className="thread-origin-note">
            {t('sidebar:source_records_the_client_used_at_creation_not')}
          </p>
          {forkDisabledReason && forkDisabledReason !== archiveDisabledReason && (
            <p>{forkDisabledReason}</p>
          )}
          {archiveDisabledReason && <p>{archiveDisabledReason}</p>}
        </section>
      )}
    </div>
  );
}
