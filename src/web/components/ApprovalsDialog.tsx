import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Inbox } from 'lucide-react';
import type { ActionResolution, ApprovalEntry, Project } from '../../shared/types';
import { scopeKey, UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import type { useApprovals } from '../hooks/useApprovals';
import type { useWorkspace } from '../hooks/useWorkspace';
import { t } from '../i18n';
import { HttpError } from '../lib/api';
import { blocksTarget, type SavedOperation } from '../lib/operations';
import { ApprovalSource, DelegatedRequests } from './DelegatedRequests';
import { useDelegation } from '../hooks/useDelegation';
import type { DelegatedSession } from '../../shared/delegations';
import { SourceAction } from './SourceAction';
import { CommandDialog } from './CommandDialog';
import { ControlHint } from './ControlHint';
import { Icon } from './Icon';
import { operationReason } from './OperationCard';
import { Button } from './ui/button';
import './approvals.css';

export function ApprovalsButton({
  open,
  total,
  disabled,
  onOpen,
}: {
  open: boolean;
  total?: number;
  disabled: boolean;
  onOpen: () => void;
}) {
  const label = t('approvals:entry_count', { total: total ?? '–' });
  return (
    <ControlHint asChild content={label} side="bottom" suppressed={open}>
      <Button
        className="approvals-trigger"
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={onOpen}
        disabled={disabled}
      >
        <Inbox size={18} strokeWidth={1.8} aria-hidden="true" />
        <span className="approvals-count" data-pending={Boolean(total)}>
          {total ?? '–'}
        </span>
      </Button>
    </ControlHint>
  );
}

export function ApprovalsDialog({
  approvals,
  projects,
  scope,
  connected,
  canOperate,
  busy,
  operations,
  onRefresh,
  onResolve,
  onRecover,
  onOpenThread,
  source,
  onOpenDelegation,
}: {
  source?: string;
  onOpenDelegation: (session: DelegatedSession) => void;
  approvals: ReturnType<typeof useApprovals>;
  projects: Project[];
  scope: string;
  connected: boolean;
  canOperate: boolean;
  busy: string[];
  operations: SavedOperation[];
  onRefresh: () => void;
  onResolve: ReturnType<typeof useWorkspace>['resolveAction'];
  onRecover: (entry: SavedOperation) => void;
  onOpenThread: (entry: ApprovalEntry) => void;
}) {
  const { view, setView, snapshot, failed, setDialogExtra } = approvals;
  const target = typeof view === 'string' ? undefined : view.reference;
  const [refresh, setRefresh] = useState(0);
  const parent = target ? undefined : source;
  const delegation = useDelegation(parent, connected, refresh);
  const loading = parent && connected && !delegation.inbox && !delegation.failed;
  const sessions = parent
    ? (delegation.inbox?.sessions ?? []).filter(
        (s) => s.projectId === null || projects.some((p) => p.id === s.projectId && p.available),
      )
    : [];
  const here = (s: DelegatedSession) => scopeKey(s.projectId) === scope;
  const visible = sessions.filter((s) => view === 'all' || here(s));
  const entries = snapshot?.entries ?? [];
  const related = new Set(visible.map((s) => s.threadId));
  const native = entries.filter((entry) => !related.has(entry.threadId));
  const additional = (filter: 'current' | 'all') =>
    sessions.reduce((n, s) => n + (filter === 'all' || here(s) ? (s.additionalCount ?? 0) : 0), 0);
  const extra = additional('all');
  useLayoutEffect(() => {
    setDialogExtra(extra);
  }, [extra, setDialogExtra]);
  const count = (filter: 'current' | 'all') => {
    const n = filter === 'current' ? snapshot?.current : snapshot?.total;
    return n === undefined ? '–' : n + additional(filter);
  };
  const waiting = visible.filter(
    (s) =>
      s.additionalCount ||
      s.unverified ||
      entries.some((e) => e.threadId === s.threadId) ||
      (delegation.feedback && delegation.inbox?.selected?.creationId === s.creationId),
  );
  const [feedback, setFeedback] = useState<string>();
  const [retired, setRetired] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // Never move focus onto the next decision when a row vanishes under the keyboard.
    if (
      focused.current &&
      (!focused.current.isConnected || focused.current.matches(':disabled')) &&
      document.activeElement === document.body
    ) {
      list.current?.focus({ preventScroll: true });
      focused.current = null;
    }
  });
  const decide = async (
    { action, threadId, projectId, title }: ApprovalEntry,
    resolution: ActionResolution,
  ) => {
    const id = action.actionId;
    setFeedback(undefined);
    try {
      const result = await onResolve(id, resolution, { threadId, projectId, title });
      if (result?.status === 'acknowledged') {
        // A slow list response must not re-enable a claimed action.
        setRetired((previous) => [...previous, id]);
      } else if (result?.status === 'unknown') setFeedback(t('approvals:uncertain'));
      else if (result?.status === 'failed') setFeedback(t('approvals:submit_failed'));
    } catch (error) {
      const code = error instanceof HttpError ? error.problem.code : undefined;
      if (code === 'ACTION_CONFLICT' || code === 'ACTION_EXPIRED') {
        setFeedback(t('approvals:stale'));
      } else {
        setFeedback(
          code === 'RESULT_UNKNOWN' ? t('approvals:uncertain') : t('approvals:submit_failed'),
        );
      }
    } finally {
      approvals.refresh();
    }
  };
  const warning = !connected
    ? t('approvals:disconnected')
    : failed || (parent && delegation.failed)
      ? t('approvals:load_failed')
      : !canOperate
        ? t('workspace:confirm_compatibility_with_the_current_codex_version_first')
        : feedback;
  const current =
    scope === UNASSIGNED_SCOPE ? t('common:unassigned') : t('approvals:current_project');
  return (
    <CommandDialog
      portal
      open
      title={t(target ? 'approvals:pending' : 'approvals:inbox')}
      className="approvals-dialog"
      onClose={() => setView('counts')}
    >
      <div className="approval-filters">
        {target ? (
          <Button
            variant="ghost"
            size="sm"
            className="approval-return"
            onClick={(event) => {
              event.currentTarget.closest('dialog')?.close();
              setView('counts');
            }}
          >
            <ArrowLeft size={16} aria-hidden />
            {t('teams:inbox')}
          </Button>
        ) : (
          (['current', 'all'] as const).map((filter) => (
            <Button
              variant="ghost"
              size="sm"
              key={filter}
              aria-pressed={view === filter}
              onClick={() => {
                setView(filter);
                setFeedback(undefined);
                list.current?.scrollTo(0, 0);
              }}
            >
              {filter === 'current' ? current : t('approvals:all_projects')}
              <span>{count(filter)}</span>
            </Button>
          ))
        )}
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('errors:refresh_status')}
          disabled={!connected}
          onClick={() => {
            setFeedback(undefined);
            setRefresh((n) => n + 1);
            onRefresh();
          }}
        >
          <Icon name="refresh" size={16} />
        </Button>
      </div>
      {warning && (
        <p className="inline-error" role="alert">
          {warning}
        </p>
      )}
      {renderApprovals()}
    </CommandDialog>
  );

  function renderApprovals() {
    return (
      <div
        className="approval-list"
        tabIndex={-1}
        ref={list}
        onFocus={(event) => {
          focused.current = event.target;
        }}
      >
        {connected && !failed && (!snapshot || loading) && (
          <p role="status">{t('common:loading_2')}</p>
        )}
        {snapshot &&
          !loading &&
          !waiting.length &&
          !native.length &&
          !delegation.feedback &&
          !delegation.failed && (
            <p role="status">{t(target ? 'approvals:retired' : 'approvals:empty')}</p>
          )}
        {parent && connected && (
          <DelegatedRequests
            sessions={waiting}
            state={delegation}
            projects={projects}
            disabled={!canOperate}
            entries={entries}
            onOpen={onOpenDelegation}
            onRefresh={approvals.refresh}
          />
        )}
        {!loading &&
          native.map((entry) => {
            const { threadId, projectId, title, action } = entry;
            const project = projects.find((item) => item.id === projectId);
            if (projectId !== null && !project?.available) return null;
            const name = title || t('workspace:new_session');
            const projectName = project?.name ?? t('common:unassigned');
            const id = action.actionId;
            const posting = busy.includes('resolve:' + id);
            const blocked = operations.find((operation) => blocksTarget(operation, id));
            const disabled =
              !connected ||
              !canOperate ||
              (delegation.failed && delegation.blocked) ||
              posting ||
              Boolean(blocked) ||
              retired.includes(id) ||
              action.status !== 'pending';
            return (
              <article key={id} className="approval-entry">
                <ApprovalSource
                  name={name}
                  project={projectName}
                  threadId={threadId}
                  requestId={target ? id : undefined}
                  onOpen={() => onOpenThread(entry)}
                />
                <SourceAction
                  action={action}
                  projectName={projectName}
                  name={name}
                  threadId={threadId}
                  disabled={disabled}
                  onResolve={(resolution) => void decide(entry, resolution)}
                />
                {blocked && !posting && (
                  <div className="pending-notice" role="status">
                    <span>{operationReason(blocked)}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(event) => {
                        // Restore the approvals trigger before diagnostics captures its return focus.
                        event.currentTarget.closest('dialog')?.close();
                        onRecover(blocked);
                      }}
                    >
                      {t('errors:recovery_handle_submission')}
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
      </div>
    );
  }
}
