import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { TeamTask, TeamTaskStatus } from '../../shared/teams';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { unmetPrerequisites } from '../../shared/team-plan';
import { DispatchChoice, type Handoff } from './TaskDispatch';
import { TaskPlanFields, WaitingOptions } from './TaskPlanFields';
import { taskPlanError } from './task-plan';
import { VerificationFields } from './Acceptance';
import { BoardDialog } from './BoardDialog';
import { label, memberName, taskChange, taskDraft, type TeamBoardProps } from './board';

// Radix reserves the empty value. Keep the unassigned option distinct from every session ID.
const sessionPrefix = 'session:';

function TaskSelect({
  title,
  half,
  children,
  ...props
}: {
  title: string;
  half?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className={half ? 'tb-select tb-half' : 'tb-select'}>
      <label htmlFor={id}>{title}</label>
      <Select {...props}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">{children}</SelectContent>
      </Select>
    </div>
  );
}

export function TaskEditor({
  team,
  task,
  parentTaskId,
  moreTasks,
  onDispatch,
  onLocateTask,
  onCommand,
  onClose,
  onReload,
}: Pick<TeamBoardProps, 'team' | 'onCommand'> & {
  task?: TeamTask;
  parentTaskId?: string;
  onLocateTask: (id: string) => void;
  moreTasks?: React.ReactNode;
  onDispatch: (handoff: Handoff) => void;
  onClose: () => void;
  onReload: (task: TeamTask) => void;
}) {
  const [draft, setDraft] = useState(() => taskDraft(task, parentTaskId));
  const [handoff, setHandoff] = useState(false);
  const [registered, setRegistered] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const assigned = draft.assigneeThreadId;
  const reassigned = task && assigned !== task.assigneeThreadId;
  const unavailable =
    assigned !== null && !team.members.some((m) => m.threadId === assigned && m.available);
  const latest = task && team.tasks.find((t) => t.id === task.id);
  const stale = task && latest?.version !== task.version;
  const change = taskChange(team.id, task, draft);
  const problem = taskPlanError(team, latest ?? task, draft);
  const choice = (!task || reassigned) && assigned && !unavailable;
  const reason = task?.deferredUntil
    ? label('deferred')
    : unmetPrerequisites(new Map(team.tasks.map((item) => [item.id, item])), draft.dependencies)
          .length
      ? label('dispatchBlocked')
      : undefined;
  const sending = choice && handoff && !reason;
  const disabled = registered || !!problem || !change || !!stale || !!unavailable || busy;
  function edit(patch: Partial<typeof draft>) {
    setFailed(false);
    if ('assigneeThreadId' in patch || 'dependencies' in patch) setHandoff(false);
    setDraft({ ...draft, ...patch });
  }
  async function save() {
    if (disabled || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const body = JSON.stringify(change);
      if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      const receipt = await onCommand({ ...change, requestKey: attempt.current.key });
      if (!mounted.current) return;
      if (sending && assigned) {
        if (
          !receipt.taskId ||
          receipt.teamId !== team.id ||
          receipt.requestKey !== attempt.current.key ||
          (task && receipt.taskId !== task.id) ||
          receipt.type !== change.type
        ) {
          setRegistered(true);
          return;
        }
        onDispatch({ taskId: receipt.taskId, version: receipt.version, owner: assigned });
        onLocateTask(receipt.taskId);
      }
      if (!sending && draft.parentTaskId && draft.parentTaskId !== task?.parentTaskId)
        onLocateTask(draft.parentTaskId);
      onClose();
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <BoardDialog title={label(task ? 'edit' : 'create')} onClose={onClose} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={busy || registered}>
          <label>
            {label('title')}
            <textarea
              rows={2}
              required
              maxLength={300}
              value={draft.title}
              onChange={(e) => edit({ title: e.target.value })}
            />
          </label>
          <label>
            {label('deliverable')}
            <textarea
              rows={2}
              maxLength={2000}
              value={draft.deliverable}
              onChange={(e) => edit({ deliverable: e.target.value })}
            />
          </label>
          <TaskSelect
            title={label('assignee')}
            half={task && !reassigned}
            disabled={busy}
            value={assigned === null ? 'unassigned' : sessionPrefix + assigned}
            onValueChange={(value) =>
              edit({
                assigneeThreadId: value === 'unassigned' ? null : value.slice(sessionPrefix.length),
              })
            }
          >
            <SelectItem value="unassigned">{label('unassigned')}</SelectItem>
            {unavailable && (
              <SelectItem disabled value={sessionPrefix + assigned}>
                {label('unavailable')}
              </SelectItem>
            )}
            {team.members
              .filter((m) => m.available)
              .map((m) => (
                <SelectItem key={m.threadId} value={sessionPrefix + m.threadId}>
                  {memberName(team, m.threadId)}
                </SelectItem>
              ))}
          </TaskSelect>
          {task && !reassigned && (
            <TaskSelect
              title={label('status')}
              half
              disabled={busy}
              value={draft.status}
              onValueChange={(value) => edit({ status: value as TeamTaskStatus })}
            >
              {task.status === 'unassigned' && (
                <SelectItem value="unassigned">{label('unassigned')}</SelectItem>
              )}
              {task.status === 'assigned' && (
                <SelectItem value="assigned">{label('assigned')}</SelectItem>
              )}
              {assigned && <SelectItem value="in_progress">{label('in_progress')}</SelectItem>}
              {assigned && <SelectItem value="blocked">{label('blocked')}</SelectItem>}
              <SelectItem value="done">{label('done')}</SelectItem>
              <SelectItem value="cancelled">{label('cancelled')}</SelectItem>
            </TaskSelect>
          )}
          {task && !reassigned && draft.status === 'blocked' && (
            <>
              <TaskSelect
                title={label('waiting')}
                half={draft.kind === 'other'}
                disabled={busy}
                value={draft.acceptance ? 'acceptance' : draft.kind}
                onValueChange={(value) =>
                  edit({
                    kind: value === 'other' ? 'other' : 'user',
                    acceptance: value === 'acceptance' ? { steps: '', expected: '' } : undefined,
                  })
                }
              >
                <SelectItem value="user">
                  {label(
                    task?.waiting?.kind === 'user' && task.waiting.audience !== 'user'
                      ? 'awaitLeader'
                      : 'user',
                  )}
                </SelectItem>
                {!(task.waiting?.kind === 'user' && task.waiting.audience !== 'user') && (
                  <SelectItem value="acceptance">{t('teamFollowups:acceptance')}</SelectItem>
                )}
                <SelectItem value="other">{label('other')}</SelectItem>
              </TaskSelect>
              {draft.kind === 'other' && (
                <label className="tb-half">
                  {label('target')}
                  <input
                    required
                    maxLength={200}
                    value={draft.target}
                    onChange={(e) => edit({ target: e.target.value })}
                  />
                </label>
              )}
              <label>
                {label('reason')}
                <textarea
                  required
                  rows={2}
                  maxLength={2000}
                  value={draft.reason}
                  onChange={(e) => edit({ reason: e.target.value })}
                />
              </label>
              {draft.acceptance ? (
                <VerificationFields
                  value={draft.acceptance}
                  onChange={(acceptance) => edit({ acceptance })}
                />
              ) : (
                draft.kind === 'user' && <WaitingOptions draft={draft} edit={edit} />
              )}
            </>
          )}
          <label>
            {label('next')}
            <textarea
              rows={2}
              maxLength={2000}
              value={draft.nextStep}
              onChange={(e) => edit({ nextStep: e.target.value })}
            />
          </label>
          {moreTasks}
          <TaskPlanFields team={team} task={task} draft={draft} edit={edit} />
          {choice ? (
            <DispatchChoice
              checked={!!sending}
              name={memberName(team, assigned)}
              onChange={setHandoff}
              reason={reason}
            />
          ) : (
            (!task || reassigned) && <p>{label('recordOnly')}</p>
          )}
        </fieldset>
        <div className="tb-actions">
          {registered && <p role="alert">{label('registeredOnly')}</p>}
          {problem && !stale && <p role="alert">{problem}</p>}
          {unavailable && <p role="alert">{label('replace')}</p>}
          {stale ? (
            <p role="alert">{label('stale')}</p>
          ) : (
            failed && <p role="alert">{label('failed')}</p>
          )}
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common:cancel')}
          </Button>
          {stale && latest ? (
            <Button disabled={busy} onClick={() => onReload(latest)}>
              {label('reload')}
            </Button>
          ) : (
            <Button type="submit" disabled={disabled}>
              {busy
                ? t('common:saving')
                : label(sending ? 'saveAndSend' : task ? 'save' : 'create')}
            </Button>
          )}
        </div>
      </form>
    </BoardDialog>
  );
}
