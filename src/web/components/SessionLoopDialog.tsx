import { useRef, useState, type FormEvent } from 'react';
import {
  LOOP_MAX_PROMPT,
  parseAdaptiveSessionLoop,
  parseSessionLoop,
} from '../../shared/session-loop';
import type { ThreadView } from '../../shared/types';
import { sessionLoopsPath, useSessionLoops, type RunLoopOperation } from '../hooks/useSessionLoops';
import { t } from '../i18n';
import { displayMessage } from '../i18n/messages';
import { CommandDialog } from './CommandDialog';
import { SessionLoopRow } from './SessionLoopRow';
import { isActive } from './Status';
import { Button } from './ui/button';

export function SessionLoopDialog({
  thread,
  onClose,
  run,
  disabled,
}: {
  thread: ThreadView;
  onClose: () => void;
  run: RunLoopOperation;
  disabled: boolean;
}) {
  const path = sessionLoopsPath(thread.id);
  const { loops, error, controlsDisabled, submit, control } = useSessionLoops(path, run);
  const intervalRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [invalid, setInvalid] = useState<'interval' | 'prompt'>();
  const [creating, setCreating] = useState(false);
  const [interval, setIntervalText] = useState('5m');
  const [prompt, setPrompt] = useState('');

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || controlsDisabled) return;
    const duration = interval.trim();
    const adaptive = parseAdaptiveSessionLoop(prompt);
    // The command parser also accepts a task after the interval. Keep the two fields distinct.
    const parsed = duration
      ? !/\s/.test(duration) && parseSessionLoop(`${duration} ${prompt}`)
      : adaptive;
    if (!parsed) {
      setInvalid(adaptive ? 'interval' : 'prompt');
      (adaptive ? intervalRef.current : promptRef.current)?.focus();
      return;
    }
    setInvalid(undefined);
    if (await submit(thread.id, path, parsed)) {
      setCreating(false);
      setPrompt('');
    }
  }

  const canCreate =
    !disabled &&
    thread.managed &&
    !thread.archived &&
    (thread.hasMessages ||
      thread.turns.some((turn) => ['completed', 'failed', 'interrupted'].includes(turn.status)));
  return (
    <CommandDialog
      open
      className="session-loop-dialog"
      title={t('commands:loopTitle')}
      onClose={onClose}
    >
      {error && (
        <p role="alert" className="task-error">
          {displayMessage(error)}
        </p>
      )}
      {!loops && !error && <p role="status">{t('common:loading_2')}</p>}
      <div className="session-loop-list" aria-live="polite">
        {!error && loops?.length === 0 && <p>{t('commands:loopEmpty')}</p>}
        {loops?.map((loop) => (
          <SessionLoopRow
            key={loop.id}
            loop={loop}
            archived={Boolean(thread.archived)}
            waiting={
              loop.status === 'active' &&
              loop.nextRunAt !== null &&
              loop.nextRunAt <= Date.now() &&
              (isActive(thread.status) || Boolean(thread.execution && !thread.execution.ended))
            }
            disabled={disabled || controlsDisabled}
            onControl={(action) => void control(loop, action)}
          />
        ))}
      </div>
      {creating ? (
        <form onSubmit={(event) => void create(event)} className="session-loop-create">
          <label className="project-field">
            <span>{t('commands:loopInterval')}</span>
            <input
              ref={intervalRef}
              autoFocus
              aria-invalid={invalid === 'interval'}
              aria-describedby={invalid === 'interval' ? 'loop-error' : undefined}
              value={interval}
              placeholder={t('commands:loopAdaptive')}
              onChange={(event) => {
                setIntervalText(event.target.value);
                setInvalid(undefined);
              }}
            />
          </label>
          {invalid === 'interval' && (
            <p id="loop-error" role="alert" className="task-error">
              {t('commands:loopInvalidInterval')}
            </p>
          )}
          <label className="project-field">
            <span>{t('commands:loopPrompt')}</span>
            <textarea
              ref={promptRef}
              aria-invalid={invalid === 'prompt'}
              aria-describedby={invalid === 'prompt' ? 'loop-error' : undefined}
              required
              value={prompt}
              rows={3}
              onChange={(event) => {
                setPrompt(event.target.value);
                setInvalid(undefined);
              }}
            />
          </label>
          {invalid === 'prompt' && (
            <p id="loop-error" role="alert" className="task-error">
              {t('commands:loopInvalidPrompt', { limit: LOOP_MAX_PROMPT })}
            </p>
          )}
          <div className="session-loop-actions">
            <Button
              variant="ghost"
              size="sm"
              disabled={controlsDisabled}
              onClick={() => {
                setCreating(false);
                setInvalid(undefined);
              }}
            >
              {t('common:cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!canCreate || controlsDisabled}>
              {t('commands:loopCreate')}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          size="sm"
          disabled={!canCreate || controlsDisabled}
          onClick={() => setCreating(true)}
        >
          {t('commands:loopNew')}
        </Button>
      )}
    </CommandDialog>
  );
}
