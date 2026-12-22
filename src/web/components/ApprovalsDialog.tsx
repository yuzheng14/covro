import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ActionResolution, ApprovalEntry, Project } from '../../shared/types';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import type { useApprovals } from '../hooks/useApprovals';
import type { useWorkspace } from '../hooks/useWorkspace';
import { t } from '../i18n';
import { HttpError } from '../lib/api';
import { blocksTarget, type SavedOperation } from '../lib/operations';
import { ActionCard } from './ActionCard';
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
  const ShieldIcon = total === undefined ? Shield : total ? ShieldAlert : ShieldCheck;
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
        <ShieldIcon size={17} strokeWidth={1.7} aria-hidden="true" />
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
}: {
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
  const { view, setView, snapshot, failed } = approvals;
  const target = typeof view === 'string' ? undefined : view.reference;
  // Bind the confirmation to the native request, never to its position in the list.
  const [cancelId, setCancelId] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [retired, setRetired] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (cancelId && !snapshot?.entries.some((entry) => entry.action.actionId === cancelId))
      setCancelId(undefined);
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
    : failed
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
      title={t('approvals:pending')}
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
              <span>{(filter === 'current' ? snapshot?.current : snapshot?.total) ?? '–'}</span>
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
      <div
        className="approval-list"
        tabIndex={-1}
        ref={list}
        onFocus={(event) => {
          focused.current = event.target;
        }}
      >
        {connected && !failed && !snapshot && <p role="status">{t('common:loading_2')}</p>}
        {snapshot?.entries.length === 0 && (
          <p role="status">{t(target ? 'approvals:retired' : 'approvals:empty')}</p>
        )}
        {snapshot?.entries.map((entry) => {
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
            posting ||
            Boolean(blocked) ||
            retired.includes(id) ||
            action.status !== 'pending';
          return (
            <article key={id} className="approval-entry">
              <button
                type="button"
                className="approval-source"
                onClick={() => onOpenThread(entry)}
                title={threadId}
                aria-label={t('approvals:open_source', {
                  title: name,
                  project: projectName,
                  id: threadId,
                })}
              >
                <span>{projectName}</span>
                <strong dir="auto">{name}</strong>
                <code>{target ? '#' + id.slice(-8) : threadId.slice(-8)}</code>
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
              <ActionCard
                action={action}
                sourceSession={name}
                disabled={disabled}
                onResolve={(resolution) => {
                  if (
                    'decision' in resolution &&
                    resolution.decision === 'cancel' &&
                    ['command', 'network', 'file'].includes(action.kind)
                  ) {
                    setCancelId(id);
                  } else void decide(entry, resolution);
                }}
              />
              {cancelId === id && (
                <CommandDialog
                  open
                  portal
                  title={t('approvals:cancel_source_task')}
                  className="approval-cancel"
                  onClose={() => setCancelId(undefined)}
                >
                  <p>
                    {t('approvals:confirm_source_cancel', { project: projectName, title: name })}
                  </p>
                  <code>{threadId}</code>
                  <div className="project-dialog-actions">
                    <Button
                      variant="secondary"
                      onClick={(event) => {
                        event.currentTarget.closest('dialog')?.close();
                        setCancelId(undefined);
                      }}
                    >
                      {t('approvals:keep_running')}
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={
                        disabled || !action.options.some((option) => option.id === 'cancel')
                      }
                      onClick={() => {
                        setCancelId(undefined);
                        void decide(entry, { decision: 'cancel' });
                      }}
                    >
                      {t('approvals:cancel_source_task')}
                    </Button>
                  </div>
                </CommandDialog>
              )}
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
    </CommandDialog>
  );
}
