import { useRef, useState } from 'react';
import { RefreshCw, Send } from 'lucide-react';
import type { Team, TeamTask, TeamDispatch } from '../../shared/teams';
import { unmetPrerequisites } from '../../shared/team-plan';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/switch';
import { t } from '../i18n';
import { BoardDialog } from './BoardDialog';
import { label, memberName, type TeamBoardProps } from './board';
import './task-dispatch.css';

export type Handoff = {
  taskId: string;
  version: number;
  owner: string;
  previous?: string;
};
type Attempt = Handoff & { sending: boolean; receipt?: TeamDispatch };

export function DispatchChoice({
  name,
  checked,
  onChange,
  reason,
}: {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  reason?: string;
}) {
  return (
    <div className="tb-choice">
      <div className="tb-bar">
        {label('sendTo', { name })}
        <Switch
          aria-label={label('sendAfterSave')}
          disabled={!!reason}
          checked={checked}
          onCheckedChange={onChange}
        />
      </div>
      <p>{reason ?? (checked ? label('dispatchEffect') : label('record'))}</p>
    </div>
  );
}

// Track the request even after the editor closes. Only a fresh snapshot can
// authorize another send. Transport uncertainty never replays a write.
export function useTaskDispatch(team: Team, onCommand: TeamBoardProps['onCommand']) {
  const [attempts, setAttempts] = useState(new Map<string, Attempt>());
  const active = useRef(new Set<string>());
  async function send(handoff: Handoff) {
    const { taskId, version } = handoff;
    if (active.current.has(taskId)) return;
    active.current.add(taskId);
    function remember(sending: boolean, receipt?: TeamDispatch) {
      setAttempts((old) => new Map(old).set(taskId, { ...handoff, sending, receipt }));
    }
    remember(true);
    let receipt: TeamDispatch | undefined;
    try {
      const result = await onCommand({
        type: 'dispatchTask',
        teamId: team.id,
        taskId,
        expectedVersion: version,
        requestKey: crypto.randomUUID(),
      });
      if (
        result.teamId === team.id &&
        result.taskId === taskId &&
        result.dispatch?.assigneeThreadId === handoff.owner
      )
        receipt = result.dispatch;
    } catch {
      // The request may have reached the assignee. Reconcile through TeamsClient.refresh.
    } finally {
      active.current.delete(taskId);
      remember(false, receipt);
    }
  }
  return { attempts, send };
}

export function TaskDispatch({
  team,
  task,
  attempt,
  send,
  onRefresh,
}: Pick<TeamBoardProps, 'team' | 'onRefresh'> & {
  task: TeamTask;
  attempt?: Attempt;
  send: (intent: Handoff) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState<Handoff>();
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<string>();
  const owner = task.assigneeThreadId;
  const delivery = task.dispatch?.assigneeThreadId === owner ? task.dispatch : undefined;
  const local =
    attempt &&
    attempt.owner === owner &&
    attempt.version === task.version &&
    attempt.previous === delivery?.operationId
      ? attempt
      : undefined;
  const retry = delivery?.status === 'failed' && !delivery.accepted;
  const pending =
    !!local || (delivery && ['queued', 'pending', 'unknown'].includes(delivery.status));
  const eligible = task.status === 'assigned' && owner && (!delivery || retry) && !pending;
  const reason = eligible && dispatchBlocker(team, task);
  const canSend = eligible && !reason;
  const stale =
    confirm &&
    (!canSend ||
      confirm.version !== task.version ||
      confirm.owner !== owner ||
      confirm.previous !== delivery?.operationId);
  const canCheck = onRefresh && pending && !local?.sending;
  async function check() {
    if (!onRefresh || checking) return;
    setChecking(true);
    try {
      const snapshot = await onRefresh();
      setChecked(snapshot ? task.id + ':' + task.version : undefined);
    } finally {
      setChecking(false);
    }
  }
  const current = local ? local.receipt : delivery;
  const status = current
    ? label(current.status === 'failed' ? 'deliveryFailed' : current.status)
    : local && label(local.sending ? 'sending' : 'uncertain');
  return (
    <>
      {status && (
        <span role="status" className={pending || retry ? 'tb-unmet' : 'tb-met'}>
          {status}
          {current?.accepted && ' · ' + label('accepted')}
        </span>
      )}
      {reason && <span className="tb-unmet">{reason}</span>}
      {canSend && (
        <button
          type="button"
          className="tb-send"
          onClick={() =>
            setConfirm({
              taskId: task.id,
              owner,
              version: task.version,
              previous: delivery?.operationId,
            })
          }
        >
          <Send size={14} aria-hidden /> {label(retry ? 'retryDispatch' : 'send')}
        </button>
      )}
      {canCheck && (
        <button type="button" disabled={checking} onClick={() => void check()}>
          <RefreshCw size={14} aria-hidden />{' '}
          {label(checked === task.id + ':' + task.version ? 'checkAgain' : 'checkDispatch')}
        </button>
      )}
      {confirm && (
        <BoardDialog
          title={label(retry ? 'retryDispatch' : 'send')}
          onClose={() => setConfirm(undefined)}
        >
          <div className="tb-confirm">
            <strong>{task.title}</strong>
            {stale ? (
              <p role="alert">{label('dispatchStale')}</p>
            ) : (
              <>
                <p>{label('sendTo', { name: memberName(team, confirm.owner) })}</p>
                <p>{label('dispatchEffect')}</p>
              </>
            )}
          </div>
          <div className="tb-actions">
            <Button variant="secondary" onClick={() => setConfirm(undefined)}>
              {t('common:cancel')}
            </Button>
            <Button
              disabled={!!stale}
              onClick={() => {
                if (stale) return;
                setConfirm(undefined);
                void send(confirm);
              }}
            >
              {label('confirmDispatch')}
            </Button>
          </div>
        </BoardDialog>
      )}
    </>
  );
}

function dispatchBlocker(team: Team, task: TeamTask) {
  if (!team.members.some((m) => m.threadId === task.assigneeThreadId && m.available))
    return label('unavailable');
  if (task.deferredUntil) return label('deferred');
  if (
    task.unmetDependencies?.length ||
    (task.dependencies?.length &&
      unmetPrerequisites(new Map(team.tasks.map((t) => [t.id, t])), task.dependencies).length)
  )
    return label('dispatchBlocked');
}
