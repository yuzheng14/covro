import { focusConversationItem } from '../lib/conversation-focus';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Project, SystemInfo, ThreadSummary, ThreadView } from '../../shared/types';
import type { SavedOperation } from '../lib/operations';
import { continuationTarget, isUnconfirmedSteer, operationThreadId } from '../lib/operations';
import { api } from '../lib/api';
import { OperationCard } from './OperationCard';
import type { ConnectionState } from '../lib/realtime';
import { Button } from './ui/button';
import { ControlHint } from './ControlHint';
import { Icon } from './Icon';
import { Activity, MessageCircleWarning, ArrowRight } from 'lucide-react';
import { ThreadId } from './ThreadId';

const connectionLabels: Record<ConnectionState, string> = {
  get connecting() {
    return t('errors:connecting');
  },
  get connected() {
    return t('errors:live_connection_healthy');
  },
  get disconnected() {
    return t('errors:disconnected');
  },
  get authenticationRequired() {
    return t('errors:login_required_again');
  },
};
export function DiagnosticsEntry({
  connection,
  count,
  open,
  onOpen,
  trigger,
}: {
  connection: ConnectionState;
  count: number;
  open: boolean;
  onOpen: () => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <ControlHint
      asChild
      side="right"
      suppressed={open}
      content={`${t('common:diagnostics')} · ${connectionLabels[connection]}`}
    >
      <Button
        ref={trigger}
        variant="ghost"
        size="icon"
        className="diagnostics-trigger navigation-action"
        aria-label={
          count ? t('workspace:diagnostics_with_count', { v0: count }) : t('common:diagnostics')
        }
        aria-expanded={open}
        aria-controls="diagnostics-panel"
        onClick={onOpen}
      >
        <Icon name="info" size={18} />
        <span className="navigation-label">{t('common:diagnostics')}</span>
        {count > 0 && (
          <span className="navigation-count" aria-hidden="true">
            {count > 99 ? '99+' : count}
          </span>
        )}
        {(count === 0 || connection !== 'connected') && (
          <span className="navigation-signal" data-connection={connection} aria-hidden="true" />
        )}
        <span className={`sr-only connection-badge connection-${connection}`} aria-hidden="true">
          {connectionLabels[connection]}
        </span>
      </Button>
    </ControlHint>
  );
}

export function Diagnostics({
  system,
  connection,
  operations,
  thread,
  selectedId,
  projectId,
  projects,
  threads,
  focusedOperationId,
  onOpenThread,
  threadReadFailed,
  onRefresh,
  onReconcile,
  onDiscardMissing,
  busy,
  open,
  onDismiss,
  inert,
  refreshing,
}: {
  system?: SystemInfo;
  connection: ConnectionState;
  operations: SavedOperation[];
  thread?: ThreadView;
  selectedId?: string;
  projectId: string;
  projects: Project[];
  threads: ThreadSummary[];
  focusedOperationId?: string;
  onOpenThread: (id: string, projectId?: string | null) => void;
  threadReadFailed: boolean;
  onRefresh: (entry?: SavedOperation) => void;
  onReconcile: (id: string) => void;
  onDiscardMissing: (id: string) => void;
  busy: string[];
  open: boolean;
  onDismiss: () => void;
  inert: boolean;
  refreshing: boolean;
}) {
  const [missingMessage, setMissingMessage] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const [metadata, setMetadata] = useState<
    Record<string, Pick<ThreadView, 'id' | 'title' | 'projectId' | 'status'>>
  >({});
  const ids = [
    ...new Set(operations.map(operationThreadId).filter((id): id is string => Boolean(id))),
  ].join(',');
  useEffect(() => {
    if (!open) return;
    let active = true;
    const missing = ids
      .split(',')
      .filter(
        (id) =>
          id && !metadata[id] && !threads.some((entry) => entry.id === id) && thread?.id !== id,
      );
    void Promise.allSettled(missing.map((id) => api.threadMetadata(id))).then((results) => {
      if (!active || !results.some((result) => result.status === 'fulfilled')) return;
      setMetadata((previous) => ({
        ...previous,
        ...Object.fromEntries(
          results.flatMap((result) =>
            result.status === 'fulfilled' ? [[result.value.id, result.value]] : [],
          ),
        ),
      }));
    });
    return () => {
      active = false;
    };
  }, [open, ids, threads, thread?.id, metadata]);
  useEffect(() => {
    if (!open || !focusedOperationId) return;
    const card = [
      ...(panel.current?.querySelectorAll<HTMLElement>('[data-operation-id]') ?? []),
    ].find((element) => element.dataset.operationId === focusedOperationId);
    if (!card || !panel.current) return;
    card.focus({ preventScroll: true });
    const box = panel.current.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    if (rect.top < box.top || rect.bottom > box.bottom)
      panel.current.scrollTop += rect.top - box.top - 8;
  }, [open, focusedOperationId]);
  const unknown =
    thread?.id === selectedId
      ? (thread?.pendingMessages?.filter(
          (message) =>
            (message.status === 'unknown' ||
              (message.recovery === 'local' &&
                message.status === 'failed' &&
                operations.some((entry) => entry.clientOperationId === message.id))) &&
            !message.item.sessionMessage &&
            !message.item.questionReplies?.length,
        ) ?? [])
      : [];
  const current = operations.filter(
    (entry) =>
      (Boolean(selectedId) && operationThreadId(entry) === selectedId) ||
      (!selectedId && entry.kind === 'create' && entry.target === projectId),
  );
  const other = operations.filter((entry) => !current.includes(entry));
  const renderCard = (entry: SavedOperation) => {
    const id = operationThreadId(entry);
    const owner =
      thread?.id === id
        ? thread
        : (threads.find((row) => row.id === id) ?? (id ? metadata[id] : undefined));
    const source = owner ?? entry.context;
    const projectId = source ? source.projectId : entry.projectId;
    const targetId = continuationTarget(entry);
    const destination = targetId
      ? (projects.find((row) => row.id === targetId)?.name ??
        t('errors:recovery_project_unavailable'))
      : undefined;
    const project = projects.find(
      (row) =>
        row.id === projectId ||
        (projectId === undefined && row.workspaceKey === entry.operation?.execution?.workspaceKey),
    );
    return (
      <OperationCard
        key={entry.clientOperationId}
        entry={entry}
        owner={owner}
        destination={destination}
        projectName={
          project?.name ??
          (projectId === null ? t('common:unassigned') : t('errors:recovery_project_unavailable'))
        }
        thread={thread}
        selectedId={selectedId}
        onOpenThread={onOpenThread}
        onReconcile={onReconcile}
        onDiscardMissing={onDiscardMissing}
        onRefresh={() => onRefresh(entry)}
        focused={entry.clientOperationId === focusedOperationId}
        busy={
          busy.includes(`reconcile:${entry.clientOperationId}`) ||
          busy.includes(`${entry.kind}:${entry.target}`)
        }
        refreshing={
          isUnconfirmedSteer(entry)
            ? busy.includes(`lookup:${entry.clientOperationId}`)
            : refreshing
        }
      />
    );
  };
  useEffect(() => {
    if (!open) setMissingMessage(undefined);
    if (open && !focusedOperationId) panel.current?.focus({ preventScroll: true });
  }, [open, focusedOperationId]);
  return (
    <div
      className="diagnostics-panel"
      hidden={!open}
      inert={inert}
      id="diagnostics-panel"
      ref={panel}
      tabIndex={-1}
      role="region"
      aria-label={t('errors:diagnostics_details')}
      aria-busy={refreshing}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      <div className="diagnostics-heading">
        <h3>
          <Activity size={17} aria-hidden="true" />
          {t('errors:execution_status')}
        </h3>
        <div className="diagnostics-actions">
          <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => onRefresh()}>
            <Icon name="refresh" size={14} />
            {refreshing ? t('common:checking') : t('errors:refresh_status')}
          </Button>
          <Button variant="ghost" size="icon" aria-label={t('common:close')} onClick={onDismiss}>
            <Icon name="close" size={16} />
          </Button>
        </div>
      </div>
      <section className="operation-section" aria-label={t('errors:current_session_information')}>
        <h3>{t('errors:current_session')}</h3>
        <div className="operation-owner">
          <span>
            {projects.find((project) => project.id === thread?.projectId)?.name ??
              (thread?.projectId === null ? t('common:unassigned') : '')}
          </span>
          <strong>
            {thread && thread.id === selectedId
              ? thread.title
              : selectedId
                ? t('errors:loading_session_details')
                : t('common:session_not_created_yet')}
          </strong>
        </div>
        <details className="raw-details">
          <summary>{t('common:technical_details')}</summary>
          <ThreadId
            id={thread?.id === selectedId ? thread?.id : undefined}
            placeholder={threadReadFailed ? t('errors:failed_to_load_session_details') : undefined}
          />
        </details>
      </section>
      <section className="operation-section">
        <h3>{t('errors:operations_and_reconciliation')}</h3>
        {unknown.map((message) => (
          <div key={message.id} className="diagnostic-message">
            <MessageCircleWarning size={16} aria-hidden="true" />
            <span>
              {t(
                message.interrupted
                  ? 'conversation:submission_interrupted'
                  : 'conversation:submission_unknown',
              )}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const row = document.querySelector<HTMLElement>(
                  `.conversation-scroll article[data-prompt-id="${CSS.escape(message.id)}"]`,
                );
                if (!row?.getClientRects().length) {
                  setMissingMessage(message.id);
                  return;
                }
                onDismiss();
                focusConversationItem(row);
              }}
            >
              {t('errors:inspect_message')}
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
            {missingMessage === message.id && (
              <span role="status">{t('errors:message_not_loaded')}</span>
            )}
          </div>
        ))}
        {(refreshing || (current.length === 0 && !unknown.length)) && (
          <p className="subtle" role="status">
            {refreshing
              ? t('errors:checking_session_history_and_submission_receipts')
              : thread?.status === 'unknown'
                ? t('errors:session_state_still_needs_checking_inspect_operation_records')
                : t('errors:no_submissions_need_checking')}
          </p>
        )}
        {current.map(renderCard)}
      </section>
      {other.length > 0 && (
        <section className="operation-section" aria-label={t('errors:recovery_other_threads')}>
          <h3>{t('errors:recovery_other_threads')}</h3>
          {other.map(renderCard)}
        </section>
      )}
      <section className="operation-section service-check">
        <h3>{t('errors:service_details')}</h3>
        <dl>
          <dt>{t('errors:browser_connection')}</dt>
          <dd data-state={connection}>{connectionLabels[connection]}</dd>
          <dt>Codex</dt>
          <dd>
            {system?.ready
              ? t('errors:ready')
              : system?.connection === 'starting'
                ? t('errors:starting')
                : t('errors:unavailable')}
          </dd>
          <dt>{t('errors:account_authentication')}</dt>
          <dd>
            {system?.authenticated === true
              ? t('errors:available')
              : system?.authenticated === false
                ? t('errors:log_in_to_codex_on_the_server_computer')
                : t('errors:unconfirmed')}
          </dd>
          <dt>{t('common:running_version')}</dt>
          <dd>{system?.codexVersion ?? t('common:not_detected')}</dd>
          <dt>{t('common:verified_version')}</dt>
          <dd>{system?.verifiedVersion ?? t('common:loading')}</dd>
          <dt>{t('errors:compatibility')}</dt>
          <dd>
            {system?.compatibility === 'verified'
              ? t('errors:version_verified')
              : system?.compatibility === 'unverified'
                ? system.compatibilityConfirmation === 'confirmed'
                  ? t('errors:version_unverified_continued_with_consent')
                  : t('errors:version_unverified_confirmation_pending')
                : t('errors:unavailable')}
          </dd>
          <dt>{t('errors:gateway_authentication')}</dt>
          <dd>
            {system?.authMode === 'cloudflare-access'
              ? 'Cloudflare Access'
              : system?.authMode === 'password'
                ? t('auth:password')
                : t('errors:local_mode')}
          </dd>
        </dl>
      </section>
      {system?.error && <p className="inline-error">{displayMessage(system.error)}</p>}
      {system && (
        <details className="raw-details">
          <summary>{t('errors:supported_capabilities')}</summary>
          <p>{system.capabilities.join(' · ') || t('errors:none')}</p>
        </details>
      )}
    </div>
  );
}
