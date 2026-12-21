import { useId, useLayoutEffect, useRef } from 'react';
import type { RunStatus, ThreadSummary } from '../../shared/types';
import { t } from '../i18n';
import { threadOrigin } from '../lib/thread-origin';
import { formatTime } from '../lib/utils';
import { Icon } from './Icon';
import { Status } from './Status';
import { ThreadId } from './ThreadId';
import { Button } from './ui/button';

export function ThreadDetailsDialog({
  thread,
  status,
  unread,
  offline,
  forkDisabledReason,
  archiveDisabledReason,
  onClose,
}: {
  thread: ThreadSummary;
  status: RunStatus;
  unread: boolean;
  offline: boolean;
  forkDisabledReason?: string;
  archiveDisabledReason?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const detailsId = useId();
  const title = thread.title || t('sidebar:untitled_session');
  const origin = threadOrigin(thread);
  const questionCount = thread.pendingQuestionCount ?? 0;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="project-dialog thread-details"
      data-testid="thread-details"
      aria-labelledby={detailsId}
      onCancel={onClose}
    >
      <div className="project-dialog-heading">
        <h2 id={detailsId}>
          {title
            .trimStart()
            .split(/[\r\n]/, 1)[0]
            ?.trimEnd() || t('sidebar:untitled_session')}
        </h2>
        <Button variant="ghost" size="icon" aria-label={t('common:close')} onClick={onClose}>
          <Icon name="close" />
        </Button>
      </div>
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
            <dd>{t('sidebar:pending_requests', { count: questionCount, v0: questionCount })}</dd>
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
    </dialog>
  );
}
