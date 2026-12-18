import { useRef, useState } from 'react';
import type { TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { BoardDialog } from './BoardDialog';
import { label, type TeamBoardProps } from './board';
import { localDay } from './followups';

export function FollowupDialog({
  team,
  task,
  onCommand,
  onClose,
}: Pick<TeamBoardProps, 'team' | 'onCommand'> & {
  task: TeamTask;
  onClose: () => void;
}) {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const stale = team.tasks.find((t) => t.id === task.id)?.version !== task.version;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const min = localDay(tomorrow);
  const title = task.deferredUntil ? t('teamFollowups:manage') : t('teamFollowups:defer');

  async function save(deferredUntil: string | null) {
    if (busy || stale) return;
    const change = {
      type: 'updateTask' as const,
      teamId: team.id,
      taskId: task.id,
      expectedVersion: task.version,
      deferredUntil,
    };
    const body = JSON.stringify(change);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setFailed(false);
    try {
      await onCommand({ ...change, requestKey: attempt.current.key });
      onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <BoardDialog title={title} busy={busy} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (date >= min) void save(date);
        }}
      >
        <fieldset disabled={busy || stale}>
          <strong>{task.title}</strong>
          <label>
            {t('teamFollowups:reviewOn')}
            <input
              type="date"
              min={min}
              required
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                setFailed(false);
              }}
            />
          </label>
          <p>{t('teamFollowups:manual')}</p>
          {(stale || failed) && <div role="alert">{label(stale ? 'stale' : 'failed')}</div>}
        </fieldset>
        <div className="tb-actions">
          {task.deferredUntil && (
            <Button variant="secondary" disabled={busy || stale} onClick={() => void save(null)}>
              {t('teamFollowups:resume')}
            </Button>
          )}
          <Button
            type="submit"
            disabled={busy || stale || date < min || date === task.deferredUntil}
          >
            {t('teamFollowups:defer')}
          </Button>
        </div>
      </form>
    </BoardDialog>
  );
}
