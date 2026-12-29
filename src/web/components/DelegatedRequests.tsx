import { ArrowUpRight, ChevronRight, RotateCcw } from 'lucide-react';
import { isApprovalAction } from '../../shared/thread-attention';
import type { DelegatedRequest, DelegatedSession } from '../../shared/delegations';
import type { ApprovalEntry, Project } from '../../shared/types';
import type { useDelegation } from '../hooks/useDelegation';
import { t } from '../i18n';
import { reviewLabel, reviewSummary } from '../lib/auto-review-labels';
import { SourceAction } from './SourceAction';
import { AsyncQuestionCard } from './AsyncQuestionCard';
import { Button } from './ui/button';
import './delegated-requests.css';

export function ApprovalSource({
  name,
  project,
  threadId,
  requestId,
  onOpen,
}: {
  name: string;
  project: string;
  threadId: string;
  requestId?: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="approval-source"
      onClick={onOpen}
      title={threadId}
      aria-label={t('approvals:open_source', { title: name, project, id: threadId })}
    >
      <span>{project}</span>
      <strong dir="auto">{name}</strong>
      <code>{requestId ? '#' + requestId.slice(-8) : threadId.slice(-8)}</code>
      <ArrowUpRight size={15} aria-hidden />
    </button>
  );
}

type State = ReturnType<typeof useDelegation>;
export function DelegatedRequests({
  sessions,
  state,
  projects,
  disabled,
  entries,
  onOpen,
  onRefresh,
}: {
  sessions: DelegatedSession[];
  state: State;
  projects: Project[];
  disabled: boolean;
  entries: ApprovalEntry[];
  onOpen: (session: DelegatedSession) => void;
  onRefresh: () => void;
}) {
  const { inbox, feedback, blocked, busy, select, submit } = state;
  const success = feedback === 'submitted' || feedback === 'retryRecorded';
  const decide: State['submit'] = async (row, decision) => {
    const ok = await submit(row, decision);
    onRefresh();
    return ok;
  };
  return (
    <>
      {feedback && (
        <p
          role={success ? 'status' : 'alert'}
          className={success ? 'delegation-receipt' : 'inline-error'}
        >
          {t('approvals:' + feedback)}
        </p>
      )}
      {sessions.map((session) => {
        const { threadId, creationId, projectId } = session;
        const project =
          projectId === null
            ? t('common:unassigned')
            : projects.find((p) => p.id === projectId)?.name;
        if (!project) return null;
        const name = session.title || t('workspace:new_session');
        const native = entries.filter((e) => e.threadId === threadId);
        if (inbox?.selected?.creationId !== creationId) {
          return (
            <article className="approval-entry" key={creationId}>
              <button
                type="button"
                className="approval-source delegation-select"
                disabled={blocked}
                onClick={() => select(creationId)}
              >
                <span>{project}</span>
                <strong dir="auto">{name}</strong>
                <code>{threadId.slice(-8)}</code>
                <b>
                  {(session.additionalCount ?? 0) + native.length || t('approvals:request_details')}
                </b>
                <ChevronRight size={16} aria-hidden />
              </button>
            </article>
          );
        }
        // A native approval occurs in both snapshots. Keep just the verified form,
        // and never substitute another request while one snapshot is catching up.
        const rows = inbox.requests.filter(
          (r) =>
            r.kind !== 'action' ||
            !isApprovalAction(r.action) ||
            native.some(
              (e) =>
                e.action.actionId === r.action.actionId &&
                e.action.turnId === r.turnId &&
                e.action.codexEpoch === r.action.codexEpoch,
            ),
        );
        const missing = native.some(
          (e) => !rows.some((r) => r.kind === 'action' && e.action.actionId === r.action.actionId),
        );
        if (!rows.length && success && !inbox.unverified) return null;
        return (
          <article key={creationId} className="approval-entry">
            <ApprovalSource
              name={name}
              project={project}
              threadId={threadId}
              onOpen={() => onOpen(session)}
            />
            {(inbox.unverified || missing) && !busy && (
              <p role="status" className="subtle">
                {t('approvals:cannotVerify')}
              </p>
            )}
            {rows.map((row) => (
              <OriginalRequest
                key={row.version}
                row={row}
                session={session}
                project={project}
                disabled={blocked || disabled}
                submit={decide}
              />
            ))}
          </article>
        );
      })}
      {busy && <p role="status">{t('workspace:sending')}</p>}
    </>
  );
}

function OriginalRequest({
  row,
  session,
  project,
  disabled,
  submit,
}: {
  row: DelegatedRequest;
  session: DelegatedSession;
  project: string;
  disabled: boolean;
  submit: ReturnType<typeof useDelegation>['submit'];
}) {
  const name = session.title || t('workspace:new_session');
  return (
    <>
      {row.kind === 'action' ? (
        <SourceAction
          action={row.action}
          projectName={project}
          name={name}
          threadId={session.threadId}
          disabled={disabled}
          onResolve={(resolution) => void submit(row, { kind: 'action', resolution })}
        />
      ) : row.kind === 'question' ? (
        <AsyncQuestionCard
          itemId={row.itemId}
          turnId={row.turnId}
          questions={row.questions}
          destination={t(row.active ? 'approvals:answerActive' : 'approvals:answerIdle', {
            title: name,
          })}
          disabled={disabled}
          onReply={(replies) =>
            submit(row, { kind: 'question', answers: replies.map((r) => r.answer) })
          }
        />
      ) : (
        <section className="guardian-denial action-card">
          <div className="action-heading">
            <span className="action-icon">
              <RotateCcw size={17} aria-hidden />
            </span>
            <h3>{reviewLabel(row.denial.review)}</h3>
            <span className="action-state">{t('common:denied')}</span>
          </div>
          <pre className="command">{reviewSummary(row.denial.review)}</pre>
          {row.denial.review.cwd && (
            <p className="mono subtle action-cwd">
              <span>{t('approvals:working_directory')}</span>
              {row.denial.review.cwd}
            </p>
          )}
          <strong>{t('approvals:review_rationale')}</strong>
          <p>{row.denial.review.rationale || t('approvals:no_review_rationale_provided')}</p>
          <p className="approval-risk">{t('approvals:retryScope')}</p>
          <div className="action-options">
            <Button
              disabled={disabled}
              onClick={() => void submit(row, { kind: 'retry', confirm: true })}
            >
              {t('approvals:allowRetry')}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
